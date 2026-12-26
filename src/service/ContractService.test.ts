import Fs from 'fs-extra';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import core, {
  flattenFieldDefinitions,
  uuid,
  type Collection,
  type Contract,
  type ContractFromProjectProps,
  type EntryFieldDefinition,
  type FieldDefinition,
  type SupportedLanguage,
} from '../test/setup.js';
import {
  collectionUpdateProps,
  createCollection,
  createComponent,
  createProject,
  createTmpCore,
  expectCoreError,
} from '../test/util.js';
import { writeKeptContract } from '../test/theme.js';

/**
 * Exporting a Contract from a Project, importing one as a new Project, and
 * reading the ones a Project keeps.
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
    return core.contracts.export({
      projectId,
      name,
      version,
      destinationType: 'website',
    });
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
          destinationType: 'website',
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
        ...collectionUpdateProps(projectId, collection),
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

      await core.collections.update(
        collectionUpdateProps(projectId, collection)
      );
      expect(renamed.id).toEqual(collection.id);
    });

    it('refuses a name that is no package-like name', async function () {
      await expectCoreError(
        core.contracts.export({
          projectId,
          name: 'Dealer Site',
          version: '1.0.0',
          destinationType: 'website',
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
          destinationType: 'website',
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
          destinationType: 'website',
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
        ...collectionUpdateProps(projectId, collection),
        fieldDefinitions: collection.fieldDefinitions,
      });

      await expectCoreError(
        exported(),
        'BadRequest',
        `collection "${dangling}"`
      );

      (reference as EntryFieldDefinition).ofCollections = [collection.id];
      await core.collections.update({
        ...collectionUpdateProps(projectId, collection),
        fieldDefinitions: collection.fieldDefinitions,
      });
      await expect(exported()).resolves.toBeDefined();
    });

    it('writes the Destination type, the author and the description it is given', async function () {
      const contract = await core.contracts.export({
        projectId,
        name: '@acme/dealer-site',
        version: '1.0.0',
        destinationType: 'website',
        author: {
          name: 'Agentur Pagelkau',
          email: 'hallo@pagelkau.example',
          url: 'https://pagelkau.example',
        },
        description: { en: 'A dealer site', de: 'Eine Handlerseite' },
      });

      expect(contract.destinationType).toEqual('website');
      expect(contract.author).toEqual({
        name: 'Agentur Pagelkau',
        email: 'hallo@pagelkau.example',
        url: 'https://pagelkau.example',
      });
      expect(contract.description).toEqual({
        en: 'A dealer site',
        de: 'Eine Handlerseite',
      });
    });

    it('writes null for an author and a description it is not given', async function () {
      const contract = await exported();

      expect(contract.author).toBeNull();
      expect(contract.description).toBeNull();
    });

    it('takes an author with one contact of the two, and refuses one with neither', async function () {
      const withEmail = await core.contracts.export({
        projectId,
        name: '@acme/dealer-site',
        version: '1.0.0',
        destinationType: 'website',
        author: {
          name: 'Agentur Pagelkau',
          email: 'hallo@pagelkau.example',
          url: null,
        },
      });
      const withLink = await core.contracts.export({
        projectId,
        name: '@acme/dealer-site',
        version: '1.0.0',
        destinationType: 'website',
        author: {
          name: 'Agentur Pagelkau',
          email: null,
          url: 'https://pagelkau.example',
        },
      });

      expect(withEmail.author?.url).toBeNull();
      expect(withLink.author?.email).toBeNull();
      await expectCoreError(
        core.contracts.export({
          projectId,
          name: '@acme/dealer-site',
          version: '1.0.0',
          destinationType: 'website',
          author: { name: 'Agentur Pagelkau', email: null, url: null },
        }),
        'BadRequest'
      );
    });

    it('refuses an email that is no email address', async function () {
      await expectCoreError(
        core.contracts.export({
          projectId,
          name: '@acme/dealer-site',
          version: '1.0.0',
          destinationType: 'website',
          author: {
            name: 'Agentur Pagelkau',
            email: 'hallo(at)pagelkau.example',
            url: null,
          },
        }),
        'BadRequest'
      );
    });

    it('refuses a link that is no web address', async function () {
      for (const url of ['pagelkau.example', 'ftp://pagelkau.example']) {
        await expectCoreError(
          core.contracts.export({
            projectId,
            name: '@acme/dealer-site',
            version: '1.0.0',
            destinationType: 'website',
            author: { name: 'Agentur Pagelkau', email: null, url },
          }),
          'BadRequest'
        );
      }
    });

    it('takes a description in one language, and refuses one naming no language', async function () {
      const one = await core.contracts.export({
        projectId,
        name: '@acme/dealer-site',
        version: '1.0.0',
        destinationType: 'website',
        description: { de: 'Eine Handlerseite' },
      });

      expect(one.description).toEqual({ de: 'Eine Handlerseite' });
      await expectCoreError(
        core.contracts.export({
          projectId,
          name: '@acme/dealer-site',
          version: '1.0.0',
          destinationType: 'website',
          description: {},
        }),
        'BadRequest'
      );
    });

    it('refuses a description of more than 512 characters in one language', async function () {
      const atTheCap = 'a'.repeat(512);

      const contract = await core.contracts.export({
        projectId,
        name: '@acme/dealer-site',
        version: '1.0.0',
        destinationType: 'website',
        description: { en: atTheCap },
      });

      expect(contract.description).toEqual({ en: atTheCap });
      await expectCoreError(
        core.contracts.export({
          projectId,
          name: '@acme/dealer-site',
          version: '1.0.0',
          destinationType: 'website',
          description: { en: `${atTheCap}a` },
        }),
        'BadRequest'
      );
    });

    it('refuses a Destination type Core does not know, and one left out', async function () {
      await expectCoreError(
        core.contracts.export({
          projectId,
          name: '@acme/dealer-site',
          version: '1.0.0',
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what an app on another elek.io sends
          destinationType: 'ftp' as 'website',
        }),
        'BadRequest'
      );
      await expectCoreError(
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what a caller leaving the type out sends
        core.contracts.export({
          projectId,
          name: '@acme/dealer-site',
          version: '1.0.0',
        } as ContractFromProjectProps),
        'BadRequest'
      );
    });

    it('keeps the author, the description and the link out of the log', async function () {
      const spies = (['debug', 'info', 'warn', 'error'] as const).map((level) =>
        vi.spyOn(core.logger, level)
      );

      await core.contracts.export({
        projectId,
        name: '@acme/dealer-site',
        version: '1.0.0',
        destinationType: 'website',
        author: {
          name: 'Hannah Vogel',
          email: 'hannah@pagelkau.example',
          url: 'https://pagelkau.example/hannah',
        },
        description: { en: 'What the agency wrote about itself' },
      });

      const logged = spies
        .flatMap((spy) => spy.mock.calls)
        .map(([props]) => JSON.stringify(props))
        .join('\n');
      for (const written of [
        'Hannah Vogel',
        'hannah@pagelkau.example',
        'https://pagelkau.example/hannah',
        'What the agency wrote about itself',
      ]) {
        expect(logged).not.toContain(written);
      }
      spies.forEach((spy) => spy.mockRestore());
    });
  });

  describe('import', function () {
    /** Every Project an import made, removed once the tests are done */
    const made: string[] = [];

    afterAll(async function () {
      for (const id of made) {
        await core.projects.delete({ id, force: true });
      }
    });

    async function imported(
      contract: Contract,
      defaultLanguage: SupportedLanguage = 'en'
    ) {
      const project = await core.contracts.import({
        contract,
        name: 'Dealer site',
        description: 'The dealer site at 1.0.0',
        defaultLanguage,
      });
      made.push(project.id);
      return project;
    }

    /** Asserts the import refused with the type and words given, making nothing */
    async function expectRefused(
      contract: Contract,
      type: 'BadRequest' | 'VersionSkew',
      text: string
    ) {
      const before = await core.projects.count();
      await expectCoreError(imported(contract), type, text);
      expect(await core.projects.count()).toEqual(before);
    }

    it('refuses a Contract that names no Core version, with the step that writes one', async function () {
      const { coreVersion: _, ...withoutTheVersion } = await exported();

      await expectRefused(
        withoutTheVersion as Contract,
        'BadRequest',
        'The Contract names no Core version of its own'
      );
    });

    it('refuses a Contract a newer Core exported, naming both versions', async function () {
      const contract = await exported();

      await expectRefused(
        { ...contract, coreVersion: '999.0.0' },
        'VersionSkew',
        '999.0.0'
      );
    });

    it('refuses a Contract that states no Destination type, with the edit that writes one', async function () {
      const { destinationType: _, ...withoutTheType } = await exported();

      await expectRefused(
        withoutTheType as Contract,
        'BadRequest',
        'The Contract states no Destination type. Write "destinationType": "website" into it'
      );
    });

    it("creates a Project holding the Contract's Collections and Components under its own ids", async function () {
      const contract = await exported();

      const project = await imported(contract);

      expect(project).toMatchObject({
        name: 'Dealer site',
        description: 'The dealer site at 1.0.0',
      });
      const collections = await core.collections.list({
        projectId: project.id,
        limit: 0,
      });
      expect(collections.list.map(({ id }) => id)).toEqual(
        contract.collections.map(({ id }) => id)
      );
      expect(collections.list[0]?.fieldDefinitions).toEqual(
        contract.collections[0]?.fieldDefinitions
      );
      const components = await core.components.list({
        projectId: project.id,
        limit: 0,
      });
      expect(components.list.map(({ id }) => id)).toEqual(
        contract.components.map(({ id }) => id)
      );
    });

    it('exports the Contract it was imported from, ids and all', async function () {
      const contract = await exported();
      const project = await imported(contract);

      const again = await core.contracts.export({
        projectId: project.id,
        name: contract.name,
        version: contract.version,
        destinationType: 'website',
      });

      expect(again).toMatchObject({
        collections: contract.collections.map(
          ({ id, slug, fieldDefinitions }) => ({ id, slug, fieldDefinitions })
        ),
        components: contract.components.map(
          ({ id, slug, fieldDefinitions }) => ({ id, slug, fieldDefinitions })
        ),
      });
    });

    it('commits each Component and each Collection on draft, the way a create does', async function () {
      const contract = await exported();
      const project = await imported(contract);
      const projectPath = core.util.pathTo.project(project.id);

      expect(await core.git.branches.current(projectPath)).toEqual('draft');
      expect((await core.git.status(projectPath)).files).toEqual([]);
      const created = (await core.git.log(projectPath))
        .map(({ message }) => message)
        .filter(({ reference }) => reference.objectType !== 'project')
        .toReversed();
      expect(created).toEqual([
        ...contract.components.map(({ id }) => ({
          method: 'create',
          reference: { objectType: 'component', id },
        })),
        ...contract.collections.map(({ id }) => ({
          method: 'create',
          reference: { objectType: 'collection', id },
        })),
      ]);
    });

    it('supports every language the Contract carries, and the default language', async function () {
      const project = await imported(await exported(), 'fr');

      expect(project.settings.language).toEqual({
        default: 'fr',
        supported: ['en', 'de', 'fr'],
      });
    });

    it('keeps a label missing a language as it was exported', async function () {
      const contract = structuredClone(await exported());
      const component = contract.components[0];
      const field = component?.fieldDefinitions[0];
      if (component === undefined || field === undefined) {
        throw new Error('The Contract holds no Component with a field');
      }
      field.label = { en: 'Title' };

      const project = await imported(contract);

      expect(
        (
          await core.components.read({
            projectId: project.id,
            id: component.id,
          })
        ).fieldDefinitions[0]?.label
      ).toEqual({ en: 'Title' });
    });

    it('holds no Contract and no Destination', async function () {
      const project = await imported(await exported());

      expect(await core.contracts.count({ projectId: project.id })).toEqual(0);
      expect(await core.destinations.count({ projectId: project.id })).toEqual(
        0
      );
    });

    it('refuses two Collections under one id, and makes no Project', async function () {
      const contract = structuredClone(await exported());
      const twin = structuredClone(contract.collections[0]);
      if (twin === undefined) {
        throw new Error('The Contract holds no Collection');
      }
      twin.slug = { singular: 'twin', plural: 'twins' };
      contract.collections.push(twin);

      await expectRefused(contract, 'BadRequest', `"${twin.id}"`);
    });

    it('refuses two Components under one slug, and makes no Project', async function () {
      const contract = structuredClone(await exported());
      const twin = structuredClone(contract.components[0]);
      if (twin === undefined) {
        throw new Error('The Contract holds no Component');
      }
      twin.id = uuid();
      contract.components.push(twin);

      await expectRefused(contract, 'BadRequest', `"${twin.id}"`);
    });

    it('refuses a reference to a Collection the Contract does not hold, and makes no Project', async function () {
      const contract = structuredClone(await exported());
      const gone = uuid();
      const reference = flattenFieldDefinitions(
        contract.collections[0]?.fieldDefinitions ?? []
      ).find((field) => 'ofCollections' in field);
      if (reference === undefined || !('ofCollections' in reference)) {
        throw new Error('The Contract holds no reference field');
      }
      reference.ofCollections = [gone];

      await expectRefused(contract, 'BadRequest', `"${gone}"`);
    });

    it('refuses Components that point at each other in a ring, and makes no Project', async function () {
      const contract = structuredClone(await exported());
      const hero = contract.components[0];
      if (hero === undefined) {
        throw new Error('The Contract holds no Component');
      }
      const ring: FieldDefinition = {
        id: uuid(),
        slug: 'ring',
        valueType: 'component',
        fieldType: 'dynamic',
        label: { en: 'Ring', de: 'Ring' },
        description: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12',
        ofComponents: [hero.id],
        min: null,
        max: null,
      };
      hero.fieldDefinitions.push(ring);

      await expectRefused(contract, 'BadRequest', `"${hero.id}"`);
    });

    it('refuses while Core is read-only, and makes no Project', async function () {
      const { core: readOnly } = createTmpCore({ isReadOnly: true });

      await expectCoreError(
        readOnly.contracts.import({
          contract: await exported(),
          name: 'Dealer site',
          description: 'The dealer site at 1.0.0',
          defaultLanguage: 'en',
        }),
        'PreconditionFailed',
        'read-only',
        'read_only_mode'
      );

      expect(await readOnly.projects.count()).toEqual(0);
    });

    it('refuses without a User, and makes no Project', async function () {
      const { core: userless } = createTmpCore();

      await expectCoreError(
        userless.contracts.import({
          contract: await exported(),
          name: 'Dealer site',
          description: 'The dealer site at 1.0.0',
          defaultLanguage: 'en',
        }),
        'Unauthorized'
      );

      expect(await userless.projects.count()).toEqual(0);
    });

    it('removes the Project when a write fails, and throws what failed', async function () {
      const before = await core.projects.count();
      const commit = core.git.commit.bind(core.git);
      const spy = vi
        .spyOn(core.git, 'commit')
        .mockImplementation(async (path, message) => {
          if (message.reference.objectType === 'collection') {
            throw new Error('The disk is full');
          }
          return commit(path, message);
        });

      await expectCoreError(imported(await exported()), 'Internal');

      spy.mockRestore();
      expect(await core.projects.count()).toEqual(before);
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

    it('throws NotFound for a Project without a contracts folder', async function () {
      const older = await createProject('Older Project');
      await Fs.remove(core.util.pathTo.contracts(older.id));

      await expectCoreError(
        core.contracts.list({ projectId: older.id }),
        'NotFound'
      );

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
          origin: { type: 'git', url: `/srv/themes/${id}.git` },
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
              destinationType: 'website',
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
