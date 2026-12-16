import Fs from 'fs-extra';
import Path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import Semver from 'semver';
import type { ZodType } from 'zod';
import type {
  Asset,
  Collection,
  Component,
  ContractCopy,
  DestinationFile,
  Entry,
  FileReference,
  ObjectType,
  UnreadableObject,
  UnreadableProject,
  UnreadableProjectObject,
  Uuid,
  Version,
} from '../schema/index.js';
import {
  assetFileSchema,
  cloneProjectSchema,
  collectionFileSchema,
  componentFileSchema,
  entryFileSchema,
  flattenFieldDefinitions,
  contentChannelSchema,
  contractFileSchema,
  contractVersionFileSchema,
  createProjectSchema,
  destinationFileSchema,
  isVersionedTag,
  provisionProjectSchema,
  currentBranchProjectSchema,
  deleteProjectSchema,
  getChangesProjectSchema,
  listBranchesProjectSchema,
  listProjectsSchema,
  objectTypeSchema,
  migrateProjectSchema,
  projectBranchSchema,
  projectNameSchema,
  projectFileSchema,
  projectFolderSchema,
  projectHistorySchema,
  projectSchema,
  readProjectSchema,
  serviceTypeSchema,
  setRemoteOriginUrlProjectSchema,
  switchBranchProjectSchema,
  synchronizeProjectSchema,
  updateProjectSchema,
  upgradeProjectSchema,
  type CloneProjectProps,
  type CreateProjectProps,
  type ProvisionProjectProps,
  type CrudServiceWithListCount,
  type CurrentBranchProjectProps,
  type DeleteProjectProps,
  type ElekIoCoreOptions,
  type GetChangesProjectProps,
  type ListBranchesProjectProps,
  type ListProjectsProps,
  type PaginatedList,
  type Project,
  type ProjectFile,
  type ProjectHistoryProps,
  type ProjectHistoryResult,
  type ProvisionResult,
  type ProvisionSource,
  type ReadProjectProps,
  type SetRemoteOriginUrlProjectProps,
  type SwitchBranchProjectProps,
  type SynchronizeProjectProps,
  type UpdateProjectProps,
  type UpgradeProjectProps,
  type VersionedGitTag,
  upgradeableFileSchema,
} from '../schema/index.js';
import {
  applyMigrations,
  migrateAssetFile,
  migrateCollectionFile,
  migrateComponentFile,
  migrateContractFile,
  migrateDestinationFile,
  migrateEntryFile,
  migrating,
  projectMigrations,
} from './migrations/index.js';
import { isNotEmpty, PROVISIONED_MARKER } from '../util/node.js';
import { collectionUpdateProps } from '../util/collection.js';
import { acceptedContentLossOf } from '../util/contentLoss.js';
import { redactUrlCredentials } from '../util/git.js';
import { INITIAL_PROJECT_VERSION } from '../util/release.js';
import { componentRingOf } from '../util/componentRing.js';
import { rowsNotOfContract } from '../util/destinationCheck.js';
import { compareCoreVersion, versionSkewError } from '../util/coreVersion.js';
import { CoreError, datetime, uuid } from '../util/shared.js';
import { unreadableOf } from '../util/unreadable.js';
import {
  detectUniqueValueCollisions,
  type UniqueValueCollision,
} from '../util/uniqueFieldValues.js';
import { AbstractEntityService } from './AbstractEntityService.js';
import type { AssetService } from './AssetService.js';
import type { CollectionService } from './CollectionService.js';
import type { ComponentService } from './ComponentService.js';
import type { EntryService } from './EntryService.js';
import type { ReferenceService } from './ReferenceService.js';
import type { GitService } from './GitService.js';
import type { CacheService } from './CacheService.js';
import type { JsonFileService } from './JsonFileService.js';
import type { LogService } from './LogService.js';
import type { PathTo } from '../util/node.js';

/**
 * A Project is a git repository under the data directory, and every mutating
 * call commits. Beyond create, read, update and delete this service clones,
 * provisions, synchronizes, upgrades and switches branches.
 *
 * @see ../../docs/git-and-sync.md
 */
