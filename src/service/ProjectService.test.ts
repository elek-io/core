import Fs from 'fs-extra';
import Path from 'node:path';
import { afterAll, assert, describe, expect, it } from 'vitest';
import core, { projectFileSchema, type Project } from '../test/setup.js';
import {
  createAsset,
  createCollection,
  createEntry,
  createLocalRemoteRepository,
  createProject,
  ensureCleanGitStatus,
  expectTimestampBetween,
  projectUpdateProps,
} from '../test/util.js';

describe('ProjectService', function () {
  let project: Project & { destroy: () => Promise<void> };
  let clonedProject: Project;
  let remoteProject: Project;
  let remoteProjectPath: string;

  afterAll(async function () {
    await Fs.remove(remoteProjectPath);
  });

  it('should be able to create a new Project locally', async function ({
    task,
  }) {
    const before = Date.now();
    project = await createProject('project #1');
    const after = Date.now();

    expect(project.name).toEqual('project #1');
    expect(project.settings, 'settings to default to').to.deep.equal({
      language: {
        supported: ['en', 'de'],
        default: 'en',
      },
    });
    expectTimestampBetween(
      project.created,
      { before, after },
      "the Project's created"
    );
    expect(project.updated).toBeNull();
    expect(await Fs.pathExists(core.util.pathTo.project(project.id))).toBe(
      true
    );
    const { history, fullHistory } = await core.projects.history({
      id: project.id,
    });
    expect(history.length).toEqual(1);
    expect(fullHistory.length).toEqual(1);
    await ensureCleanGitStatus(task, project.id);
  });

  it('should commit a new Project to main and leave it on draft', async function () {
    const projectPath = core.util.pathTo.project(project.id);
    const { local } = await core.git.branches.list(projectPath);

    expect(local.toSorted()).toEqual(['draft', 'main']);
    expect(await core.git.branches.current(projectPath)).toEqual('draft');
    // draft branches off the first commit, nothing has been edited yet
    expect(await core.git.revParse(projectPath, 'draft')).toEqual(
      await core.git.revParse(projectPath, 'main')
    );
  });

  it('should be able to read a Project', async function () {
    const readProject = await core.projects.read({ id: project.id });

    expect(readProject.name).toEqual('project #1');
  });

  it('should be able to update a Project', async function ({ task }) {
    project.name = 'Project #1';
    const before = Date.now();
    await core.projects.update(projectUpdateProps(project));
    const after = Date.now();
    const updatedProject = await core.projects.read({ id: project.id });

    expect(updatedProject.name).toEqual('Project #1');
    assert(updatedProject.updated !== null);
    expectTimestampBetween(
      updatedProject.updated,
      { before, after },
      "the Project's updated"
    );
    const { history, fullHistory } = await core.projects.history({
      id: project.id,
    });
    expect(history.length).toEqual(2);
    expect(fullHistory.length).toEqual(2);
    await ensureCleanGitStatus(task, project.id);
  });

  it('should be able to get the full commit history of the Project', async function ({
    task,
  }) {
    const asset = await createAsset(project.id);
    const collection = await createCollection(project.id);
    await createEntry(project.id, collection.id, asset.id);
    const { history, fullHistory } = await core.projects.history({
      id: project.id,
    });

    expect(history.length).toEqual(2);
    expect(fullHistory.length).toEqual(6); // Now with new Asset, Collection and Entry
    await ensureCleanGitStatus(task, project.id);
  });

  it('should be able to get the content of a Project at a specific commit', async function () {
    const { history } = await core.projects.history({ id: project.id });

    expect(history.length).toEqual(2);

    const projectFromHistory = await core.projects.read({
      id: project.id,
      commitHash: history.at(-1)?.hash,
    });

    expect(projectFromHistory.name).toEqual('project #1');
  });

  it('should be able to list all Projects', async function () {
    const projects = await core.projects.list();

    expect(projects.list.length).toEqual(1);
    expect(projects.total).toEqual(1);
    expect(projects.list.find((p) => p.id === project.id)?.id).toEqual(
      project.id
    );
  });

  it('should be able to count all Projects', async function () {
    const counted = await core.projects.count();

    expect(counted).toEqual(1);
  });

  it('should be able to identify a Project', function () {
    expect(core.projects.isProject(project)).toBe(true);
    expect(core.projects.isProject({ objectType: 'project' })).toBe(false);
  });

  it('should not identify a Project file as a Project', function () {
    // The guard narrows to Project, which carries remoteOriginUrl and
    // isProvisioned on top of what the file on disk holds. Passing the file
    // through would hand a caller a Project missing both.
    const { remoteOriginUrl, isProvisioned, ...projectFile } = project;

    expect(remoteOriginUrl === undefined).toBe(false);
    expect(isProvisioned).toBe(false);
    expect(core.projects.isProject(projectFile)).toBe(false);
  });

  it('should throw when trying to upgrade a Project to the same version of Core', async function ({
    task,
  }) {
    await expect(
      core.projects.upgrade({ id: project.id })
    ).rejects.toMatchObject({ type: 'UpgradeFailed' });
    await ensureCleanGitStatus(task, project.id);
  });

  it('should upgrade a Project to the same version of Core if forced to do so', async function ({
    task,
  }) {
    await core.projects.upgrade({ id: project.id, force: true });
    await ensureCleanGitStatus(task, project.id);
  });

  it('should throw when trying to upgrade a Project with a lower version of Core than the Project was created with', async function ({
    task,
  }) {
    const readProject = await core.projects.read({ id: project.id });
    readProject.coreVersion = '999.0.0';
    await Fs.writeFile(
      core.util.pathTo.projectFile(project.id),
      JSON.stringify(projectFileSchema.parse(readProject))
    );
    await core.git.add(core.util.pathTo.project(project.id), [
      core.util.pathTo.projectFile(project.id),
    ]);
    await core.git.commit(core.util.pathTo.project(project.id), {
      method: 'update',
      reference: { objectType: 'project', id: project.id },
    });

    await expect(
      core.projects.upgrade({ id: project.id })
    ).rejects.toMatchObject({ type: 'UpgradeFailed' });
    await ensureCleanGitStatus(task, project.id);
  });

  it('should throw UpgradeFailed when the Project file carries no coreVersion', async function () {
    // The upgrade path reads the Project file before any schema applies to
    // it, because the file may predate the current schema. It still has to
    // find a coreVersion to compare, so a file without one is rejected with
    // an UpgradeFailed rather than failing somewhere inside semver.
    const brokenProject = await createProject('project without coreVersion');
    const brokenProjectFilePath = core.util.pathTo.projectFile(
      brokenProject.id
    );
    const { coreVersion: _, ...withoutCoreVersion } = await core.projects.read({
      id: brokenProject.id,
    });
    await Fs.writeJson(brokenProjectFilePath, withoutCoreVersion);
    await core.git.add(core.util.pathTo.project(brokenProject.id), [
      brokenProjectFilePath,
    ]);
    await core.git.commit(core.util.pathTo.project(brokenProject.id), {
      method: 'update',
      reference: { objectType: 'project', id: brokenProject.id },
    });

    await expect(
      core.projects.upgrade({ id: brokenProject.id })
    ).rejects.toMatchObject({ type: 'UpgradeFailed' });

    await brokenProject.destroy();
  });

  it('should list outdated Projects but not ones newer than Core', async function () {
    // The previous test committed coreVersion 999.0.0. That Project is
    // skewed, not outdated, so it must not be offered for an upgrade
    const before = await core.projects.listOutdated();
    expect(before.list).toEqual([]);
    expect(before.unreadable).toEqual([]);

    const readProject = await core.projects.read({ id: project.id });
    const newerCoreVersion = readProject.coreVersion;
    readProject.coreVersion = '0.0.1';
    await Fs.writeFile(
      core.util.pathTo.projectFile(project.id),
      JSON.stringify(projectFileSchema.parse(readProject))
    );
    await core.git.add(core.util.pathTo.project(project.id), [
      core.util.pathTo.projectFile(project.id),
    ]);
    await core.git.commit(core.util.pathTo.project(project.id), {
      method: 'update',
      reference: { objectType: 'project', id: project.id },
    });

    const outdatedProjects = await core.projects.listOutdated();
    expect(outdatedProjects.list.length).toEqual(1);
    expect(outdatedProjects.total).toEqual(1);
    // The returned file is migrated in memory, never on disk
    expect(outdatedProjects.list[0]?.coreVersion).toEqual(core.coreVersion);

    // Restore the state the previous test left behind
    readProject.coreVersion = newerCoreVersion;
    await Fs.writeFile(
      core.util.pathTo.projectFile(project.id),
      JSON.stringify(projectFileSchema.parse(readProject))
    );
    await core.git.add(core.util.pathTo.project(project.id), [
      core.util.pathTo.projectFile(project.id),
    ]);
    await core.git.commit(core.util.pathTo.project(project.id), {
      method: 'update',
      reference: { objectType: 'project', id: project.id },
    });
  });

  it('should be able to upgrade a Project with a higher version of Core than the Project was created with', async function ({
    task,
  }) {
    const readProject = await core.projects.read({ id: project.id });
    readProject.coreVersion = '0.0.0';
    await Fs.writeFile(
      core.util.pathTo.projectFile(project.id),
      JSON.stringify(projectFileSchema.parse(readProject))
    );
    await core.git.add(core.util.pathTo.project(project.id), [
      core.util.pathTo.projectFile(project.id),
    ]);
    await core.git.commit(core.util.pathTo.project(project.id), {
      method: 'update',
      reference: { objectType: 'project', id: project.id },
    });

    await core.projects.upgrade({ id: project.id });
    await ensureCleanGitStatus(task, project.id);
  });

  it('should be able to list no outdated Projects anymore', async function () {
    const outdatedProjects = await core.projects.listOutdated();

    expect(outdatedProjects.list.length).toEqual(0);
  });

  it('names an older Project it cannot bring up to date and one whose version it cannot read, leaving a newer one out', async function () {
    const older = await createProject('older and broken');
    const unknown = await createProject('version unknown');
    const newer = await createProject('newer and broken');
    try {
      const write = async (id: string, content: unknown) => {
        await Fs.writeJson(core.util.pathTo.projectFile(id), content);
      };
      const file = async (id: string) =>
        Fs.readJson(core.util.pathTo.projectFile(id)) as Promise<object>;
      // Older, with settings no migration brings up to date
      await write(older.id, {
        ...(await file(older.id)),
        coreVersion: '0.0.1',
        settings: 42,
      });
      await write(unknown.id, { id: unknown.id });
      await write(newer.id, {
        ...(await file(newer.id)),
        coreVersion: '999.0.0',
        settings: 42,
      });

      const outdated = await core.projects.listOutdated();

      expect(outdated.list).toEqual([]);
      expect(
        outdated.unreadable.toSorted((a, b) => a.id.localeCompare(b.id))
      ).toEqual(
        [
          {
            id: older.id,
            type: 'BadRequest',
            message: expect.any(String) as string,
          },
          {
            id: unknown.id,
            type: 'Internal',
            message: expect.any(String) as string,
          },
        ].toSorted((a, b) => a.id.localeCompare(b.id))
      );
      expect(outdated.total).toEqual(2);
    } finally {
      await older.destroy();
      await unknown.destroy();
      await newer.destroy();
    }
  });

  it('should be able to list the branches of a Project', async function () {
    const branches = await core.projects.branches.list({ id: project.id });

    expect(branches.local).to.include.members(['main', 'draft']);
  });

  it('should be able to get the current branch of a Project', async function () {
    const currentBranch = await core.projects.branches.current({
      id: project.id,
    });

    expect(currentBranch).toEqual('draft');
  });

  it('should be able to switch the current branch of a Project', async function ({
    task,
  }) {
    await core.projects.branches.switch({
      id: project.id,
      branch: 'main',
    });
    const currentBranch = await core.projects.branches.current({
      id: project.id,
    });

    expect(currentBranch).toEqual('main');
    await ensureCleanGitStatus(task, project.id);
  });

  it('should fail to delete a Project without a remote origin', async function () {
    await expect(
      core.projects.delete({ id: project.id })
    ).rejects.toMatchObject({ type: 'PreconditionFailed' });
  });

  it('should be able to force delete a Project', async function () {
    await core.projects.delete({ id: project.id, force: true });
    expect(await Fs.pathExists(core.util.pathTo.project(project.id))).toBe(
      false
    );
  });

  it('should be able to clone an existing Project and verify that the remote origin URL was set', async function ({
    task,
  }) {
    remoteProject = await createLocalRemoteRepository();
    remoteProjectPath = Path.join(core.util.pathTo.tmp, remoteProject.id);

    clonedProject = await core.projects.clone({ url: remoteProjectPath });
    expect(
      await Fs.pathExists(core.util.pathTo.project(clonedProject.id))
    ).toBe(true);
    expect(clonedProject.remoteOriginUrl).toEqual(remoteProjectPath);
    await ensureCleanGitStatus(task, clonedProject.id);
  });

  it('should be able to update the cloned Project and verify there is a change', async function ({
    task,
  }) {
    await core.projects.update({
      ...projectUpdateProps(clonedProject),
      name: 'A new name',
    });
    await createAsset(clonedProject.id);
    const changes = await core.projects.getChanges({
      id: clonedProject.id,
    });

    expect(changes.ahead.length).toEqual(2);
    await ensureCleanGitStatus(task, clonedProject.id);
  });

  it('should fail to delete a Project with a remote origin but changes to push', async function () {
    await expect(
      core.projects.delete({ id: clonedProject.id })
    ).rejects.toMatchObject({ type: 'Conflict' });
  });

  it('should be able to synchronize the cloned Project with its remote', async function ({
    task,
  }) {
    await core.projects.synchronize({ id: clonedProject.id });
    const changes = await core.projects.getChanges({
      id: clonedProject.id,
    });

    expect(changes.ahead.length).toEqual(0);
    await ensureCleanGitStatus(task, clonedProject.id);
  });

  it('should fail when trying to clone a Project twice and clean up the staged clone', async function () {
    const tmpEntriesBefore = await Fs.readdir(core.util.pathTo.tmp);

    await expect(
      core.projects.clone({ url: remoteProjectPath })
    ).rejects.toThrow();

    expect(await Fs.readdir(core.util.pathTo.tmp)).toEqual(tmpEntriesBefore);
  });

  it('should be able to delete the cloned Project locally', async function () {
    await core.projects.delete({ id: clonedProject.id });

    expect(
      await Fs.pathExists(core.util.pathTo.project(clonedProject.id))
    ).toBe(false);
  });
});
