import Fs from 'fs-extra';
import Path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  contractSchema,
  CONTRACT_FILE_NAME,
  exportContractSchema,
} from '../schema/index.js';
import core, { CoreError, uuid, type Collection } from '../test/setup.js';
import {
  createCollection,
  createComponent,
  createProject,
  createRefCollection,
  expectCoreError,
} from '../test/util.js';
import { exportContractAction } from './exportContractAction.js';
import { getCore } from './util.js';

/**
 * Exercises exportContractAction in process. The CLI Core of this worker
 * resolves its data directory from the worker's ELEK_IO_DATA_DIR, so the
 * shared test Core's Projects are the ones it reads. Error presentation and
 * the exit code live in the binary entry, covered by index.cli.test.ts.
 */
describe('exportContractAction', function () {
  let projectId = '';
  let collection: Collection;
  let outDir = '';

  beforeAll(async function () {
    getCore();
    const project = await createProject();
    projectId = project.id;
    collection = await createCollection(projectId);
    await createComponent(projectId);
    outDir = Path.join(core.options.dataDir, 'theme');
    await Fs.ensureDir(outDir);
  });

  /** The Contract the command wrote, parsed as a consumer would read it */
  async function written(directory = outDir) {
    return contractSchema.parse(
      await Fs.readJson(Path.join(directory, CONTRACT_FILE_NAME))
    );
  }

  it('writes the Contract of a Project under the given name and version', async function () {
    await exportContractAction({
      project: projectId,
      outDir,
      name: '@acme/dealer-site',
      version: '1.0.0',
      destinationType: 'website',
    });

    const contract = await written();
    expect(contract.name).toEqual('@acme/dealer-site');
    expect(contract.version).toEqual('1.0.0');
    expect(contract.destinationType).toEqual('website');
    expect(contract.author).toBeNull();
    expect(contract.description).toBeNull();
    expect(contract.collections.map(({ id }) => id)).toEqual([collection.id]);
    expect(contract.components).toHaveLength(1);
  });

  it('creates the directory it writes into', async function () {
    const fresh = Path.join(core.options.dataDir, 'fresh-theme');

    await exportContractAction({
      project: projectId,
      outDir: fresh,
      name: '@acme/fresh-site',
      version: '1.0.0',
      destinationType: 'website',
    });

    expect((await written(fresh)).name).toEqual('@acme/fresh-site');
  });

  it('keeps the name of the Contract already there', async function () {
    await exportImpliedRerun();

    const contract = await written();
    expect(contract.name).toEqual('@acme/dealer-site');
    expect(contract.version).toEqual('1.0.0');
    expect(contract.destinationType).toEqual('website');
  });

  it('needs a Destination type on a first run', async function () {
    const first = Path.join(core.options.dataDir, 'first-typed-theme');

    await expectCoreError(
      exportContractAction({
        project: projectId,
        outDir: first,
        name: '@acme/dealer-site',
        version: '1.0.0',
      }),
      'BadRequest',
      'Pass --destination-type.'
    );

    expect(await Fs.pathExists(Path.join(first, CONTRACT_FILE_NAME))).toEqual(
      false
    );
  });

  it('keeps each part of the author and each language of the description', async function () {
    await exportContractAction({
      project: projectId,
      outDir,
      version: '1.0.0',
      authorName: 'Agentur Pagelkau',
      authorEmail: 'hallo@pagelkau.example',
      description: 'A site for car dealers',
      descriptionLanguage: 'en',
    });

    // A run that names one part takes the rest from the file, and one that
    // names one language keeps the others
    await exportContractAction({
      project: projectId,
      outDir,
      version: '1.0.0',
      authorUrl: 'https://pagelkau.example',
      description: 'Eine Haendlerseite',
      descriptionLanguage: 'de',
    });

    const contract = await written();
    expect(contract.author).toEqual({
      name: 'Agentur Pagelkau',
      email: 'hallo@pagelkau.example',
      url: 'https://pagelkau.example',
    });
    expect(contract.description).toEqual({
      en: 'A site for car dealers',
      de: 'Eine Haendlerseite',
    });

    // A null the theme's author writes into the file is kept, which is the
    // one way to clear either
    await Fs.outputJson(Path.join(outDir, CONTRACT_FILE_NAME), {
      ...(await written()),
      author: null,
      description: null,
    });
    await exportImpliedRerun();
    expect((await written()).author).toBeNull();
    expect((await written()).description).toBeNull();
  });

  it('takes the version from every run, never from the file', function () {
    // A Project never rewrites the copy of a version it keeps, so a changed
    // Contract under the version already there would never reach it
    expect(
      exportContractSchema.safeParse({ project: projectId, outDir }).success
    ).toEqual(false);
  });

  it('follows the Project when it is run again', async function () {
    const added = await createRefCollection(projectId);

    await exportImpliedRerun();

    expect(
      (await written()).collections.map(({ id }) => id).toSorted()
    ).toEqual([collection.id, added.id].toSorted());

    await core.collections.delete({ projectId, id: added.id });
  });

  it('takes a new name and a new version over the ones already there', async function () {
    await exportContractAction({
      project: projectId,
      outDir,
      name: '@acme/renamed-site',
      version: '2.0.0',
    });

    const contract = await written();
    expect(contract.name).toEqual('@acme/renamed-site');
    expect(contract.version).toEqual('2.0.0');

    await exportContractAction({
      project: projectId,
      outDir,
      name: '@acme/dealer-site',
      version: '1.0.0',
    });
  });

  it('takes a new version alone and keeps the name', async function () {
    await exportContractAction({
      project: projectId,
      outDir,
      version: '1.1.0',
    });

    const contract = await written();
    expect(contract.name).toEqual('@acme/dealer-site');
    expect(contract.version).toEqual('1.1.0');

    await exportContractAction({
      project: projectId,
      outDir,
      version: '1.0.0',
    });
  });

  it('needs a name on a first run', async function () {
    const first = Path.join(core.options.dataDir, 'first-theme');

    await expectCoreError(
      exportContractAction({
        project: projectId,
        outDir: first,
        version: '1.0.0',
        destinationType: 'website',
      }),
      'BadRequest',
      `There is no ${CONTRACT_FILE_NAME} at "${Path.join(first, CONTRACT_FILE_NAME)}" to take a name from. Pass --name.`
    );

    expect(await Fs.pathExists(Path.join(first, CONTRACT_FILE_NAME))).toEqual(
      false
    );
  });

  it('takes a Contract written before the three keys, keeping its name', async function () {
    const before = Path.join(core.options.dataDir, 'before-theme');
    const {
      destinationType: _destinationType,
      author: _author,
      description: _description,
      ...stated
    } = await written();
    await Fs.outputJson(Path.join(before, CONTRACT_FILE_NAME), stated);

    await expectCoreError(
      exportContractAction({
        project: projectId,
        outDir: before,
        version: '2.0.0',
      }),
      'BadRequest',
      'Pass --destination-type.'
    );
    await exportContractAction({
      project: projectId,
      outDir: before,
      version: '2.0.0',
      destinationType: 'website',
    });

    const contract = await written(before);
    expect(contract.name).toEqual(stated.name);
    expect(contract.destinationType).toEqual('website');
    expect(contract.author).toBeNull();
    expect(contract.description).toBeNull();
  });

  it('names every value a first run leaves unstated, in one refusal', async function () {
    const several = Path.join(core.options.dataDir, 'several-theme');

    const error = await exportContractAction({
      project: projectId,
      outDir: several,
      version: '1.0.0',
      authorEmail: 'hallo@pagelkau.example',
      description: 'A site for car dealers',
    }).then(
      () => undefined,
      (caught: unknown) => caught
    );

    // One run, every mistake of it, so the theme's author edits once
    expect(error).toBeInstanceOf(CoreError);
    const message = error instanceof CoreError ? error.message : '';
    expect(message).toContain(
      `There is no ${CONTRACT_FILE_NAME} at "${Path.join(several, CONTRACT_FILE_NAME)}" to take a name and a Destination type from.`
    );
    expect(message).toContain(
      'An author gives a name beside its email address or its link.'
    );
    expect(message).toContain(
      'A description needs the language it is written in.'
    );
    expect(message).toContain(
      'Pass --name, --destination-type, --author-name and --description-language.'
    );
    expect(await Fs.pathExists(Path.join(several, CONTRACT_FILE_NAME))).toEqual(
      false
    );
  });

  it('names the file in front of the person as one that is there', async function () {
    const there = Path.join(core.options.dataDir, 'there-theme');
    const {
      destinationType: _destinationType,
      author: _author,
      description: _description,
      ...stated
    } = await written();
    await Fs.outputJson(Path.join(there, CONTRACT_FILE_NAME), stated);

    await expectCoreError(
      exportContractAction({
        project: projectId,
        outDir: there,
        version: '2.0.0',
      }),
      'BadRequest',
      `The ${CONTRACT_FILE_NAME} at "${Path.join(there, CONTRACT_FILE_NAME)}" states no Destination type. Pass --destination-type.`
    );
  });

  it('names the key of a file it cannot read, and keeps the file', async function () {
    const refused = Path.join(core.options.dataDir, 'refused-theme');
    const filePath = Path.join(refused, CONTRACT_FILE_NAME);
    const stated = {
      ...(await written()),
      author: {
        name: 'Agentur Pagelkau',
        email: 'hallo(at)pagelkau.example',
        url: null,
      },
    };
    await Fs.outputJson(filePath, stated);

    await expectCoreError(
      exportContractAction({
        project: projectId,
        outDir: refused,
        version: '2.0.0',
        destinationType: 'website',
      }),
      'BadRequest',
      `The ${CONTRACT_FILE_NAME} at "${filePath}" states "author" in a shape Core does not read.`
    );

    expect(await Fs.readJson(filePath)).toEqual(stated);
  });

  it('names a Destination type it cannot read by its key', async function () {
    const unknown = Path.join(core.options.dataDir, 'unknown-type-theme');
    const filePath = Path.join(unknown, CONTRACT_FILE_NAME);
    await Fs.outputJson(filePath, {
      ...(await written()),
      destinationType: 'ftp',
    });

    await expectCoreError(
      exportContractAction({
        project: projectId,
        outDir: unknown,
        version: '2.0.0',
      }),
      'BadRequest',
      `states "destinationType" in a shape Core does not read.`
    );
  });

  it('refuses a file that does not parse as JSON at all', async function () {
    const broken = Path.join(core.options.dataDir, 'broken-json-theme');
    await Fs.outputFile(Path.join(broken, CONTRACT_FILE_NAME), '{ "name": ');

    await expectCoreError(
      exportContractAction({
        project: projectId,
        outDir: broken,
        version: '1.0.0',
        destinationType: 'website',
      }),
      'BadRequest',
      'carries no Contract name and version.'
    );
  });

  it('names an author with no name, and one with no contact', async function () {
    const authorless = Path.join(core.options.dataDir, 'authorless-theme');
    const args = {
      project: projectId,
      outDir: authorless,
      version: '1.0.0',
      name: '@acme/dealer-site',
      destinationType: 'website',
    } as const;

    await expectCoreError(
      exportContractAction({
        ...args,
        authorEmail: 'hallo@pagelkau.example',
      }),
      'BadRequest',
      'An author gives a name beside its email address or its link. Pass --author-name.'
    );
    await expectCoreError(
      exportContractAction({ ...args, authorUrl: 'https://pagelkau.example' }),
      'BadRequest',
      'An author gives a name beside its email address or its link. Pass --author-name.'
    );
    await expectCoreError(
      exportContractAction({ ...args, authorName: 'Agentur Pagelkau' }),
      'BadRequest',
      'An author gives an email address, a link, or both. Pass --author-email or --author-url.'
    );

    expect(
      await Fs.pathExists(Path.join(authorless, CONTRACT_FILE_NAME))
    ).toEqual(false);
  });

  it('names a description with no language, and a language with no text', async function () {
    const half = Path.join(core.options.dataDir, 'half-description-theme');
    const args = {
      project: projectId,
      outDir: half,
      version: '1.0.0',
      name: '@acme/dealer-site',
      destinationType: 'website',
    } as const;

    await expectCoreError(
      exportContractAction({ ...args, description: 'A site for car dealers' }),
      'BadRequest',
      'A description needs the language it is written in. Pass --description-language.'
    );
    await expectCoreError(
      exportContractAction({ ...args, descriptionLanguage: 'en' }),
      'BadRequest',
      'A description language needs the text it belongs to. Pass --description.'
    );

    expect(await Fs.pathExists(Path.join(half, CONTRACT_FILE_NAME))).toEqual(
      false
    );
  });

  it('refuses to overwrite a file that is no Contract', async function () {
    const foreign = Path.join(core.options.dataDir, 'foreign-theme');
    await Fs.outputFile(
      Path.join(foreign, CONTRACT_FILE_NAME),
      '{ "something": "else" }'
    );

    const error = await exportContractAction({
      project: projectId,
      outDir: foreign,
      version: '1.0.0',
    }).then(
      () => undefined,
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.message).toContain(
      'carries no Contract name and version.'
    );
    // Passing a name does not get past this, because the file is read
    // before it is, so the message does not offer one
    expect(error instanceof CoreError && error.message).not.toContain('--name');
    expect(
      await Fs.readFile(Path.join(foreign, CONTRACT_FILE_NAME), 'utf8')
    ).toEqual('{ "something": "else" }');
    await expectCoreError(
      exportContractAction({
        project: projectId,
        outDir: foreign,
        name: '@acme/foreign-site',
        version: '1.0.0',
      }),
      'BadRequest',
      'carries no Contract name and version.'
    );
  });

  it("writes the path to the terminal and keeps it out of Core's log", async function () {
    const logged = vi.spyOn(getCore().logger, 'info');
    const printed = vi
      .spyOn(console, 'log')
      .mockImplementation(() => undefined);
    let terminal = '';
    let logFile = '';

    try {
      await exportContractAction({
        project: projectId,
        outDir,
        name: '@acme/dealer-site',
        version: '1.0.0',
        authorName: 'Hannah Vogel',
        authorEmail: 'hannah@pagelkau.example',
        authorUrl: 'https://pagelkau.example/hannah',
        description: 'What the agency wrote about itself',
        descriptionLanguage: 'en',
      });
    } finally {
      // Read before restoring, which drops what the spy recorded
      terminal = JSON.stringify(printed.mock.calls);
      logFile = JSON.stringify(logged.mock.calls);
      printed.mockRestore();
      logged.mockRestore();
    }

    expect(terminal).toContain(CONTRACT_FILE_NAME);
    expect(logFile).toContain(projectId);
    expect(logFile).not.toContain('@acme/dealer-site');
    expect(logFile).not.toContain(outDir);
    for (const stated of [
      'Hannah Vogel',
      'hannah@pagelkau.example',
      'https://pagelkau.example/hannah',
      'What the agency wrote about itself',
    ]) {
      expect(logFile).not.toContain(stated);
    }
  });

  it('refuses a Project it cannot read, leaving the Contract as it was', async function () {
    const before = await Fs.readFile(
      Path.join(outDir, CONTRACT_FILE_NAME),
      'utf8'
    );

    await expectCoreError(
      exportContractAction({
        project: uuid(),
        outDir,
        name: '@acme/dealer-site',
        version: '1.0.0',
      }),
      'NotFound'
    );

    expect(
      await Fs.readFile(Path.join(outDir, CONTRACT_FILE_NAME), 'utf8')
    ).toEqual(before);
  });

  /** A rerun the way the command runs it with neither option given */
  async function exportImpliedRerun() {
    await exportContractAction({
      project: projectId,
      outDir,
      version: '1.0.0',
    });
  }
});
