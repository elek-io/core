import { faker } from '@faker-js/faker';
import { exec as gitExec } from 'dugite';
import { execFile, type ExecFileOptions } from 'node:child_process';
import crypto from 'node:crypto';
import Fs from 'fs-extra';
import Os from 'node:os';
import Path from 'node:path';
import ts from 'typescript';
import type { RunnerTestCase } from 'vitest';
import { expect, onTestFinished, vi } from 'vitest';
import ElekIoCore, {
  disposeStepNames,
  logClosePartNames,
  type DisposeResult,
} from '../index.node.js';
import { CoreError } from '../util/shared.js';
import { finishesWithin } from '../util/teardown.js';
import { cleanupTimeoutMs } from './budgets.js';
import type {
  Asset,
  Collection,
  Component,
  ConstructorElekIoCoreProps,
  DeleteAssetProps,
  EntryFieldDefinition,
  MarkdownFeatures,
  Project,
  UpdateAssetProps,
  UpdateCollectionProps,
  UpdateComponentProps,
  UpdateProjectProps,
  Value,
} from './setup.js';
import core, {
  flattenFieldDefinitions,
  uuid,
  type ProjectSettings,
} from './setup.js';
import { removeTree } from './sweep.js';

function uniqueTmpPath(): string {
  return Path.join(Os.tmpdir(), `elek-io-core-test-${uuid()}`);
}

/**
 * Returns a unique directory path under the OS temp dir and registers its
 * removal with vitest, so a failing test cannot leak it. These directories
 * live outside the data directory that globalSetup cleans up.
 *
 * The removal retries, because a Core or a git process that wrote here may
 * still hold a file in it, see `removeTree`.
 */
export function tmpDirPath(): string {
  const dir = uniqueTmpPath();
  onTestFinished(async () => {
    await removeTree(dir);
  });
  return dir;
}

/**
 * Creates a Core instance on its own temporary data directory.
 * Disposal and directory removal are registered with vitest, so a failing
 * assertion cannot leak the directory or the logger's process handlers.
 *
 * A cleanup step that never finishes fails the test by name in seconds
 * rather than after the hook budget, see `cleanUpTmpCore`.
 */
export function createTmpCore(
  props?: Omit<NonNullable<ConstructorElekIoCoreProps>, 'dataDir'>
): { core: ElekIoCore; dataDir: string } {
  const dataDir = uniqueTmpPath();
  const tmpCore = new ElekIoCore({ ...props, dataDir });
  onTestFinished(() => cleanUpTmpCore(tmpCore, dataDir));
  return { core: tmpCore, dataDir };
}

/**
 * Disposes a test's Core, removes its data directory and throws naming every
 * step that never finished, and for the logger what its close waited for.
 *
 * `dispose()` bounds its own steps and names them, and the removal gets the
 * measured cleanup budget and `removeTree`'s retries, because something can
 * still hold a file in the directory the moment the logger closed. Exported,
 * and taking the removal, so a stalled step can be driven without failing
 * the test that drives it.
 *
 * @see ../../contributing/testing.md
 */
export async function cleanUpTmpCore(
  tmpCore: ElekIoCore,
  dataDir: string,
  remove: (path: string) => Promise<void> = removeTree
): Promise<void> {
  const { stalledSteps, loggerStall } = await tmpCore.dispose();
  // Spelled out, because this message is read rather than branched on
  const stalled = stalledSteps.map((step) => disposeStepNames[step]);
  if ((await finishesWithin(remove(dataDir), cleanupTimeoutMs)) === false) {
    stalled.push('data directory');
  }
  if (stalled.length > 0) {
    // No attributes, so the vocabulary in logSchema.ts stays the one Core
    // itself writes. The steps are in the message already
    core.logger.error({
      source: 'core',
      message: `The cleanup of a test's Core gave up on: ${stalled.join(', ')}`,
    });
    throw new Error(
      [
        `The cleanup of a test's Core gave up on: ${stalled.join(', ')}.`,
        ...loggerStallSentences(loggerStall),
        'A step that never finishes costs seconds here rather than the hook budget, see contributing/testing.md.',
      ].join(' ')
    );
  }
}

