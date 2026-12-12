import Fs from 'fs-extra';
import Os from 'node:os';
import Path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import core, { uuid, type Project } from '../test/setup.js';
import {
  createLocalRemoteRepository,
  projectUpdateProps,
  titleFieldDefinition,
} from '../test/util.js';
import { CoreError } from '../util/shared.js';
import ElekIoCore from '../index.node.js';

/**
 * Awaits the given promise and asserts it rejects with the typed read-only
 * error, which names `read_only_mode` as its cause wherever it is raised,
 * so a refused synchronization says what to turn off.
 */
async function expectReadOnlyError(promise: Promise<unknown>) {
  let error: unknown = null;
  try {
    await promise;
  } catch (e) {
    error = e;
  }

  expect(error).toBeInstanceOf(CoreError);
  expect(error instanceof CoreError && error.type).toEqual(
    'PreconditionFailed'
  );
  expect(error instanceof CoreError && error.message).toContain('read-only');
  expect(error instanceof CoreError && error.reason).toEqual('read_only_mode');
}

describe('Read-only mode', function () {
  let readOnlyCore: ElekIoCore;
  let readOnlyDataDir: string;
  let remotePath: string;
  let project: Project;

  beforeAll(async function () {
    // The remote is seeded by the shared, writable Core
    const remoteProject = await createLocalRemoteRepository();
    remotePath = Path.join(core.util.pathTo.tmp, remoteProject.id);

    readOnlyDataDir = Path.join(Os.tmpdir(), `elek-io-core-test-${uuid()}`);
    readOnlyCore = new ElekIoCore({
      isReadOnly: true,
      dataDir: readOnlyDataDir,
    });
  });

  afterAll(async function () {
    await readOnlyCore.dispose();
    await Fs.remove(readOnlyDataDir);
  });

  it('should clone a Project without a User set', async function () {
    expect(await readOnlyCore.user.get()).toBeNull();

    project = await readOnlyCore.projects.clone({ url: remotePath });

    const readProject = await readOnlyCore.projects.read({ id: project.id });
    expect(readProject.id).toEqual(project.id);
    expect(
      await readOnlyCore.projects.branches.current({ id: project.id })
    ).toEqual('draft');

    const status = await readOnlyCore.git.status(
      readOnlyCore.util.pathTo.project(project.id)
    );
    expect(status.isClean).toBe(true);
  });

  it('should allow switching branches', async function () {
    await readOnlyCore.projects.branches.switch({
      id: project.id,
      branch: 'main',
    });

    const branch = await readOnlyCore.projects.branches.current({
      id: project.id,
    });
    expect(branch).toEqual('main');

    await readOnlyCore.projects.branches.switch({
      id: project.id,
      branch: 'draft',
    });
  });

  it('should reject Project mutations', async function () {
    await expectReadOnlyError(
      readOnlyCore.projects.create({
        name: 'Read-only',
        description: 'Should never be created',
        settings: { language: { default: 'en', supported: ['en'] } },
      })
    );
    await expectReadOnlyError(
      readOnlyCore.projects.update({
        ...projectUpdateProps(project),
        name: 'New name',
      })
    );
    await expectReadOnlyError(readOnlyCore.projects.delete({ id: project.id }));
    await expectReadOnlyError(
      readOnlyCore.projects.synchronize({ id: project.id })
    );
    await expectReadOnlyError(
      readOnlyCore.projects.setRemoteOriginUrl({
        id: project.id,
        url: remotePath,
      })
    );
    await expectReadOnlyError(
      readOnlyCore.projects.removeRemoteOrigin({ id: project.id })
    );
    await expectReadOnlyError(
      readOnlyCore.projects.upgrade({ id: project.id })
    );
  });

  it('should reject content mutations', async function () {
    const titleFieldId = uuid();
    await expectReadOnlyError(
      readOnlyCore.collections.create({
        projectId: project.id,
        icon: 'home',
        name: {
          singular: { en: 'Product' },
          plural: { en: 'Products' },
        },
        slug: { singular: 'product', plural: 'products' },
        description: { en: 'Should never be created' },
        entryTitleFieldDefinitionId: titleFieldId,
        fieldDefinitions: [titleFieldDefinition(titleFieldId)],
      })
    );
    await expectReadOnlyError(
      readOnlyCore.components.create({
        projectId: project.id,
        name: { en: 'Hero' },
        slug: 'hero',
        description: { en: 'Should never be created' },
        fieldDefinitions: [],
      })
    );
    await expectReadOnlyError(
      readOnlyCore.entries.create({
        projectId: project.id,
        collectionId: uuid(),
        values: {},
      })
    );
    await expectReadOnlyError(
      readOnlyCore.assets.create({
        projectId: project.id,
        filePath: Path.resolve('src/test/data/150x150.png'),
        name: 'Read-only',
        slug: 'read-only',
        description: 'Should never be created',
      })
    );
  });

  it('should reject Releases', async function () {
    await expectReadOnlyError(
      readOnlyCore.releases.create({ projectId: project.id })
    );
    await expectReadOnlyError(
      readOnlyCore.releases.createPreview({ projectId: project.id })
    );
  });

  it('should reject a direct git tag', async function () {
    await expectReadOnlyError(
      readOnlyCore.git.tags.create({
        path: readOnlyCore.util.pathTo.project(project.id),
        message: { type: 'release', version: '1.0.0' },
      })
    );
  });

  it('should reject a direct git tag delete', async function () {
    // The same backstop create carries, on the operation that throws a
    // Release away rather than making one
    await expectReadOnlyError(
      readOnlyCore.git.tags.delete({
        path: readOnlyCore.util.pathTo.project(project.id),
        id: uuid(),
      })
    );
  });

  it('should reject a direct git init', async function () {
    await expectReadOnlyError(
      readOnlyCore.git.init(Path.join(readOnlyDataDir, 'should-not-exist'))
    );
  });

  it('should reject a direct git commit', async function () {
    // The services guard earlier, this is the backstop for a caller
    // reaching for core.git itself
    await expectReadOnlyError(
      readOnlyCore.git.commit(readOnlyCore.util.pathTo.project(project.id), {
        method: 'update',
        reference: { objectType: 'project', id: project.id },
      })
    );
  });

  it('should reject a direct git push', async function () {
    // Refused before the network is touched, so a read-only Core can
    // never write to the remote it cloned from
    await expectReadOnlyError(
      readOnlyCore.git.push(readOnlyCore.util.pathTo.project(project.id))
    );

    const { list: remoteTags } = await core.git.tags.list({ path: remotePath });
    expect(remoteTags.length).toEqual(0);
  });

  it('should allow read operations', async function () {
    const { total } = await readOnlyCore.collections.list({
      projectId: project.id,
      limit: 0,
    });
    expect(total).toEqual(0);

    const { list } = await readOnlyCore.projects.list();
    expect(list.some((p) => p.id === project.id)).toBe(true);
  });
});
