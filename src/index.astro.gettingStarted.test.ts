import { build } from 'astro';
import Fs from 'fs-extra';
import Os from 'node:os';
import Path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import prettier from 'prettier';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineElekConfig } from './index.astro.js';
import core, { uuid } from './test/setup.js';
import { removeTree } from './test/sweep.js';
import {
  createLocalRemoteRepository,
  expectTranspiles,
  seedRemoteWithRelease,
} from './test/util.js';
import { cliRunDirName, currentRunId } from './test/worker.js';

/**
 * Builds the site `docs/getting-started.md` leads a reader to, out of that
 * page's own code blocks, so a change to the page that breaks the path fails
 * here rather than for the reader.
 *
 * The page's imports are the ones a consumer writes, `@elek-io/core/astro`,
 * which resolves by Node self-reference from inside the checkout and so reads
 * `dist/`. Run `pnpm build` first, see contributing/testing.md.
 */
const page = 'docs/getting-started.md';

/** The Project id the page shows, which every reader replaces with their own. */
const exampleProjectId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

/** The remote the page shows, which every reader replaces with their own. */
const exampleRemoteUrl =
  'https://github.com/autohaus-ebersfelde/website-content.git';

/** The Project of the loader line the page quotes, as above. */
const exampleRead = {
  name: 'My site',
  version: '0.0.1',
  dataDir: '/home/you/elek.io',
};

/** The variable the pipeline hands the read token to. */
const tokenVariable = 'ELEK_IO_REMOTE_ACCESS_TOKEN';

/** The files the page tells the reader to write, in the order it shows them. */
const expectedFiles = [
  'elek.config.ts',
  'src/content.config.ts',
  '.gitignore',
  'src/pages/index.astro',
  'astro.config.mjs',
  '.github/workflows/build.yml',
];

/** A path a code block names, taken from the comment the block opens with. */
const namedFile =
  /^(?:\/\/|#) (\.gitignore|\.?[\w][\w./-]*\.(?:ts|mjs|astro|yml))$/;

/**
 * Every code block of a page that names the file it belongs in, keyed by that
 * file. A block names it in its first comment line, which stands below the
 * fence or, in an Astro component, below the frontmatter's first `---`.
 */
function filesOf(markdown: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const [, body = ''] of markdown.matchAll(
    /^```[a-z]*\n([\S\s]*?)^```$/gm
  )) {
    const name = body
      .split('\n', 2)
      .map((line) => namedFile.exec(line)?.[1])
      .find((match) => match !== undefined);
    if (name !== undefined) files.set(name, body);
  }
  return files;
}

/**
 * Writes the page's blocks into an Astro project of their own and answers its
 * root, with the reader's own id and address put in place of the page's
 * example ones.
 *
 * The root sits inside the checkout, which is what keeps Astro's prerender
 * output from being staged in the current working directory and renamed
 * across devices, and what lets a bare `@elek-io/core/astro` resolve.
 */
async function writeProject(props: {
  files: Map<string, string>;
  projectId: string;
  remoteUrl: string;
}): Promise<string> {
  const root = Path.join(
    Path.resolve(cliRunDirName(currentRunId())),
    `getting-started-${uuid()}`
  );

  for (const [name, source] of props.files) {
    await Fs.outputFile(
      Path.join(root, name),
      source
        .replaceAll(exampleProjectId, props.projectId)
        .replaceAll(exampleRemoteUrl, props.remoteUrl.replaceAll('\\', '/'))
    );
  }

  return root;
}

/**
 * The environment variable the page sets in front of `npm run dev`, with the
 * value it gives it, so the step that shows a reader their own content is
 * driven by the words the page tells them to type.
 */
function devEnvironmentOf(markdown: string): [string, string] {
  const [, name, value] = /^(\w+)=(\S+) npm run dev$/m.exec(markdown) ?? [];
  if (name === undefined || value === undefined) {
    throw new Error('The page sets no variable in front of "npm run dev"');
  }
  return [name, value];
}

