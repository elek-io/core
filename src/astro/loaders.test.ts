import Fs from 'fs-extra';
import Path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  createLoaderContext,
  logLevels as levels,
  type LoggedLine,
} from '../test/astro.js';
import core, {
  CoreError,
  entryFileSchema,
  uuid,
  type Collection,
  type MdAstValue,
} from '../test/setup.js';
import {
  assetFieldSlug,
  createAsset,
  createCollection,
  createComponent,
  createEntry,
  createMarkdownCollection,
  createMediaComponent,
  createPagesCollection,
  createProject,
  expectCoreError,
  createOneEntryCollection,
  oneEntryValues,
  titleValue,
  tmpDirPath,
} from '../test/util.js';
import { elekCollections } from './collections.js';
import { getCore } from './core.js';
import {
  elekAssetsLoader,
  elekEntriesLoader,
  hasImageExtension,
  ONE_ENTRY_STORE_ID,
} from './loaders.js';
import type { ContentWatcher } from './watch.js';

/**
 * Every line as `<level>: <message up to its first id, path or quoted name>`,
 * deduplicated and sorted, so a complete set of lines can be asserted without
 * pinning the values a single line happens to carry.
 */
function summarize(lines: LoggedLine[]): string[] {
  const summaries = lines.map(
    (line) =>
      `${line.level}: ${line.message.replace(/["(][\S\s]*$/, '').trim()}`
  );
  return [...new Set(summaries)].toSorted();
}

/**
 * Records every line Core's own logger takes during the test, with its level.
 *
 * `getCore()` is called before the spies are installed, so the line Core
 * writes when it starts is never recorded here.
 */
function recordCoreLines(): LoggedLine[] {
  const lines: LoggedLine[] = [];
  const logger = getCore().logger;
  const spies = levels.map((level) =>
    vi.spyOn(logger, level).mockImplementation((props) => {
      lines.push({ level, message: props.message });
    })
  );
  onTestFinished(() => {
    for (const spy of spies) spy.mockRestore();
  });
  return lines;
}

/**
 * Runs the Entries loader the way `astro dev` does: `createSchema()` once,
 * then `load()` with a watcher, and a reload for every change the watcher
 * reports. The shared test Core stands in for elek.io Desktop, writing to
 * the data directory the loaders' own Core reads.
 */
async function startLoader(projectId: string) {
  const handlers: Array<(path: string) => unknown> = [];
  const watcher: ContentWatcher = {
    add: () => undefined,
    on: (_event, handler) => {
      handlers.push(handler);
    },
  };
  const { context, lines, store } = createLoaderContext({
    root: tmpDirPath(),
    watcher,
  });
  const problems = () =>
    lines.filter((line) => line.level === 'warn' || line.level === 'error');

  const loader = elekEntriesLoader({
    config: { projects: { website: { id: projectId } } },
    project: 'website',
    collectionIdOrSlug: 'products',
  });
  if ('createSchema' in loader) {
    await loader.createSchema();
  }
  await loader.load(context);
  // Only what a reload reports, the first load may warn about no Entries
  let reported = problems().length;

  return {
    store,
    /** What the loader warned or errored about since the last reload */
    reportedSince: () => problems().slice(reported),
    /** Reports a change below the Collection and waits for its reload */
    reload: async (changedPath: string) => {
      reported = problems().length;
      const loaded = new Map(store);
      for (const handler of handlers) handler(changedPath);
      await vi.waitFor(
        () => {
          const settled =
            problems().length > reported ||
            [...store.keys()].some((id) => !loaded.has(id));
          if (!settled) throw new Error('Not reloaded yet');
        },
        { timeout: 10000, interval: 20 }
      );
    },
  };
}

/**
 * Runs the Entries loader the way a build does: `createSchema()` once, then
 * `load()` without a watcher, so nothing reloads afterwards.
 */
async function loadOnce(projectId: string, collectionIdOrSlug: string) {
  const { context, lines, store } = createLoaderContext({ root: tmpDirPath() });
  const loader = elekEntriesLoader({
    config: { projects: { website: { id: projectId } } },
    project: 'website',
    collectionIdOrSlug,
  });
  if ('createSchema' in loader) {
    await loader.createSchema();
  }
  await loader.load(context);
  return { lines, store };
}

function renameCollection(projectId: string, collection: Collection) {
  return core.collections.update({
    projectId,
    id: collection.id,
    icon: collection.icon,
    name: collection.name,
    description: collection.description,
    entryTitleFieldDefinitionId: collection.entryTitleFieldDefinitionId,
    fieldDefinitions: collection.fieldDefinitions,
    slug: { singular: 'article', plural: 'articles' },
  });
}

/** An optional field, so no Entry needs a resolution for it. */
function extraFieldDefinition() {
  return {
    id: uuid(),
    slug: 'subtitle',
    valueType: 'string' as const,
    fieldType: 'text' as const,
    label: { en: 'Subtitle', de: 'Subtitle' },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false as const,
    inputWidth: '12' as const,
    min: null,
    max: null,
    defaultValue: null,
  };
}

function changeModelOf(
  projectId: string,
  collection: Collection,
  slug = collection.slug
) {
  return core.collections.update({
    projectId,
    id: collection.id,
    icon: collection.icon,
    name: collection.name,
    description: collection.description,
    entryTitleFieldDefinitionId: collection.entryTitleFieldDefinitionId,
    fieldDefinitions: [...collection.fieldDefinitions, extraFieldDefinition()],
    slug,
  });
}

