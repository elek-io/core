import type { ImageInputFormat } from 'astro';
import type { Loader, LoaderContext } from 'astro/loaders';
import { z } from '@hono/zod-openapi';
import Path from 'node:path';
import Url from 'node:url';
import Fs from 'fs-extra';
import { assetSchema, CoreError } from '../index.node.js';
import type { Asset } from '../schema/assetSchema.js';
import type { CollectionFile } from '../schema/collectionSchema.js';
import { makeComponentsContext } from '../schema/componentSchema.js';
import type { Entry } from '../schema/entrySchema.js';
import type { ProjectLanguages } from '../schema/projectSchema.js';
import {
  entryIssuesOf,
  isValueIssue,
  mappingIssuesOf,
} from '../util/destinationCheck.js';
import type { DestinationIssue } from '../util/destinationIssue.js';
import { copiedAssetsFileIn } from '../util/node.js';
import { collectReferencesInValue } from '../util/valueReferences.js';
import {
  buildEntryValuesSchema,
  buildEntryValuesTypeString,
} from './schema.js';
import { transformEntryValues } from './transform.js';
import {
  assertElekConfig,
  readDeclaration,
  type ElekConfig,
} from './elekConfig.js';
import {
  readCopiedAssets,
  staleFilesOf,
  writeCopiedAssets,
  type CopiedAssets,
} from './copiedAssets.js';
import {
  readCollectionsOf,
  readEntriesPlan,
  readTakenEntries,
  selectCollections,
  type EntriesPlan,
} from './siteContent.js';
import { readSiteContract } from './siteContract.js';
import { getCore, ensureProjectAvailable, logReadingProject } from './core.js';
import { watchContent } from './watch.js';
import { toPascalCase } from '../cli/util.js';
import { refuseUnreadable } from '../util/unreadable.js';

export interface ElekAssetsLoaderProps<T extends ElekConfig> {
  /** The elek config, also imported by astro.config */
  config: T;
  /** Alias of the Project in config.projects */
  project: keyof T['projects'] & string;
  /**
   * The Collections this site reads, by plural slug or id, the Contract's
   * own where the Project is declared with a `destination`. Only the Assets
   * their Entries reference are copied into the site, so a Collection left
   * out publishes nothing of its own. A name matching none throws
   * `NotFound`, and an empty list `BadRequest` where the loader is declared.
   */
  collections: string[];
  /**
   * Where the binaries of image Assets are saved, so Astro can process
   * them. Has to be inside the Astro project and outside Astro's own
   * `publicDir`. A relative path resolves against the Astro project root.
   *
   * @default 'src/elek/<alias>/images'
   */
  imageDir?: string;
  /**
   * Where the binaries of every other Asset are saved. Has to be
   * inside Astro's own `publicDir`, that is what serves them. A
   * relative path resolves against the Astro project root.
   *
   * @default 'public/elek/<alias>/assets'
   */
  publicDir?: string;
}

export interface ElekEntriesLoaderProps<T extends ElekConfig> {
  /** The elek config, also imported by astro.config */
  config: T;
  /** Alias of the Project in config.projects */
  project: keyof T['projects'] & string;
  /**
   * The Collection's id or its plural slug, the pair `resolveCollectionId`
   * accepts and the slug the derived collection key is built from. A miss
   * throws `NotFound` while the collection loads, not at config time.
   */
  collectionIdOrSlug: string;
}

/**
 * Where a Project saves its image binaries when the loader is left to decide.
 * Below `src/` so `astro:assets` can pick them up, and per alias so two
 * Projects never write into the same directory.
 *
 * Exported for this file's tests. Nothing re-exports it, so it is not part of
 * the astro entry's surface.
 */
export function defaultImageDir(alias: string): string {
  return Path.join('src', 'elek', alias, 'images');
}

/**
 * Where a Project saves every other binary. Below `public/`, which Astro
 * copies into the build as it is, so they keep a stable URL.
 *
 * Exported for this file's tests, the same as `defaultImageDir` above.
 */
export function defaultPublicDir(alias: string): string {
  return Path.join('public', 'elek', alias, 'assets');
}

/**
 * The extensions Astro's image pipeline processes, mirroring its own
 * VALID_SUPPORTED_FORMATS. `apng` is in its input list from 7.2.5 on and in
 * that one on no release, so it is false here and takes the non-image route.
 *
 * `Record<ImageInputFormat, boolean>` ties the keys to Astro's public type,
 * and the index signature beside it holds a format the floor does not know.
 *
 * @see ../../contributing/astro-entry.md
 */
