import type { CollectionFile } from '../schema/collectionSchema.js';
import type { Component } from '../schema/componentSchema.js';
import type { Entry } from '../schema/entrySchema.js';
import {
  flattenFieldDefinitions,
  type FieldDefinition,
} from '../schema/fieldSchema.js';
import type { ProjectLanguages } from '../schema/projectSchema.js';
import type { Value } from '../schema/valueSchema.js';
import {
  contractValuesOf,
  entryTakers,
  takesEntry,
} from '../util/destinationCheck.js';
import { CoreError } from '../util/shared.js';
import { refuseUnreadable } from '../util/unreadable.js';
import type { getCore } from './core.js';
import { readDeclaration, type ElekConfig } from './elekConfig.js';
import { buildModelDigest } from './schema.js';
import {
  contractCollectionOf,
  readSiteContract,
  type SiteContract,
} from './siteContract.js';

/**
 * What one sync of a collection reads: where the Entries come from, what the
 * schema and the types describe, and what the site reads them through.
 */
export interface EntriesPlan {
  /**
   * The Collection of the Project the Entries come from, undefined where a
   * Mapping fills the Contract's Collection from nothing
   */
  source: CollectionFile | undefined;
  /** Whether the collection holds the one Entry a site reads under `single` */
  isSingleEntry: boolean;
  /** The field definitions the schema and the types describe */
  fieldDefinitions: FieldDefinition[];
  /** The Components those field definitions name */
  components: readonly Component[];
  /** The languages every translatable Value is keyed by */
  languages: ProjectLanguages;
  /** The plural slug Astro names the collection and its `Entry` type after */
  pluralSlug: string;
  /** What the site reads through, absent where it reads a Project's own */
  through: (SiteContract & { collection: CollectionFile }) | undefined;
  /** How a line about this collection names it, the Contract's name with one */
  holding: string;
  /** Fingerprint of everything a reload cannot rebuild */
  digest: string;
}

/** One Entry a site reads, with the Values it reads it through */
export interface TakenEntry {
  entry: Entry;
  /** Its Values as the site reads them, the Contract's shape with one */
  values: Record<string, Value>;
}

/** What a site reads of one Collection, and what it leaves behind */
export interface TakenEntries {
  /** How many Entries the Collection holds, before the Mapping's conditions */
  total: number;
  /** The Entries the site reads, each with the Values it reads */
  taken: TakenEntry[];
  /** Which Collections of the Contract take each Entry, absent without one */
  takers: ReadonlyMap<string, readonly string[]> | undefined;
}

/**
 * Everything one sync reads, which is the Collection, the Project's languages
 * and the Components without a Destination, and the site's own Contract and
 * the Mapping with one.
 *
 * Takes the resolved Collection id of a caller that resolved it already,
 * which also keeps this from throwing `NotFound` on a Collection renamed
 * since.
 */
export async function readEntriesPlan(props: {
  core: ReturnType<typeof getCore>;
  config: ElekConfig;
  alias: string;
  collectionIdOrSlug: string;
  knownCollectionId?: string;
}): Promise<EntriesPlan> {
  const { core, config, alias, collectionIdOrSlug } = props;
  const { id: projectId } = readDeclaration(config, alias);
  const project = await core.projects.read({ id: projectId });
  const languages = project.settings.language.supported;
  const site = await readSiteContract({ core, config, alias });

  if (site !== undefined) {
    const collection = contractCollectionOf(site.contract, collectionIdOrSlug);
    const mapped = site.destination.mapping.collections[collection.id];
    // A Mapping naming a Collection the Project dropped fills nothing,
    // which the check reports rather than failing to read here
    const source =
      mapped === undefined
        ? undefined
        : await readCollection(core, projectId, mapped.from.collectionId);
    const fieldDefinitions = flattenFieldDefinitions(
      collection.fieldDefinitions
    );
    return {
      source,
      isSingleEntry: collection.isSingleEntry,
      fieldDefinitions,
      components: site.contract.components,
      languages,
      pluralSlug: collection.slug.plural,
      through: { ...site, collection },
      holding: `Collection "${collection.slug.plural}" of the Contract "${site.contract.name}" of Project "${alias}"`,
      digest: buildModelDigest(
        fieldDefinitions,
        languages,
        site.contract.components,
        { mapped, source }
      ),
    };
  }

  const resolvedId =
    props.knownCollectionId ??
    (await core.collections.resolveCollectionId({
      projectId,
      idOrSlug: collectionIdOrSlug,
    }));
  const collection = await core.collections.read({
    projectId,
    id: resolvedId,
  });
  const { list: components, unreadable } = await core.components.list({
    projectId,
    limit: 0,
  });
  refuseUnreadable(unreadable, `Components of Project "${alias}"`);
  const fieldDefinitions = flattenFieldDefinitions(collection.fieldDefinitions);
  return {
    source: collection,
    isSingleEntry: collection.isSingleEntry,
    fieldDefinitions,
    components,
    languages,
    pluralSlug: collection.slug.plural,
    through: undefined,
    holding: `Collection "${collectionIdOrSlug}" of Project "${alias}"`,
    digest: buildModelDigest(fieldDefinitions, languages, components),
  };
}

