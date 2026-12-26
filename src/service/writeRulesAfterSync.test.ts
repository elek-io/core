import Fs from 'fs-extra';
import Path from 'node:path';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import core, {
  CoreError,
  uuid,
  type Component,
  type Project,
} from '../test/setup.js';
import { contractFileOf, createFakeTheme } from '../test/theme.js';
import {
  createAsset,
  createCollection,
  createComponent,
  createLocalRemoteRepository,
  createMediaComponent,
  createProject,
  createRefCollection,
  createOneEntryCollection,
  expectCoreError,
  oneEntryValues,
} from '../test/util.js';

/**
 * A second client sharing the bare remote: a copy of this client's working
 * copy, changed through Core and pushed, so this client integrates it on its
 * next sync. Git merges files one by one, so a rule each write keeps on its
 * own can break once both writes meet.
 */
async function pushFromOtherClient(
  sourceProjectId: string,
  mutate: (copyProjectId: string) => Promise<void>
): Promise<void> {
  const copyProjectId = uuid();
  const copyProjectPath = core.util.pathTo.project(copyProjectId);
  await Fs.copy(core.util.pathTo.project(sourceProjectId), copyProjectPath);
  await mutate(copyProjectId);
  await core.git.push(copyProjectPath);
  await Fs.remove(copyProjectPath);
}

/** The error a call throws, or null when it does not */
async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (caught: unknown) => caught
  );
}

