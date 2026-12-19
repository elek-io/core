import { execFileSync } from 'node:child_process';
import Os from 'node:os';
import Path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fs from 'fs-extra';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import z from 'zod';

/**
 * Guards that a consumer reaches `docs/` through the package name.
 *
 * The pages ship because `files` lists `docs`, and they resolve because
 * `exports` maps `./docs/*`. Drop either and an installed package hides its
 * documentation while every path inside this repository keeps working. So
 * these tests install what the package manager would publish into a throwaway
 * consumer and resolve from there, outside the package.
 */
const packageRoot = Path.resolve(
  Path.dirname(fileURLToPath(import.meta.url)),
  '..'
);

/** What `pnpm pack --json` answers, reduced to the paths a tarball would hold. */
const packedManifestSchema = z.object({
  files: z.array(z.object({ path: z.string() })),
});

/** The manifest this test copies, reduced to what a publish would rewrite. */
const sourceManifestSchema = z.object({
  publishConfig: z.record(z.string(), z.unknown()).optional(),
});

/** What the script below writes per specifier, a resolved file or the refusal. */
const answerSchema = z.array(
  z.object({
    specifier: z.string(),
    url: z.string().optional(),
    content: z.string().optional(),
    errorCode: z.string().optional(),
    errorMessage: z.string().optional(),
  })
);

/**
 * Resolves each of its arguments with Node's own resolver and reads what came
 * back. It runs from the consumer directory, so `exports` is the only thing
 * that can answer and `files` is the only thing that can have put the file
 * there. One process answers for every specifier, so the whole documentation
 * costs a single spawn.
 */
const resolveScript = `
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const answers = process.argv.slice(2).map((specifier) => {
  try {
    const url = import.meta.resolve(specifier);
    return {
      specifier,
      url,
      content: readFileSync(fileURLToPath(url), 'utf8'),
    };
  } catch (error) {
    return { specifier, errorCode: error.code, errorMessage: error.message };
  }
});
process.stdout.write(JSON.stringify(answers));
`;

/** The paths a publish puts into the tarball. `npm pack` answers the same list. */
function publishedPaths(): string[] {
  const manifest = execFileSync('pnpm', ['pack', '--dry-run', '--json'], {
    cwd: packageRoot,
    encoding: 'utf8',
    // pnpm is a .cmd on Windows, which Node refuses to spawn without a shell
    shell: process.platform === 'win32',
  });
  return packedManifestSchema
    .parse(JSON.parse(manifest))
    .files.map((file) => file.path);
}

/** Every file below `docs/`, as the published paths spell it. */
function documentationPaths(): string[] {
  return Fs.readdirSync(Path.join(packageRoot, 'docs'), {
    withFileTypes: true,
    recursive: true,
  })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      Path.relative(packageRoot, Path.join(entry.parentPath, entry.name))
    )
    .map((path) => path.replaceAll('\\', '/'))
    .toSorted();
}

/** The paths of one pack, which every test of this file reads. */
let published: string[];

beforeAll(function () {
  published = publishedPaths();
});

