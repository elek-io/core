import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';
import { sync, type AstroIntegration, type HookParameters } from 'astro';
import Os from 'node:os';
import Path from 'node:path';
import Fs from 'fs-extra';
import { seedRemoteWithRelease, tmpDirPath } from './test/util.js';
import core, { uuid } from './test/setup.js';
import { CoreError } from './index.node.js';
import { defineElekConfig, elek, type ElekConfig } from './index.astro.js';

/** One logged line, with the level it was logged at. */
interface LoggedLine {
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
}

/**
 * Every line as `<level>: <message up to its first id or quoted name>`, in the
 * order it was logged, so one assertion pins both the level a message took and
 * the place it took it in.
 */
function summarize(lines: LoggedLine[]): string[] {
  return lines.map(
    (line) =>
      `${line.level}: ${line.message.replace(/["(][\S\s]*$/, '').trim()}`
  );
}

/**
 * Runs the integration's `astro:config:setup` hook with a logger that records
 * the level of every line, which is what pins both the logger a message took
 * and the level it took there. Returns what it logged and what it threw, so a
 * refusal is read beside the lines that came before it.
 *
 * `onLine` is called while the hook runs, which is the only window in which
 * the Core it provisions with still exists.
 *
 * The hook reads nothing off its parameters but the logger, so the cast that
 * says so lives here once rather than in every test that runs it.
 */
async function collectSetup(
  integration: AstroIntegration,
  onLine?: () => void
): Promise<{ lines: LoggedLine[]; error: unknown }> {
  const setup = integration.hooks['astro:config:setup'];
  assert(setup);

  const lines: LoggedLine[] = [];
  const record = (level: LoggedLine['level']) => (message: string) => {
    lines.push({ level, message });
    onLine?.();
  };

  let error: unknown = null;
  try {
    await setup({
      logger: {
        debug: record('debug'),
        info: record('info'),
        warn: record('warn'),
        error: record('error'),
      },
    } as unknown as HookParameters<'astro:config:setup'>);
  } catch (caught) {
    error = caught;
  }

  return { lines, error };
}

/** The lines of a hook that is expected to run through. */
async function runSetup(
  integration: AstroIntegration,
  onLine?: () => void
): Promise<LoggedLine[]> {
  const { lines, error } = await collectSetup(integration, onLine);
  if (error !== null) {
    throw error instanceof Error ? error : CoreError.fromUnknown(error);
  }
  return lines;
}