describe('A sync keeps every rule one write keeps', function () {
  let remotePath: string | undefined;
  let projectId: string | undefined;

  async function setupClient(): Promise<Project> {
    const remote = await createLocalRemoteRepository();
    remotePath = Path.join(core.util.pathTo.tmp, remote.id);
    const project = await core.projects.clone({ url: remotePath });
    projectId = project.id;
    return project;
  }

  afterEach(async function () {
    if (projectId !== undefined) {
      await core.projects
        .delete({ id: projectId, force: true })
        .catch(() => undefined);
      projectId = undefined;
    }
    if (remotePath !== undefined) {
      await Fs.remove(remotePath);
      remotePath = undefined;
    }
  });

  it('refuses a sync that would leave two Entries in each Collection that holds one, naming every Collection and Entry, and pushes nothing', async function () {
    const project = await setupClient();
    const contacts = await createOneEntryCollection(project.id);
    // A second one, so the refusal has to name both in one sentence rather
    // than stop at the first it finds
    const hours = await createOneEntryCollection(project.id, 'opening-hours');
    await core.projects.synchronize({ id: project.id });

    const theirs = new Map<string, string>();
    await pushFromOtherClient(project.id, async (copyId) => {
      for (const collection of [contacts, hours]) {
        theirs.set(
          collection.id,
          (
            await core.entries.create({
              projectId: copyId,
              collectionId: collection.id,
              values: oneEntryValues('+4930111'),
            })
          ).id
        );
      }
    });
    const crowded: Array<{ collectionId: string; entryIds: string[] }> = [];
    for (const collection of [contacts, hours]) {
      const ours = await core.entries.create({
        projectId: project.id,
        collectionId: collection.id,
        values: oneEntryValues('+4930222'),
      });
      crowded.push({
        collectionId: collection.id,
        entryIds: [ours.id, theirs.get(collection.id) ?? ''].toSorted(),
      });
    }

    const error = await errorOf(core.projects.synchronize({ id: project.id }));

    expect(error).toBeInstanceOf(CoreError);
    expect(error).toMatchObject({ type: 'Conflict' });
    expect(error instanceof CoreError ? error.cause : null).toEqual(
      expect.arrayContaining(crowded)
    );
    const message = error instanceof CoreError ? error.message : '';
    for (const { collectionId, entryIds } of crowded) {
      expect(message).toContain(
        `the Collection "${collectionId}", which holds one Entry`
      );
      for (const entryId of entryIds) {
        expect(message).toContain(`"${entryId}"`);
      }
    }
    // Both Collections in one sentence, so nothing is left for the next
    // synchronize to say
    expect(message).toContain(', and ');
    const changes = await core.projects.getChanges({ id: project.id });
    expect(changes.ahead).toHaveLength(2);
  });

  it('refuses a sync that would leave two Collections under one slug, naming both', async function () {
    const project = await setupClient();
    let theirs = '';
    await pushFromOtherClient(project.id, async (copyId) => {
      theirs = (await createCollection(copyId)).id;
    });
    const ours = (await createCollection(project.id)).id;

    const error = await errorOf(core.projects.synchronize({ id: project.id }));

    expect(error).toMatchObject({
      type: 'Conflict',
      cause: [{ objectType: 'collection', ids: [ours, theirs].toSorted() }],
    });
    expect(error instanceof CoreError && error.message).toContain(ours);
    expect(error instanceof CoreError && error.message).toContain(theirs);
  });

  it('refuses a sync that would leave two Components under one slug, naming both', async function () {
    const project = await setupClient();
    let theirs = '';
    await pushFromOtherClient(project.id, async (copyId) => {
      theirs = (await createComponent(copyId)).id;
    });
    const ours = (await createComponent(project.id)).id;

    const error = await errorOf(core.projects.synchronize({ id: project.id }));

    expect(error).toMatchObject({
      type: 'Conflict',
      cause: [{ objectType: 'component', ids: [ours, theirs].toSorted() }],
    });
  });

  it('refuses a sync that would leave two Assets under one slug, naming both', async function () {
    const project = await setupClient();
    let theirs = '';
    await pushFromOtherClient(project.id, async (copyId) => {
      theirs = (await createAsset(copyId, 'one-slug-only')).id;
    });
    const ours = (await createAsset(project.id, 'one-slug-only')).id;

    const error = await errorOf(core.projects.synchronize({ id: project.id }));

    expect(error).toMatchObject({
      type: 'Conflict',
      cause: [{ objectType: 'asset', ids: [ours, theirs].toSorted() }],
    });
    expect(error instanceof CoreError && error.message).toContain(ours);
    expect(error instanceof CoreError && error.message).toContain(theirs);
    // The slug is made from what a User typed, so only the ids are named
    expect(error instanceof CoreError && error.message).not.toContain(
      'one-slug-only'
    );
  });

  it('refuses a sync that would leave two websites under one name, naming both', async function () {
    const project = await setupClient();
    await createCollection(project.id);
    const theme = await createFakeTheme();
    await theme.release({
      tag: 'v1.0.0',
      files: contractFileOf(
        await core.contracts.export({
          projectId: project.id,
          name: '@acme/shared-name',
          version: '1.0.0',
          destinationType: 'website',
        })
      ),
    });
    await core.projects.synchronize({ id: project.id });
    const add = (id: string) =>
      core.destinations.create({
        projectId: id,
        name: 'shared.example',
        url: theme.url,
      });
    let theirs = '';
    await pushFromOtherClient(project.id, async (copyId) => {
      theirs = (await add(copyId)).id;
    });
    const ours = (await add(project.id)).id;

    const error = await errorOf(core.projects.synchronize({ id: project.id }));

    expect(error).toMatchObject({
      type: 'Conflict',
      cause: [{ objectType: 'destination', ids: [ours, theirs].toSorted() }],
    });
  });

  it('refuses a sync that would leave a unique Value with two holders, naming both', async function () {
    const project = await setupClient();
    const codeId = uuid();
    const collection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Doc', de: 'Doc' },
        plural: { en: 'Docs', de: 'Docs' },
      },
      slug: { singular: 'doc', plural: 'docs' },
      description: { en: 'Docs', de: 'Docs' },
      entryTitleFieldDefinitionId: codeId,
      fieldDefinitions: [
        {
          id: codeId,
          slug: 'code',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Code', de: 'Code' },
          description: null,
          isRequired: false,
          isDisabled: false,
          isUnique: true,
          inputWidth: '12',
          defaultValue: null,
          min: null,
          max: null,
        },
      ],
    });
    await core.projects.synchronize({ id: project.id });
    const code = {
      code: {
        objectType: 'value' as const,
        valueType: 'string' as const,
        content: { en: 'X', de: null },
      },
    };
    let theirs = '';
    await pushFromOtherClient(project.id, async (copyId) => {
      theirs = (
        await core.entries.create({
          projectId: copyId,
          collectionId: collection.id,
          values: code,
        })
      ).id;
    });
    const ours = (
      await core.entries.create({
        projectId: project.id,
        collectionId: collection.id,
        values: code,
      })
    ).id;

    const error = await errorOf(core.projects.synchronize({ id: project.id }));

    expect(error).toMatchObject({
      type: 'Conflict',
      cause: [
        {
          collectionId: collection.id,
          fieldDefinitionId: codeId,
          fieldSlug: 'code',
          language: 'en',
          value: 'X',
          entryIds: [ours, theirs].toSorted(),
        },
      ],
    });
    // The Value is content, so the message names ids alone
    expect(error instanceof CoreError && error.message).not.toContain('"X"');
    expect(error instanceof CoreError && error.message).toContain(ours);
  });

  it('refuses a sync that would integrate a file Core cannot read, naming it', async function () {
    const project = await setupClient();
    const collection = await createCollection(project.id);
    await core.projects.synchronize({ id: project.id });
    let broken = '';
    await pushFromOtherClient(project.id, async (copyId) => {
      // A file no single write makes, which a line by line merge can
      broken = (
        await core.entries
          .create({
            projectId: copyId,
            collectionId: collection.id,
            values: {},
          })
          .catch(() => ({ id: uuid() }))
      ).id;
      const path = core.util.pathTo.entryFile(copyId, collection.id, broken);
      await Fs.outputJson(path, { id: broken, objectType: 'entry' });
      const copyPath = core.util.pathTo.project(copyId);
      await core.git.add(copyPath, [path]);
      await core.git.commit(copyPath, {
        method: 'update',
        reference: { objectType: 'entry', id: broken },
      });
    });

    const error = await errorOf(core.projects.synchronize({ id: project.id }));

    expect(error).toMatchObject({
      type: 'Conflict',
      cause: [
        {
          objectType: 'entry',
          id: broken,
          collectionId: collection.id,
          type: 'Internal',
        },
      ],
    });
    expect(error instanceof CoreError && error.message).toContain(broken);
  });

  it('clears a refusal over two Entries Core cannot read by deleting each through Core', async function () {
    const project = await setupClient();
    const collectionIds = [
      (await createRefCollection(project.id)).id,
      (await createRefCollection(project.id)).id,
    ];
    await core.projects.synchronize({ id: project.id });
    const broken: Array<{ collectionId: string; id: string }> = [];
    await pushFromOtherClient(project.id, async (copyId) => {
      const copyPath = core.util.pathTo.project(copyId);
      for (const collectionId of collectionIds) {
        const id = uuid();
        const path = core.util.pathTo.entryFile(copyId, collectionId, id);
        await Fs.outputJson(path, { id, objectType: 'entry' });
        await core.git.add(copyPath, [path]);
        await core.git.commit(copyPath, {
          method: 'create',
          reference: { objectType: 'entry', id },
        });
        broken.push({ collectionId, id });
      }
    });

    const error = await errorOf(core.projects.synchronize({ id: project.id }));
    expect(error).toMatchObject({ type: 'Conflict' });
    const message = error instanceof CoreError ? error.message : '';
    for (const { id } of broken) {
      expect(message).toContain(id);
    }
    expect(message).toContain('through Core');

    // Each delete would otherwise read the other Entry to look for references
    for (const { collectionId, id } of broken) {
      await core.entries.delete({ projectId: project.id, collectionId, id });
    }
    await core.projects.synchronize({ id: project.id });
  });

  it('refuses a sync that would integrate a website file Core cannot read', async function () {
    const project = await setupClient();
    await core.projects.synchronize({ id: project.id });
    const brokenId = uuid();
    await pushFromOtherClient(project.id, async (copyId) => {
      const path = core.util.pathTo.destinationFile(copyId, brokenId);
      await Fs.outputJson(path, { id: brokenId, objectType: 'destination' });
      const copyPath = core.util.pathTo.project(copyId);
      await core.git.add(copyPath, [path]);
      await core.git.commit(copyPath, {
        method: 'create',
        reference: { objectType: 'destination', id: brokenId },
      });
    });

    const error = await errorOf(core.projects.synchronize({ id: project.id }));

    expect(error).toMatchObject({
      type: 'Conflict',
      cause: [{ objectType: 'destination', id: brokenId }],
    });
  });

  /** A Component with one dynamic field allowing the Components given */
  function pointingAt(component: Component, ofComponents: string[]) {
    return {
      id: component.id,
      name: component.name,
      slug: component.slug,
      description: component.description,
      fieldDefinitions: [
        ...component.fieldDefinitions,
        {
          id: uuid(),
          slug: `blocks-${ofComponents.length}`,
          valueType: 'component' as const,
          fieldType: 'dynamic' as const,
          label: { en: 'Blocks', de: 'Blocks' },
          description: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false as const,
          inputWidth: '12' as const,
          ofComponents,
          min: null,
          max: null,
        },
      ],
    };
  }

  it('refuses a sync that would leave Components pointing at each other in a ring, naming it', async function () {
    const project = await setupClient();
    const card = await createMediaComponent(project.id);
    const teaser = await createMediaComponent(project.id);
    await core.projects.synchronize({ id: project.id });
    await pushFromOtherClient(project.id, async (copyId) => {
      await core.components.update({
        projectId: copyId,
        ...pointingAt(card, [teaser.id]),
      });
    });
    await core.components.update({
      projectId: project.id,
      ...pointingAt(teaser, [card.id]),
    });

    const error = await errorOf(core.projects.synchronize({ id: project.id }));

    expect(error).toMatchObject({ type: 'Conflict' });
    const rings = error instanceof CoreError ? error.cause : undefined;
    expect(Array.isArray(rings) && rings.length).toEqual(1);
    const [ring] = Array.isArray(rings) ? (rings as string[][]) : [];
    // The ring starts at either Component and ends where it started
    expect(ring?.length).toEqual(3);
    expect(ring?.at(0)).toEqual(ring?.at(-1));
    expect(new Set(ring)).toEqual(new Set([card.id, teaser.id]));
    expect(error instanceof CoreError && error.message).toContain(' → ');
  });

  it('refuses a sync that would leave a field naming a Component that is not there', async function () {
    const project = await setupClient();
    const host = await createMediaComponent(project.id);
    const gone = await createMediaComponent(project.id);
    await core.projects.synchronize({ id: project.id });
    await pushFromOtherClient(project.id, async (copyId) => {
      await core.components.delete({ projectId: copyId, id: gone.id });
    });
    const updated = await core.components.update({
      projectId: project.id,
      ...pointingAt(host, [gone.id]),
    });
    const field = updated.fieldDefinitions.at(-1);

    const error = await errorOf(core.projects.synchronize({ id: project.id }));

    expect(error).toMatchObject({
      type: 'Conflict',
      cause: [
        {
          objectType: 'component',
          id: host.id,
          fieldDefinitionId: field?.id,
          componentId: gone.id,
        },
      ],
    });
  });

  it('refuses a sync that would integrate a Mapping row the Contract does not hold, naming it', async function () {
    const project = await setupClient();
    const collection = await createCollection(project.id);
    const theme = await createFakeTheme();
    await theme.release({
      tag: 'v1.0.0',
      files: contractFileOf(
        await core.contracts.export({
          projectId: project.id,
          name: '@acme/row-site',
          version: '1.0.0',
          destinationType: 'website',
        })
      ),
    });
    const website = await core.destinations.create({
      projectId: project.id,
      name: 'rows.example',
      url: theme.url,
    });
    await core.projects.synchronize({ id: project.id });
    const unknownField = uuid();
    await pushFromOtherClient(project.id, async (copyId) => {
      // A row no update saves, which a line by line merge can leave
      const path = core.util.pathTo.destinationFile(copyId, website.id);
      const file = (await Fs.readJson(path)) as {
        mapping: { collections: Record<string, { fields: object }> };
      };
      const row = file.mapping.collections[collection.id];
      if (row !== undefined) {
        row.fields = {
          ...row.fields,
          [unknownField]: { fill: 'field', fieldDefinitionId: unknownField },
        };
      }
      await Fs.writeJson(path, file);
      const copyPath = core.util.pathTo.project(copyId);
      await core.git.add(copyPath, [path]);
      await core.git.commit(copyPath, {
        method: 'update',
        reference: { objectType: 'destination', id: website.id },
      });
    });

    const error = await errorOf(core.projects.synchronize({ id: project.id }));

    expect(error).toMatchObject({
      type: 'Conflict',
      cause: [
        {
          destinationId: website.id,
          version: '1.0.0',
          contractCollectionId: collection.id,
          contractFieldDefinitionId: unknownField,
        },
      ],
    });
    expect(error instanceof CoreError && error.message).toContain(unknownField);
  });
});

