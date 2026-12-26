/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */

import { beforeAll, afterAll, expect } from 'vitest';
import { it } from 'vitest';
import { describe } from 'vitest';
import {
  contractSchema,
  type Asset,
  type Collection,
  type Contract,
  type Entry,
  type Project,
} from './index.node.js';
import fs from 'fs-extra';
import Path from 'node:path';
import Url from 'node:url';
import {
  createAsset,
  createCollection,
  createEntry,
  createProject,
  execCommand,
  execGit,
  seedRemoteWithRelease,
} from './test/util.js';
import core from './test/setup.js';
import { cliRunDirName, currentRunId, freePort } from './test/worker.js';

/** The built binary, absolute so an invocation may run from another cwd */
const cliBinary = Path.resolve('dist/cli/index.cli.mjs');

// Everything the CLI writes lands under this run's own directory in the
// repository root, so two runs in one checkout never share an output path. It
// has to stay inside the checkout: the generated client imports
// @elek-io/core, which resolves only by Node self-reference from in there.
const runDir = Path.resolve(cliRunDirName(currentRunId()));

/** A path inside this run's CLI output directory */
function out(...segments: string[]): string {
  return Path.join(runDir, ...segments);
}

// The two invocations that pass no output directory run from here, so the
// default output directory the CLI documents resolves against a cwd of
// their own rather than against the repository root.
const defaultCwd = out('default-cwd');

/** A path inside the default output directory of a run started in defaultCwd */
function defaultOut(...segments: string[]): string {
  return Path.join(defaultCwd, '.elek.io', ...segments);
}

/**
 * A theme as a bare repository holding one tagged version, built from a
 * directory `export:contract` wrote into
 */
async function bareThemeOf(themeDir: string): Promise<string> {
  const barePath = out(`${Path.basename(themeDir)}-bare.git`);
  await execGit(themeDir, ['init', '--quiet', '--initial-branch=main', '.']);
  await execGit(themeDir, ['config', 'user.name', 'Theme Author']);
  await execGit(themeDir, ['config', 'user.email', 'author@theme.test']);
  await execGit(themeDir, ['add', '--all']);
  await execGit(themeDir, ['commit', '--quiet', '--message=Release v1.0.0']);
  await execGit(themeDir, ['tag', '--annotate', 'v1.0.0', '--message=v1.0.0']);
  await execGit(themeDir, ['clone', '--quiet', '--bare', themeDir, barePath]);
  return barePath;
}

/** Releases another version of a theme into the bare repository behind it */
async function releaseThemeVersion(
  themeDir: string,
  barePath: string,
  tag: string
): Promise<void> {
  await execGit(themeDir, ['add', '--all']);
  await execGit(themeDir, [
    'commit',
    '--quiet',
    '--allow-empty',
    `--message=Release ${tag}`,
  ]);
  await execGit(themeDir, ['tag', '--annotate', tag, `--message=${tag}`]);
  await execGit(themeDir, ['push', '--quiet', barePath, 'main', '--tags']);
}

