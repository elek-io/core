import Path from 'node:path';
import Fs from 'fs-extra';
import {
  afterAll,
  afterEach,
  assert,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';
import { ZodError } from 'zod';
import ElekIoCore from '../index.node.js';
import { CoreError } from '../util/shared.js';
import core, {
  flattenFieldDefinitions,
  type Asset,
  type Collection,
  type Entry,
  type FieldDefinitionOrGroup,
  type Project,
  uuid,
} from '../test/setup.js';
import {
  collectionUpdateProps,
  createAsset,
  createCollection,
  createComponent,
  createEntry,
  createProject,
  ensureCleanGitStatus,
  expectCoreError,
  getFileHash,
  titleFieldDefinition,
} from '../test/util.js';

describe('CollectionService', function () {
  let project: Project & { destroy: () => Promise<void> };
  let collection: Collection;

  beforeAll(async function () {
    project = await createProject();
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('should be able to create a new Collection', async function () {
    collection = await createCollection(project.id);

    expect(collection.id).toBeDefined();
  });

  it('should be able to read a Collection', async function () {
    const readCollection = await core.collections.read({
      projectId: project.id,
      id: collection.id,
    });

    expect(readCollection.name.singular.en).toEqual(
      collection.name.singular.en
    );
  });

  it('should be able to update a Collection', async function () {
    collection.description.en =
      'The title should be short and catchy, to grab the users attention.';
    collection = await core.collections.update(
      collectionUpdateProps(project.id, collection)
    );

    expect(collection.description.en).toEqual(
      'The title should be short and catchy, to grab the users attention.'
    );
  });

  it('refuses a whole Collection that was read, naming the keys update does not take', async function () {
    const read = await core.collections.read({
      projectId: project.id,
      id: collection.id,
    });
    // What every caller used to send back, which carried four keys only the
    // file holds. TypeScript does not check a key in a spread
    const updating = core.collections.update({
      ...read,
      ...collectionUpdateProps(project.id, read),
      icon: 'newspaper',
    });

    await expect(updating).rejects.toMatchObject({ type: 'BadRequest' });
    await expect(updating).rejects.toThrow('objectType');
    await expect(updating).rejects.toThrow('coreVersion');
    await expect(updating).rejects.toThrow('created');
    await expect(updating).rejects.toThrow('updated');
    // The keys are on the cause as well, so an app names them itself
    const refusal = await updating.catch((error: unknown) => error);
    const cause = refusal instanceof CoreError ? refusal.cause : null;
    expect(cause).toBeInstanceOf(ZodError);
    expect(cause instanceof ZodError ? cause.issues : []).toEqual([
      expect.objectContaining({
        code: 'unrecognized_keys',
        keys: ['objectType', 'coreVersion', 'created', 'updated'],
      }),
    ]);
    expect(
      (
        await core.collections.read({
          projectId: project.id,
          id: collection.id,
        })
      ).icon
    ).not.toEqual('newspaper');
  });

  it('takes the same change with the keys update names, as the docs show', async function () {
    const read = await core.collections.read({
      projectId: project.id,
      id: collection.id,
    });

    const updated = await core.collections.update({
      projectId: project.id,
      id: read.id,
      name: read.name,
      slug: read.slug,
      description: read.description,
      icon: 'newspaper',
      fieldDefinitions: read.fieldDefinitions,
      entryTitleFieldDefinitionId: read.entryTitleFieldDefinitionId,
    });

    expect(updated.icon).toEqual('newspaper');
    collection = await core.collections.update({
      ...collectionUpdateProps(project.id, updated),
      icon: read.icon,
    });
  });

  it('should be able to get a Collection of a specific commit', async function () {
    const history = await core.collections.history({
      projectId: project.id,
      id: collection.id,
    });
    const collectionFromHistory = await core.collections.read({
      projectId: project.id,
      id: collection.id,
      commitHash: history.at(-1)?.hash,
    });

    expect(collectionFromHistory.description.en).toEqual(
      'A Collection that contains our Products'
    );
  });

  it('should be able to list all Collections', async function () {
    const collections = await core.collections.list({
      projectId: project.id,
    });

    expect(collections.list.length).toEqual(1);
    expect(collections.total).toEqual(1);
    expect(collections.list.find((a) => a.id === collection.id)?.id).toEqual(
      collection.id
    );
  });

  it('should be able to count all Collections', async function () {
    const counted = await core.collections.count({
      projectId: project.id,
    });

    expect(counted).toEqual(1);
  });

  it('should be able to identify a Collection', function () {
    expect(core.collections.isCollection(collection)).toEqual(true);
    expect(core.collections.isCollection({ objectType: 'collection' })).toEqual(
      false
    );
  });

  it('should be able to delete a Collection', async function () {
    await core.collections.delete({
      projectId: project.id,
      id: collection.id,
    });

    expect(
      await Fs.pathExists(
        core.util.pathTo.collection(project.id, collection.id)
      )
    ).toBe(false);
    expect(
      await Fs.pathExists(
        core.util.pathTo.collectionFile(project.id, collection.id)
      )
    ).toBe(false);
  });
});

describe('CollectionService - resolveCollectionId', function () {
  let project: Project & { destroy: () => Promise<void> };
  let collection: Collection;

  beforeAll(async function () {
    project = await createProject();
    collection = await createCollection(project.id);
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('should resolve a collection by UUID', async function () {
    const resolvedId = await core.collections.resolveCollectionId({
      projectId: project.id,
      idOrSlug: collection.id,
    });

    expect(resolvedId).toEqual(collection.id);
  });

  it('should resolve a collection by slug', async function () {
    const resolvedId = await core.collections.resolveCollectionId({
      projectId: project.id,
      idOrSlug: collection.slug.plural,
    });

    expect(resolvedId).toEqual(collection.id);
  });

  it('should return error when resolving a non-existent identifier', async function () {
    await expect(
      core.collections.resolveCollectionId({
        projectId: project.id,
        idOrSlug: 'non-existent-slug',
      })
    ).rejects.toThrow();
  });

  it('should return error when resolving a non-existent UUID', async function () {
    const fakeUuid = uuid();
    await expect(
      core.collections.resolveCollectionId({
        projectId: project.id,
        idOrSlug: fakeUuid,
      })
    ).rejects.toThrow();
  });
});

describe('CollectionService - readBySlug', function () {
  let project: Project & { destroy: () => Promise<void> };
  let collection: Collection;

  beforeAll(async function () {
    project = await createProject();
    collection = await createCollection(project.id);
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('should read a collection by its slug', async function () {
    const readCollection = await core.collections.readBySlug({
      projectId: project.id,
      slug: collection.slug.plural,
    });

    expect(readCollection.id).toEqual(collection.id);
    expect(readCollection.slug.plural).toEqual(collection.slug.plural);
  });

  it('refuses a key readBySlug does not know, and names it', async function () {
    // The slug index would have answered, and the misspelled commit it was
    // asked to read at would have been dropped
    const misspelled = { commitHsh: 'abc' };
    const reading = core.collections.readBySlug({
      projectId: project.id,
      slug: collection.slug.plural,
      ...misspelled,
    });

    await expect(reading).rejects.toMatchObject({ type: 'BadRequest' });
    await expect(reading).rejects.toThrow('commitHsh');
  });

  it('refuses a key resolveCollectionId does not know, and names it', async function () {
    const misspelled = { idOrSlugg: collection.slug.plural };
    const resolving = core.collections.resolveCollectionId({
      projectId: project.id,
      idOrSlug: collection.slug.plural,
      ...misspelled,
    });

    await expect(resolving).rejects.toMatchObject({ type: 'BadRequest' });
    await expect(resolving).rejects.toThrow('idOrSlugg');
  });

  it('should return error when reading by a non-existent slug', async function () {
    await expect(
      core.collections.readBySlug({
        projectId: project.id,
        slug: 'non-existent-slug',
      })
    ).rejects.toThrow();
  });
});

describe('CollectionService - slug uniqueness', function () {
  let project: Project & { destroy: () => Promise<void> };
  let collection: Collection;

  beforeAll(async function () {
    project = await createProject();
    collection = await createCollection(project.id);
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('should reject creating a second collection with the same slug', async function () {
    const someFieldId = uuid();
    await expect(
      core.collections.create({
        projectId: project.id,
        icon: 'home',
        name: {
          singular: { en: 'Duplicate', de: 'Duplicate' },
          plural: { en: 'Duplicates', de: 'Duplicates' },
        },
        slug: {
          singular: 'duplicate',
          plural: collection.slug.plural, // same as existing
        },
        description: {
          en: 'A duplicate slug collection',
          de: 'A duplicate slug collection',
        },
        entryTitleFieldDefinitionId: someFieldId,
        fieldDefinitions: [
          {
            id: someFieldId,
            slug: 'some-field',
            valueType: 'string',
            label: { en: 'Field', de: 'Field' },
            description: { en: 'Field', de: 'Field' },
            fieldType: 'text',
            inputWidth: '12',
            isDisabled: false,
            isRequired: false,
            isUnique: false,
            min: null,
            max: null,
            defaultValue: null,
          },
        ],
      })
    ).rejects.toMatchObject({
      type: 'Conflict',
      // Every holder by id, never the slug the caller sent, which the
      // service boundary would log. See contributing/logging.md
      cause: [collection.id],
      message: expect.not.stringContaining(collection.slug.plural) as string,
    });
  });

  it('rejects a plural slug that is not canonical already', async function () {
    // The slug a Collection is stored and checked under is the one that was
    // sent, so the schema takes no string a slugifier would still change
    const someFieldId = uuid();
    await expect(
      core.collections.create({
        projectId: project.id,
        icon: 'home',
        name: {
          singular: { en: 'Loud', de: 'Loud' },
          plural: { en: 'Louds', de: 'Louds' },
        },
        slug: { singular: 'loud', plural: 'Not A Slug' },
        description: { en: 'A loud slug', de: 'A loud slug' },
        entryTitleFieldDefinitionId: someFieldId,
        fieldDefinitions: [titleFieldDefinition(someFieldId)],
      })
    ).rejects.toMatchObject({ type: 'BadRequest' });
  });

  it('should reject updating a collection slug to conflict with an existing one', async function () {
    // Create a second collection with a different slug
    const otherFieldId = uuid();
    const secondCollection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Other', de: 'Other' },
        plural: { en: 'Others', de: 'Others' },
      },
      slug: {
        singular: 'other',
        plural: 'others',
      },
      description: { en: 'Another collection', de: 'Another collection' },
      entryTitleFieldDefinitionId: otherFieldId,
      fieldDefinitions: [
        {
          id: otherFieldId,
          slug: 'other-field',
          valueType: 'string',
          label: { en: 'Field', de: 'Field' },
          description: { en: 'Field', de: 'Field' },
          fieldType: 'text',
          inputWidth: '12',
          isDisabled: false,
          isRequired: false,
          isUnique: false,
          min: null,
          max: null,
          defaultValue: null,
        },
      ],
    });

    // Try to update it to use the first collection's slug
    await expect(
      core.collections.update({
        ...collectionUpdateProps(project.id, secondCollection),
        slug: {
          singular: secondCollection.slug.singular,
          plural: collection.slug.plural, // conflict
        },
      })
    ).rejects.toMatchObject({ type: 'Conflict', cause: [collection.id] });

    // Clean up
    await core.collections.delete({
      projectId: project.id,
      id: secondCollection.id,
    });
  });
});

describe('CollectionService - a Collection that does not read', function () {
  let project: Project & { destroy: () => Promise<void> };

  beforeAll(async function () {
    project = await createProject();
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  /** A Collection under the slugs given, with one text field */
  async function collectionNamed(
    on: ElekIoCore,
    slug: { singular: string; plural: string }
  ) {
    const fieldDefinitionId = uuid();
    return on.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: slug.singular, de: slug.singular },
        plural: { en: slug.plural, de: slug.plural },
      },
      slug,
      description: { en: slug.plural, de: slug.plural },
      entryTitleFieldDefinitionId: fieldDefinitionId,
      fieldDefinitions: [titleFieldDefinition(fieldDefinitionId)],
    });
  }

  it('refuses a write that claims a slug while a Collection of the Project does not read', async function () {
    const unreadable = await collectionNamed(core, {
      singular: 'older',
      plural: 'olders',
    });
    const other = await collectionNamed(core, {
      singular: 'other',
      plural: 'others',
    });
    const filePath = core.util.pathTo.collectionFile(project.id, unreadable.id);
    const asWritten = await Fs.readFile(filePath, 'utf8');
    const { slug: _, ...withoutTheSlug } = JSON.parse(asWritten) as Record<
      string,
      unknown
    >;
    await Fs.writeFile(filePath, JSON.stringify(withoutTheSlug, null, 2));

    // A Core of its own, because the one that wrote the file still holds it
    const reader = new ElekIoCore({ log: { level: 'debug' } });
    try {
      // A read, a list and a delete claim no slug either, so the Project
      // stays open to the repair rather than closing around it
      await expect(
        reader.collections.read({ projectId: project.id, id: other.id })
      ).resolves.toMatchObject({ id: other.id });
      const listed = await reader.collections.list({
        projectId: project.id,
        limit: 0,
      });
      expect(listed.unreadable.map(({ id }) => id)).toEqual([unreadable.id]);
      expect(listed.list.map(({ id }) => id)).toContain(other.id);
      const spare = await collectionNamed(core, {
        singular: 'spare',
        plural: 'spares',
      });
      await expect(
        reader.collections.delete({ projectId: project.id, id: spare.id })
      ).resolves.toBeUndefined();
      // The slug the unreadable Collection carries is unknown, so no write
      // can keep a slug free while it is there
      await expectCoreError(
        collectionNamed(reader, { singular: 'olde', plural: 'oldes' }),
        'PreconditionFailed',
        `"${unreadable.id}"`,
        'unreadable_objects'
      );
      await expectCoreError(
        reader.collections.update({
          ...collectionUpdateProps(project.id, other),
          slug: { singular: 'another', plural: 'anothers' },
        }),
        'PreconditionFailed',
        `"${unreadable.id}"`,
        'unreadable_objects'
      );
      // An update that keeps its own slug claims none, so it still goes
      // through and the Collection stays editable while the repair waits
      await expect(
        reader.collections.update({
          ...collectionUpdateProps(project.id, other),
          description: { en: 'A new description', de: 'A new description' },
        })
      ).resolves.toMatchObject({
        slug: { singular: 'other', plural: 'others' },
      });
      // A Component carries a slug of its own kind, which this file is none
      // of, so a Component write goes through
      await expect(
        reader.components.create({
          projectId: project.id,
          name: { en: 'Beside', de: 'Beside' },
          slug: 'beside-an-unreadable-collection',
          description: null,
          fieldDefinitions: [],
        })
      ).resolves.toMatchObject({ slug: 'beside-an-unreadable-collection' });
      // Once the file reads again the next claim goes through, on the Core
      // that just refused rather than a restarted one
      await Fs.writeFile(filePath, asWritten);
      await expect(
        collectionNamed(reader, { singular: 'repaired', plural: 'repaireds' })
      ).resolves.toMatchObject({ slug: { plural: 'repaireds' } });
    } finally {
      // Back to what Core wrote, so the Project is left as it was found
      await Fs.writeFile(filePath, asWritten);
      await reader.dispose();
    }
  });

  it('names every Collection of the Project it cannot read', async function () {
    const first = await collectionNamed(core, {
      singular: 'mute',
      plural: 'mutes',
    });
    const second = await collectionNamed(core, {
      singular: 'blind',
      plural: 'blinds',
    });
    const broken = [first, second].map(({ id }) => ({
      id,
      filePath: core.util.pathTo.collectionFile(project.id, id),
    }));
    const asWritten = await Promise.all(
      broken.map(({ filePath }) => Fs.readFile(filePath, 'utf8'))
    );
    await Promise.all(
      broken.map(async ({ filePath }, index) => {
        const { slug: _, ...withoutTheSlug } = JSON.parse(
          asWritten[index] ?? ''
        ) as Record<string, unknown>;
        await Fs.writeFile(filePath, JSON.stringify(withoutTheSlug, null, 2));
      })
    );

    // A Core of its own, because the one that wrote the files still holds them
    const reader = new ElekIoCore({ log: { level: 'debug' } });
    try {
      const error = await collectionNamed(reader, {
        singular: 'seeing',
        plural: 'seeings',
      }).then(
        () => null,
        (caught: unknown) => caught
      );

      expect(error).toBeInstanceOf(CoreError);
      assert(error instanceof CoreError);
      expect(error.type).toEqual('PreconditionFailed');
      expect(error.reason).toEqual('unreadable_objects');
      // Both of them in the one refusal, so an app can say every file to
      // repair rather than one of them per try
      expect(error.message).toContain(first.id);
      expect(error.message).toContain(second.id);
      expect(error.cause).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: first.id }),
          expect.objectContaining({ id: second.id }),
        ])
      );
    } finally {
      // Back to what Core wrote, so the Project is left as it was found
      await Promise.all(
        broken.map(({ filePath }, index) =>
          Fs.writeFile(filePath, asWritten[index] ?? '')
        )
      );
      await reader.dispose();
    }
  });

  it('frees the slug of a Collection that does not read when it is deleted', async function () {
    const unreadable = await collectionNamed(core, {
      singular: 'gone',
      plural: 'gones',
    });
    const filePath = core.util.pathTo.collectionFile(project.id, unreadable.id);
    const asWritten = await Fs.readFile(filePath, 'utf8');
    const { slug: _, ...withoutTheSlug } = JSON.parse(asWritten) as Record<
      string,
      unknown
    >;
    await Fs.writeFile(filePath, JSON.stringify(withoutTheSlug, null, 2));

    // A Core of its own, because the one that wrote the file still holds it
    const reader = new ElekIoCore({ log: { level: 'debug' } });
    try {
      await expectCoreError(
        collectionNamed(reader, { singular: 'gone', plural: 'gones' }),
        'PreconditionFailed',
        `"${unreadable.id}"`,
        'unreadable_objects'
      );
      // Deleting it is the way through besides the repair, and it takes the
      // slug nobody could read with it
      await reader.collections.delete({
        projectId: project.id,
        id: unreadable.id,
      });

      await expect(
        collectionNamed(reader, { singular: 'gone', plural: 'gones' })
      ).resolves.toMatchObject({ slug: { plural: 'gones' } });
    } finally {
      await reader.dispose();
    }
  });

  it('names every Collection that holds a slug two of them share', async function () {
    const first = await collectionNamed(core, {
      singular: 'shared',
      plural: 'shareds',
    });
    const second = await collectionNamed(core, {
      singular: 'own',
      plural: 'owns',
    });
    // A second holder, as a merge or a hand edit can leave one, which no
    // write of Core makes on its own
    const secondPath = core.util.pathTo.collectionFile(project.id, second.id);
    const asWritten = await Fs.readFile(secondPath, 'utf8');
    await Fs.writeFile(
      secondPath,
      JSON.stringify(
        {
          ...(JSON.parse(asWritten) as object),
          slug: { singular: 'own', plural: 'shareds' },
        },
        null,
        2
      )
    );
    const projectPath = core.util.pathTo.project(project.id);
    await core.git.add(projectPath, [secondPath]);
    await core.git.commit(projectPath, {
      method: 'update',
      reference: { objectType: 'collection', id: second.id },
    });

    // A Core of its own, because the one that wrote the file still holds it
    const reader = new ElekIoCore({ log: { level: 'debug' } });
    try {
      const error = await collectionNamed(reader, {
        singular: 'third',
        plural: 'shareds',
      }).then(
        () => null,
        (caught: unknown) => caught
      );

      expect(error).toBeInstanceOf(CoreError);
      assert(error instanceof CoreError);
      expect(error.type).toEqual('Conflict');
      expect(error.message).toContain(first.id);
      expect(error.message).toContain(second.id);
      expect(error.cause).toEqual([first.id, second.id].toSorted());
      // The slug is made from what a User typed, so it stays out of the
      // message the service boundary logs
      expect(error.message).not.toContain('shareds');
    } finally {
      await reader.dispose();
    }
  });
});