/**
 * What Core reported about a logger it gave up on closing, as sentences for
 * the failure above, and nothing when the logger closed.
 *
 * Only what Core measured goes in here. A sentence nothing checked is what
 * sent the reader of the last stall looking in the wrong place.
 */
function loggerStallSentences(
  loggerStall: DisposeResult['loggerStall']
): string[] {
  if (loggerStall === null) {
    return [];
  }

  const sentences: string[] = [];
  if (loggerStall.waitingFor.length > 0) {
    const parts = loggerStall.waitingFor.map((part) => logClosePartNames[part]);
    sentences.push(`Closing the logger was waiting for: ${parts.join(', ')}.`);
  }
  if (loggerStall.errors.length > 0) {
    sentences.push(`Its transports raised: ${loggerStall.errors.join(', ')}.`);
  }

  return sentences;
}

/**
 * Asserts that a string of generated TypeScript transpiles without syntax
 * errors. `ts.transpileModule` is single-file (isolatedModules) transpilation,
 * so it catches malformed output but resolves no imports and type-checks
 * against no other module.
 *
 * A diagnostic here is a true positive: the generator emitted invalid source,
 * a plain `export { Foo }` for a type included, which tsdown rejects too. Fix
 * the generator, do not loosen this assertion.
 *
 * @see ../../contributing/testing.md
 */
export function expectTranspiles(source: string, label = 'generated source') {
  const { diagnostics } = ts.transpileModule(source, {
    reportDiagnostics: true,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2020,
    },
  });
  const messages = (diagnostics ?? []).map((diagnostic) =>
    ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
  );
  expect(messages, `${label} should transpile without diagnostics`).toEqual([]);
}

const ids = {
  textFieldDefinition: uuid(),
  assetReferenceFieldDefinition: uuid(),
  entryReferenceFieldDefinition: uuid(),
};

const slugs = {
  textFieldDefinition: 'product-name',
  assetReferenceFieldDefinition: 'header-image',
  entryReferenceFieldDefinition: 'related-products',
};

/** The slug of the one-line text field `titleFieldDefinition` declares. */
export const titleFieldSlug = 'title';

/** The slug of the Asset reference field `createCollection` declares. */
export const assetFieldSlug = slugs.assetReferenceFieldDefinition;

/**
 * A text field definition that can title an Entry, for a Collection whose
 * other fields cannot. Pass its id as `entryTitleFieldDefinitionId`, and the
 * label of a Project that supports other languages than English and German.
 */
export function titleFieldDefinition(
  id: string,
  label: Record<string, string> = { en: 'Title', de: 'Titel' }
) {
  return {
    id,
    slug: titleFieldSlug,
    valueType: 'string' as const,
    fieldType: 'text' as const,
    label,
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12' as const,
    min: null,
    max: null,
    defaultValue: null,
  };
}

/**
 * The `title` Value an Entry carries where its Collection holds a
 * `titleFieldDefinition`. Spread it into the Entry's `values`, because Core
 * demands a Value for every field definition of its Collection.
 */
export function titleValue(content = 'Title'): Record<string, Value> {
  return {
    [titleFieldSlug]: {
      objectType: 'value',
      valueType: 'string',
      content: { en: content, de: content },
    },
  };
}

export async function ensureCleanGitStatus(
  task: Readonly<RunnerTestCase>,
  projectId: string
) {
  const status = await core.git.status(core.util.pathTo.project(projectId));
  if (!status.isClean) {
    // No attributes, so the vocabulary in logSchema.ts stays the one Core
    // itself writes. The status is in the message already
    core.logger.error({
      source: 'core',
      message: `Task "${
        task.name
      }" finished with an unclean git status: ${JSON.stringify(status.files)}`,
    });
  }
  expect(status.files).toEqual([]);
}

/**
 * Returns the MD5 hash of given file
 */