const imageExtensions: Record<ImageInputFormat, boolean> &
  Record<string, boolean> = {
  apng: false,
  avif: true,
  gif: true,
  jpeg: true,
  jpg: true,
  png: true,
  svg: true,
  tiff: true,
  webp: true,
};

/**
 * Whether Astro's image pipeline processes this extension.
 *
 * An extension it does not strips the marker and leaves a relative path
 * nothing resolves, and one it only accepts as an input fails the image
 * service, see `../../contributing/astro-entry.md`.
 *
 * Exported for this file's tests. Nothing re-exports it, so it is not part of
 * the astro entry's surface.
 */
export function hasImageExtension(extension: string): boolean {
  return imageExtensions[extension.toLowerCase()] === true;
}

/**
 * The store id the one Entry of a Collection that holds one is kept under,
 * so a site reads it with `getEntry("<alias><Slug>", "single")` rather than
 * looking an id up. A Collection holding a list keeps every Entry under its
 * own id.
 *
 * Exported for this file's tests. Nothing re-exports it, so it is not part of
 * the astro entry's surface, and `docs/usage.md` names the string itself.
 */
export const ONE_ENTRY_STORE_ID = 'single';

/**
 * Astro's marker for "resolve this string as an image import". Astro's
 * own image() schema helper emits the same prefix, the content store
 * picks it up and the runtime replaces the value with the resolved
 * ImageMetadata.
 *
 * @see ../../contributing/astro-entry.md
 */
const IMAGE_IMPORT_PREFIX = '__ASTRO_IMAGE_';

/**
 * Expresses a path below `from` the way Astro wants it: relative and
 * with forward slashes on every platform. Null when the path is not
 * below `from` at all.
 */
function toRelativePosix(from: string, path: string): string | null {
  const relative = Path.relative(from, path);
  // A step out of `from` is ".." on its own or in front of a separator. A
  // directory named "..media" begins with the same two characters and is
  // below `from` like any other
  if (
    relative === '..' ||
    relative.startsWith(`..${Path.sep}`) ||
    Path.isAbsolute(relative)
  ) {
    return null;
  }
  return relative.split(Path.sep).join('/');
}

/**
 * What a reload follows while `astro dev` runs: the Collection of the Project
 * the Entries come from, and the Destination whose Mapping decides which
 * Value fills which field of the Contract. The Collection is undefined where
 * nothing fills the collection, the Destination for a site that reads a
 * Project's own Collections.
 */
interface WatchedSources {
  collectionId: string | undefined;
  destinationId: string | undefined;
}

/**
 * Astro content loader for elek.io Assets, which copies the binary of every
 * Asset the content this site reads references into the Astro project as
 * `<slug>.<extension>`: an image below `imageDir` so `astro:assets` processes
 * it, every other file below `publicDir` so Astro serves it. An Asset nothing
 * it reads references is neither copied nor stored, and a file an earlier
 * build copied and this one does not is removed. Refuses an `imageDir` or
 * `publicDir` Astro cannot use before copying anything, and a reference to an
 * Asset the Project does not hold.
 *
 * @see ../../docs/usage.md
 */
