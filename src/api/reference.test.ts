import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import Os from 'node:os';
import Path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fs from 'fs-extra';
import { beforeAll, describe, expect, it } from 'vitest';
import z from 'zod';
import {
  readScalarBundle,
  scalarBundleCandidates,
  scalarBundleRoute,
} from './lib/reference.js';

/**
 * Guards that the reference page's bundle reaches a reader from Core.
 *
 * The page loads it from Core's own path, so the file has to be where the
 * route looks for it and inside what a publish ships, together with the
 * notice of the license it carries. See ../../contributing/api-reference.md.
 */
const packageRoot = Path.resolve(
  Path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

/** Where the build copies the bundle from, and where it puts it */
const pinnedBundle = Path.join(
  packageRoot,
  'node_modules/@scalar/api-reference/dist/browser/standalone.js'
);
const builtBundle = Path.join(packageRoot, 'dist/node/reference/scalar.js');

/** What `pnpm pack --json` answers, reduced to the paths a tarball would hold */
const packedManifestSchema = z.object({
  files: z.array(z.object({ path: z.string() })),
});

/** The manifest, reduced to where `@scalar/api-reference` is declared */
const manifestSchema = z.object({
  dependencies: z.record(z.string(), z.string()),
  devDependencies: z.record(z.string(), z.string()),
});

/** Cheap to compare and cheap to print, which a 5 MB bundle is not */
function sha256Of(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * Every host the given content names that a typeface could be loaded from,
 * named with a scheme or without one, in any case.
 *
 * `fonts.scalar.com` is the one `@scalar/api-reference` named until 1.85.0
 * moved the page to the system font stack, and the services listed are what a
 * later bundle could reach for instead.
 */
function fontHostsNamedIn(content: string): string[] {
  const services = new Set([
    'use.typekit.net',
    'p.typekit.net',
    'use.fontawesome.com',
  ]);
  // A host resolves the same whatever case it is written in, so it is lowered
  // here rather than in each half of the filter below, which is how the
  // prefix read every case while the lookup read only one
  const hosts = (content.match(/(?:https?:)?\/\/[a-zA-Z0-9.-]+/gi) ?? []).map(
    (named) => named.replace(/^(?:https?:)?\/\//i, '').toLowerCase()
  );

  return [
    ...new Set(
      hosts.filter((host) => /^fonts?\./i.test(host) || services.has(host))
    ),
  ].toSorted();
}

/**
 * Every directory under `dist/` whose built entry carries the code that
 * serves the bundle, found by the route it registers. The node, astro and
 * cli entries each bundle Core's node code, so each has to reach the one
 * copy the build makes.
 */
async function entriesServingTheBundle(): Promise<string[]> {
  const dist = Path.join(packageRoot, 'dist');
  const found: string[] = [];

  for (const entry of await Fs.readdir(dist, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const directory = Path.join(dist, entry.name);
    for (const file of await Fs.readdir(directory)) {
      if (!/\.m?js$/.test(file)) {
        continue;
      }
      const content = await Fs.readFile(Path.join(directory, file), 'utf8');
      if (content.includes(scalarBundleRoute)) {
        found.push(directory);
        break;
      }
    }
  }

  return found;
}

describe('the reference bundle', function () {
  let published: string[];
  let pinned: string;

  beforeAll(async function () {
    const manifest = execFileSync('pnpm', ['pack', '--dry-run', '--json'], {
      cwd: packageRoot,
      encoding: 'utf8',
      // pnpm is a .cmd on Windows, which Node refuses to spawn without a shell
      shell: process.platform === 'win32',
    });
    published = packedManifestSchema
      .parse(JSON.parse(manifest))
      .files.map((file) => file.path);
    pinned = await Fs.readFile(pinnedBundle, 'utf8');
  });

  it('comes from an exactly pinned devDependency', async function () {
    const manifest = manifestSchema.parse(
      await Fs.readJson(Path.join(packageRoot, 'package.json'))
    );

    // A runtime dependency would put Vue and every @scalar package it brings
    // into each install of Core, which only needs the one browser bundle
    expect(manifest.dependencies['@scalar/api-reference']).toBeUndefined();
    // An exact version, so the file a build copies in is the file the suite
    // measured rather than whatever Scalar published since
    expect(manifest.devDependencies['@scalar/api-reference']).toMatch(
      /^\d+\.\d+\.\d+$/
    );
  });

  it('is found and read from a run of the source', async function () {
    const bundle = await readScalarBundle();

    // The build the reference page's second script calls
    expect(bundle).toContain('window.Scalar');
    expect(sha256Of(bundle)).toEqual(sha256Of(pinned));
  });

  it('is found from every built entry that serves it', async function () {
    // `elek api:start` runs dist/cli and an Astro build runs dist/astro, and
    // both bundle this code, so neither may look inside dist/node's own
    // directory for the copy
    const entries = await entriesServingTheBundle();

    expect(entries.length).toBeGreaterThan(1);
    for (const entry of entries) {
      const [shipped] = scalarBundleCandidates(entry);
      expect(shipped).toBeDefined();
      expect([entry, await Fs.pathExists(String(shipped))]).toEqual([
        entry,
        true,
      ]);
    }
  });

  it('refuses and names every path it looked in when it is missing', async function () {
    // What a build that dropped the copy looks like. A 500 naming both paths
    // is the difference between a reference page nobody can explain and one
    // whose own error says what to rebuild
    const nowhere = await Fs.mkdtemp(
      Path.join(Os.tmpdir(), 'elek-io-core-reference-')
    );

    try {
      const refusal = readScalarBundle(nowhere);

      await expect(refusal).rejects.toThrow(/was not found, looked in/);
      for (const candidate of scalarBundleCandidates(nowhere)) {
        await expect(refusal).rejects.toThrow(candidate);
      }
    } finally {
      await Fs.remove(nowhere);
    }
  });

  it('is copied into the build unchanged', async function () {
    // A stale `dist` serves a bundle nothing here measured, and a build that
    // dropped the copy serves none at all
    expect(await Fs.pathExists(builtBundle)).toEqual(true);
    expect(sha256Of(await Fs.readFile(builtBundle, 'utf8'))).toEqual(
      sha256Of(pinned)
    );
  });

  it('names no font host', function () {
    // The deprecated `withDefaultFonts` switch Core used to pass is gone, so
    // nothing in the page's configuration keeps a web font off. What holds
    // the claim in ../../docs/local-api.md that the page loads no font file
    // is the bundle itself naming no host one could come from

    // One host of every shape the scan claims to catch, so an empty result
    // below is the bundle's doing rather than a scan that stopped reading
    // half of them: the host Scalar served its own typefaces from, a host
    // that arrives without a scheme, a singular `font.` over plain http, and
    // all three of the named services, one of them in capitals. The host of
    // the license the bundle carries is none of those, so it stays out
    expect(
      fontHostsNamedIn(
        [
          'src:url("https://fonts.scalar.com/inter.woff2")',
          'src:url(//fonts.gstatic.com/a.woff2)',
          'src:url("http://font.example.com/a.woff2")',
          'src:url("https://USE.TYPEKIT.NET/abc.css")',
          'src:url("https://p.typekit.net/abc.css")',
          'src:url("https://use.fontawesome.com/a.woff2")',
          'https://www.apache.org/licenses/LICENSE-2.0',
        ].join(';')
      )
    ).toEqual([
      'font.example.com',
      'fonts.gstatic.com',
      'fonts.scalar.com',
      'p.typekit.net',
      'use.fontawesome.com',
      'use.typekit.net',
    ]);
    expect(fontHostsNamedIn(pinned)).toEqual([]);
  });

  it('is published together with the notice of its license', function () {
    expect(published).toContain('dist/node/reference/scalar.js');
    expect(published).toContain('dist/node/reference/scalar-license.txt');
  });

  it('is covered by the notice beside it', async function () {
    const notice = await Fs.readFile(
      Path.join(packageRoot, 'src/api/lib/scalar-license.txt'),
      'utf8'
    );

    expect(notice).toContain('scalar.js');
    expect(notice).toContain('@scalar/api-reference');
    expect(notice).toContain('MIT License');
    expect(notice).toContain('The above copyright notice and this permission');
  });

  it('names every license the bundle spells out', async function () {
    // Scalar vendors third-party code into the bundle under its own license,
    // and a bump can add one. Whatever license the file names, the notice
    // beside it has to name too, or Core ships a file under a license it does
    // not declare
    const notice = await Fs.readFile(
      Path.join(packageRoot, 'src/api/lib/scalar-license.txt'),
      'utf8'
    );
    const bundle = await Fs.readFile(pinnedBundle, 'utf8');

    const named = [
      'MIT License',
      'Apache License',
      'BSD 2-Clause',
      'BSD 3-Clause',
      'Mozilla Public License',
      'GNU General Public License',
      'GNU Lesser General Public License',
    ].filter((license) => bundle.includes(license));

    // A scan that found nothing would walk no license at all below. Which
    // ones it finds is Scalar's to change, so a bump that drops the Apache
    // 2.0 parser leaves this green
    expect(named.length).toBeGreaterThan(0);
    for (const license of named) {
      expect(notice).toContain(license);
    }
  });
});
