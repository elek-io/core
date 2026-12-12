import Fs from 'fs-extra';
import type { z } from '@hono/zod-openapi';
import { CoreError } from '../util/shared.js';
import {
  uuidSchema,
  type ElekIoCoreOptions,
  type ObjectType,
  type ServiceType,
  type UnreadableObject,
} from '../schema/index.js';
import type { PathTo } from '../util/node.js';
import { refuseUnreadable } from '../util/unreadable.js';
import { AbstractEntityService } from './AbstractEntityService.js';
import type { CacheService } from './CacheService.js';
import type { GitService } from './GitService.js';
import type { JsonFileService } from './JsonFileService.js';
import type { LogService } from './LogService.js';

/**
 * The base for entities addressable by slug as well as by UUID. It holds a
 * per-Project UUID to slug map, so an entity can be resolved and its slug
 * checked without reading every entity on every write. The map is derived
 * rather than authoritative: it lives in memory per Core instance, a miss
 * rebuilds it, a mutation drops its Project's index, and `CacheService`
 * drops all of them whenever git rewrites a working tree.
 *
 * A write that claims a slug refuses while an entity of that type does not
 * read, because the map cannot carry the slug of a file nobody can read.
 */
export abstract class AbstractSlugIndexedEntityService<
  TFile = unknown,