export function elekAssetsLoader<const T extends ElekConfig>(
  props: ElekAssetsLoaderProps<T>
): Loader {
  assertElekConfig(props.config);
  const alias = props.project;
  const { id: projectId } = readDeclaration(props.config, alias);
  // Copying what nothing references is copying nothing, which no setting
  // should do without saying so. A config built by hand reaches this with no
  // list at all, and elekCollections(config) on a Project that holds no
  // Collection with an empty one, so the message names a way out for each
  if (
    Array.isArray(props.collections) === false ||
    props.collections.length === 0
  ) {
    throw CoreError.badRequest(
      `The Assets of Project "${alias}" name no Collection, so no Asset would be copied. Name every Collection the site reads, in the "collections" of elekCollections() or of the loader, or leave the Assets of "${alias}" out. A Project that holds no Collection has none to name, so add the Collection the site reads to the Project first.`
    );
  }

  /**
   * Which Assets the Entries this site reads reference, by the Asset's id and
   * with every Entry and field holding one. Read through Core itself, because
   * Astro decides the order of the loaders, and through the calls the Entries
   * loader reads through, so the two agree on what the site holds.
   */
  const readReferences = async (
    core: ReturnType<typeof getCore>
  ): Promise<{
    references: Map<string, AssetReference[]>;
    watched: WatchedSources[];
  }> => {
    const site = await readSiteContract({ core, config: props.config, alias });
    const holder =
      site === undefined
        ? `Project "${alias}"`
        : `the Contract "${site.contract.name}" of Project "${alias}"`;
    const held =
      site === undefined
        ? await readCollectionsOf(core, projectId, alias)
        : site.contract.collections;
    const references = new Map<string, AssetReference[]>();
    const watched: WatchedSources[] = [];

    for (const collection of selectCollections(
      held,
      props.collections,
      holder
    )) {
      const plan = await readEntriesPlan({
        core,
        config: props.config,
        alias,
        collectionIdOrSlug: collection.id,
      });
      const { taken } = await readTakenEntries({
        core,
        config: props.config,
        alias,
        plan,
      });
      watched.push({
        collectionId: plan.source?.id,
        destinationId: plan.through?.destination.id,
      });
      for (const { entry, values } of taken) {
        for (const [fieldSlug, value] of Object.entries(values)) {
          for (const found of collectReferencesInValue(value, fieldSlug, [])) {
            if (found.refKind !== 'asset') {
              continue;
            }
            addReference(references, found.id, {
              entryId: entry.id,
              fieldSlug: found.fieldSlug,
            });
          }
        }
      }
    }
    return { references, watched };
  };

  /**
   * Copies the referenced Assets into the store and onto disk, removes what
   * an earlier build recorded and this one does not, and says which files it
   * made public. Runs on load and again on every change in dev.
   */
  const syncAssets = async (
    context: LoaderContext
  ): Promise<WatchedSources[]> => {
    // Relative paths belong to the Astro project, not to whatever
    // directory the build was started from
    const root = Url.fileURLToPath(context.config.root);
    const astroPublicDir = Url.fileURLToPath(context.config.publicDir);
    const imageDir = Path.resolve(
      root,
      props.imageDir ?? defaultImageDir(alias)
    );
    const publicDir = Path.resolve(
      root,
      props.publicDir ?? defaultPublicDir(alias)
    );
    // Before anything is read, listed or copied, because a folder Astro
    // cannot use publishes every image or serves nothing at all
    assertDirsUsable({ alias, root, astroPublicDir, imageDir, publicDir });

    const core = getCore();
    await ensureProjectAvailable(core, alias, projectId);
    await logReadingProject(core, projectId, (message) =>
      context.logger.info(message)
    );
    context.logger.info(
      `Loading elek.io Assets of Project "${alias}", saving images to "${imageDir}" and every other file to "${publicDir}"`
    );

    const recordPath = copiedAssetsFileIn(root, alias);
    const recorded = await readCopiedAssets({
      path: recordPath,
      alias,
      imageDir,
      publicDir,
    });
    // A build before the record existed copied files this one cannot tell
    // from the site's own, so it says what it found rather than removing it,
    // and asks only for the files such a build copied
    const hasRecord =
      recorded.images !== undefined || recorded.files !== undefined;
    if (
      hasRecord === false &&
      ((await holdsAnything(imageDir)) || (await holdsAnything(publicDir)))
    ) {
      context.logger.warn(
        `The Assets of Project "${alias}" have no record of what an earlier build copied, while "${imageDir}" or "${publicDir}" already holds files. A build removes only the files its own record names, so a file that a build before this version copied there stays in the site and is still served. Where a build before this version wrote into these directories, delete the files it copied there once, then build again. A file of your own in a directory you point at is not one of them, so leave it where it is.`
      );
    }

    const {
      list: assets,
      total,
      unreadable,
    } = await core.assets.list({
      projectId,
      limit: 0,
    });
    refuseUnreadable(unreadable, `Assets of Project "${alias}"`);
    if (total === 0) {
      context.logger.warn('No Assets found');
    } else {
      context.logger.info(`Found ${total} Assets`);
    }

    const { references, watched } = await readReferences(core);
    assertEveryReferenceHeld(alias, assets, references);
    const copied = assets.filter((asset) => references.has(asset.id));
    context.logger.info(
      `The content this site reads references ${copied.length} of them, and those are the ones copied into the site`
    );

    const names: Record<CopiedKind, string[]> = { images: [], files: [] };
    const addresses: string[] = [];
    for (const asset of copied) {
      const isImage = hasImageExtension(asset.extension);
      // Named by its slug, which is what the editor chose to see in the
      // site's URL, rather than by the id the Project stores it under
      const fileName = `${asset.slug}.${asset.extension}`;
      names[isImage ? 'images' : 'files'].push(fileName);
      const absoluteAssetFilePath = Path.join(
        isImage ? imageDir : publicDir,
        fileName
      );

      // Astro resolves an image relative to the entry's filePath, and
      // serves a public file at its path below the public directory
      const filePath = toRelativePosix(root, absoluteAssetFilePath);
      const publicPath = toRelativePosix(astroPublicDir, absoluteAssetFilePath);
      const href =
        isImage || publicPath === null
          ? null
          : Path.posix.join(context.config.base, publicPath);
      if (href !== null) {
        addresses.push(href);
      }

      const data = {
        ...asset,
        absolutePath: absoluteAssetFilePath,
        src:
          isImage && filePath !== null
            ? `${IMAGE_IMPORT_PREFIX}./${fileName}`
            : null,
        href,
      };
      const digest = context.generateDigest(data);

      // Skip unchanged Assets, but only when the file is still on disk -
      // the output directory may have been cleaned since the digest
      // was last stored.
      const existing = context.store.get(asset.id);
      if (
        existing?.digest === digest &&
        (await Fs.pathExists(absoluteAssetFilePath))
      ) {
        continue;
      }

      await Fs.ensureDir(Path.dirname(absoluteAssetFilePath));
      await core.assets.save({
        projectId,
        id: asset.id,
        filePath: absoluteAssetFilePath,
      });

      const parsed = await context.parseData({ id: asset.id, data });
      context.store.set({
        id: asset.id,
        data: parsed,
        digest,
        ...(filePath === null ? {} : { filePath }),
      });
    }

    // Anybody can read a file below the public directory, whether a page
    // links it or not, so a build says which ones it put there
    if (addresses.length === 0) {
      context.logger.info(`No file of Project "${alias}" is public`);
    } else {
      context.logger.info(
        `These files of Project "${alias}" are public, so anyone who knows the address can download them and a search engine can index them: "${addresses.join('", "')}"`
      );
    }

    // Remove store entries for Assets the site does not read any more.
    const kept = new Set(copied.map(({ id }) => id));
    for (const id of context.store.keys()) {
      if (!kept.has(id)) context.store.delete(id);
    }

    const wrote = {
      ...recordOfFolder({
        root,
        kind: 'images',
        folder: imageDir,
        names: names.images,
        onOutside: (message) => context.logger.warn(message),
        alias,
      }),
      ...recordOfFolder({
        root,
        kind: 'files',
        folder: publicDir,
        names: names.files,
        onOutside: (message) => context.logger.warn(message),
        alias,
      }),
    };
    const stale = staleFilesOf({ root, recorded, wrote });
    for (const path of stale) {
      await Fs.remove(path);
    }
    if (stale.length > 0) {
      context.logger.info(
        `Removed what an earlier build copied and this one does not: "${stale
          .map((path) => toRelativePosix(root, path) ?? path)
          .join('", "')}"`
      );
    }
    await writeCopiedAssets({ path: recordPath, recorded, wrote });

    context.logger.info('Finished loading Assets');
    return watched;
  };

  return {
    name: 'elek-assets',
    // Nothing to await, the Asset shape is the same for every Project.
    // The signature is Astro's.
    createSchema: () => {
      return Promise.resolve({
        schema: assetSchema.extend({
          src: z.string().nullable(),
          href: z.string().nullable(),
        }),
        // The schema validates what the loader stores, a marker string.
        // Astro replaces it with the resolved ImageMetadata before a
        // consumer ever sees it, so the declared type is the resolved
        // one. Astro's own image() helper does exactly the same.
        types: [
          `import type { Asset } from '@elek-io/core';`,
          `import type { ImageMetadata } from 'astro';`,
          ``,
          `export type Entry = Asset & {`,
          `  /** The Astro image of an image Asset, null for every other Asset */`,
          `  src: ImageMetadata | null;`,
          `  /** The public URL of every other Asset, null for an image Asset */`,
          `  href: string | null;`,
          `};`,
          ``,
        ].join('\n'),
      });
    },
    load: async (context) => {
      const watched = await syncAssets(context);

      // In dev the Desktop app keeps editing the Project, so reload when its
      // Assets change, and when an Entry or a Mapping deciding which of them
      // the site references changes, instead of waiting for a restart
      if (context.watcher) {
        const core = getCore();
        watchContent({
          watcher: context.watcher,
          paths: [
            core.util.pathTo.assets(projectId),
            ...watchedPathsOf(core, projectId, watched),
          ],
          onChange: async () => {
            await syncAssets(context);
          },
          onError: (error) =>
            context.logger.error(
              `Reloading the Assets of Project "${alias}" failed: ${String(error)}`
            ),
        });
      }
    },
  };
}

