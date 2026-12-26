import Fs from 'fs-extra';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { Contract } from '../schema/index.js';
import { CONTRACT_FILE_NAME } from '../schema/index.js';
import core, { uuid } from '../test/setup.js';
import { createFakeTheme, writeKeptContract } from '../test/theme.js';
import {
  collectionUpdateProps,
  createAsset,
  createCollection,
  createEntry,
  createProject,
  createOneEntryCollection,
  ensureCleanGitStatus,
  expectCoreError,
  oneEntryValues,
} from '../test/util.js';

/**
 * The Contract a theme released before the rename, whose Collections carry
 * `isSingleEntry` where this Core reads `holdsOneEntry`. It is no `Contract`
 * of this Core, which is what the tests below are about.
 */
function withTheOldKey(contract: Contract): unknown {
  return {
    ...contract,
    collections: contract.collections.map(
      ({ holdsOneEntry, ...collection }) => ({
        ...collection,
        isSingleEntry: holdsOneEntry,
      })
    ),
  };
}

/** The `elek.contract.json` of a theme that released before the rename */
function contractFileWithTheOldKey(contract: Contract): Record<string, string> {
  const older = withTheOldKey(contract);
  return { [CONTRACT_FILE_NAME]: `${JSON.stringify(older, null, 2)}\n` };
}

/**
 * A Collection that holds one Entry is where one-off content such as contact
 * details lives. Whether a Collection holds one Entry is decided when it is
 * created and never again.
 */