export async function getFileHash(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('md5');
    const stream = Fs.createReadStream(path);
    stream.on('error', (err) => reject(err));
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Copies a local Project into a bare "remote" repository on the local file
 * system, at the tmp path named after the Project id, and returns that path.
 * The working copy stays in place.
 *
 * A bare clone copies the `HEAD` of its source, which is `draft` for a
 * Project. A git host points `HEAD` at its default branch, `main`, so the
 * remote does too and a clone of it behaves like one of a real host.
 */
export async function createBareRemoteOf(projectId: string): Promise<string> {
  const remotePath = Path.join(core.util.pathTo.tmp, projectId);
  await core.git.clone(core.util.pathTo.project(projectId), remotePath, {
    bare: true,
  });
  await execGit(remotePath, ['symbolic-ref', 'HEAD', 'refs/heads/main']);

  return remotePath;
}

/**
 * Creates a new local "remote" repository.
 * Meaning, simulating a remote repository on the local file system.
 * The remote holds `main` and `draft`, with `HEAD` on `main`, and the
 * Project exists nowhere else.
 */
export async function createLocalRemoteRepository() {
  const remoteProject = await createProject('Remote Project');
  await createBareRemoteOf(remoteProject.id);
  await Fs.remove(core.util.pathTo.project(remoteProject.id));

  return remoteProject;
}

/**
 * Every log file Core wrote into `dir`, once a record with `message` reached
 * one. winston has no per transport flush, so reading any earlier would pass
 * a test of what is absent because nothing was written yet
 */
export async function readLogsUntil(
  dir: string,
  message: string
): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const names = (await Fs.pathExists(dir)) ? await Fs.readdir(dir) : [];
    const contents = await Promise.all(
      names
        .filter((name) => name.endsWith('.log'))
        .map((name) => Fs.readFile(Path.join(dir, name), 'utf8'))
    );
    const logs = contents.join('\n');
    if (logs.includes(JSON.stringify(message))) {
      return logs;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return expect.unreachable(`"${message}" never reached a log file`);
}

/**
 * Awaits a promise that has to reject with a `CoreError`, and returns that
 * error, for a test that reads more of it than its type and message
 */
export async function caughtCoreError(
  promise: Promise<unknown>
): Promise<CoreError> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason
  );
  if (error instanceof CoreError) {
    return error;
  }
  return expect.unreachable(`expected a CoreError, got ${String(error)}`);
}

/**
 * Awaits the promise and asserts it rejects with a `CoreError` of the given
 * type whose message contains the given text, and which names the given
 * reason where one is passed. Runs the call once, so it suits calls that
 * change state before they fail.
 */
export async function expectCoreError(
  promise: Promise<unknown>,
  type: CoreError['type'],
  text = '',
  reason?: CoreError['reason']
): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(CoreError);
  expect(error instanceof CoreError && error.type).toEqual(type);
  expect(error instanceof CoreError && error.message).toContain(text);
  if (reason !== undefined) {
    expect(error instanceof CoreError && error.reason).toEqual(reason);
  }
}

/**
 * Asserts a timestamp Core took from the clock lies between two readings of
 * the same clock, taken around the call that wrote it. The window holds
 * however long the machine stalls, which a tolerance in seconds does not.
 *
 * @see ../../contributing/testing.md
 */
export function expectTimestampBetween(
  timestamp: string,
  readings: { before: number; after: number },
  what: string
): void {
  const at = Date.parse(timestamp);
  expect(at, `${what} ("${timestamp}") to be a date`).not.toBeNaN();
  expect(
    at,
    `${what} to be at or after the reading before the call`
  ).toBeGreaterThanOrEqual(readings.before);
  expect(
    at,
    `${what} to be at or before the reading after the call`
  ).toBeLessThanOrEqual(readings.after);
}

/**
 * Pins `Date.now()` at the moment of the call for the rest of the test and
 * restores it afterwards, so a number Core builds from two readings of the
 * clock is the same however long the machine stalls between them.
 *
 * @see ../../contributing/testing.md
 */
export function freezeClock(): void {
  const at = Date.now();
  const frozen = vi.spyOn(Date, 'now').mockReturnValue(at);
  onTestFinished(function () {
    frozen.mockRestore();
  });
}

/**
 * Runs a git command through dugite, the git Core itself runs, and throws
 * on a non-zero exit. For arranging repository state Core has no API for.
 */
