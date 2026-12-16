import Fs from 'fs-extra';
import { isDeepStrictEqual } from 'node:util';
import { CoreError } from '../util/shared.js';
import {
  collectionFileSchema,
  countCollectionsSchema,
  createCollectionSchema,
  deleteCollectionSchema,
  entryFileSchema,
  type EntryFile,
  getCreateCollectionSchemaFromLanguages,
  getUpdateCollectionSchemaFromLanguages,
  listCollectionsSchema,
  objectTypeSchema,
  type ReadBySlugCollectionProps,
  readBySlugCollectionSchema,
  readCollectionSchema,
  resolveCollectionIdSchema,
  updateCollectionSchema,
  serviceTypeSchema,
  type Collection,
  type CollectionFile,
  type CountCollectionsProps,
  type CreateCollectionProps,
  type CrudServiceWithListCount,
  type DeleteCollectionProps,
  type ElekIoCoreOptions,
  type ListCollectionsProps,
  type PaginatedList,
  type ReadCollectionProps,
  type UpdateCollectionProps,
  type ResolveCollectionIdProps,
  type CollectionHistoryProps,
  type GitCommit,
  collectionHistorySchema,
  flattenFieldDefinitions,
  componentFileSchema,
  type ComponentResolver,
  type FieldDefinition,
  type ProjectLanguages,
  type Uuid,
  type Version,
  type Value,
  projectScopeSchema,
} from '../schema/index.js';
import type { PathTo } from '../util/node.js';
import { detectUniqueValueCollisions } from '../util/uniqueFieldValues.js';
import {
  diffFieldDefinitions,
  type FieldChange,
} from '../util/fieldDefinitionDiff.js';
import {
  assertResolutionSlugsAreKnown,
  transformEntryValues,
} from '../util/entryTransform.js';
import type { EntryIssue } from '../util/entryIssue.js';
import {
  updateRefusalMessage,
  withoutAcceptedContentLoss,
} from '../util/contentLoss.js';
import { getValueSchemaFromFieldDefinition } from '../schema/schemaFromFieldDefinition.js';
import {
  componentIdsOf,
  preloadComponentResolver,
} from '../util/componentResolver.js';
import { migrateCollectionFile } from './migrations/index.js';
import { datetime, slug, uuid } from '../util/shared.js';
import { AbstractSlugIndexedEntityService } from './AbstractSlugIndexedEntityService.js';
import type { ReferenceService } from './ReferenceService.js';
import type { GitService } from './GitService.js';
import type { CacheService } from './CacheService.js';
import type { JsonFileService } from './JsonFileService.js';
import type { LogService } from './LogService.js';

/**
 * A Collection is the folder `collections/<uuid>/`, holding `collection.json`
 * next to the Entries that belong to it. Every create, update and delete
 * commits.
 *
 * Slug lookups and slug uniqueness go through an in-memory index, rebuilt by
 * scanning the Collection folders when it misses.
 *
 * @see ../../docs/storage-layout.md
 */