/**
 * Astro content loader for elek.io Collection Entries, which also supplies
 * Astro with the Collection's schema and its generated `Entry` type, built
 * from the content model once, when Astro loads the content config. A Single
 * Entry's one Entry goes under `single`, nothing while it holds none. A
 * Project declared with a `destination` is read in the shape of the site's
 * own Contract, and whatever does not fit it stops the build, as does an
 * Entry or a Component Core cannot read. In dev it reloads Entries as they
 * change, and a model change asks for a restart of the dev server instead.
 *
 * @see ../../docs/usage.md
 */
export function elekEntriesLoader<const T extends ElekConfig>(
  props: ElekEntriesLoaderProps<T>
): Loader {
  assertElekConfig(props.config);
  const alias = props.project;
  const { id: projectId, destination } = readDeclaration(props.config, alias);
  /**
   * Whether the site reads this Project through a Destination, which takes
   * the collection's slug from the site's own Contract and the Project's
   * Collection from the Mapping rather than from a slug of the Project.
   */
  const readsContract = destination !== undefined;
  /**
   * How every line of this loader names the collection it reports on, set by
   * the last plan that was read. A site reading through a Destination is told
   * the Collection of the Contract, the one its own code names, because the
   * Project holds no Collection of that name.
   */
  let holding = `Collection "${props.collectionIdOrSlug}" of Project "${alias}"`;
  const restartMessage = (): string => {
    return `The content model of ${holding} changed. Astro builds a collection's schema and types once, when it loads the content config, so restart the dev server to pick them up. Entries are not reloaded until then.`;
  };

  /**
   * Fingerprint of the content model the schema and types were built
   * from, taken when Astro asked for them. Undefined until then, and in
   * a build it never matters, nothing reloads there.
   */
  let modelDigest: string | undefined;
  /**
   * The Collection of the Project the schema was built against. Astro names
   * the collection after a plural slug, so a reload that resolves to another
   * Collection, or to none, needs a restart just like a model change.
   */
  let collectionId: string | undefined;
  /**
   * The Destination the schema was built through, so a reload watches its
   * Mapping beside the Entries. Undefined for a site reading a Project's own
   * Collections, which has none.
   */
  let destinationId: string | undefined;

  /**
   * Throws `BadRequest` naming every Collection, required field and Entry the
   * site's Contract does not find in the Project, and why, in one error
   * rather than on the first one it meets. A Collection of the Contract
   * holding one Entry that is filled from several is named too, and so is an
   * Entry pointing at one the website does not take.
   *
   * Only this Collection's half of the Mapping is read, because every other
   * Collection of the Contract is its own derived collection's to report.
   */
  const assertFits = (
    through: NonNullable<EntriesPlan['through']>,
    source: CollectionFile | undefined,
    entries: readonly Entry[],
    languages: ProjectLanguages,
    takers: ReadonlyMap<string, readonly string[]>
  ): void => {
    const mine = (issue: DestinationIssue): boolean => {
      return issue.contractCollectionId === through.collection.id;
    };
    const issues: DestinationIssue[] = mappingIssuesOf({
      destinationId: through.destination.id,
      contract: through.contract,
      mapping: through.destination.mapping,
      collections: source === undefined ? [] : [source],
      languages,
    }).filter(mine);
    if (source !== undefined) {
      for (const entry of entries) {
        issues.push(
          ...entryIssuesOf({
            destinationId: through.destination.id,
            contract: through.contract,
            mapping: through.destination.mapping,
            collection: source,
            entry,
            languages,
            entryTakers: takers,
          }).filter(mine)
        );
      }
    }
    // A Value issue carries zod's own wording, which says what is wrong
    // without saying where, so the field and the language go in front of it
    const named = issues.map((issue) => {
      if (isValueIssue(issue) === false) {
        return `- ${issue.message}`;
      }
      const language =
        issue.language === undefined ? '' : ` in "${issue.language}"`;
      return `- Entry "${issue.entryId}", field "${issue.contractFieldSlug}"${language}: ${issue.message}`;
    });
    // The Contract states how many Entries a Collection holds as well as
    // what they hold, so several of them filling one Entry fits no better
    // than a missing field. Which one the site would read is arbitrary.
    if (
      through.collection.holdsOneEntry &&
      source !== undefined &&
      entries.length > 1
    ) {
      named.push(
        `- The Collection "${through.collection.slug.plural}" of the Contract holds one Entry, and Collection "${source.slug.plural}" of Project "${alias}" fills it with ${entries.length} Entries, ${entryIdsOf(entries)}, of which the site would read an arbitrary one. Leave one Entry there, or fill it from a Collection that holds one Entry.`
      );
    }
    if (named.length === 0) {
      return;
    }
    const at =
      through.versionInUse === through.contract.version
        ? `version ${through.contract.version}`
        : `version ${through.contract.version} while the website uses ${through.versionInUse}`;
    throw CoreError.badRequest(
      `Collection "${through.collection.slug.plural}" of the Contract "${through.contract.name}" at ${at} is not filled by Project "${alias}" through Destination "${through.destination.name}":\n${named.join('\n')}`
    );
  };

  /**
   * Reads every Entry of the Collection into the store, returning the
   * Collection of the Project they came from. Runs on load and again on
   * every change in dev.
   *
   * Stops short when the content model no longer matches the schema
   * Astro built at startup. Reloading would validate Entries against a
   * schema that does not describe them any more, which either strips a
   * new field silently or fails on a removed one. Neither is worth
   * doing, and neither is fixable without a restart, so it says so.
   */
  const syncEntries = async (
    context: LoaderContext,
    isReload = false
  ): Promise<WatchedSources> => {
    const core = getCore();
    await ensureProjectAvailable(core, alias, projectId);
    await logReadingProject(core, projectId, (message) =>
      context.logger.info(message)
    );
    let knownCollectionId: string | undefined;
    if (readsContract === false && collectionId !== undefined) {
      const current = await core.collections
        .resolveCollectionId({ projectId, idOrSlug: props.collectionIdOrSlug })
        .catch((error: unknown) => {
          if (error instanceof CoreError && error.type === 'NotFound') {
            return null;
          }
          throw error;
        });
      if (current !== collectionId) {
        context.logger.warn(
          `${holding} was renamed or replaced. Astro names a collection after the plural slug when it loads the content config, so restart the dev server to pick it up. Entries are not reloaded until then.`
        );
        return { collectionId, destinationId };
      }
      knownCollectionId = collectionId;
    }

    // Read after the guard above, never before: transforming an Entry
    // needs the Components to name each item's Component, and resolving
    // the Collection again here would throw rather than warn
    let plan: EntriesPlan;
    try {
      plan = await readEntriesPlan({
        core,
        config: props.config,
        alias,
        collectionIdOrSlug: props.collectionIdOrSlug,
        ...(knownCollectionId === undefined ? {} : { knownCollectionId }),
      });
      holding = plan.holding;
    } catch (error) {
      // On a reload the Destination or the site's own Contract moved under
      // the schema and the types Astro built once, which needs a restart
      // just as a model change does
      if (isReload && error instanceof CoreError && error.type === 'NotFound') {
        context.logger.warn(restartMessage());
        return { collectionId, destinationId };
      }
      throw error;
    }
    if (modelDigest !== undefined && plan.digest !== modelDigest) {
      context.logger.warn(restartMessage());
      return { collectionId, destinationId };
    }
    const componentsContext = makeComponentsContext(plan.components);

    context.logger.info(`Loading elek.io Entries of ${holding}`);

    const source = plan.source;
    // The website takes what its Mapping's conditions let through, so the
    // rest is neither stored nor checked. A site reads a website's content,
    // not the Project's
    const { total, taken, takers } = await readTakenEntries({
      core,
      config: props.config,
      alias,
      plan,
    });
    if (total === 0) {
      context.logger.warn('No Entries found');
    } else {
      context.logger.info(`Found ${total} Entries`);
    }
    if (taken.length < total) {
      context.logger.info(
        `The website takes ${taken.length} of them, as its Mapping says`
      );
    }

    // Before anything is stored, so a site never goes live with half a
    // Collection the website cannot take
    const through = plan.through;
    const entries = taken.map(({ entry }) => entry);
    if (through !== undefined && takers !== undefined) {
      assertFits(through, source, entries, plan.languages, takers);
    }

    // Such a Collection holds one Entry, which the site reads without
    // knowing its id. `entries.create` refuses a second one while the
    // Collection holds one, which another writer or two unserialized creates
    // get past, so which one the site reads is not decided and the build stops
    if (plan.holdsOneEntry && entries.length > 1) {
      throw CoreError.conflict(
        `Collection "${source?.id ?? props.collectionIdOrSlug}" of Project "${alias}" is set to hold one Entry, and ${entries.length} Entries are in it, ${entryIdsOf(entries)}, so which one the site reads is not decided. Delete all but one, then build again.`
      );
    }
    const seen = new Set<string>();
    for (const { entry, values: read } of taken) {
      const storeId = plan.holdsOneEntry ? ONE_ENTRY_STORE_ID : entry.id;
      seen.add(storeId);
      // Read in the Contract's shape where the site names a Destination, so
      // the site's code never names the Project's own slugs
      const values = transformEntryValues(read, componentsContext, entry.id);
      const digest = context.generateDigest(values);

      // Skip re-validating Entries whose data has not changed.
      const existing = context.store.get(storeId);
      if (existing?.digest === digest) continue;

      const parsed = await context.parseData({ id: storeId, data: values });
      context.store.set({ id: storeId, data: parsed, digest });
    }

    // Remove store entries for Entries that no longer exist in the Collection.
    for (const id of context.store.keys()) {
      if (!seen.has(id)) context.store.delete(id);
    }

    context.logger.info('Finished loading Entries');
    return {
      collectionId: source?.id,
      destinationId: plan.through?.destination.id,
    };
  };

  return {
    name: 'elek-entries',
    createSchema: async () => {
      const core = getCore();
      await ensureProjectAvailable(core, alias, projectId);
      const plan = await readEntriesPlan({
        core,
        config: props.config,
        alias,
        collectionIdOrSlug: props.collectionIdOrSlug,
      });
      holding = plan.holding;

      // Remembered so a reload can tell that the model moved on
      modelDigest = plan.digest;
      collectionId = plan.source?.id;
      destinationId = plan.through?.destination.id;

      return {
        schema: buildEntryValuesSchema(
          plan.fieldDefinitions,
          plan.languages,
          plan.components
        ),
        types: buildEntryValuesTypeString(
          plan.fieldDefinitions,
          plan.languages,
          plan.components,
          toPascalCase(plan.pluralSlug)
        ),
      };
    },
    load: async (context) => {
      const watched = await syncEntries(context);

      // In dev the Desktop app keeps editing the Project, so reload
      // when this Collection's Entries change instead of waiting for a
      // restart. The Components are watched too, not to reload them but
      // to notice a model change that never touches an Entry, like
      // renaming a Component field. The Destination goes with them, so a
      // Mapping edited in the app reaches the digest check rather than
      // leaving the page on the Mapping it was built with. No path covers
      // .git, so a commit does not trigger a reload by itself.
      if (context.watcher) {
        const core = getCore();
        watchContent({
          watcher: context.watcher,
          paths: [
            ...(watched.collectionId === undefined
              ? []
              : [core.util.pathTo.entries(projectId, watched.collectionId)]),
            ...(watched.destinationId === undefined
              ? []
              : [
                  core.util.pathTo.destination(
                    projectId,
                    watched.destinationId
                  ),
                ]),
            core.util.pathTo.components(projectId),
          ],
          onChange: async () => {
            await syncEntries(context, true);
          },
          onError: (error) =>
            context.logger.error(
              `Reloading the Entries of ${holding} failed: ${String(error)}`
            ),
        });
      }
    },
  };
}