export async function execGit(path: string, args: string[]): Promise<string> {
  const result = await gitExec(args, path);
  if (result.exitCode !== 0) {
    throw new Error(
      `git ${args.join(' ')} failed with exit code ${result.exitCode}: ${result.stderr}`
    );
  }
  return result.stdout.trim();
}

/**
 * Creates a local bare remote seeded with a released Project.
 *
 * The remote holds a Collection and an Asset, one preview and one
 * full Release, and a synchronized draft branch. The local working
 * copy is removed again, so the remote is the only place the
 * Project exists. Used by provisioning tests.
 */
export async function seedRemoteWithRelease() {
  const remoteProject = await createLocalRemoteRepository();
  const remotePath = Path.join(core.util.pathTo.tmp, remoteProject.id);

  const project = await core.projects.clone({ url: remotePath });
  const collection = await createCollection(project.id);
  const asset = await createAsset(project.id);
  // An Entry referencing the Asset, because a site's build copies the
  // binaries its content references
  const entry = await createEntry(project.id, collection.id, asset.id);
  const preview = await core.releases.createPreview({
    projectId: project.id,
  });
  const release = await core.releases.create({ projectId: project.id });
  await core.projects.synchronize({ id: project.id });
  await core.projects.delete({ id: project.id, force: true });

  return {
    projectId: project.id,
    remotePath,
    collectionId: collection.id,
    entryId: entry.id,
    assetId: asset.id,
    assetSlug: asset.slug,
    assetExtension: asset.extension,
    previewVersion: preview.version,
    releaseVersion: release.version,
  };
}

/**
 * A Project as `projects.update()` takes it, so a test that changes one part
 * of it sends the keys the call names rather than every key the Project it
 * read carries.
 */
export function projectUpdateProps(project: Project): UpdateProjectProps {
  return {
    id: project.id,
    name: project.name,
    description: project.description,
    settings: project.settings,
  };
}

/** A Collection as `collections.update()` takes it, as above. */
export function collectionUpdateProps(
  projectId: string,
  collection: Collection
): UpdateCollectionProps {
  return {
    projectId,
    id: collection.id,
    name: collection.name,
    slug: collection.slug,
    description: collection.description,
    icon: collection.icon,
    isSingleEntry: collection.isSingleEntry,
    fieldDefinitions: collection.fieldDefinitions,
    entryTitleFieldDefinitionId: collection.entryTitleFieldDefinitionId,
  };
}

/** A Component as `components.update()` takes it, as above. */
export function componentUpdateProps(
  projectId: string,
  component: Component
): UpdateComponentProps {
  return {
    projectId,
    id: component.id,
    name: component.name,
    slug: component.slug,
    description: component.description,
    fieldDefinitions: component.fieldDefinitions,
  };
}

/** An Asset as `assets.update()` takes it, as above. */
export function assetUpdateProps(
  projectId: string,
  asset: Asset
): UpdateAssetProps {
  return {
    projectId,
    id: asset.id,
    name: asset.name,
    slug: asset.slug,
    description: asset.description,
  };
}

/** An Asset as `assets.delete()` takes it, as above. */
export function assetDeleteProps(
  projectId: string,
  asset: Asset
): DeleteAssetProps {
  return {
    projectId,
    id: asset.id,
    extension: asset.extension,
  };
}

/**
 * Creates a new Project for testing
 *
 * The Project has a special destroy method, that removes the Project again.
 */
export async function createProject(name?: string, settings?: ProjectSettings) {
  const project = await core.projects.create({
    name: name || faker.company.name(),
    description: faker.company.catchPhrase(),
    settings: settings || {
      language: {
        default: 'en',
        supported: ['en', 'de'],
      },
    },
  });

  const destroy = async () => {
    await core.projects.delete({ id: project.id, force: true });
  };

  return { ...project, destroy };
}

export async function createComponent(projectId: string) {
  const component = await core.components.create({
    projectId,
    name: { en: 'Hero', de: 'Hero' },
    slug: 'hero',
    description: { en: 'A hero section', de: 'A hero section' },
    fieldDefinitions: [
      {
        id: uuid(),
        slug: 'title',
        valueType: 'string',
        fieldType: 'text',
        label: { en: 'Title', de: 'Title' },
        description: null,
        defaultValue: null,
        isRequired: true,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12',
        min: null,
        max: null,
      },
    ],
  });

  return component;
}