describe('A Collection that holds one Entry', function () {
  /**
   * Writes and commits a Collection folder the way a Core before the rename
   * wrote one: a `collection.json` carrying `isSingleEntry` and no
   * `holdsOneEntry`. Its path was never read, so no cache answers for it.
   */
  async function writeCollectionWithTheOldKey(projectId: string) {
    const id = uuid();
    const titleFieldDefinitionId = uuid();
    const filePath = core.util.pathTo.collectionFile(projectId, id);
    await Fs.outputJson(filePath, {
      objectType: 'collection',
      id,
      coreVersion: '0.27.0',
      created: '2026-11-01T00:00:00.000Z',
      updated: null,
      name: {
        singular: { en: 'Page', de: 'Seite' },
        plural: { en: 'Pages', de: 'Seiten' },
      },
      slug: { singular: 'page', plural: 'pages' },
      description: { en: 'The pages', de: 'Die Seiten' },
      icon: 'home',
      isSingleEntry: true,
      entryTitleFieldDefinitionId: titleFieldDefinitionId,
      fieldDefinitions: [
        {
          id: titleFieldDefinitionId,
          slug: 'title',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Title', de: 'Titel' },
          description: null,
          inputWidth: '12',
          isRequired: true,
          isDisabled: false,
          isUnique: false,
          min: null,
          max: 70,
          defaultValue: null,
        },
      ],
    });
    const projectPath = core.util.pathTo.project(projectId);
    await core.git.add(projectPath, [filePath]);
    await core.git.commit(projectPath, {
      method: 'create',
      reference: { objectType: 'collection', id },
    });
    return { id, filePath };
  }

  it('holds one Entry from the moment it is created', async function () {
    const project = await createProject();
    onTestFinished(project.destroy);

    const collection = await createOneEntryCollection(project.id);

    expect(collection.holdsOneEntry).toBe(true);
    const read = await core.collections.read({
      projectId: project.id,
      id: collection.id,
    });
    expect(read.holdsOneEntry).toBe(true);
    const file: unknown = await Fs.readJson(
      core.util.pathTo.collectionFile(project.id, collection.id)
    );
    expect(file).toMatchObject({ holdsOneEntry: true });
  });

  it('takes one Entry and refuses a second, naming the one it holds', async function ({
    task,
  }) {
    const project = await createProject();
    onTestFinished(project.destroy);
    const collection = await createOneEntryCollection(project.id);

    const entry = await core.entries.create({
      projectId: project.id,
      collectionId: collection.id,
      values: oneEntryValues('+493012345678'),
    });

    await expectCoreError(
      core.entries.create({
        projectId: project.id,
        collectionId: collection.id,
        values: oneEntryValues('+493087654321'),
      }),
      'Conflict',
      `holds one Entry and already holds Entry "${entry.id}"`
    );
    // The refusal comes before anything is written, so the one Entry it
    // holds is still the one that was created first
    expect(
      await core.entries.count({
        projectId: project.id,
        collectionId: collection.id,
      })
    ).toBe(1);
    // And it is read the way every other Collection's Entries are
    const { list, total } = await core.entries.list({
      projectId: project.id,
      collectionId: collection.id,
    });
    expect(total).toBe(1);
    expect(list.map(({ id }) => id)).toEqual([entry.id]);
    await ensureCleanGitStatus(task, project.id);
  });

  it('holds a list of Entries in a Collection created without it', async function () {
    const project = await createProject();
    onTestFinished(project.destroy);
    const collection = await createCollection(project.id);
    const asset = await createAsset(project.id);

    expect(collection.holdsOneEntry).toBe(false);
    expect(
      await Fs.readJson(
        core.util.pathTo.collectionFile(project.id, collection.id)
      )
    ).toMatchObject({ holdsOneEntry: false });
    await createEntry(project.id, collection.id, asset.id);
    await createEntry(project.id, collection.id, asset.id);

    expect(
      await core.entries.count({
        projectId: project.id,
        collectionId: collection.id,
      })
    ).toBe(2);
  });

  it('never becomes a list, and a list never becomes one', async function ({
    task,
  }) {
    const project = await createProject();
    onTestFinished(project.destroy);
    const single = await createOneEntryCollection(project.id);
    const list = await createCollection(project.id);

    await expectCoreError(
      core.collections.update({
        ...collectionUpdateProps(project.id, single),
        holdsOneEntry: false,
      }),
      'Conflict',
      'holds one Entry. It is set when the Collection is created'
    );
    await expectCoreError(
      core.collections.update({
        ...collectionUpdateProps(project.id, list),
        holdsOneEntry: true,
      }),
      'Conflict',
      'holds one Entry. It is set when the Collection is created'
    );

    // An update repeating what the Collection was created as goes through,
    // which is what every caller sending a Collection back does
    const updated = await core.collections.update({
      ...collectionUpdateProps(project.id, single),
      description: { en: 'How to reach us today', de: 'Wie man uns erreicht' },
    });
    expect(updated.holdsOneEntry).toBe(true);

    // And leaving it out keeps it too, which is what a caller sending only
    // the fields it edits does
    const kept = await core.collections.update({
      projectId: project.id,
      id: single.id,
      icon: single.icon,
      name: single.name,
      description: single.description,
      slug: single.slug,
      entryTitleFieldDefinitionId: single.entryTitleFieldDefinitionId,
      fieldDefinitions: single.fieldDefinitions,
    });
    expect(kept.holdsOneEntry).toBe(true);
    expect(
      (await core.collections.read({ projectId: project.id, id: list.id }))
        .holdsOneEntry
    ).toBe(false);
    await ensureCleanGitStatus(task, project.id);
  });

  it('travels in a Contract, which holds a Collection as it is', async function () {
    const project = await createProject();
    onTestFinished(project.destroy);
    const single = await createOneEntryCollection(project.id);

    const contract = await core.contracts.export({
      projectId: project.id,
      name: '@acme/one-off-site',
      version: '1.0.0',
      destinationType: 'website',
    });

    expect(
      contract.collections.map(({ id, holdsOneEntry }) => ({
        id,
        holdsOneEntry,
      }))
    ).toEqual([{ id: single.id, holdsOneEntry: true }]);
  });

  it('refuses a collection.json carrying the old key, naming the file and the key', async function () {
    const project = await createProject();
    onTestFinished(project.destroy);
    const older = await writeCollectionWithTheOldKey(project.id);

    // The refusal names the file it read and the key that file misses, rather
    // than reading the Collection as one holding a list
    await expectCoreError(
      core.collections.read({ projectId: project.id, id: older.id }),
      'Internal',
      'holdsOneEntry'
    );
    await expectCoreError(
      core.collections.read({ projectId: project.id, id: older.id }),
      'Internal',
      older.filePath
    );
    const page = await core.collections.list({
      projectId: project.id,
      limit: 0,
    });
    expect(page.list.map(({ id }) => id)).not.toContain(older.id);
    expect(page.unreadable.map(({ id }) => id)).toEqual([older.id]);
  });

  it('refuses a theme Contract carrying the old key, naming the file and the key', async function () {
    const project = await createProject();
    onTestFinished(project.destroy);
    await createOneEntryCollection(project.id);
    const contract = await core.contracts.export({
      projectId: project.id,
      name: '@acme/one-off-site',
      version: '1.0.0',
      destinationType: 'website',
    });
    const theme = await createFakeTheme();
    await theme.release({
      tag: 'v1.0.0',
      files: contractFileWithTheOldKey(contract),
    });

    await expectCoreError(
      core.contracts.readFromTheme({ url: theme.url }),
      'BadRequest',
      'is no Contract'
    );
    await expectCoreError(
      core.contracts.readFromTheme({ url: theme.url }),
      'BadRequest',
      'holdsOneEntry'
    );
    // The file it read and the tag it read it at, so the person knows which
    // theme and which of its versions to export again
    await expectCoreError(
      core.contracts.readFromTheme({ url: theme.url }),
      'BadRequest',
      `The ${CONTRACT_FILE_NAME} of the theme at "v1.0.0"`
    );
    // So adding the website the theme states stops there too
    await expectCoreError(
      core.destinations.create({
        projectId: project.id,
        name: 'one-off.example',
        url: theme.url,
      }),
      'BadRequest',
      'holdsOneEntry'
    );
  });

  it('refuses a kept Contract copy carrying the old key, naming where it is', async function () {
    const project = await createProject();
    onTestFinished(project.destroy);
    await createOneEntryCollection(project.id);
    const contract = await core.contracts.export({
      projectId: project.id,
      name: '@acme/one-off-site',
      version: '1.0.0',
      destinationType: 'website',
    });
    const commit = 'a1b2c3d';
    const id = await writeKeptContract({
      projectId: project.id,
      url: 'https://example.test/one-off-site.git',
      contracts: [contract],
      commit,
    });
    // The copy as a pull of an older Project's Contract lands it, written
    // outside Core so nothing of this Core ever cached it
    await Fs.outputJson(
      core.util.pathTo.contractVersionFile(project.id, id, contract.version),
      { version: contract.version, commit, contract: withTheOldKey(contract) }
    );

    await expectCoreError(
      core.contracts.readVersion({
        projectId: project.id,
        id,
        version: contract.version,
      }),
      'Internal',
      'holdsOneEntry'
    );
    // The copy's own file, which carries the Contract id and the version in
    // its path, so the person knows which copy to rename the key in
    await expectCoreError(
      core.contracts.readVersion({
        projectId: project.id,
        id,
        version: contract.version,
      }),
      'Internal',
      core.util.pathTo.contractVersionFile(project.id, id, contract.version)
    );
  });
});