describe('the Entries loader while astro dev runs', function () {
  it('keeps reloading Entries while the Collection stays the same', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createCollection(project.id);
    const asset = await createAsset(project.id);
    const { store, reportedSince, reload } = await startLoader(project.id);

    const entry = await createEntry(project.id, collection.id, asset.id);
    await reload(
      core.util.pathTo.entryFile(project.id, collection.id, entry.id)
    );

    expect(store.has(entry.id)).toBe(true);
    expect(reportedSince()).toEqual([]);
  });

  it('asks for a restart when the Collection it loads is renamed', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createCollection(project.id);
    const { reportedSince, reload } = await startLoader(project.id);

    await renameCollection(project.id, collection);
    await reload(core.util.pathTo.collectionFile(project.id, collection.id));

    const reported = reportedSince();
    expect(reported.map((line) => line.level)).toEqual(['warn']);
    expect(reported.map((line) => line.message)).toEqual([
      expect.stringContaining('was renamed or replaced'),
    ]);
  });

  it('asks for a restart when another Collection takes over its slug', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createCollection(project.id);
    const { reportedSince, reload } = await startLoader(project.id);

    // Same field definitions, so the content model alone would not tell
    // the two Collections apart
    await renameCollection(project.id, collection);
    await core.collections.create({
      projectId: project.id,
      icon: collection.icon,
      name: collection.name,
      description: collection.description,
      entryTitleFieldDefinitionId: collection.entryTitleFieldDefinitionId,
      fieldDefinitions: collection.fieldDefinitions,
      slug: collection.slug,
    });
    await reload(core.util.pathTo.collectionFile(project.id, collection.id));

    const reported = reportedSince();
    expect(reported.map((line) => line.level)).toEqual(['warn']);
    expect(reported.map((line) => line.message)).toEqual([
      expect.stringContaining('was renamed or replaced'),
    ]);
  });
});

describe('the Entries loader on a Collection that holds one Entry', function () {
  it('stores the one Entry under a fixed id rather than under its own', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createOneEntryCollection(project.id);
    const entry = await core.entries.create({
      projectId: project.id,
      collectionId: collection.id,
      values: oneEntryValues('+493012345678'),
    });

    const { store, lines } = await loadOnce(project.id, collection.id);

    // One item under an id the site writes rather than looks up, so the
    // Entry's own id and the slug of the Collection reach no page
    expect([...store.keys()]).toEqual([ONE_ENTRY_STORE_ID]);
    expect([...store.keys()]).not.toContain(entry.id);
    expect(store.get(ONE_ENTRY_STORE_ID)?.data).toEqual({
      phone: { en: '+493012345678', de: '+493012345678' },
    });
    expect(
      summarize(lines).filter((line) => !line.startsWith('info:'))
    ).toEqual([]);
  });

  it('stores nothing while it holds no Entry, and says so', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createOneEntryCollection(project.id);

    const { store, lines } = await loadOnce(project.id, collection.id);

    // Such a Collection while empty leaves getEntry() with nothing to answer,
    // which is undefined rather than a failed build
    expect([...store.keys()]).toEqual([]);
    expect(store.get(ONE_ENTRY_STORE_ID)).toBeUndefined();
    expect(summarize(lines)).toContain('warn: No Entries found');
  });

  it('stops the build on two Entries in a Collection that holds one, naming the Collection and both', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createOneEntryCollection(project.id);
    const entry = await core.entries.create({
      projectId: project.id,
      collectionId: collection.id,
      values: oneEntryValues('+493012345678'),
    });
    // Core refuses a second Entry while the Collection holds one, so a
    // second one comes from a pull, a merge, two unserialized creates or
    // another writer, as here. The first one's Values, under an id of its own
    const second = uuid();
    await Fs.outputJson(
      core.util.pathTo.entryFile(project.id, collection.id, second),
      { ...entry, id: second }
    );

    const loaded = await loadOnce(project.id, collection.id).then(
      () => null,
      (caught: unknown) => caught
    );

    expect(loaded).toBeInstanceOf(CoreError);
    expect(loaded).toMatchObject({ type: 'Conflict' });
    const message = loaded instanceof CoreError ? loaded.message : '';
    expect(message).toContain(
      `Collection "${collection.id}" of Project "website" is set to hold one Entry, and 2 Entries are in it`
    );
    expect(message).toContain(`"${entry.id}"`);
    expect(message).toContain(`"${second}"`);
  });
});

describe('a build on content Core cannot read', function () {
  /** Writes a file no schema of Core reads, the way a broken edit leaves it */
  async function breakFile(path: string): Promise<void> {
    await Fs.writeJson(path, { ...(await Fs.readJson(path)), id: 42 });
  }

  /** A Project with one Entry, Asset and Component, all readable */
  async function readableProject() {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createCollection(project.id);
    const asset = await createAsset(project.id);
    const entry = await createEntry(project.id, collection.id, asset.id);
    const component = await createComponent(project.id);
    return { project, collection, asset, entry, component };
  }

  it('stops the Entries loader on an Entry it cannot read, storing nothing', async function () {
    const { project, collection, entry } = await readableProject();
    await breakFile(
      core.util.pathTo.entryFile(project.id, collection.id, entry.id)
    );

    const loaded = loadOnce(project.id, collection.id);

    await expectCoreError(
      loaded,
      'PreconditionFailed',
      `"${entry.id}" (Internal)`,
      'unreadable_objects'
    );
  });

  it('stops the Entries loader on a Component it cannot read', async function () {
    const { project, collection, component } = await readableProject();
    await breakFile(core.util.pathTo.componentFile(project.id, component.id));

    await expectCoreError(
      loadOnce(project.id, collection.id),
      'PreconditionFailed',
      `"${component.id}" (Internal)`,
      'unreadable_objects'
    );
  });

  it('stops the Assets loader on an Asset it cannot read', async function () {
    const { project, collection, asset } = await readableProject();
    await breakFile(core.util.pathTo.assetFile(project.id, asset.id));
    const loader = elekAssetsLoader({
      config: { projects: { website: { id: project.id } } },
      project: 'website',
      collections: [collection.id],
    });
    const { context, store } = createLoaderContext({ root: tmpDirPath() });

    await expectCoreError(
      loader.load(context),
      'PreconditionFailed',
      `"${asset.id}" (Internal)`,
      'unreadable_objects'
    );
    expect([...store.keys()]).toEqual([]);
  });

  it('stops deriving the collections on a Collection it cannot read', async function () {
    const { project, collection } = await readableProject();
    await breakFile(core.util.pathTo.collectionFile(project.id, collection.id));

    await expectCoreError(
      elekCollections({ projects: { website: { id: project.id } } }),
      'PreconditionFailed',
      `"${collection.id}" (Internal)`,
      'unreadable_objects'
    );
  });
});