/**
 * Creates a new Asset for testing
 *
 * Without a `slug` it takes a unique one, so two calls in one Project do not
 * meet the refusal of a slug another Asset holds. Pass one to drive it.
 */
export async function createAsset(projectId: string, slug?: string) {
  const asset = await core.assets.create({
    projectId,
    filePath: Path.resolve('src/test/data/150x150.png'),
    name: 'elek.io',
    slug: slug ?? `asset-${uuid()}`,
    description: 'A 150x150 image of the text "elek.ioo"',
  });

  return asset;
}

export async function createCollection(projectId: string) {
  const collection = await core.collections.create({
    projectId,
    icon: 'home',
    name: {
      singular: {
        en: 'Product',
        de: 'Product',
      },
      plural: {
        en: 'Products',
        de: 'Products',
      },
    },
    slug: {
      singular: 'product',
      plural: 'products',
    },
    description: {
      en: 'A Collection that contains our Products',
      de: 'A Collection that contains our Products',
    },
    entryTitleFieldDefinitionId: ids.textFieldDefinition,
    fieldDefinitions: [
      {
        id: ids.textFieldDefinition,
        slug: slugs.textFieldDefinition,
        valueType: 'string',
        label: {
          en: 'Name',
          de: 'Name',
        },
        description: {
          en: 'The title should be shirt and catchy, to grab the users attention',
          de: 'The title should be shirt and catchy, to grab the users attention',
        },
        fieldType: 'text',
        inputWidth: '12',
        isDisabled: false,
        isRequired: true,
        isUnique: false,
        min: null,
        defaultValue: null,
        max: 70,
      },
      {
        id: ids.assetReferenceFieldDefinition,
        slug: slugs.assetReferenceFieldDefinition,
        valueType: 'reference',
        label: {
          en: 'Header image',
          de: 'Header image',
        },
        description: {
          en: 'An image for this product displayed on top of the page',
          de: 'An image for this product displayed on top of the page',
        },
        fieldType: 'asset',
        inputWidth: '12',
        isDisabled: false,
        isRequired: true,
        isUnique: false,
        min: null,
        max: null,
        ofAssetMimeTypes: [],
      },
      {
        id: ids.entryReferenceFieldDefinition,
        slug: slugs.entryReferenceFieldDefinition,
        valueType: 'reference',
        label: {
          en: 'Related products',
          de: 'Related products',
        },
        description: {
          en: 'References to other products that the visitor might want to check out too',
          de: 'References to other products that the visitor might want to check out too',
        },
        fieldType: 'entry',
        ofCollections: [],
        inputWidth: '12',
        isDisabled: false,
        isRequired: false,
        isUnique: false,
        min: null,
        max: null,
      },
    ],
  });

  // Add circular reference to products
  (
    flattenFieldDefinitions(collection.fieldDefinitions).find((definition) => {
      return definition.slug === slugs.entryReferenceFieldDefinition;
    }) as EntryFieldDefinition
  ).ofCollections = [collection.id];

  const updatedCollection = await core.collections.update(
    collectionUpdateProps(projectId, collection)
  );

  return updatedCollection;
}

export async function createEntry(
  projectId: string,
  collectionId: string,
  assetValueId: string,
  entryValueId?: string
) {
  const entry = await core.entries.create({
    projectId: projectId,
    collectionId: collectionId,
    values: {
      [slugs.textFieldDefinition]: {
        objectType: 'value',
        valueType: 'string',
        content: {
          en: faker.commerce.product(),
          de: faker.commerce.product(),
        },
      },
      [slugs.assetReferenceFieldDefinition]: {
        objectType: 'value',
        valueType: 'reference',
        content: {
          en: [
            {
              objectType: 'asset',
              id: assetValueId,
            },
          ],
          de: [
            {
              objectType: 'asset',
              id: assetValueId,
            },
          ],
        },
      },
      [slugs.entryReferenceFieldDefinition]: {
        objectType: 'value',
        valueType: 'reference',
        content: {
          en:
            (entryValueId && [
              {
                objectType: 'entry',
                id: entryValueId,
                collectionId: collectionId,
              },
            ]) ||
            [],
          de:
            (entryValueId && [
              {
                objectType: 'entry',
                id: entryValueId,
                collectionId: collectionId,
              },
            ]) ||
            [],
        },
      },
    },
  });

  return entry;
}