/** Every copy of a remote this file made, so none of them is left behind. */
const remoteCopies: string[] = [];

afterAll(async function () {
  await Promise.all(remoteCopies.map((copy) => removeTree(copy)));
});

/** A copy of a seeded remote outside the data directory a Core empties. */
async function remoteOutsideTheDataDir(remotePath: string): Promise<string> {
  const copy = Path.join(Os.tmpdir(), `elek-io-core-test-remote-${uuid()}`);
  // Recorded before the copy runs, so a copy that fails half way goes too
  remoteCopies.push(copy);
  await Fs.copy(remotePath, copy);
  return copy;
}

/**
 * The rows of the table a header row names, with every cell trimmed and its
 * backticks dropped, so a step's table reads as the values it tells the reader
 * to type.
 */
function tableUnder(markdown: string, header: string[]): string[][] {
  const cellsOf = (row: string) =>
    row
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim().replaceAll('`', ''));
  const lines = markdown.split('\n');
  const at = lines.findIndex(
    (line) =>
      line.startsWith('|') && cellsOf(line).join('|') === header.join('|')
  );
  if (at === -1) {
    throw new Error(`The page shows no table headed "${header.join(' | ')}"`);
  }

  const rows: string[][] = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith('|')) break;
    const cells = cellsOf(line);
    // The divider below the header, which carries no value
    if (cells.every((cell) => /^-+$/.test(cell))) continue;
    rows.push(cells);
  }
  return rows;
}

/**
 * The refusal the page quotes for a Project that has no Release, so the build
 * is held against the words the reader is promised rather than a copy of them.
 */
function quotedRefusal(markdown: string): string {
  const [, quoted] = /refuses with "([^"]+)"/.exec(markdown) ?? [];
  if (quoted === undefined) {
    throw new Error('The page quotes no refusal for a Project with no Release');
  }
  return quoted;
}

/**
 * The line the page quotes from a loader, with the Project's name, its version
 * and the data directory put in place of the page's example ones, so what a
 * build really logs is held against the words the page shows.
 */
function quotedLoaderLine(
  markdown: string,
  read: { name: string; version: string; dataDir: string }
): string {
  // The `text` block that opens like a logged line, since the page shows
  // other plain text in one too, such as its `.gitignore` entries
  const [, quoted] = /^```text\n(\[[\S\s]*?)\n```$/m.exec(markdown) ?? [];
  if (quoted === undefined) {
    throw new Error('The page quotes no line of a loader');
  }
  return quoted
    .replace(exampleRead.name, read.name)
    .replace(exampleRead.version, read.version)
    .replace(exampleRead.dataDir, read.dataDir);
}

/**
 * Builds a site with the lines Astro writes captured rather than printed, and
 * answers them without the color Astro wraps each one in.
 */
async function buildAndCaptureLog(root: string): Promise<string[]> {
  const written: string[] = [];
  const stdout = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
  try {
    await build({ root, logLevel: 'info' });
  } finally {
    stdout.mockRestore();
  }
  return stripVTControlCharacters(written.join('')).split('\n');
}

/** The text of a `string` Value of an Entry, in the Project's first language. */
function textOf(entry: { values: Record<string, unknown> }, slug: string) {
  const value = entry.values[slug];
  if (
    typeof value !== 'object' ||
    value === null ||
    !('content' in value) ||
    typeof value.content !== 'object' ||
    value.content === null ||
    !('en' in value.content)
  ) {
    throw new Error(`The Entry carries no English "${slug}" Value`);
  }
  return String(value.content.en);
}