/** The ids of Entries in quotes, joined for a sentence */
function entryIdsOf(entries: readonly Entry[]): string {
  const quoted = entries.map(({ id }) => `"${id}"`);
  const last = quoted.pop();
  return quoted.length === 0
    ? (last ?? '')
    : `${quoted.join(', ')} and ${last ?? ''}`;
}

/** One Entry and field of it holding a reference to an Asset */
interface AssetReference {
  entryId: string;
  fieldSlug: string;
}

/** The two kinds of binary a build writes, each into its own folder */
type CopiedKind = 'images' | 'files';

/**
 * Notes one Entry and field referencing an Asset, which two languages of one
 * field hold twice and the build names once.
 */
function addReference(
  references: Map<string, AssetReference[]>,
  assetId: string,
  holder: AssetReference
): void {
  const holders = references.get(assetId) ?? [];
  const isKnown = holders.some(
    (other) =>
      other.entryId === holder.entryId && other.fieldSlug === holder.fieldSlug
  );
  if (isKnown === false) {
    holders.push(holder);
  }
  references.set(assetId, holders);
}

/**
 * Throws `BadRequest` naming every folder setting Astro cannot use, before a
 * build reads or copies anything. An `imageDir` outside the project is not
 * processed, one inside Astro's `publicDir` publishes every image unprocessed
 * beside its processed copy, and a `publicDir` outside Astro's serves nothing.
 */
