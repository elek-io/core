import Fs from 'fs-extra';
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
import { createProject } from '../test/util.js';
import { CoreError } from '../util/shared.js';
import { ensureProjectAvailable, getCore } from './core.js';

describe('getCore', () => {
  beforeAll(() => {
    // Stubbed before the first getCore call, since the instance is
    // created once and keeps what it was constructed with
    vi.stubEnv('ELEK_IO_LOG_LEVEL', 'error');
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('returns the same instance on every call', () => {
    // One Core per process is what makes the loaders coordinate
    expect(getCore()).toBe(getCore());
  });

  it('reads files without caching them', () => {
    // The Desktop app writes the Project while astro dev reads it, and
    // Core only invalidates its cache for writes it makes itself, so a
    // cached read would serve content one edit behind
    expect(getCore().options.cache).toBe(false);
  });

  it('takes its log level from the environment', () => {
    // Passing a level here would win over ELEK_IO_LOG_LEVEL and leave a
    // consumer no way to quieten Core inside an Astro build
    expect(getCore().options.log.level).toBe('error');
  });
});

describe('ensureProjectAvailable', function () {
  let project: Awaited<ReturnType<typeof createProject>>;
  let markerPath: string;

  beforeAll(async function () {
    // A working copy, which is what the Desktop app keeps in the data
    // directory and what no provisioning marker names
    project = await createProject('Astro Working Copy');
    markerPath = core.util.pathTo.projectProvisionedMarker(project.id);
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function () {
    vi.stubEnv('ELEK_IO_CHANNEL', undefined);
    await Fs.remove(markerPath);
  });

  it('should throw NotFound for a Project the data directory does not hold', async function () {
    const missingId = uuid();
    const error = await ensureProjectAvailable(core, 'website', missingId).then(
      () => null,
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('NotFound');
  });

  it('should read a working copy while nothing asks for another channel', async function () {
    // What astro dev does on a machine where the Desktop app keeps the
    // Project, with and without the variable naming the drafts
    await expect(
      ensureProjectAvailable(core, 'website', project.id)
    ).resolves.toBeUndefined();

    vi.stubEnv('ELEK_IO_CHANNEL', 'draft');
    await expect(
      ensureProjectAvailable(core, 'website', project.id)
    ).resolves.toBeUndefined();
  });

  it('should refuse a working copy when the channel asks for a Release', async function () {
    for (const channel of ['release', 'preview']) {
      vi.stubEnv('ELEK_IO_CHANNEL', channel);

      const error = await ensureProjectAvailable(
        core,
        'website',
        project.id
      ).then(
        () => null,
        (caught: unknown) => caught
      );

      expect(error).toBeInstanceOf(CoreError);
      expect(error instanceof CoreError && error.type).toEqual(
        'PreconditionFailed'
      );
      const message = error instanceof CoreError ? error.message : '';
      expect(message).toContain('website');
      expect(message).toContain(project.id);
      expect(message).toContain(core.options.dataDir);
      expect(message).toContain(`"${channel}"`);
      // The ways out it names. The channel needs a data directory of
      // its own, because provisioning refuses this same copy before any
      // loader runs, so a remoteUrl on its own leads back here
      expect(message).toContain('ELEK_IO_CHANNEL');
      expect(message).toContain('ELEK_IO_DATA_DIR at a directory of its own');
      expect(message).toContain('remoteUrl');
      expect(message.indexOf('ELEK_IO_DATA_DIR')).toBeLessThan(
        message.indexOf('remoteUrl')
      );
    }
  });

  it('should read a provisioned copy on every channel', async function () {
    // What elek provision and the elek() integration leave behind, which
    // holds the channel it was asked for
    await Fs.writeFile(markerPath, 'Provisioned by @elek-io/core\n');

    for (const channel of ['release', 'preview', 'draft']) {
      vi.stubEnv('ELEK_IO_CHANNEL', channel);
      await expect(
        ensureProjectAvailable(core, 'website', project.id)
      ).resolves.toBeUndefined();
    }
  });

  it('should reject an exact version in the channel variable', async function () {
    // The variable is deployment-wide, so it takes channels only, the
    // same refusal the integration raises
    vi.stubEnv('ELEK_IO_CHANNEL', '1.4.0');

    const error = await ensureProjectAvailable(
      core,
      'website',
      project.id
    ).then(
      () => null,
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('BadRequest');
  });
});