describe('CollectionService - fieldDefinition slug uniqueness', function () {
  let project: Project & { destroy: () => Promise<void> };

  beforeAll(async function () {
    project = await createProject();
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('should reject creating a collection with duplicate fieldDefinition slugs', async function () {
    const firstFieldId = uuid();
    await expect(
      core.collections.create({
        projectId: project.id,
        icon: 'home',
        name: {
          singular: { en: 'Item', de: 'Item' },
          plural: { en: 'Items', de: 'Items' },
        },
        slug: {
          singular: 'item',
          plural: 'items',
        },
        description: { en: 'Test', de: 'Test' },
        entryTitleFieldDefinitionId: firstFieldId,
        fieldDefinitions: [
          {
            id: firstFieldId,
            slug: 'duplicate-slug',
            valueType: 'string',
            label: { en: 'Field 1', de: 'Field 1' },
            description: { en: 'Field 1', de: 'Field 1' },
            fieldType: 'text',
            inputWidth: '12',
            isDisabled: false,
            isRequired: false,
            isUnique: false,
            min: null,
            max: null,
            defaultValue: null,
          },
          {
            id: uuid(),
            slug: 'duplicate-slug',
            valueType: 'string',
            label: { en: 'Field 2', de: 'Field 2' },
            description: { en: 'Field 2', de: 'Field 2' },
            fieldType: 'text',
            inputWidth: '12',
            isDisabled: false,
            isRequired: false,
            isUnique: false,
            min: null,
            max: null,
            defaultValue: null,
          },
        ],
      })
    ).rejects.toThrow();
  });

  it('should reject updating a collection with duplicate fieldDefinition slugs', async function () {
    const fieldAId = uuid();
    const collection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Widget', de: 'Widget' },
        plural: { en: 'Widgets', de: 'Widgets' },
      },
      slug: {
        singular: 'widget',
        plural: 'widgets',
      },
      description: { en: 'Test', de: 'Test' },
      entryTitleFieldDefinitionId: fieldAId,
      fieldDefinitions: [
        {
          id: fieldAId,
          slug: 'field-a',
          valueType: 'string',
          label: { en: 'Field A', de: 'Field A' },
          description: { en: 'Field A', de: 'Field A' },
          fieldType: 'text',
          inputWidth: '12',
          isDisabled: false,
          isRequired: false,
          isUnique: false,
          min: null,
          max: null,
          defaultValue: null,
        },
        {
          id: uuid(),
          slug: 'field-b',
          valueType: 'string',
          label: { en: 'Field B', de: 'Field B' },
          description: { en: 'Field B', de: 'Field B' },
          fieldType: 'text',
          inputWidth: '12',
          isDisabled: false,
          isRequired: false,
          isUnique: false,
          min: null,
          max: null,
          defaultValue: null,
        },
      ],
    });

    // Rename field-b to field-a (duplicate)
    const updatedFieldDefs = collection.fieldDefinitions.map((fd) => ({
      ...fd,
      slug: 'field-a',
    }));

    await expect(
      core.collections.update({
        ...collectionUpdateProps(project.id, collection),
        fieldDefinitions: updatedFieldDefs,
      })
    ).rejects.toThrow();

    // Clean up
    await core.collections.delete({
      projectId: project.id,
      id: collection.id,
    });
  });
});

