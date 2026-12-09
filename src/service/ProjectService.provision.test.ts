import Fs from 'fs-extra';
import Os from 'node:os';
import Path from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import core, { uuid } from '../test/setup.js';
import { projectFileSchema } from '../schema/index.js';
import {
  createAsset,
  createLocalRemoteRepository,
  getFileHash,
  seedRemoteWithRelease,
} from '../test/util.js';
import { CoreError } from '../util/shared.js';
import ElekIoCore from '../index.node.js';

describe('ProjectService provision', function () {
  let readOnlyCore: ElekIoCore;
  let readOnlyDataDir: string;
  let seed: Awaited<ReturnType<typeof seedRemoteWithRelease>>;
  let secondReleaseVersion: string;

  beforeAll(async function () {
    seed = await seedRemoteWithRelease();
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

  afterEach(function () {
    vi.unstubAllEnvs();
  });

  it('should provision a missing Project from the remote at the release channel', async function () {
    const { project, source } = await readOnlyCore.projects.provision({
      id: seed.projectId,
      url: seed.remotePath,
    });

    expect(source).toEqual('remote');
    expect(project.id).toEqual(seed.projectId);
    expect(project.version).toEqual(seed.releaseVersion);
    expect(
      await Fs.pathExists(
        readOnlyCore.util.pathTo.projectProvisionedMarker(seed.projectId)
      )
    ).toBe(true);
    // The release channel checks out the latest Release tag,
    // detaching HEAD
    expect(
      await readOnlyCore.projects.branches.current({ id: seed.projectId })
    ).toEqual('');

    const { total } = await readOnlyCore.collections.list({
      projectId: seed.projectId,
      limit: 0,
    });
    expect(total).toEqual(1);

    // The Asset binary is materialized, not left as an LFS pointer
    const assetPath = Path.join(
      readOnlyCore.util.pathTo.lfs(seed.projectId),
      `${seed.assetId}.${seed.assetExtension}`
    );
    expect(await getFileHash(assetPath)).toEqual(
      await getFileHash(Path.resolve('src/test/data/150x150.png'))
    );
  });

  it('should refresh a provisioned copy to the newest Release', async function () {
    // Publish a second Release through a writable Core
    const project = await core.projects.clone({ url: seed.remotePath });
    await createAsset(project.id);
    const secondRelease = await core.releases.create({
      projectId: project.id,
    });
    secondReleaseVersion = secondRelease.version;
    await core.projects.delete({ id: project.id, force: true });

    const { project: provisioned, source } =
      await readOnlyCore.projects.provision({
        id: seed.projectId,
        url: seed.remotePath,
      });

    expect(source).toEqual('remote');
    expect(provisioned.version).toEqual(secondReleaseVersion);
  });

  it('should discard local modifications on refresh', async function () {
    const projectFilePath = readOnlyCore.util.pathTo.projectFile(
      seed.projectId
    );
    await Fs.writeFile(projectFilePath, 'not json anymore');

    const { project: provisioned } = await readOnlyCore.projects.provision({
      id: seed.projectId,
      url: seed.remotePath,
    });

    expect(provisioned.version).toEqual(secondReleaseVersion);
  });

  it('should provision the draft channel when asked', async function () {
    // The second Release pushed draft along with main, so the remote
    // draft holds the second released version
    const { project: provisioned } = await readOnlyCore.projects.provision({
      id: seed.projectId,
      url: seed.remotePath,
      ref: 'draft',
    });

    expect(provisioned.version).toEqual(secondReleaseVersion);
    // The draft channel follows the draft branch
    expect(
      await readOnlyCore.projects.branches.current({ id: seed.projectId })
    ).toEqual('draft');
  });

  it('should clone the draft branch when the draft channel is provisioned into an empty data directory', async function () {
    // A cold CI runner building a preview deploy takes a different
    // path than the refresh above: a channel that follows a branch is
    // cloned from that branch, while a Release channel clones the
    // default branch and checks the tag out afterwards
    const draftDataDir = Path.join(Os.tmpdir(), `elek-io-core-test-${uuid()}`);
    const draftCore = new ElekIoCore({
      isReadOnly: true,
      dataDir: draftDataDir,
    });

    try {
      const { project: provisioned, source } =
        await draftCore.projects.provision({
          id: seed.projectId,
          url: seed.remotePath,
          ref: 'draft',
        });

      expect(source).toEqual('remote');
      expect(provisioned.id).toEqual(seed.projectId);
      expect(
        await draftCore.projects.branches.current({ id: seed.projectId })
      ).toEqual('draft');
      // The content came along, not just the branch
      const { total } = await draftCore.collections.list({
        projectId: seed.projectId,
        limit: 0,
      });
      expect(total).toBeGreaterThan(0);
    } finally {
      await draftCore.dispose();
      await Fs.remove(draftDataDir);
    }
  });

  it('should provision the newest preview on the preview channel', async function () {
    // The only preview so far is the one from the seed
    const { project: provisioned } = await readOnlyCore.projects.provision({
      id: seed.projectId,
      url: seed.remotePath,
      ref: 'preview',
    });
    expect(provisioned.version).toEqual(seed.previewVersion);

    // A newer preview supersedes it, while the release channel stays put
    const project = await core.projects.clone({ url: seed.remotePath });
    await createAsset(project.id);
    const newerPreview = await core.releases.createPreview({
      projectId: project.id,
    });
    await core.projects.delete({ id: project.id, force: true });

    const { project: refreshed } = await readOnlyCore.projects.provision({
      id: seed.projectId,
      url: seed.remotePath,
      ref: 'preview',
    });
    expect(refreshed.version).toEqual(newerPreview.version);

    const { project: latestRelease } = await readOnlyCore.projects.provision({
      id: seed.projectId,
      url: seed.remotePath,
      ref: 'release',
    });
    expect(latestRelease.version).toEqual(secondReleaseVersion);
  });

  it('should provision a pinned Release version with a detached HEAD', async function () {
    const { project: provisioned } = await readOnlyCore.projects.provision({
      id: seed.projectId,
      url: seed.remotePath,
      ref: seed.releaseVersion,
    });

    expect(provisioned.version).toEqual(seed.releaseVersion);
    // A pinned version checks out the Release tag, detaching HEAD
    expect(
      await readOnlyCore.projects.branches.current({ id: seed.projectId })
    ).toEqual('');
  });

  it('should provision a preview version', async function () {
    const { project: provisioned } = await readOnlyCore.projects.provision({
      id: seed.projectId,
      url: seed.remotePath,
      ref: seed.previewVersion,
    });

    expect(provisioned.version).toEqual(seed.previewVersion);
  });

  it('should throw NotFound for an unknown version and list the available ones', async function () {
    let error: unknown = null;
    try {
      await readOnlyCore.projects.provision({
        id: seed.projectId,
        url: seed.remotePath,
        ref: '9.9.9',
      });
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('NotFound');
    expect(error instanceof CoreError && error.message).toContain(
      seed.releaseVersion
    );
  });

  it('should throw BadRequest for an invalid ref', async function () {
    // production is no channel, it is refused like any other unknown ref
    for (const ref of ['not a valid ref', 'production']) {
      let error: unknown = null;
      try {
        await readOnlyCore.projects.provision({
          id: seed.projectId,
          url: seed.remotePath,
          ref,
        });
      } catch (e) {
        error = e;
      }

      expect(error).toBeInstanceOf(CoreError);
      expect(error instanceof CoreError && error.type).toEqual('BadRequest');
    }
  });

  it('should refuse a copy without the marker for every ref but drafts', async function () {
    const markerPath = readOnlyCore.util.pathTo.projectProvisionedMarker(
      seed.projectId
    );
    await Fs.remove(markerPath);

    // The copy is detached at the preview version from the previous
    // test. Without the marker it belongs to another application, which
    // keeps its drafts there, so no channel and no version of a Release
    // may be built from it
    for (const ref of ['release', 'preview', seed.releaseVersion]) {
      const error = await readOnlyCore.projects
        .provision({ id: seed.projectId, url: seed.remotePath, ref })
        .then(
          () => null,
          (caught: unknown) => caught
        );

      expect(error).toBeInstanceOf(CoreError);
      expect(error instanceof CoreError && error.type).toEqual(
        'PreconditionFailed'
      );
      const message = error instanceof CoreError ? error.message : '';
      expect(message).toContain(seed.projectId);
      expect(message).toContain(`"${ref}"`);
      // The phrase the troubleshooting guide of the docs quotes
      expect(message).toContain('managed by another application');
      // The ways out it names: the drafts it does hold, or another data
      // directory for the ref that was asked for. The variable comes
      // first, because it overrides a configured ref, so naming that
      // ref alone would send the reader back into this refusal
      expect(message).toContain('ELEK_IO_CHANNEL=draft');
      expect(message).toContain("ref: 'draft'");
      expect(message).toContain('that variable overrides');
      expect(message.indexOf('ELEK_IO_CHANNEL=draft')).toBeLessThan(
        message.indexOf("ref: 'draft'")
      );
      expect(message).toContain('ELEK_IO_DATA_DIR');
    }

    // Nothing fetched, nothing moved and no marker written
    expect(await Fs.pathExists(markerPath)).toBe(false);
    expect(
      (await readOnlyCore.projects.read({ id: seed.projectId })).version
    ).toEqual(seed.previewVersion);
    expect(
      await readOnlyCore.projects.branches.current({ id: seed.projectId })
    ).toEqual('');

    // Restore the marker for the following tests
    await Fs.writeFile(markerPath, 'Provisioned by @elek-io/core\n');
  });

  it('should read the drafts of a copy without the marker as they are', async function () {
    const markerPath = readOnlyCore.util.pathTo.projectProvisionedMarker(
      seed.projectId
    );
    await Fs.remove(markerPath);

    const { project: provisioned, source } =
      await readOnlyCore.projects.provision({
        id: seed.projectId,
        url: seed.remotePath,
        ref: 'draft',
      });

    // Asking for drafts reads the copy exactly as it is, which here is
    // still detached at the preview version of the test before
    expect(source).toEqual('local-managed');
    expect(provisioned.version).toEqual(seed.previewVersion);
    expect(
      await readOnlyCore.projects.branches.current({ id: seed.projectId })
    ).toEqual('');
    expect(await Fs.pathExists(markerPath)).toBe(false);

    // Restore the marker for the following tests
    await Fs.writeFile(markerPath, 'Provisioned by @elek-io/core\n');
  });

  it('should throw PreconditionFailed when the remote holds no Release', async function () {
    // A remote that never received a Release has no release tags
    const remoteProject = await createLocalRemoteRepository();
    const remotePath = Path.join(core.util.pathTo.tmp, remoteProject.id);

    let error: unknown = null;
    try {
      await readOnlyCore.projects.provision({
        id: remoteProject.id,
        url: remotePath,
      });
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual(
      'PreconditionFailed'
    );
    expect(error instanceof CoreError && error.message).toContain('Release');
    // A failed fresh provision leaves nothing behind
    expect(
      await Fs.pathExists(readOnlyCore.util.pathTo.project(remoteProject.id))
    ).toBe(false);
  });

  it('should throw PreconditionFailed when the remote holds no preview Release', async function () {
    // Asking for the preview channel of a Project that only ever
    // published full Releases has to say so, not fall back to one
    const remoteProject = await createLocalRemoteRepository();
    const remotePath = Path.join(core.util.pathTo.tmp, remoteProject.id);

    let error: unknown = null;
    try {
      await readOnlyCore.projects.provision({
        id: remoteProject.id,
        url: remotePath,
        ref: 'preview',
      });
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual(
      'PreconditionFailed'
    );
    expect(error instanceof CoreError && error.message).toContain('preview');
    expect(
      await Fs.pathExists(readOnlyCore.util.pathTo.project(remoteProject.id))
    ).toBe(false);
  });

  it('should reject a refresh from a remote holding a different Project', async function () {
    const otherSeed = await seedRemoteWithRelease();

    let error: unknown = null;
    try {
      await readOnlyCore.projects.provision({
        id: seed.projectId,
        url: otherSeed.remotePath,
      });
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('BadRequest');
    expect(error instanceof CoreError && error.message).toContain(
      otherSeed.projectId
    );
    // The copy keeps pointing at the remote it was provisioned from
    expect(
      await readOnlyCore.git.remotes.getOriginUrl(
        readOnlyCore.util.pathTo.project(seed.projectId)
      )
    ).toEqual(seed.remotePath);

    // A corrected rerun heals the copy
    const { project: healed } = await readOnlyCore.projects.provision({
      id: seed.projectId,
      url: seed.remotePath,
    });
    expect(healed.id).toEqual(seed.projectId);
  });

  it('should never write the token into the clone', async function () {
    vi.stubEnv('ELEK_IO_REMOTE_ACCESS_TOKEN', 'secret-token-123');
    const tokenDataDir = Path.join(Os.tmpdir(), `elek-io-core-test-${uuid()}`);
    const tokenCore = new ElekIoCore({
      isReadOnly: true,
      dataDir: tokenDataDir,
    });

    try {
      await tokenCore.projects.provision({
        id: seed.projectId,
        url: seed.remotePath,
      });

      const gitConfig = await Fs.readFile(
        Path.join(
          tokenCore.util.pathTo.project(seed.projectId),
          '.git',
          'config'
        ),
        'utf-8'
      );
      expect(gitConfig).not.toContain('secret-token-123');
      expect(
        await tokenCore.git.remotes.getOriginUrl(
          tokenCore.util.pathTo.project(seed.projectId)
        )
      ).toEqual(seed.remotePath);
    } finally {
      await tokenCore.dispose();
      await Fs.remove(tokenDataDir);
    }
  });

  it('should throw VersionSkew when the remote Project is newer than Core', async function () {
    // An own remote, so the corrupted state cannot leak into other tests
    const skewSeed = await seedRemoteWithRelease();
    await readOnlyCore.projects.provision({
      id: skewSeed.projectId,
      url: skewSeed.remotePath,
    });

    // Publish a Release whose project.json claims a newer Core
    const project = await core.projects.clone({ url: skewSeed.remotePath });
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
    // The raw write above bypassed the file cache, a hard reset onto
    // HEAD changes nothing on disk but drops the stale cache entry
    await core.git.reset(core.util.pathTo.project(project.id), 'hard', 'HEAD');
    await core.releases.create({ projectId: project.id });
    await core.projects.delete({ id: project.id, force: true });

    let error: unknown = null;
    try {
      await readOnlyCore.projects.provision({
        id: skewSeed.projectId,
        url: skewSeed.remotePath,
      });
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('VersionSkew');

    // A fresh provision hits the same skew and leaves nothing behind
    await Fs.remove(readOnlyCore.util.pathTo.project(skewSeed.projectId));
    error = null;
    try {
      await readOnlyCore.projects.provision({
        id: skewSeed.projectId,
        url: skewSeed.remotePath,
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('VersionSkew');
    expect(
      await Fs.pathExists(readOnlyCore.util.pathTo.project(skewSeed.projectId))
    ).toBe(false);
  });

  describe('offline', function () {
    let offlineSeed: Awaited<ReturnType<typeof seedRemoteWithRelease>>;
    let hiddenRemotePath: string;

    beforeAll(async function () {
      offlineSeed = await seedRemoteWithRelease();
      hiddenRemotePath = `${offlineSeed.remotePath}-hidden`;
    });

    /**
     * Runs the given function with the remote moved away, so every git
     * command against it fails like an unreachable remote does
     */
    async function whileUnreachable<T>(fn: () => Promise<T>): Promise<T> {
      await Fs.move(offlineSeed.remotePath, hiddenRemotePath);
      try {
        return await fn();
      } finally {
        await Fs.move(hiddenRemotePath, offlineSeed.remotePath);
      }
    }

    it('should refuse when the remote is unreachable, naming the pin', async function () {
      const online = await readOnlyCore.projects.provision({
        id: offlineSeed.projectId,
        url: offlineSeed.remotePath,
      });
      expect(online.source).toEqual('remote');

      const error = await whileUnreachable(() =>
        readOnlyCore.projects
          .provision({
            id: offlineSeed.projectId,
            url: offlineSeed.remotePath,
          })
          .then(
            () => null,
            (caught: unknown) => caught
          )
      );

      expect(error).toBeInstanceOf(CoreError);
      expect(error instanceof CoreError && error.type).toEqual(
        'PreconditionFailed'
      );
      const message = error instanceof CoreError ? error.message : '';
      expect(message).toContain(offlineSeed.projectId);
      expect(message).toContain('"release"');
      // The phrase the troubleshooting guide of the docs quotes
      expect(message).toContain('so nothing was built');
      // The way out that works without the network, which a ref
      // resolving through tags does have
      expect(message).toContain('exact Release version');
      // git's own failure stays reachable below the refusal
      expect(error instanceof CoreError && error.cause).toBeDefined();

      // The copy is untouched and still readable, it is just not what
      // the ref names
      const { total } = await readOnlyCore.collections.list({
        projectId: offlineSeed.projectId,
        limit: 0,
      });
      expect(total).toEqual(1);
      expect(
        (await readOnlyCore.projects.read({ id: offlineSeed.projectId }))
          .version
      ).toEqual(offlineSeed.releaseVersion);
    });

    it('should reject when the remote is unreachable and no copy exists', async function () {
      let error: unknown = null;
      try {
        await whileUnreachable(() =>
          readOnlyCore.projects.provision({
            id: uuid(),
            url: offlineSeed.remotePath,
          })
        );
      } catch (e) {
        error = e;
      }

      expect(error).toBeInstanceOf(CoreError);
    });

    it('should skip the network for a pinned version that is already checked out', async function () {
      // Puts the copy on the pinned Release tag
      const online = await readOnlyCore.projects.provision({
        id: offlineSeed.projectId,
        url: offlineSeed.remotePath,
        ref: offlineSeed.releaseVersion,
      });
      expect(online.project.version).toEqual(offlineSeed.releaseVersion);

      const { project, source } = await whileUnreachable(() =>
        readOnlyCore.projects.provision({
          id: offlineSeed.projectId,
          url: offlineSeed.remotePath,
          ref: offlineSeed.releaseVersion,
        })
      );

      expect(source).toEqual('local-pin');
      expect(project.version).toEqual(offlineSeed.releaseVersion);
    });

    it('should reject a pinned version the copy on disk does not hold', async function () {
      let error: unknown = null;
      try {
        await whileUnreachable(() =>
          readOnlyCore.projects.provision({
            id: offlineSeed.projectId,
            url: offlineSeed.remotePath,
            ref: offlineSeed.previewVersion,
          })
        );
      } catch (e) {
        error = e;
      }

      expect(error).toBeInstanceOf(CoreError);
    });

    it('should refuse on the draft channel too', async function () {
      const online = await readOnlyCore.projects.provision({
        id: offlineSeed.projectId,
        url: offlineSeed.remotePath,
        ref: 'draft',
      });
      expect(online.source).toEqual('remote');

      const error = await whileUnreachable(() =>
        readOnlyCore.projects
          .provision({
            id: offlineSeed.projectId,
            url: offlineSeed.remotePath,
            ref: 'draft',
          })
          .then(
            () => null,
            (caught: unknown) => caught
          )
      );

      expect(error).toBeInstanceOf(CoreError);
      expect(error instanceof CoreError && error.type).toEqual(
        'PreconditionFailed'
      );
      const message = error instanceof CoreError ? error.message : '';
      expect(message).toContain('"draft"');
      // The drafts follow the remote's branch on every run, which no pin
      // can stand in for, so the refusal says there is no offline way
      // rather than naming one that cannot work
      expect(message).not.toContain('exact Release version');
      expect(message).toContain('no way to build them');
    });

    it('should pass an authentication failure through unchanged', async function () {
      // A rejected or expired token is a configuration problem, and a
      // refusal about the network would send whoever reads it after the
      // wrong thing. Local remotes skip git's credential machinery
      // entirely, see the credentials limitation in
      // contributing/testing.md, so the failure is injected here
      const rejected = CoreError.unauthorized('The remote rejected the token');
      vi.spyOn(readOnlyCore.git, 'lsRemote').mockRejectedValueOnce(rejected);

      const error = await readOnlyCore.projects
        .provision({
          id: offlineSeed.projectId,
          url: offlineSeed.remotePath,
        })
        .then(
          () => null,
          (caught: unknown) => caught
        );

      expect(error).toBe(rejected);
    });

    it('should stop on a refresh that failed after the remote answered', async function () {
      // The network phase succeeded, so the remote is reachable and its
      // answer is not in question. What follows moves the working tree,
      // which may leave the copy half updated, so its failure stands as
      // it is rather than turning into the refusal above
      const boom = CoreError.internal(
        'switching to the fetched draft tip failed'
      );
      vi.spyOn(readOnlyCore.git.branches, 'switch').mockRejectedValueOnce(boom);

      const error = await readOnlyCore.projects
        .provision({
          id: offlineSeed.projectId,
          url: offlineSeed.remotePath,
          ref: 'draft',
        })
        .then(
          () => null,
          (caught: unknown) => caught
        );

      expect(error).toBe(boom);
    });
  });
});
