import Fs from 'fs-extra';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import core, {
  flattenFieldDefinitions,
  uuid,
  type Collection,
  type EntryFieldDefinition,
} from '../test/setup.js';
import {
  createCollection,
  createComponent,
  createProject,
  expectCoreError,
} from '../test/util.js';
import { writeKeptContract } from '../test/theme.js';

/**
 * Exporting a Contract from a Project, and reading the ones a Project keeps.
 * Keeping one is a step of adding a website, in `DestinationService.test.ts`,
 * and reading one from a theme's git address is in
 * `ContractService.theme.test.ts`, which needs repositories.
 */
describe('ContractService', function () {
  let projectId = '';
  let collection: Collection;
  let componentId = '';
  let destroy: () => Promise<void>;

  beforeAll(async function () {
    const project = await createProject();
    projectId = project.id;
    destroy = project.destroy;
    collection = await createCollection(projectId);
    componentId = (await createComponent(projectId)).id;
  });

  afterAll(async function () {
    await destroy();
  });

  /** A Contract as a theme would carry it, exported from the Project */
  async function exported(name = '@acme/dealer-site', version = '1.0.0') {
    return core.contracts.export({ projectId, name, version });
  }

  describe('export', function () {
    it('writes every Collection and Component of the Project, with the given name and version', async function () {
      const contract = await exported();

      expect(contract.name).toEqual('@acme/dealer-site');
      expect(contract.version).toEqual('1.0.0');
      expect(contract.collections.map(({ id }) => id)).toEqual([collection.id]);
      expect(contract.components.map(({ id }) => id)).toEqual([componentId]);
    });

    it('refuses while a Collection of the Project cannot be read', async function () {
      // A Contract states what a theme needs, so one exported without a
      // Collection the Project holds would be a Contract of another Project
      const project = await createProject('Contract of a broken Project');
      await createCollection(project.id);
      const broken = uuid();
      await Fs.outputJson(core.util.pathTo.collectionFile(project.id, broken), {
        objectType: 'collection',
        id: broken,
      });

      await expectCoreError(
        core.contracts.export({
          projectId: project.id,
          name: '@acme/broken-site',
          version: '1.0.0',
        }),
        'Internal'
      );

      await project.destroy();
    });

    it('keeps the field definition ids a Mapping binds to', async function () {
      const contract = await exported();
      const written = contract.collections[0];

      expect(written?.fieldDefinitions).toEqual(collection.fieldDefinitions);
    });

    it('states no languages, because a theme renders every language the Project holds', async function () {
      expect(await exported()).not.toHaveProperty('languages');
    });

    it('writes nothing into the Project', async function () {
      const before = await core.contracts.count({ projectId });

      await exported();

      expect(await core.contracts.count({ projectId })).toEqual(before);
      expect(
        (await core.git.status(core.util.pathTo.project(projectId))).files
      ).toEqual([]);
    });

    it('follows the Project after a Collection changed', async function () {
      const before = await exported();
      const renamed = await core.collections.update({
        ...collection,
        projectId,
        description: { en: 'Renamed', de: 'Renamed' },
      });

      const after = await exported();

      expect(before.collections[0]?.description).not.toEqual({
        en: 'Renamed',
        de: 'Renamed',
      });
      expect(after.collections[0]?.description).toEqual({
        en: 'Renamed',
        de: 'Renamed',
      });

      await core.collections.update({ ...collection, projectId });
      expect(renamed.id).toEqual(collection.id);
    });

    it('refuses a name that is no package-like name', async function () {
      await expectCoreError(
        core.contracts.export({
          projectId,
          name: 'Dealer Site',
          version: '1.0.0',
        }),
        'BadRequest'
      );
    });

    it('refuses a version that is no semantic version', async function () {
      await expectCoreError(
        core.contracts.export({
          projectId,
          name: '@acme/dealer-site',
          version: '1.0',
        }),
        'BadRequest'
      );
    });

    it('refuses a Project that does not exist', async function () {
      await expectCoreError(
        core.contracts.export({
          projectId: uuid(),
          name: '@acme/dealer-site',
          version: '1.0.0',
        }),
        'NotFound'
      );
    });

    it('names the Collection it would leave out and writes nothing', async function () {
      const dangling = uuid();
      const reference = flattenFieldDefinitions(
        collection.fieldDefinitions
      ).find((definition) => definition.fieldType === 'entry');
      (reference as EntryFieldDefinition).ofCollections = [dangling];
      await core.collections.update({
        ...collection,
        projectId,
        fieldDefinitions: collection.fieldDefinitions,
      });

      await expectCoreError(
        exported(),
        'BadRequest',
        `collection "${dangling}"`
      );

      (reference as EntryFieldDefinition).ofCollections = [collection.id];
      await core.collections.update({
        ...collection,
        projectId,
        fieldDefinitions: collection.fieldDefinitions,
      });
      await expect(exported()).resolves.toBeDefined();
    });
  });

  describe('read, list and count', function () {
    it('offers no call that keeps a Contract, which adding a website does', function () {
      expect('keep' in core.contracts).toBe(false);
    });

    it('throws NotFound for a Contract the Project does not keep', async function () {
      await expectCoreError(
        core.contracts.read({ projectId, id: uuid() }),
        'NotFound'
      );
    });

    it('throws NotFound for a version the Project holds no copy of', async function () {
      const id = await writeKeptContract({
        projectId,
        url: '/srv/themes/listed.git',
        contracts: [await exported()],
      });

      await expectCoreError(
        core.contracts.readVersion({
          projectId,
          id,
          version: '9.9.9',
        }),
        'NotFound'
      );
    });

    it('reads a copy of a version with the commit it was read from', async function () {
      const id = await writeKeptContract({
        projectId,
        url: '/srv/themes/copied.git',
        contracts: [await exported()],
        commit: 'e4f5a6b',
      });

      expect(
        await core.contracts.readVersion({ projectId, id, version: '1.0.0' })
      ).toMatchObject({
        version: '1.0.0',
        commit: 'e4f5a6b',
        contract: { name: '@acme/dealer-site' },
      });
    });

    it('lists the versions it holds by what they mean rather than by their text', async function () {
      const id = await writeKeptContract({
        projectId,
        url: '/srv/themes/versioned.git',
        contracts: [
          await exported('@acme/versioned-site', '1.9.0'),
          await exported('@acme/versioned-site', '1.10.0'),
        ],
      });

      expect((await core.contracts.read({ projectId, id })).versions).toEqual([
        '1.10.0',
        '1.9.0',
      ]);
    });

    it('lists what the Project keeps and counts the same number', async function () {
      await writeKeptContract({
        projectId,
        url: '/srv/themes/listed.git',
        contracts: [await exported()],
      });

      const page = await core.contracts.list({ projectId });

      expect(page.total).toEqual(await core.contracts.count({ projectId }));
      expect(page.list.length).toEqual(page.total);
    });

    it('lists nothing for a Project whose folders predate Contracts', async function () {
      const older = await createProject('Older Project');
      await Fs.remove(core.util.pathTo.contracts(older.id));

      expect(await core.contracts.list({ projectId: older.id })).toMatchObject({
        total: 0,
        list: [],
      });
      expect(await core.contracts.count({ projectId: older.id })).toEqual(0);

      await older.destroy();
    });

    it('holds the newest on the first page, whatever order the folders come back in', async function () {
      // Written by hand rather than kept, so the folder order and the order
      // the Contracts were created in are the reverse of one another, which
      // is what a page cut out of the folders gets wrong
      const project = await createProject('Ordered Project');
      const ids = [uuid(), uuid(), uuid()];
      for (const id of ids) {
        await Fs.outputJson(core.util.pathTo.contractFile(project.id, id), {
          objectType: 'contract',
          id,
          coreVersion: '0.1.0',
          created: '2026-01-01T00:00:00.000Z',
          updated: null,
          name: '@acme/ordered-site',
          origin: { kind: 'git', url: `/srv/themes/${id}.git` },
        });
      }
      const folderOrder = (
        await Fs.readdir(core.util.pathTo.contracts(project.id))
      ).filter((name) => ids.includes(name));
      for (const [index, id] of folderOrder.entries()) {
        const filePath = core.util.pathTo.contractFile(project.id, id);
        await Fs.outputJson(filePath, {
          ...(await Fs.readJson(filePath)),
          created: `2026-01-0${index + 1}T00:00:00.000Z`,
        });
      }
      const newestFirst = folderOrder.toReversed();

      expect(
        (
          await core.contracts.list({ projectId: project.id, limit: 1 })
        ).list.map(({ id }) => id)
      ).toEqual([newestFirst[0]]);
      expect(
        (
          await core.contracts.list({ projectId: project.id, limit: 0 })
        ).list.map(({ id }) => id)
      ).toEqual(newestFirst);

      await project.destroy();
    });

    it('answers a page of its own for a limit and an offset', async function () {
      const project = await createProject('Paged Project');
      await createCollection(project.id);
      for (const name of ['@acme/one', '@acme/two', '@acme/three']) {
        await writeKeptContract({
          projectId: project.id,
          url: `/srv/themes/${name}.git`,
          contracts: [
            await core.contracts.export({
              projectId: project.id,
              name,
              version: '1.0.0',
            }),
          ],
        });
      }

      const page = await core.contracts.list({
        projectId: project.id,
        limit: 2,
        offset: 1,
      });

      expect(page).toMatchObject({ total: 3, limit: 2, offset: 1 });
      expect(page.list.length).toEqual(2);
      expect(
        (await core.contracts.list({ projectId: project.id, limit: 0 })).list
          .length
      ).toEqual(3);

      await project.destroy();
    });
  });

  describe('a Project with no Contract', function () {
    it('gets a contracts and a destinations folder like every other', async function () {
      const project = await createProject('Foldered Project');
      const projectPath = core.util.pathTo.project(project.id);

      const folders = (await Fs.readdir(projectPath, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && entry.name !== '.git')
        .map((entry) => entry.name)
        .toSorted();

      expect(folders).toEqual([
        'assets',
        'collections',
        'components',
        'contracts',
        'destinations',
        'lfs',
      ]);
      expect(
        await Fs.pathExists(
          core.util.pathTo.contracts(project.id) + '/.gitkeep'
        )
      ).toEqual(true);

      await project.destroy();
    });

    it('releases, synchronizes and upgrades as one without the folders does', async function () {
      const project = await createProject('Untouched Project');
      await createCollection(project.id);

      const release = await core.releases.create({ projectId: project.id });
      await core.projects.upgrade({ id: project.id, force: true });

      expect(release.version).toBeDefined();
      expect(
        (await core.projects.read({ id: project.id })).coreVersion
      ).toEqual(core.coreVersion);
      expect(await core.destinations.count({ projectId: project.id })).toEqual(
        0
      );
      expect(await core.contracts.count({ projectId: project.id })).toEqual(0);

      await project.destroy();
    });
  });
});