describe('published documentation', function () {
  let pages: string[];
  let installDir: string;
  let consumerDir: string;
  let scriptPath: string;

  beforeAll(async function () {
    pages = documentationPaths();

    // Node answers with the real path of the script it spawns, so without this
    // the assertions compare one canonical path against one raw one. macOS
    // points its temp directory through /var, a symlink to private/var.
    //
    // It has to be this realpath rather than realpath.native. Node resolves a
    // main through the JavaScript walk, which follows symlinks per component
    // and leaves an 8.3 short name alone, while the native one expands the
    // RUNNER~1 in the Windows runner's TEMP. Swapping it would trade the macOS
    // mismatch for a Windows one. Fs.promises.realpath is the native one too,
    // so it has the same effect.
    consumerDir = await Fs.realpath(
      await Fs.mkdtemp(Path.join(Os.tmpdir(), 'elek-io-core-consumer-'))
    );
    installDir = Path.join(consumerDir, 'node_modules', '@elek-io', 'core');

    // The loop below copies the manifest from disk, while a publish folds
    // publishConfig into the one npm receives. An exports map there would
    // decide what resolves and the copy would never show it.
    const manifest = sourceManifestSchema.parse(
      await Fs.readJson(Path.join(packageRoot, 'package.json'))
    );
    expect(manifest.publishConfig?.['exports']).toBeUndefined();

    for (const path of published) {
      await Fs.copy(Path.join(packageRoot, path), Path.join(installDir, path));
    }
    scriptPath = Path.join(consumerDir, 'resolve.mjs');
    await Fs.outputFile(scriptPath, resolveScript);
  });

  afterAll(async function () {
    // The hook above can die before it assigns this, and removing undefined
    // would bury that failure under a second, unrelated error
    if (consumerDir) {
      await Fs.remove(consumerDir);
    }
  });

  function resolveFromConsumer(...specifiers: string[]) {
    // The NODE_PATH vitest gives its workers ends in pnpm's hidden store and
    // resolves packages a consumer never sees, see index.cli.test.ts
    const env = { ...process.env };
    delete env['NODE_PATH'];

    return answerSchema.parse(
      JSON.parse(
        execFileSync(process.execPath, [scriptPath, ...specifiers], {
          cwd: consumerDir,
          env,
          encoding: 'utf8',
          // The child writes every page back, so this output grows with
          // docs/. The pages weigh a quarter of the 1 MB default today and
          // passing it fails as ENOBUFS naming the spawn, not the pages.
          // 32 MB is over a hundred times that and still a ceiling
          maxBuffer: 32 * 1024 * 1024,
        })
      )
    );
  }

  it('resolves every page through the package name from outside the package', async function () {
    const answers = resolveFromConsumer(
      ...pages.map((path) => `@elek-io/core/${path}`)
    );

    expect(
      answers.map((answer) => ({
        specifier: answer.specifier,
        path:
          answer.url === undefined
            ? answer.errorMessage
            : fileURLToPath(answer.url),
      }))
    ).toEqual(
      pages.map((path) => ({
        specifier: `@elek-io/core/${path}`,
        path: Path.join(installDir, path),
      }))
    );
    expect(answers.map((answer) => answer.content)).toEqual(
      await Promise.all(
        pages.map((path) => Fs.readFile(Path.join(packageRoot, path), 'utf8'))
      )
    );
  });

  it('refuses a subpath the exports map does not list', function () {
    const [answer] = resolveFromConsumer(
      '@elek-io/core/contributing/documentation.md'
    );

    expect(answer?.errorCode).toEqual('ERR_PACKAGE_PATH_NOT_EXPORTED');
  });

  it('publishes every page of docs/', function () {
    expect(
      published.filter((path) => path.startsWith('docs/')).toSorted()
    ).toEqual(pages);
  });
});

/**
 * Guards what says under which terms Core may be used, where a reader looks
 * for it: the license file in the package, the `license` field npm shows, the
 * table beside the license in the README and the warning above its install
 * command.
 */
const licenseFile = 'LICENSE';

/** The SPDX id of that license, which is what npm shows beside it. */
const licenseId = 'FSL-1.1-MIT';

/** What `package.json` answers, reduced to the field npm reads. */
const manifestLicenseSchema = z.object({ license: z.string() });

/** The sentence of the README's alpha warning, which says the state. */
const alphaWarning =
  'elek.io Core is in Alpha and not ready for production use.';

/** Where that warning sends a reader, both of them on its own line. */
const alphaLinks = [
  'https://elek.io/en/core#what-doesnt-work-yet',
  'https://github.com/orgs/elek-io/discussions',
];

/** The install command the warning stands above. */
const installCommand = 'npm install @elek-io/core';

/** The heading of the README section that answers under which terms Core may be used. */
const licenseHeading = '## License';

/**
 * What the table beside the license answers, case by case, cell by cell. These
 * are the words elek.io stands behind, so a reworded, dropped or added cell
 * turns this file red rather than reaching a reader unnoticed.
 */