describe('CollectionService - fieldDefinition slug rename cascade', function () {
  let project: Project & { destroy: () => Promise<void> };
  let asset: Asset;
  let collection: Collection;
  let entry: Entry;

  beforeAll(async function () {
    project = await createProject();
    asset = await createAsset(project.id);
    collection = await createCollection(project.id);
    entry = await createEntry(project.id, collection.id, asset.id);
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('should rename entry value keys when a fieldDefinition slug is renamed', async function () {
    const oldSlugs = Object.keys(entry.values);
    const targetFieldDef = flattenFieldDefinitions(
      collection.fieldDefinitions
    )[0]!;
    const oldSlug = targetFieldDef.slug;
    const newSlug = 'renamed-field';

    // Update the collection with a renamed field definition slug
    const updatedFieldDefs = collection.fieldDefinitions.map((fd) => {
      if (fd.id === targetFieldDef.id) {
        return { ...fd, slug: newSlug };
      }
      return fd;
    });

    collection = await core.collections.update({
      ...collectionUpdateProps(project.id, collection),
      fieldDefinitions: updatedFieldDefs,
    });

    // Read the entry and verify the value key was renamed
    const updatedEntry = await core.entries.read({
      projectId: project.id,
      collectionId: collection.id,
      id: entry.id,
    });

    expect(updatedEntry.values[newSlug]).toBeDefined();
    expect(updatedEntry.values[oldSlug]).toBeUndefined();

    // All other keys should still be present
    const newSlugs = Object.keys(updatedEntry.values);
    expect(newSlugs.length).toEqual(oldSlugs.length);

    entry = updatedEntry;
  });

  it('should rename multiple field definition slugs simultaneously', async function () {
    // Rename two field definitions at once
    const firstFd = flattenFieldDefinitions(collection.fieldDefinitions)[0]!;
    const secondFd = flattenFieldDefinitions(collection.fieldDefinitions)[1]!;
    const newSlug1 = 'multi-rename-a';
    const newSlug2 = 'multi-rename-b';

    const updatedFieldDefs = collection.fieldDefinitions.map((fd) => {
      if (fd.id === firstFd.id) return { ...fd, slug: newSlug1 };
      if (fd.id === secondFd.id) return { ...fd, slug: newSlug2 };
      return fd;
    });

    collection = await core.collections.update({
      ...collectionUpdateProps(project.id, collection),
      fieldDefinitions: updatedFieldDefs,
    });

    const updatedEntry = await core.entries.read({
      projectId: project.id,
      collectionId: collection.id,
      id: entry.id,
    });

    expect(updatedEntry.values[newSlug1]).toBeDefined();
    expect(updatedEntry.values[newSlug2]).toBeDefined();
    expect(updatedEntry.values[firstFd.slug]).toBeUndefined();
    expect(updatedEntry.values[secondFd.slug]).toBeUndefined();

    entry = updatedEntry;
  });
});

describe('CollectionService - slug index', function () {
  let project: Project & { destroy: () => Promise<void> };
  let collection: Collection;

  beforeAll(async function () {
    project = await createProject();
    collection = await createCollection(project.id);
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('should resolve a Collection by slug with nothing on disk', async function () {
    // The index is a per Core instance cache rebuilt from the Collection
    // folders, so there is no file behind it to go stale
    expect(
      await Fs.pathExists(
        Path.join(core.util.pathTo.collections(project.id), 'slug.index.json')
      )
    ).toBe(false);

    await expect(
      core.collections.readBySlug({
        projectId: project.id,
        slug: collection.slug.plural,
      })
    ).resolves.toMatchObject({ id: collection.id });
  });

  it('should stop resolving a Collection by slug after deletion', async function () {
    const tempTitleFieldId = uuid();
    const tempCollection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Temp', de: 'Temp' },
        plural: { en: 'Temps', de: 'Temps' },
      },
      slug: {
        singular: 'temp',
        plural: 'temps',
      },
      description: { en: 'Temporary', de: 'Temporary' },
      entryTitleFieldDefinitionId: tempTitleFieldId,
      fieldDefinitions: [titleFieldDefinition(tempTitleFieldId)],
    });

    await expect(
      core.collections.readBySlug({ projectId: project.id, slug: 'temps' })
    ).resolves.toMatchObject({ id: tempCollection.id });

    await core.collections.delete({
      projectId: project.id,
      id: tempCollection.id,
    });

    await expect(
      core.collections.readBySlug({ projectId: project.id, slug: 'temps' })
    ).rejects.toMatchObject({ type: 'NotFound' });
  });
});

describe('CollectionService - update entry resolutions', function () {
  let project: Project & { destroy: () => Promise<void> };
  let collectionId: string;
  let entryId: string;
  let titleFieldId: string;

  // Adds a new REQUIRED field with no default, which cannot be auto-resolved
  // for the existing entry (missing_required issue per transformEntryValues).
  const collectionWithRequiredSummary = () => ({
    projectId: project.id,
    id: collectionId,
    icon: 'home' as const,
    name: {
      singular: { en: 'Article', de: 'Article' },
      plural: { en: 'Articles', de: 'Articles' },
    },
    description: { en: 'Articles', de: 'Articles' },
    slug: { singular: 'article', plural: 'articles' },
    entryTitleFieldDefinitionId: titleFieldId,
    fieldDefinitions: [
      {
        id: titleFieldId,
        slug: 'title',
        valueType: 'string' as const,
        fieldType: 'text' as const,
        label: { en: 'Title', de: 'Title' },
        description: null,
        defaultValue: null,
        isRequired: true,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12' as const,
        min: null,
        max: null,
      },
      {
        id: uuid(),
        slug: 'summary',
        valueType: 'string' as const,
        fieldType: 'text' as const,
        label: { en: 'Summary', de: 'Summary' },
        description: null,
        defaultValue: null,
        isRequired: true,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12' as const,
        min: null,
        max: null,
      },
    ],
  });

  beforeAll(async function () {
    project = await createProject('CollectionService Resolutions Test');

    titleFieldId = uuid();
    const collection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Article', de: 'Article' },
        plural: { en: 'Articles', de: 'Articles' },
      },
      description: { en: 'Articles', de: 'Articles' },
      slug: { singular: 'article', plural: 'articles' },
      entryTitleFieldDefinitionId: titleFieldId,
      fieldDefinitions: [
        {
          id: titleFieldId,
          slug: 'title',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Title', de: 'Title' },
          description: null,
          defaultValue: null,
          isRequired: true,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
      ],
    });
    collectionId = collection.id;

    const entry = await core.entries.create({
      projectId: project.id,
      collectionId,
      values: {
        title: {
          objectType: 'value',
          valueType: 'string',
          content: { en: 'Hello', de: 'Hallo' },
        },
      },
    });
    entryId = entry.id;
  });

  afterAll(async function () {
    await project.destroy();
  });

  it('throws a conflict when field changes need unresolved entry resolutions', async function () {
    await expect(
      core.collections.update(collectionWithRequiredSummary())
    ).rejects.toThrow(/require entry resolutions/);
  });

  it('rejects a resolution value that fails the new field schema', async function () {
    await expect(
      core.collections.update({
        ...collectionWithRequiredSummary(),
        resolutions: {
          // Generically a valid Value, but the wrong valueType for a string field.
          [entryId]: {
            summary: {
              objectType: 'value',
              valueType: 'number',
              content: { en: 1, de: 1 },
            },
          },
        },
      })
    ).rejects.toThrow(/Resolution validation failed/);
  });

  it('rejects a resolution naming a field the new definitions do not declare', async function () {
    // A stale slug used to be written into the Entry with no validation at
    // all, so it has to be caught at the boundary and leave every Entry
    // untouched
    const before = await core.entries.read({
      projectId: project.id,
      collectionId,
      id: entryId,
    });

    await expect(
      core.collections.update({
        ...collectionWithRequiredSummary(),
        resolutions: {
          [entryId]: {
            summary: {
              objectType: 'value',
              valueType: 'string',
              content: { en: 'Sum', de: 'Sum' },
            },
            'gone-away': {
              objectType: 'value',
              valueType: 'string',
              content: { en: 'Stale', de: 'Stale' },
            },
          },
        },
      })
    ).rejects.toMatchObject({ type: 'BadRequest' });

    const after = await core.entries.read({
      projectId: project.id,
      collectionId,
      id: entryId,
    });
    expect(after.values).toEqual(before.values);
  });
});

