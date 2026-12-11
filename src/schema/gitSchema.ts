import { z } from '@hono/zod-openapi';
import { objectTypeSchema, uuidSchema, versionSchema } from './baseSchema.js';

/**
 * Signature git uses to identify users
 */
export const gitSignatureSchema = z.object({
  name: z.string().regex(/^[^|]+$/, 'Name must not contain pipe characters'),
  email: z.string().email(),
});
export type GitSignature = z.infer<typeof gitSignatureSchema>;

export const gitMessageSchema = z.object({
  method: z.enum(['create', 'update', 'delete', 'upgrade', 'release']),
  reference: z.object({
    objectType: objectTypeSchema,
    /**
     * ID of the objectType
     */
    id: uuidSchema,
    /**
     * Only present if the objectType is of "entry"
     */
    collectionId: uuidSchema.optional(),
  }),
});
export type GitMessage = z.infer<typeof gitMessageSchema>;

export const gitTagMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('release'),
    version: versionSchema,
  }),
  z.object({
    type: z.literal('preview'),
    version: versionSchema,
  }),
  z.object({
    type: z.literal('upgrade'),
    coreVersion: versionSchema,
  }),
]);
export type GitTagMessage = z.infer<typeof gitTagMessageSchema>;

export const gitTagSchema = z.object({
  id: uuidSchema,
  message: gitTagMessageSchema,
  author: gitSignatureSchema,
  datetime: z.iso.datetime(),
  /**
   * SHA-1 hash of the commit the tag points at
   */
  commitHash: z.hash('sha1'),
});
export type GitTag = z.infer<typeof gitTagSchema>;

/**
 * A tag carrying a Project version. That is a Release or preview
 * Release tag, as opposed to a Core upgrade tag.
 */
export type VersionedGitTag = GitTag & {
  message: Extract<GitTagMessage, { type: 'release' | 'preview' }>;
};

/**
 * Narrows a `GitTag` to one carrying a Project version, so
 * `.filter(isVersionedTag)` keeps the `release` and `preview` tags and drops
 * the Core upgrade tags a Project's tag list also holds.
 *
 * An upgrade tag carries `coreVersion` and no `version`, so this guard is
 * what makes `tag.message.version` reachable without a cast.
 */
export const isVersionedTag = (tag: GitTag): tag is VersionedGitTag =>
  tag.message.type === 'release' || tag.message.type === 'preview';

/**
 * One entry of `git status`, as porcelain v2 reported it.
 *
 * `path` is the path relative to the repository root, and a renamed entry
 * carries its new path rather than the pair. `isStaged` says whether the
 * change is in the index, so a file both staged and changed again in the
 * working tree is one entry carrying its staged state.
 */
export const gitFileStatusSchema = z.object({
  path: z.string(),
  status: z.enum([
    'added',
    'modified',
    'deleted',
    'renamed',
    'untracked',
    'unmerged',
  ]),
  isStaged: z.boolean(),
});
export type GitFileStatus = z.infer<typeof gitFileStatusSchema>;

export const gitStatusSchema = z.object({
  isClean: z.boolean(),
  files: z.array(gitFileStatusSchema),
});
export type GitStatus = z.infer<typeof gitStatusSchema>;

export const gitCommitSchema = z.object({
  /**
   * SHA-1 hash of the commit
   */
  hash: z.hash('sha1'),
  message: gitMessageSchema,
  author: gitSignatureSchema,
  datetime: z.iso.datetime(),
  tag: gitTagSchema.nullable(),
});
export type GitCommit = z.infer<typeof gitCommitSchema>;

/**
 * The Release a commit belongs to, read from that Release's git tag.
 *
 * `tagId` and `version` address the same Release `core.releases.list()`
 * returns, so an app can join the two.
 */
export const commitReleaseSchema = z.object({
  tagId: uuidSchema,
  version: versionSchema,
  datetime: z.iso.datetime(),
});
export type CommitRelease = z.infer<typeof commitReleaseSchema>;

/**
 * A commit with the first Release that included it, `null` while no Release
 * does. A preview Release is a snapshot of `draft` rather than released
 * content, so it is never named here.
 */
export const gitCommitWithReleaseSchema = gitCommitSchema.extend({
  release: commitReleaseSchema.nullable(),
});
export type GitCommitWithRelease = z.infer<typeof gitCommitWithReleaseSchema>;

export const gitInitOptionsSchema = z.object({
  /**
   * Use the specified name for the initial branch in the newly created repository. If not specified, fall back to the default name (currently master, but this is subject to change in the future; the name can be customized via the init.defaultBranch configuration variable).
   */
  initialBranch: z.string(),
});
export type GitInitOptions = z.infer<typeof gitInitOptionsSchema>;