export class CollectionService
  extends AbstractSlugIndexedEntityService<CollectionFile>
  implements CrudServiceWithListCount<Collection>
{
  private referenceService: ReferenceService;

  protected entityFileSchema = collectionFileSchema;
  protected entityObjectType = objectTypeSchema.enum.collection;

  protected entityPath(projectId: string, id: string): string {
    return this.pathTo.collection(projectId, id);
  }
  protected entityFilePath(projectId: string, id: string): string {
    return this.pathTo.collectionFile(projectId, id);
  }
  protected extractSlug(file: CollectionFile): string {
    return file.slug.plural;
  }

  constructor(
    options: ElekIoCoreOptions,
    pathTo: PathTo,
    logService: LogService,
    jsonFileService: JsonFileService,
    cacheService: CacheService,
    gitService: GitService,
    referenceService: ReferenceService
  ) {
    super(
      serviceTypeSchema.enum.Collection,
      options,
      pathTo,
      logService,
      jsonFileService,
      cacheService,
      gitService
    );

    this.referenceService = referenceService;
  }

  /**
   * Resolves a UUID-or-slug string to a Collection UUID.
   *
   * Throws `NotFound` when the string matches neither a Collection folder nor
   * an indexed slug, and `Conflict` naming both ids when two Collections
   * share the slug. A UUID whose folder does not exist is not returned as is,
   * it falls through to the slug lookup and throws.
   */
  public async resolveCollectionId(
    props: ResolveCollectionIdProps
  ): Promise<string> {
    const parsed = this.parseOrThrow(
      'resolveCollectionId',
      resolveCollectionIdSchema,
      props
    );
    await this.assertProjectOpens('resolveCollectionId', parsed.projectId);
    return this.resolveId(parsed.projectId, parsed.idOrSlug);
  }

  /**
   * Creates a new Collection. Core generates its `id`, while a
   * field-definition `id` is the caller's own and becomes the identity
   * later updates match on. `isSingleEntry` limits it to one Entry and is
   * the one property `update` cannot change, so pass it here or never.
   *
   * Throws `PreconditionFailed` while a Collection of the Project does not
   * read, and `Conflict` naming every Collection holding the plural slug.
   *
   * @see ../../contributing/error-handling-internals.md
   * @see ../../docs/usage.md
   */
  public async create<T extends Collection = Collection>(
    props: CreateCollectionProps
  ): Promise<T> {
    this.assertNotReadOnly('create');
    const { projectId } = this.parseOrThrow(
      'create',
      projectScopeSchema,
      props,
      createCollectionSchema
    );
    await this.assertNotProvisioned('create', projectId);
    await this.assertProjectOpens('create', projectId);
    await this.assertOnDraft('create', projectId);
    const languages = await this.readProjectLanguages(projectId);

    return this.mutating(
      'create',
      getCreateCollectionSchemaFromLanguages(languages),
      props,
      async (validatedProps) => {
        const id = uuid();

        await this.assertSlugIsFree(
          validatedProps.projectId,
          validatedProps.slug.plural
        );

        const { projectId: _, ...validatedCollectionProps } = validatedProps;
        const collectionFile: CollectionFile = {
          ...validatedCollectionProps,
          objectType: 'collection',
          id,
          isSingleEntry: validatedProps.isSingleEntry ?? false,
          slug: {
            singular: slug(validatedProps.slug.singular),
            plural: validatedProps.slug.plural,
          },
          created: datetime(),
          updated: null,
        };

        await this.createObjectFile(validatedProps.projectId, {
          objectType: 'collection',
          file: collectionFile,
        });

        // The next lookup rebuilds from disk, which now holds the Collection
        this.dropSlugIndex(validatedProps.projectId);
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- T is the caller's narrowing claim, see contributing/linting.md
        return this.toCollection(collectionFile) as T;
      }
    );
  }

  /**
   * Returns a Collection by ID
   *
   * If a commit hash is provided, the Collection is read from history
   */
  public async read<T extends Collection = Collection>(
    props: ReadCollectionProps
  ): Promise<T> {
    return this.validated(
      'read',
      readCollectionSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('read', validatedProps.projectId);
        if (!validatedProps.commitHash) {
          const collectionFile = await this.jsonFileService.read(
            this.pathTo.collectionFile(
              validatedProps.projectId,
              validatedProps.id
            ),
            collectionFileSchema
          );
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- T is the caller's narrowing claim, see contributing/linting.md
          return this.toCollection(collectionFile) as T;
        } else {
          const content = await this.gitService.getFileContentAtCommit(
            this.pathTo.project(validatedProps.projectId),
            this.pathTo.collectionFile(
              validatedProps.projectId,
              validatedProps.id
            ),
            validatedProps.commitHash
          );
          const collectionFile = this.migrate(
            await this.readProjectVersionAtCommit(
              validatedProps.projectId,
              validatedProps.commitHash
            ),
            JSON.parse(content)
          );
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- T is the caller's narrowing claim, see contributing/linting.md
          return this.toCollection(collectionFile) as T;
        }
      }
    );
  }

  /**
   * Reads a Collection by its slug, resolved through the slug index, which
   * rebuilds from disk once on a miss. An unknown slug throws `NotFound`
   * rather than returning null.
   *
   * `commitHash` is forwarded, so a slug can be read as it was at that
   * commit.
   */
  public async readBySlug<T extends Collection = Collection>(
    props: ReadBySlugCollectionProps
  ): Promise<T> {
    const parsed = this.parseOrThrow(
      'readBySlug',
      readBySlugCollectionSchema,
      props
    );
    const id = await this.resolveCollectionId({
      projectId: parsed.projectId,
      idOrSlug: parsed.slug,
    });
    return this.read<T>({
      projectId: parsed.projectId,
      id,
      commitHash: parsed.commitHash,
    });
  }

  /**
   * The git log scoped to the Collection's own `collection.json`, newest
   * first and unpaginated. An Entry-only commit never appears, while an
   * update that cascades into Entries does.
   *
   * Reads git without touching the working tree.
   */
  public async history(props: CollectionHistoryProps): Promise<GitCommit[]> {
    return this.validated(
      'history',
      collectionHistorySchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('history', validatedProps.projectId);
        return this.gitService.log(
          this.pathTo.project(validatedProps.projectId),
          {
            filePath: this.pathTo.collectionFile(
              validatedProps.projectId,
              validatedProps.id
            ),
          }
        );
      }
    );
  }

  /**
   * Updates given Collection. Field definitions are matched by `id`. Send
   * back the `id` of every one you want to keep, a missing or changed `id`
   * counts as a new field and removes the Entry data keyed to the old one.
   *
   * A changed plural slug throws `PreconditionFailed` while a Collection of
   * the Project does not read, and `Conflict` naming every Collection that
   * holds it. A change needing a decision throws `Conflict` with structured
   * `EntryIssue[]` to retry with `resolutions`, and so does `isSingleEntry`.
   *
   * @see ../../docs/schema-changes.md
   */
  public async update<T extends Collection = Collection>(
    props: UpdateCollectionProps
  ): Promise<T> {
    this.assertNotReadOnly('update');
    const { projectId } = this.parseOrThrow(
      'update',
      projectScopeSchema,
      props,
      updateCollectionSchema
    );
    await this.assertNotProvisioned('update', projectId);
    await this.assertProjectOpens('update', projectId);
    await this.assertOnDraft('update', projectId);
    const languages = await this.readProjectLanguages(projectId);

    return this.mutating(
      'update',
      getUpdateCollectionSchemaFromLanguages(languages),
      props,
      async (validatedProps) => {
        const projectPath = this.pathTo.project(validatedProps.projectId);
        const collectionFilePath = this.pathTo.collectionFile(
          validatedProps.projectId,
          validatedProps.id
        );

        const prevCollectionFile = await this.read({
          projectId: validatedProps.projectId,
          id: validatedProps.id,
        });

        if (
          validatedProps.isSingleEntry !== undefined &&
          validatedProps.isSingleEntry !== prevCollectionFile.isSingleEntry
        ) {
          throw CoreError.conflict(
            `Cannot change whether Collection "${validatedProps.id}" is a Single Entry. It is set when the Collection is created and stays that way, so create the Collection you need and add its Entries there.`
          );
        }

        const {
          projectId: _,
          resolutions,
          acceptedContentLoss,
          ...validatedUpdateProps
        } = validatedProps;
        const collectionFile: CollectionFile = {
          ...prevCollectionFile,
          ...validatedUpdateProps,
          // What the Collection was created as, which the refusal above is
          // what keeps the sent value from ever being another one
          isSingleEntry: prevCollectionFile.isSingleEntry,
          updated: datetime(),
        };

        // Diff field definitions
        const oldFieldDefs = flattenFieldDefinitions(
          prevCollectionFile.fieldDefinitions
        );
        const newFieldDefs = flattenFieldDefinitions(
          validatedProps.fieldDefinitions
        );
        const changes = diffFieldDefinitions(oldFieldDefs, newFieldDefs);

        assertResolutionSlugsAreKnown(resolutions, newFieldDefs);

        const isSlugChanged =
          prevCollectionFile.slug.plural !== validatedProps.slug.plural;
        if (isSlugChanged) {
          await this.assertSlugIsFree(
            validatedProps.projectId,
            validatedProps.slug.plural,
            validatedProps.id
          );
        }

        await this.withGitRollback(projectPath, async () => {
          const filesToGitAdd: string[] = [collectionFilePath];

          if (changes.length > 0) {
            const entriesPath = this.pathTo.entries(
              validatedProps.projectId,
              validatedProps.id
            );
            const exists = await Fs.pathExists(entriesPath);

            if (exists) {
              const entryReferences = await this.listReferences(
                'entry',
                validatedProps.projectId,
                validatedProps.id
              );

              if (entryReferences.length > 0) {
                const componentResolver = await this.buildComponentResolver(
                  validatedProps.projectId,
                  newFieldDefs
                );

                // Every Entry is transformed before any of them is written,
                // so a refusal leaves the Project as it was rather than
                // leaning on the rollback to put it back
                const transformed = [];
                for (const entryReference of entryReferences) {
                  transformed.push(
                    await this.transformEntry({
                      projectId: validatedProps.projectId,
                      collectionId: validatedProps.id,
                      entryId: entryReference.id,
                      oldFieldDefs,
                      newFieldDefs,
                      changes,
                      languages,
                      resolutions,
                      componentResolver,
                    })
                  );
                }

                const blockingIssues = this.computeBlockingIssues({
                  allIssues: transformed.flatMap((entry) => entry.issues),
                  resolutions,
                  acceptedContentLoss,
                  newFieldDefs,
                  entriesFinalValues: transformed.map((entry) => ({
                    entryId: entry.entryId,
                    values: entry.finalValues,
                  })),
                  collectionId: validatedProps.id,
                });
                if (blockingIssues.length > 0) {
                  throw CoreError.conflict(
                    updateRefusalMessage(
                      blockingIssues,
                      'Field definition changes or uniqueness collisions require entry resolutions'
                    ),
                    blockingIssues
                  );
                }

                for (const entry of transformed) {
                  if (entry.changed === false) {
                    continue;
                  }
                  await this.jsonFileService.update(
                    { ...entry.entryFile, values: entry.finalValues },
                    entry.entryFilePath,
                    entryFileSchema
                  );
                  filesToGitAdd.push(entry.entryFilePath);
                }
              }
            }
          }

          await this.jsonFileService.update(
            collectionFile,
            collectionFilePath,
            collectionFileSchema
          );
          await this.gitService.add(projectPath, filesToGitAdd);
          await this.gitService.commit(projectPath, {
            method: 'update',
            reference: {
              objectType: 'collection',
              id: collectionFile.id,
            },
          });
        });

        if (isSlugChanged) {
          this.dropSlugIndex(validatedProps.projectId);
        }

        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- T is the caller's narrowing claim, see contributing/linting.md
        return this.toCollection(collectionFile) as T;
      }
    );
  }

  /**
   * Pre-loads every Component the given field definitions reach, so the
   * cascade can build a schema for a dynamic field.
   *
   * Reads the Component files directly rather than through `ComponentService`,
   * which a Collection does not hold. A working-tree read parses strictly and
   * does not migrate, which is what that service would do here too.
   */
  private async buildComponentResolver(
    projectId: Uuid,
    fieldDefinitions: FieldDefinition[]
  ): Promise<ComponentResolver> {
    return preloadComponentResolver(
      componentIdsOf(fieldDefinitions),
      async (componentId) => {
        const componentFile = await this.jsonFileService.read(
          this.pathTo.componentFile(projectId, componentId),
          componentFileSchema
        );
        return componentFile.fieldDefinitions;
      }
    );
  }

  /**
   * Transforms a single Entry's values to the new field definitions and
   * applies any caller-provided resolutions, writing nothing.
   *
   * Returns the issues, the Entry file and its final values, so the caller
   * can refuse the whole update before the first Entry is written. Throws
   * `BadRequest` for a resolution that does not fit its new field.
   */
  private async transformEntry(params: {
    projectId: Uuid;
    collectionId: Uuid;
    entryId: Uuid;
    oldFieldDefs: FieldDefinition[];
    newFieldDefs: FieldDefinition[];
    changes: FieldChange[];
    languages: ProjectLanguages;
    resolutions: UpdateCollectionProps['resolutions'];
    componentResolver: ComponentResolver;
  }): Promise<{
    issues: EntryIssue[];
    entryId: Uuid;
    entryFile: EntryFile;
    finalValues: Record<string, Value>;
    entryFilePath: string;
    changed: boolean;
  }> {
    const {
      projectId,
      collectionId,
      entryId,
      oldFieldDefs,
      newFieldDefs,
      changes,
      languages,
      resolutions,
      componentResolver,
    } = params;

    const entryFilePath = this.pathTo.entryFile(
      projectId,
      collectionId,
      entryId
    );

    const entryFile = await this.jsonFileService.read(
      entryFilePath,
      entryFileSchema
    );

    const result = transformEntryValues(
      entryFile.id,
      collectionId,
      entryFile.values,
      oldFieldDefs,
      newFieldDefs,
      changes,
      languages,
      componentResolver
    );

    // Apply any provided resolutions. Not gated on transform
    // issues, since a unique_collision has no transform issue.
    const finalValues = result.values;
    const entryResolutions = resolutions?.[entryFile.id];
    if (entryResolutions) {
      for (const [fieldSlug, resolvedValue] of Object.entries(
        entryResolutions
      )) {
        const fieldDef = newFieldDefs.find(
          (candidate) => candidate.slug === fieldSlug
        );
        if (fieldDef) {
          const schema = getValueSchemaFromFieldDefinition(
            fieldDef,
            languages,
            componentResolver
          );
          const parseResult = schema.safeParse(resolvedValue);
          if (!parseResult.success) {
            throw CoreError.badRequest(
              'Resolution validation failed',
              parseResult.error
            );
          }
        }
        finalValues[fieldSlug] = resolvedValue;
      }
    }

    return {
      issues: result.issues,
      entryId: entryFile.id,
      entryFile,
      finalValues,
      entryFilePath,
      changed: isDeepStrictEqual(entryFile.values, finalValues) === false,
    };
  }

  /**
   * Builds the list of issues that must block the update.
   *
   * Combines the content the update would delete and the caller has not
   * accepted, transform issues the caller did not resolve, and cross-entry
   * uniqueness collisions on the post-resolution values.
   */
  private computeBlockingIssues(params: {
    allIssues: EntryIssue[];
    resolutions: UpdateCollectionProps['resolutions'];
    acceptedContentLoss: UpdateCollectionProps['acceptedContentLoss'];
    newFieldDefs: FieldDefinition[];
    entriesFinalValues: Array<{ entryId: Uuid; values: Record<string, Value> }>;
    collectionId: Uuid;
  }): EntryIssue[] {
    const {
      allIssues,
      resolutions,
      acceptedContentLoss,
      newFieldDefs,
      entriesFinalValues,
      collectionId,
    } = params;

    const openIssues = withoutAcceptedContentLoss(
      allIssues,
      acceptedContentLoss
    );

    // Transform issues the caller did not resolve. A content loss is
    // accepted rather than resolved, so no resolution ever clears one
    const unresolvedIssues = resolutions
      ? openIssues.filter((issue) => {
          if (issue.issue === 'content_loss') {
            return true;
          }
          const entryResolutions = resolutions[issue.entryId];
          return !(entryResolutions && issue.fieldSlug in entryResolutions);
        })
      : openIssues;

    // Cross-entry uniqueness collisions, on the post-resolution values.
    // Every holder is flagged, naming the others, so none is kept for the
    // editor, who decides which one changes
    const collisionIssues: EntryIssue[] = detectUniqueValueCollisions(
      newFieldDefs,
      entriesFinalValues
    ).flatMap((collision) =>
      collision.entryIds.map((entryId) => ({
        entryId,
        collectionId,
        fieldDefinitionId: collision.fieldDefinitionId,
        fieldSlug: collision.fieldSlug,
        issue: 'unique_collision' as const,
        transformedValues: {},
        value: collision.value,
        language: collision.language,
        conflictingEntryIds: collision.entryIds.filter((id) => id !== entryId),
      }))
    );

    return [...unresolvedIssues, ...collisionIssues];
  }

  /**
   * Deletes the Collection folder, its Entries and its field definitions,
   * which live inside `collection.json`. The Components a `dynamic` field
   * definition referenced survive, they belong to the Project.
   *
   * A surviving Entry outside this Collection that still references into it
   * blocks the delete with `Conflict`, carrying the referring Entries, the
   * same protection Asset and Entry delete carry. References between Entries
   * that are all going together do not block.
   *
   * @see ../../contributing/reference-integrity.md
   */
  public async delete(props: DeleteCollectionProps): Promise<void> {
    return this.mutating(
      'delete',
      deleteCollectionSchema,
      props,
      async (validatedProps) => {
        await this.assertNotProvisioned('delete', validatedProps.projectId);
        await this.assertProjectOpens('delete', validatedProps.projectId);
        await this.assertOnDraft('delete', validatedProps.projectId);

        const referencingEntries =
          await this.referenceService.findEntriesReferencing({
            projectId: validatedProps.projectId,
            collectionId: validatedProps.id,
          });
        if (referencingEntries.length > 0) {
          const list = referencingEntries
            .map((r) => `Entry "${r.entryId}" (Collection "${r.collectionId}")`)
            .join(', ');
          throw CoreError.conflict(
            `Cannot delete Collection "${validatedProps.id}": it is still referenced by ${list}`,
            referencingEntries
          );
        }

        const projectPath = this.pathTo.project(validatedProps.projectId);
        const collectionPath = this.pathTo.collection(
          validatedProps.projectId,
          validatedProps.id
        );

        await this.withGitRollback(projectPath, async () => {
          await this.jsonFileService.delete(collectionPath);
          await this.gitService.add(projectPath, [collectionPath]);
          await this.gitService.commit(projectPath, {
            method: 'delete',
            reference: { objectType: 'collection', id: validatedProps.id },
          });
        });

        this.dropSlugIndex(validatedProps.projectId);
      }
    );
  }

  /**
   * One page of Collections, in whatever order the filesystem returns the
   * folders rather than any sort.
   *
   * `limit` defaults to 15 and `limit: 0` returns everything from `offset`.
   * `total` counts the Collection folders on disk while `list` holds only
   * those that read and validate. A `collection.json` failing its schema goes
   * into `unreadable` with its error instead, so the two numbers disagree.
   */
  public async list<T extends Collection = Collection>(
    props: ListCollectionsProps
  ): Promise<PaginatedList<T>> {
    return this.validated(
      'list',
      listCollectionsSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('list', validatedProps.projectId);
        const offset = validatedProps.offset || 0;
        const limit = validatedProps.limit ?? 15;

        const collectionReferences = await this.listReferences(
          objectTypeSchema.enum.collection,
          validatedProps.projectId
        );

        const partialCollectionReferences =
          limit === 0
            ? collectionReferences.slice(offset)
            : collectionReferences.slice(offset, offset + limit);

        const { list, unreadable } = await this.collectResults(
          partialCollectionReferences.map(({ id }) => id),
          (id) => this.read<T>({ projectId: validatedProps.projectId, id })
        );

        return {
          total: collectionReferences.length,
          limit,
          offset,
          list,
          unreadable,
        };
      }
    );
  }

  /**
   * Counts the UUID-named folders under `collections/` without reading or
   * validating a single `collection.json`. Cheap, and higher than the length
   * of what `list` returns whenever a file fails to parse, which `list`
   * answers in `unreadable`.
   */
  public async count(props: CountCollectionsProps): Promise<number> {
    return this.validated(
      'count',
      countCollectionsSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('count', validatedProps.projectId);
        const refs = await this.listReferences(
          objectTypeSchema.enum.collection,
          validatedProps.projectId
        );
        return refs.length;
      }
    );
  }

  /**
   * Parses against the full Collection file schema, so `id`, `objectType`,
   * `created`, `updated` and the field definition slug and slug-source
   * refinements all have to be present and valid.
   *
   * A half-built object about to be passed to `create` therefore returns
   * false. It never throws.
   */
  public isCollection(obj: unknown): obj is Collection {
    return collectionFileSchema.safeParse(obj).success;
  }

  /**
   * Migrates a potentially outdated Collection file to the current schema, from the
   * Core version of the `project.json` it belongs to.
   *
   * Throws `BadRequest` when the file does not match what Core expects, with
   * the underlying `ZodError` as its cause, and `VersionSkew` for a
   * `fromVersion` of a newer major or minor. Reads no disk.
   */
  public migrate(
    fromVersion: Version,
    potentiallyOutdatedCollectionFile: unknown
  ) {
    return migrateCollectionFile(
      fromVersion,
      potentiallyOutdatedCollectionFile
    );
  }

  /**
   * The one seam between the on-disk `CollectionFile` and the returned
   * `Collection`. Today it is a plain spread, because `Collection` is
   * `collectionFileSchema.openapi('Collection')` and the two shapes are
   * identical. It is kept for the point where they diverge.
   */
  private toCollection(collectionFile: CollectionFile): Collection {
    return {
      ...collectionFile,
    };
  }
}
