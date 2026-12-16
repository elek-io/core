import Fs from 'fs-extra';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import core, {
  projectFileSchema,
  type Collection,
  type Entry,
  type Project,
} from '../test/setup.js';
import {
  createAsset,
  createCollection,
  createEntry,
  createProject,
} from '../test/util.js';

/**
 * Only `project.json` carries a Core version, so a read of a file at a commit
 * takes the version that `project.json` had in that same commit. A file used
 * to carry its own, which no upgrade could keep right.
 *
 * Core registers no Entry migration today, which is why this file supplies
 * one.
 *
 * @see ../../contributing/migration-and-history-flow.md
 */
const migrated = vi.hoisted(() => ({ slug: 'migrated' }));

vi.mock('./migrations/entryMigrations.js', () => ({
  entryMigrations: [
    {
      from: '0.0.1',
      to: '0.0.2',
      run: (data: Record<string, unknown>) => ({
        ...data,
        values: {
          ...(data['values'] as Record<string, unknown>),
          [migrated.slug]: {
            objectType: 'value',
            valueType: 'string',
            content: { en: 'Added by the migration' },
          },
        },
      }),
    },
  ],
}));

describe('Reading a file at a commit', function () {
  let project: Project & { destroy: () => Promise<void> };
  let collection: Collection;
  let entry: Entry;
  let olderCommit = '';
  let currentCommit = '';

  beforeAll(async function () {
    project = await createProject('Read at a commit');
    collection = await createCollection(project.id);
    const asset = await createAsset(project.id);
    entry = await createEntry(project.id, collection.id, asset.id);

    const projectPath = core.util.pathTo.project(project.id);
    const filePath = core.util.pathTo.projectFile(project.id);
    const file = projectFileSchema.parse(await Fs.readJson(filePath));
    // The state a Core of 0.0.1 left behind, committed as it would have been
    await Fs.writeJson(filePath, { ...file, coreVersion: '0.0.1' });
    await core.git.add(projectPath, [filePath]);
    await core.git.commit(projectPath, {
      method: 'update',
      reference: { objectType: 'project', id: project.id },
    });
    olderCommit = await core.git.revParse(projectPath, 'HEAD');
    // And the upgrade back to this Core, so the working copy opens again
    await Fs.writeJson(filePath, file);
    await core.git.add(projectPath, [filePath]);
    await core.git.commit(projectPath, {
      method: 'update',
      reference: { objectType: 'project', id: project.id },
    });
    currentCommit = await core.git.revParse(projectPath, 'HEAD');
  });

  afterAll(async function () {
    await project.destroy();
  });

  it('migrates from the version that commit named', async function () {
    const read = await core.entries.read({
      projectId: project.id,
      collectionId: collection.id,
      id: entry.id,
      commitHash: olderCommit,
    });

    expect(read.values[migrated.slug]).toBeDefined();
  });

  it('migrates nothing at a commit naming this Core version', async function () {
    const read = await core.entries.read({
      projectId: project.id,
      collectionId: collection.id,
      id: entry.id,
      commitHash: currentCommit,
    });

    expect(read.values[migrated.slug]).toBeUndefined();
    expect(read.values).toEqual(entry.values);
  });

  it('reads the Project of that commit under the version it named', async function () {
    const read = await core.projects.read({
      id: project.id,
      commitHash: olderCommit,
    });

    // The version comes back as that commit holds it, because no read
    // writes a version and no migration raises one
    expect(read.coreVersion).toEqual('0.0.1');
  });
});