export const gitCloneOptionsSchema = z.object({
  /**
   * Create a shallow clone with a history truncated to the specified number of commits. Implies --single-branch unless --no-single-branch is given to fetch the histories near the tips of all branches. If you want to clone submodules shallowly, also pass --shallow-submodules.
   */
  depth: z.number(),
  /**
   * Clone only the history leading to the tip of a single branch, either specified by the --branch option or the primary branch remote's HEAD points at. Further fetches into the resulting repository will only update the remote-tracking branch for the branch this option was used for the initial cloning. If the HEAD at the remote did not point at any branch when --single-branch clone was made, no remote-tracking branch is created.
   */
  singleBranch: z.boolean(),
  /**
   * Instead of pointing the newly created HEAD to the branch pointed to by the cloned repository's HEAD, point to <name> branch instead. In a non-bare repository, this is the branch that will be checked out. --branch can also take tags and detaches the HEAD at that commit in the resulting repository.
   */
  branch: z.string(),
  /**
   * Make a bare Git repository. That is, instead of creating <directory> and placing the administrative files in <directory>`/.git`, make the <directory> itself the $GIT_DIR.
   * Used primarily to copy an existing local repository to a server, where you want to set up the repository as a central point to work with others.
   *
   * The destination path for the cloned repository should end with a .git by convention.
   *
   * @see https://git-scm.com/book/en/v2/Git-on-the-Server-Getting-Git-on-a-Server
   */
  bare: z.boolean(),
  /**
   * Which LFS objects to fetch after the clone
   *
   * `all` fetches the LFS objects of the whole history, keeping every
   * Asset available offline. `current` fetches only the objects of the
   * checked-out ref, meant for build-mode clones in CI.
   *
   * @default 'all'
   */
  lfs: z.enum(['all', 'current']),
});
export type GitCloneOptions = z.infer<typeof gitCloneOptionsSchema>;

export const gitMergeOptionsSchema = z.object({
  squash: z.boolean(),
});
export type GitMergeOptions = z.infer<typeof gitMergeOptionsSchema>;

export const gitSwitchOptionsSchema = z.strictObject({
  /**
   * If true, creates a new local branch and then switches to it
   *
   * @see https://git-scm.com/docs/git-switch#Documentation/git-switch.txt---createltnew-branchgt
   */
  create: z.boolean().optional(),
  /**
   * If true, detaches HEAD at the given ref, which can also be a tag
   *
   * @see https://git-scm.com/docs/git-switch#Documentation/git-switch.txt---detach
   */
  detach: z.boolean().optional(),
  /**
   * If true, creates the branch at `startPoint`, resetting it there
   * when it already exists, then switches to it
   *
   * @see https://git-scm.com/docs/git-switch#Documentation/git-switch.txt---force-createltnew-branchgt
   */
  forceCreate: z.boolean().optional(),
  /**
   * The ref the branch starts at when `forceCreate` is set
   */
  startPoint: z.string().optional(),
  /**
   * If true, local modifications are thrown away instead of aborting
   * the switch
   *
   * @see https://git-scm.com/docs/git-switch#Documentation/git-switch.txt---discard-changes
   */
  discardChanges: z.boolean().optional(),
});
export type GitSwitchOptions = z.infer<typeof gitSwitchOptionsSchema>;

export const gitLogOptionsSchema = z.object({
  /**
   * Limit the result to given number of commits
   */
  limit: z.number().optional(),
  /**
   * Only list commits that are between given SHAs or tag names
   *
   * `from` is exclusive and `to` is inclusive, which is git's own `from..to`
   * range. This is what `core.projects.getChanges()` returns as `ahead` and
   * `behind`, so a tip commit is counted.
   */
  between: z.object({
    /**
     * From the oldest commit
     */
    from: z.string(),
    /**
     * To the newest commit
     *
     * Defaults to the current HEAD
     */
    to: z.string().optional(),
  }),
  /**
   * Only shows commits of given file
   */
  filePath: z.string().optional(),
});
export type GitLogOptions = z.infer<typeof gitLogOptionsSchema>;

export const createGitTagSchema = gitTagSchema
  .pick({
    message: true,
  })
  .extend({
    path: z.string(),
    hash: z.string().optional(),
  })
  .strict();
export type CreateGitTagProps = z.infer<typeof createGitTagSchema>;

export const readGitTagSchema = z.strictObject({
  path: z.string(),
  id: uuidSchema.readonly(),
});
export type ReadGitTagProps = z.infer<typeof readGitTagSchema>;

export const deleteGitTagSchema = readGitTagSchema.extend({});
export type DeleteGitTagProps = z.infer<typeof deleteGitTagSchema>;

export const countGitTagsSchema = z.strictObject({
  path: z.string(),
});
export type CountGitTagsProps = z.infer<typeof countGitTagsSchema>;