describe('CollectionService - cascade over a dynamic field', function () {
  let project: Project & { destroy: () => Promise<void> };
  let componentId: string;
  let collectionId: string;
  let entryId: string;
  let blocksFieldId: string;
  let titleFieldId: string;

  const blocksField = (max: number | null) => ({
    id: blocksFieldId,
    slug: 'blocks',
    valueType: 'component' as const,
    fieldType: 'dynamic' as const,
    label: { en: 'Blocks', de: 'Blocks' },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false as const,
    inputWidth: '12' as const,
    ofComponents: [componentId],
    min: null,
    max,
  });

  const titleField = () => ({
    id: titleFieldId,
    slug: 'title',
    valueType: 'string' as const,
    fieldType: 'text' as const,
    label: { en: 'Title', de: 'Title' },
    description: null,
    defaultValue: null,
    isRequired: true,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12' as const,
    min: null,
    max: null,
  });

  beforeAll(async function () {
    project = await createProject('CollectionService Dynamic Cascade Test');

    const component = await core.components.create({
      projectId: project.id,
      name: { en: 'Quote', de: 'Zitat' },
      slug: 'quote',
      description: null,
      fieldDefinitions: [
        {
          id: uuid(),
          slug: 'body',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Body', de: 'Text' },
          description: null,
          defaultValue: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
      ],
    });
    componentId = component.id;

    titleFieldId = uuid();
    blocksFieldId = uuid();
    const collection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Article', de: 'Artikel' },
        plural: { en: 'Articles', de: 'Artikel' },
      },
      description: { en: 'Articles', de: 'Artikel' },
      slug: { singular: 'article', plural: 'articles' },
      entryTitleFieldDefinitionId: titleFieldId,
      fieldDefinitions: [titleField(), blocksField(null)],
    });
    collectionId = collection.id;

    const entry = await core.entries.create({
      projectId: project.id,
      collectionId,
      values: {
        title: {
          objectType: 'value',
          valueType: 'string',
          content: { en: 'Hello', de: 'Hallo' },
        },
        blocks: {
          objectType: 'value',
          valueType: 'component',
          content: [
            {
              id: uuid(),
              componentId,
              values: {
                body: {
                  objectType: 'value',
                  valueType: 'string',
                  content: { en: 'Quoted', de: 'Zitiert' },
                },
              },
            },
          ],
        },
      },
    });
    entryId = entry.id;
  });

  afterAll(async function () {
    await project.destroy();
  });

  it('revalidates an updated dynamic field against its Components', async function () {
    // Changing any property marks the field updated, which re-validates
    // every existing value against the new schema. A component field needs
    // a resolver to build that schema, and without one the update ends as
    // Internal rather than doing what docs/schema-changes.md promises.
    await expect(
      core.collections.update({
        projectId: project.id,
        id: collectionId,
        icon: 'home',
        name: {
          singular: { en: 'Article', de: 'Artikel' },
          plural: { en: 'Articles', de: 'Artikel' },
        },
        description: { en: 'Articles', de: 'Artikel' },
        slug: { singular: 'article', plural: 'articles' },
        entryTitleFieldDefinitionId: titleFieldId,
        fieldDefinitions: [titleField(), blocksField(5)],
      })
    ).resolves.toMatchObject({ id: collectionId });

    // The item survives, because it still fits the new schema
    const entry = await core.entries.read({
      projectId: project.id,
      collectionId,
      id: entryId,
    });
    const blocks = entry.values['blocks'];
    assert(blocks?.valueType === 'component');
    expect(blocks.content).toHaveLength(1);
  });

  it('raises a constraint_violation rather than an Internal when it no longer fits', async function () {
    // The same path, on a value the new schema rejects. Core promises a
    // Conflict carrying the issue, not a failure to build the schema.
    await expect(
      core.collections.update({
        projectId: project.id,
        id: collectionId,
        icon: 'home',
        name: {
          singular: { en: 'Article', de: 'Artikel' },
          plural: { en: 'Articles', de: 'Artikel' },
        },
        description: { en: 'Articles', de: 'Artikel' },
        slug: { singular: 'article', plural: 'articles' },
        entryTitleFieldDefinitionId: titleFieldId,
        fieldDefinitions: [
          titleField(),
          { ...blocksField(5), min: 2, isRequired: true },
        ],
      })
    ).rejects.toMatchObject({ type: 'Conflict' });
  });
});