describe('CLI', function () {
  let project1: Project & { destroy: () => Promise<void> };
  let project2: Project & { destroy: () => Promise<void> };
  let asset: Asset;
  let collection: Collection;
  let entry: Entry;
  /**
   * Obtained rather than derived, so another run's API cannot hold it, and
   * taken immediately before the start rather than here, so nothing can take
   * it while the tests above run
   */
  let apiPort: number;

  beforeAll(async function () {
    await fs.ensureDir(defaultCwd);
    project1 = await createProject();
    project2 = await createProject();
    asset = await createAsset(project1.id);
    collection = await createCollection(project1.id);
    entry = await createEntry(project1.id, collection.id, asset.id);
  });

  afterAll(async function () {
    await core.api.stop();
    await project1.destroy();
    await project2.destroy();
  });

  it('should start the built binary the way a consumer install does', async function () {
    // Every other test here inherits the NODE_PATH vitest gives its workers,
    // which ends in pnpm's hidden hoist store and resolves packages a consumer
    // never sees. Stripping it is what `elek` gets from a plain shell, and it
    // is what catches a bundler leaking into dist/cli: rolldown's native
    // binding cannot be bundled, so the binary dies before commander runs.
    const env = { ...process.env };
    delete env['NODE_PATH'];

    const { stdout } = await execCommand({
      command: 'node',
      args: [cliBinary, '--help'],
      options: { env },
    });

    expect(stdout).toContain('CLI for elek.io');
  });

  it('should reach the compiler through a lazy import only', async function () {
    // Stripping NODE_PATH above catches a bundled tsdown, because the native
    // binding it pulls cannot be bundled. It cannot catch a tsdown that is
    // only imported, since tsdown externalizes a peer and the import then
    // resolves from the repository's own node_modules either way.
    //
    // A consumer has not installed the optional peer, so a static import of
    // it kills every command before commander runs. Reading the built bundle
    // is what catches that.
    // @see ../contributing/peer-dependencies.md
    const bundle = await fs.readFile(cliBinary, 'utf-8');

    expect(bundle).not.toMatch(/^import[^;\n]*from\s*['"]tsdown['"]/m);
    expect(bundle).toMatch(/await import\(\s*['"]tsdown['"]\s*\)/);
  });

  it('should be able to generate the TS API Client with default options', async function () {
    // No outDir, so this proves the documented default output directory
    // resolved against the cwd the CLI was started in
    await execCommand({
      command: 'node',
      args: [cliBinary, 'generate:client'],
      options: { cwd: defaultCwd },
    });

    expect(await fs.exists(defaultOut('client.ts'))).toBe(true);
  });

  it('should be able to generate & compile the API Client as JavaScript, ESM and target ES2020', async function () {
    const { stdout, stderr } = await execCommand({
      command: 'node',
      args: [cliBinary, 'generate:client', runDir, 'js', 'esm', 'es2020'],
    });

    expect(await fs.exists(out('client.js'))).toBe(true);
    // The compiler warns about an option it has deprecated, and a consumer
    // reads that warning as something they did
    expect(`${stdout}${stderr}`).not.toMatch(/deprecated/i);
  });

  it('should be able to generate & compile the types as JavaScript', async function () {
    const { stdout, stderr } = await execCommand({
      command: 'node',
      args: [cliBinary, 'generate:types', out('types-out'), 'js'],
    });

    const files = await fs.readdir(out('types-out'));
    expect(files.some((file) => file.endsWith('.js'))).toBe(true);
    expect(`${stdout}${stderr}`).not.toMatch(/deprecated/i);
  });

  it('should generate types as JavaScript when there are no Projects', async function () {
    // An isolated data directory holds no Projects, so no types file is
    // written and there is nothing to compile. The compiler rejects an empty
    // entry list with "No input files", so the step has to be skipped rather
    // than called with nothing, matching how the `ts` language already behaves.
    await execCommand({
      command: 'node',
      args: [
        cliBinary,
        '--data-dir',
        out('no-projects-data-dir'),
        'generate:types',
        out('no-projects-out'),
        'js',
      ],
    });

    expect(await fs.readdir(out('no-projects-out'))).toEqual([]);
  });

  it('should be able to request a list of entries', async function () {
    apiPort = await freePort();
    await core.api.start(apiPort);

    // Imported through its URL because it is generated while this file runs,
    // into a directory named for this run, so neither the module nor its
    // specifier exists when the file is compiled
    const { apiClient } = await import(
      Url.pathToFileURL(out('client.js')).href
    );
    const client = apiClient({
      baseUrl: `http://localhost:${apiPort}`,
      apiKey: 'abc123',
    });

    const entriesOfProject1 =
      await client.content.v1.projects[project1.id].collections[
        collection.slug.plural
      ].entries.list();

    expect(entriesOfProject1.list.length).toEqual(1);
    expect(entriesOfProject1.list[0].id).toEqual(entry.id);
  });

  it('should be able to export all Projects nested into projects.json', async function () {
    // No outDir either, the same documented default from the same cwd
    await execCommand({
      command: 'node',
      args: [cliBinary, 'export'],
      options: { cwd: defaultCwd },
    });

    expect(await fs.exists(defaultOut('projects.json'))).toBe(true);
  });

  it('should be able to use the exported nested projects.json file', async function () {
    const projectsContent = await fs.readFile(
      defaultOut('projects.json'),
      'utf-8'
    );
    const projects = JSON.parse(projectsContent);

    expect(
      projects[project1.id].collections[collection.slug.plural].entries[
        entry.id
      ].id
    ).toEqual(entry.id);
    expect(projects[project2.id].id).toEqual(project2.id);
  });

  it('should include assets in the nested all-projects export', async function () {
    const projectsContent = await fs.readFile(
      defaultOut('projects.json'),
      'utf-8'
    );
    const projects = JSON.parse(projectsContent);

    expect(projects[project1.id].assets[asset.id].id).toEqual(asset.id);
    expect(Object.keys(projects[project2.id].assets).length).toEqual(0);
    expect(Object.keys(projects[project2.id].collections).length).toEqual(0);
  });

  it('should be able to export one Project to project-${id}.json', async function () {
    await execCommand({
      command: 'node',
      args: [cliBinary, 'export', runDir, project1.id],
    });

    expect(await fs.exists(out(`project-${project1.id}.json`))).toBe(true);
  });

  it('should be able to use the exported nested project-${id}.json file', async function () {
    const projectsContent = await fs.readFile(
      out(`project-${project1.id}.json`),
      'utf-8'
    );
    const projects = JSON.parse(projectsContent);

    expect(
      projects.collections[collection.slug.plural].entries[entry.id].id
    ).toEqual(entry.id);
    expect(projects[project2.id]).toEqual(undefined);
  });

  it('should include assets in the nested single-project export', async function () {
    const projectContent = await fs.readFile(
      out(`project-${project1.id}.json`),
      'utf-8'
    );
    const project = JSON.parse(projectContent);

    expect(project.assets[asset.id].id).toEqual(asset.id);
  });

  it('should be able to export multiple Projects to separate project-${id}/project.json files', async function () {
    await execCommand({
      command: 'node',
      args: [
        cliBinary,
        'export',
        runDir,
        `${project1.id},${project2.id}`,
        'separate',
      ],
    });

    expect(await fs.exists(out(`project-${project1.id}/project.json`))).toBe(
      true
    );
    expect(
      await fs.exists(out(`project-${project1.id}/assets/assets.json`))
    ).toBe(true);
    expect(
      await fs.exists(
        out(`project-${project1.id}/collections/collections.json`)
      )
    ).toBe(true);
    expect(await fs.exists(out(`project-${project2.id}/project.json`))).toBe(
      true
    );
  });

  it('should be able to use the exported separate project-${id}/project.json files', async function () {
    const project1Content = await fs.readFile(
      out(`project-${project1.id}/project.json`),
      'utf-8'
    );
    const project1Json = JSON.parse(project1Content);

    const project2Content = await fs.readFile(
      out(`project-${project2.id}/project.json`),
      'utf-8'
    );
    const project2Json = JSON.parse(project2Content);

    expect(project1Json.id).toEqual(project1.id);
    expect(project2Json.id).toEqual(project2.id);
  });

  it('should include collection subdirectory files in the separate export', async function () {
    expect(
      await fs.exists(
        out(`project-${project1.id}/collections/products/collection.json`)
      )
    ).toBe(true);
    expect(
      await fs.exists(
        out(`project-${project1.id}/collections/products/entries.json`)
      )
    ).toBe(true);
  });

  it('should copy asset binary files in the separate export', async function () {
    expect(
      await fs.exists(out(`project-${project1.id}/assets/${asset.slug}.png`))
    ).toBe(true);
  });

  it('should be able to use the exported separate assets.json file', async function () {
    const assetsContent = await fs.readFile(
      out(`project-${project1.id}/assets/assets.json`),
      'utf-8'
    );
    const assets = JSON.parse(assetsContent);

    expect(Array.isArray(assets)).toBe(true);
    expect(assets.length).toEqual(1);
    expect(assets[0].id).toEqual(asset.id);
  });

  it('should be able to use the exported separate collections.json file', async function () {
    const collectionsContent = await fs.readFile(
      out(`project-${project1.id}/collections/collections.json`),
      'utf-8'
    );
    const collections = JSON.parse(collectionsContent);

    expect(Array.isArray(collections)).toBe(true);
    expect(collections.length).toEqual(1);
    expect(collections[0].id).toEqual(collection.id);
  });

  it('should be able to use the exported separate entries.json file', async function () {
    const entriesContent = await fs.readFile(
      out(`project-${project1.id}/collections/products/entries.json`),
      'utf-8'
    );
    const entries = JSON.parse(entriesContent);

    expect(Array.isArray(entries)).toBe(true);
    expect(entries.length).toEqual(1);
    expect(entries[0].id).toEqual(entry.id);
  });

  it('should isolate the data directory via the --data-dir option', async function () {
    // The isolated directory holds no Projects, so the export is empty
    // even though this suite created Projects in the shared data directory
    await execCommand({
      command: 'node',
      args: [
        cliBinary,
        '--data-dir',
        out('data-dir-flag'),
        'export',
        out('data-dir-flag-out'),
      ],
    });

    const projectsContent = await fs.readFile(
      out('data-dir-flag-out/projects.json'),
      'utf-8'
    );
    expect(JSON.parse(projectsContent)).toEqual({});
    expect(await fs.exists(out('data-dir-flag/projects'))).toBe(true);
  });

  it('should fail loudly for an empty --data-dir instead of falling back', async function () {
    // The empty argument reaches commander verbatim, the way a script
    // passing an unset variable would. It must throw, not silently use
    // another directory.
    await expect(
      execCommand({
        command: 'node',
        args: [
          cliBinary,
          '--data-dir',
          '',
          'export',
          out('data-dir-empty-out'),
        ],
      })
    ).rejects.toThrow();

    expect(await fs.exists(out('data-dir-empty-out'))).toBe(false);
  });

  it('should isolate the data directory via the ELEK_IO_DATA_DIR environment variable', async function () {
    await execCommand({
      command: 'node',
      args: [cliBinary, 'export', out('data-dir-env-out')],
      options: {
        env: { ...process.env, ELEK_IO_DATA_DIR: out('data-dir-env') },
      },
    });

    const projectsContent = await fs.readFile(
      out('data-dir-env-out/projects.json'),
      'utf-8'
    );
    expect(JSON.parse(projectsContent)).toEqual({});
    expect(await fs.exists(out('data-dir-env/projects'))).toBe(true);
  });

  it('should provision a Project via the provision command', async function () {
    const seed = await seedRemoteWithRelease();

    await execCommand({
      command: 'node',
      args: [
        cliBinary,
        '--data-dir',
        out('provision-data-dir'),
        'provision',
        '--project',
        seed.projectId,
        '--url',
        seed.remotePath,
      ],
    });

    const projectFile = JSON.parse(
      await fs.readFile(
        out(`provision-data-dir/projects/${seed.projectId}/project.json`),
        'utf-8'
      )
    );
    expect(projectFile.version).toEqual(seed.releaseVersion);
    expect(
      await fs.exists(
        out(`provision-data-dir/projects/${seed.projectId}/.elek-provisioned`)
      )
    ).toBe(true);
  });

  it('should provision the channel given by ELEK_IO_CHANNEL via the provision command', async function () {
    const seed = await seedRemoteWithRelease();

    await execCommand({
      command: 'node',
      args: [
        cliBinary,
        '--data-dir',
        out('provision-ref-data-dir'),
        'provision',
        '--project',
        seed.projectId,
        '--url',
        seed.remotePath,
        '--ref',
        'release',
      ],
      options: {
        env: { ...process.env, ELEK_IO_CHANNEL: 'draft' },
      },
    });

    // The draft channel follows the draft branch
    const head = await fs.readFile(
      out(`provision-ref-data-dir/projects/${seed.projectId}/.git/HEAD`),
      'utf-8'
    );
    expect(head).toContain('refs/heads/draft');
  });

  it('should reject an exact version in ELEK_IO_CHANNEL', async function () {
    const seed = await seedRemoteWithRelease();

    await expect(
      execCommand({
        command: 'node',
        args: [
          cliBinary,
          '--data-dir',
          out('provision-channel-fail-data-dir'),
          'provision',
          '--project',
          seed.projectId,
          '--url',
          seed.remotePath,
        ],
        options: {
          env: { ...process.env, ELEK_IO_CHANNEL: seed.releaseVersion },
        },
      })
    ).rejects.toThrow();
  });

  it('should fail loudly when the provision ref does not exist', async function () {
    const seed = await seedRemoteWithRelease();

    await expect(
      execCommand({
        command: 'node',
        args: [
          cliBinary,
          '--data-dir',
          out('provision-fail-data-dir'),
          'provision',
          '--project',
          seed.projectId,
          '--url',
          seed.remotePath,
          '--ref',
          '9.9.9',
        ],
      })
    ).rejects.toThrow();
  });

  it("should write a theme's Contract via the export:contract command", async function () {
    const themeDir = out('contract-theme');

    await execCommand({
      command: 'node',
      args: [
        cliBinary,
        'export:contract',
        themeDir,
        '--project',
        project1.id,
        '--name',
        '@acme/dealer-site',
        '--contract-version',
        '1.0.0',
        '--destination-type',
        'website',
      ],
    });

    const contract = JSON.parse(
      await fs.readFile(Path.join(themeDir, 'elek.contract.json'), 'utf-8')
    );
    expect(contract.name).toEqual('@acme/dealer-site');
    expect(contract.version).toEqual('1.0.0');
    expect(contract).not.toHaveProperty('languages');
    // The one Core version a Contract carries, at its top, which every
    // reader of it compares with its own
    expect(contract.coreVersion).toEqual(core.coreVersion);
    expect(Object.keys(contract)[0]).toEqual('coreVersion');
    expect(contract.collections[0]).not.toHaveProperty('coreVersion');
    expect(
      contract.collections.map((written: Collection) => written.id)
    ).toContain(collection.id);
  });

  it('should keep the name on a second export:contract run, and refuse one without --contract-version', async function () {
    const themeDir = out('contract-theme-again');
    const args = [
      cliBinary,
      'export:contract',
      themeDir,
      '--project',
      project1.id,
    ];

    await execCommand({
      command: 'node',
      args: [
        ...args,
        '--name',
        '@acme/dealer-site',
        '--contract-version',
        '2.3.4',
        '--destination-type',
        'website',
      ],
    });
    await expect(execCommand({ command: 'node', args })).rejects.toThrow(
      '--contract-version'
    );
    await execCommand({
      command: 'node',
      args: [...args, '--contract-version', '2.3.5'],
    });

    const contract = JSON.parse(
      await fs.readFile(Path.join(themeDir, 'elek.contract.json'), 'utf-8')
    );
    expect(contract.name).toEqual('@acme/dealer-site');
    expect(contract.version).toEqual('2.3.5');
  });

  it('should write the Destination type, the author and the description, and keep them on a rerun', async function () {
    const themeDir = out('contract-theme-author');
    const args = [
      cliBinary,
      'export:contract',
      themeDir,
      '--project',
      project1.id,
    ];
    // Parsed with Core's own schema, so a rerun writing a shape Core
    // refuses fails here rather than in the assertions below
    const written = async (): Promise<Contract> =>
      contractSchema.parse(
        JSON.parse(
          await fs.readFile(Path.join(themeDir, 'elek.contract.json'), 'utf-8')
        )
      );

    await execCommand({
      command: 'node',
      args: [
        ...args,
        '--name',
        '@acme/dealer-site',
        '--contract-version',
        '1.0.0',
        '--destination-type',
        'website',
        '--author-name',
        'Agentur Pagelkau',
        '--author-email',
        'hallo@pagelkau.example',
        '--author-url',
        'https://pagelkau.example',
        '--description',
        'A dealer site',
        '--description-language',
        'en',
      ],
    });
    const first = await written();

    // A rerun names the version alone and keeps every value the file states
    await execCommand({
      command: 'node',
      args: [...args, '--contract-version', '1.1.0'],
    });
    const again = await written();

    // A second language joins the one the file states
    await execCommand({
      command: 'node',
      args: [
        ...args,
        '--contract-version',
        '1.2.0',
        '--description',
        'Eine Haendlerseite',
        '--description-language',
        'de',
      ],
    });
    const both = await written();

    expect(first.destinationType).toEqual('website');
    expect(first.author).toEqual({
      name: 'Agentur Pagelkau',
      email: 'hallo@pagelkau.example',
      url: 'https://pagelkau.example',
    });
    expect(first.description).toEqual({ en: 'A dealer site' });
    expect(again.version).toEqual('1.1.0');
    expect(again.destinationType).toEqual('website');
    expect(again.author).toEqual(first.author);
    expect(again.description).toEqual(first.description);
    expect(both.description).toEqual({
      en: 'A dealer site',
      de: 'Eine Haendlerseite',
    });
  });

  it('should refuse a first export:contract run without a Destination type', async function () {
    await expect(
      execCommand({
        command: 'node',
        args: [
          cliBinary,
          'export:contract',
          out('contract-theme-no-type'),
          '--project',
          project1.id,
          '--name',
          '@acme/dealer-site',
          '--contract-version',
          '1.0.0',
        ],
      })
    ).rejects.toThrow('Pass --destination-type');
  });

  it('should refuse a description without its language, and a language without its text', async function () {
    const args = [
      cliBinary,
      'export:contract',
      out('contract-theme-half-description'),
      '--project',
      project1.id,
      '--name',
      '@acme/dealer-site',
      '--contract-version',
      '1.0.0',
      '--destination-type',
      'website',
    ];

    await expect(
      execCommand({
        command: 'node',
        args: [...args, '--description', 'A dealer site'],
      })
    ).rejects.toThrow('Pass --description-language');
    await expect(
      execCommand({
        command: 'node',
        args: [...args, '--description-language', 'en'],
      })
    ).rejects.toThrow('Pass --description');
  });

  it('should refuse an author Core cannot reach, and one with no name', async function () {
    const args = [
      cliBinary,
      'export:contract',
      out('contract-theme-bad-author'),
      '--project',
      project1.id,
      '--name',
      '@acme/dealer-site',
      '--contract-version',
      '1.0.0',
      '--destination-type',
      'website',
    ];

    await expect(
      execCommand({
        command: 'node',
        args: [...args, '--author-name', 'Agentur Pagelkau'],
      })
    ).rejects.toThrow(
      'An author gives an email address, a link, or both. Pass --author-email or --author-url.'
    );
    await expect(
      execCommand({
        command: 'node',
        args: [...args, '--author-email', 'hallo@pagelkau.example'],
      })
    ).rejects.toThrow(
      'An author gives a name beside its email address or its link. Pass --author-name.'
    );
  });

  it('should add a website via the website:add command', async function () {
    const themeDir = out('website-theme');
    await execCommand({
      command: 'node',
      args: [
        cliBinary,
        'export:contract',
        themeDir,
        '--project',
        project1.id,
        '--name',
        '@acme/website-site',
        '--contract-version',
        '1.0.0',
        '--destination-type',
        'website',
      ],
    });
    const themeUrl = await bareThemeOf(themeDir);

    await expect(
      execCommand({
        command: 'node',
        args: [
          cliBinary,
          'website:add',
          '--project',
          project1.id,
          '--name',
          'added.example',
          '--theme',
          themeUrl,
        ],
      })
    ).resolves.toBeDefined();

    const page = await core.destinations.list({
      projectId: project1.id,
      limit: 0,
    });
    expect(page.list.map((website) => website.name)).toContain('added.example');
  });

  it('should switch a website to a new theme version via the website:update command', async function () {
    const themeDir = out('website-update-theme');
    const contractArgs = [
      cliBinary,
      'export:contract',
      themeDir,
      '--project',
      project1.id,
    ];
    await execCommand({
      command: 'node',
      args: [
        ...contractArgs,
        '--name',
        '@acme/update-site',
        '--contract-version',
        '1.0.0',
        '--destination-type',
        'website',
      ],
    });
    const themeUrl = await bareThemeOf(themeDir);
    await execCommand({
      command: 'node',
      args: [
        cliBinary,
        'website:add',
        '--project',
        project1.id,
        '--name',
        'updated.example',
        '--theme',
        themeUrl,
      ],
    });
    // The theme tags its next version, which the Project knows nothing of
    await execCommand({
      command: 'node',
      args: [...contractArgs, '--contract-version', '1.1.0'],
    });
    await releaseThemeVersion(themeDir, themeUrl, 'v1.1.0');

    await expect(
      execCommand({
        command: 'node',
        args: [
          cliBinary,
          'website:update',
          '--project',
          project1.id,
          '--name',
          'updated.example',
        ],
      })
    ).resolves.toBeDefined();

    const page = await core.destinations.list({
      projectId: project1.id,
      limit: 0,
    });
    expect(
      page.list.find((website) => website.name === 'updated.example')?.contract
        .version
    ).toEqual('1.1.0');

    // The flag reaches the call: naming a version to replace while none
    // waits is refused rather than switching to the next one
    await execCommand({
      command: 'node',
      args: [...contractArgs, '--contract-version', '1.2.0'],
    });
    await releaseThemeVersion(themeDir, themeUrl, 'v1.2.0');
    await expect(
      execCommand({
        command: 'node',
        args: [
          cliBinary,
          'website:update',
          '--project',
          project1.id,
          '--name',
          'updated.example',
          '--replace-waiting',
          '1.1.5',
        ],
      })
    ).rejects.toThrow('No version waits');
  });

  it("should move a website to its theme's new address via the website:move command", async function () {
    const themeDir = out('website-move-theme');
    const movedDir = out('website-moved-theme');
    const contractArgs = (dir: string) => [
      cliBinary,
      'export:contract',
      dir,
      '--project',
      project1.id,
      '--name',
      '@acme/move-site',
      '--contract-version',
      '1.0.0',
      '--destination-type',
      'website',
    ];
    await execCommand({ command: 'node', args: contractArgs(themeDir) });
    const themeUrl = await bareThemeOf(themeDir);
    await execCommand({
      command: 'node',
      args: [
        cliBinary,
        'website:add',
        '--project',
        project1.id,
        '--name',
        'relocated.example',
        '--theme',
        themeUrl,
      ],
    });
    // The same Contract at the same version, in the repository the theme
    // moved to
    await execCommand({ command: 'node', args: contractArgs(movedDir) });
    const movedUrl = await bareThemeOf(movedDir);

    await expect(
      execCommand({
        command: 'node',
        args: [
          cliBinary,
          'website:move',
          '--project',
          project1.id,
          '--name',
          'relocated.example',
          '--theme',
          movedUrl,
        ],
      })
    ).resolves.toBeDefined();

    const page = await core.destinations.list({
      projectId: project1.id,
      limit: 0,
    });
    const website = page.list.find(
      (candidate) => candidate.name === 'relocated.example'
    );
    expect(website).toBeDefined();
    expect(
      (
        await core.contracts.read({
          projectId: project1.id,
          id: website?.contract.id ?? '',
        })
      ).origin.url
    ).toEqual(movedUrl);
  });

  it('should fail loudly when website:add gets an address with a credential', async function () {
    await expect(
      execCommand({
        command: 'node',
        args: [
          cliBinary,
          'website:add',
          '--project',
          project1.id,
          '--name',
          'refused.example',
          '--theme',
          'https://nils:ghp_secret@github.com/acme/site.git',
        ],
      })
    ).rejects.toThrow();
  });

  it('should import a Contract via the import:contract command, and export the same ids again', async function () {
    const themeDir = out('contract-theme-imported');
    const exportArgs = (dir: string, projectId: string) => [
      cliBinary,
      'export:contract',
      dir,
      '--project',
      projectId,
      '--name',
      '@acme/dealer-site',
      '--contract-version',
      '1.0.0',
      '--destination-type',
      'website',
    ];
    await execCommand({
      command: 'node',
      args: exportArgs(themeDir, project1.id),
    });

    const { stdout } = await execCommand({
      command: 'node',
      args: [
        cliBinary,
        'import:contract',
        themeDir,
        '--default-language',
        'en',
      ],
    });
    const imported = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec(
      stdout
    )?.[0];
    expect(imported).toBeDefined();
    expect(imported).not.toEqual(project1.id);
    const againDir = out('contract-theme-imported-again');
    await execCommand({
      command: 'node',
      args: exportArgs(againDir, imported ?? ''),
    });

    const idsOf = async (dir: string) => {
      const contract = JSON.parse(
        await fs.readFile(Path.join(dir, 'elek.contract.json'), 'utf-8')
      );
      // Sorted, because each Project lists its folders in its own order
      return {
        collections: contract.collections
          .map(({ id }: Collection) => id)
          .toSorted(),
        components: contract.components
          .map(({ id }: { id: string }) => id)
          .toSorted(),
      };
    };
    expect(await idsOf(againDir)).toEqual(await idsOf(themeDir));

    await core.projects.delete({ id: imported ?? '', force: true });
  });

  it('should refuse languages on export:contract, since a theme renders every language the Project holds', async function () {
    await expect(
      execCommand({
        command: 'node',
        args: [
          cliBinary,
          'export:contract',
          out('contract-theme-languages'),
          '--project',
          project1.id,
          '--name',
          '@acme/dealer-site',
          '--contract-version',
          '1.0.0',
          '--languages',
          'en',
        ],
      })
    ).rejects.toThrow(/unknown option '--languages'/);
  });

  it('should fail loudly when export:contract has no name and no version', async function () {
    await expect(
      execCommand({
        command: 'node',
        args: [
          cliBinary,
          'export:contract',
          out('contract-theme-first'),
          '--project',
          project1.id,
        ],
      })
    ).rejects.toThrow();
  });
});