function assertDirsUsable(props: {
  alias: string;
  root: string;
  astroPublicDir: string;
  imageDir: string;
  publicDir: string;
}): void {
  const refused: string[] = [];
  if (toRelativePosix(props.root, props.imageDir) === null) {
    refused.push(
      `- imageDir "${props.imageDir}" lies outside the Astro project "${props.root}", so Astro cannot process an image saved there. Point it inside the project.`
    );
  } else if (toRelativePosix(props.astroPublicDir, props.imageDir) !== null) {
    refused.push(
      `- imageDir "${props.imageDir}" lies inside Astro's public directory "${props.astroPublicDir}", which is published as it is, so every image would be public unprocessed beside its processed copy. Point it outside.`
    );
  }
  if (toRelativePosix(props.astroPublicDir, props.publicDir) === null) {
    refused.push(
      `- publicDir "${props.publicDir}" lies outside Astro's public directory "${props.astroPublicDir}", which is what serves a file, so nothing saved there would be served. Point it inside.`
    );
  }
  if (refused.length === 0) {
    return;
  }
  throw CoreError.badRequest(
    `The Assets of Project "${props.alias}" cannot be saved where they are pointed:\n${refused.join('\n')}`
  );
}

/**
 * Throws `Conflict` naming every Entry and field that references an Asset the
 * Project does not hold, rather than building a site linking a file that is
 * not there. An Entry's own Value never reaches that state through Core,
 * because a write and a sync both refuse it.
 */
