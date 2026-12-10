import Fs from 'fs-extra';
import Os from 'node:os';
import Path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import core, { type Asset, type Project, uuid } from '../test/setup.js';
import {
  assetDeleteProps,
  assetUpdateProps,
  createAsset,
  createProject,
  ensureCleanGitStatus,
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
