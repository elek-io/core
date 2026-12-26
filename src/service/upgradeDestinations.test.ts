import Fs from 'fs-extra';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import core, {
  contractVersionFileSchema,
  type Collection,
  type Contract,
} from '../test/setup.js';
import { contractFileOf, createFakeTheme } from '../test/theme.js';
import {
  createCollection,
  createProject,
  ensureCleanGitStatus,
  execGit,
  expectCoreError,
} from '../test/util.js';

/**
 * Upgrading a Project reads every file it keeps, the Contracts and the
 * Destinations that follow them included, so a Mapping an older Core wrote
 * reads under the installed one.
 */
describe('upgrading a Project that has a website', function () {
  let project: Awaited<ReturnType<typeof createProject>>;
  let collection: Collection;
  let contract: Contract;

  beforeAll(async function () {
    project = await createProject('Upgraded website');
    collection = await createCollection(project.id);
    contract = await core.contracts.export({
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

  it('reads its Contract and its Destination with every other file', async function ({
    task,
  }) {
    const theme = await createFakeTheme();
    await theme.release({ tag: 'v1.0.0', files: contractFileOf(contract) });
    const website = await core.destinations.create({
      projectId: project.id,
      destinationType: 'website',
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
    // What an older Core left behind: a Project written by a version this
    // one is newer than, with the files it wrote under it
    await wroteUnder(projectFilePath, '0.0.1');

    await core.projects.upgrade({ id: project.id });

    expect(
      (
        await core.projects.read({
          id: project.id,
        })
      ).coreVersion
    ).toEqual(core.coreVersion);
    // No file but project.json carries a Core version, the copy of the
    // Contract's version included
    const copyPath = core.util.pathTo.contractVersionFile(
      project.id,
      website.contract.id,
      website.contract.version
    );
    for (const filePath of [destinationFilePath, contractFilePath, copyPath]) {
      expect(await Fs.readJson(filePath)).not.toHaveProperty('coreVersion');
    }
    // The Contract inside that copy carries none either, which is what lets
    // every copy written before this Core read
    const copy: unknown = await Fs.readJson(copyPath);
    expect(contractVersionFileSchema.parse(copy).contract).not.toHaveProperty(
      'coreVersion'
    );
    expect(
      (copy as { contract: Record<string, unknown> }).contract
    ).not.toHaveProperty('coreVersion');
    // The Mapping the older Core wrote is the one that comes back
    expect(
      (await core.destinations.read({ projectId: project.id, id: website.id }))
        .mapping.collections[collection.id]?.from.collectionId
    ).toEqual(collection.id);
    // No migration changed a file, so the upgrade wrote project.json alone
    // and a teammate's edit of any other file meets no conflict
    const written = await execGit(core.util.pathTo.project(project.id), [
      'show',
      '--name-only',
      '--format=',
      'HEAD',
    ]);
    expect(written.split('\n').filter(Boolean)).toEqual(['project.json']);
    await ensureCleanGitStatus(task, project.id);
  });

  it('names a copy of a Contract version it cannot read and changes nothing', async function () {
    // The Contract the website above brought into the Project, whose copy
    // of the version in use the upgrade reads with every other file
    const [kept] = (await core.contracts.list({ projectId: project.id })).list;
    const copyPath = core.util.pathTo.contractVersionFile(
      project.id,
      kept?.id ?? '',
      '1.0.0'
    );
    const copy: unknown = await Fs.readJson(copyPath);
    await Fs.outputJson(copyPath, { broken: true });
    await wroteUnder(core.util.pathTo.projectFile(project.id), '0.0.1');
    const projectPath = core.util.pathTo.project(project.id);
    const before = await execGit(projectPath, ['rev-parse', 'HEAD']);

    await expectCoreError(
      core.projects.upgrade({ id: project.id }),
      'Conflict',
      'Nothing was changed'
    );

    expect(await execGit(projectPath, ['rev-parse', 'HEAD'])).toEqual(before);
    await Fs.outputJson(copyPath, copy);
  });
});
