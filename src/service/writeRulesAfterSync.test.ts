import Fs from 'fs-extra';
import Path from 'node:path';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import core, { CoreError, uuid, type Project } from '../test/setup.js';
import { contractFileOf, createFakeTheme } from '../test/theme.js';
import {
  createCollection,
  createComponent,
  createLocalRemoteRepository,
  createProject,
  createSingleEntryCollection,
  expectCoreError,
  singleEntryValues,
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

  it('refuses a sync that would leave a Single Entry holding two Entries, naming both, and pushes nothing', async function () {
    const project = await setupClient();
    const collection = await createSingleEntryCollection(project.id);
    await core.projects.synchronize({ id: project.id });

    let theirs = '';
    await pushFromOtherClient(project.id, async (copyId) => {
      theirs = (
        await core.entries.create({
          projectId: copyId,
          collectionId: collection.id,
          values: singleEntryValues('+4930111'),
        })
      ).id;
    });
    const ours = await core.entries.create({
      projectId: project.id,
      collectionId: collection.id,
      values: singleEntryValues('+4930222'),
    });

    const error = await errorOf(core.projects.synchronize({ id: project.id }));

    expect(error).toBeInstanceOf(CoreError);
    expect(error).toMatchObject({
      type: 'Conflict',
      cause: [
        {
          collectionId: collection.id,
          entryIds: [ours.id, theirs].toSorted(),
        },
      ],
    });
    expect(error instanceof CoreError && error.message).toContain(
      collection.id
    );
    const changes = await core.projects.getChanges({ id: project.id });
    expect(changes.ahead).toHaveLength(1);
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
        })
      ),
    });
    await core.projects.synchronize({ id: project.id });
    const add = (id: string) =>
      core.destinations.create({
        projectId: id,
        kind: 'website',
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