describe('Looking up a slug two objects share', function () {
  /**
   * A copy of one object's folder under a new id, which is what a sync of
   * two editors' work or another writer leaves behind
   */
  async function twinOf(folder: string, file: string): Promise<string> {
    const id = uuid();
    const twin = Path.join(Path.dirname(folder), id);
    await Fs.copy(folder, twin);
    const path = Path.join(twin, file);
    await Fs.writeJson(path, { ...(await Fs.readJson(path)), id });
    return id;
  }

  it('refuses a Collection slug two Collections share, naming both', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createCollection(project.id);
    const twin = await twinOf(
      core.util.pathTo.collection(project.id, collection.id),
      'collection.json'
    );
    core.collections.clearSlugIndex();

    const error = await errorOf(
      core.collections.resolveCollectionId({
        projectId: project.id,
        idOrSlug: collection.slug.plural,
      })
    );

    expect(error).toMatchObject({ type: 'Conflict' });
    expect(error instanceof CoreError && error.message).toContain(
      collection.id
    );
    expect(error instanceof CoreError && error.message).toContain(twin);
  });

  it('refuses a Component slug two Components share, naming both', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const component = await createComponent(project.id);
    const twin = await twinOf(
      core.util.pathTo.component(project.id, component.id),
      'component.json'
    );
    core.components.clearSlugIndex();

    await expectCoreError(
      core.components.resolveComponentId({
        projectId: project.id,
        idOrSlug: component.slug,
      }),
      'Conflict',
      twin
    );
  });
});
