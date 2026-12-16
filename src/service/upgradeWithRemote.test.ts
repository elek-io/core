import Fs from 'fs-extra';
import Path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import core, {
  collectionFileSchema,
  projectFileSchema,
  uuid,
  type Project,
} from '../test/setup.js';
import {
  createCollection,
  createLocalRemoteRepository,
  expectCoreError,
} from '../test/util.js';

/**
 * Two teammates share one Project, and only one of them updated elek.io. The
 * upgrade takes in what the other shared before it writes anything, so two
 * upgrades of one Project are never made apart, and a sync refuses what a
 * newer Core saved rather than integrating and pushing back less.
 *
 * @see ../../docs/schema-changes.md
 */
describe('A Project two teammates share', function () {
  let remotePath: string | undefined;
  let projectId: string | undefined;

  afterEach(async function () {
    if (projectId !== undefined) {
      await Fs.remove(core.util.pathTo.project(projectId));
      projectId = undefined;
    }
    if (remotePath !== undefined) {
      await Fs.remove(remotePath);
      remotePath = undefined;
    }
  });

  /** This teammate's working copy of a Project the remote alone holds */
  async function clonedProject(): Promise<Project> {
    const remote = await createLocalRemoteRepository();
    remotePath = Path.join(core.util.pathTo.tmp, remote.id);
    const project = await core.projects.clone({ url: remotePath });
    projectId = project.id;
    return project;
  }

  /**
   * The other teammate's copy of this working copy, changed and pushed, so
   * this one meets it on its next fetch. A copy of the folder under another
   * id, which is what `writeRulesAfterSync.test.ts` shares the remote with.
   */
  async function pushedByTheOther(
    mutate: (copyId: string, copyPath: string) => Promise<void>
  ): Promise<void> {
    const copyId = uuid();
    const copyPath = core.util.pathTo.project(copyId);
    await Fs.copy(core.util.pathTo.project(projectId ?? ''), copyPath);
    await mutate(copyId, copyPath);
    await core.git.push(copyPath);
    await Fs.remove(copyPath);
  }

  /**
   * Writes `project.json` of a working copy under the given Core version and
   * commits, which is what a Core of that version left behind. Written
   * through git, because Core writes no version but its own.
   */
  async function wroteCoreVersion(
    path: string,
    coreVersion: string
  ): Promise<void> {
    const filePath = Path.join(path, 'project.json');
    const file = projectFileSchema.parse(await Fs.readJson(filePath));
    await Fs.writeJson(filePath, { ...file, coreVersion });
    await core.git.add(path, [filePath]);
    await core.git.commit(path, {
      method: 'update',
      reference: { objectType: 'project', id: file.id },
    });
  }

  /** The Core version the working copy's `project.json` carries right now */
  async function coreVersionOf(path: string): Promise<string> {
    const file: unknown = await Fs.readJson(Path.join(path, 'project.json'));
    return projectFileSchema.parse(file).coreVersion;
  }

  /**
   * A Project both teammates hold at an older Core version, pushed, so
   * neither of them carries a commit the other lacks
   */
  async function sharedAtAnOlderVersion(): Promise<{
    project: Project;
    path: string;
  }> {
    const project = await clonedProject();
    const path = core.util.pathTo.project(project.id);
    await wroteCoreVersion(path, '0.0.1');
    await core.git.push(path);
    return { project, path };
  }

  it('takes in what the other shared and shares its upgrade at once', async function () {
    const { project, path } = await sharedAtAnOlderVersion();
    // A file the other teammate pushed while this copy was behind, written
    // by hand because no Core writes into a Project it does not open
    const theirs = `theirs-${uuid()}.md`;
    await pushedByTheOther(async (_copyId, copyPath) => {
      await Fs.writeFile(Path.join(copyPath, theirs), 'Shared by the other\n');
      await core.git.add(copyPath, [Path.join(copyPath, theirs)]);
      await core.git.commit(copyPath, {
        method: 'update',
        reference: { objectType: 'project', id: project.id },
      });
    });

    await core.projects.upgrade({ id: project.id });

    // The other teammate's file came in, the upgrade is in place, and the
    // remote holds the same commit this copy sits on
    expect(await Fs.pathExists(Path.join(path, theirs))).toBe(true);
    expect(await coreVersionOf(path)).toEqual(core.coreVersion);
    expect(await core.git.revParse(path, 'HEAD')).toEqual(
      await core.git.revParse(remotePath ?? '', 'draft')
    );
  });

  it("takes in the other teammate's upgrade and writes none of its own", async function () {
    const { project, path } = await sharedAtAnOlderVersion();
    await pushedByTheOther(async (copyId) => {
      await core.projects.upgrade({ id: copyId });
    });

    await core.projects.upgrade({ id: project.id });

    // The upgrade that came in is the one the Project carries, so this copy
    // sits exactly on the remote rather than on an upgrade of its own
    expect(await coreVersionOf(path)).toEqual(core.coreVersion);
    expect(await core.git.revParse(path, 'HEAD')).toEqual(
      await core.git.revParse(remotePath ?? '', 'draft')
    );
  });

  it('changes nothing while the remote holds a newer version', async function () {
    const { project, path } = await sharedAtAnOlderVersion();
    await pushedByTheOther(async (_copyId, copyPath) => {
      await wroteCoreVersion(copyPath, '999.0.0');
    });
    const before = await core.git.revParse(path, 'HEAD');

    await expectCoreError(
      core.projects.upgrade({ id: project.id }),
      'VersionSkew',
      '999.0.0',
      'newer_core_version'
    );

    expect(await coreVersionOf(path)).toEqual('0.0.1');
    expect(await core.git.revParse(path, 'HEAD')).toEqual(before);
  });

  it('changes nothing while it cannot reach the remote', async function () {
    const { project, path } = await sharedAtAnOlderVersion();
    const before = await core.git.revParse(path, 'HEAD');
    await Fs.remove(remotePath ?? '');

    await expect(
      core.projects.upgrade({ id: project.id })
    ).rejects.toMatchObject({ name: 'CoreError' });

    expect(await coreVersionOf(path)).toEqual('0.0.1');
    expect(await core.git.revParse(path, 'HEAD')).toEqual(before);
  });

  it('changes nothing while two changes to the same text conflict', async function () {
    const { project, path } = await sharedAtAnOlderVersion();
    const shared = 'shared.md';
    const sharedPath = Path.join(path, shared);
    await Fs.writeFile(sharedPath, 'What both of them edited\n');
    await core.git.add(path, [sharedPath]);
    await core.git.commit(path, {
      method: 'update',
      reference: { objectType: 'project', id: project.id },
    });
    await core.git.push(path);
    // The other teammate's edit of that line, and this one's beside it
    await pushedByTheOther(async (_copyId, copyPath) => {
      await Fs.writeFile(
        Path.join(copyPath, shared),
        'What the other one wrote\n'
      );
      await core.git.add(copyPath, [Path.join(copyPath, shared)]);
      await core.git.commit(copyPath, {
        method: 'update',
        reference: { objectType: 'project', id: project.id },
      });
    });
    await Fs.writeFile(sharedPath, 'What this one wrote\n');
    await core.git.add(path, [sharedPath]);
    await core.git.commit(path, {
      method: 'update',
      reference: { objectType: 'project', id: project.id },
    });
    const before = await core.git.revParse(path, 'HEAD');

    await expectCoreError(
      core.projects.upgrade({ id: project.id }),
      'PreconditionFailed',
      '',
      'textual_conflict'
    );

    expect(await coreVersionOf(path)).toEqual('0.0.1');
    expect(await core.git.revParse(path, 'HEAD')).toEqual(before);
    expect(await Fs.readFile(sharedPath, 'utf8')).toEqual(
      'What this one wrote\n'
    );
  });

  it('changes nothing while a file of the Project does not read', async function () {
    const project = await clonedProject();
    const path = core.util.pathTo.project(project.id);
    const collection = await createCollection(project.id);
    await core.projects.synchronize({ id: project.id });
    const collectionFilePath = core.util.pathTo.collectionFile(
      project.id,
      collection.id
    );
    await Fs.writeJson(collectionFilePath, { broken: true });
    await core.git.add(path, [collectionFilePath]);
    await core.git.commit(path, {
      method: 'update',
      reference: { objectType: 'collection', id: collection.id },
    });
    await wroteCoreVersion(path, '0.0.1');
    await core.git.push(path);
    // Something to take in, so a refusal after the integration would show
    const theirs = `theirs-${uuid()}.md`;
    await pushedByTheOther(async (_copyId, copyPath) => {
      await Fs.writeFile(Path.join(copyPath, theirs), 'Shared by the other\n');
      await core.git.add(copyPath, [Path.join(copyPath, theirs)]);
      await core.git.commit(copyPath, {
        method: 'update',
        reference: { objectType: 'project', id: project.id },
      });
    });
    const before = await core.git.revParse(path, 'HEAD');

    await expectCoreError(
      core.projects.upgrade({ id: project.id }),
      'Conflict',
      `the collection "${collection.id}"`
    );

    expect(await coreVersionOf(path)).toEqual('0.0.1');
    expect(await core.git.revParse(path, 'HEAD')).toEqual(before);
    // Nothing of the remote was taken in either
    expect(await Fs.pathExists(Path.join(path, theirs))).toBe(false);
  });

  it('keeps its upgrade without sharing it while a rule of the sync breaks', async function () {
    const project = await clonedProject();
    const path = core.util.pathTo.project(project.id);
    const collection = await createCollection(project.id);
    await core.projects.synchronize({ id: project.id });
    await wroteCoreVersion(path, '0.0.1');
    await core.git.push(path);
    // A second Collection under the same slug, which no write of one Core
    // makes and a merge of two can leave
    const twinId = uuid();
    await pushedByTheOther(async (copyId, copyPath) => {
      const file: unknown = await Fs.readJson(
        core.util.pathTo.collectionFile(copyId, collection.id)
      );
      const twin = collectionFileSchema.parse(file);
      const twinPath = core.util.pathTo.collectionFile(copyId, twinId);
      await Fs.outputJson(twinPath, { ...twin, id: twinId });
      await core.git.add(copyPath, [twinPath]);
      await core.git.commit(copyPath, {
        method: 'create',
        reference: { objectType: 'collection', id: twinId },
      });
    });

    await expectCoreError(
      core.projects.upgrade({ id: project.id }),
      'Conflict',
      'under one slug'
    );

    // The Project opens in this version, so the editor fixes what the
    // refusal names, and nothing of it reached the remote
    expect(await coreVersionOf(path)).toEqual(core.coreVersion);
    expect(await core.git.revParse(path, 'HEAD')).not.toEqual(
      await core.git.revParse(remotePath ?? '', 'draft')
    );
  });

  it('stops a sync that would take in what a newer Core saved', async function () {
    const project = await clonedProject();
    const path = core.util.pathTo.project(project.id);
    const collection = await createCollection(project.id);
    const before = await core.git.revParse(path, 'HEAD');
    await pushedByTheOther(async (_copyId, copyPath) => {
      await wroteCoreVersion(copyPath, '999.0.0');
    });

    await expectCoreError(
      core.projects.synchronize({ id: project.id }),
      'VersionSkew',
      '999.0.0',
      'newer_core_version'
    );

    // This computer's copy and its own change stay as they were, and the
    // Project still opens here
    expect(await core.git.revParse(path, 'HEAD')).toEqual(before);
    expect(await coreVersionOf(path)).toEqual(core.coreVersion);
    expect(
      (
        await core.collections.read({
          projectId: project.id,
          id: collection.id,
        })
      ).id
    ).toEqual(collection.id);
  });
});
