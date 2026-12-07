import Fs from 'fs-extra';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  createLoaderContext,
  logLevels as levels,
  type LoggedLine,
} from '../test/astro.js';
import core, { uuid, type Collection } from '../test/setup.js';
import {
  createAsset,
  createCollection,
  createComponent,
  createEntry,
  createProject,
  expectCoreError,
  createSingleEntryCollection,
  singleEntryValues,
  tmpDirPath,
} from '../test/util.js';
import { elekCollections } from './collections.js';
import { getCore } from './core.js';
import {
  elekAssetsLoader,
  elekEntriesLoader,
  hasImageExtension,
  SINGLE_ENTRY_ID,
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

describe('the Entries loader on a Single Entry', function () {
  it('stores the one Entry under a fixed id rather than under its own', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createSingleEntryCollection(project.id);
    const entry = await core.entries.create({
      projectId: project.id,
      collectionId: collection.id,
      values: singleEntryValues('+493012345678'),
    });

    const { store, lines } = await loadOnce(project.id, collection.id);

    // One item under an id the site writes rather than looks up, so the
    // Entry's own id and the slug of the Collection reach no page
    expect([...store.keys()]).toEqual([SINGLE_ENTRY_ID]);
    expect([...store.keys()]).not.toContain(entry.id);
    expect(store.get(SINGLE_ENTRY_ID)?.data).toEqual({
      phone: { en: '+493012345678', de: '+493012345678' },
    });
    expect(
      summarize(lines).filter((line) => !line.startsWith('info:'))
    ).toEqual([]);
  });

  it('stores nothing while it holds no Entry, and says so', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createSingleEntryCollection(project.id);

    const { store, lines } = await loadOnce(project.id, collection.id);

    // An empty Single Entry leaves getEntry() with nothing to answer,
    // which is undefined rather than a failed build
    expect([...store.keys()]).toEqual([]);
    expect(store.get(SINGLE_ENTRY_ID)).toBeUndefined();
    expect(summarize(lines)).toContain('warn: No Entries found');
  });

  it('reads the first Entry of a Collection written outside Core', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createSingleEntryCollection(project.id);
    const entry = await core.entries.create({
      projectId: project.id,
      collectionId: collection.id,
      values: singleEntryValues('+493012345678'),
    });
    // Core refuses a second Entry while the Collection holds one, so a
    // second one comes from a pull, a merge, two unserialized creates or
    // another writer, as here. The first one's Values, under an id of its own
    const second = uuid();
    await Fs.outputJson(
      core.util.pathTo.entryFile(project.id, collection.id, second),
      { ...entry, id: second }
    );

    const { store, lines } = await loadOnce(project.id, collection.id);

    const warnings = lines
      .filter((line) => line.level === 'warn')
      .map((line) => line.message);

    expect([...store.keys()]).toEqual([SINGLE_ENTRY_ID]);
    expect(warnings).toEqual([
      expect.stringContaining('is a Single Entry holding 2 Entries'),
    ]);
    // The warning is all a developer has to go on, so it says how a second
    // Entry gets there rather than denying that one can
    expect(warnings[0]).toContain("a sync of two editors' work can leave two");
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
    const { project, asset } = await readableProject();
    await breakFile(core.util.pathTo.assetFile(project.id, asset.id));
    const loader = elekAssetsLoader({
      config: { projects: { website: { id: project.id } } },
      project: 'website',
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
    const assetsLoader = elekAssetsLoader({ config, project: 'website' });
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
      'info: Reading Project',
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
