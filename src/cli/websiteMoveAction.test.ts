import Fs from 'fs-extra';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type ElekIoCore from '../index.node.js';
import core, { CoreError, uuid, type Contract } from '../test/setup.js';
import { contractFileOf, createFakeTheme } from '../test/theme.js';
import {
  createCollection,
  createProject,
  expectCoreError,
} from '../test/util.js';
import { getCore } from './util.js';
import { websiteAddAction } from './websiteAddAction.js';
import { websiteMoveAction } from './websiteMoveAction.js';

/**
 * Exercises websiteMoveAction in process, the way websiteAddAction.test.ts
 * does, so the CLI Core of this worker writes into the shared test Core's
 * Projects. The exit code lives in the binary entry, covered by
 * index.cli.test.ts.
 */
describe('websiteMoveAction', function () {
  let projectId = '';
  let contract: Contract;
  /**
   * The Core the action writes through, which is the one every assertion
   * reads through too: two instances on one data directory each cache the
   * files they read, and only this one sees what the action wrote
   */
  let cli: ElekIoCore;

  beforeAll(async function () {
    cli = getCore();
    const project = await createProject();
    projectId = project.id;
    await createCollection(projectId);
    contract = await core.contracts.export({
      projectId,
      name: '@acme/dealer-site',
      version: '1.0.0',
      destinationType: 'website',
    });
  });

  /** The Project's own Contract at another version, under another name */
  function at(version: string, name = '@acme/dealer-site'): Contract {
    return { ...structuredClone(contract), name, version };
  }

  /** A theme that released every Contract given, at its own version */
  async function themeWith(contracts: Contract[]) {
    const theme = await createFakeTheme();
    for (const released of contracts) {
      await theme.release({
        tag: `v${released.version}`,
        files: contractFileOf(released),
      });
    }
    return theme;
  }

  /** A website of the Project on a theme, added the way the CLI adds one */
  async function websiteOn(name: string, theme: { url: string }) {
    await websiteAddAction({ project: projectId, name, theme: theme.url });
    const { list } = await cli.destinations.list({ projectId, limit: 0 });
    const website = list.find((candidate) => candidate.name === name);
    if (website === undefined) {
      throw new Error(`The Project holds no website "${name}"`);
    }
    return website;
  }

  /** The address the Project keeps the Contract of a website at */
  async function addressOf(contractId: string) {
    return (await cli.contracts.read({ projectId, id: contractId })).origin.url;
  }

  it('moves the theme of the website named, and says what it did', async function () {
    const theme = await themeWith([at('1.0.0')]);
    const website = await websiteOn('moved.example', theme);
    const moved = await themeWith([at('1.0.0')]);
    const logged = vi.spyOn(cli.logger, 'info');

    let said = '';
    try {
      await websiteMoveAction({
        project: projectId,
        name: 'moved.example',
        theme: moved.url,
      });
    } finally {
      said = JSON.stringify(logged.mock.calls);
      logged.mockRestore();
    }

    expect(await addressOf(website.contract.id)).toEqual(moved.url);
    expect(said).toContain(
      "The address it came from stays in the Project's history"
    );
    // The name somebody typed stays out, as every record of a website does,
    // see contributing/logging.md
    expect(said).not.toContain('moved.example');
    expect(await cli.projects.branches.current({ id: projectId })).toEqual(
      'draft'
    );
    expect(
      (await cli.git.status(cli.util.pathTo.project(projectId))).files
    ).toEqual([]);
  });

  it('names every other website of the Project that moved with it', async function () {
    const theme = await themeWith([at('1.0.0', '@acme/shared-site')]);
    const one = await websiteOn('shared-one.example', theme);
    const other = await websiteOn('shared-other.example', theme);
    const moved = await themeWith([at('1.0.0', '@acme/shared-site')]);
    const logged = vi.spyOn(cli.logger, 'info');

    let said = '';
    try {
      await websiteMoveAction({
        project: projectId,
        name: 'shared-one.example',
        theme: moved.url,
      });
    } finally {
      said = JSON.stringify(logged.mock.calls);
      logged.mockRestore();
    }

    expect(one.contract.id).toEqual(other.contract.id);
    expect(said).toContain(other.id);
    expect(await addressOf(other.contract.id)).toEqual(moved.url);
  });

  it('says that nothing was written for the address the Contract has', async function () {
    const theme = await themeWith([at('1.0.0', '@acme/same-site')]);
    const website = await websiteOn('same.example', theme);
    const logged = vi.spyOn(cli.logger, 'info');
    const printed = vi
      .spyOn(console, 'log')
      .mockImplementation(() => undefined);

    let said = '';
    let terminal = '';
    try {
      await websiteMoveAction({
        project: projectId,
        name: 'same.example',
        theme: theme.url,
      });
    } finally {
      said = JSON.stringify(logged.mock.calls);
      terminal = JSON.stringify(printed.mock.calls);
      logged.mockRestore();
      printed.mockRestore();
    }

    expect(said).toContain('already reads Contract');
    expect(said).toContain('nothing was written');
    // There is no new address and nothing to take to the remote
    expect(said).not.toContain('at its new address');
    expect(said).not.toContain('Synchronize the Project');
    expect(terminal).toEqual('[]');
    expect(await addressOf(website.contract.id)).toEqual(theme.url);
    expect(
      (await cli.git.status(cli.util.pathTo.project(projectId))).files
    ).toEqual([]);
  });

  it('names every website that reads the theme at its new address', async function () {
    const theme = await themeWith([at('1.0.0', '@acme/named-site')]);
    await websiteOn('named-one.example', theme);
    await websiteOn('named-other.example', theme);
    const moved = await themeWith([at('1.0.0', '@acme/named-site')]);
    const printed = vi
      .spyOn(console, 'log')
      .mockImplementation(() => undefined);

    let terminal = '';
    try {
      await websiteMoveAction({
        project: projectId,
        name: 'named-one.example',
        theme: moved.url,
      });
    } finally {
      terminal = JSON.stringify(printed.mock.calls);
      printed.mockRestore();
    }

    // The one named included, so the list reads as every website on the theme
    expect(terminal).toContain(
      'These websites of the Project read the theme at its new address'
    );
    expect(terminal).toContain('\\"named-one.example\\"');
    expect(terminal).toContain('\\"named-other.example\\"');
  });

  it('takes the website by its id as well', async function () {
    const theme = await themeWith([at('1.0.0', '@acme/by-id-site')]);
    const website = await websiteOn('by-id.example', theme);
    const moved = await themeWith([at('1.0.0', '@acme/by-id-site')]);

    await websiteMoveAction({
      project: projectId,
      name: website.id,
      theme: moved.url,
    });

    expect(await addressOf(website.contract.id)).toEqual(moved.url);
  });

  it('names the websites the Project has when it holds none of that name', async function () {
    const moved = await themeWith([at('1.0.0', '@acme/nothing-site')]);

    await expectCoreError(
      websiteMoveAction({
        project: projectId,
        name: 'nothing.example',
        theme: moved.url,
      }),
      'NotFound',
      'has no website "nothing.example"'
    );
  });

  it('refuses a name two websites of the Project share, naming both', async function () {
    const theme = await themeWith([at('1.0.0', '@acme/twin-site')]);
    const named = await websiteOn('twin.example', theme);
    const moved = await themeWith([at('1.0.0', '@acme/twin-site')]);
    // A copy under its own id, which is what another writer leaves behind
    const twinId = uuid();
    const twin = cli.util.pathTo.destination(projectId, twinId);
    await Fs.copy(cli.util.pathTo.destination(projectId, named.id), twin);
    const twinFile = cli.util.pathTo.destinationFile(projectId, twinId);
    await Fs.writeJson(twinFile, {
      ...((await Fs.readJson(twinFile)) as object),
      id: twinId,
    });

    try {
      const error = await websiteMoveAction({
        project: projectId,
        name: 'twin.example',
        theme: moved.url,
      }).then(
        () => null,
        (caught: unknown) => caught
      );

      expect(error).toMatchObject({ type: 'Conflict' });
      const message = error instanceof CoreError ? error.message : '';
      expect(message).toContain(`"${named.id}"`);
      expect(message).toContain(`"${twinId}"`);
      expect(await addressOf(named.contract.id)).toEqual(theme.url);
    } finally {
      await Fs.remove(twin);
    }
  });

  it('refuses while any website of the Project cannot be read, keeping the address', async function () {
    const theme = await themeWith([at('1.0.0', '@acme/beside-site')]);
    const named = await websiteOn('beside.example', theme);
    const broken = await websiteOn(
      'unreadable.example',
      await themeWith([at('1.0.0', '@acme/broken-site')])
    );
    const moved = await themeWith([at('1.0.0', '@acme/beside-site')]);
    const projectPath = cli.util.pathTo.project(projectId);
    const path = cli.util.pathTo.destinationFile(projectId, broken.id);
    const original: unknown = await Fs.readJson(path);
    // Committed through the action's own Core, whose reset after the commit
    // drops what it cached of the file
    const commit = async (content: unknown) => {
      await Fs.writeJson(path, content);
      await cli.git.add(projectPath, [path]);
      await cli.git.commit(projectPath, {
        method: 'update',
        reference: { objectType: 'destination', id: broken.id },
      });
      await cli.git.reset(projectPath, 'hard', 'HEAD');
    };
    await commit({ ...(original as object), id: 42 });

    try {
      await expectCoreError(
        websiteMoveAction({
          project: projectId,
          name: 'beside.example',
          theme: moved.url,
        }),
        'PreconditionFailed',
        `"${broken.id}" (Internal)`,
        'unreadable_objects'
      );
      expect(await addressOf(named.contract.id)).toEqual(theme.url);
    } finally {
      await commit(original);
    }
  });
});