/**
 * The Entries of the plan's Collection a site reads, with the Values it reads
 * each through. Both loaders read through this one, so what a build publishes
 * and what it copies binaries for never disagree.
 *
 * The website takes what its Mapping's conditions let through, so the rest is
 * neither read on nor copied for. Throws `PreconditionFailed` on an Entry
 * Core cannot read.
 */
export async function readTakenEntries(props: {
  core: ReturnType<typeof getCore>;
  config: ElekConfig;
  alias: string;
  plan: EntriesPlan;
}): Promise<TakenEntries> {
  const { core, alias, plan } = props;
  const { id: projectId } = readDeclaration(props.config, alias);
  const source = plan.source;
  const through = plan.through;
  // Weighed before the Entries are read, so a Collection of the Contract the
  // Mapping fills from nothing is reported rather than read as an empty one
  const takers =
    through === undefined
      ? undefined
      : await readEntryTakers({ core, alias, projectId, through });
  if (source === undefined) {
    return { total: 0, taken: [], takers };
  }

  const { list, total, unreadable } = await core.entries.list({
    projectId,
    collectionId: source.id,
    limit: 0,
  });
  refuseUnreadable(
    unreadable,
    `Entries of Collection "${source.id}" of Project "${alias}"`
  );

  const where =
    through?.destination.mapping.collections[through.collection.id]?.from.where;
  const read =
    where === undefined || where.length === 0
      ? list
      : list.filter((entry) =>
          takesEntry({ where, collection: source, entry })
        );

  const taken = read.map((entry) => ({
    entry,
    values:
      through === undefined
        ? entry.values
        : contractValuesOf({
            contract: through.contract,
            mapping: through.destination.mapping,
            contractCollectionId: through.collection.id,
            collection: source,
            entry,
            languages: plan.languages,
            ...(takers === undefined ? {} : { entryTakers: takers }),
          }),
  }));
  return { total, taken, takers };
}

/**
 * Every Collection of a Project declared without a Destination, refusing
 * while one cannot be read, because a Collection a site reads would go
 * missing from it without a word.
 */
export async function readCollectionsOf(
  core: ReturnType<typeof getCore>,
  projectId: string,
  alias: string
): Promise<CollectionFile[]> {
  const { list, unreadable } = await core.collections.list({
    projectId,
    limit: 0,
  });
  refuseUnreadable(unreadable, `Collections of Project "${alias}"`);
  return list;
}

/**
 * Narrows the Collections to the selection, matching each name against the
 * plural slug and the id, the same two a loader's `collectionIdOrSlug`
 * accepts.
 *
 * A name that matches nothing throws rather than being skipped. The
 * selection exists to leave Collections out, so a silently dropped one
 * is indistinguishable from the feature working.
 */
export function selectCollections(
  list: readonly CollectionFile[],
  selection: readonly string[],
  holder: string
): CollectionFile[] {
  const unknown = selection.filter(
    (name) =>
      !list.some(
        (collection) =>
          collection.slug.plural === name || collection.id === name
      )
  );
  if (unknown.length > 0) {
    throw CoreError.notFound(
      `${holder} has no Collection ${unknown
        .map((name) => `"${name}"`)
        .join(', ')}. It has ${list
        .map((collection) => `"${collection.slug.plural}"`)
        .join(', ')}. Name a Collection by its plural slug or its id.`
    );
  }

  return list.filter(
    (collection) =>
      selection.includes(collection.slug.plural) ||
      selection.includes(collection.id)
  );
}

/**
 * Which Collections of the Contract take each Entry of the Project, read
 * through Core's own calls and weighed by `entryTakers`, which Core's own
 * check reads through as well. So the build and the check name the same
 * Entries, and land a reference in the same Collection.
 */
async function readEntryTakers(props: {
  core: ReturnType<typeof getCore>;
  alias: string;
  projectId: string;
  through: NonNullable<EntriesPlan['through']>;
}): Promise<Map<string, string[]>> {
  const { core, alias, projectId } = props;
  return entryTakers({
    mapping: props.through.destination.mapping,
    read: async (sourceId) => {
      const collection = await readCollection(core, projectId, sourceId);
      if (collection === undefined) {
        return null;
      }
      const { list, unreadable } = await core.entries.list({
        projectId,
        collectionId: sourceId,
        limit: 0,
      });
      refuseUnreadable(
        unreadable,
        `Entries of Collection "${sourceId}" of Project "${alias}"`
      );
      return { collection, entries: list };
    },
  });
}

/** One Collection of the Project, undefined for one it does not hold */
async function readCollection(
  core: ReturnType<typeof getCore>,
  projectId: string,
  id: string
): Promise<CollectionFile | undefined> {
  return core.collections.read({ projectId, id }).catch((error: unknown) => {
    if (error instanceof CoreError && error.type === 'NotFound') {
      return undefined;
    }
    throw error;
  });
}
