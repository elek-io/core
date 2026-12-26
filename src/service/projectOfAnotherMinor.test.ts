import Fs from 'fs-extra';
import Path from 'node:path';
import Semver from 'semver';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import ElekIoCore from '../index.node.js';
import core, { projectFileSchema, uuid, type Project } from '../test/setup.js';
import { readFile } from '../test/documentation.js';
import {
  createProject,
  expectCoreError,
  titleFieldDefinition,
  titleFieldSlug,
} from '../test/util.js';

/**
 * A Core opens a Project only while the major and the minor of the
 * `coreVersion` in its `project.json` match its own, whichever patch is
 * newer. An older Core used to read a Project a newer one saved and drop
 * what it did not know at the next save.
 *
 * One row per public method that works on a working copy, because a method
 * added later is one row, and a row that cannot be written is a method
 * nobody decided the refusal of.
 *
 * @see ../../docs/schema-changes.md
 */

const installed = core.coreVersion;
const nextMinor = `${Semver.major(installed)}.${Semver.minor(installed) + 1}.0`;
const previousMinor =
  Semver.minor(installed) > 0
    ? `${Semver.major(installed)}.${Semver.minor(installed) - 1}.0`
    : `${Semver.major(installed) - 1}.0.0`;
const newerPatch = `${Semver.major(installed)}.${Semver.minor(installed)}.${
  Semver.patch(installed) + 1
}`;