const licenseTable = [
  ['Who', 'What you want to do', 'Does the license allow it?'],
  [
    'Agency or freelancer',
    "Build a client's website, app or portal with Core, and charge for that work",
    'Yes',
  ],
  [
    'Agency or freelancer',
    'Keep the code that you write for a client closed',
    'Yes, the license covers Core, not your code or your content',
  ],
  [
    'Agency or freelancer',
    "Use the API client and the types that Core generates in a client's closed website or app",
    'Yes, if you ship this license and the copyright notice with the API client, because it includes parts of Core',
  ],
  [
    'Agency or freelancer',
    "Run Core on your own servers or a client's, to build and publish the client's websites and apps, as part of your services",
    'Yes, if each client follows the license too',
  ],
  [
    'Developer',
    "Use Core for your own or your company's websites and tools, in a company of any size",
    'Yes',
  ],
  [
    'Developer',
    'Read, change and build the source code for your own use',
    'Yes',
  ],
  [
    'Developer',
    'Give a changed copy to somebody else',
    'Yes, if it keeps this license and the copyright notice and is not a Competing Use',
  ],
  ['Anyone', 'Use Core without paying us', 'Yes, Core costs nothing'],
  [
    'Anyone',
    "Offer a commercial product or service built on Core's code that replaces Core, does much the same as Core, or replaces an elek.io product built on Core, such as a hosted CMS, a hosted service that keeps Projects for others like elek.io Cloud, or an editor app like elek.io Desktop",
    'No, that is a Competing Use',
  ],
  [
    'Anyone',
    'Use the elek.io name or logo for your own product',
    'No, but you can say that it is built on elek.io Core',
  ],
];

/**
 * What the license section says around the table, paragraph by paragraph: which
 * license it is and when a release becomes MIT, what the table answers, which of
 * the two decides, and where the other products' terms are. A dropped or
 * reworded paragraph turns this file red, as a changed cell does.
 */
const licenseSentences = [
  'elek.io Core is published under the [Functional Source License, Version 1.1, MIT Future License](./LICENSE), `FSL-1.1-MIT`. Every release of it also becomes MIT 2 years after it was made available.',
  'Common cases and what the license says about each:',
  'If this table and the license differ, the license decides.',
  'elek.io Desktop has its own license, and elek.io Cloud gets its own terms with its release.',
];

/** Reads the cells of every table row of the README's license section. */
function licenseTableOfReadme(readme: string) {
  const lines = readme.split('\n');
  // A whole line, because a heading demoted to `### License` holds `## License`
  // too, and because the section ends at the next heading of any level
  const heading = lines.indexOf(licenseHeading);
  // Without this, a renamed heading leaves an empty section behind, and every
  // assertion below reads nothing rather than naming the heading it misses
  if (heading === -1) {
    throw new Error(`README.md holds no "${licenseHeading}" section`);
  }
  const next = lines.findIndex(
    (line, index) => index > heading && /^#{1,6}\s/.test(line)
  );
  const sectionLines = lines.slice(heading, next === -1 ? undefined : next);

  return {
    section: sectionLines.join('\n'),
    rows: sectionLines
      .filter((line) => line.startsWith('|'))
      .map((line) =>
        line
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim())
      )
      .filter((cells) => cells.some((cell) => !/^-+$/.test(cell))),
  };
}

describe('the license', function () {
  it('publishes the license file', function () {
    expect(published).toContain(licenseFile);
  });

  it('names the license by its SPDX id', async function () {
    const manifest = manifestLicenseSchema.parse(
      await Fs.readJson(Path.join(packageRoot, 'package.json'))
    );

    expect(manifest.license).toEqual(licenseId);
  });

  it('warns above the install command that Core is in Alpha', function () {
    const readme = Fs.readFileSync(Path.join(packageRoot, 'README.md'), 'utf8');
    const warning = readme
      .split('\n')
      .find((line) => line.includes(alphaWarning));

    expect(warning).toBeDefined();
    for (const link of alphaLinks) {
      expect(warning).toContain(link);
    }
    expect(readme.indexOf(alphaWarning)).toBeLessThan(
      readme.indexOf(installCommand)
    );
  });

  it('answers in a table beside the license what it allows and what it does not', function () {
    const readme = Fs.readFileSync(Path.join(packageRoot, 'README.md'), 'utf8');
    const { section, rows } = licenseTableOfReadme(readme);

    expect(section).toContain(`(./${licenseFile})`);
    for (const sentence of licenseSentences) {
      expect(section).toContain(sentence);
    }
    expect(rows).toEqual(licenseTable);
  });
});

/**
 * The paths GitHub reads a repository's own security policy from. core carries
 * none of them on purpose, so GitHub answers with the organization's policy and
 * a reporter reaches the private path that file names.
 */
const securityPolicyPaths = [
  'SECURITY.md',
  '.github/SECURITY.md',
  'docs/SECURITY.md',
];

describe('the security policy', function () {
  it('leaves the reporting path to the organization', function () {
    expect(
      securityPolicyPaths.filter((path) =>
        Fs.existsSync(Path.join(packageRoot, path))
      )
    ).toEqual([]);
  });
});