describe('AbstractIndexedEntityService - stale index cache', function () {
  let project: Project & { destroy: () => Promise<void> };
  // A second, independent Core instance that shares the same on-disk data
  // directory. Used to simulate another actor mutating disk behind the test
  // instance's cached index.
  let secondCore: ElekIoCore;

  const makeCollection = (
    core_: typeof core,
    plural: string,
    singular: string
  ) => {
    const titleFieldDefinitionId = uuid();
    return core_.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: singular, de: singular },
        plural: { en: plural, de: plural },
      },
      description: { en: plural, de: plural },
      slug: { singular, plural },
      entryTitleFieldDefinitionId: titleFieldDefinitionId,
      fieldDefinitions: [titleFieldDefinition(titleFieldDefinitionId)],
    });
  };

  beforeAll(async function () {
    project = await createProject('IndexedEntity Stale Cache Test');
    secondCore = new ElekIoCore({ log: { level: 'debug' } });
  });

  afterAll(async function () {
    await project.destroy();
    await secondCore.dispose();
  });

  it('rebuilds the index and retries when the cached index is stale', async function () {
    // Populate the test instance's cached index for this project.
    await makeCollection(core, 'firsts', 'first');

    // A second Core instance writes another Collection to the same data dir.
    // The test instance's cached index does not know about it yet.
    const second = await makeCollection(secondCore, 'seconds', 'second');

    // Resolving by slug misses the stale cache, then rebuilds from disk and
    // finds the Collection on the retry pass.
    const resolvedId = await core.collections.resolveCollectionId({
      projectId: project.id,
      idOrSlug: 'seconds',
    });
    expect(resolvedId).to.equal(second.id);
  });
});

