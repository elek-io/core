import { z } from '@hono/zod-openapi';
import { objectTypeSchema, uuidSchema, versionSchema } from './baseSchema.js';

export const serviceTypeSchema = z.enum([
  'Git',
  'GitTag',
  'User',
  'Project',
  'Asset',
  'JsonFile',
  'Search',
  'Collection',
  'Component',
  'Entry',
  'Value',
  'Release',
  'Reference',
  'Report',
  'Account',
  'Contract',
  'Destination',
]);
export type ServiceType = z.infer<typeof serviceTypeSchema>;

/**
 * What kind of failure a `CoreError` is, the discriminant to branch on.
 *
 * @see ../../docs/error-handling.md
 */
export const coreErrorTypeSchema = z.enum([
  'NotFound',
  'BadRequest',
  'Unauthorized',
  'Conflict',
  'PreconditionFailed',
  'UpgradeFailed',
  'VersionSkew',
  'RateLimited',
  'Internal',
]);
export type CoreErrorType = z.infer<typeof coreErrorTypeSchema>;

/**
 * What Core refused for, beside the `type` saying that it refused.
 *
 * A closed list an app maps to a sentence per value, with the compiler
 * naming the value it misses. Every `PreconditionFailed` of
 * `projects.synchronize()` carries one. Each value names the state rather
 * than the call, so it also reaches every other call that can meet it.
 *
 * @see ../../docs/git-and-sync.md
 */
export const coreErrorReasonSchema = z.enum([
  'uncommitted_changes',
  'remote_holds_something_else',
  'remote_main_without_draft',
  'remote_without_atomic_push',
  'git_lfs_endpoint_unusable',
  'textual_conflict',
  'remote_advanced',
  'read_only_mode',
  'provisioned_copy',
  'not_on_draft',
  'git_library_missing',
  'remote_names_no_project',
  'project_on_another_host',
  'cloud_unreachable',
  'git_host_unreachable',
  'address_carries_credential',
  'theme_without_version',
  'unreadable_objects',
  'older_core_version',
  'newer_core_version',
]);
export type CoreErrorReason = z.infer<typeof coreErrorReasonSchema>;

/**
 * An object a list could not read, by its id and the `CoreError` reading it
 * raised, in the shape the local API answers an error with.
 *
 * `message` is the error's own and can hold a Value a schema rejected, so it
 * is for the person repairing the file and never for a log.
 */
export const unreadableObjectSchema = z.object({
  id: uuidSchema,
  type: coreErrorTypeSchema,
  reason: coreErrorReasonSchema.optional(),
  message: z.string(),
});
export type UnreadableObject = z.infer<typeof unreadableObjectSchema>;

/**
 * An object of a Project a call could not read, with the kind of object it
 * is. A synchronization names every file it would integrate this way, and a
 * Release every object it could not compare with the last Release.
 *
 * `collectionId` is there for an Entry and `version` for the copy of a
 * Contract version, because neither is addressed by its id alone.
 */
export const unreadableProjectObjectSchema = unreadableObjectSchema.extend({
  objectType: objectTypeSchema,
  collectionId: uuidSchema.optional(),
  version: versionSchema.optional(),
});
export type UnreadableProjectObject = z.infer<
  typeof unreadableProjectObjectSchema
>;

/**
 * A Project a list could not open or read, with the name and the Git
 * repository Core reads for it anyway, so an app draws a card naming it and
 * can delete the Project.
 *
 * `name` is null while `project.json` is missing, holds no valid JSON or no
 * text as its name. `remoteOriginUrl` is null for a folder whose git names
 * no remote or cannot answer.
 */
export const unreadableProjectSchema = unreadableObjectSchema.extend({
  name: z.string().nullable(),
  remoteOriginUrl: z.string().nullable(),
});
export type UnreadableProject = z.infer<typeof unreadableProjectSchema>;

/**
 * One page of a list, with what it could not read beside it. `unreadable`
 * is empty when every object read, and holds more about a Project than
 * about an object inside one.
 */
export interface PaginatedList<
  T,
  U extends UnreadableObject = UnreadableObject,
> {
  total: number;
  limit: number;
  offset: number;
  list: T[];
  unreadable: U[];
}

/**
 * The zod counterpart of the `PaginatedList<T>` interface above.
 *
 * The local API describes its list responses with it in OpenAPI, and the
 * generated API client parses responses through it, so the two shapes have to
 * stay in step.
 *
 * `total` is how many objects exist, not how many `list` holds.
 */
export function paginatedListOf<T extends z.ZodTypeAny>(schema: T) {
  return z.object({
    total: z.number(),
    limit: z.number(),
    offset: z.number(),
    list: z.array(schema),
    unreadable: z.array(unreadableObjectSchema),
  });
}

export interface PaginationOptions {
  limit: number;
  offset: number;
}

/**
 * `props: never` is deliberate. It lets every implementing service declare
 * its own props type while this interface pins only the method names and the
 * return types.
 */
export interface CrudService<T> {
  create: (props: never) => Promise<T>;
  read: (props: never) => Promise<T>;
  update: (props: never) => Promise<T>;
  delete: (props: never) => Promise<void>;
}

/**
 * A service that can also page through its objects: `list` returns a
 * `PaginatedList` while `count` reports the whole set.
 */
export interface CrudServiceWithListCount<T> extends CrudService<T> {
  /**
   * One page, and the contract every implementation owes its own block,
   * because a concrete block replaces this one in the consumer's editor
   * rather than adding to it.
   *
   * `limit` defaults to 15 and `limit: 0` returns everything from `offset`.
   * `total` counts the references on disk rather than the page. Anything that
   * fails to read, a missing file, an IO error or a schema rejection, goes
   * into `unreadable` by its id and its error instead of failing the call, so
   * `list` can be shorter than both `limit` and `total`.
   */
  list: (...props: never[]) => Promise<PaginatedList<T>>;
  /**
   * Counts file references without reading or validating one, so it reports
   * the same number `list` returns as `total` and includes the objects `list`
   * answers in `unreadable`.
   */
  count: (...props: never[]) => Promise<number>;
}

const listSchema = z.strictObject({
  projectId: uuidSchema,
  limit: z.number().optional(),
  offset: z.number().optional(),
});

export const listCollectionsSchema = listSchema;
export type ListCollectionsProps = z.infer<typeof listCollectionsSchema>;

export const listComponentsSchema = listSchema;
export type ListComponentsProps = z.infer<typeof listComponentsSchema>;

export const listEntriesSchema = listSchema.extend({
  collectionId: uuidSchema,
});
export type ListEntriesProps = z.infer<typeof listEntriesSchema>;

export const listAssetsSchema = listSchema;
export type ListAssetsProps = z.infer<typeof listAssetsSchema>;

export const listProjectsSchema = listSchema.omit({
  projectId: true,
});
export type ListProjectsProps = z.infer<typeof listProjectsSchema>;

export const listGitTagsSchema = z.strictObject({
  path: z.string(),
});
export type ListGitTagsProps = z.infer<typeof listGitTagsSchema>;