/** Markdown features all off - opt in to references only. */
export const offMarkdownFeatures: MarkdownFeatures = {
  headings: [],
  blockquotes: false,
  lists: false,
  codeBlocks: false,
  thematicBreak: false,
  rawHtml: false,
  tables: false,
  taskListItems: false,
  footnotes: false,
  emphasis: false,
  strong: false,
  inlineCode: false,
  externalLinks: false,
  entryReferences: false,
  externalImages: false,
  assetReferences: false,
  strikethrough: false,
  hardLineBreaks: false,
};

/**
 * Collection with optional flat `image` (asset) and `related` (entry) refs,
 * titled by a `title` text field, since neither reference field can title an
 * Entry.
 */
export async function createRefCollection(
  projectId: string
): Promise<Collection> {
  const suffix = uuid();
  const titleFieldDefinitionId = uuid();
  return core.collections.create({
    projectId,
    icon: 'home',
    name: {
      singular: { en: 'Ref', de: 'Ref' },
      plural: { en: 'Refs', de: 'Refs' },
    },
    slug: { singular: `ref-${suffix}`, plural: `refs-${suffix}` },
    description: { en: 'Refs', de: 'Refs' },
    entryTitleFieldDefinitionId: titleFieldDefinitionId,
    fieldDefinitions: [
      titleFieldDefinition(titleFieldDefinitionId),
      {
        id: uuid(),
        slug: 'image',
        valueType: 'reference',
        fieldType: 'asset',
        label: { en: 'Image', de: 'Image' },
        description: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12',
        min: null,
        max: null,
        ofAssetMimeTypes: [],
      },
      {
        id: uuid(),
        slug: 'related',
        valueType: 'reference',
        fieldType: 'entry',
        label: { en: 'Related', de: 'Related' },
        description: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12',
        min: null,
        max: null,
        ofCollections: [],
      },
    ],
  });
}

/**
 * Collection with an optional markdown `body` allowing asset + entry refs,
 * titled by a `title` text field, since a markdown field cannot title an
 * Entry.
 */
export async function createMarkdownCollection(
  projectId: string
): Promise<Collection> {
  const suffix = uuid();
  const titleFieldDefinitionId = uuid();
  return core.collections.create({
    projectId,
    icon: 'home',
    name: {
      singular: { en: 'Article', de: 'Article' },
      plural: { en: 'Articles', de: 'Articles' },
    },
    slug: { singular: `article-${suffix}`, plural: `articles-${suffix}` },
    description: { en: 'Articles', de: 'Articles' },
    entryTitleFieldDefinitionId: titleFieldDefinitionId,
    fieldDefinitions: [
      titleFieldDefinition(titleFieldDefinitionId),
      {
        id: uuid(),
        slug: 'body',
        valueType: 'mdast',
        fieldType: 'markdown',
        label: { en: 'Body', de: 'Body' },
        description: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12',
        min: null,
        max: null,
        features: {
          ...offMarkdownFeatures,
          entryReferences: true,
          assetReferences: true,
        },
        ofCollections: [],
        ofAssetMimeTypes: [],
        defaultValue: null,
      },
    ],
  });
}

/** Component with optional `image` (asset) and `link` (entry) reference fields. */
export async function createMediaComponent(
  projectId: string
): Promise<Component> {
  return core.components.create({
    projectId,
    name: { en: 'Media', de: 'Media' },
    slug: `media-${uuid()}`,
    description: null,
    fieldDefinitions: [
      {
        id: uuid(),
        slug: 'image',
        valueType: 'reference',
        fieldType: 'asset',
        label: { en: 'Image', de: 'Image' },
        description: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12',
        min: null,
        max: null,
        ofAssetMimeTypes: [],
      },
      {
        id: uuid(),
        slug: 'link',
        valueType: 'reference',
        fieldType: 'entry',
        label: { en: 'Link', de: 'Link' },
        description: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12',
        min: null,
        max: null,
        ofCollections: [],
      },
    ],
  });
}

