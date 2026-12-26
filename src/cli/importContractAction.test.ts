import Fs from 'fs-extra';
import Path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CONTRACT_FILE_NAME, type Contract } from '../schema/index.js';
import core from '../test/setup.js';
import {
  createCollection,
  createComponent,
  createProject,
  expectCoreError,
} from '../test/util.js';
import { importContractAction } from './importContractAction.js';
import { getCore } from './util.js';

/**
 * Exercises importContractAction in process. The CLI Core of this worker
 * resolves its data directory from the worker's ELEK_IO_DATA_DIR, so the
 * shared test Core reads the Projects it makes. Error presentation and the
 * exit code live in the binary entry, covered by index.cli.test.ts.
 */
describe('importContractAction', function () {
  let contract: Contract;
  let themeDir = '';

  beforeAll(async function () {
    getCore();
    const project = await createProject();
    await createCollection(project.id);
    await createComponent(project.id);
    contract = await core.contracts.export({
      projectId: project.id,
      name: '@acme/dealer-site',
      version: '1.2.0',
      destinationType: 'website',
    });
    themeDir = Path.join(core.options.dataDir, 'imported-theme');
    await Fs.outputJson(Path.join(themeDir, CONTRACT_FILE_NAME), contract);
  });

  /** Runs the action, answering the id it printed and what it logged */
  async function run(props: Parameters<typeof importContractAction>[0]) {
    const logged = vi.spyOn(getCore().logger, 'info');
    const printed = vi
      .spyOn(console, 'log')
      .mockImplementation(() => undefined);
    let terminal = '';
    let logFile = '';
    try {
      await importContractAction(props);
    } finally {
      // Read before restoring, which drops what the spy recorded
      terminal = JSON.stringify(printed.mock.calls);
      logFile = JSON.stringify(logged.mock.calls);
      printed.mockRestore();
      logged.mockRestore();
    }
    const projectId = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec(
      terminal
    )?.[0];
    if (projectId === undefined) {
      throw new Error(`No Project id was printed: ${terminal}`);
    }
    return { projectId, logFile };
  }

  it("creates a Project from the directory's Contract and prints its id", async function () {
    const { projectId } = await run({ dir: themeDir, defaultLanguage: 'en' });

    const project = await core.projects.read({ id: projectId });
    expect(project).toMatchObject({
      name: '@acme/dealer-site',
      description: '@acme/dealer-site 1.2.0',
    });
    expect(
      (await core.collections.list({ projectId, limit: 0 })).list.map(
        ({ id }) => id
      )
    ).toEqual(contract.collections.map(({ id }) => id));
  });

  it('takes the name and the description it is given', async function () {
    const { projectId } = await run({
      dir: themeDir,
      defaultLanguage: 'de',
      name: 'Dealer site',
      description: 'Where the dealer site is changed',
    });

    expect(await core.projects.read({ id: projectId })).toMatchObject({
      name: 'Dealer site',
      description: 'Where the dealer site is changed',
      settings: { language: { default: 'de' } },
    });
  });

  it("logs the Project's id and counts, and keeps the names out", async function () {
    const { projectId, logFile } = await run({
      dir: themeDir,
      defaultLanguage: 'en',
      name: 'Dealer site',
    });

    expect(logFile).toContain(projectId);
    expect(logFile).not.toContain('@acme/dealer-site');
    expect(logFile).not.toContain('Dealer site');
    expect(logFile).not.toContain(themeDir);
  });

  it('refuses a directory holding no Contract, and makes no Project', async function () {
    const empty = Path.join(core.options.dataDir, 'empty-theme');
    await Fs.ensureDir(empty);
    const before = await core.projects.count();

    await expectCoreError(
      importContractAction({ dir: empty, defaultLanguage: 'en' }),
      'NotFound',
      CONTRACT_FILE_NAME
    );

    expect(await core.projects.count()).toEqual(before);
  });

  it('refuses a file that does not parse as JSON, and makes no Project', async function () {
    const broken = Path.join(core.options.dataDir, 'broken-theme');
    await Fs.outputFile(Path.join(broken, CONTRACT_FILE_NAME), '{ "name": ');
    const before = await core.projects.count();

    await expectCoreError(
      importContractAction({ dir: broken, defaultLanguage: 'en' }),
      'BadRequest',
      'does not parse as JSON'
    );

    expect(await core.projects.count()).toEqual(before);
  });

  it('refuses a file that is no Contract, and makes no Project', async function () {
    const foreign = Path.join(core.options.dataDir, 'foreign-theme');
    await Fs.outputJson(Path.join(foreign, CONTRACT_FILE_NAME), {
      coreVersion: core.coreVersion,
      destinationType: 'website',
      something: 'else',
    });
    const before = await core.projects.count();

    await expectCoreError(
      importContractAction({ dir: foreign, defaultLanguage: 'en' }),
      'BadRequest',
      'is no Contract'
    );

    expect(await core.projects.count()).toEqual(before);
  });

  it('refuses a Contract that names no Core version, and makes no Project', async function () {
    const versionless = Path.join(core.options.dataDir, 'versionless-theme');
    await Fs.outputJson(Path.join(versionless, CONTRACT_FILE_NAME), {
      something: 'else',
    });
    const before = await core.projects.count();

    await expectCoreError(
      importContractAction({ dir: versionless, defaultLanguage: 'en' }),
      'BadRequest',
      'names no Core version of its own'
    );

    expect(await core.projects.count()).toEqual(before);
  });
});