export class ProjectService
  extends AbstractEntityService
  implements CrudServiceWithListCount<Project>
{
  private coreVersion: Version;
  private assetService: AssetService;
  private collectionService: CollectionService;
  private componentService: ComponentService;
  private entryService: EntryService;
  private referenceService: ReferenceService;

  constructor(
    coreVersion: Version,
    options: ElekIoCoreOptions,
    pathTo: PathTo,
    logService: LogService,
    jsonFileService: JsonFileService,
    cacheService: CacheService,
    gitService: GitService,
    assetService: AssetService,
    collectionService: CollectionService,
    componentService: ComponentService,
    entryService: EntryService,
    referenceService: ReferenceService
  ) {
    super(
      serviceTypeSchema.enum.Project,
      options,
      pathTo,
      logService,
      gitService,
      jsonFileService,
      cacheService
    );

    this.coreVersion = coreVersion;
    this.assetService = assetService;
    this.collectionService = collectionService;
    this.componentService = componentService;
    this.entryService = entryService;
    this.referenceService = referenceService;
  }

  /**
   * Creates the Project folder with its `assets`, `collections`,
   * `components`, `contracts`, `destinations` and `lfs` subfolders, writes
   * `.gitignore` and `.gitattributes`, then initializes a git repository
   * whose first commit lands on `main`. It is left checked out on `draft`.
   *
   * Throws `PreconditionFailed` in read-only mode and `Unauthorized` without
   * a User. A failure at any step removes the half-created folder, the only
   * rollback available while there is no `HEAD` to reset to.
   *
   * @see ../../docs/git-and-sync.md
   */
  public create(props: CreateProjectProps): Promise<Project> {
    return this.mutating(
      'create',
      createProjectSchema,
      props,
      async (validatedProps) => {
        const id = uuid();

        const projectFile: ProjectFile = {
          ...validatedProps,
          objectType: 'project',
          id,
          created: datetime(),
          updated: null,
          coreVersion: this.coreVersion,
          version: INITIAL_PROJECT_VERSION,
        };

        const projectPath = this.pathTo.project(id);

        try {
          await Fs.ensureDir(projectPath);
          await this.createFolderStructure(projectPath);
          await this.createGitignore(projectPath);
          await this.createGitattributes(projectPath);
          await this.gitService.init(projectPath, {
            initialBranch: projectBranchSchema.enum.main,
          });
          await this.jsonFileService.create(
            projectFile,
            this.pathTo.projectFile(id),
            projectFileSchema
          );
          await this.gitService.add(projectPath, ['.']);
          await this.gitService.commit(projectPath, {
            method: 'create',
            reference: { objectType: 'project', id },
          });
          await this.gitService.branches.switch(
            projectPath,
            projectBranchSchema.enum.draft,
            {
              create: true,
            }
          );
          return await this.toProject(projectFile);
        } catch (error) {
          // Not withGitRollback and not delete(). For most of the window
          // above there is no HEAD for a reset to reach, and delete() asks
          // git about a folder that may not be a repository yet, whose
          // failure would replace the one the caller has to see
          await Fs.remove(projectPath).catch((removeError: unknown) =>
            this.logService.error({
              source: 'core',
              message: `Failed to remove "${projectPath}" after a failed create, it has to be removed by hand`,
              meta: {
                'file.path': projectPath,
                'exception.message':
                  removeError instanceof Error
                    ? removeError.message
                    : String(removeError),
              },
            })
          );
          this.cacheService.clear();
          throw error;
        }
      }
    );
  }

  /**
   * Clones a Project by URL into a working copy for editing, with its whole
   * history and every LFS object, checked out on a local `draft` tracking
   * the remote's. To build from content, use `provision()` instead.
   *
   * A Project an older Core wrote comes down and shows with its upgrade,
   * while one a newer Core wrote throws `VersionSkew`. Throws
   * `PreconditionFailed` for a remote with no `draft` and `Conflict` for a
   * Project that exists locally. It writes no commit, so it needs no User.
   *
   * @see ../../docs/git-and-sync.md
   */
  public clone(props: CloneProjectProps): Promise<Project> {
    return this.validated('clone', cloneProjectSchema, props, async () => {
      const tmpProjectPath = Path.join(this.pathTo.tmp, uuid());
      const { draft, main } = projectBranchSchema.enum;

      try {
        // Asked up front, because `git clone --branch` fails with an untyped
        // git error on a branch the remote lacks
        const remoteRefs = await this.gitService.lsRemote(props.url);
        if (!remoteRefs.includes(`refs/heads/${draft}`)) {
          throw CoreError.preconditionFailed(
            `The remote has no "${draft}" branch, so it is not a Project remote, which holds both "${main}" and "${draft}"`
          );
        }

        await this.gitService.clone(props.url, tmpProjectPath, {
          branch: draft,
        });

        // Read loosely, so a Project an older Core wrote comes down and
        // shows with its upgrade rather than failing the download
        const json = await this.jsonFileService.unsafeRead(
          Path.join(tmpProjectPath, 'project.json')
        );
        const loose = upgradeableFileSchema.parse(json);
        const comparison = compareCoreVersion(loose.coreVersion);
        if (comparison === 'newer') {
          throw versionSkewError({
            what: `The Project at "${redactUrlCredentials(props.url)}"`,
            version: loose.coreVersion,
            comparison,
          });
        }
        const projectFile = this.migrate(json);

        const projectPath = this.pathTo.project(projectFile.id);
        const alreadyExists = await Fs.pathExists(projectPath);

        if (alreadyExists) {
          throw CoreError.conflict(
            `Cannot clone Project "${projectFile.id}": it already exists locally. Delete it before cloning it again.`
          );
        }

        await Fs.move(tmpProjectPath, projectPath);
        // The clone changed location, cached reads must not serve
        // its tmp paths
        this.cacheService.clear();
        return await this.toProject(projectFile);
      } catch (error) {
        await this.jsonFileService.delete(tmpProjectPath);
        throw error;
      }
    });
  }

  /**
   * Ensures a provisioned copy of the Project exists in the data directory at
   * the given ref, provisioning it from the remote when needed. Idempotent,
   * meant to run before every build.
   *
   * A provisioned copy consumes content, it is not for editing. Use `clone()`
   * to work on a Project instead. Runs on a read-only Core without a User.
   * Throws `PreconditionFailed` for an unreachable remote and for a copy
   * another application manages asked for anything but `draft`.
   *
   * @see ../../docs/provisioning.md
   */
  public provision(props: ProvisionProjectProps): Promise<ProvisionResult> {
    return this.validated(
      'provision',
      provisionProjectSchema,
      props,
      async (validatedProps) => {
        const { id, url } = validatedProps;
        const ref = validatedProps.ref ?? contentChannelSchema.enum.release;
        const projectPath = this.pathTo.project(id);
        const markerPath = this.pathTo.projectProvisionedMarker(id);

        const exists = await Fs.pathExists(projectPath);
        const hasMarker = await Fs.pathExists(markerPath);

        let source: ProvisionSource = 'remote';

        if (exists && !hasMarker) {
          this.assertDraftOfManagedCopy(id, ref);
          source = 'local-managed';
          this.logService.info({
            source: 'core',
            message: `Project "${id}" is managed by another application, reading its drafts as they are`,
            meta: { 'elek.project.id': id, 'elek.git.ref': ref },
          });
        } else if (!exists) {
          await this.provisionClone(id, url, ref);
        } else if (await this.holdsPinnedVersion(id, ref)) {
          source = 'local-pin';
          this.logService.info({
            source: 'core',
            message: `Project "${id}" already holds the pinned version ${ref}, skipping the remote`,
            meta: { 'elek.project.id': id, 'elek.git.ref': ref },
          });
        } else {
          let fetched: ProvisionFetch;
          try {
            fetched = await this.provisionFetch(id, url, ref);
          } catch (error) {
            this.rejectUnreachableRemote(id, ref, error);
          }
          await this.provisionRefresh(id, url, ref, fetched);
        }

        const projectFile = this.migrate(
          await this.jsonFileService.unsafeRead(this.pathTo.projectFile(id))
        );
        const project = await this.toProject(projectFile);

        return { project, source };
      }
    );
  }

  /**
   * Refuses a copy another application manages for every ref but
   * `draft`, which is the only content such a copy holds
   *
   * Its working tree carries whatever is being edited, so building a
   * channel or a version from it would publish content the ref does
   * not name, without the copy being touched to say so.
   */
  private assertDraftOfManagedCopy(id: string, ref: string): void {
    if (ref === contentChannelSchema.enum.draft) {
      return;
    }
    throw CoreError.preconditionFailed(
      `Project "${id}" in the data directory is managed by another application, for example elek.io Desktop, so it holds drafts rather than "${ref}". Set ELEK_IO_CHANNEL=draft to build those drafts, or ref: 'draft' in the configuration, which that variable overrides while it names another channel. For "${ref}", point ELEK_IO_DATA_DIR at another directory, which provisioning then fills.`
    );
  }

  /**
   * True when the ref pins an exact Release version instead of
   * following a channel
   */
  private isVersionPin(ref: string): boolean {
    return !contentChannelSchema.safeParse(ref).success;
  }

  /**
   * True when the ref is an exact version and the copy already sits on
   * that Release tag
   *
   * Release tags are immutable by convention, so the pin is already
   * satisfied and the whole network phase can be skipped. The local
   * tags are trustworthy here, a provisioned copy is only ever written
   * by provisioning itself.
   */
  private async holdsPinnedVersion(id: string, ref: string): Promise<boolean> {
    if (!this.isVersionPin(ref)) {
      return false;
    }

    const projectPath = this.pathTo.project(id);
    const { list: tags } = await this.gitService.tags.list({
      path: projectPath,
    });
    const pinned = tags
      .filter(isVersionedTag)
      .find((tag) => tag.message.version === ref);
    if (!pinned) {
      return false;
    }

    const [head, tagged] = await Promise.all([
      this.gitService.revParse(projectPath, 'HEAD'),
      this.gitService.revParse(projectPath, `${pinned.id}^{commit}`),
    ]);
    return head === tagged;
  }

  /**
   * Refuses a refresh whose network phase failed, naming the offline
   * way out the ref has, which the drafts have none of
   *
   * The copy on disk holds whatever the last reachable remote decided,
   * which is not what the ref names any more. A pin is a way out only
   * for a ref that resolves through tags. The drafts follow the
   * remote's branch on every run, so they have no offline way at all
   * and the refusal says so instead of naming one.
   */
  private rejectUnreachableRemote(
    id: string,
    ref: string,
    error: unknown
  ): never {
    // A rejected or expired token is an actionable configuration
    // error, which naming the network would mask.
    if (error instanceof CoreError && error.type === 'Unauthorized') {
      throw error;
    }

    const wayOut =
      ref === contentChannelSchema.enum.draft
        ? 'Build again once the remote answers. Provisioning fetches the drafts on every run, so there is no way to build them from this copy without the network.'
        : 'Build again once the remote answers, or set the ref to the exact Release version the copy already holds, which needs no network.';

    throw CoreError.preconditionFailed(
      `Could not reach the remote of Project "${id}" to provision "${ref}", so nothing was built: the copy in the data directory may hold other content than "${ref}" names. ${wayOut}`,
      error
    );
  }

  /**
   * Maps a channel ref to the branch it follows, or null for refs
   * that resolve through tags (`release`, `preview` and exact
   * versions)
   */
  private refToBranch(ref: string): string | null {
    if (ref === contentChannelSchema.enum.draft) {
      return projectBranchSchema.enum.draft;
    }
    return null;
  }

  /**
   * Throws the typed error for a branch the remote does not have
   */
  private assertRemoteBranch(remoteRefs: string[], branch: string): void {
    if (remoteRefs.includes(`refs/heads/${branch}`)) {
      return;
    }
    throw CoreError.notFound(
      `The remote has no "${branch}" branch, so there are no drafts to provision`
    );
  }

  /**
   * Picks the tag names out of the ref names a remote advertises
   */
  private toRemoteTagNames(remoteRefs: string[]): Set<string> {
    return new Set(
      remoteRefs
        .filter((remoteRef) => remoteRef.startsWith('refs/tags/'))
        .map((remoteRef) => remoteRef.replace('refs/tags/', ''))
    );
  }

  /**
   * Fetches the tag objects of the remote into the repository
   *
   * Channels and versions live in tags, which can only be resolved
   * once the tag objects are present. The fetch is skipped for a
   * tagless remote, where a shallow tag fetch would fail.
   */
  private async fetchTags(
    path: string,
    remoteTagNames: Set<string>
  ): Promise<void> {
    if (remoteTagNames.size === 0) {
      return;
    }
    await this.gitService.fetch(path, {
      ref: '+refs/tags/*:refs/tags/*',
      depth: 1,
    });
  }

  /**
   * Reads the provisioned project.json loosely and throws when it
   * belongs to a different Project than requested, or when it was
   * written by a newer Core than installed
   */
  private async verifyProvisioned(
    id: string,
    url: string,
    path: string
  ): Promise<void> {
    const projectFile = migrateProjectSchema.parse(
      await this.jsonFileService.unsafeRead(Path.join(path, 'project.json'))
    );
    if (projectFile.id !== id) {
      throw CoreError.badRequest(
        `The remote at "${redactUrlCredentials(url)}" contains Project "${projectFile.id}", not the requested Project "${id}"`
      );
    }
    // Fails fast on version skew, before the copy is used
    this.migrate(projectFile);
  }

  /**
   * Build-mode clone: shallow, single ref, LFS objects of the
   * checked-out ref only, plus the provisioning marker. Staged in the
   * tmp directory and moved into place as the single final step, so a
   * crash can never leave a half-provisioned, marker-less copy behind
   * that would be mistaken for a Desktop-managed one.
   */
  private async provisionClone(
    id: string,
    url: string,
    ref: string
  ): Promise<void> {
    const branch = this.refToBranch(ref);
    const remoteRefs = await this.gitService.lsRemote(url);
    if (branch) {
      this.assertRemoteBranch(remoteRefs, branch);
    }

    const stagingPath = Path.join(this.pathTo.tmp, uuid());
    try {
      if (branch) {
        await this.gitService.clone(url, stagingPath, {
          branch,
          depth: 1,
          singleBranch: true,
          lfs: 'current',
        });
      } else {
        // Clone the remote HEAD first, then check the resolved tag out
        await this.gitService.clone(url, stagingPath, {
          depth: 1,
          singleBranch: true,
          lfs: 'current',
        });
        const remoteTagNames = this.toRemoteTagNames(remoteRefs);
        await this.fetchTags(stagingPath, remoteTagNames);
        await this.checkoutTag(stagingPath, ref, remoteTagNames);
        // Materialize the LFS objects of the tag's ref
        await this.gitService.lfs.fetch(stagingPath);
        await this.gitService.lfs.checkout(stagingPath);
      }

      await this.verifyProvisioned(id, url, stagingPath);

      await Fs.writeFile(
        Path.join(stagingPath, PROVISIONED_MARKER),
        'Provisioned by @elek-io/core\n'
      );

      await Fs.move(stagingPath, this.pathTo.project(id));
      // The staged copy changed location, cached reads must not
      // serve its staging paths
      this.cacheService.clear();
    } catch (error) {
      await this.jsonFileService.delete(stagingPath);
      throw error;
    }
  }

  /**
   * Network phase of a refresh: points the copy at the remote, lists
   * what the remote advertises and fetches it
   *
   * Nothing here moves the working tree, so a failure leaves the
   * existing copy intact, which is what lets provision() name the
   * remote as the cause rather than a half updated copy.
   */
  private async provisionFetch(
    id: string,
    url: string,
    ref: string
  ): Promise<ProvisionFetch> {
    const projectPath = this.pathTo.project(id);
    const branch = this.refToBranch(ref);

    const previousOriginUrl =
      await this.gitService.remotes.getOriginUrl(projectPath);
    if (previousOriginUrl !== url) {
      await this.gitService.remotes.setOriginUrl(projectPath, url);
    }

    try {
      const remoteRefs = await this.gitService.lsRemote(url);
      if (branch) {
        // A branch the remote does not have is an answer from a
        // reachable remote, not a fetch failure, so the working-tree
        // phase reports it instead of the refusal naming the network
        if (remoteRefs.includes(`refs/heads/${branch}`)) {
          // The remote-tracking ref is updated explicitly, because a
          // single-branch clone tracks no other branches
          await this.gitService.fetch(projectPath, {
            ref: `+refs/heads/${branch}:refs/remotes/origin/${branch}`,
            depth: 1,
          });
        }
      } else {
        await this.fetchTags(projectPath, this.toRemoteTagNames(remoteRefs));
      }
      return { remoteRefs, previousOriginUrl };
    } catch (error) {
      await this.restoreOriginUrl(projectPath, url, previousOriginUrl);
      throw error;
    }
  }

  /**
   * Working-tree phase of a refresh: a discarding switch onto the
   * fetched tip or Release tag, then the LFS objects of the checked
   * out ref
   *
   * Failures here stay hard, because the copy may be half updated.
   */
  private async provisionRefresh(
    id: string,
    url: string,
    ref: string,
    fetched: ProvisionFetch
  ): Promise<void> {
    const projectPath = this.pathTo.project(id);
    const branch = this.refToBranch(ref);

    try {
      if (branch) {
        this.assertRemoteBranch(fetched.remoteRefs, branch);
        // Force-create resets the branch onto the fetched tip and
        // switches to it, discarding any local modifications, whether
        // the branch exists locally or not
        await this.gitService.branches.switch(projectPath, branch, {
          forceCreate: true,
          startPoint: `refs/remotes/origin/${branch}`,
          discardChanges: true,
        });
      } else {
        await this.checkoutTag(
          projectPath,
          ref,
          this.toRemoteTagNames(fetched.remoteRefs)
        );
      }

      await this.verifyProvisioned(id, url, projectPath);
    } catch (error) {
      await this.restoreOriginUrl(projectPath, url, fetched.previousOriginUrl);
      throw error;
    }

    await this.gitService.lfs.fetch(projectPath);
    await this.gitService.lfs.checkout(projectPath);
  }

  /**
   * Leaves a copy pointing at the remote it was provisioned from, so a
   * corrected rerun starts clean
   */
  private async restoreOriginUrl(
    projectPath: string,
    url: string,
    previousOriginUrl: string | null
  ): Promise<void> {
    if (previousOriginUrl !== null && previousOriginUrl !== url) {
      await this.gitService.remotes.setOriginUrl(
        projectPath,
        previousOriginUrl
      );
    }
  }

  /**
   * Resolves a channel or exact version to its tag and checks it out
   * with a detached HEAD, discarding local modifications
   *
   * `release` resolves to the newest Release tag, `preview` to the
   * newest preview tag, both by semver. Resolution is strictly against
   * the tags the remote advertises, which keeps stale local tags of a
   * previously configured remote out. Their objects are already
   * fetched, because Release tags are named by UUID and carry their
   * version inside the tag message.
   */
  private async checkoutTag(
    path: string,
    ref: string,
    remoteTagNames: Set<string>
  ): Promise<void> {
    const { list: tags } = await this.gitService.tags.list({ path });
    const versionedTags = tags
      .filter(isVersionedTag)
      .filter((tag) => remoteTagNames.has(tag.id));

    let match: VersionedGitTag | null = null;
    if (
      ref === contentChannelSchema.enum.release ||
      ref === contentChannelSchema.enum.preview
    ) {
      const type =
        ref === contentChannelSchema.enum.release ? 'release' : 'preview';
      for (const tag of versionedTags) {
        if (tag.message.type !== type) {
          continue;
        }
        if (
          match === null ||
          Semver.gt(tag.message.version, match.message.version)
        ) {
          match = tag;
        }
      }
      if (!match) {
        if (type === 'release') {
          throw CoreError.preconditionFailed(
            'No Release has been published yet. Publish a Release first, or provision the "preview" or "draft" channel instead.'
          );
        }
        throw CoreError.preconditionFailed(
          'No preview Release has been published yet. Publish a preview first, or provision another channel.'
        );
      }
    } else {
      match = versionedTags.find((tag) => tag.message.version === ref) ?? null;
      if (!match) {
        const available = versionedTags.map((tag) => tag.message.version);
        throw CoreError.notFound(
          `No Release with version "${ref}" exists. Available versions: ${
            available.join(', ') || 'none'
          }`
        );
      }
    }

    await this.gitService.branches.switch(path, match.id, {
      detach: true,
      discardChanges: true,
    });
  }

  /**
   * Returns a Project by ID
   *
   * If a commit hash is provided, the Project is read from history
   */
  public read(props: ReadProjectProps): Promise<Project> {
    return this.validated('read', readProjectSchema, props, async () => {
      await this.assertProjectOpens('read', props.id);
      if (!props.commitHash) {
        const projectFile = await this.jsonFileService.read(
          this.pathTo.projectFile(props.id),
          projectFileSchema
        );
        return await this.toProject(projectFile);
      } else {
        const content = await this.gitService.getFileContentAtCommit(
          this.pathTo.project(props.id),
          this.pathTo.projectFile(props.id),
          props.commitHash
        );
        const projectFile = this.migrate(JSON.parse(content));
        return await this.toProject(projectFile);
      }
    });
  }

  /**
   * `history` holds the commits that touched `project.json` alone, while
   * `fullHistory` holds every commit in the repository, Assets, Collections
   * and Entries included.
   *
   * Both are read straight from git, with no pagination.
   */
  public history(props: ProjectHistoryProps): Promise<ProjectHistoryResult> {
    return this.validated('history', projectHistorySchema, props, async () => {
      await this.assertProjectOpens('history', props.id);
      const projectPath = this.pathTo.project(props.id);

      const fullHistory = await this.gitService.log(projectPath);
      const history = await this.gitService.log(projectPath, {
        filePath: this.pathTo.projectFile(props.id),
      });
      return { history, fullHistory };
    });
  }

  /**
   * Writes `project.json` and commits it.
   *
   * Throws `PreconditionFailed` in read-only mode, on a provisioned copy and
   * off the `draft` branch.
   * A failure between the write and the commit rolls the working tree back,
   * so the Project on disk is the one before the call.
   *
   * @see ../../contributing/error-handling-internals.md
   */
  public update(props: UpdateProjectProps): Promise<Project> {
    return this.mutating(
      'update',
      updateProjectSchema,
      props,
      async (validatedProps) => {
        await this.assertNotProvisioned('update', validatedProps.id);
        await this.assertProjectOpens('update', validatedProps.id);
        await this.assertOnDraft('update', validatedProps.id);

        const projectPath = this.pathTo.project(validatedProps.id);
        const filePath = this.pathTo.projectFile(validatedProps.id);

        const prevProjectFile = await this.read({ id: validatedProps.id });

        const projectFile: ProjectFile = {
          ...prevProjectFile,
          ...validatedProps,
          updated: datetime(),
        };

        return this.withGitRollback(projectPath, async () => {
          await this.jsonFileService.update(
            projectFile,
            filePath,
            projectFileSchema
          );
          await this.gitService.add(projectPath, [filePath]);
          await this.gitService.commit(projectPath, {
            method: 'update',
            reference: { objectType: 'project', id: projectFile.id },
          });
          return await this.toProject(projectFile);
        });
      }
    );
  }

  /**
   * Brings the Project to the installed Core's major and minor, in one
   * commit that writes `project.json` and the files a migration changes and
   * nothing else, with an `upgrade` tag beside it. It reads every file first
   * and changes nothing while one does not read, and with a remote it takes
   * in what teammates shared before it writes.
   *
   * Throws `UpgradeFailed` while there is nothing to upgrade from,
   * `VersionSkew` for a newer remote and `Conflict` for an unreadable file.
   *
   * @see ../../docs/schema-changes.md
   */
  public upgrade(props: UpgradeProjectProps): Promise<void> {
    return this.mutating('upgrade', upgradeProjectSchema, props, async () => {
      await this.assertNotProvisioned('upgrade', props.id);
      await this.assertOnDraft('upgrade', props.id);

      const projectPath = this.pathTo.project(props.id);
      const projectFilePath = this.pathTo.projectFile(props.id);
      const fromVersion = await this.ensureProjectIsUpgradeable(
        projectFilePath,
        props.force
      );

      this.logService.info({
        source: 'core',
        message: `Attempting to upgrade Project "${props.id}" from Core version ${fromVersion} to ${this.coreVersion}`,
        meta: {
          'elek.project.id': props.id,
          'elek.upgrade.from_version': fromVersion,
          'elek.upgrade.to_version': this.coreVersion,
        },
      });

      // The upgrade's own calls, which read and write a Project this Core
      // opens only to upgrade it, and write on a branch of their own
      const upgradeBranchName = `upgrade/core-${fromVersion}-to-${this.coreVersion}`;
      return AbstractEntityService.upgradingOn(
        projectPath,
        upgradeBranchName,
        () => this.upgradeProject(props, fromVersion, upgradeBranchName)
      );
    });
  }

  /**
   * The upgrade itself, with the calls of every step already allowed on the
   * Project and on its own branch.
   *
   * @see ../../docs/schema-changes.md
   */
  private async upgradeProject(
    props: UpgradeProjectProps,
    fromVersion: Version,
    upgradeBranchName: string
  ): Promise<void> {
    const projectPath = this.pathTo.project(props.id);
    const { draft } = projectBranchSchema.enum;

    // Before anything changes, so a Project this Core cannot read whole
    // stays exactly as it was found
    const checked = await this.migratedObjectFiles(props.id, fromVersion);

    const hasOrigin = await this.gitService.remotes.hasOrigin(projectPath);
    if (hasOrigin === false) {
      await this.writeUpgrade(
        props.id,
        fromVersion,
        upgradeBranchName,
        checked
      );
      this.logUpgraded(props.id, fromVersion, checked.length);
      return;
    }

    // Where `draft` stood before anything of the remote came in, so a
    // refusal of the integrated tree leaves this copy as the upgrade found
    // it rather than holding a teammate's state under a message that says
    // nothing was changed
    const tipBefore = await this.gitService.revParse(projectPath, draft);
    let integrated: IntegratedRemote;
    let tookTheirUpgrade = false;
    let written = 0;
    try {
      integrated = await this.integrateBeforeUpgrade(
        props.id,
        projectPath,
        draft
      );
      // A teammate's upgrade that came in with the remote is the upgrade, so
      // nothing of its own is written. `force` on a Project already holding
      // the installed version writes its own, because nothing came in for it
      tookTheirUpgrade =
        compareCoreVersion(fromVersion) !== 'same' &&
        compareCoreVersion(integrated.coreVersion) === 'same';
      // Read again only where the integration moved the tree, because the
      // files to check and the version to migrate from are another set then
      const migrated =
        (await this.gitService.revParse(projectPath, draft)) === tipBefore
          ? checked
          : await this.migratedObjectFiles(props.id, integrated.coreVersion);
      if (tookTheirUpgrade === false) {
        await this.writeUpgrade(
          props.id,
          integrated.coreVersion,
          upgradeBranchName,
          migrated
        );
        written = migrated.length;
      }
    } catch (error) {
      await this.undoIntegration(projectPath, tipBefore);
      throw error;
    }

    // The upgrade is in place from here on. What a sync checks before it
    // pushes is checked the same way, and a broken rule keeps the upgraded
    // tree rather than undoing it, so the editor fixes it in the Project
    // this Core now opens and synchronizes
    await this.assertSharable(props.id);
    await this.gitService.push(
      projectPath,
      integrated.firstPushRefs === null
        ? undefined
        : {
            refs: integrated.firstPushRefs,
            atomic: true,
            setUpstream: true,
          }
    );

    this.logUpgraded(props.id, fromVersion, written, tookTheirUpgrade);
  }

  /**
   * Writes the upgrade itself: every file a migration changed and
   * `project.json`, on a branch of its own that is squashed into `draft` as
   * one commit with an `upgrade` tag beside it.
   *
   * A failure switches back to `draft` and removes that branch, so the
   * Project keeps nothing half-written.
   */
  private async writeUpgrade(
    projectId: string,
    fromVersion: Version,
    upgradeBranchName: string,
    migrated: MigratedObjectFile[]
  ): Promise<void> {
    const projectPath = this.pathTo.project(projectId);
    const { draft } = projectBranchSchema.enum;

    try {
      await this.gitService.branches.switch(projectPath, upgradeBranchName, {
        create: true,
      });

      // Every file a migration changes, written the way a consumer writes
      // it, so a Collection it changed cascades into its Entries. A file no
      // migration changed is left as it is, so a teammate's edit of it does
      // not meet a conflict at the next sync
      for (const file of migrated) {
        await this.upgradeObjectFile(
          projectId,
          fromVersion,
          file.objectType,
          file.reference,
          file.collectionId
        );
      }

      // Persist the migrated Project file directly. update() intentionally
      // omits coreVersion (not a user-updatable field), so routing through it
      // would re-write the previous version and never bump it
      const projectFilePath = this.pathTo.projectFile(projectId);
      const migratedProjectFile: ProjectFile = {
        ...this.migrate(await this.jsonFileService.unsafeRead(projectFilePath)),
        coreVersion: this.coreVersion,
        updated: datetime(),
      };
      await this.jsonFileService.update(
        migratedProjectFile,
        projectFilePath,
        projectFileSchema
      );
      await this.gitService.add(projectPath, [projectFilePath]);
      await this.gitService.commit(projectPath, {
        method: 'update',
        reference: { objectType: 'project', id: migratedProjectFile.id },
      });
      await this.gitService.branches.switch(projectPath, draft);
      await this.gitService.merge(projectPath, upgradeBranchName, {
        squash: true,
      });
      await this.gitService.commit(projectPath, {
        method: 'upgrade',
        reference: { objectType: 'project', id: migratedProjectFile.id },
      });
      await this.gitService.tags.create({
        path: projectPath,
        message: {
          type: 'upgrade',
          coreVersion: migratedProjectFile.coreVersion,
        },
      });
      await this.gitService.branches.delete(
        projectPath,
        upgradeBranchName,
        true
      );
    } catch (error) {
      await this.cleanupFailedUpgrade(projectPath, upgradeBranchName);
      throw error;
    }
  }

  /**
   * Puts `draft` and the working tree back on the commit the upgrade found
   * them on, so a refusal after the remote came in leaves this copy as it
   * was and the refusal that says nothing was changed stays true.
   *
   * Its own failure is swallowed, so the refusal that got here is the one
   * the caller sees.
   */
  private async undoIntegration(
    projectPath: string,
    tipBefore: string
  ): Promise<void> {
    try {
      await this.gitService.reset(projectPath, 'hard', tipBefore);
    } catch {
      // Best-effort undo
    }
  }

  /** What an upgrade that went through writes to the log */
  private logUpgraded(
    projectId: string,
    fromVersion: Version,
    written: number,
    tookTheirUpgrade = false
  ): void {
    const how = tookTheirUpgrade
      ? 'taking in the upgrade a teammate shared and writing nothing of its own'
      : `writing ${written} file(s) a migration changed`;
    this.logService.info({
      source: 'core',
      message: `Successfully upgraded Project "${projectId}" to Core version "${this.coreVersion}", ${how}`,
      meta: {
        'elek.project.id': projectId,
        'elek.upgrade.from_version': fromVersion,
        'elek.upgrade.to_version': this.coreVersion,
      },
    });
  }

  /**
   * Fetches the remote and integrates its `draft` into the working copy
   * before the upgrade is written, so two teammates never upgrade one
   * Project apart. Answers the Core version the integrated tree carries and
   * the refs of the first push, which is null while the remote holds the
   * Project's `draft` to integrate.
   *
   * Throws `VersionSkew` before it integrates anything when a Core of a
   * newer major or minor wrote the remote, so an upgrade of a Project a
   * teammate took further changes nothing here.
   */
  private async integrateBeforeUpgrade(
    projectId: string,
    projectPath: string,
    branch: string
  ): Promise<IntegratedRemote> {
    // Asked of the remote rather than read off the remote-tracking refs,
    // which a fetch never prunes
    const remoteRefs =
      await this.gitService.remotes.listOriginRefs(projectPath);
    await this.gitService.fetch(projectPath);
    const firstPushRefs = await this.firstPushRefs(
      projectId,
      projectPath,
      remoteRefs
    );
    if (firstPushRefs !== null) {
      return {
        coreVersion: await this.coreVersionOfProject(projectId),
        firstPushRefs,
      };
    }

    await this.assertRemoteOpens(projectId, projectPath, branch);
    await this.gitService.rebase(projectPath, `origin/${branch}`);
    await this.gitService.lfs.fetchAll(projectPath);
    return {
      coreVersion: await this.coreVersionOfProject(projectId),
      firstPushRefs: null,
    };
  }

  /** The Core version the Project's own `project.json` carries right now */
  private async coreVersionOfProject(projectId: string): Promise<Version> {
    const projectFile = upgradeableFileSchema.parse(
      await this.jsonFileService.unsafeRead(this.pathTo.projectFile(projectId))
    );
    return projectFile.coreVersion;
  }

  /**
   * Throws `Conflict` while the upgraded tree breaks a rule a sync checks,
   * so nothing the editor has to fix first reaches the remote. The tree
   * keeps the upgrade either way, as a sync keeps its own, which is what
   * every refusal here says before it names the next step.
   */
  private async assertSharable(projectId: string): Promise<void> {
    const refusal: IntegrationRefusal = {
      opens: `The upgrade of Project "${projectId}" is in place and sharing it would leave`,
      closes: 'then synchronize',
    };
    const merged = await this.readMerged(projectId);
    const danglingReferences =
      await this.referenceService.findDanglingReferences(projectId);
    if (danglingReferences.length > 0) {
      throw CoreError.conflict(
        `${refusal.opens} references that lead nowhere. Repair each, ${refusal.closes}.`,
        danglingReferences
      );
    }
    await this.assertWriteRulesHold(merged, refusal);
  }

  /**
   * Every object file of the Project read with the installed schemas, the
   * migrations from `fromVersion` applied, and answers the ones a migration
   * changes, which are the only files the upgrade writes.
   *
   * Throws `Conflict` naming every file it could not read, with each on the
   * `cause`, because a Project opens whole or not at all. The copy of a
   * Contract version is read too and never written, no migration touches
   * one.
   */
  private async migratedObjectFiles(
    projectId: string,
    fromVersion: Version
  ): Promise<MigratedObjectFile[]> {
    const changed: MigratedObjectFile[] = [];
    const unreadable: UnreadableProjectObject[] = [];
    const { asset, collection, component, contract, destination, entry } =
      objectTypeSchema.enum;

    const read = async (
      objectType: ObjectType,
      reference: FileReference,
      filePath: string,
      schema: ZodType,
      migrate: (file: unknown) => unknown,
      collectionId?: string
    ): Promise<void> => {
      let migrated: unknown;
      let onDisk: unknown;
      try {
        onDisk = await this.jsonFileService.unsafeRead(filePath);
        migrated = migrate(onDisk);
      } catch (error) {
        unreadable.push({
          objectType,
          ...(collectionId === undefined ? {} : { collectionId }),
          ...unreadableOf(reference.id, error),
        });
        return;
      }
      const current = schema.safeParse(onDisk);
      if (current.success && isDeepStrictEqual(current.data, migrated)) {
        return;
      }
      changed.push({
        objectType,
        reference,
        ...(collectionId === undefined ? {} : { collectionId }),
      });
    };

    for (const reference of await this.listReferences(asset, projectId)) {
      await read(
        asset,
        reference,
        this.pathTo.assetFile(projectId, reference.id),
        assetFileSchema,
        (file) => migrateAssetFile(fromVersion, file)
      );
    }
    for (const reference of await this.listReferences(component, projectId)) {
      await read(
        component,
        reference,
        this.pathTo.componentFile(projectId, reference.id),
        componentFileSchema,
        (file) => migrateComponentFile(fromVersion, file)
      );
    }
    const collections = await this.listReferences(collection, projectId);
    for (const reference of collections) {
      await read(
        collection,
        reference,
        this.pathTo.collectionFile(projectId, reference.id),
        collectionFileSchema,
        (file) => migrateCollectionFile(fromVersion, file)
      );
    }
    for (const of of collections) {
      for (const reference of await this.listReferences(
        entry,
        projectId,
        of.id
      )) {
        await read(
          entry,
          reference,
          this.pathTo.entryFile(projectId, of.id, reference.id),
          entryFileSchema,
          (file) => migrateEntryFile(fromVersion, file),
          of.id
        );
      }
    }
    for (const reference of await this.listReferences(contract, projectId)) {
      await read(
        contract,
        reference,
        this.pathTo.contractFile(projectId, reference.id),
        contractFileSchema,
        (file) => migrateContractFile(fromVersion, file)
      );
      unreadable.push(
        ...(await this.unreadableContractCopies(projectId, reference.id))
      );
    }
    for (const reference of await this.listReferences(destination, projectId)) {
      await read(
        destination,
        reference,
        this.pathTo.destinationFile(projectId, reference.id),
        destinationFileSchema,
        (file) => migrateDestinationFile(fromVersion, file)
      );
    }

    if (unreadable.length > 0) {
      const named = unreadable.map(({ objectType, id, type }) => {
        return `the ${objectType} "${id}" (${type})`;
      });
      throw CoreError.conflict(
        `Cannot upgrade Project "${projectId}", because it holds files Core cannot read: ${named.join(', ')}. Nothing was changed. Repair each by hand, or delete it through the Core that wrote it, and upgrade again.`,
        unreadable
      );
    }
    return changed;
  }

  /**
   * Every copy of a Contract version the Project keeps that Core cannot
   * read. A copy is no object file and no migration rewrites one, so the
   * upgrade only reads it.
   */
  private async unreadableContractCopies(
    projectId: string,
    contractId: string
  ): Promise<UnreadableProjectObject[]> {
    const unreadable: UnreadableProjectObject[] = [];
    const names = await Fs.readdir(this.pathTo.contract(projectId, contractId));
    for (const name of names) {
      if (name.endsWith('.json') === false || name === 'contract.json') {
        continue;
      }
      const version = name.slice(0, -'.json'.length);
      try {
        await this.jsonFileService.read(
          this.pathTo.contractVersionFile(projectId, contractId, version),
          contractVersionFileSchema
        );
      } catch (error) {
        unreadable.push({
          objectType: objectTypeSchema.enum.contract,
          version,
          ...unreadableOf(contractId, error),
        });
      }
    }
    return unreadable;
  }

  /**
   * Verifies the Project can be upgraded, and answers the Core version it is
   * upgraded from.
   *
   * Throws `UpgradeFailed` when the Project carries no readable Core
   * version, when a Core of a newer major or minor wrote it, and when it
   * already holds the installed major and minor without `force`.
   */
  private async ensureProjectIsUpgradeable(
    projectFilePath: string,
    force: boolean | undefined
  ): Promise<Version> {
    const readProjectFile = upgradeableFileSchema.safeParse(
      await this.jsonFileService.unsafeRead(projectFilePath)
    );
    if (!readProjectFile.success) {
      throw CoreError.upgradeFailed(
        `The Project file "${projectFilePath}" carries no readable Core version, so there is nothing to upgrade from.`
      );
    }
    const { coreVersion } = readProjectFile.data;
    const comparison = compareCoreVersion(coreVersion);

    if (comparison === 'newer') {
      throw CoreError.upgradeFailed(
        `The Project's Core version "${coreVersion}" is of a newer major or minor than the installed "${this.coreVersion}", so there is nothing to upgrade it to.`
      );
    }

    if (comparison === 'same' && force !== true) {
      throw CoreError.upgradeFailed(
        `The Project's Core version "${coreVersion}" already holds the major and minor of the installed "${this.coreVersion}".`
      );
    }

    return coreVersion;
  }

  /**
   * Best-effort cleanup after a failed upgrade.
   *
   * Switches back to the draft branch and removes the upgrade branch, swallowing
   * any error so the original upgrade failure is the one that surfaces.
   */
  private async cleanupFailedUpgrade(
    projectPath: string,
    upgradeBranchName: string
  ): Promise<void> {
    try {
      await this.gitService.branches.switch(
        projectPath,
        projectBranchSchema.enum.draft
      );
      await this.gitService.branches.delete(
        projectPath,
        upgradeBranchName,
        true
      );
    } catch {
      // Best-effort cleanup
    }
  }

  public branches = {
    /**
     * Fetches from `origin` first when the Project has one, so `remote`
     * reflects the remote as of the call and an unreachable remote fails the
     * call rather than returning a stale list. A Project without an origin
     * skips the fetch and returns local branches only.
     *
     * Remote entries carry their `origin/` prefix.
     */
    list: (
      props: ListBranchesProjectProps
    ): Promise<{ local: string[]; remote: string[] }> => {
      return this.validated(
        'branches.list',
        listBranchesProjectSchema,
        props,
        async () => {
          await this.assertProjectOpens('branches.list', props.id);
          const projectPath = this.pathTo.project(props.id);
          const hasOrigin =
            await this.gitService.remotes.hasOrigin(projectPath);
          if (hasOrigin) {
            await this.gitService.fetch(projectPath);
          }
          return await this.gitService.branches.list(projectPath);
        }
      );
    },
    /**
     * The checked-out branch name, or an empty string when HEAD is detached,
     * which is the state a provisioned copy sits in on a Release tag.
     *
     * Reads local git only, no network and no side effect.
     */
    /**
     * The checked-out branch name, or an empty string when HEAD is detached,
     * which is the state a provisioned copy sits in on a Release tag.
     *
     * Reads local git only, no network and no side effect.
     */
    current: (props: CurrentBranchProjectProps): Promise<string> => {
      return this.validated(
        'branches.current',
        currentBranchProjectSchema,
        props,
        async () => {
          await this.assertProjectOpens('branches.current', props.id);
          const projectPath = this.pathTo.project(props.id);
          return await this.gitService.branches.current(projectPath);
        }
      );
    },
    /**
     * Moves the Project's working tree, so `main` can be read as released.
     * Off `draft` every create, update and delete, `update()` and
     * `synchronize()` are refused, so switching back is the caller's job.
     *
     * Throws `PreconditionFailed` on a provisioned copy, and git fails on
     * uncommitted changes unless `options.discardChanges` is set, which
     * throws that work away. Not blocked in read-only mode, nor by the
     * branch the Project is on.
     *
     * A plain switch to `draft`, with no options at all, also runs on a
     * Project an older Core wrote, because it commits nothing and discards
     * nothing and is what makes the upgrade reachable. Every other branch,
     * every switch that carries options and a Project a newer Core wrote
     * are refused with `VersionSkew`.
     */
    switch: (props: SwitchBranchProjectProps): Promise<void> => {
      return this.validated(
        'branches.switch',
        switchBranchProjectSchema,
        props,
        async () => {
          await this.assertNotProvisioned('switch branches', props.id);
          // The way back to the branch an upgrade needs, which writes no
          // file of the Project and discards nothing. Every option of a
          // switch creates, resets or discards, so one that carries any is
          // held to the Project's version like every other call
          const isWayBackToDraft =
            props.branch === projectBranchSchema.enum.draft &&
            props.options === undefined;
          await this.assertProjectOpens(
            'switch branches',
            props.id,
            isWayBackToDraft
          );

          const projectPath = this.pathTo.project(props.id);
          return await this.gitService.branches.switch(
            projectPath,
            props.branch,
            props.options
          );
        }
      );
    },
  };

  /**
   * Updates the remote origin URL of given Project
   *
   * Its own method rather than part of `update`, because a remote is git state
   * rather than a field of `project.json`. `remoteOriginUrl` is derived in
   * `toProject` by asking git, so `update` has no file to write it into.
   */
  public setRemoteOriginUrl(
    props: SetRemoteOriginUrlProjectProps
  ): Promise<void> {
    return this.mutating(
      'setRemoteOriginUrl',
      setRemoteOriginUrlProjectSchema,
      props,
      async () => {
        await this.assertNotProvisioned('setRemoteOriginUrl', props.id);
        await this.assertProjectOpens('setRemoteOriginUrl', props.id);

        const projectPath = this.pathTo.project(props.id);
        const hasOrigin = await this.gitService.remotes.hasOrigin(projectPath);
        if (!hasOrigin) {
          return await this.gitService.remotes.addOrigin(
            projectPath,
            props.url
          );
        }
        return await this.gitService.remotes.setOriginUrl(
          projectPath,
          props.url
        );
      }
    );
  }

  /**
   * Fetches `origin`, then returns the commits of the current branch the
   * remote lacks as `ahead` and the remote's commits it lacks as `behind`.
   * Before the first push, while the remote has no branch of that name,
   * every local commit is `ahead` and `behind` is empty.
   *
   * Throws `PreconditionFailed` when the Project has no remote `origin`.
   *
   * @see ../../docs/git-and-sync.md
   */
  public getChanges(props: GetChangesProjectProps) {
    return this.validated(
      'getChanges',
      getChangesProjectSchema,
      props,
      async () => {
        const projectPath = this.pathTo.project(props.id);
        const hasRemoteOrigin =
          await this.gitService.remotes.hasOrigin(projectPath);

        if (hasRemoteOrigin === false) {
          throw CoreError.preconditionFailed(
            `Project "${props.id}" does not have a remote origin`
          );
        }

        const currentBranch =
          await this.gitService.branches.current(projectPath);
        // Asked of the remote, because a fetch never prunes the
        // remote-tracking ref of a branch the remote no longer holds
        const remoteRefs =
          await this.gitService.remotes.listOriginRefs(projectPath);
        await this.gitService.fetch(projectPath);

        if (!remoteRefs.includes(`refs/heads/${currentBranch}`)) {
          // Nothing of the branch reached the remote yet. The log of HEAD
          // is the log of the current branch
          return { behind: [], ahead: await this.gitService.log(projectPath) };
        }

        const behind = await this.gitService.log(projectPath, {
          between: {
            from: currentBranch,
            to: `origin/${currentBranch}`,
          },
        });
        const ahead = await this.gitService.log(projectPath, {
          between: {
            from: `origin/${currentBranch}`,
            to: currentBranch,
          },
        });

        return { behind, ahead };
      }
    );
  }

  /**
   * Integrates `origin` into `draft` and pushes it, or makes the first push
   * when the remote holds no `draft`. Refused while the Project is off
   * `draft`, so unreleased edits never reach the remote's `main`.
   *
   * A refusal pushes no ref and names its cause in `reason`, such as
   * `not_on_draft` or `uncommitted_changes`. A merged tree breaking a rule a
   * write keeps, such as a dangling reference, raises `Conflict` instead.
   *
   * @see ../../docs/git-and-sync.md
   */
  public synchronize(props: SynchronizeProjectProps): Promise<void> {
    return this.mutating(
      'synchronize',
      synchronizeProjectSchema,
      props,
      async () => {
        await this.assertNotProvisioned('synchronize', props.id);
        await this.assertProjectOpens('synchronize', props.id);
        await this.assertOnDraft('synchronize', props.id);

        const projectPath = this.pathTo.project(props.id);

        // A rebase against uncommitted changes fails and could cost the user
        // work, so refuse a sync on a dirty tree before touching the remote.
        const uncommitted = await this.gitService.status(projectPath);
        if (!uncommitted.isClean) {
          throw CoreError.preconditionFailed(
            `Project "${props.id}" has uncommitted changes. Commit or discard them before synchronizing.`,
            uncommitted.files,
            'uncommitted_changes'
          );
        }

        const branch = await this.gitService.branches.current(projectPath);

        // Bounded so a remote that keeps advancing cannot spin this forever.
        const maxAttempts = 5;
        for (let attempt = 1; ; attempt += 1) {
          // Asked of the remote rather than read off the remote-tracking refs,
          // which a fetch never prunes and which a remote's tags never reach
          const remoteRefs =
            await this.gitService.remotes.listOriginRefs(projectPath);
          await this.gitService.fetch(projectPath);
          const firstPushRefs = await this.firstPushRefs(
            props.id,
            projectPath,
            remoteRefs
          );

          // Integrate the remote into the working tree without pushing yet.
          // `lfs.fetchAll` (not `git lfs pull`) tops up every ref's objects so
          // switching branches works offline. A textual conflict aborts cleanly
          // inside `rebase` and surfaces a `PreconditionFailed`, leaving the
          // repository in a recoverable, non-mid-rebase state.
          if (firstPushRefs === null) {
            // The remote's own `project.json` first, so a sync that would
            // take in what a newer Core saved leaves this copy as it was
            await this.assertRemoteOpens(props.id, projectPath, branch);
            await this.gitService.rebase(projectPath, `origin/${branch}`);
            await this.gitService.lfs.fetchAll(projectPath);
          }

          // Validate the integrated tree BEFORE pushing, so a dangling state
          // never reaches the shared remote. Every file is read first, so a
          // merge no write makes is named rather than failing a scan
          const merged = await this.readMerged(props.id);
          const danglingReferences =
            await this.referenceService.findDanglingReferences(props.id);
          if (danglingReferences.length > 0) {
            throw CoreError.conflict(
              'Synchronize would integrate dangling references',
              danglingReferences
            );
          }
          await this.assertWriteRulesHold(merged, {
            opens: 'Synchronize would leave',
            closes: 'then synchronize again',
          });

          try {
            // The first push lands `main` and `draft` together or not at
            // all, as a Release does, with no fallback to separate pushes
            await this.gitService.push(
              projectPath,
              firstPushRefs === null
                ? undefined
                : { refs: firstPushRefs, atomic: true, setUpstream: true }
            );
            return;
          } catch (error) {
            // A non-fast-forward rejection means the remote advanced between the
            // fetch and the push. Re-integrate and try again, up to the cap.
            // Told apart by the reason `push` names, so an unrelated refusal
            // (for example a broken LFS endpoint) is not mistaken for a
            // retryable race, and no message's text decides it.
            const isNonFastForward =
              error instanceof CoreError && error.reason === 'remote_advanced';
            if (isNonFastForward && attempt < maxAttempts) {
              continue;
            }
            throw error;
          }
        }
      }
    );
  }

  /**
   * Throws `VersionSkew` while a Core of a newer major and minor wrote the
   * remote's `project.json`, before anything of it is integrated, so the
   * working copy and its changes stay as they were.
   *
   * An older remote integrates, because every file of it reads with the
   * installed schemas or the upgrade of this copy names it.
   */
  private async assertRemoteOpens(
    projectId: string,
    projectPath: string,
    branch: string
  ): Promise<void> {
    const content = await this.gitService.getFileContentAtCommit(
      projectPath,
      this.pathTo.projectFile(projectId),
      `origin/${branch}`
    );
    const remote = upgradeableFileSchema.parse(JSON.parse(content));
    if (compareCoreVersion(remote.coreVersion) !== 'newer') {
      return;
    }
    throw versionSkewError({
      what: `The remote of Project "${projectId}"`,
      version: remote.coreVersion,
      comparison: 'newer',
    });
  }

  /**
   * What a sync checks before it pushes, read through the lists, so a file
   * git merged line by line into one no write makes is named rather than
   * pushed. Throws `Conflict` naming every file a list could not read, with
   * each on the `cause` beside its object type.
   *
   * @see ../../contributing/reference-integrity.md
   */
  private async readMerged(projectId: string): Promise<MergedProject> {
    const all = { projectId, limit: 0 };
    const collections = await this.collectionService.list(all);
    const components = await this.componentService.list(all);
    const assets = await this.assetService.list(all);
    const entries = new Map<string, Entry[]>();
    const unreadable: UnreadableProjectObject[] = [];
    for (const collection of collections.list) {
      const page = await this.entryService.list({
        ...all,
        collectionId: collection.id,
      });
      entries.set(collection.id, page.list);
      unreadable.push(
        ...page.unreadable.map((item) => ({
          objectType: objectTypeSchema.enum.entry,
          collectionId: collection.id,
          ...item,
        }))
      );
    }
    const destinations = await this.readFilesOf(
      projectId,
      objectTypeSchema.enum.destination,
      (id) => this.pathTo.destinationFile(projectId, id),
      destinationFileSchema
    );
    const contracts = await this.readFilesOf(
      projectId,
      objectTypeSchema.enum.contract,
      (id) => this.pathTo.contractFile(projectId, id),
      contractFileSchema
    );
    // The copy of each version a website uses or waits with, which its
    // Mapping is read against
    const copies = new Map<string, ContractCopy>();
    for (const destination of destinations.list) {
      for (const version of [
        destination.contract.version,
        destination.waiting?.version,
      ]) {
        const key = `${destination.contract.id}@${version ?? ''}`;
        if (version === undefined || copies.has(key)) {
          continue;
        }
        try {
          const copy = await this.jsonFileService.read(
            this.pathTo.contractVersionFile(
              projectId,
              destination.contract.id,
              version
            ),
            contractVersionFileSchema
          );
          copies.set(key, copy.contract);
        } catch (error) {
          unreadable.push({
            objectType: objectTypeSchema.enum.contract,
            version,
            ...unreadableOf(destination.contract.id, error),
          });
        }
      }
    }
    const byType: Array<[ObjectType, UnreadableObject[]]> = [
      [objectTypeSchema.enum.collection, collections.unreadable],
      [objectTypeSchema.enum.component, components.unreadable],
      [objectTypeSchema.enum.asset, assets.unreadable],
      [objectTypeSchema.enum.destination, destinations.unreadable],
      [objectTypeSchema.enum.contract, contracts.unreadable],
    ];
    unreadable.unshift(
      ...byType.flatMap(([objectType, items]) =>
        items.map((item) => ({ objectType, ...item }))
      )
    );
    if (unreadable.length > 0) {
      const named = unreadable.map(({ objectType, id, type }) => {
        return `the ${objectType} "${id}" (${type})`;
      });
      throw CoreError.conflict(
        `Synchronize would integrate files Core cannot read: ${named.join(', ')}. Delete them through Core in this order: each Entry, then each Asset and Collection, then each Component. A readable Entry pointing at one blocks its delete until that reference is removed, and deleting a Collection deletes its readable Entries too. To keep a file, and for a website or a Contract, repair it by hand instead, an exception to changing a Project only through Core: do it while no app has the Project open, because a running Core keeps what it read, and commit it. Then synchronize again, and repeat these steps while it names more files, such as the Entries of a Collection repaired by hand.`,
        unreadable
      );
    }
    return {
      collections: collections.list,
      components: components.list,
      assets: assets.list,
      entries,
      destinations: destinations.list,
      copies,
    };
  }

  /**
   * Throws `Conflict` while the integrated tree breaks a rule Core keeps on
   * every write, because git merges files one by one: a Single Entry holding
   * several Entries, a unique Value two Entries hold, a field naming a
   * Component that is not there, Components in a ring, a Mapping row the
   * Contract does not hold, or two Collections, Components, Assets or
   * Destinations under one slug or name. Ids are on the cause. `refusal`
   * words every message for the call that integrated the tree.
   *
   * @see ../../contributing/reference-integrity.md
   */
  private async assertWriteRulesHold(
    merged: MergedProject,
    refusal: IntegrationRefusal
  ): Promise<void> {
    const rows = merged.destinations.flatMap((destination) =>
      [
        { version: destination.contract.version, mapping: destination.mapping },
        ...(destination.waiting === null ? [] : [destination.waiting]),
      ].flatMap(({ version, mapping }) => {
        const copy = merged.copies.get(`${destination.contract.id}@${version}`);
        return copy === undefined
          ? []
          : rowsNotOfContract(copy, mapping).map((row) => ({
              destinationId: destination.id,
              version,
              ...row,
            }));
      })
    );
    if (rows.length > 0) {
      const named = rows.map((row) => {
        const field =
          row.contractFieldDefinitionId === undefined
            ? ''
            : `the field "${row.contractFieldDefinitionId}" of `;
        return `${field}the Collection "${row.contractCollectionId}" in the Mapping of Destination "${row.destinationId}" at version ${row.version}`;
      });
      throw CoreError.conflict(
        `${refusal.opens} Mapping rows the Contract does not hold: ${named.join(', ')}. Remove each row, ${refusal.closes}.`,
        rows
      );
    }

    const crowded: Array<{ collectionId: string; entryIds: string[] }> = [];
    const clashing: Array<UniqueValueCollision & { collectionId: string }> = [];
    for (const collection of merged.collections) {
      const entries = merged.entries.get(collection.id) ?? [];
      if (collection.isSingleEntry && entries.length > 1) {
        crowded.push({
          collectionId: collection.id,
          entryIds: entries.map(({ id }) => id).toSorted(),
        });
      }
      for (const collision of detectUniqueValueCollisions(
        flattenFieldDefinitions(collection.fieldDefinitions),
        entries.map(({ id, values }) => ({ entryId: id, values }))
      )) {
        clashing.push({
          collectionId: collection.id,
          ...collision,
          entryIds: collision.entryIds.toSorted(),
        });
      }
    }
    if (crowded.length > 0) {
      const named = crowded.map(({ collectionId, entryIds }) => {
        return `the Single Entry "${collectionId}" holding ${quotedIds(entryIds)}`;
      });
      throw CoreError.conflict(
        `${refusal.opens} ${named.join(', and ')}. Keep one Entry in each, ${refusal.closes}.`,
        crowded
      );
    }
    if (clashing.length > 0) {
      // The Value is content, so it stays on the cause and out of the message
      const named = clashing.map((collision) => {
        return `the unique field "${collision.fieldDefinitionId}" of the Collection "${collision.collectionId}" in "${collision.language}" holding one Value in ${quotedIds(collision.entryIds)}`;
      });
      throw CoreError.conflict(
        `${refusal.opens} ${named.join(', and ')}. Change all but one, ${refusal.closes}.`,
        clashing
      );
    }

    const componentIds = new Set(merged.components.map(({ id }) => id));
    const missing = [
      ...merged.collections.map((collection) => ({
        objectType: objectTypeSchema.enum.collection,
        object: collection,
      })),
      ...merged.components.map((component) => ({
        objectType: objectTypeSchema.enum.component,
        object: component,
      })),
    ].flatMap(({ objectType, object }) =>
      flattenFieldDefinitions(object.fieldDefinitions).flatMap((field) =>
        ('ofComponents' in field ? field.ofComponents : [])
          .filter((componentId) => componentIds.has(componentId) === false)
          .map((componentId) => ({
            objectType,
            id: object.id,
            fieldDefinitionId: field.id,
            componentId,
          }))
      )
    );
    if (missing.length > 0) {
      const named = missing.map(
        ({ objectType, id, fieldDefinitionId, componentId }) => {
          return `the field "${fieldDefinitionId}" of the ${objectType} "${id}" naming the Component "${componentId}"`;
        }
      );
      throw CoreError.conflict(
        `${refusal.opens} ${named.join(', and ')}, which is not there. Remove it from the field or bring the Component back, ${refusal.closes}.`,
        missing
      );
    }

    const byId = new Map(merged.components.map((one) => [one.id, one]));
    const rings = new Map<string, string[]>();
    for (const component of merged.components) {
      const ring = await componentRingOf({
        componentId: component.id,
        fieldDefinitions: component.fieldDefinitions,
        read: (id) => Promise.resolve(byId.get(id)?.fieldDefinitions ?? []),
      });
      if (ring !== undefined) {
        // One ring is found from each of its Components, so it is named once
        rings.set(ring.slice(1).toSorted().join(), ring);
      }
    }
    if (rings.size > 0) {
      const named = [...rings.values()].map((ring) => {
        return ring.map((id) => `"${id}"`).join(' → ');
      });
      throw CoreError.conflict(
        `${refusal.opens} Components pointing at each other in a ring: ${named.join(', and ')}. Remove one Component from a field of each ring, ${refusal.closes}.`,
        [...rings.values()]
      );
    }

    const shared = [
      ...sharedBy(
        'collection',
        merged.collections.map(({ id, slug }) => [id, slug.plural])
      ),
      ...sharedBy(
        'component',
        merged.components.map(({ id, slug }) => [id, slug])
      ),
      ...sharedBy(
        'asset',
        merged.assets.map(({ id, slug }) => [id, slug])
      ),
      ...sharedBy(
        'destination',
        merged.destinations.map(({ id, name }) => [id, name])
      ),
    ];
    if (shared.length > 0) {
      const named = shared.map(({ objectType, ids }) => {
        const under = objectType === 'destination' ? 'name' : 'slug';
        return `the ${objectType}s ${quotedIds(ids)} under one ${under}`;
      });
      throw CoreError.conflict(
        `${refusal.opens} ${named.join(', and ')}. Rename all but one of each, ${refusal.closes}.`,
        shared
      );
    }
  }

  /** Every file of one kind of object in the Project, read the way a list reads */
  private async readFilesOf<T>(
    projectId: string,
    objectType: ObjectType,
    pathOf: (id: string) => string,
    schema: ZodType<T>
  ): Promise<{ list: T[]; unreadable: UnreadableObject[] }> {
    const references = await this.listReferences(objectType, projectId);
    return this.collectResults(
      references.map(({ id }) => id),
      (id) => this.jsonFileService.read(pathOf(id), schema)
    );
  }

  /**
   * The refs of the first push when the remote holds no `draft`, or null
   * when it holds this Project's `draft` for synchronize() to integrate.
   * Refuses a remote holding anything else, a README a git host created
   * included, and a `main` the local `main` does not contain, because either
   * push would leave `main` and `draft` apart. Upgrade tags stay local.
   *
   * @see ../../contributing/releases.md
   */
  private async firstPushRefs(
    id: string,
    projectPath: string,
    remoteRefs: string[]
  ): Promise<string[] | null> {
    const { draft, main } = projectBranchSchema.enum;
    const remoteBranches = [main, draft].filter((branch) =>
      remoteRefs.includes(`refs/heads/${branch}`)
    );

    const holdsSomethingElse = CoreError.preconditionFailed(
      `The remote of Project "${id}" holds something other than this Project, so nothing was pushed. Core never merges unrelated histories. Connect the Project to an empty repository, created without a README, license or .gitignore.`,
      undefined,
      'remote_holds_something_else'
    );
    if (remoteRefs.length > 0 && remoteBranches.length === 0) {
      throw holdsSomethingElse;
    }
    for (const branch of remoteBranches) {
      const base = await this.gitService.mergeBase(
        projectPath,
        draft,
        `origin/${branch}`
      );
      if (base === null) {
        throw holdsSomethingElse;
      }
    }

    if (remoteBranches.includes(draft)) {
      return null;
    }

    if (remoteBranches.includes(main)) {
      const { local } = await this.gitService.branches.list(projectPath);
      const containsRemoteMain =
        local.includes(main) &&
        (await this.gitService.isAncestor(projectPath, `origin/${main}`, main));
      if (!containsRemoteMain) {
        throw CoreError.preconditionFailed(
          `The remote holds the "${main}" of Project "${id}" without "${draft}", and that "${main}" holds commits the local "${main}" lacks, so nothing was pushed. Synchronize the working copy that pushed it instead, because a push from here would leave "${main}" and "${draft}" apart.`,
          undefined,
          'remote_main_without_draft'
        );
      }
    }

    const { list } = await this.gitService.tags.list({ path: projectPath });
    return [main, draft, ...list.filter(isVersionedTag).map((tag) => tag.id)];
  }

  /**
   * Removes the whole Project folder, its history included, rather than only
   * the Project file. Throws when the Project exists nowhere but here, or
   * holds commits the remote does not, unless `force` is set.
   *
   * The guards run first, so a refused delete never touches the working tree,
   * and only the removal itself rolls back.
   *
   * @see ../../contributing/error-handling-internals.md
   */
  public delete(props: DeleteProjectProps): Promise<void> {
    return this.mutating('delete', deleteProjectSchema, props, async () => {
      // A provisioned copy is disposable by definition and its shallow,
      // often detached state makes getChanges unreliable, so deleting it
      // needs no guards. Deletion is the escape hatch that turns a
      // provisioned copy back into a clonable Project.
      const isProvisioned = await Fs.pathExists(
        this.pathTo.projectProvisionedMarker(props.id)
      );
      if (isProvisioned) {
        await this.jsonFileService.delete(this.pathTo.project(props.id));
        return;
      }

      const hasRemoteOrigin = await this.gitService.remotes.hasOrigin(
        this.pathTo.project(props.id)
      );

      if (hasRemoteOrigin === false && props.force !== true) {
        throw CoreError.preconditionFailed(
          `Project "${props.id}" does not have a remote origin. Use force to delete anyway.`
        );
      }

      if (hasRemoteOrigin === true && props.force !== true) {
        const changes = await this.getChanges({ id: props.id });
        if (changes.ahead.length > 0) {
          throw CoreError.conflict(
            `Project "${props.id}" has local changes that are not pushed to the remote origin. Use force to delete anyway.`
          );
        }
      }

      const projectPath = this.pathTo.project(props.id);
      await this.withGitRollback(projectPath, async () => {
        await this.jsonFileService.delete(projectPath);
      });
    });
  }

  /**
   * Every Project in the data directory older than the installed Core, as
   * the in-memory migrated `ProjectFile` an upgrade starts from, in the shape
   * every list answers, never paged. Writes nothing.
   *
   * A Project whose `project.json` cannot be read or migrated is named in
   * `unreadable` with the error. A Project a newer Core wrote is skew rather
   * than outdated and stays out, which `list()` names instead.
   */
  public async listOutdated(): Promise<PaginatedList<ProjectFile>> {
    const references = await this.listReferences(objectTypeSchema.enum.project);
    const { list, unreadable } = await this.collectResults(
      references.map(({ id }) => id),
      async (id) => {
        const json = await this.jsonFileService.unsafeRead(
          this.pathTo.projectFile(id)
        );
        const projectFile = migrateProjectSchema.parse(json);
        // A Project of the installed major and minor is up to date, and one
        // of a newer is skewed rather than outdated, so neither is offered
        // for an upgrade
        if (compareCoreVersion(projectFile.coreVersion) !== 'older') {
          return null;
        }
        return this.migrate(projectFile);
      }
    );
    const outdated = list.filter(isNotEmpty);
    return {
      total: outdated.length + unreadable.length,
      limit: 0,
      offset: 0,
      list: outdated,
      unreadable,
    };
  }

  /**
   * One page of the Projects in the data directory, provisioned copies
   * included, in whatever order the filesystem returns the folders.
   *
   * `limit` defaults to 15 and `limit: 0` returns everything from `offset`.
   * `total` counts every Project folder while `list` holds only those that
   * could be read. A Project this Core does not open, one whose
   * `project.json` is missing and one that fails validation go into
   * `unreadable` with the error, the name and the Git repository Core can
   * read for it, so a page can be short.
   */
  public async list(
    props?: ListProjectsProps
  ): Promise<PaginatedList<Project, UnreadableProject>> {
    if (props) {
      const parsed = listProjectsSchema.safeParse(props);
      if (!parsed.success) {
        throw CoreError.badRequest(parsed.error.message, parsed.error);
      }
    }

    const offset = props?.offset || 0;
    const limit = props?.limit ?? 15;

    const projectReferences = await this.listReferences(
      objectTypeSchema.enum.project
    );

    const partialProjectReferences =
      limit === 0
        ? projectReferences.slice(offset)
        : projectReferences.slice(offset, offset + limit);

    const { list, unreadable } = await this.collectResults(
      partialProjectReferences.map(({ id }) => id),
      (id) => this.read({ id })
    );

    return {
      total: projectReferences.length,
      limit,
      offset,
      list,
      unreadable: await Promise.all(
        unreadable.map((item) => this.namedUnreadable(item))
      ),
    };
  }

  /**
   * The name and the Git repository of a Project this Core could not open or
   * read, so an app says which Project it is and can delete it.
   *
   * Both are read the way `toProject` reads them and neither needs the
   * Project's schema or its Core version. The name is a text somebody typed,
   * so it is read as text and never reaches a log record.
   *
   * @see ../../contributing/logging.md
   */
  private async namedUnreadable(
    item: UnreadableObject
  ): Promise<UnreadableProject> {
    const name = await this.jsonFileService
      .unsafeRead(this.pathTo.projectFile(item.id))
      .then((json) => projectNameSchema.safeParse(json))
      .catch(() => null);
    const remoteOriginUrl = await this.remoteOriginUrlOf(item.id);
    return {
      ...item,
      name: name?.success === true ? name.data.name : null,
      remoteOriginUrl,
    };
  }

  /**
   * The remote `origin` of a Project folder, or null where git names none or
   * cannot answer at all, such as a folder holding no repository
   */
  private async remoteOriginUrlOf(projectId: string): Promise<string | null> {
    const projectPath = this.pathTo.project(projectId);
    try {
      const hasOrigin = await this.gitService.remotes.hasOrigin(projectPath);
      return hasOrigin
        ? await this.gitService.remotes.getOriginUrl(projectPath)
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Counts the Project folders in the data directory, so it matches the
   * `total` a `list` reports and counts the Projects `list` answers in
   * `unreadable` as well. Touches no git and reads no `project.json`.
   */
  public async count(): Promise<number> {
    const refs = await this.listReferences(objectTypeSchema.enum.project);
    return refs.length;
  }

  /**
   * Checks if given object is of type Project
   *
   * Validates against `projectSchema` rather than the file schema, so the
   * `remoteOriginUrl` and `isProvisioned` a `Project` carries have to be
   * there. A `project.json` read straight off disk is a `ProjectFile` and
   * does not pass.
   */
  public isProject(obj: unknown): obj is Project {
    return projectSchema.safeParse(obj).success;
  }

  /**
   * Migrates a potentially outdated Project file to the current schema, from
   * the Core version the file itself names, which `project.json` is the one
   * file to carry. The version it comes back under is the one on disk.
   *
   * Throws `BadRequest` when the file does not match what Core expects, with
   * the underlying `ZodError` as its cause, and `VersionSkew` when a Core of
   * a newer major or minor wrote it. Reads no disk.
   */
  public migrate(potentiallyOutdatedFile: unknown): ProjectFile {
    return migrating('Project', () => {
      const loose = migrateProjectSchema.parse(potentiallyOutdatedFile);
      const migrated = applyMigrations(
        loose,
        projectMigrations,
        loose.coreVersion
      );
      return projectFileSchema.parse(migrated);
    });
  }

  /**
   * Creates a Project from given ProjectFile
   */
  private async toProject(projectFile: ProjectFile): Promise<Project> {
    const projectPath = this.pathTo.project(projectFile.id);

    // Computed from the marker on every read, never stored in
    // project.json, because it is state of this local copy only
    const isProvisioned = await Fs.pathExists(
      this.pathTo.projectProvisionedMarker(projectFile.id)
    );

    const hasOrigin = await this.gitService.remotes.hasOrigin(projectPath);
    if (hasOrigin) {
      const remoteOriginUrl =
        await this.gitService.remotes.getOriginUrl(projectPath);
      return {
        ...projectFile,
        remoteOriginUrl,
        isProvisioned,
      };
    }
    return {
      ...projectFile,
      remoteOriginUrl: null,
      isProvisioned,
    };
  }

  /**
   * Creates the projects folder structure and makes sure to
   * write empty .gitkeep files inside them to ensure they are
   * committed
   */
  private async createFolderStructure(path: string): Promise<void> {
    const folders = Object.values(projectFolderSchema.enum);

    await Promise.all(
      folders.map(async (folder) => {
        await Fs.mkdirp(Path.join(path, folder));
        await Fs.writeFile(Path.join(path, folder, '.gitkeep'), '');
      })
    );
  }

  /**
   * Writes the Projects main .gitignore file to disk
   *
   * Joined with LF instead of `Os.EOL`, so the file is byte identical no
   * matter which OS created the Project.
   *
   * @see https://github.com/github/gitignore/tree/master/Global
   */
  private async createGitignore(path: string): Promise<void> {
    const lines = [
      '# Ignore all hidden files and folders...',
      '.*',
      '# ...but these',
      '!/.gitignore',
      '!/.gitattributes',
      '!/**/.gitkeep',
      '',
      '# elek.io related ignores',
      // Core stopped writing these, they are named so a copy an older Core
      // left behind does not show up as a change. See docs/storage-layout.md
      'collections/slug.index.json',
      'components/slug.index.json',
    ];
    await Fs.writeFile(Path.join(path, '.gitignore'), lines.join('\n'));
  }

  /**
   * Writes the Projects .gitattributes file to disk
   *
   * Checks out every text file with LF on every platform, so a Project shared
   * across operating systems does not conflict on every line. Tracks every
   * binary Asset under `lfs/` with Git LFS, keeping the `.gitkeep` placeholder
   * out of it, since the last matching pattern wins.
   *
   * @see ../../docs/storage-layout.md
   */
  private async createGitattributes(path: string): Promise<void> {
    const lines = [
      '* text=auto eol=lf',
      'lfs/** filter=lfs diff=lfs merge=lfs -text',
      'lfs/.gitkeep -filter -diff -merge text',
    ];
    await Fs.writeFile(Path.join(path, '.gitattributes'), lines.join('\n'));
  }

  /**
   * Runs an update a migration drives, accepting the content that migration
   * deletes and nothing else.
   *
   * A migration is not a model edit somebody can be asked about: a Project
   * stays unreadable until it is applied, so refusing here would leave a
   * Project nobody can upgrade. The accepted ids come from the refusal
   * itself, and the loss is recorded in the log.
   *
   * @see ../../docs/schema-changes.md
   */
  private async updateAcceptingMigrationContentLoss(
    projectId: string,
    objectType: ObjectType,
    filePath: string,
    update: (acceptedContentLoss?: Uuid[]) => Promise<unknown>
  ): Promise<void> {
    try {
      await update();
      return;
    } catch (error) {
      const acceptedContentLoss = acceptedContentLossOf(error);
      if (acceptedContentLoss.length === 0) {
        throw error;
      }
      const count = acceptedContentLoss.length;
      const dropped =
        count === 1
          ? '1 field definition, because a migration removed it'
          : `${count} field definitions, because a migration removed them`;
      // Ids, a path and a count, never a Value, see contributing/logging.md
      this.logService.warn({
        source: 'core',
        message: `Upgrading ${objectType} "${filePath}" drops the content of ${dropped}`,
        meta: {
          'elek.project.id': projectId,
          'elek.object.type': objectType,
          'file.path': filePath,
          'elek.field_definition.ids': acceptedContentLoss,
        },
      });
      await update(acceptedContentLoss);
    }
  }

  /**
   * Writes a migrated object file and commits it, for the two kinds whose
   * service has no `update()` taking a whole file: a Contract, which is read
   * rather than edited, and a Destination, whose `update()` takes the name
   * and the Mapping alone. `project.json` is written the same way.
   */
  private async writeMigratedFile<T extends { id: string; updated: unknown }>(
    projectId: string,
    objectType: ObjectType,
    filePath: string,
    migratedFile: T,
    schema: ZodType<T>,
    fromVersion: string | null
  ): Promise<void> {
    const projectPath = this.pathTo.project(projectId);
    await this.jsonFileService.update(
      { ...migratedFile, updated: datetime() },
      filePath,
      schema
    );
    await this.gitService.add(projectPath, [filePath]);
    await this.gitService.commit(projectPath, {
      method: 'update',
      reference: { objectType, id: migratedFile.id },
    });
    this.logService.info({
      source: 'core',
      message: `Upgraded ${objectType} "${filePath}"`,
      meta: {
        'elek.project.id': projectId,
        'elek.object.type': objectType,
        'file.path': filePath,
        'elek.upgrade.from_version': fromVersion,
        'elek.upgrade.to_version': this.coreVersion,
      },
    });
  }

  private async upgradeObjectFile(
    projectId: string,
    fromVersion: Version,
    objectType: ObjectType,
    reference: FileReference,
    collectionId?: string
  ): Promise<void> {
    switch (objectType) {
      case 'asset': {
        const assetFilePath = this.pathTo.assetFile(projectId, reference.id);
        const prevAssetFile =
          await this.jsonFileService.unsafeRead(assetFilePath);
        const migratedAssetFile = this.assetService.migrate(
          fromVersion,
          prevAssetFile
        );
        await this.assetService.update({
          projectId,
          id: migratedAssetFile.id,
          name: migratedAssetFile.name,
          slug: migratedAssetFile.slug,
          description: migratedAssetFile.description,
        });
        this.logService.info({
          source: 'core',
          message: `Upgraded ${objectType} "${assetFilePath}"`,
          meta: {
            'elek.project.id': projectId,
            'elek.object.type': objectType,
            'file.path': assetFilePath,
            'elek.upgrade.from_version': fromVersion,
            'elek.upgrade.to_version': this.coreVersion,
          },
        });
        return;
      }
      case 'component': {
        const componentFilePath = this.pathTo.componentFile(
          projectId,
          reference.id
        );
        const prevComponentFile =
          await this.jsonFileService.unsafeRead(componentFilePath);
        const migratedComponentFile = this.componentService.migrate(
          fromVersion,
          prevComponentFile
        );
        await this.updateAcceptingMigrationContentLoss(
          projectId,
          objectType,
          componentFilePath,
          (acceptedContentLoss) =>
            this.componentService.update({
              projectId,
              id: migratedComponentFile.id,
              name: migratedComponentFile.name,
              slug: migratedComponentFile.slug,
              description: migratedComponentFile.description,
              fieldDefinitions: migratedComponentFile.fieldDefinitions,
              ...(acceptedContentLoss && { acceptedContentLoss }),
            })
        );
        this.logService.info({
          source: 'core',
          message: `Upgraded ${objectType} "${componentFilePath}"`,
          meta: {
            'elek.project.id': projectId,
            'elek.object.type': objectType,
            'file.path': componentFilePath,
            'elek.upgrade.from_version': fromVersion,
            'elek.upgrade.to_version': this.coreVersion,
          },
        });
        return;
      }
      case 'collection': {
        const collectionFilePath = this.pathTo.collectionFile(
          projectId,
          reference.id
        );
        const prevCollectionFile =
          await this.jsonFileService.unsafeRead(collectionFilePath);
        const migratedCollectionFile = this.collectionService.migrate(
          fromVersion,
          prevCollectionFile
        );
        await this.updateAcceptingMigrationContentLoss(
          projectId,
          objectType,
          collectionFilePath,
          (acceptedContentLoss) =>
            this.collectionService.update({
              ...collectionUpdateProps(projectId, migratedCollectionFile),
              ...(acceptedContentLoss && { acceptedContentLoss }),
            })
        );
        this.logService.info({
          source: 'core',
          message: `Upgraded ${objectType} "${collectionFilePath}"`,
          meta: {
            'elek.project.id': projectId,
            'elek.object.type': objectType,
            'file.path': collectionFilePath,
            'elek.upgrade.from_version': fromVersion,
            'elek.upgrade.to_version': this.coreVersion,
          },
        });
        return;
      }
      case 'entry': {
        if (!collectionId) {
          throw CoreError.badRequest(
            'Missing required parameter "collectionId"'
          );
        }
        const entryFilePath = this.pathTo.entryFile(
          projectId,
          collectionId,
          reference.id
        );
        const prevEntryFile =
          await this.jsonFileService.unsafeRead(entryFilePath);
        const migratedEntryFile = this.entryService.migrate(
          fromVersion,
          prevEntryFile
        );
        await this.entryService.update({
          projectId,
          collectionId,
          id: migratedEntryFile.id,
          values: migratedEntryFile.values,
        });
        this.logService.info({
          source: 'core',
          message: `Upgraded ${objectType} "${entryFilePath}"`,
          meta: {
            'elek.project.id': projectId,
            'elek.collection.id': collectionId,
            'elek.object.type': objectType,
            'file.path': entryFilePath,
            'elek.upgrade.from_version': fromVersion,
            'elek.upgrade.to_version': this.coreVersion,
            'elek.entry.value.count': Object.keys(migratedEntryFile.values)
              .length,
            'elek.entry.value.slugs': Object.keys(migratedEntryFile.values),
          },
        });
        return;
      }
      case 'contract': {
        const contractFilePath = this.pathTo.contractFile(
          projectId,
          reference.id
        );
        const prevContractFile =
          await this.jsonFileService.unsafeRead(contractFilePath);
        const migratedContractFile = migrateContractFile(
          fromVersion,
          prevContractFile
        );
        await this.writeMigratedFile(
          projectId,
          objectType,
          contractFilePath,
          migratedContractFile,
          contractFileSchema,
          fromVersion
        );
        return;
      }
      case 'destination': {
        const destinationFilePath = this.pathTo.destinationFile(
          projectId,
          reference.id
        );
        const prevDestinationFile =
          await this.jsonFileService.unsafeRead(destinationFilePath);
        const migratedDestinationFile = migrateDestinationFile(
          fromVersion,
          prevDestinationFile
        );
        await this.writeMigratedFile(
          projectId,
          objectType,
          destinationFilePath,
          migratedDestinationFile,
          destinationFileSchema,
          fromVersion
        );
        return;
      }
      default:
        throw CoreError.badRequest(
          `Trying to upgrade unsupported object file of type "${objectType}"`
        );
    }
  }
}

/**
 * What the network phase of a refresh gathered, handed to the
 * working-tree phase so it needs no second remote round trip
 */
interface ProvisionFetch {
  /** Ref names the remote advertises */
  remoteRefs: string[];
  /** Origin URL the copy pointed at before, restored when the refresh fails */
  previousOriginUrl: string | null;
}

/**
 * The groups of ids that share one key, each sorted, for objects a write
 * keeps unique by that key
 */
function sharedBy<T extends string>(
  objectType: T,
  keyed: ReadonlyArray<readonly [string, string]>
): Array<{ objectType: T; ids: string[] }> {
  const byKey = new Map<string, string[]>();
  for (const [id, key] of keyed) {
    byKey.set(key, [...(byKey.get(key) ?? []), id]);
  }
  return [...byKey.values()]
    .filter((ids) => ids.length > 1)
    .map((ids) => ({ objectType, ids: ids.toSorted() }));
}

/** Ids in quotes, joined for a sentence */
function quotedIds(ids: readonly string[]): string {
  const quoted = ids.map((id) => `"${id}"`);
  const last = quoted.pop();
  return quoted.length === 0
    ? (last ?? '')
    : `${quoted.join(', ')} and ${last ?? ''}`;
}

/** What the remote brought in, for the upgrade that writes on top of it */
interface IntegratedRemote {
  /** The Core version the integrated `project.json` carries */
  coreVersion: Version;
  /** The refs of the first push, or null while the remote holds `draft` */
  firstPushRefs: string[] | null;
}

/**
 * How a refusal of an integrated tree words itself, because a sync and an
 * upgrade check the same rules while they leave the tree in different
 * states: a sync holds no commit of its own, an upgrade is in place.
 */
interface IntegrationRefusal {
  /** What every message opens with, such as `Synchronize would leave` */
  opens: string;
  /** What every message closes with, the step that shares the tree */
  closes: string;
}

/** One object file of a Project a migration changes, which the upgrade writes */
interface MigratedObjectFile {
  objectType: ObjectType;
  reference: FileReference;
  /** The Collection of an Entry, which no other object is addressed by */
  collectionId?: string;
}

/** What a sync checks before it pushes, every file of it read */
interface MergedProject {
  collections: Collection[];
  components: Component[];
  assets: Asset[];
  entries: Map<string, Entry[]>;
  destinations: DestinationFile[];
  /** The Contract copies the websites read, keyed `<contractId>@<version>` */
  copies: Map<string, ContractCopy>;
}