function assertEveryReferenceHeld(
  alias: string,
  assets: readonly Asset[],
  references: ReadonlyMap<string, readonly AssetReference[]>
): void {
  const held = new Set(assets.map(({ id }) => id));
  const missing = [...references].filter(([id]) => held.has(id) === false);
  if (missing.length === 0) {
    return;
  }
  const named = missing.flatMap(([id, holders]) =>
    holders.map(
      (holder) =>
        `- Asset "${id}", referenced by Entry "${holder.entryId}" in field "${holder.fieldSlug}"`
    )
  );
  throw CoreError.conflict(
    `Project "${alias}" does not hold every Asset the content this site reads references:\n${named.join('\n')}\nRestore each Asset, or remove the reference to it, then build again.`
  );
}

/**
 * Whether a folder holds anything at all, which a folder that is not there
 * or cannot be read does not. Read where no record was kept, to say what the
 * folder holds rather than which build put it there: a folder the site keeps
 * its own files in holds files as well. A folder this build cannot read says
 * nothing here and fails at the copy instead.
 */
async function holdsAnything(folder: string): Promise<boolean> {
  const held = await Fs.readdir(folder).catch(() => [] as string[]);
  return held.length > 0;
}

/**
 * What this build wrote into one folder, for the record, and nothing for a
 * folder it cannot express below the root.
 *
 * @see ../../contributing/astro-entry.md
 */