> extends AbstractEntityService {
  private cachedSlugIndex: Map<string, SlugIndexState> = new Map();
  private rebuildPromise: Map<string, Promise<SlugIndexState>> = new Map();
  /** Counts the clears, so a rebuild that spans one is not kept */
  private generation = 0;

  protected constructor(
    type: ServiceType,
    options: ElekIoCoreOptions,
    pathTo: PathTo,
    logService: LogService,
    jsonFileService: JsonFileService,
    cacheService: CacheService,
    gitService: GitService
  ) {
    super(
      type,
      options,
      pathTo,
      logService,
      gitService,
      jsonFileService,
      cacheService
    );
  }

  /**
   * The kind of object this service holds, which the rebuild lists the
   * Project's ids of. An entity stored as one file per object fits as well
   * as one stored as a folder.
   */
  protected abstract entityObjectType: ObjectType;
  /**
   * Path to the entity on disk, the folder of one stored as a folder and the
   * file of one stored as a file. `resolveId` takes a UUID only while this
   * path exists.
   */
  protected abstract entityPath(projectId: string, id: string): string;
  /** Path to the JSON file for a specific entity */
  protected abstract entityFilePath(projectId: string, id: string): string;
  /**
   * Extract the slug value from a parsed entity file. It has to be unique
   * across the Project: `lookupBySlug` throws `Conflict` naming every id a
   * slug matches, rather than picking one.
   */
  protected abstract extractSlug(file: TFile): string;
  /**
   * Zod schema for validating entity files. It has to parse into the same
   * shape as the class's `TFile`, because `rebuildSlugIndexInternal` hands
   * the parsed result to `extractSlug` through an unchecked assertion. The
   * two agree by the subclass's construction, not by the type system.
   */
  protected abstract entityFileSchema: z.ZodTypeAny;

  /**
   * Returns the cached slug index, rebuilding it from the Project's entities
   * on a miss, and on every call when caching is off. Concurrent rebuilds of
   * the same Project share one promise.
   */
  protected async getSlugIndex(projectId: string): Promise<SlugIndexState> {
    if (this.cacheService.isEnabled) {
      const cached = this.cachedSlugIndex.get(projectId);
      if (cached) return cached;
    }

    const pending = this.rebuildPromise.get(projectId);
    if (pending) return pending;

    const generation = this.generation;
    const promise = this.rebuildSlugIndexInternal(projectId);
    this.rebuildPromise.set(projectId, promise);

    try {
      const result = await promise;
      // A clear during the rebuild means it may have read the old tree
      if (this.cacheService.isEnabled && generation === this.generation) {
        this.cachedSlugIndex.set(projectId, result);
      }
      return result;
    } finally {
      if (this.rebuildPromise.get(projectId) === promise) {
        this.rebuildPromise.delete(projectId);
      }
    }
  }

  /**
   * Drops one Project's index after a create, update or delete, and before a
   * refusal, so the next lookup rebuilds it from disk, which already holds
   * the change or the repair.
   *
   * Never write an index back instead. One read before a git step can be
   * outdated by a clear that lands during it, and writing it back would
   * undo that clear. A rebuild still running may have read the entities
   * before the change, so its result is not kept either.
   */
  protected dropSlugIndex(projectId: string): void {
    this.cachedSlugIndex.delete(projectId);
    this.rebuildPromise.delete(projectId);
    this.generation++;
  }

  /**
   * Drops the index of every Project, so the next lookup rebuilds it.
   *
   * Registered with `CacheService`, because a stale hit does not heal the
   * way a miss does. It resolves a slug to an entity that no longer carries
   * it, and lets a slug through as free that another entity now holds.
   */
  public clearSlugIndex(): void {
    this.cachedSlugIndex.clear();
    this.rebuildPromise.clear();
    this.generation++;
  }

  /**
   * Resolves a UUID-or-slug string to a UUID.
   *
   * Not an either/or: a UUID-shaped input is accepted only when the entity
   * exists on disk, and otherwise falls through to the slug lookup and is
   * reported as a slug. The lookup rebuilds the index once on a miss, then
   * throws `NotFound` when neither the entity nor the index matches.
   */
  protected async resolveId(
    projectId: string,
    idOrSlug: string
  ): Promise<string> {
    if (uuidSchema.safeParse(idOrSlug).success) {
      const entityPath = this.entityPath(projectId, idOrSlug);
      const exists = await Fs.pathExists(entityPath);
      if (exists) {
        return idOrSlug;
      }
    }
    return this.lookupBySlug(projectId, idOrSlug);
  }

  private async lookupBySlug(projectId: string, slug: string): Promise<string> {
    const { index } = await this.getSlugIndex(projectId);
    const [only, ...more] = idsWithSlug(index, slug);
    if (only !== undefined && more.length === 0) {
      return only;
    }

    // Rebuild and look again, because a cached index can be stale either way,
    // and only a rebuild started here may refuse
    this.dropSlugIndex(projectId);
    const fetched = await this.getSlugIndex(projectId);
    const ids = idsWithSlug(fetched.index, slug);
    const [fresh] = ids;
    if (fresh !== undefined && ids.length === 1) {
      return fresh;
    }
    if (ids.length > 1) {
      // The ids alone, because the slug is made from a name a User typed
      throw CoreError.conflict(
        `${this.type}s ${ids.map((id) => `"${id}"`).join(' and ')} share one slug, so it names neither. Rename all but one, then look it up again.`,
        ids
      );
    }

    throw CoreError.notFound(
      `${this.type} not found: "${slug}" does not match any ${this.type} UUID or slug`
    );
  }

  /**
   * Throws `Conflict` naming every other entity of this type that holds the
   * slug, with their ids on the `cause`. `exclude` is the entity being
   * updated, so saving it again under its own slug is allowed.
   *
   * It refuses first, with `PreconditionFailed`, while one of them does not
   * read, because such an entity is out of the index and its slug can
   * therefore not be kept free.
   *
   * @see ../../contributing/logging.md
   */
  protected async assertSlugIsFree(
    projectId: string,
    slug: string,
    exclude?: string
  ): Promise<void> {
    let state = await this.getSlugIndex(projectId);
    if (state.unreadable.length > 0) {
      // Only a rebuild started here may refuse. A cached state, and one a
      // rebuild for something else left, are both stale either way, and a
      // file repaired since reads now
      this.dropSlugIndex(projectId);
      state = await this.getSlugIndex(projectId);
      refuseUnreadable(
        state.unreadable,
        `${this.type}s of Project "${projectId}"`
      );
    }

    // The ids alone, because the slug is made from a name a User typed
    const holders = idsWithSlug(state.index, slug).filter(
      (id) => id !== exclude
    );
    if (holders.length > 0) {
      throw CoreError.conflict(
        `${this.type} slug is already in use by ${this.type}${holders.length === 1 ? '' : 's'} ${holders.map((id) => `"${id}"`).join(' and ')}`,
        holders
      );
    }
  }

  /**
   * Rebuilds the slug index from every entity of this type the Project holds,
   * listed the way a list lists them, and answers what did not read beside
   * it.
   *
   * An entity whose file will not read or parse is left out of the index, so
   * it cannot be resolved by slug, and named in `unreadable`, so a write
   * cannot claim the slug it carries unseen.
   */
  private async rebuildSlugIndexInternal(
    projectId: string
  ): Promise<SlugIndexState> {
    this.logService.info({
      source: 'core',
      message: `Rebuilding ${this.type} slug index for Project "${projectId}"`,
      meta: { 'elek.project.id': projectId, 'elek.object.type': this.type },
    });

    const references = await this.listReferences(
      this.entityObjectType,
      projectId
    );
    const { list, unreadable } = await this.collectResults(
      references.map(({ id }) => id),
      async (id) => {
        const file = await this.jsonFileService.read(
          this.entityFilePath(projectId, id),
          this.entityFileSchema
        );
        // read() infers from the schema field, which the subclass supplies
        // alongside TFile, so the two agree by construction but not by type
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        return { id, slug: this.extractSlug(file as TFile) };
      }
    );

    return {
      index: Object.fromEntries(list.map(({ id, slug }) => [id, slug])),
      unreadable,
    };
  }
}

/**
 * A Project's UUID to slug map beside the entities of that type Core could
 * not read, which the cache keeps and drops together, because a slug claim
 * needs both to decide.
 */
interface SlugIndexState {
  index: Record<string, string>;
  unreadable: UnreadableObject[];
}

/** Every id the index holds under the slug, sorted */
function idsWithSlug(index: Record<string, string>, slug: string): string[] {
  return Object.entries(index)
    .filter(([, slugValue]) => slugValue === slug)
    .map(([id]) => id)
    .toSorted();
}