describe('A Project of another Core version', function () {
  let project: Project & { destroy: () => Promise<void> };
  let projectPath = '';
  let projectFilePath = '';

  beforeAll(async function () {
    project = await createProject('Another minor');
    projectPath = core.util.pathTo.project(project.id);
    projectFilePath = core.util.pathTo.projectFile(project.id);
  });

  afterAll(async function () {
    await wroteCoreVersion(installed);
    await project.destroy();
  });

  /**
   * Writes `project.json` under the given Core version, which is the state
   * another Core left behind. Written through git rather than through Core,
   * because Core writes no version but its own.
   */
  async function wroteCoreVersion(coreVersion: string): Promise<void> {
    const file = projectFileSchema.parse(await Fs.readJson(projectFilePath));
    if (file.coreVersion === coreVersion) {
      return;
    }
    await Fs.writeJson(projectFilePath, { ...file, coreVersion });
    await core.git.add(projectPath, [projectFilePath]);
    await core.git.commit(projectPath, {
      method: 'update',
      reference: { objectType: 'project', id: project.id },
    });
  }

  /**
   * Every public method that reads or writes a working copy, each with props
   * that parse, because the guard runs once the call knows which Project it
   * is about. Nothing any of them names has to exist.
   */
  function calls(): [label: string, run: () => Promise<unknown>][] {
    const id = uuid();
    const collectionId = uuid();
    const titleFieldId = uuid();
    const name = {
      singular: { en: 'A', de: 'A' },
      plural: { en: 'A', de: 'A' },
    };
    return [
      // Projects
      ['projects.read', () => core.projects.read({ id: project.id })],
      ['projects.history', () => core.projects.history({ id: project.id })],
      [
        'projects.update',
        () =>
          core.projects.update({
            id: project.id,
            name: 'Never renamed',
            description: project.description,
            settings: project.settings,
          }),
      ],
      [
        'projects.branches.list',
        () => core.projects.branches.list({ id: project.id }),
      ],
      [
        'projects.branches.current',
        () => core.projects.branches.current({ id: project.id }),
      ],
      [
        'projects.branches.switch',
        () => core.projects.branches.switch({ id: project.id, branch: 'main' }),
      ],
      [
        'projects.setRemoteOriginUrl',
        () =>
          core.projects.setRemoteOriginUrl({
            id: project.id,
            url: 'https://example.com/never.git',
          }),
      ],
      [
        'projects.synchronize',
        () => core.projects.synchronize({ id: project.id }),
      ],
      // Collections
      [
        'collections.create',
        () =>
          core.collections.create({
            projectId: project.id,
            icon: 'home',
            name,
            slug: { singular: 'never', plural: 'nevers' },
            description: { en: 'Never', de: 'Never' },
            entryTitleFieldDefinitionId: titleFieldId,
            fieldDefinitions: [titleFieldDefinition(titleFieldId)],
          }),
      ],
      [
        'collections.read',
        () => core.collections.read({ projectId: project.id, id }),
      ],
      [
        'collections.readBySlug',
        () =>
          core.collections.readBySlug({
            projectId: project.id,
            slug: 'nevers',
          }),
      ],
      [
        'collections.resolveCollectionId',
        () =>
          core.collections.resolveCollectionId({
            projectId: project.id,
            idOrSlug: 'any',
          }),
      ],
      [
        'collections.history',
        () => core.collections.history({ projectId: project.id, id }),
      ],
      [
        'collections.update',
        () =>
          core.collections.update({
            projectId: project.id,
            id,
            icon: 'home',
            name,
            slug: { singular: 'never', plural: 'nevers' },
            description: { en: 'Never', de: 'Never' },
            entryTitleFieldDefinitionId: titleFieldId,
            fieldDefinitions: [titleFieldDefinition(titleFieldId)],
          }),
      ],
      [
        'collections.delete',
        () => core.collections.delete({ projectId: project.id, id }),
      ],
      [
        'collections.list',
        () => core.collections.list({ projectId: project.id }),
      ],
      [
        'collections.count',
        () => core.collections.count({ projectId: project.id }),
      ],
      // Components
      [
        'components.create',
        () =>
          core.components.create({
            projectId: project.id,
            name: { en: 'Never', de: 'Never' },
            slug: 'never',
            description: { en: 'Never', de: 'Never' },
            fieldDefinitions: [],
          }),
      ],
      [
        'components.read',
        () => core.components.read({ projectId: project.id, id }),
      ],
      [
        'components.readBySlug',
        () =>
          core.components.readBySlug({ projectId: project.id, slug: 'never' }),
      ],
      [
        'components.resolveComponentId',
        () =>
          core.components.resolveComponentId({
            projectId: project.id,
            idOrSlug: 'a',
          }),
      ],
      [
        'components.history',
        () => core.components.history({ projectId: project.id, id }),
      ],
      [
        'components.update',
        () =>
          core.components.update({
            projectId: project.id,
            id,
            name: { en: 'Never', de: 'Never' },
            slug: 'never',
            description: { en: 'Never', de: 'Never' },
            fieldDefinitions: [],
          }),
      ],
      [
        'components.delete',
        () => core.components.delete({ projectId: project.id, id }),
      ],
      [
        'components.list',
        () => core.components.list({ projectId: project.id }),
      ],
      [
        'components.count',
        () => core.components.count({ projectId: project.id }),
      ],
      ['components.listAllIds', () => core.components.listAllIds(project.id)],
      // Entries
      [
        'entries.create',
        () =>
          core.entries.create({
            projectId: project.id,
            collectionId,
            values: {},
          }),
      ],
      [
        'entries.read',
        () => core.entries.read({ projectId: project.id, collectionId, id }),
      ],
      [
        'entries.history',
        () => core.entries.history({ projectId: project.id, collectionId, id }),
      ],
      [
        'entries.update',
        () =>
          core.entries.update({
            projectId: project.id,
            collectionId,
            id,
            values: {},
          }),
      ],
      [
        'entries.delete',
        () => core.entries.delete({ projectId: project.id, collectionId, id }),
      ],
      [
        'entries.list',
        () => core.entries.list({ projectId: project.id, collectionId }),
      ],
      [
        'entries.count',
        () => core.entries.count({ projectId: project.id, collectionId }),
      ],
      // Assets
      [
        'assets.create',
        () =>
          core.assets.create({
            projectId: project.id,
            filePath: 'src/test/data/150x150.png',
            name: 'Never',
            slug: 'never',
            description: 'Never',
          }),
      ],
      ['assets.read', () => core.assets.read({ projectId: project.id, id })],
      [
        'assets.history',
        () => core.assets.history({ projectId: project.id, id }),
      ],
      [
        'assets.save',
        () =>
          core.assets.save({
            projectId: project.id,
            id,
            filePath: Path.join(core.util.pathTo.tmp, `${id}.png`),
          }),
      ],
      [
        'assets.update',
        () =>
          core.assets.update({
            projectId: project.id,
            id,
            name: 'Never',
            slug: 'never',
            description: 'Never',
          }),
      ],
      [
        'assets.delete',
        () =>
          core.assets.delete({ projectId: project.id, id, extension: 'png' }),
      ],
      ['assets.list', () => core.assets.list({ projectId: project.id })],
      ['assets.count', () => core.assets.count({ projectId: project.id })],
      // Contracts
      [
        'contracts.export',
        () =>
          core.contracts.export({
            projectId: project.id,
            name: '@acme/never',
            version: '1.0.0',
            destinationType: 'website',
          }),
      ],
      [
        'contracts.read',
        () => core.contracts.read({ projectId: project.id, id }),
      ],
      [
        'contracts.readVersion',
        () =>
          core.contracts.readVersion({
            projectId: project.id,
            id,
            version: '1.0.0',
          }),
      ],
      [
        'contracts.update',
        () =>
          core.contracts.update({
            projectId: project.id,
            id,
            origin: { type: 'git', url: '/srv/themes/never.git' },
          }),
      ],
      ['contracts.list', () => core.contracts.list({ projectId: project.id })],
      [
        'contracts.count',
        () => core.contracts.count({ projectId: project.id }),
      ],
      // Destinations
      [
        'destinations.create',
        () =>
          core.destinations.create({
            projectId: project.id,
            name: 'never.example',
            url: 'https://example.com/never.git',
          }),
      ],
      [
        'destinations.read',
        () => core.destinations.read({ projectId: project.id, id }),
      ],
      [
        'destinations.history',
        () => core.destinations.history({ projectId: project.id, id }),
      ],
      [
        'destinations.update',
        () =>
          core.destinations.update({
            projectId: project.id,
            id,
            name: 'never.example',
            mapping: { collections: {} },
          }),
      ],
      [
        'destinations.delete',
        () => core.destinations.delete({ projectId: project.id, id }),
      ],
      [
        'destinations.list',
        () => core.destinations.list({ projectId: project.id }),
      ],
      [
        'destinations.count',
        () => core.destinations.count({ projectId: project.id }),
      ],
      [
        'destinations.check',
        () =>
          core.destinations.check({
            projectId: project.id,
            id,
            collectionId,
            entryId: uuid(),
          }),
      ],
      [
        'destinations.checkAll',
        () => core.destinations.checkAll({ projectId: project.id, id }),
      ],
      [
        'destinations.newerVersions',
        () => core.destinations.newerVersions({ projectId: project.id, id }),
      ],
      [
        'destinations.keepVersion',
        () => core.destinations.keepVersion({ projectId: project.id, id }),
      ],
      [
        'destinations.switchVersion',
        () => core.destinations.switchVersion({ projectId: project.id, id }),
      ],
      [
        'destinations.checkMapping',
        () =>
          core.destinations.checkMapping({
            projectId: project.id,
            id,
            mapping: { collections: {} },
          }),
      ],
      [
        'destinations.values',
        () =>
          core.destinations.values({
            projectId: project.id,
            id,
            contractCollectionId: uuid(),
            entryId: uuid(),
          }),
      ],
      [
        'destinations.createdCollections',
        () =>
          core.destinations.createdCollections({ projectId: project.id, id }),
      ],
      [
        'destinations.createCollection',
        () =>
          core.destinations.createCollection({
            projectId: project.id,
            id,
            contractCollectionId: uuid(),
          }),
      ],
      [
        'destinations.createFieldDefinition',
        () =>
          core.destinations.createFieldDefinition({
            projectId: project.id,
            id,
            contractCollectionId: uuid(),
            contractFieldDefinitionId: uuid(),
          }),
      ],
      // Releases
      ['releases.list', () => core.releases.list({ projectId: project.id })],
      [
        'releases.changes',
        () => core.releases.changes({ projectId: project.id, tagId: uuid() }),
      ],
      [
        'releases.prepare',
        () => core.releases.prepare({ projectId: project.id }),
      ],
      [
        'releases.create',
        () => core.releases.create({ projectId: project.id }),
      ],
      [
        'releases.createPreview',
        () => core.releases.createPreview({ projectId: project.id }),
      ],
      // References
      [
        'references.readEntryFileMigrating',
        () =>
          core.references.readEntryFileMigrating(
            project.id,
            core.util.pathTo.entryFile(project.id, collectionId, id)
          ),
      ],
      [
        'references.findEntriesReferencing',
        () =>
          core.references.findEntriesReferencing({
            projectId: project.id,
            collectionId,
            entryId: id,
          }),
      ],
      [
        'references.findDanglingReferences',
        () => core.references.findDanglingReferences(project.id),
      ],
      [
        'references.validateValueReferences',
        () =>
          core.references.validateValueReferences({}, [], project.id, () => []),
      ],
    ];
  }

  describe('a newer Core wrote it', function () {
    let tipBefore = '';

    beforeAll(async function () {
      await wroteCoreVersion(nextMinor);
      tipBefore = await core.git.revParse(projectPath, 'HEAD');
    });

    it.each(calls())('refuses %s', async function (_label, run) {
      await expectCoreError(
        run(),
        'VersionSkew',
        `was written by @elek-io/core "${nextMinor}" while "${installed}" is installed`,
        'newer_core_version'
      );
    });

    it('names the update of the dependency as the way out', async function () {
      await expectCoreError(
        core.projects.read({ id: project.id }),
        'VersionSkew',
        `Update the "@elek-io/core" dependency to "${nextMinor}" or newer.`,
        'newer_core_version'
      );
    });

    it('changed nothing on disk while refusing all of them', async function () {
      expect(await core.git.revParse(projectPath, 'HEAD')).toEqual(tipBefore);
      expect((await core.git.status(projectPath)).files).toEqual([]);
    });
  });

  describe('an older Core wrote it', function () {
    beforeAll(async function () {
      await wroteCoreVersion(previousMinor);
    });

    it.each(calls())('refuses %s', async function (_label, run) {
      await expectCoreError(
        run(),
        'VersionSkew',
        `was written by @elek-io/core "${previousMinor}" while "${installed}" is installed`,
        'older_core_version'
      );
    });

    it('names the upgrade of the Project as the way out', async function () {
      await expectCoreError(
        core.projects.read({ id: project.id }),
        'VersionSkew',
        'Upgrade the Project with "projects.upgrade()"',
        'older_core_version'
      );
    });

    it('answers it as one to upgrade rather than refusing the list', async function () {
      const outdated = await core.projects.listOutdated();

      expect(outdated.list.map(({ id }) => id)).toContain(project.id);
    });
  });

  describe('a Core that writes nothing into it', function () {
    /** A read-only Core on the same data directory, as a site's build runs */
    async function readOnly<T>(body: (reader: ElekIoCore) => Promise<T>) {
      const reader = new ElekIoCore({
        isReadOnly: true,
        log: { level: 'error' },
      });
      try {
        return await body(reader);
      } finally {
        await reader.dispose();
      }
    }

    it('reads a Project an older Core wrote, because it writes nothing', async function () {
      await wroteCoreVersion(previousMinor);

      const read = await readOnly((reader) =>
        reader.projects.read({ id: project.id })
      );

      expect(read.coreVersion).toEqual(previousMinor);
    });

    it('refuses a Project a newer Core wrote all the same', async function () {
      await wroteCoreVersion(nextMinor);

      await readOnly(async (reader) => {
        await expectCoreError(
          reader.projects.read({ id: project.id }),
          'VersionSkew',
          nextMinor,
          'newer_core_version'
        );
      });
    });

    it('reads a provisioned copy an older Core wrote', async function () {
      await wroteCoreVersion(previousMinor);
      const markerPath = core.util.pathTo.projectProvisionedMarker(project.id);
      await Fs.writeFile(markerPath, 'Provisioned by @elek-io/core\n');

      try {
        // A writable Core reads it too, because it writes no Project a
        // provision run overwrites
        expect(
          (await core.projects.read({ id: project.id })).coreVersion
        ).toEqual(previousMinor);
      } finally {
        await Fs.remove(markerPath);
      }
    });
  });

  describe('another patch of its own minor', function () {
    beforeAll(async function () {
      await wroteCoreVersion(newerPatch);
    });

    it.each(calls().filter(([label]) => label.endsWith('.read')))(
      'opens for %s',
      async function (_label, run) {
        // Whatever the call answers, it is not the version that refused it
        const error = await run().then(
          () => null,
          (caught: unknown) => caught
        );

        expect(error === null || (error as { type?: string }).type).not.toEqual(
          'VersionSkew'
        );
      }
    );

    it('is no Project to upgrade, because the minor is the installed one', async function () {
      const outdated = await core.projects.listOutdated();

      expect(outdated.list.map(({ id }) => id)).not.toContain(project.id);
    });
  });

  describe('the way back to draft', function () {
    /**
     * Both branches under an older Core version with the tree on `main`,
     * which is where an upgrade, a Release or a switch made before the
     * update leaves a Project. Set through git, because no call of this Core
     * writes into a Project it does not open.
     */
    async function treeOnMain(coreVersion: string): Promise<void> {
      await wroteCoreVersion(installed);
      await core.git.branches.switch(projectPath, 'main');
      await wroteCoreVersion(coreVersion);
    }

    afterAll(async function () {
      await core.git.branches.switch(projectPath, 'draft');
    });

    it('switches back while an older Core wrote the Project', async function () {
      await treeOnMain(previousMinor);

      await core.projects.branches.switch({
        id: project.id,
        branch: 'draft',
      });

      expect(await core.git.branches.current(projectPath)).toEqual('draft');
    });

    it('refuses the switch while a newer Core wrote the Project', async function () {
      await treeOnMain(nextMinor);

      // Nothing of such a Project is touched, not even the files a switch
      // would put on disk, because no upgrade takes it on this Core
      await expectCoreError(
        core.projects.branches.switch({ id: project.id, branch: 'draft' }),
        'VersionSkew',
        `was written by @elek-io/core "${nextMinor}"`,
        'newer_core_version'
      );
      expect(await core.git.branches.current(projectPath)).toEqual('main');
      await core.git.branches.switch(projectPath, 'draft');
    });

    it('refuses the switch to every other branch all the same', async function () {
      await wroteCoreVersion(previousMinor);

      await expectCoreError(
        core.projects.branches.switch({ id: project.id, branch: 'main' }),
        'VersionSkew',
        `was written by @elek-io/core "${previousMinor}"`,
        'older_core_version'
      );
      expect(await core.git.branches.current(projectPath)).toEqual('draft');
    });

    it.each([
      ['discardChanges', { discardChanges: true }],
      [
        'forceCreate at a start point',
        { forceCreate: true, startPoint: 'main' },
      ],
      ['detach', { detach: true }],
      ['create', { create: true }],
    ])(
      'refuses a switch to draft carrying %s, which writes or discards',
      async function (_label, options) {
        await wroteCoreVersion(previousMinor);

        await expectCoreError(
          core.projects.branches.switch({
            id: project.id,
            branch: 'draft',
            options,
          }),
          'VersionSkew',
          `was written by @elek-io/core "${previousMinor}"`,
          'older_core_version'
        );
        expect(await core.git.branches.current(projectPath)).toEqual('draft');
      }
    );
  });

  describe('the guard in a scan of every Entry', function () {
    let scanned: Project & { destroy: () => Promise<void> };
    let collectionId = '';

    beforeAll(async function () {
      scanned = await createProject('Scanned');
      const titleId = uuid();
      const collection = await core.collections.create({
        projectId: scanned.id,
        icon: 'home',
        name: {
          singular: { en: 'Page', de: 'Page' },
          plural: { en: 'Pages', de: 'Pages' },
        },
        slug: { singular: 'page', plural: 'pages' },
        description: { en: 'A Collection', de: 'A Collection' },
        entryTitleFieldDefinitionId: titleId,
        fieldDefinitions: [titleFieldDefinition(titleId)],
      });
      collectionId = collection.id;
      for (const content of ['One', 'Two', 'Three']) {
        await core.entries.create({
          projectId: scanned.id,
          collectionId: collection.id,
          values: {
            [titleFieldSlug]: {
              objectType: 'value',
              valueType: 'string',
              content: { en: content, de: content },
            },
          },
        });
      }
    });

    afterAll(async function () {
      await scanned.destroy();
    });

    it('reads an Entry through the public method, which guards once', async function () {
      const [reference] = await core.entries
        .list({
          projectId: scanned.id,
          collectionId,
          limit: 1,
        })
        .then(({ list }) => list);

      const read = await core.references.readEntryFileMigrating(
        scanned.id,
        core.util.pathTo.entryFile(
          scanned.id,
          collectionId,
          reference?.id ?? ''
        )
      );

      expect(read.id).toEqual(reference?.id);
      // A read that fails with anything but a shape mismatch is a real
      // failure and reaches the caller as it is
      await expectCoreError(
        core.references.readEntryFileMigrating(
          scanned.id,
          core.util.pathTo.entryFile(scanned.id, collectionId, uuid())
        ),
        'NotFound'
      );
    });

    it('reads project.json once rather than once per Entry', async function () {
      const scannedFilePath = core.util.pathTo.projectFile(scanned.id);
      const spy = vi.spyOn(Fs, 'readFile');

      await core.references.findDanglingReferences(scanned.id);

      const reads = spy.mock.calls.filter(([path]) => {
        return path === scannedFilePath;
      }).length;
      spy.mockRestore();
      // The one read of the guard at the public entry point, rather than
      // one per Entry of the scan
      expect(reads).toEqual(1);
    });
  });

  describe('the methods a row has to exist for', function () {
    /** Every public method a service file declares, by its source */
    function publicMethodsOf(file: string): string[] {
      const source = readFile(`src/service/${file}.ts`);
      const declared = [
        ...source.matchAll(/^ {2}public (?:async )?([a-zA-Z]+)[(<]/gm),
      ]
        .map(([, name]) => name ?? '')
        // The constructor is no method a call reaches
        .filter((name) => name !== 'constructor');
      // `\s*` after the bracket, because prettier moves the props of a
      // method with a long signature onto the next line, which is what
      // `branches.list` itself looks like
      const inNamespace = [
        ...source.matchAll(/^ {4}([a-zA-Z]+): \(\s*props/gm),
      ].map(([, name]) => name ?? '');
      return [...declared, ...inNamespace];
    }

    /** The namespace each service hangs off `core` under */
    const namespaces: Record<string, string> = {
      ProjectService: 'projects',
      CollectionService: 'collections',
      ComponentService: 'components',
      EntryService: 'entries',
      AssetService: 'assets',
      ContractService: 'contracts',
      DestinationService: 'destinations',
      ReleaseService: 'releases',
      ReferenceService: 'references',
    };

    /**
     * What works on no working copy of a Project, each with why. A method
     * this does not name and the table does not hold fails below.
     */
    const outside: Record<string, string[]> = {
      ProjectService: [
        // Answers a Project of another minor rather than refusing
        'list',
        'listOutdated',
        // Makes or checks the copy itself, before there is one to guard
        'create',
        'clone',
        'provision',
        // Keeps its own guards, so a Project that does not open still goes
        'delete',
        'getChanges',
        // What takes the Project onto this Core's version
        'upgrade',
        // Touches no Project folder
        'count',
        'isProject',
        'migrate',
      ],
      CollectionService: ['isCollection', 'migrate'],
      ComponentService: ['isComponent', 'migrate'],
      EntryService: ['isEntry', 'migrate'],
      AssetService: ['isAsset', 'migrate'],
      ContractService: [
        // Reads a theme's address rather than a Project
        'readFromTheme',
        'versionsFromTheme',
        // Makes the Project it answers
        'import',
        'migrate',
      ],
      DestinationService: ['isDestination', 'migrate'],
      ReleaseService: [],
      ReferenceService: [],
    };

    it.each(Object.keys(outside))('%s', function (file) {
      // Per service, so a row of another one never covers a method here
      const covered = new Set(
        calls()
          .map(([label]) => label.split('.'))
          .filter((parts) => parts[0] === namespaces[file])
          .map((parts) => parts.at(-1) ?? '')
      );
      const missing = publicMethodsOf(file).filter((name) => {
        return (
          covered.has(name) === false &&
          (outside[file] ?? []).includes(name) === false
        );
      });

      expect(missing).toEqual([]);
    });
  });
});
