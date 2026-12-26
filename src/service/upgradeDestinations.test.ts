import Fs from 'fs-extra';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import core, {
  contractVersionFileSchema,
  destinationFileSchema,
  CoreError,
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
      destinationType: 'website',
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

/**
 * What a developer whose Project was written before the three keys of a
 * Contract meets: the upgrade names the object whose file states none of
 * them and changes nothing, so the hand edit happens once and the upgrade
 * runs again. Its own Project, because each test here leaves a file Core
 * cannot read behind.
 */
describe('upgrading a Project written before the Destination type', function () {
  let project: Awaited<ReturnType<typeof createProject>>;
  let website = '';
  let contractId = '';

  beforeAll(async function () {
    project = await createProject('Written before the type');
    await createCollection(project.id);
    const contract = await core.contracts.export({
      projectId: project.id,
      name: '@acme/before-site',
      version: '1.0.0',
      destinationType: 'website',
    });
    const theme = await createFakeTheme();
    await theme.release({ tag: 'v1.0.0', files: contractFileOf(contract) });
    const added = await core.destinations.create({
      projectId: project.id,
      name: 'before.example',
      url: theme.url,
    });
    website = added.id;
    contractId = added.contract.id;
  });

  afterAll(async function () {
    await project.destroy();
  });

  /**
   * Commits the files given and the Project under an older Core version, as
   * a Core that wrote another shape left them. The reset drops what Core
   * cached of either, so the upgrade reads what is on disk.
   */
  async function wroteUnderOlderCore(filePaths: string[]): Promise<void> {
    const projectPath = core.util.pathTo.project(project.id);
    const projectFilePath = core.util.pathTo.projectFile(project.id);
    await Fs.outputJson(projectFilePath, {
      ...(await Fs.readJson(projectFilePath)),
      coreVersion: '0.0.1',
    });
    await core.git.add(projectPath, [...filePaths, projectFilePath]);
    await core.git.commit(projectPath, {
      method: 'update',
      reference: { objectType: 'project', id: project.id },
    });
    await core.git.reset(projectPath, 'hard', 'HEAD');
  }

  it('names the Contract whose copy states none of the three keys', async function () {
    const copyPath = core.util.pathTo.contractVersionFile(
      project.id,
      contractId,
      '1.0.0'
    );
    const copy = contractVersionFileSchema.parse(await Fs.readJson(copyPath));
    const {
      destinationType: _destinationType,
      author: _author,
      description: _description,
      ...stated
    } = copy.contract;
    // A second copy of the same Contract, as a Project on two versions of a
    // theme holds, so one id names two files
    const secondPath = core.util.pathTo.contractVersionFile(
      project.id,
      contractId,
      '1.1.0'
    );
    await Fs.outputJson(copyPath, { ...copy, contract: stated });
    await Fs.outputJson(secondPath, {
      ...copy,
      version: '1.1.0',
      contract: { ...stated, version: '1.1.0' },
    });
    await wroteUnderOlderCore([copyPath, secondPath]);
    const projectPath = core.util.pathTo.project(project.id);
    const before = await execGit(projectPath, ['rev-parse', 'HEAD']);

    const error = await core.projects.upgrade({ id: project.id }).then(
      () => null,
      (caught: unknown) => caught
    );

    // The id of the Contract and the version of each copy, which together
    // say which file to edit, and the Project is left exactly as it was
    const message = error instanceof CoreError ? error.message : '';
    expect(message).toContain(
      `the contract "${contractId}" at version "1.0.0"`
    );
    expect(message).toContain(
      `the contract "${contractId}" at version "1.1.0"`
    );
    expect(await execGit(projectPath, ['rev-parse', 'HEAD'])).toEqual(before);

    // Committed, so the next test resets onto a copy Core reads and its
    // refusal names the Destination alone
    await Fs.outputJson(copyPath, copy);
    await Fs.remove(secondPath);
    await core.git.add(projectPath, [copyPath, secondPath]);
    await core.git.commit(projectPath, {
      method: 'update',
      reference: { objectType: 'contract', id: contractId },
    });
  });

  it('names the Destination whose file states no type', async function () {
    const filePath = core.util.pathTo.destinationFile(project.id, website);
    const file = destinationFileSchema.parse(await Fs.readJson(filePath));
    // The key an older Core wrote is no key of this one, so its file reads
    // as one that states no type at all
    const { destinationType: _destinationType, ...stated } = file;
    await Fs.outputJson(filePath, stated);
    await wroteUnderOlderCore([filePath]);
    const projectPath = core.util.pathTo.project(project.id);
    const before = await execGit(projectPath, ['rev-parse', 'HEAD']);

    const error = await core.projects.upgrade({ id: project.id }).then(
      () => null,
      (caught: unknown) => caught
    );

    expect(error).toMatchObject({
      type: 'Conflict',
      cause: [{ objectType: 'destination', id: website, type: 'BadRequest' }],
    });
    expect(await execGit(projectPath, ['rev-parse', 'HEAD'])).toEqual(before);

    // The edit the refusal asks for is all the upgrade waits for
    await Fs.outputJson(filePath, file);
    await core.git.add(projectPath, [filePath]);
    await core.git.commit(projectPath, {
      method: 'update',
      reference: { objectType: 'destination', id: website },
    });
    await core.git.reset(projectPath, 'hard', 'HEAD');
    await core.projects.upgrade({ id: project.id });

    expect((await core.projects.read({ id: project.id })).coreVersion).toEqual(
      core.coreVersion
    );
  });
});
