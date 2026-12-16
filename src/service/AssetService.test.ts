import Fs from 'fs-extra';
import Os from 'node:os';
import Path from 'node:path';
import {
  afterAll,
  afterEach,
  assert,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';
import ElekIoCore from '../index.node.js';
import core, {
  CoreError,
  type Asset,
  type Project,
  uuid,
} from '../test/setup.js';
import {
  assetDeleteProps,
  assetUpdateProps,
  createAsset,
  createProject,
  ensureCleanGitStatus,
  expectCoreError,
  expectTimestampBetween,
  getFileHash,
  tmpDirPath,
} from '../test/util.js';

describe('AssetService', function () {
  let project: Project & { destroy: () => Promise<void> };
  let asset: Asset;

  beforeAll(async function () {
    project = await createProject();
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('should be able to create a new Asset', async function () {
    const before = Date.now();
    asset = await createAsset(project.id);
    const after = Date.now();

    expect(asset.id).toBeDefined();
    expectTimestampBetween(
      asset.created,
      { before, after },
      "the Asset's created"
    );
    expect(asset.extension).toEqual('png');
    expect(asset.mimeType).toEqual('image/png');
    const createHistory = await core.assets.history({
      projectId: project.id,
      id: asset.id,
    });
    expect(createHistory.length).toEqual(1);
    expect(
      await Fs.pathExists(core.util.pathTo.assetFile(project.id, asset.id)),
      'the AssetFile to be created for saving additional meta data of the Asset'
    ).toBe(true);
    expect(
      await Fs.pathExists(
        core.util.pathTo.asset(project.id, asset.id, asset.extension)
      ),
      'the Asset to be copied into the LFS directory of the Project'
    ).toBe(true);
    expect(
      await getFileHash(asset.absolutePath),
      'the copied file hash to equal the original file hash'
    ).toEqual(await getFileHash(Path.resolve('src/test/data/150x150.png')));
  });

  it('should be able to read an Asset', async function () {
    const readAsset = await core.assets.read({
      projectId: project.id,
      id: asset.id,
    });

    expect(readAsset.name).toEqual(asset.name);
  });

  it('should be able to update an Asset', async function () {
    asset.description = 'A 150x150 image of the text "elek.io"';
    asset = await core.assets.update(assetUpdateProps(project.id, asset));

    expect(asset.description).toEqual('A 150x150 image of the text "elek.io"');
    const updateHistory = await core.assets.history({
      projectId: project.id,
      id: asset.id,
    });
    expect(updateHistory.length).toEqual(2);
  });

  it('should be able to update an Asset with a new file', async function () {
    const newFilePath = Path.resolve('src/test/data/150x150.jpeg');
    asset = await core.assets.update({
      ...assetUpdateProps(project.id, asset),
      newFilePath,
    });

    expect(asset.extension).toEqual('jpg');
    expect(asset.size).toEqual(1342);
    const newFileHistory = await core.assets.history({
      projectId: project.id,
      id: asset.id,
    });
    expect(newFileHistory.length).toEqual(3);
  });

  it('should be able to get an Asset of a specific commit', async function () {
    const assetHistory = await core.assets.history({
      projectId: project.id,
      id: asset.id,
    });
    const commitHash = assetHistory.at(-1)?.hash;

    if (!commitHash) {
      throw new Error('No commit hash found');
    }

    const assetFromHistory = await core.assets.read({
      projectId: project.id,
      id: asset.id,
      commitHash: commitHash,
    });

    expect(assetFromHistory.extension).toEqual('png');
    expect(assetFromHistory.mimeType).toEqual('image/png');
    expect(
      assetFromHistory.absolutePath.startsWith(core.util.pathTo.tmp)
    ).toEqual(true);
    expect(
      await Fs.pathExists(
        core.util.pathTo.tmpAsset(
          assetFromHistory.id,
          commitHash,
          assetFromHistory.extension
        )
      ),
      'the Asset to be copied into the tmp directory'
    ).toBe(true);
    expect(
      await getFileHash(assetFromHistory.absolutePath),
      'the copied file hash to equal the original file hash'
    ).toEqual(await getFileHash(Path.resolve('src/test/data/150x150.png')));
  });

  it('should be able to get the same Asset from multiple commits', async function () {
    const multiHistory = await core.assets.history({
      projectId: project.id,
      id: asset.id,
    });
    const previousCommitHash = multiHistory.at(-1)?.hash;
    const currentCommitHash = multiHistory[0]?.hash;

    if (!previousCommitHash || !currentCommitHash) {
      throw new Error('No commit hash found');
    }

    const previousAssetFromHistory = await core.assets.read({
      projectId: project.id,
      id: asset.id,
      commitHash: previousCommitHash,
    });

    const currentAssetFromHistory = await core.assets.read({
      projectId: project.id,
      id: asset.id,
      commitHash: currentCommitHash,
    });

    expect(previousAssetFromHistory.extension).toEqual('png');
    expect(previousAssetFromHistory.mimeType).toEqual('image/png');
    expect(
      previousAssetFromHistory.absolutePath.startsWith(core.util.pathTo.tmp)
    ).toEqual(true);
    expect(
      await Fs.pathExists(
        core.util.pathTo.tmpAsset(
          previousAssetFromHistory.id,
          previousCommitHash,
          previousAssetFromHistory.extension
        )
      ),
      'the Asset to be copied into the tmp directory'
    ).toBe(true);
    expect(
      await getFileHash(previousAssetFromHistory.absolutePath),
      'the copied file hash to equal the original file hash'
    ).toEqual(await getFileHash(Path.resolve('src/test/data/150x150.png')));

    expect(currentAssetFromHistory.extension).toEqual('jpg');
    expect(currentAssetFromHistory.mimeType).toEqual('image/jpeg');
    expect(
      currentAssetFromHistory.absolutePath.startsWith(core.util.pathTo.tmp)
    ).toEqual(true);
    expect(
      await Fs.pathExists(
        core.util.pathTo.tmpAsset(
          currentAssetFromHistory.id,
          currentCommitHash,
          currentAssetFromHistory.extension
        )
      ),
      'the Asset to be copied into the tmp directory'
    ).toBe(true);
    expect(
      await getFileHash(currentAssetFromHistory.absolutePath),
      'the copied file hash to equal the original file hash'
    ).toEqual(await getFileHash(Path.resolve('src/test/data/150x150.jpeg')));
  });

  it('should be able to save the current Asset version on disk', async function () {
    // assets.save copies without creating parent directories
    const saveDir = tmpDirPath();
    await Fs.ensureDir(saveDir);
    const filePathToSaveTo = Path.join(saveDir, 'saved-asset.jpg');

    await core.assets.save({
      projectId: project.id,
      id: asset.id,
      filePath: filePathToSaveTo,
    });

    expect(
      await Fs.pathExists(filePathToSaveTo),
      'the Asset to be copied into given directory'
    ).toBe(true);
    expect(
      await getFileHash(filePathToSaveTo),
      'the copied file hash to equal the original file hash'
    ).toEqual(await getFileHash(asset.absolutePath));
  });

  it('should be able to save an Asset from history on disk', async function () {
    const saveDir = tmpDirPath();
    await Fs.ensureDir(saveDir);
    const filePathToSaveToFromHistory = Path.join(
      saveDir,
      'saved-asset-from-history.png'
    );

    const history = await core.assets.history({
      projectId: project.id,
      id: asset.id,
    });
    await core.assets.save({
      projectId: project.id,
      id: asset.id,
      commitHash: history.at(-1)?.hash,
      filePath: filePathToSaveToFromHistory,
    });

    expect(
      await Fs.pathExists(filePathToSaveToFromHistory),
      'the Asset to be copied into given directory'
    ).toBe(true);
    expect(
      await getFileHash(filePathToSaveToFromHistory),
      'the copied file hash to equal the original file hash'
    ).toEqual(await getFileHash(Path.resolve('src/test/data/150x150.png')));
  });

  it('should be able to list all Assets', async function () {
    const assets = await core.assets.list({ projectId: project.id });

    expect(assets.total).toEqual(1);
    expect(assets.list.find((a) => a.id === asset.id)?.id).toEqual(asset.id);
  });

  it('should be able to count all Assets', async function () {
    const counted = await core.assets.count({ projectId: project.id });

    expect(counted).toEqual(1);
  });

  it('should be able to identify an Asset', function () {
    expect(core.assets.isAsset(asset)).toBe(true);
    expect(core.assets.isAsset({ objectType: 'asset' })).toBe(false);
  });

  it('should be able to delete an Asset', async function () {
    await core.assets.delete(assetDeleteProps(project.id, asset));

    expect(
      await Fs.pathExists(
        core.util.pathTo.asset(project.id, asset.id, asset.extension)
      )
    ).toBe(false);
    expect(
      await Fs.pathExists(core.util.pathTo.assetFile(project.id, asset.id))
    ).toBe(false);
  });
});

describe('AssetService robustness', function () {
  let project: Project & { destroy: () => Promise<void> };

  beforeAll(async function () {
    project = await createProject();
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('keeps the binary when replacing a file with one of the same extension', async function () {
    const asset = await createAsset(project.id);

    // Build a distinct PNG so the replacement is genuinely a new file. The MIME
    // type is resolved from the extension, so the bytes need not decode as an
    // image. Appending to a copy keeps it deterministic for CI.
    const newFilePath = Path.join(Os.tmpdir(), `${uuid()}.png`);
    await Fs.copyFile(Path.resolve('src/test/data/150x150.png'), newFilePath);
    await Fs.appendFile(newFilePath, Buffer.from('elek.io distinct bytes'));

    try {
      const updated = await core.assets.update({
        ...assetUpdateProps(project.id, asset),
        newFilePath,
      });

      // Same canonical extension, so the binary path does not change. The
      // replacement must not delete the file it just wrote.
      expect(updated.extension).toEqual('png');
      expect(
        await Fs.pathExists(
          core.util.pathTo.asset(project.id, asset.id, 'png')
        ),
        'the replaced binary to still exist on disk'
      ).toBe(true);
      expect(
        await getFileHash(updated.absolutePath),
        'the on-disk binary to hold the new bytes'
      ).toEqual(await getFileHash(newFilePath));
      expect(
        (await core.assets.list({ projectId: project.id })).total,
        'the Asset to still be listed'
      ).toEqual(1);
    } finally {
      await Fs.remove(newFilePath);
    }
  });

  it('still lists an Asset whose binary is missing from lfs', async function () {
    const asset = await createAsset(project.id);

    // Simulate a Project whose binary was lost (a bad merge, a partial
    // checkout) while its metadata sidecar survived. Listing must reflect the
    // metadata, so the Asset stays visible and recoverable instead of vanishing.
    await Fs.remove(
      core.util.pathTo.asset(project.id, asset.id, asset.extension)
    );

    try {
      const list = await core.assets.list({ projectId: project.id });
      expect(list.list.some((a) => a.id === asset.id)).toBe(true);
    } finally {
      // Restore the working tree so the clean-status check in afterEach passes,
      // even if the assertion above fails.
      await core.git.reset(
        core.util.pathTo.project(project.id),
        'hard',
        'HEAD'
      );
    }
  });
});

describe('An Asset keeps its name and carries a slug', function () {
  let project: Project & { destroy: () => Promise<void> };

  beforeAll(async function () {
    project = await createProject();
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  /** Creates an Asset with the given name under a slug of its own */
  function createNamed(name: string, slug: string): Promise<Asset> {
    return core.assets.create({
      projectId: project.id,
      filePath: Path.resolve('src/test/data/150x150.png'),
      name,
      slug,
      description: 'A 150x150 image',
    });
  }

  it.each([
    ['My Logo', 'my-logo'],
    ['写真', 'the-photo'],
    ['  Trailing spaces  ', 'trailing-spaces'],
  ])('keeps the name "%s" as it was typed', async function (name, slug) {
    const created = await createNamed(name, slug);

    expect(created.name).toEqual(name.trim());
    expect(created.slug).toEqual(slug);
    expect(
      (await core.assets.read({ projectId: project.id, id: created.id })).name,
      'the name on disk to be the one that was typed'
    ).toEqual(name.trim());
  });

  it('refuses a slug that is not one lowercase, hyphenated path segment', async function () {
    const asset = await createNamed('Keeps its own slug', 'own-slug');

    for (const slug of ['My-Logo', 'my logo', 'index', 'my/logo', '']) {
      await expectCoreError(createNamed('A name', slug), 'BadRequest');
      await expectCoreError(
        core.assets.update({
          projectId: project.id,
          id: asset.id,
          name: asset.name,
          slug,
          description: asset.description,
        }),
        'BadRequest'
      );
    }
  });

  it('refuses a slug another Asset holds, naming that Asset by id', async function () {
    const holder = await createNamed('The first', 'one-slug-only');
    const before = await core.assets.count({ projectId: project.id });

    const error = await createNamed('The second', 'one-slug-only').then(
      () => null,
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(CoreError);
    assert(error instanceof CoreError);
    expect(error.type).toEqual('Conflict');
    expect(error.message).toContain(holder.id);
    expect(error.cause).toEqual([holder.id]);
    // The slug is made from what a User typed, so it stays out of the
    // message the service boundary logs
    expect(error.message).not.toContain('one-slug-only');
    expect(
      await core.assets.count({ projectId: project.id }),
      'the refused create to write no Asset'
    ).toEqual(before);
  });

  it('names every Asset that holds a slug two of them share', async function () {
    const first = await createNamed('The first', 'shared-slug');
    const second = await createNamed('The second', 'other-slug');
    // A second holder, as a merge or a hand edit can leave one, which no
    // write of Core makes on its own
    const secondPath = core.util.pathTo.assetFile(project.id, second.id);
    const asWritten = await Fs.readFile(secondPath, 'utf8');
    await Fs.writeFile(
      secondPath,
      JSON.stringify(
        { ...(JSON.parse(asWritten) as object), slug: 'shared-slug' },
        null,
        2
      )
    );
    const projectPath = core.util.pathTo.project(project.id);
    await core.git.add(projectPath, [secondPath]);
    await core.git.commit(projectPath, {
      method: 'update',
      reference: { objectType: 'asset', id: second.id },
    });

    // A Core of its own, because the one that wrote the file still holds it
    const reader = new ElekIoCore({ log: { level: 'debug' } });
    try {
      const error = await reader.assets
        .create({
          projectId: project.id,
          filePath: Path.resolve('src/test/data/150x150.png'),
          name: 'The third',
          slug: 'shared-slug',
          description: 'A 150x150 image',
        })
        .then(
          () => null,
          (caught: unknown) => caught
        );

      expect(error).toBeInstanceOf(CoreError);
      assert(error instanceof CoreError);
      expect(error.type).toEqual('Conflict');
      expect(error.message).toContain(first.id);
      expect(error.message).toContain(second.id);
      expect(error.cause).toEqual([first.id, second.id].toSorted());
      expect(error.message).not.toContain('shared-slug');
    } finally {
      await reader.dispose();
    }
  });

  it('refuses a write that claims a slug while an Asset of the Project does not read', async function () {
    const unreadable = await createNamed('older-asset', 'to-be-dropped');
    const other = await createNamed('The other', 'readable-slug');
    const filePath = core.util.pathTo.assetFile(project.id, unreadable.id);
    const asWritten = await Fs.readFile(filePath, 'utf8');
    const { slug: _, ...withoutTheSlug } = JSON.parse(asWritten) as Record<
      string,
      unknown
    >;
    await Fs.writeFile(filePath, JSON.stringify(withoutTheSlug, null, 2));

    // A Core of its own, because the one that wrote the file still holds it
    const reader = new ElekIoCore({ log: { level: 'debug' } });
    try {
      // The slug the unreadable Asset carries is unknown, so no write can
      // keep a slug free while it is there
      await expectCoreError(
        reader.assets.create({
          projectId: project.id,
          filePath: Path.resolve('src/test/data/150x150.png'),
          name: 'A new Asset',
          slug: 'older-asset',
          description: 'A 150x150 image',
        }),
        'PreconditionFailed',
        `"${unreadable.id}"`,
        'unreadable_objects'
      );
      await expectCoreError(
        reader.assets.update({
          projectId: project.id,
          id: other.id,
          name: other.name,
          slug: 'another-slug',
          description: other.description,
        }),
        'PreconditionFailed',
        `"${unreadable.id}"`,
        'unreadable_objects'
      );
      // An update that keeps its own slug claims none, so it still goes
      // through and the Asset stays editable while the repair waits
      await expect(
        reader.assets.update({
          projectId: project.id,
          id: other.id,
          name: other.name,
          slug: other.slug,
          description: 'A new description',
        })
      ).resolves.toMatchObject({ slug: 'readable-slug' });
    } finally {
      // Back to what Core wrote, so the Project is left as it was found
      await Fs.writeFile(filePath, asWritten);
      await reader.dispose();
    }
  });

  it('refuses an update onto a slug another Asset holds', async function () {
    const holder = await createNamed('The holder', 'held-slug');
    const other = await createNamed('The other', 'free-slug');

    await expectCoreError(
      core.assets.update({
        projectId: project.id,
        id: other.id,
        name: other.name,
        slug: 'held-slug',
        description: other.description,
      }),
      'Conflict',
      `"${holder.id}"`
    );
    expect(
      (await core.assets.read({ projectId: project.id, id: other.id })).slug,
      'the refused update to leave the slug as it was'
    ).toEqual('free-slug');
  });

  it('takes an update that keeps the Asset under its own slug', async function () {
    const asset = await createNamed('Keeps its slug', 'keeps-its-slug');

    const updated = await core.assets.update({
      projectId: project.id,
      id: asset.id,
      name: asset.name,
      slug: asset.slug,
      description: 'A new description',
    });

    expect(updated.slug).toEqual('keeps-its-slug');
    expect(updated.description).toEqual('A new description');
  });

  it('frees a slug once the Asset holding it is deleted', async function () {
    const first = await createNamed('The first', 'freed-slug');
    await core.assets.delete({
      projectId: project.id,
      id: first.id,
      extension: first.extension,
    });

    const second = await createNamed('The second', 'freed-slug');

    expect(second.slug).toEqual('freed-slug');
  });

  it('lists an Asset an older Core wrote as unreadable until a slug is added by hand', async function () {
    // What an older Core left behind: it slugified the name, so the stored
    // name is the slug to copy, and there is no `slug` key
    const asset = await createNamed('older-asset', 'to-be-removed');
    const filePath = core.util.pathTo.assetFile(project.id, asset.id);
    const asWritten = await Fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(asWritten) as Record<string, unknown>;
    const { slug: _, ...withoutTheSlug } = parsed;
    await Fs.writeFile(filePath, JSON.stringify(withoutTheSlug, null, 2));

    // A Core of its own, because the one that wrote the file still holds it
    const reader = new ElekIoCore({ log: { level: 'debug' } });
    try {
      await expectCoreError(
        reader.assets.read({ projectId: project.id, id: asset.id }),
        'Internal'
      );
      const before = await reader.assets.list({
        projectId: project.id,
        limit: 0,
      });
      expect(before.list.map(({ id }) => id)).not.toContain(asset.id);
      expect(before.unreadable.map(({ id }) => id)).toContain(asset.id);
      // The path an older Project's upgrade takes refuses it too
      expect(() =>
        reader.assets.migrate(project.coreVersion, withoutTheSlug)
      ).toThrow(expect.objectContaining({ type: 'BadRequest' }));

      // The step the release notes name: add the key by hand, copying the
      // name the older Core had slugified
      await Fs.writeFile(
        filePath,
        JSON.stringify(
          { ...withoutTheSlug, slug: withoutTheSlug['name'] },
          null,
          2
        )
      );

      const repaired = await reader.assets.read({
        projectId: project.id,
        id: asset.id,
      });
      expect(repaired.slug).toEqual('older-asset');
      const after = await reader.assets.list({
        projectId: project.id,
        limit: 0,
      });
      expect(after.unreadable).toEqual([]);
      expect(after.list.map(({ id }) => id)).toContain(asset.id);
    } finally {
      // Back to what Core wrote, so the Project is left as it was found
      await Fs.writeFile(filePath, asWritten);
      await reader.dispose();
    }
  });

  it('refuses the upgrade and a historical read while an Asset carries no slug', async function () {
    const own = await createProject();
    const asset = await core.assets.create({
      projectId: own.id,
      filePath: Path.resolve('src/test/data/150x150.png'),
      name: 'older-asset',
      slug: 'older-asset',
      description: 'A 150x150 image',
    });
    const filePath = core.util.pathTo.assetFile(own.id, asset.id);
    const parsed = JSON.parse(await Fs.readFile(filePath, 'utf8')) as Record<
      string,
      unknown
    >;
    const { slug: _, ...withoutTheSlug } = parsed;
    await Fs.writeJson(filePath, withoutTheSlug);
    const ownPath = core.util.pathTo.project(own.id);
    await core.git.add(ownPath, [filePath]);
    await core.git.commit(ownPath, {
      method: 'update',
      reference: { objectType: 'asset', id: asset.id },
    });

    // A Core of its own, because the one that wrote the file still holds it
    const reader = new ElekIoCore({ log: { level: 'debug' } });
    try {
      const history = await reader.assets.history({
        projectId: own.id,
        id: asset.id,
      });
      // The commit that holds the file without the key keeps failing, which
      // adding the key to the working tree does not change
      await expectCoreError(
        reader.assets.read({
          projectId: own.id,
          id: asset.id,
          commitHash: history[0]?.hash,
        }),
        'BadRequest'
      );
      // The upgrade reads every file first and names each one it cannot
      // read, rather than failing somewhere inside the writes
      await expectCoreError(
        reader.projects.upgrade({ id: own.id, force: true }),
        'Conflict',
        `the asset "${asset.id}"`
      );
    } finally {
      await reader.dispose();
      await own.destroy();
    }
  });
});