/**
 * Collection with a `blocks` dynamic field composing the given component,
 * titled by a `title` text field, since a dynamic field cannot title an
 * Entry.
 */
export async function createPagesCollection(
  projectId: string,
  componentId: string
): Promise<Collection> {
  const suffix = uuid();
  const titleFieldDefinitionId = uuid();
  return core.collections.create({
    projectId,
    icon: 'home',
    name: {
      singular: { en: 'Page', de: 'Page' },
      plural: { en: 'Pages', de: 'Pages' },
    },
    slug: { singular: `page-${suffix}`, plural: `pages-${suffix}` },
    description: { en: 'Pages', de: 'Pages' },
    entryTitleFieldDefinitionId: titleFieldDefinitionId,
    fieldDefinitions: [
      titleFieldDefinition(titleFieldDefinitionId),
      {
        id: uuid(),
        slug: 'blocks',
        valueType: 'component',
        fieldType: 'dynamic',
        label: { en: 'Blocks', de: 'Blocks' },
        description: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12',
        ofComponents: [componentId],
        min: null,
        max: null,
      },
    ],
  });
}

/**
 * Collection limited to one Entry, slug `contact-details`, with one required
 * text field `phone`, which titles its one Entry. One per Project, the slug
 * is fixed.
 */
export async function createSingleEntryCollection(
  projectId: string
): Promise<Collection> {
  const phoneFieldDefinitionId = uuid();
  return core.collections.create({
    projectId,
    icon: 'phone',
    isSingleEntry: true,
    name: {
      singular: { en: 'Contact details', de: 'Kontaktdaten' },
      plural: { en: 'Contact details', de: 'Kontaktdaten' },
    },
    slug: { singular: 'contact-details', plural: 'contact-details' },
    description: { en: 'How to reach us', de: 'Wie man uns erreicht' },
    entryTitleFieldDefinitionId: phoneFieldDefinitionId,
    fieldDefinitions: [
      {
        id: phoneFieldDefinitionId,
        slug: 'phone',
        valueType: 'string',
        fieldType: 'telephone',
        label: { en: 'Phone', de: 'Telefon' },
        description: null,
        inputWidth: '12',
        isRequired: true,
        isDisabled: false,
        isUnique: false,
        defaultValue: null,
      },
    ],
  });
}

/** The one Value an Entry of `createSingleEntryCollection` holds. */
export function singleEntryValues(phone: string): Record<string, Value> {
  return {
    phone: {
      objectType: 'value',
      valueType: 'string',
      content: { en: phone, de: phone },
    },
  };
}

/**
 * Executes a command async and returns the output.
 *
 * Runs the executable directly, without a shell, so every argument reaches it
 * verbatim. Pass the executable as `command` and everything else in `args`.
 * Only tests spawn processes, Core itself never does.
 */
export function execCommand({
  command,
  args,
  options,
}: {
  command: string;
  args: string[];
  options?: ExecFileOptions;
}) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const fullCommand = `${command} ${args.join(' ')}`;
    const execOptions: ExecFileOptions = { ...options };
    const start = Date.now();

    execFile(command, args, execOptions, (error, stdout, stderr) => {
      const durationMs = Date.now() - start;
      if (error) {
        core.logger.error({
          source: 'core',
          message: `Error executing command "${fullCommand}" after ${durationMs}ms: ${error.message}`,
          meta: {
            'exception.type': error.name,
            'exception.message': error.message,
            'elek.duration_ms': durationMs,
          },
        });
        reject(error instanceof Error ? error : new Error(error.message));
      } else {
        core.logger.info({
          source: 'core',
          message: `Command "${fullCommand}" executed successfully in ${durationMs}ms.`,
          meta: { 'elek.duration_ms': durationMs },
        });
        resolve({ stdout: stdout.toString(), stderr: stderr.toString() });
      }
    });
  });
}
