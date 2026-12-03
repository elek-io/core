import Fs from 'fs-extra';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import core, { type Collection, type Contract } from '../test/setup.js';
import { contractFileOf, createFakeTheme } from '../test/theme.js';
import {
  createCollection,
  createProject,
  ensureCleanGitStatus,
} from '../test/util.js';

/**
 * Upgrading a Project rewrites the Contracts it keeps and the Destinations
 * that follow them, with every other object file, so a Mapping an older Core
 * wrote reads under the installed one.
 */
describe('upgrading a Project that has a website', function () {
  let project: Awaited<ReturnType<typeof createProject>>;
  let collection: Collection;
  let contract: Contract;

  beforeAll(async function () {
    project = await createProject('Upgraded website');
    collection = await createCollection(project.id);
    contract = await core.contracts.generate({
      projectId: project.id,
      name: '@acme/upgrade-site',
      version: '1.0.0',
    });
  });

  afterAll(async function () {
    await project.destroy();
  });

  /** The file given, written back under the Core version given, and committed */
  async function wroteUnder(filePath: string, coreVersion: string) {
    await Fs.outputJson(filePath, {
      ...(await Fs.readJson(filePath)),
      coreVersion,
    });
    await core.git.add(core.util.pathTo.project(project.id), [filePath]);
    await core.git.commit(core.util.pathTo.project(project.id), {
      method: 'update',
      reference: { objectType: 'project', id: project.id },
    });
  }

  it('rewrites its Contract and its Destination with every other file', async function ({
    task,
  }) {
    const theme = await createFakeTheme();
    await theme.release({ tag: 'v1.0.0', files: contractFileOf(contract) });
    const website = await core.destinations.create({
      projectId: project.id,
      kind: 'website',
      name: 'upgraded.example',
      url: theme.url,
    });
    const destinationFilePath = core.util.pathTo.destinationFile(
      project.id,
      website.id
    );
    const contractFilePath = core.util.pathTo.contractFile(
      project.id,
      website.contract.id
    );
    const projectFilePath = core.util.pathTo.projectFile(project.id);
    // What an older Core left behind: the Project and both of its files
    // stamped with a version this one is newer than
    for (const filePath of [
      destinationFilePath,
      contractFilePath,
      projectFilePath,
    ]) {
      await wroteUnder(filePath, '0.0.1');
    }

    await core.projects.upgrade({ id: project.id });

    expect(
      (await core.destinations.read({ projectId: project.id, id: website.id }))
        .coreVersion
    ).toEqual(core.coreVersion);
    expect(
      (
        await core.contracts.read({
          projectId: project.id,
          id: website.contract.id,
        })
      ).coreVersion
    ).toEqual(core.coreVersion);
    // The copy of the Contract's version is no object file, so the upgrade
    // leaves it as the theme wrote it
    expect(
      await Fs.readJson(
        core.util.pathTo.contractVersionFile(
          project.id,
          website.contract.id,
          website.contract.version
        )
      )
    ).not.toHaveProperty('coreVersion');
    // The Mapping the older Core wrote is the one that comes back
    expect(
      (await core.destinations.read({ projectId: project.id, id: website.id }))
        .mapping.collections[collection.id]?.from.collectionId
    ).toEqual(collection.id);
    await ensureCleanGitStatus(task, project.id);
  });

  it('upgrades a Project whose folders predate Destinations', async function ({
    task,
  }) {
    const older = await createProject('Older Project');
    await createCollection(older.id);
    await Fs.remove(core.util.pathTo.destinations(older.id));
    await Fs.remove(core.util.pathTo.contracts(older.id));
    const projectFilePath = core.util.pathTo.projectFile(older.id);
    await Fs.outputJson(projectFilePath, {
      ...(await Fs.readJson(projectFilePath)),
      coreVersion: '0.0.1',
    });
    await core.git.add(core.util.pathTo.project(older.id), ['.']);
    await core.git.commit(core.util.pathTo.project(older.id), {
      method: 'update',
      reference: { objectType: 'project', id: older.id },
    });

    await core.projects.upgrade({ id: older.id });

    expect((await core.projects.read({ id: older.id })).coreVersion).toEqual(
      core.coreVersion
    );
    await ensureCleanGitStatus(task, older.id);
    await older.destroy();
  });
});