function recordOfFolder(props: {
  root: string;
  kind: CopiedKind;
  folder: string;
  names: string[];
  alias: string;
  onOutside: (message: string) => void;
}): CopiedAssets {
  const folder = toRelativePosix(props.root, props.folder);
  if (folder === null) {
    const setting = props.kind === 'images' ? 'imageDir' : 'publicDir';
    props.onOutside(
      `The ${setting} of the Assets of Project "${props.alias}" is "${props.folder}", outside the Astro project "${props.root}", which only Astro's own publicDir lying outside the project leads to. So this build keeps publishing what an earlier build copied there and removes nothing. Point Astro's publicDir inside the project to have them removed again.`
    );
    return {};
  }
  const copied = { folder, names: props.names.toSorted() };
  return props.kind === 'images' ? { images: copied } : { files: copied };
}

/** The Collection and Destination folders a reload in dev follows */
function watchedPathsOf(
  core: ReturnType<typeof getCore>,
  projectId: string,
  watched: readonly WatchedSources[]
): string[] {
  const paths = new Set<string>();
  for (const one of watched) {
    if (one.collectionId !== undefined) {
      paths.add(core.util.pathTo.entries(projectId, one.collectionId));
    }
    if (one.destinationId !== undefined) {
      paths.add(core.util.pathTo.destination(projectId, one.destinationId));
    }
  }
  return [...paths];
}
