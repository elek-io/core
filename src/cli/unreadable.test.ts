import Fs from 'fs-extra';
import Path from 'node:path';
import { afterAll, describe, expect, it, onTestFinished } from 'vitest';
import core, { uuid } from '../test/setup.js';
import {
  createAsset,
  createCollection,
  createComponent,
  createEntry,
  createProject,
  expectCoreError,
} from '../test/util.js';
import { exportAction } from './exportAction.js';
import { generateApiClientAction } from './generateApiClientAction.js';
import { generateTypesAction } from './generateTypesAction.js';

/**
 * Every command that writes content or types out of a Project stops on an
 * object Core cannot read, rather than writing them without it.
 *
 * Each test breaks a file of a Project the CLI's own Core has not read yet,
 * so nothing it cached hides the broken one.
 */
describe('a command on content Core cannot read', function () {
  const outDirs: string[] = [];

  afterAll(async function () {
    await Promise.all(outDirs.map((dir) => Fs.remove(dir)));
  });

  /** A directory of its own to write into, removed once the file ran */
  function outDir(): string {
    const dir = Path.join(core.util.pathTo.tmp, `unreadable-${uuid()}`);
    outDirs.push(dir);
    return dir;
  }

  /** Writes a file no schema of Core reads, the way a broken edit leaves it */
  async function breakFile(path: string): Promise<void> {
    await Fs.writeJson(path, { ...(await Fs.readJson(path)), id: 42 });
  }

  /** A Project holding one of each object a command reads, all readable */
  async function readableProject() {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createCollection(project.id);
    const asset = await createAsset(project.id);
    const entry = await createEntry(project.id, collection.id, asset.id);
    const component = await createComponent(project.id);
    return { project, collection, asset, entry, component };
  }

  for (const template of ['nested', 'separate'] as const) {
    it(`stops a ${template} export on an Entry it cannot read`, async function () {
      const { project, collection, entry } = await readableProject();
      await breakFile(
        core.util.pathTo.entryFile(project.id, collection.id, entry.id)
      );

      await expectCoreError(
        exportAction({
          outDir: outDir(),
          projects: [project.id],
          template,
          options: { watch: false },
        }),
        'PreconditionFailed',
        `"${entry.id}" (Internal)`,
        'unreadable_objects'
      );
    });

    it(`stops a ${template} export on an Asset it cannot read`, async function () {
      const { project, asset } = await readableProject();
      await breakFile(core.util.pathTo.assetFile(project.id, asset.id));

      await expectCoreError(
        exportAction({
          outDir: outDir(),
          projects: [project.id],
          template,
          options: { watch: false },
        }),
        'PreconditionFailed',
        `"${asset.id}" (Internal)`,
        'unreadable_objects'
      );
    });

    it(`stops a ${template} export on a Component it cannot read`, async function () {
      const { project, component } = await readableProject();
      await breakFile(core.util.pathTo.componentFile(project.id, component.id));

      await expectCoreError(
        exportAction({
          outDir: outDir(),
          projects: [project.id],
          template,
          options: { watch: false },
        }),
        'PreconditionFailed',
        `"${component.id}" (Internal)`,
        'unreadable_objects'
      );
    });

    it(`stops a ${template} export on a Collection it cannot read`, async function () {
      const { project, collection } = await readableProject();
      await breakFile(
        core.util.pathTo.collectionFile(project.id, collection.id)
      );

      await expectCoreError(
        exportAction({
          outDir: outDir(),
          projects: [project.id],
          template,
          options: { watch: false },
        }),
        'PreconditionFailed',
        `"${collection.id}" (Internal)`,
        'unreadable_objects'
      );
    });
  }

  for (const template of ['nested', 'separate'] as const) {
    it(`writes nothing of a ${template} export it stopped`, async function () {
      // The Entry is the last thing an export reads, so everything before it
      // was read and nothing of it may be on disk
      const { project, collection, entry } = await readableProject();
      await breakFile(
        core.util.pathTo.entryFile(project.id, collection.id, entry.id)
      );
      const dir = outDir();

      await expectCoreError(
        exportAction({
          outDir: dir,
          projects: [project.id],
          template,
          options: { watch: false },
        }),
        'PreconditionFailed',
        `"${entry.id}" (Internal)`,
        'unreadable_objects'
      );

      expect(await Fs.pathExists(dir)).toEqual(false);
    });
  }

  it('stops an export of every Project on a Project it cannot read', async function () {
    const { project } = await readableProject();
    await breakFile(core.util.pathTo.projectFile(project.id));

    await expectCoreError(
      exportAction({
        outDir: outDir(),
        projects: 'all',
        template: 'nested',
        options: { watch: false },
      }),
      'PreconditionFailed',
      `"${project.id}" (Internal)`,
      'unreadable_objects'
    );
  });

  it('stops generating types on a Collection it cannot read', async function () {
    const { project, collection } = await readableProject();
    await breakFile(core.util.pathTo.collectionFile(project.id, collection.id));

    await expectCoreError(
      generateTypesAction({
        outDir: outDir(),
        language: 'ts',
        projects: [project.id],
        options: { watch: false },
      }),
      'PreconditionFailed',
      `"${collection.id}" (Internal)`,
      'unreadable_objects'
    );
  });

  it('stops generating types on a Component it cannot read', async function () {
    const { project, component } = await readableProject();
    await breakFile(core.util.pathTo.componentFile(project.id, component.id));

    await expectCoreError(
      generateTypesAction({
        outDir: outDir(),
        language: 'ts',
        projects: [project.id],
        options: { watch: false },
      }),
      'PreconditionFailed',
      `"${component.id}" (Internal)`,
      'unreadable_objects'
    );
  });

  it('stops generating types for every Project on a Project it cannot read', async function () {
    const { project } = await readableProject();
    await breakFile(core.util.pathTo.projectFile(project.id));

    await expectCoreError(
      generateTypesAction({
        outDir: outDir(),
        language: 'ts',
        projects: 'all',
        options: { watch: false },
      }),
      'PreconditionFailed',
      `"${project.id}" (Internal)`,
      'unreadable_objects'
    );
  });

  it('stops generating the API client on a Collection it cannot read', async function () {
    const { project, collection } = await readableProject();
    await breakFile(core.util.pathTo.collectionFile(project.id, collection.id));

    await expectCoreError(
      generateApiClientAction({
        outDir: outDir(),
        language: 'ts',
        format: 'esm',
        target: 'es2020',
        options: { watch: false },
      }),
      'PreconditionFailed',
      `"${collection.id}" (Internal)`,
      'unreadable_objects'
    );
  });
});