describe('hasImageExtension', function () {
  it('takes an extension Astro processes, however it is spelled', function () {
    expect(hasImageExtension('png')).toBe(true);
    expect(hasImageExtension('PNG')).toBe(true);
  });

  it('takes no apng, which Astro accepts but processes on no release', function () {
    // apng joined Astro's input formats in 7.2.5, but its image service
    // validates against VALID_SUPPORTED_FORMATS, which carries no apng on
    // any release the peer range allows. An apng handed to the pipeline
    // fails the build with UnsupportedImageFormat, so it takes the public
    // route a non-image takes.
    // See ../../contributing/astro-entry.md
    expect(hasImageExtension('apng')).toBe(false);
  });

  it('takes no extension Astro does not process at all', function () {
    expect(hasImageExtension('pdf')).toBe(false);
  });
});

describe('the Entries loader on a content model that moved', function () {
  it('asks for a restart and keeps the Entries it loaded', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createCollection(project.id);
    const asset = await createAsset(project.id);
    const entry = await createEntry(project.id, collection.id, asset.id);
    const { store, reportedSince, reload } = await startLoader(project.id);
    expect(store.has(entry.id)).toBe(true);

    await changeModelOf(project.id, collection);
    await reload(core.util.pathTo.collectionFile(project.id, collection.id));

    const reported = reportedSince();
    expect(reported.map((line) => line.level)).toEqual(['warn']);
    expect(reported.map((line) => line.message)).toEqual([
      expect.stringContaining('content model'),
    ]);
    // Reloading against the schema Astro built would strip the new field
    // silently, so the Entries of the model it was built for stay
    expect(store.has(entry.id)).toBe(true);
  });

  it('names the rename when the Collection and the model changed at once', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createCollection(project.id);
    const { reportedSince, reload } = await startLoader(project.id);

    // The Collection Astro named the collection after is gone, which is
    // the reason to report whatever else changed with it
    await changeModelOf(project.id, collection, {
      singular: 'article',
      plural: 'articles',
    });
    await reload(core.util.pathTo.collectionFile(project.id, collection.id));

    const reported = reportedSince();
    expect(reported.map((line) => line.level)).toEqual(['warn']);
    expect(reported.map((line) => line.message)).toEqual([
      expect.stringContaining('was renamed or replaced'),
    ]);
  });
});

describe('the loggers an astro build writes through', function () {
  it('writes every loader line through Astro and every Core line through Core', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createCollection(project.id);
    const asset = await createAsset(project.id);
    await createEntry(project.id, collection.id, asset.id);
    const config = { projects: { website: { id: project.id } } };

    const coreLines = recordCoreLines();
    // A build is load() without a watcher, which is the only difference
    // to the astro dev path the tests above run
    const assetsLoader = elekAssetsLoader({
      config,
      project: 'website',
      collections: ['products'],
    });
    const assets = createLoaderContext({ root: tmpDirPath() });
    await assetsLoader.load(assets.context);
    const entriesLoader = elekEntriesLoader({
      config,
      project: 'website',
      collectionIdOrSlug: 'products',
    });
    const entries = createLoaderContext({ root: tmpDirPath() });
    if ('createSchema' in entriesLoader) {
      await entriesLoader.createSchema();
    }
    await entriesLoader.load(entries.context);

    // The names Astro prefixes a loader's lines with
    expect(assetsLoader.name).toBe('elek-assets');
    expect(entriesLoader.name).toBe('elek-entries');

    // Everything a loader reports goes through Astro's logger, so
    // ELEK_IO_LOG_LEVEL reaches none of it
    expect(summarize(assets.lines)).toEqual([
      'info: Finished loading Assets',
      'info: Found 1 Assets',
      'info: Loading elek.io Assets of Project',
      'info: No file of Project',
      'info: Reading Project',
      'info: The content this site reads references 1 of them, and those are the ones copied into the site',
    ]);
    expect(summarize(entries.lines)).toEqual([
      'info: Finished loading Entries',
      'info: Found 1 Entries',
      'info: Loading elek.io Entries of Collection',
      'info: Reading Project',
    ]);
    // And Core's logger takes none of them. The set below is everything
    // Core's logger takes on this path, of which only the info line is
    // what a default-level build loses at error level: the two debug
    // lines sit below the default level and were never printed
    expect(summarize(coreLines)).toEqual([
      'debug: Cache miss reading file',
      'debug: Executed',
      'info: Rebuilding Collection slug index for Project',
    ]);
  });

  it('writes the warning about deriving every collection through Core', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    await createCollection(project.id);

    const coreLines = recordCoreLines();
    await elekCollections({ projects: { website: { id: project.id } } });

    // elekCollections() is handed no LoaderContext, so Core's logger is
    // the only one it can reach and the level does silence this one
    const warnings = coreLines.filter((line) => line.level === 'warn');
    expect(warnings.map((line) => line.message)).toEqual([
      expect.stringContaining('elekCollections()'),
    ]);
  });
});