describe('Astro elek() integration', function () {
  let seed: Awaited<ReturnType<typeof seedRemoteWithRelease>>;
  let remotePath: string;
  let astroRoot: string;
  let assetOutDir: string;
  let config: ElekConfig;

  beforeAll(async function () {
    seed = await seedRemoteWithRelease();

    // The integration constructs its own Core, which empties the data
    // directory's tmp folder, so the remote must live outside of it
    remotePath = Path.join(Os.tmpdir(), `elek-io-core-test-remote-${uuid()}`);
    await Fs.copy(seed.remotePath, remotePath);

    astroRoot = Path.join(Os.tmpdir(), `elek-io-core-test-${uuid()}`);
    const srcDir = Path.join(astroRoot, 'src');
    await Fs.ensureDir(srcDir);
    await Fs.symlink(
      Path.resolve('node_modules'),
      Path.join(astroRoot, 'node_modules')
    );

    const loaderPath = Path.resolve('src/index.astro.ts').replaceAll('\\', '/');
    assetOutDir = Path.join(srcDir, 'content', 'assets').replaceAll('\\', '/');

    config = defineElekConfig({
      projects: { website: { id: seed.projectId, remoteUrl: remotePath } },
    });

    await Fs.writeFile(
      Path.join(srcDir, 'content.config.ts'),
      `
import { defineCollection } from 'astro:content';
import { defineElekConfig, elekAssetsLoader, elekEntriesLoader } from '${loaderPath}';

const config = defineElekConfig({
  projects: {
    website: { id: '${seed.projectId}' },
  },
});

export const collections = {
  assets: defineCollection({
    loader: elekAssetsLoader({
      config,
      project: 'website',
      collections: ['${seed.collectionId}'],
      imageDir: '${assetOutDir}',
    }),
  }),
  entries: defineCollection({
    loader: elekEntriesLoader({
      config,
      project: 'website',
      collectionIdOrSlug: '${seed.collectionId}',
    }),
  }),
};
`
    );
  });

  afterAll(async function () {
    await Fs.remove(remotePath);
    await Fs.remove(astroRoot);
  });

  it('should provision the Project and sync its content', async function () {
    await sync({
      root: astroRoot,
      configFile: false,
      logLevel: 'info',
      integrations: [elek({ config })],
    });

    // The integration provisioned the Project into the data directory
    expect(await Fs.pathExists(core.util.pathTo.project(seed.projectId))).toBe(
      true
    );
    expect(
      await Fs.pathExists(
        core.util.pathTo.projectProvisionedMarker(seed.projectId)
      )
    ).toBe(true);

    // The loaders read the provisioned content
    expect(
      await Fs.pathExists(
        Path.join(assetOutDir, `${seed.assetSlug}.${seed.assetExtension}`)
      )
    ).toBe(true);
    expect(
      await Fs.pathExists(Path.join(astroRoot, '.astro', 'content.d.ts'))
    ).toBe(true);
  });

  it('should refresh the provisioned copy on the next sync', async function () {
    await sync({
      root: astroRoot,
      configFile: false,
      logLevel: 'info',
      integrations: [elek({ config })],
    });

    expect(
      await Fs.pathExists(
        core.util.pathTo.projectProvisionedMarker(seed.projectId)
      )
    ).toBe(true);
  });

  it('should fail the sync when the remote is unreachable', async function () {
    const hiddenRemotePath = `${remotePath}-hidden`;
    await Fs.move(remotePath, hiddenRemotePath);

    try {
      // A deploy that builds the copy of the run before would publish
      // content nobody released, so the build stops instead
      await expect(
        sync({
          root: astroRoot,
          configFile: false,
          logLevel: 'error',
          integrations: [elek({ config })],
        })
      ).rejects.toThrow(/Could not reach the remote/);
    } finally {
      await Fs.move(hiddenRemotePath, remotePath);
    }

    // The copy of the run before is still there, untouched
    expect(await Fs.pathExists(core.util.pathTo.project(seed.projectId))).toBe(
      true
    );
  });

  it('should fail a sync without the integration and point at it', async function () {
    const missingId = uuid();
    const root = tmpDirPath();
    const srcDir = Path.join(root, 'src');
    await Fs.ensureDir(srcDir);
    await Fs.symlink(
      Path.resolve('node_modules'),
      Path.join(root, 'node_modules')
    );
    const loaderPath = Path.resolve('src/index.astro.ts').replaceAll('\\', '/');

    await Fs.writeFile(
      Path.join(srcDir, 'content.config.ts'),
      `
import { defineCollection } from 'astro:content';
import { defineElekConfig, elekEntriesLoader } from '${loaderPath}';

const config = defineElekConfig({
  projects: {
    website: { id: '${missingId}' },
  },
});

export const collections = {
  entries: defineCollection({
    loader: elekEntriesLoader({
      config,
      project: 'website',
      collectionIdOrSlug: 'anything',
    }),
  }),
};
`
    );

    await expect(
      sync({ root, configFile: false, logLevel: 'error' })
    ).rejects.toThrow(/elek\(\)|data directory/);
  });

  it('should reject a config in which no Project has a remoteUrl', function () {
    // Nothing to provision, so the integration is in the config by
    // mistake. The common case is a single Project missing its URL.
    const withoutRemote: ElekConfig = {
      projects: { website: { id: seed.projectId } },
    };

    expect(() => elek({ config: withoutRemote })).toThrow(/remoteUrl/);
  });

  it('should accept a config mixing a remote and a local-only Project', function () {
    // A site consuming a released Project from its remote next to one
    // the Desktop app manages locally. The local one has no remote to
    // provision from, which may not cost the other one its provisioning.
    const mixed: ElekConfig = {
      projects: {
        website: { id: seed.projectId, remoteUrl: remotePath },
        local: { id: uuid() },
      },
    };

    expect(() => elek({ config: mixed })).not.toThrow();
  });

  it('should register no process error handlers while provisioning', async function () {
    // Inside a build the host owns the process, and docs/usage.md tells a
    // consumer the Astro entry sets that up for them. The Core is disposed
    // in a finally, so the handlers are only observable while the hook runs,
    // which the logger call in front of every provision reaches into.
    const baseUncaught = process.listenerCount('uncaughtException');
    const baseUnhandled = process.listenerCount('unhandledRejection');
    const duringProvision: number[] = [];

    await runSetup(elek({ config }), () => {
      duringProvision.push(
        process.listenerCount('uncaughtException') - baseUncaught,
        process.listenerCount('unhandledRejection') - baseUnhandled
      );
    });

    expect(duringProvision.length).toBeGreaterThan(0);
    expect(duringProvision.every((count) => count === 0)).toBe(true);
  });

  it('should report what it provisioned through the logger Astro hands it', async function () {
    // Astro prefixes those lines with the integration's name, so the
    // [elek] lines of a build are Astro's to silence rather than
    // ELEK_IO_LOG_LEVEL's, which is what docs/usage.md tells a consumer
    const integration = elek({ config });
    expect(integration.name).toBe('elek');

    expect(summarize(await runSetup(integration))).toEqual([
      'info: Provisioning',
      'info: Provisioned',
    ]);
  });

  it('should refuse through the same hook when the remote is unreachable', async function () {
    // Moving the remote away makes it unreachable, the way the sync test
    // above does. The hook stops at the line it had logged, so no
    // "Provisioned" line claims content that was never fetched
    const hiddenRemotePath = `${remotePath}-hidden`;
    await Fs.move(remotePath, hiddenRemotePath);

    let collected: { lines: LoggedLine[]; error: unknown };
    try {
      collected = await collectSetup(elek({ config }));
    } finally {
      await Fs.move(hiddenRemotePath, remotePath);
    }

    expect(summarize(collected.lines)).toEqual(['info: Provisioning']);
    expect(collected.error).toBeInstanceOf(CoreError);
    expect(
      collected.error instanceof CoreError && collected.error.type
    ).toEqual('PreconditionFailed');
  });

  it('names a remote carrying credentials without them', async function () {
    // A hosted build keeps its build log, so the one line that names the
    // declared remoteUrl may not repeat a token somebody put in it. The
    // line is written before the provision, which the address, port 1
    // here, then refuses because it cannot be reached
    const token = 'zqx-canary-7b31d4-remote-token';
    const withToken: ElekConfig = {
      projects: {
        website: {
          id: seed.projectId,
          remoteUrl: `http://nils:${token}@127.0.0.1:1/projects/website.git`,
        },
      },
    };

    await runSetup(elek({ config }));
    let collected: { lines: LoggedLine[]; error: unknown };
    try {
      collected = await collectSetup(elek({ config: withToken }));
    } finally {
      // Provisioning points the copy's origin at the address it was given,
      // so the working config goes back in before the next test reads it
      await runSetup(elek({ config }));
    }

    expect(summarize(collected.lines)).toEqual(['info: Provisioning']);
    expect(collected.lines[0]?.message).toContain(
      'from "http://[redacted]@127.0.0.1:1/projects/website.git"'
    );
    expect(
      collected.lines.map((line) => line.message).join('\n')
    ).not.toContain(token);
    // The refusal reaches the build log as well, through Astro
    expect(collected.error).toBeInstanceOf(CoreError);
    expect(
      collected.error instanceof CoreError && collected.error.message
    ).not.toContain(token);
  });

  // What elek() then does with such a config is asserted through a real
  // sync in src/index.astro.mixed.test.ts, which needs its own file
  // because every sync() costs the worker a full Astro pipeline
});
