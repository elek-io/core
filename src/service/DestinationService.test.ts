import Fs from 'fs-extra';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CONTRACT_FILE_NAME,
  type Contract,
  type DestinationFile,
} from '../schema/index.js';
import core, {
  flattenFieldDefinitions,
  uuid,
  type Collection,
  type Entry,
} from '../test/setup.js';
import { contractFileOf, createFakeTheme } from '../test/theme.js';
import {
  collectionUpdateProps,
  createAsset,
  createCollection,
  createComponent,
  createEntry,
  createProject,
  createRefCollection,
  execGit,
  expectCoreError,
  titleFieldDefinition,
  titleValue,
} from '../test/util.js';

/**
 * Adding a website from a theme's git address, keeping its Contract once,
 * and asking what it cannot take.
 */
describe('DestinationService', function () {
  let projectId = '';
  let collection: Collection;
  let entry: Entry;
  let destroy: () => Promise<void>;
  let contract: Contract;

  beforeAll(async function () {
    const project = await createProject();
    projectId = project.id;
    destroy = project.destroy;
    collection = await createCollection(projectId);
    await createComponent(projectId);
    const asset = await createAsset(projectId);
    entry = await createEntry(projectId, collection.id, asset.id);
    contract = await core.contracts.export({
      projectId,
      name: '@acme/dealer-site',
      version: '1.0.0',
      destinationType: 'website',
    });
  });

  afterAll(async function () {
    await destroy();
  });

  /** A theme that has released the Project's own Contract at one version */
  async function themeOf(given: Contract = contract) {
    const theme = await createFakeTheme();
    await theme.release({
      tag: `v${given.version}`,
      files: contractFileOf(given),
    });
    return theme;
  }

  /**
   * A theme that has released the Project's own Contract with one key
   * written over, which is how a Contract another elek.io or an older Core
   * exported reaches `create()`. `undefined` leaves the key out
   */
  async function themeStating(stated: Record<string, unknown>) {
    const theme = await createFakeTheme();
    const { destinationType: _, ...rest } = contract;
    await theme.release({
      tag: `v${contract.version}`,
      files: {
        [CONTRACT_FILE_NAME]: JSON.stringify({ ...rest, ...stated }, null, 2),
      },
    });
    return theme;
  }

  /**
   * A Collection whose one text field is optional, so an Entry of it can
   * hold no Value for it and still be written through Core. Another field
   * titles its Entries, so the optional one can be dropped
   */
  async function optionalCollection(slug = 'note') {
    const fieldDefinitionId = uuid();
    const titleFieldDefinitionId = uuid();
    const created = await core.collections.create({
      projectId,
      icon: 'notebook',
      name: {
        singular: { en: 'Note', de: 'Note' },
        plural: { en: 'Notes', de: 'Notes' },
      },
      slug: { singular: slug, plural: `${slug}s` },
      description: { en: 'Notes', de: 'Notes' },
      entryTitleFieldDefinitionId: titleFieldDefinitionId,
      fieldDefinitions: [
        titleFieldDefinition(titleFieldDefinitionId),
        {
          id: fieldDefinitionId,
          slug: 'note',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Note', de: 'Note' },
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
    return { collection: created, fieldDefinitionId };
  }

  /** The Project's Contract with one field turned required */
  async function contractDemanding(fieldDefinitionId: string) {
    const generated = await core.contracts.export({
      projectId,
      name: '@acme/demanding-site',
      version: '1.0.0',
      destinationType: 'website',
    });
    for (const written of generated.collections) {
      for (const field of flattenFieldDefinitions(written.fieldDefinitions)) {
        if (field.id === fieldDefinitionId) {
          field.isRequired = true;
        }
      }
    }
    return generated;
  }

  /** A website on a fresh theme, under a name no other test uses */
  async function websiteOf(name: string, given: Contract = contract) {
    const theme = await themeOf(given);
    const website = await core.destinations.create({
      projectId,
      name,
      url: theme.url,
    });
    return { theme, website };
  }

  describe('create', function () {
    it('writes the website, its Contract and the Mapping, and commits', async function () {
      const { theme, website } = await websiteOf('writes.example');

      expect(website.objectType).toEqual('destination');
      expect(website.destinationType).toEqual('website');
      expect(website.name).toEqual('writes.example');
      expect(website.contract.version).toEqual('1.0.0');
      expect(
        await core.contracts.read({ projectId, id: website.contract.id })
      ).toMatchObject({
        name: '@acme/dealer-site',
        origin: { type: 'git', url: theme.url },
        versions: ['1.0.0'],
      });
      expect(
        await core.contracts.readVersion({
          projectId,
          id: website.contract.id,
          version: '1.0.0',
        })
      ).toMatchObject({
        commit: (await core.contracts.readFromTheme({ url: theme.url })).commit,
      });
      expect(
        (await core.git.status(core.util.pathTo.project(projectId))).files
      ).toEqual([]);
    });

    it('takes the Destination type the theme states, and keeps the author and the description in the copy', async function () {
      const stated: Contract = {
        ...contract,
        author: {
          name: 'Agentur Pagelkau',
          email: 'hallo@pagelkau.example',
          url: 'https://pagelkau.example',
        },
        description: { en: 'A dealer site', de: 'Eine Handlerseite' },
      };
      const { website } = await websiteOf('states.example', stated);

      // The type comes from the Contract, which is why `create()` takes none
      expect(website.destinationType).toEqual('website');
      // The copy the Project keeps carries all three, so a Destination's
      // page shows who made the theme without reading the theme again
      expect(
        (
          await core.contracts.readVersion({
            projectId,
            id: website.contract.id,
            version: '1.0.0',
          })
        ).contract
      ).toMatchObject({
        destinationType: 'website',
        author: stated.author,
        description: stated.description,
      });
    });

    it('keeps the author, the description and the link out of the log', async function () {
      const spies = (['debug', 'info', 'warn', 'error'] as const).map((level) =>
        vi.spyOn(core.logger, level)
      );

      await websiteOf('quiet-log.example', {
        ...contract,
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

    it("commits a new theme's Contract with the copy of its version, then the website", async function () {
      const { website } = await websiteOf('commits.example');
      const projectPath = core.util.pathTo.project(projectId);
      const contractId = website.contract.id;

      const [websiteCommit, contractCommit] = await core.git.log(projectPath, {
        limit: 2,
      });

      expect(websiteCommit?.message).toEqual({
        method: 'create',
        reference: { objectType: 'destination', id: website.id },
      });
      expect(contractCommit?.message).toEqual({
        method: 'create',
        reference: { objectType: 'contract', id: contractId },
      });
      const files = await execGit(projectPath, [
        'show',
        '--name-only',
        '--format=',
        contractCommit?.hash ?? '',
      ]);
      expect(files.trim().split('\n').toSorted()).toEqual([
        `contracts/${contractId}/1.0.0.json`,
        `contracts/${contractId}/contract.json`,
      ]);
    });

    it("keeps nothing of a new theme's Contract when adding its files fails", async function () {
      const theme = await themeOf();
      const projectPath = core.util.pathTo.project(projectId);
      const contracts = core.util.pathTo.contracts(projectId);
      const kept = await core.contracts.count({ projectId });
      const folders = await Fs.readdir(contracts);
      // Before git holds them, so only removing their folder undoes them
      const add = core.git.add.bind(core.git);
      const spy = vi
        .spyOn(core.git, 'add')
        .mockImplementation(async (path, files) => {
          if (files.some((file) => file.startsWith(contracts))) {
            throw new Error('The disk is full');
          }
          return add(path, files);
        });

      await expectCoreError(
        core.destinations.create({
          projectId,
          name: 'unkept.example',
          url: theme.url,
        }),
        'Internal'
      );

      spy.mockRestore();
      expect(await core.contracts.count({ projectId })).toEqual(kept);
      expect(await Fs.readdir(contracts)).toEqual(folders);
      expect((await core.git.status(projectPath)).files).toEqual([]);
    });

    it('maps every Collection and field whose id the Project carries', async function () {
      const { website } = await websiteOf('maps.example');
      const mapped = website.mapping.collections[collection.id];

      expect(mapped?.from.collectionId).toEqual(collection.id);
      expect(Object.keys(mapped?.fields ?? {}).toSorted()).toEqual(
        flattenFieldDefinitions(collection.fieldDefinitions)
          .map(({ id }) => id)
          .toSorted()
      );
    });

    it('takes the newest version the theme tagged', async function () {
      const theme = await createFakeTheme();
      await theme.release({
        tag: 'v1.0.0',
        files: contractFileOf(contract),
      });
      await theme.release({
        tag: 'v1.4.0',
        files: contractFileOf({ ...contract, version: '1.4.0' }),
      });

      const website = await core.destinations.create({
        projectId,
        name: 'newest.example',
        url: theme.url,
      });

      expect(website.contract.version).toEqual('1.4.0');
    });

    it('takes the version it is given instead', async function () {
      const theme = await createFakeTheme();
      await theme.release({ tag: 'v1.0.0', files: contractFileOf(contract) });
      await theme.release({
        tag: 'v1.4.0',
        files: contractFileOf({ ...contract, version: '1.4.0' }),
      });

      const website = await core.destinations.create({
        projectId,
        name: 'pinned.example',
        url: theme.url,
        version: '1.0.0',
      });

      expect(website.contract.version).toEqual('1.0.0');
    });

    it('refuses a name another website already carries, and adds nothing', async function () {
      await websiteOf('taken.example');
      const before = await core.destinations.count({ projectId });
      const theme = await themeOf();

      await expectCoreError(
        core.destinations.create({
          projectId,
          name: 'taken.example',
          url: theme.url,
        }),
        'Conflict',
        'already in use'
      );

      expect(await core.destinations.count({ projectId })).toEqual(before);
    });

    it('adds nothing for an address that has tagged no version', async function () {
      const theme = await createFakeTheme();
      const before = await core.destinations.count({ projectId });

      await expectCoreError(
        core.destinations.create({
          projectId,
          name: 'untagged.example',
          url: theme.url,
        }),
        'PreconditionFailed',
        'tagged no version',
        'theme_without_version'
      );

      expect(await core.destinations.count({ projectId })).toEqual(before);
      expect(
        (await core.git.status(core.util.pathTo.project(projectId))).files
      ).toEqual([]);
    });

    it('keeps a Contract of its own for another theme', async function () {
      const kept = await core.contracts.count({ projectId });
      const { website: one } = await websiteOf('own-one.example');
      const { website: other } = await websiteOf('own-other.example');

      expect(other.contract.id).not.toEqual(one.contract.id);
      expect(await core.contracts.count({ projectId })).toEqual(kept + 2);
    });

    it('adds nothing for an address carrying a credential', async function () {
      const before = await core.destinations.count({ projectId });
      const keptBefore = await core.contracts.count({ projectId });

      await expectCoreError(
        core.destinations.create({
          projectId,
          name: 'credential.example',
          url: 'https://nils:ghp_secret@github.com/acme/dealer-site.git',
        }),
        'BadRequest',
        'carries a credential'
      );

      expect(await core.destinations.count({ projectId })).toEqual(before);
      expect(await core.contracts.count({ projectId })).toEqual(keptBefore);
    });

    it('refuses a theme whose Contract states a Destination type Core does not know, and adds nothing', async function () {
      // What a theme built on another elek.io reaches Core with
      const theme = await themeStating({ destinationType: 'ftp' });
      const before = await core.destinations.count({ projectId });

      await expectCoreError(
        core.destinations.create({
          projectId,
          name: 'unknown-type.example',
          url: theme.url,
        }),
        'BadRequest'
      );
      expect(await core.destinations.count({ projectId })).toEqual(before);
    });

    it('refuses a theme whose Contract states no Destination type, naming the edit that writes one', async function () {
      const theme = await themeStating({ destinationType: undefined });
      const before = await core.destinations.count({ projectId });

      await expectCoreError(
        core.destinations.create({
          projectId,
          name: 'no-type.example',
          url: theme.url,
        }),
        'BadRequest',
        'states no Destination type. Write "destinationType": "website" into it'
      );
      expect(await core.destinations.count({ projectId })).toEqual(before);
    });
  });

  describe('the calls a Collection has too', function () {
    it('hands back the same record from every call that answers with one', async function () {
      const { website } = await websiteOf('same-record.example');

      const read = await core.destinations.read({ projectId, id: website.id });
      const updated = await core.destinations.update({
        projectId,
        id: website.id,
        name: website.name,
      });
      const listed = (
        await core.destinations.list({ projectId, limit: 0 })
      ).list.find(({ id }) => id === website.id);

      // The record `create()` answered with is the one on disk, and the
      // other three answer with it as it stands
      expect(read).toEqual(website);
      expect(listed).toEqual(updated);
      expect(updated).toEqual({ ...website, updated: updated.updated });
      for (const record of [website, read, updated, listed]) {
        expect(core.destinations.isDestination(record)).toBe(true);
      }
    });

    it('reads a website as it was at an earlier commit', async function () {
      const { website } = await websiteOf('at-a-commit.example');
      const added = await core.destinations.history({
        projectId,
        id: website.id,
      });
      await core.destinations.update({
        projectId,
        id: website.id,
        name: 'at-a-commit-renamed.example',
      });

      expect(
        await core.destinations.read({
          projectId,
          id: website.id,
          commitHash: added.at(-1)?.hash,
        })
      ).toEqual(website);
      expect(
        (await core.destinations.read({ projectId, id: website.id })).name
      ).toEqual('at-a-commit-renamed.example');
    });

    it('lists the commits that changed it, newest first', async function () {
      const { website } = await websiteOf('its-commits.example');
      const added = await core.destinations.history({
        projectId,
        id: website.id,
      });
      await core.destinations.update({
        projectId,
        id: website.id,
        name: 'its-commits-renamed.example',
      });

      const history = await core.destinations.history({
        projectId,
        id: website.id,
      });

      expect(added).toHaveLength(1);
      expect(history.map(({ hash }) => hash)).toEqual([
        history[0]?.hash,
        added[0]?.hash,
      ]);
      expect(history[0]?.message.method).toEqual('update');
      expect(history[1]?.message).toEqual({
        method: 'create',
        reference: { objectType: 'destination', id: website.id },
      });
    });

    it('says what is no Destination, half-built props included', async function () {
      const { website } = await websiteOf('is-one.example');

      expect(core.destinations.isDestination(website)).toBe(true);
      expect(
        core.destinations.isDestination({
          projectId,
          name: 'half-built.example',
          url: 'https://example.test/theme.git',
        })
      ).toBe(false);
      expect(core.destinations.isDestination(undefined)).toBe(false);
      expect(
        core.destinations.isDestination({ ...website, waiting: undefined })
      ).toBe(false);
    });

    it('migrates a Destination file an older Core wrote', async function () {
      await websiteOf('migrated-from.example');
      const file = {
        objectType: 'destination',
        id: uuid(),
        created: '2026-01-01T00:00:00.000Z',
        updated: null,
        name: 'migrated.example',
        destinationType: 'website',
        contract: { id: uuid(), version: '1.0.0' },
        mapping: { collections: {} },
        waiting: null,
        createdFromTheme: { collectionIds: [], componentIds: [] },
      };

      // Migrated from the version of the Project's own project.json, and
      // the file carries none of its own
      expect(core.destinations.migrate('0.1.0', file)).toEqual(file);
      expect(() =>
        core.destinations.migrate('0.1.0', { ...file, destinationType: 'ftp' })
      ).toThrow('cannot be migrated');

      // The shape a Core before the rename wrote, which no migration covers,
      // so the release that renamed the key names the hand edit instead. The
      // old key is a string here, because no key of Core says it
      const renamed = 'kind';
      const { destinationType: _destinationType, ...older } = file;
      expect(() =>
        core.destinations.migrate('0.1.0', {
          ...older,
          [renamed]: 'website',
        })
      ).toThrow('cannot be migrated');
    });
  });

  describe('a second website on one theme', function () {
    it('uses the Contract the Project already keeps', async function () {
      const theme = await themeOf();
      const first = await core.destinations.create({
        projectId,
        name: 'first.example',
        url: theme.url,
      });
      const kept = await core.contracts.count({ projectId });

      const second = await core.destinations.create({
        projectId,
        name: 'second.example',
        url: theme.url,
      });

      expect(second.contract.id).toEqual(first.contract.id);
      expect(await core.contracts.count({ projectId })).toEqual(kept);
    });

    it('leaves the copy of a version the Project holds as it was', async function () {
      const theme = await themeOf();
      const first = await core.destinations.create({
        projectId,
        name: 'copy-one.example',
        url: theme.url,
      });
      const copied = await core.contracts.readVersion({
        projectId,
        id: first.contract.id,
        version: '1.0.0',
      });
      // The theme takes its tag onto another commit
      await theme.release({
        tag: 'v1.0.0',
        files: contractFileOf(contract),
        isMoved: true,
      });

      await core.destinations.create({
        projectId,
        name: 'copy-two.example',
        url: theme.url,
      });

      expect(
        await core.contracts.readVersion({
          projectId,
          id: first.contract.id,
          version: '1.0.0',
        })
      ).toEqual(copied);
    });

    it('follows the name a newer version of the theme carries', async function () {
      const theme = await themeOf();
      const first = await core.destinations.create({
        projectId,
        name: 'renamed-one.example',
        url: theme.url,
      });
      await theme.release({
        tag: 'v2.0.0',
        files: contractFileOf({
          ...contract,
          name: '@acme/renamed-site',
          version: '2.0.0',
        }),
      });

      const second = await core.destinations.create({
        projectId,
        name: 'renamed-two.example',
        url: theme.url,
      });

      const kept = await core.contracts.read({
        projectId,
        id: first.contract.id,
      });
      expect(second.contract.id).toEqual(first.contract.id);
      expect(kept).toMatchObject({
        name: '@acme/renamed-site',
        versions: ['2.0.0', '1.0.0'],
      });
      expect(kept.updated).not.toBeNull();
    });

    it('keeps that Contract when the other website is removed', async function () {
      const theme = await themeOf();
      const first = await core.destinations.create({
        projectId,
        name: 'stays-one.example',
        url: theme.url,
      });
      const second = await core.destinations.create({
        projectId,
        name: 'stays-two.example',
        url: theme.url,
      });

      await core.destinations.delete({ projectId, id: first.id });

      expect(
        await core.contracts.read({ projectId, id: second.contract.id })
      ).toMatchObject({ versions: ['1.0.0'] });
      expect(
        (await core.destinations.read({ projectId, id: second.id })).contract.id
      ).toEqual(second.contract.id);
    });
  });

  describe('a Project that has a website', function () {
    it('releases as one without a website does', async function () {
      const project = await createProject('Released Project');
      const released = await createCollection(project.id);
      const asset = await createAsset(project.id);
      await createEntry(project.id, released.id, asset.id);
      const theme = await createFakeTheme();
      await theme.release({
        tag: 'v1.0.0',
        files: contractFileOf(
          await core.contracts.export({
            projectId: project.id,
            name: '@acme/released-site',
            version: '1.0.0',
            destinationType: 'website',
          })
        ),
      });
      await core.destinations.create({
        projectId: project.id,
        name: 'released.example',
        url: theme.url,
      });

      const release = await core.releases.create({ projectId: project.id });

      expect(release.version).toBeDefined();
      expect(
        (await core.releases.list({ projectId: project.id })).list.length
      ).toEqual(1);

      await project.destroy();
    });
  });

  describe('read, update, delete, list and count', function () {
    it('throws NotFound for a website the Project does not hold', async function () {
      await expectCoreError(
        core.destinations.read({ projectId, id: uuid() }),
        'NotFound'
      );
    });

    it('renames a website and leaves its Mapping as it was', async function () {
      const { website } = await websiteOf('rename-before.example');

      const renamed = await core.destinations.update({
        projectId,
        id: website.id,
        name: 'rename-after.example',
      });

      expect(renamed.name).toEqual('rename-after.example');
      expect(renamed.mapping).toEqual(website.mapping);
      expect(renamed.updated).not.toBeNull();
    });

    it('replaces a Mapping and leaves the name and the version as they were', async function () {
      const { website } = await websiteOf('remap.example');

      const remapped = await core.destinations.update({
        projectId,
        id: website.id,
        mapping: { collections: {} },
      });

      expect(remapped.mapping).toEqual({ collections: {} });
      expect(remapped.name).toEqual('remap.example');
      expect(remapped.contract).toEqual(website.contract);
    });

    it('refuses a rename onto a name another website carries', async function () {
      const { website } = await websiteOf('clash-one.example');
      await websiteOf('clash-two.example');

      await expectCoreError(
        core.destinations.update({
          projectId,
          id: website.id,
          name: 'clash-two.example',
        }),
        'Conflict'
      );
    });

    it('takes a rename onto the name it already carries', async function () {
      const { website } = await websiteOf('same-name.example');

      await expect(
        core.destinations.update({
          projectId,
          id: website.id,
          name: 'same-name.example',
        })
      ).resolves.toMatchObject({ name: 'same-name.example' });
    });

    it('removes a website and commits', async function () {
      const { website } = await websiteOf('removed.example');

      await core.destinations.delete({ projectId, id: website.id });

      await expectCoreError(
        core.destinations.read({ projectId, id: website.id }),
        'NotFound'
      );
      expect(
        await Fs.pathExists(core.util.pathTo.destination(projectId, website.id))
      ).toEqual(false);
      expect(
        (await core.git.status(core.util.pathTo.project(projectId))).files
      ).toEqual([]);
    });

    it('throws NotFound when removing one the Project does not hold', async function () {
      await expectCoreError(
        core.destinations.delete({ projectId, id: uuid() }),
        'NotFound'
      );
    });

    it('lists what the Project holds and counts the same number', async function () {
      const page = await core.destinations.list({ projectId, limit: 0 });

      expect(page.total).toEqual(await core.destinations.count({ projectId }));
      expect(page.list.length).toEqual(page.total);
    });

    it('holds the newest on the first page, whatever order the folders come back in', async function () {
      // Written by hand rather than added, so the folder order and the order
      // the websites were created in are the reverse of one another, which is
      // what a page cut out of the folders gets wrong
      const ids = [uuid(), uuid(), uuid()];
      const project = await createProject('Ordered Destinations');
      for (const id of ids) {
        await Fs.outputJson(core.util.pathTo.destinationFile(project.id, id), {
          objectType: 'destination',
          id,
          coreVersion: '0.1.0',
          created: '2026-01-01T00:00:00.000Z',
          updated: null,
          name: `ordered-${id}.example`,
          destinationType: 'website',
          contract: { id: uuid(), version: '1.0.0' },
          mapping: { collections: {} },
          waiting: null,
          createdFromTheme: { collectionIds: [], componentIds: [] },
        });
      }
      const folderOrder = (
        await Fs.readdir(core.util.pathTo.destinations(project.id))
      ).filter((name) => ids.includes(name));
      for (const [index, id] of folderOrder.entries()) {
        const filePath = core.util.pathTo.destinationFile(project.id, id);
        await Fs.outputJson(filePath, {
          ...(await Fs.readJson(filePath)),
          created: `2026-01-0${index + 1}T00:00:00.000Z`,
        });
      }
      const newestFirst = folderOrder.toReversed();

      expect(
        (
          await core.destinations.list({ projectId: project.id, limit: 1 })
        ).list.map(({ id }) => id)
      ).toEqual([newestFirst[0]]);
      expect(
        (
          await core.destinations.list({ projectId: project.id, limit: 0 })
        ).list.map(({ id }) => id)
      ).toEqual(newestFirst);

      await project.destroy();
    });
  });

  describe('check and checkAll', function () {
    let website: DestinationFile;

    beforeAll(async function () {
      website = (await websiteOf('checked.example')).website;
    });

    it('is empty for an Entry the website can take', async function () {
      expect(
        await core.destinations.check({
          projectId,
          id: website.id,
          collectionId: collection.id,
          entryId: entry.id,
        })
      ).toEqual([]);
    });

    it('is empty for a whole Project the website can take', async function () {
      expect(
        await core.destinations.checkAll({ projectId, id: website.id })
      ).toEqual([]);
    });

    it('names the Collection nothing fills', async function () {
      const unmapped = await core.destinations.update({
        projectId,
        id: website.id,
        mapping: { collections: {} },
      });

      const issues = await core.destinations.checkAll({
        projectId,
        id: unmapped.id,
      });

      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        issue: 'collection_not_mapped',
        destinationId: website.id,
        contractCollectionId: collection.id,
      });

      await core.destinations.update({
        projectId,
        id: website.id,
        mapping: website.mapping,
      });
    });

    it('names a required field nothing fills, once rather than per Entry', async function () {
      const required = flattenFieldDefinitions(
        contract.collections[0]?.fieldDefinitions ?? []
      ).find((field) => field.isRequired === true);
      const withoutField = structuredClone(website.mapping);
      delete withoutField.collections[collection.id]?.fields[
        required?.id ?? ''
      ];

      await core.destinations.update({
        projectId,
        id: website.id,
        mapping: withoutField,
      });
      const issues = await core.destinations.checkAll({
        projectId,
        id: website.id,
      });

      expect(
        issues.filter((issue) => issue.issue === 'field_not_mapped')
      ).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        issue: 'field_not_mapped',
        contractFieldDefinitionId: required?.id,
      });

      await core.destinations.update({
        projectId,
        id: website.id,
        mapping: website.mapping,
      });
    });

    it('names a mapped reference pointing at a Collection nothing fills', async function () {
      // One Collection's reference field points at another, and only the
      // first is mapped, so what the reference needs is not deliverable
      const target = await createRefCollection(projectId);
      const source = await createRefCollection(projectId);
      const reference = flattenFieldDefinitions(source.fieldDefinitions).find(
        (field) => field.fieldType === 'entry'
      );
      await core.collections.update({
        ...collectionUpdateProps(projectId, source),
        fieldDefinitions: source.fieldDefinitions.map((field) =>
          'ofCollections' in field && field.id === reference?.id
            ? { ...field, ofCollections: [target.id] }
            : field
        ),
      });
      const { website: referencing } = await websiteOf(
        'reference.example',
        await core.contracts.export({
          projectId,
          name: '@acme/reference-site',
          version: '1.0.0',
          destinationType: 'website',
        })
      );
      const withoutTarget = structuredClone(referencing.mapping);
      delete withoutTarget.collections[target.id];

      await core.destinations.update({
        projectId,
        id: referencing.id,
        mapping: withoutTarget,
      });
      const issues = await core.destinations.checkAll({
        projectId,
        id: referencing.id,
      });

      expect(
        issues.filter((issue) => issue.issue === 'reference_not_mapped')
      ).toMatchObject([
        {
          issue: 'reference_not_mapped',
          contractCollectionId: source.id,
          contractFieldDefinitionId: reference?.id,
        },
      ]);
      expect(
        issues.filter((issue) => issue.issue === 'collection_not_mapped')
      ).toMatchObject([{ contractCollectionId: target.id }]);

      await core.destinations.delete({ projectId, id: referencing.id });
    });

    it('names the Entry, the field and the language of a required Value that is missing', async function () {
      // The Project's own field is optional and its Value is empty, which
      // Core writes without complaint. The theme needs it, so the website
      // is what refuses the Entry
      const optional = await optionalCollection();
      const emptyEntry = await core.entries.create({
        projectId,
        collectionId: optional.collection.id,
        values: {
          ...titleValue(),
          note: {
            objectType: 'value',
            valueType: 'string',
            content: { en: null, de: 'Eine Notiz' },
          },
        },
      });
      const demanding = await contractDemanding(optional.fieldDefinitionId);
      const theme = await createFakeTheme();
      await theme.release({
        tag: `v${demanding.version}`,
        files: contractFileOf(demanding),
      });
      const demandingSite = await core.destinations.create({
        projectId,
        name: 'demanding.example',
        url: theme.url,
      });

      const issues = await core.destinations.check({
        projectId,
        id: demandingSite.id,
        collectionId: optional.collection.id,
        entryId: emptyEntry.id,
      });

      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        issue: 'missing_required',
        destinationId: demandingSite.id,
        contractCollectionId: optional.collection.id,
        contractFieldDefinitionId: optional.fieldDefinitionId,
        contractFieldSlug: 'note',
        entryId: emptyEntry.id,
        collectionId: optional.collection.id,
        fieldDefinitionId: optional.fieldDefinitionId,
        fieldSlug: 'note',
        language: 'en',
      });

      await core.destinations.delete({ projectId, id: demandingSite.id });
    });

    it('names an Entry whose Value breaks a constraint of the Contract', async function () {
      const text = flattenFieldDefinitions(collection.fieldDefinitions).find(
        (field) => field.fieldType === 'text'
      );
      const stricter = structuredClone(contract);
      const field = flattenFieldDefinitions(
        stricter.collections[0]?.fieldDefinitions ?? []
      ).find((candidate) => candidate.id === text?.id);
      if (field !== undefined && 'max' in field) {
        field.max = 1;
      }
      stricter.version = '2.0.0';
      const theme = await createFakeTheme();
      await theme.release({ tag: 'v2.0.0', files: contractFileOf(stricter) });
      const strict = await core.destinations.create({
        projectId,
        name: 'strict.example',
        url: theme.url,
      });

      const issues = await core.destinations.checkAll({
        projectId,
        id: strict.id,
      });

      expect(
        issues.filter((issue) => issue.issue === 'constraint_violation').length
      ).toBeGreaterThan(0);
      expect(issues[0]).toMatchObject({
        issue: 'constraint_violation',
        entryId: entry.id,
        fieldDefinitionId: text?.id,
      });

      await core.destinations.delete({ projectId, id: strict.id });
    });

    it('names what the Mapping fills from a field definition the Project dropped', async function () {
      const optional = await optionalCollection('stale-note');
      const noteEntry = await core.entries.create({
        projectId,
        collectionId: optional.collection.id,
        values: {
          ...titleValue(),
          note: {
            objectType: 'value',
            valueType: 'string',
            content: { en: 'A note', de: 'Eine Notiz' },
          },
        },
      });
      const demanding = await contractDemanding(optional.fieldDefinitionId);
      const theme = await createFakeTheme();
      await theme.release({
        tag: `v${demanding.version}`,
        files: contractFileOf(demanding),
      });
      const stale = await core.destinations.create({
        projectId,
        name: 'stale.example',
        url: theme.url,
      });

      // The Project drops the field definition the theme needs, which Core
      // takes once the content loss is accepted, and the Mapping goes on
      // naming it
      await core.collections.update({
        ...collectionUpdateProps(projectId, optional.collection),
        fieldDefinitions: optional.collection.fieldDefinitions.filter(
          (fieldDefinition) => {
            return fieldDefinition.id !== optional.fieldDefinitionId;
          }
        ),
        acceptedContentLoss: [optional.fieldDefinitionId],
      });

      const afterField = await core.destinations.checkAll({
        projectId,
        id: stale.id,
      });
      expect(
        afterField.filter((issue) => {
          return (
            issue.issue === 'field_not_mapped' &&
            issue.contractCollectionId === optional.collection.id
          );
        })
      ).toMatchObject([
        {
          issue: 'field_not_mapped',
          contractFieldDefinitionId: optional.fieldDefinitionId,
        },
      ]);
      expect(
        await core.destinations.check({
          projectId,
          id: stale.id,
          collectionId: optional.collection.id,
          entryId: noteEntry.id,
        })
      ).toMatchObject(afterField);

      // And the whole Collection goes, so nothing fills the Contract's own
      await core.collections.delete({
        projectId,
        id: optional.collection.id,
      });

      const afterCollection = await core.destinations.checkAll({
        projectId,
        id: stale.id,
      });
      expect(
        afterCollection.filter((issue) => {
          return (
            issue.issue === 'collection_not_mapped' &&
            issue.contractCollectionId === optional.collection.id
          );
        })
      ).toHaveLength(1);

      await core.destinations.delete({ projectId, id: stale.id });
    });

    it('throws NotFound for a website the Project does not hold', async function () {
      await expectCoreError(
        core.destinations.checkAll({ projectId, id: uuid() }),
        'NotFound'
      );
    });
  });
});