describe('the Assets loader', function () {
  /** A Project with one Collection whose Entry references one image Asset */
  async function referencingProject() {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createCollection(project.id);
    const asset = await createAsset(project.id);
    const entry = await createEntry(project.id, collection.id, asset.id);
    return { project, collection, asset, entry };
  }

  /** A non-image Asset, which is the kind a build publishes as it is */
  async function createDocument(projectId: string) {
    const path = Path.join(tmpDirPath(), 'handbook.pdf');
    await Fs.outputFile(path, '%PDF-1.4 not a real pdf\n');
    return core.assets.create({
      projectId,
      filePath: path,
      name: 'A document',
      slug: 'a-document',
      description: 'A non-image Asset, which is served as it is',
    });
  }

  /** The Assets loader of one Project, as a build declares it */
  function assetsLoader(props: {
    projectId: string;
    collections: string[];
    imageDir?: string;
    publicDir?: string;
  }) {
    return elekAssetsLoader({
      config: { projects: { website: { id: props.projectId } } },
      project: 'website',
      collections: props.collections,
      ...(props.imageDir === undefined ? {} : { imageDir: props.imageDir }),
      ...(props.publicDir === undefined ? {} : { publicDir: props.publicDir }),
    });
  }

  /**
   * Runs the Assets loader the way a build does, into an Astro project of
   * its own unless a root is given, so a second run can reuse the first's.
   */
  async function loadAssets(props: {
    projectId: string;
    collections: string[];
    root?: string;
    astroPublicDir?: string;
    imageDir?: string;
    publicDir?: string;
  }) {
    const root = props.root ?? tmpDirPath();
    const { context, lines, store } = createLoaderContext({
      root,
      ...(props.astroPublicDir === undefined
        ? {}
        : { publicDir: props.astroPublicDir }),
    });
    await assetsLoader(props).load(context);
    return { root, lines, store };
  }

  /** Where a build saves an image Asset by default */
  function imagePathOf(
    root: string,
    asset: { slug: string; extension: string }
  ) {
    return Path.join(
      root,
      'src',
      'elek',
      'website',
      'images',
      `${asset.slug}.${asset.extension}`
    );
  }

  /** Where a build saves every other Asset by default */
  function publicPathOf(
    root: string,
    asset: { slug: string; extension: string }
  ) {
    return Path.join(
      root,
      'public',
      'elek',
      'website',
      'assets',
      `${asset.slug}.${asset.extension}`
    );
  }

  /** A markdown Value whose one node references an Asset */
  function bodyReferencing(assetId: string): MdAstValue {
    return {
      objectType: 'value',
      valueType: 'mdast',
      content: {
        en: {
          type: 'root',
          children: [
            {
              type: 'paragraph',
              children: [
                {
                  type: 'assetReference',
                  assetId,
                  alt: 'The image',
                  title: null,
                },
              ],
            },
          ],
        },
        de: null,
      },
    };
  }

  it('stops on an Asset it cannot read that nothing references', async function () {
    const { project, collection } = await referencingProject();
    const unreferenced = await createDocument(project.id);
    // What a broken edit leaves, on an Asset no page would ever link
    const path = core.util.pathTo.assetFile(project.id, unreferenced.id);
    await Fs.writeJson(path, { ...(await Fs.readJson(path)), id: 42 });

    await expectCoreError(
      loadAssets({ projectId: project.id, collections: [collection.id] }),
      'PreconditionFailed',
      `"${unreferenced.id}" (Internal)`,
      'unreadable_objects'
    );
  });

  it('copies the Asset an Entry references and leaves every other one out', async function () {
    const { project, collection, asset } = await referencingProject();
    // Kept in the Project for another reason, referenced by nothing
    const unreferenced = await createDocument(project.id);

    const { root, store } = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
    });

    expect(await Fs.pathExists(imagePathOf(root, asset))).toBe(true);
    expect(await Fs.pathExists(publicPathOf(root, unreferenced))).toBe(false);
    // So getEntry() answers undefined for it rather than a public address
    expect([...store.keys()]).toEqual([asset.id]);
  });

  it('counts a reference inside a Component item and inside markdown', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const component = await createMediaComponent(project.id);
    const pages = await createPagesCollection(project.id, component.id);
    const articles = await createMarkdownCollection(project.id);
    const inItem = await createAsset(project.id);
    const inMarkdown = await createDocument(project.id);
    await core.entries.create({
      projectId: project.id,
      collectionId: pages.id,
      values: {
        ...titleValue(),
        blocks: {
          objectType: 'value',
          valueType: 'component',
          content: [
            {
              id: uuid(),
              componentId: component.id,
              values: {
                image: {
                  objectType: 'value',
                  valueType: 'reference',
                  content: {
                    en: [{ objectType: 'asset', id: inItem.id }],
                    de: [],
                  },
                },
                link: {
                  objectType: 'value',
                  valueType: 'reference',
                  content: { en: [], de: [] },
                },
              },
            },
          ],
        },
      },
    });
    await core.entries.create({
      projectId: project.id,
      collectionId: articles.id,
      values: {
        ...titleValue(),
        body: {
          objectType: 'value',
          valueType: 'mdast',
          content: {
            en: {
              type: 'root',
              children: [
                {
                  type: 'paragraph',
                  children: [
                    {
                      type: 'assetReference',
                      assetId: inMarkdown.id,
                      alt: 'The handbook',
                      title: null,
                    },
                  ],
                },
              ],
            },
            de: null,
          },
        },
      },
    });

    const { root, store } = await loadAssets({
      projectId: project.id,
      collections: [pages.id, articles.id],
    });

    expect(await Fs.pathExists(imagePathOf(root, inItem))).toBe(true);
    expect(await Fs.pathExists(publicPathOf(root, inMarkdown))).toBe(true);
    expect([...store.keys()].toSorted()).toEqual(
      [inItem.id, inMarkdown.id].toSorted()
    );
  });

  it('copies nothing for a Collection the site does not read', async function () {
    const { project, asset } = await referencingProject();
    // A second Collection, which is the only one this site reads
    const other = await createMarkdownCollection(project.id);

    const { root, store } = await loadAssets({
      projectId: project.id,
      collections: [other.id],
    });

    expect(await Fs.pathExists(imagePathOf(root, asset))).toBe(false);
    expect([...store.keys()]).toEqual([]);
  });

  it('refuses a Collection the Project does not hold, naming it', async function () {
    const { project, collection } = await referencingProject();

    await expectCoreError(
      loadAssets({ projectId: project.id, collections: ['posts'] }),
      'NotFound',
      '"posts"'
    );
    // Says what the Project does have, so a typo is obvious
    await expectCoreError(
      loadAssets({ projectId: project.id, collections: ['posts'] }),
      'NotFound',
      `"${collection.slug.plural}"`
    );
  });

  it('refuses a loader that names no Collection, where it is declared', async function () {
    const { project } = await referencingProject();

    let error: unknown = null;
    try {
      assetsLoader({ projectId: project.id, collections: [] });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('BadRequest');
    const message = error instanceof CoreError ? error.message : '';
    expect(message).toContain('name no Collection');
    expect(message).toContain('"website"');
  });

  it('lists each file it made public by its address on the site', async function () {
    const { project, collection, asset } = await referencingProject();
    const markdown = await createMarkdownCollection(project.id);
    const document = await createDocument(project.id);
    await core.entries.create({
      projectId: project.id,
      collectionId: markdown.id,
      values: {
        ...titleValue(),
        body: {
          objectType: 'value',
          valueType: 'mdast',
          content: {
            en: {
              type: 'root',
              children: [
                {
                  type: 'paragraph',
                  children: [
                    {
                      type: 'assetReference',
                      assetId: document.id,
                      alt: 'The handbook',
                      title: null,
                    },
                  ],
                },
              ],
            },
            de: null,
          },
        },
      },
    });

    const { lines } = await loadAssets({
      projectId: project.id,
      collections: [collection.id, markdown.id],
    });

    const listed = lines.filter((line) => line.message.includes('are public'));
    expect(listed.map((line) => line.level)).toEqual(['info']);
    expect(listed[0]?.message).toContain(
      `/elek/website/assets/${document.slug}.${document.extension}`
    );
    // An image reaches the output only where a page imports it, so it is
    // not among the files anybody can download
    expect(listed[0]?.message).not.toContain(asset.id);
  });

  it('says that no file is public when every referenced Asset is an image', async function () {
    const { project, collection } = await referencingProject();

    const { lines } = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
    });

    expect(summarize(lines)).toContain('info: No file of Project');
  });

  it('removes the file an earlier build copied once the last reference is gone', async function () {
    const { project, collection, asset, entry } = await referencingProject();
    const { root } = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
    });
    expect(await Fs.pathExists(imagePathOf(root, asset))).toBe(true);
    // A file of the site's own, which no build of this Project wrote
    const ownPath = Path.join(
      root,
      'src',
      'elek',
      'website',
      'images',
      'of-the-site.png'
    );
    await Fs.outputFile(ownPath, 'not ours');

    await core.entries.delete({
      projectId: project.id,
      collectionId: collection.id,
      id: entry.id,
    });
    // A build of a checkout that was built before, so the store it reads is
    // empty and the record of what was copied is what says so
    const second = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
    });

    expect(await Fs.pathExists(imagePathOf(root, asset))).toBe(false);
    expect(await Fs.pathExists(ownPath)).toBe(true);
    expect([...second.store.keys()]).toEqual([]);
  });

  it('takes the files of a publicDir it no longer writes into with it', async function () {
    const { project, collection } = await referencingProject();
    const markdown = await createMarkdownCollection(project.id);
    const document = await createDocument(project.id);
    await core.entries.create({
      projectId: project.id,
      collectionId: markdown.id,
      values: {
        ...titleValue(),
        body: {
          objectType: 'value',
          valueType: 'mdast',
          content: {
            en: {
              type: 'root',
              children: [
                {
                  type: 'paragraph',
                  children: [
                    {
                      type: 'assetReference',
                      assetId: document.id,
                      alt: 'The handbook',
                      title: null,
                    },
                  ],
                },
              ],
            },
            de: null,
          },
        },
      },
    });
    const collections = [collection.id, markdown.id];
    const { root } = await loadAssets({ projectId: project.id, collections });
    const first = publicPathOf(root, document);
    expect(await Fs.pathExists(first)).toBe(true);

    // The same build with the file saved somewhere else, which leaves the
    // first directory holding a file the site still serves
    await loadAssets({
      projectId: project.id,
      collections,
      root,
      publicDir: Path.join(root, 'public', 'downloads'),
    });

    expect(await Fs.pathExists(first)).toBe(false);
    expect(
      await Fs.pathExists(
        Path.join(
          root,
          'public',
          'downloads',
          `${document.slug}.${document.extension}`
        )
      )
    ).toBe(true);
  });

  it('removes a recorded file that somebody deleted already', async function () {
    const { project, collection, asset, entry } = await referencingProject();
    const { root } = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
    });
    // Cleaning the directory by hand is normal, it is a derived artifact
    await Fs.remove(imagePathOf(root, asset));
    await core.entries.delete({
      projectId: project.id,
      collectionId: collection.id,
      id: entry.id,
    });

    const { lines } = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
    });

    expect(lines.filter((line) => line.level === 'error')).toEqual([]);
    expect(await Fs.pathExists(imagePathOf(root, asset))).toBe(false);
  });

  it('warns about the files of a build that kept no record, naming both folders and the one deletion', async function () {
    const { project, collection } = await referencingProject();
    const root = tmpDirPath();
    // What a build of a version before the record left behind: a published
    // file this build can tell from a file of the site's own by nothing.
    // Either folder holding one is the same situation, so take the image
    // folder as well
    const left = Path.join(
      root,
      'public',
      'elek',
      'website',
      'assets',
      'handbook.pdf'
    );
    await Fs.outputFile(left, '%PDF-1.4 not a real pdf\n');
    const images = tmpDirPath();
    await Fs.outputFile(
      Path.join(images, 'src', 'elek', 'website', 'images', 'logo.png'),
      'not a real image'
    );
    const { lines: imagesOnly } = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root: images,
    });
    expect(
      imagesOnly
        .filter((line) => line.level === 'warn')
        .map((line) => line.message)
    ).toEqual([
      expect.stringContaining('no record of what an earlier build copied'),
    ]);

    const { lines } = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
    });

    const warnings = lines.filter((line) => line.level === 'warn');
    expect(warnings.map((line) => line.message)).toEqual([
      expect.stringContaining('no record of what an earlier build copied'),
    ]);
    expect(warnings[0]?.message).toContain(
      Path.join(root, 'src', 'elek', 'website', 'images')
    );
    expect(warnings[0]?.message).toContain(
      Path.join(root, 'public', 'elek', 'website', 'assets')
    );
    // Naming the two directories is half of it, saying what to do with
    // them the other half, and it is one deletion rather than a habit.
    // What to delete is what such a build copied, never the directory,
    // because the same state is a directory holding the site's own files
    expect(warnings[0]?.message).toContain(
      'Where a build before this version wrote into these directories, delete the files it copied there once, then build again.'
    );
    // Removing it is not this build's to do, so it stays published until
    // somebody deletes it
    expect(await Fs.pathExists(left)).toBe(true);

    // The record this sync wrote is what ends the warning, so it is said
    // once rather than on every build
    const { lines: again } = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
    });
    expect(again.filter((line) => line.level === 'warn')).toEqual([]);
  });

  it('asks only for what a build copied, where a directory holds the files of the site itself', async function () {
    const { project, collection, asset } = await referencingProject();
    const root = tmpDirPath();
    // The override `docs/usage.md` shows, pointed at two directories the
    // site keeps its own files in, on a checkout no build wrote into. The
    // same state as an upgraded checkout, with nothing of a build in it
    const logo = Path.join(root, 'src', 'media', 'logo.png');
    const pressKit = Path.join(root, 'public', 'downloads', 'press-kit.zip');
    await Fs.outputFile(logo, 'not a real image');
    await Fs.outputFile(pressKit, 'not a real zip');

    const { lines } = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
      imageDir: './src/media',
      publicDir: './public/downloads',
    });

    const warnings = lines.filter((line) => line.level === 'warn');
    expect(warnings.map((line) => line.message)).toEqual([
      expect.stringContaining('no record of what an earlier build copied'),
    ]);
    expect(warnings[0]?.message).toContain(Path.join(root, 'src', 'media'));
    expect(warnings[0]?.message).toContain(
      Path.join(root, 'public', 'downloads')
    );
    // Nothing a build copied is in either directory, so the warning asks
    // for the files of such a build rather than for what it found
    expect(warnings[0]?.message).toContain(
      'Where a build before this version wrote into these directories, delete the files it copied there once, then build again.'
    );
    expect(warnings[0]?.message).toContain(
      'A file of your own in a directory you point at is not one of them, so leave it where it is.'
    );
    // Both files are the site's own, and the build copies beside them
    expect(await Fs.pathExists(logo)).toBe(true);
    expect(await Fs.pathExists(pressKit)).toBe(true);
    expect(
      await Fs.pathExists(
        Path.join(root, 'src', 'media', `${asset.slug}.${asset.extension}`)
      )
    ).toBe(true);

    // The record of the first build ends the warning in this checkout, and
    // names neither file of the site's own, so no build removes them
    const { lines: again } = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
      imageDir: './src/media',
      publicDir: './public/downloads',
    });
    expect(again.filter((line) => line.level === 'warn')).toEqual([]);
    expect(await Fs.pathExists(logo)).toBe(true);
    expect(await Fs.pathExists(pressKit)).toBe(true);

    // Another checkout of the same site holds no record of its own, so it
    // meets the warning again. The record is a derived file and gitignored
    const fresh = tmpDirPath();
    await Fs.outputFile(Path.join(fresh, 'src', 'media', 'logo.png'), 'a logo');
    const { lines: elsewhere } = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root: fresh,
      imageDir: './src/media',
      publicDir: './public/downloads',
    });
    expect(
      elsewhere
        .filter((line) => line.level === 'warn')
        .map((line) => line.message)
    ).toEqual([
      expect.stringContaining('no record of what an earlier build copied'),
    ]);
  });

  it('writes nothing of its record while a sync copies and removes nothing', async function () {
    const { project, collection } = await referencingProject();
    const { root } = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
    });
    const recordPath = Path.join(
      root,
      'src',
      'elek',
      'website',
      'copied-assets.json'
    );
    const written = (await Fs.stat(recordPath)).mtimeMs;

    await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
    });

    // A write under src/ is what vite watches, so a dev server would sync
    // again for every sync that wrote one
    expect((await Fs.stat(recordPath)).mtimeMs).toBe(written);
  });

  it('refuses a record it cannot read, naming it and the two folders', async function () {
    const { project, collection, asset } = await referencingProject();
    const root = tmpDirPath();
    const recordPath = Path.join(
      root,
      'src',
      'elek',
      'website',
      'copied-assets.json'
    );
    // What a half-written file or a hand edit leaves
    await Fs.outputFile(recordPath, '{ "images": { "folder": "../..');

    const loaded = loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
    }).then(
      () => null,
      (caught: unknown) => caught
    );

    const error = await loaded;
    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual(
      'PreconditionFailed'
    );
    const message = error instanceof CoreError ? error.message : '';
    expect(message).toContain(recordPath);
    expect(message).toContain(
      Path.join(root, 'src', 'elek', 'website', 'images')
    );
    expect(message).toContain(
      Path.join(root, 'public', 'elek', 'website', 'assets')
    );
    // Nothing was copied before it refused, the image of the one Entry
    // included, which is where the record's own directory already is
    expect(await Fs.pathExists(imagePathOf(root, asset))).toBe(false);
    expect(await Fs.pathExists(Path.join(root, 'public', 'elek'))).toBe(false);
  });

  it('refuses a record naming a path outside the folders a build writes', async function () {
    const { project, collection } = await referencingProject();
    const root = tmpDirPath();
    await Fs.outputJson(
      Path.join(root, 'src', 'elek', 'website', 'copied-assets.json'),
      { images: { folder: '../../outside', names: ['secret.png'] } }
    );

    await expectCoreError(
      loadAssets({
        projectId: project.id,
        collections: [collection.id],
        root,
      }),
      'PreconditionFailed',
      'copied-assets.json'
    );
  });

  it('stops the build naming every Entry and field referencing an Asset the Project does not hold', async function () {
    const { project, collection, asset, entry } = await referencingProject();
    const second = await createEntry(project.id, collection.id, asset.id);
    const markdown = await createMarkdownCollection(project.id);
    const article = await core.entries.create({
      projectId: project.id,
      collectionId: markdown.id,
      values: { ...titleValue(), body: bodyReferencing(asset.id) },
    });
    const missing = uuid();

    /** Points one field of one Entry at the missing Asset, by hand */
    async function pointAtMissing(
      collectionId: string,
      entryId: string,
      values: Record<string, unknown>
    ) {
      const path = core.util.pathTo.entryFile(
        project.id,
        collectionId,
        entryId
      );
      const held = entryFileSchema.parse(await Fs.readJson(path));
      await Fs.outputJson(path, {
        ...held,
        values: { ...held.values, ...values },
      });
    }

    // An Entry's own Value never reaches that state through Core, because a
    // write and a sync both refuse it, so each file is written by hand.
    // The first Entry holds it in both languages of one field, which is one
    // field to repair rather than two
    await pointAtMissing(collection.id, entry.id, {
      [assetFieldSlug]: {
        objectType: 'value',
        valueType: 'reference',
        content: {
          en: [{ objectType: 'asset', id: missing }],
          de: [{ objectType: 'asset', id: missing }],
        },
      },
    });
    await pointAtMissing(collection.id, second.id, {
      [assetFieldSlug]: {
        objectType: 'value',
        valueType: 'reference',
        content: {
          en: [{ objectType: 'asset', id: missing }],
          de: [{ objectType: 'asset', id: asset.id }],
        },
      },
    });
    await pointAtMissing(markdown.id, article.id, {
      body: bodyReferencing(missing),
    });

    const error = await loadAssets({
      projectId: project.id,
      collections: [collection.id, markdown.id],
    }).then(
      () => null,
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('Conflict');
    const message = error instanceof CoreError ? error.message : '';
    expect(message).toContain(`"${missing}"`);
    // Every Entry and field holding one, each named once, so the message is
    // the list of what there is to repair
    const holders = message
      .split('\n')
      .filter((line) => line.startsWith('- Asset '))
      .toSorted();
    expect(holders).toEqual(
      [
        `- Asset "${missing}", referenced by Entry "${entry.id}" in field "${assetFieldSlug}"`,
        `- Asset "${missing}", referenced by Entry "${second.id}" in field "${assetFieldSlug}"`,
        `- Asset "${missing}", referenced by Entry "${article.id}" in field "body"`,
      ].toSorted()
    );
  });

  it('refuses an imageDir outside the Astro project before it copies anything', async function () {
    const { project, collection, asset } = await referencingProject();
    const root = tmpDirPath();
    const outside = tmpDirPath();

    const error = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
      imageDir: outside,
    }).then(
      () => null,
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('BadRequest');
    const message = error instanceof CoreError ? error.message : '';
    expect(message).toContain('imageDir');
    expect(message).toContain(outside);
    expect(await Fs.pathExists(Path.join(outside, `${asset.slug}.png`))).toBe(
      false
    );
  });

  it('refuses an imageDir inside Astro own public directory', async function () {
    const { project, collection } = await referencingProject();
    const root = tmpDirPath();

    const error = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
      // Astro publishes the original of every image below its public
      // directory beside the optimized copy, so every image would be public
      imageDir: Path.join(root, 'public', 'images'),
    }).then(
      () => null,
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('BadRequest');
    expect(error instanceof CoreError && error.message).toContain('imageDir');
    expect(await Fs.pathExists(Path.join(root, 'public'))).toBe(false);
  });

  it('refuses an imageDir inside the public directory whose name begins with ..', async function () {
    const { project, collection } = await referencingProject();
    const root = tmpDirPath();
    // A directory may be called that, and it is inside Astro's public
    // directory like any other, so it publishes every image as it is
    const imageDir = Path.join(root, 'public', '..media');

    const error = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
      imageDir,
    }).then(
      () => null,
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('BadRequest');
    const message = error instanceof CoreError ? error.message : '';
    expect(message).toContain('imageDir');
    expect(message).toContain(imageDir);
    expect(await Fs.pathExists(imageDir)).toBe(false);

    // A step out of the project is the other side of that boundary, and it
    // is refused for lying outside rather than inside
    const outside = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root: tmpDirPath(),
      imageDir: Path.join(root, '..', 'media'),
    }).then(
      () => null,
      (caught: unknown) => caught
    );
    expect(outside).toBeInstanceOf(CoreError);
    expect(outside instanceof CoreError ? outside.message : '').toContain(
      'lies outside the Astro project'
    );
  });

  it('saves into a publicDir whose name begins with .., which is inside', async function () {
    const { project, collection } = await referencingProject();
    const markdown = await createMarkdownCollection(project.id);
    const document = await createDocument(project.id);
    await core.entries.create({
      projectId: project.id,
      collectionId: markdown.id,
      values: { ...titleValue(), body: bodyReferencing(document.id) },
    });
    const root = tmpDirPath();
    const publicDir = Path.join(root, 'public', '..downloads');

    const { lines } = await loadAssets({
      projectId: project.id,
      collections: [collection.id, markdown.id],
      root,
      publicDir,
    });

    expect(lines.filter((line) => line.level === 'warn')).toEqual([]);
    expect(
      await Fs.pathExists(
        Path.join(publicDir, `${document.slug}.${document.extension}`)
      )
    ).toBe(true);
    // Below the root like any other directory, so what a build wrote there
    // is recorded and a later build can remove it again
    expect(
      await Fs.readJson(
        Path.join(root, 'src', 'elek', 'website', 'copied-assets.json')
      )
    ).toMatchObject({
      files: {
        folder: 'public/..downloads',
        names: [`${document.slug}.${document.extension}`],
      },
    });
  });

  it('refuses a publicDir outside Astro own public directory, naming both settings at once', async function () {
    const { project, collection } = await referencingProject();
    const root = tmpDirPath();

    const error = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
      imageDir: tmpDirPath(),
      publicDir: Path.join(root, 'src', 'downloads'),
    }).then(
      () => null,
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(CoreError);
    const message = error instanceof CoreError ? error.message : '';
    expect(message).toContain('publicDir');
    expect(message).toContain('imageDir');
    expect(message).toContain(Path.join(root, 'public'));
  });

  it('refuses the default publicDir on a site that renamed Astro own public directory', async function () {
    const { project, collection } = await referencingProject();
    const root = tmpDirPath();

    const error = await loadAssets({
      projectId: project.id,
      collections: [collection.id],
      root,
      // A site is free to call it something else, and then the default
      // publicDir of the Assets is served by nothing
      astroPublicDir: Path.join(root, 'static'),
    }).then(
      () => null,
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('BadRequest');
    expect(error instanceof CoreError && error.message).toContain('publicDir');
    expect(error instanceof CoreError && error.message).toContain(
      Path.join(root, 'static')
    );
  });

  it('keeps publishing what an earlier build wrote where Astro public directory lies outside the project', async function () {
    const { project, collection, asset } = await referencingProject();
    const markdown = await createMarkdownCollection(project.id);
    const document = await createDocument(project.id);
    await core.entries.create({
      projectId: project.id,
      collectionId: markdown.id,
      values: {
        ...titleValue(),
        body: {
          objectType: 'value',
          valueType: 'mdast',
          content: {
            en: {
              type: 'root',
              children: [
                {
                  type: 'paragraph',
                  children: [
                    {
                      type: 'assetReference',
                      assetId: document.id,
                      alt: 'The handbook',
                      title: null,
                    },
                  ],
                },
              ],
            },
            de: null,
          },
        },
      },
    });
    const root = tmpDirPath();
    const astroPublicDir = tmpDirPath();

    const { lines, store } = await loadAssets({
      projectId: project.id,
      collections: [collection.id, markdown.id],
      root,
      astroPublicDir,
      publicDir: astroPublicDir,
    });

    // The file is published, with a warning naming the setting, because
    // nothing there can be told from a file of the site's own
    expect(
      await Fs.pathExists(
        Path.join(astroPublicDir, `${document.slug}.${document.extension}`)
      )
    ).toBe(true);
    expect([...store.keys()].toSorted()).toEqual(
      [asset.id, document.id].toSorted()
    );
    const warnings = lines.filter((line) => line.level === 'warn');
    expect(warnings.map((line) => line.message)).toEqual([
      expect.stringContaining('publicDir'),
    ]);
    expect(warnings[0]?.message).toContain(astroPublicDir);
    // Nothing of that directory is recorded, so no later build removes a
    // file there that it cannot tell from one of the site's own
    expect(
      await Fs.readJson(
        Path.join(root, 'src', 'elek', 'website', 'copied-assets.json')
      )
    ).toEqual({
      images: {
        folder: 'src/elek/website/images',
        names: [`${asset.slug}.${asset.extension}`],
      },
    });
  });
});

describe('the Assets loader while astro dev runs', function () {
  it('brings an Asset in once an Entry the site reads references it', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createCollection(project.id);
    const asset = await createAsset(project.id);
    const handlers: Array<(path: string) => unknown> = [];
    const watcher: ContentWatcher = {
      add: () => undefined,
      on: (_event, handler) => {
        handlers.push(handler);
      },
    };
    const { context, store } = createLoaderContext({
      root: tmpDirPath(),
      watcher,
    });
    await elekAssetsLoader({
      config: { projects: { website: { id: project.id } } },
      project: 'website',
      collections: [collection.id],
    }).load(context);
    expect([...store.keys()]).toEqual([]);

    const entry = await createEntry(project.id, collection.id, asset.id);
    for (const handler of handlers) {
      handler(core.util.pathTo.entryFile(project.id, collection.id, entry.id));
    }

    await vi.waitFor(
      () => {
        if (!store.has(asset.id)) throw new Error('Not reloaded yet');
      },
      { timeout: 10000, interval: 20 }
    );
  });
});