describe('CollectionService - icon', function () {
  let project: Project & { destroy: () => Promise<void> };

  const collectionProps = (icon: string, singular: string, plural: string) => {
    const titleFieldDefinitionId = uuid();
    return {
      projectId: project.id,
      icon,
      name: {
        singular: { en: singular, de: singular },
        plural: { en: plural, de: plural },
      },
      slug: { singular, plural },
      description: { en: plural, de: plural },
      entryTitleFieldDefinitionId: titleFieldDefinitionId,
      fieldDefinitions: [titleFieldDefinition(titleFieldDefinitionId)],
    };
  };

  beforeAll(async function () {
    project = await createProject('CollectionService Icon Test');
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('should be able to create and update a Collection with any Lucide icon name', async function () {
    const created = await core.collections.create(
      collectionProps('newspaper', 'article', 'articles')
    );
    expect(created.icon).toEqual('newspaper');
    await expect(
      core.collections.read({ projectId: project.id, id: created.id })
    ).resolves.toMatchObject({ icon: 'newspaper' });

    const updated = await core.collections.update({
      ...collectionUpdateProps(project.id, created),
      icon: 'car',
    });
    expect(updated.icon).toEqual('car');

    // "settings" is a Lucide name and a reserved slug, so it proves the icon
    // follows the characters of a slug without taking its reserved words
    const renamed = await core.collections.update({
      ...collectionUpdateProps(project.id, updated),
      icon: 'settings',
    });
    expect(renamed.icon).toEqual('settings');
    await expect(
      core.collections.read({ projectId: project.id, id: created.id })
    ).resolves.toMatchObject({ icon: 'settings' });

    await core.collections.delete({ projectId: project.id, id: created.id });
  });

  it('should read a Collection stored with one of the two icons Core took before', async function () {
    for (const icon of ['home', 'plus']) {
      const created = await core.collections.create(
        collectionProps(icon, `thing-${icon}`, `things-${icon}`)
      );
      const filePath = core.util.pathTo.collectionFile(project.id, created.id);
      const hashBeforeRead = await getFileHash(filePath);

      await expect(
        core.collections.read({ projectId: project.id, id: created.id })
      ).resolves.toMatchObject({ icon });

      // Nothing migrates the stored name, so its file stays as it was
      // written and the read at the commit that wrote it answers the same
      expect(await Fs.readJson(filePath)).toMatchObject({ icon });
      expect(await getFileHash(filePath)).toEqual(hashBeforeRead);

      const history = await core.collections.history({
        projectId: project.id,
        id: created.id,
      });
      await expect(
        core.collections.read({
          projectId: project.id,
          id: created.id,
          commitHash: history.at(-1)?.hash,
        })
      ).resolves.toMatchObject({ icon });

      await core.collections.delete({ projectId: project.id, id: created.id });
    }
  });

  it('should refuse a create whose icon is no Lucide icon name and write nothing', async function () {
    const countBefore = await core.collections.count({
      projectId: project.id,
    });
    const foldersBefore = await Fs.readdir(
      core.util.pathTo.collections(project.id)
    );

    for (const icon of [
      '',
      'Newspaper',
      'my_icon',
      'news paper',
      '-newspaper',
      'newspaper-',
      'news--paper',
      'a'.repeat(65),
    ]) {
      await expect(
        core.collections.create(collectionProps(icon, 'refused', 'refuseds')),
        `Expected the icon "${icon}" to be refused`
      ).rejects.toMatchObject({ type: 'BadRequest' });
    }

    expect(await core.collections.count({ projectId: project.id })).toEqual(
      countBefore
    );
    expect(await Fs.readdir(core.util.pathTo.collections(project.id))).toEqual(
      foldersBefore
    );
  });

  it('should refuse an update whose icon is no Lucide icon name and keep the stored one', async function () {
    const created = await core.collections.create(
      collectionProps('house', 'house', 'houses')
    );

    await expect(
      core.collections.update({
        ...collectionUpdateProps(project.id, created),
        icon: 'House',
      })
    ).rejects.toMatchObject({ type: 'BadRequest' });

    await expect(
      core.collections.read({ projectId: project.id, id: created.id })
    ).resolves.toMatchObject({ icon: 'house' });

    await core.collections.delete({ projectId: project.id, id: created.id });
  });
});

describe('CollectionService - the field definition that titles an Entry', function () {
  let project: Project & { destroy: () => Promise<void> };

  /** A one-line text field definition, which can title an Entry. */
  const textFieldDefinition = (id: string, slug: string) => ({
    id,
    slug,
    valueType: 'string' as const,
    fieldType: 'text' as const,
    label: { en: slug, de: slug },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12' as const,
    min: null,
    max: null,
    defaultValue: null,
  });

  /** A `textarea` field definition, which cannot title an Entry. */
  const bodyFieldDefinition = (id: string) => ({
    ...textFieldDefinition(id, 'body'),
    fieldType: 'textarea' as const,
  });

  /** A `slug` field definition inside a group, which can title an Entry. */
  const groupedSlugFieldDefinition = (id: string) => ({
    isGroup: true as const,
    id: uuid(),
    label: { en: 'Address', de: 'Adresse' },
    description: null,
    fieldDefinitions: [
      {
        ...textFieldDefinition(id, 'permalink'),
        fieldType: 'slug' as const,
        isUnique: true as const,
        defaultValue: null,
        separator: '-',
        lowercase: true,
        decamelize: true,
        ofFieldDefinitions: [],
      },
    ],
  });

  const collectionProps = (
    singular: string,
    plural: string,
    entryTitleFieldDefinitionId: string,
    fieldDefinitions: FieldDefinitionOrGroup[]
  ) => ({
    projectId: project.id,
    icon: 'home',
    name: {
      singular: { en: singular, de: singular },
      plural: { en: plural, de: plural },
    },
    slug: { singular, plural },
    description: { en: plural, de: plural },
    entryTitleFieldDefinitionId,
    fieldDefinitions,
  });

  /** The Collections on disk, so a refused call can be shown to write none. */
  const collectionFolders = () =>
    Fs.readdir(core.util.pathTo.collections(project.id));

  beforeAll(async function () {
    project = await createProject('CollectionService Entry Title Test');
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('should create, read and update a Collection with the field definition that titles its Entries', async function () {
    const titleId = uuid();
    const permalinkId = uuid();
    const created = await core.collections.create(
      collectionProps('post', 'posts', titleId, [
        textFieldDefinition(titleId, 'title'),
        bodyFieldDefinition(uuid()),
        groupedSlugFieldDefinition(permalinkId),
      ])
    );
    expect(created.entryTitleFieldDefinitionId).toEqual(titleId);
    await expect(
      core.collections.read({ projectId: project.id, id: created.id })
    ).resolves.toMatchObject({ entryTitleFieldDefinitionId: titleId });

    // A field definition inside a group titles an Entry too
    const updated = await core.collections.update({
      ...collectionUpdateProps(project.id, created),
      entryTitleFieldDefinitionId: permalinkId,
    });
    expect(updated.entryTitleFieldDefinitionId).toEqual(permalinkId);
    await expect(
      core.collections.read({ projectId: project.id, id: created.id })
    ).resolves.toMatchObject({ entryTitleFieldDefinitionId: permalinkId });

    // The named field definition is not forced to be required, so an Entry
    // whose titling Value is empty in every language is accepted
    const emptyValue = {
      objectType: 'value' as const,
      valueType: 'string' as const,
      content: { en: null, de: null },
    };
    const entry = await core.entries.create({
      projectId: project.id,
      collectionId: created.id,
      values: { title: emptyValue, body: emptyValue, permalink: emptyValue },
    });

    await core.entries.delete({
      projectId: project.id,
      collectionId: created.id,
      id: entry.id,
    });
    await core.collections.delete({ projectId: project.id, id: created.id });
  });

  it('should refuse a create without that field definition and write nothing', async function () {
    const foldersBefore = await collectionFolders();

    // No field definition of the Collection carries the id
    await expect(
      core.collections.create(
        collectionProps('refused', 'refuseds', uuid(), [
          textFieldDefinition(uuid(), 'title'),
        ])
      )
    ).rejects.toMatchObject({ type: 'BadRequest' });

    // The id is one of its field definitions, but no one-line one
    const bodyId = uuid();
    await expect(
      core.collections.create(
        collectionProps('refused', 'refuseds', bodyId, [
          bodyFieldDefinition(bodyId),
        ])
      )
    ).rejects.toMatchObject({ type: 'BadRequest' });

    // A Collection without a single field definition cannot name one
    await expect(
      core.collections.create(
        collectionProps('refused', 'refuseds', uuid(), [])
      )
    ).rejects.toMatchObject({ type: 'BadRequest' });

    // A Component's field definition is shared between Collections, so it
    // cannot title an Entry of one of them
    const component = await createComponent(project.id);
    const componentFieldId = component.fieldDefinitions[0]?.id ?? uuid();
    await expect(
      core.collections.create(
        collectionProps('refused', 'refuseds', componentFieldId, [
          textFieldDefinition(uuid(), 'title'),
        ])
      )
    ).rejects.toMatchObject({ type: 'BadRequest' });

    expect(await collectionFolders()).toEqual(foldersBefore);
  });

  it('should refuse an update that removes or retypes that field definition and keep the stored one', async function () {
    const titleId = uuid();
    const subtitleId = uuid();
    const created = await core.collections.create(
      collectionProps('page', 'pages', titleId, [
        textFieldDefinition(titleId, 'title'),
        textFieldDefinition(subtitleId, 'subtitle'),
      ])
    );
    const commitsBefore = await core.collections.history({
      projectId: project.id,
      id: created.id,
    });

    // The update drops the field definition it names
    await expect(
      core.collections.update({
        ...collectionUpdateProps(project.id, created),
        fieldDefinitions: [textFieldDefinition(subtitleId, 'subtitle')],
      })
    ).rejects.toMatchObject({ type: 'BadRequest' });

    // The update turns it into a type that cannot title an Entry
    await expect(
      core.collections.update({
        ...collectionUpdateProps(project.id, created),
        fieldDefinitions: [bodyFieldDefinition(titleId)],
      })
    ).rejects.toMatchObject({ type: 'BadRequest' });

    await expect(
      core.collections.read({ projectId: project.id, id: created.id })
    ).resolves.toMatchObject({ entryTitleFieldDefinitionId: titleId });
    expect(
      await core.collections.history({ projectId: project.id, id: created.id })
    ).toHaveLength(commitsBefore.length);

    // The same removal applies once it names the field definition that stays
    const applied = await core.collections.update({
      ...collectionUpdateProps(project.id, created),
      entryTitleFieldDefinitionId: subtitleId,
      fieldDefinitions: [textFieldDefinition(subtitleId, 'subtitle')],
    });
    expect(applied.entryTitleFieldDefinitionId).toEqual(subtitleId);

    await core.collections.delete({ projectId: project.id, id: created.id });
  });

  it('should refuse to read a Collection whose file names no such field definition', async function () {
    const titleId = uuid();
    const created = await core.collections.create(
      collectionProps('note', 'notes', titleId, [
        textFieldDefinition(titleId, 'title'),
      ])
    );
    const filePath = core.util.pathTo.collectionFile(project.id, created.id);
    const asWritten = await Fs.readFile(filePath, 'utf8');
    const { entryTitleFieldDefinitionId: _, ...withoutTheChoice } = JSON.parse(
      asWritten
    ) as Record<string, unknown>;
    await Fs.writeFile(filePath, JSON.stringify(withoutTheChoice, null, 2));

    // A Core of its own, because the one that wrote the file still holds it
    const reader = new ElekIoCore({ log: { level: 'debug' } });
    try {
      const error = await reader.collections
        .read({ projectId: project.id, id: created.id })
        .then(
          () => null,
          (reason: unknown) => reason
        );
      // The refusal every stored file Core's schema rejects gets, carrying
      // the issue that named the missing field definition
      expect(error).toBeInstanceOf(CoreError);
      assert(error instanceof CoreError);
      expect(error.type).toEqual('Internal');
      expect(JSON.stringify(error.cause)).toContain(
        'entryTitleFieldDefinitionId'
      );
      expect(reader.collections.isCollection(withoutTheChoice)).toBe(false);

      // The path an older Project's upgrade takes refuses it too
      expect(() => reader.collections.migrate(withoutTheChoice)).toThrow(
        expect.objectContaining({ type: 'BadRequest' })
      );
    } finally {
      // Back to what Core wrote, so the Project is left as it was found
      await Fs.writeFile(filePath, asWritten);
      await reader.dispose();
    }

    await core.collections.delete({ projectId: project.id, id: created.id });
  });
});

describe('CollectionService - a default per language', function () {
  let project: Project & { destroy: () => Promise<void> };

  /** A text field of the theme, with the default it gives per language */
  const wordsField = (
    id: string,
    defaultValue: Record<string, string> | null,
    isRequired = false
  ) => ({
    id,
    slug: 'contact-label',
    valueType: 'string' as const,
    fieldType: 'text' as const,
    label: { en: 'Contact label', de: 'Beschriftung Kontakt' },
    description: null,
    isRequired,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12' as const,
    min: null,
    max: null,
    defaultValue,
  });

  /**
   * A Collection of its own holding one Entry, so no test of this describe
   * depends on whether another one's update went through.
   */
  async function navigation(slug: string) {
    const titleFieldId = uuid();
    const collection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Navigation', de: 'Navigation' },
        plural: { en: 'Navigations', de: 'Navigationen' },
      },
      description: { en: 'The words of the theme', de: 'Die Worte des Themes' },
      slug: { singular: slug, plural: `${slug}s` },
      isSingleEntry: true,
      entryTitleFieldDefinitionId: titleFieldId,
      fieldDefinitions: [titleFieldDefinition(titleFieldId)],
    });

    const entry = await core.entries.create({
      projectId: project.id,
      collectionId: collection.id,
      values: {
        title: {
          objectType: 'value',
          valueType: 'string',
          content: { en: 'Navigation', de: 'Navigation' },
        },
      },
    });

    /** The same Collection, plus one field definition of the theme */
    const withField = (fieldDefinition: FieldDefinitionOrGroup) => ({
      projectId: project.id,
      id: collection.id,
      icon: 'home' as const,
      name: collection.name,
      description: collection.description,
      slug: collection.slug,
      entryTitleFieldDefinitionId: titleFieldId,
      fieldDefinitions: [titleFieldDefinition(titleFieldId), fieldDefinition],
    });

    return { collectionId: collection.id, entryId: entry.id, withField };
  }

  beforeAll(async function () {
    project = await createProject('CollectionService Default Per Language');
  });

  afterAll(async function () {
    await project.destroy();
  });

  it('refuses a default in a language the Project does not hold', async function () {
    const { withField } = await navigation('refused-language');

    await expect(
      core.collections.update(
        withField(wordsField(uuid(), { en: 'Contact', fr: 'Contact' }))
      )
    ).rejects.toMatchObject({ type: 'BadRequest' });
  });

  it('refuses a required field whose default leaves a language empty', async function () {
    const { withField } = await navigation('required-language');

    await expect(
      core.collections.update(
        withField(wordsField(uuid(), { en: 'Contact' }, true))
      )
    ).rejects.toThrow(/require entry resolutions/);
  });

  it("starts the Entry with each language's own words", async function () {
    const { collectionId, entryId, withField } = await navigation('words');

    await core.collections.update(
      withField(wordsField(uuid(), { en: 'Contact', de: 'Kontakt' }))
    );

    const entry = await core.entries.read({
      projectId: project.id,
      collectionId,
      id: entryId,
    });

    expect(entry.values['contact-label']).toEqual({
      objectType: 'value',
      valueType: 'string',
      content: { en: 'Contact', de: 'Kontakt' },
    });
  });
});