describe('the path docs/getting-started.md leads', function () {
  const markdown = Fs.readFileSync(page, 'utf8');
  const files = filesOf(markdown);

  it('shows a code block for every file the path writes', function () {
    // A block the page loses, renames or stops naming takes the reader's
    // path with it, so the list is stated here rather than discovered
    expect([...files.keys()]).toEqual(expectedFiles);

    const sources = [...files.values()].join('\n');
    expect(sources.split(exampleProjectId).length - 1).toBe(1);
    expect(sources.split(exampleRemoteUrl).length - 1).toBe(1);
  });

  it('shows TypeScript and JavaScript that parses', function () {
    for (const name of ['elek.config.ts', 'src/content.config.ts']) {
      expectTranspiles(files.get(name) ?? '', name);
    }
    expectTranspiles(files.get('astro.config.mjs') ?? '', 'astro.config.mjs');
  });

  it('shows a pipeline file a runner can read', async function () {
    // Parsed with the YAML parser prettier carries, so an indentation no
    // pipeline would read fails here rather than in the reader's repository
    const workflow = files.get('.github/workflows/build.yml') ?? '';

    await expect(
      prettier.format(workflow, { parser: 'yaml' })
    ).resolves.toBeTypeOf('string');
  });

  it('reads back the slugs it tells the reader to type', function () {
    // The reader types these into elek.io Desktop and the blocks below read
    // them, so a table naming other slugs leaves their build with no
    // Collection and no Value
    const whatToType = new Map(
      tableUnder(markdown, ['Field', 'What to type']).map(
        ([field = '', value = '']) => [field, value]
      )
    );
    const fieldSlugs = tableUnder(markdown, [
      'Label',
      'Type',
      'Slug',
      'Required',
    ]).map(([, , slug = '']) => slug);

    expect(files.get('src/content.config.ts') ?? '').toContain(
      `'${whatToType.get('Collection slug')}'`
    );
    expect(fieldSlugs).not.toHaveLength(0);
    for (const slug of fieldSlugs) {
      expect(files.get('src/pages/index.astro') ?? '').toContain(`['${slug}']`);
    }
  });

  it('declares a config the Astro entry takes', function () {
    // The page's own declaration, read by the entry a reader installs, so a
    // key it renames fails here with the message the reader would get
    expect(() =>
      defineElekConfig({
        projects: {
          website: { id: exampleProjectId, remoteUrl: exampleRemoteUrl },
        },
      })
    ).not.toThrow();
  });

  it('stands under "Start here" in the documentation index', function () {
    const index = Fs.readFileSync('docs/index.md', 'utf8');
    const startHere = /^## Start here$([\S\s]*?)^## /m.exec(index)?.[1] ?? '';

    expect(startHere).toContain('](./getting-started.md)');
  });

  it('leads from its last step to the site contract', function () {
    const next =
      /^## Where to go next$([\S\s]*?)^## /m.exec(markdown)?.[1] ?? '';

    expect(next).toContain('](./usage.md#building-on-the-sites-own-contract)');
  });

  it('puts the read token into no address, file or log it shows', function () {
    // Core hands the token to git per invocation, so a page that wrote it
    // into an address would teach the reader to commit a credential
    const inAnAddress = /https?:\/\/[^\s"'`)]*(?:TOKEN|token)[^\s"'`)]*@/g;

    expect(markdown.match(inAnAddress)).toBeNull();

    for (const line of markdown.split('\n')) {
      if (!line.includes(tokenVariable)) continue;
      // The pipeline's secret store is the one place the page names it as a
      // value, so no other line may put it in a file or print it
      if (line.includes('${{ secrets.')) continue;

      expect(line).not.toMatch(/\b(?:echo|printenv|console\.log)\b/);
      for (const file of files.keys()) {
        expect(line).not.toContain(file);
      }
    }
  });

  it('says where the read token belongs where it introduces it', function () {
    const advice =
      markdown
        .split('\n')
        .find(
          (line) => line.startsWith('- ') && line.includes('secret store')
        ) ?? '';

    expect(advice).not.toBe('');
    expect(advice).toContain('Never write it into the address');
    expect(advice).toContain('any other file');
    expect(advice).toContain('never print it into the build output');
  });

  describe('the site it builds', function () {
    let root: string;
    let seed: Awaited<ReturnType<typeof seedRemoteWithRelease>>;

    beforeAll(async function () {
      seed = await seedRemoteWithRelease();
      root = await writeProject({
        files,
        projectId: seed.projectId,
        remoteUrl: await remoteOutsideTheDataDir(seed.remotePath),
      });
    });

    it('builds from the Release the remote holds', async function () {
      await build({ root, logLevel: 'error' });

      const entry = await core.entries.read({
        projectId: seed.projectId,
        collectionId: seed.collectionId,
        id: seed.entryId,
      });
      const html = await Fs.readFile(
        Path.join(root, 'dist', 'index.html'),
        'utf8'
      );

      expect(html).toContain(`<h2>${textOf(entry, 'product-name')}</h2>`);
      // The Asset the Entry references, resolved through the Assets
      // collection and optimized by astro:assets
      expect(html).toMatch(
        new RegExp(`src="/_astro/${seed.assetSlug}\\.[^"]+\\.webp"`)
      );
      expect(html).toContain('A 150x150 image of the text');
    });

    it('writes the binaries the page keeps out of the repository', async function () {
      const image = Path.join(
        root,
        'src/elek/website/images',
        `${seed.assetSlug}.${seed.assetExtension}`
      );
      expect(await Fs.pathExists(image)).toBe(true);

      // Every path the build wrote is covered by the page's .gitignore block,
      // whose entries are the only ones the integration needs
      const ignored = (files.get('.gitignore') ?? '')
        .split('\n')
        .filter((line) => line !== '' && !line.startsWith('#'));
      const written = Path.relative(root, image).replaceAll('\\', '/');

      expect(ignored.some((entry) => written.startsWith(entry))).toBe(true);
    });
  });

  it('refuses the build while the Project has no Release', async function () {
    // What the reader hits before the Release step, which the page warns
    // about where it tells them to publish
    const project = await createLocalRemoteRepository();
    const root = await writeProject({
      files,
      projectId: project.id,
      remoteUrl: await remoteOutsideTheDataDir(
        Path.join(core.util.pathTo.tmp, project.id)
      ),
    });

    // The words the page quotes, so a page quoting a refusal Core does not
    // word fails here rather than leaving the reader to match it
    await expect(build({ root, logLevel: 'error' })).rejects.toThrow(
      quotedRefusal(markdown)
    );
  });

  it('builds the drafts of a working copy while the channel names them', async function () {
    // The step that shows the reader their content on their own machine,
    // where the working copy elek.io Desktop keeps holds drafts alone
    const seed = await seedRemoteWithRelease();
    const remoteUrl = await remoteOutsideTheDataDir(seed.remotePath);
    await core.projects.clone({ url: remoteUrl });
    const root = await writeProject({
      files,
      projectId: seed.projectId,
      remoteUrl,
    });

    const [variable, channel] = devEnvironmentOf(markdown);
    vi.stubEnv(variable, channel);
    let logged: string[] = [];
    try {
      logged = await buildAndCaptureLog(root);
    } finally {
      vi.stubEnv(variable, undefined);
    }

    const html = await Fs.readFile(
      Path.join(root, 'dist', 'index.html'),
      'utf8'
    );
    const project = await core.projects.read({ id: seed.projectId });
    const entry = await core.entries.read({
      projectId: seed.projectId,
      collectionId: seed.collectionId,
      id: seed.entryId,
    });

    expect(html).toContain(`<h2>${textOf(entry, 'product-name')}</h2>`);
    // The line the page quotes as what the reader sees, against the one the
    // build just wrote, so a page quoting words no loader says fails here
    expect(logged).toContainEqual(
      expect.stringContaining(
        quotedLoaderLine(markdown, {
          name: project.name,
          version: project.version,
          dataDir: core.options.dataDir,
        })
      )
    );
  });
});
