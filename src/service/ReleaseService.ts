import { isDeepStrictEqual } from 'node:util';
import Semver from 'semver';
import {
  isVersionedTag,
  objectTypeSchema,
  uuidSchema,
  projectBranchSchema,
  projectFileSchema,
  serviceTypeSchema,
  prepareReleaseSchema,
  createReleaseSchema,
  createPreviewReleaseSchema,
  listReleasesSchema,
  releaseChangesSchema,
  type AssetChange,
  type AssetFile,
  type CollectionFile,
  type ComponentChange,
  type ComponentFieldChange,
  type ComponentFile,
  type ContractChange,
  type ContractFile,
  type DestinationChange,
  type DestinationFile,
  type ElekIoCoreOptions,
  type EntryChange,
  type EntryFile,
  flattenFieldDefinitions,
  type FieldDefinition,
  type PrepareReleaseProps,
  type CreateReleaseProps,
  type CreatePreviewReleaseProps,
  type ListReleasesProps,
  type ReleaseChangesProps,
  type ReleaseListItem,
  type ProjectChange,
  type ProjectFile,
  type ReleaseDiff,
  type ReleaseResult,
  type SemverBump,
  type FieldChange,
  type CollectionChange,
  type ObjectType,
  type UnreadableObject,
  type UnreadableProjectObject,
  type Version,
  type VersionedGitTag,
} from '../schema/index.js';
import {
  baselineVersions,
  bumpBetween,
  INITIAL_PROJECT_VERSION,
  type ReleaseVersion,
} from '../util/release.js';
import type { DestinationIssue } from '../util/destinationIssue.js';
import { issueCountsOf } from '../util/destinationCheck.js';
import { notOnDraftError } from '../util/git.js';
import type { ReleasePreparation } from '../util/releasePreparation.js';
import { CoreError, datetime } from '../util/shared.js';
import { refuseUnreadable, unreadableOf } from '../util/unreadable.js';
import { AbstractService } from './AbstractService.js';
import {
  migrateAssetFile,
  migrateCollectionFile,
  migrateComponentFile,
  migrateContractFile,
  migrateDestinationFile,
  migrateEntryFile,
} from './migrations/index.js';
import type { DestinationService } from './DestinationService.js';
import type { GitService } from './GitService.js';
import type { JsonFileService } from './JsonFileService.js';
import type { LogService } from './LogService.js';
import type { ProjectService } from './ProjectService.js';
import type { PathTo } from '../util/node.js';

/**
 * Diffs the `draft` branch against the released `main`, the remote's when
 * there is one, to compute a semver bump from what actually changed.
 *
 * `create()` then promotes `draft` into `main` and tags it. `createPreview()`
 * only tags a snapshot on `draft` and never touches `main`.
 *
 * @see ../../docs/releases.md
 */
export class ReleaseService extends AbstractService {
  private gitService: GitService;
  private jsonFileService: JsonFileService;
  private projectService: ProjectService;
  private destinationService: DestinationService;

  constructor(
    options: ElekIoCoreOptions,
    pathTo: PathTo,
    logService: LogService,
    gitService: GitService,
    jsonFileService: JsonFileService,
    projectService: ProjectService,
    destinationService: DestinationService
  ) {
    super(serviceTypeSchema.enum.Release, options, pathTo, logService);

    this.gitService = gitService;
    this.jsonFileService = jsonFileService;
    this.projectService = projectService;
    this.destinationService = destinationService;
  }

  /**
   * Lists the Releases and preview Releases of a Project, newest first, each
   * with who made it and the bump it carried
   *
   * Reads the release and preview git tags and nothing else, so listing costs
   * the same whatever the Releases changed. What one Release changed is
   * `changes()`. On a provisioned copy this works once the tag objects are
   * fetched.
   *
   * @see ../../docs/releases.md
   */
  public list(
    props: ListReleasesProps
  ): Promise<{ list: ReleaseListItem[]; total: number }> {
    return this.validated('list', listReleasesSchema, props, async () => {
      await this.assertProjectOpens('list', props.projectId);
      const { list: tags } = await this.gitService.tags.list({
        path: this.pathTo.project(props.projectId),
      });

      const versioned = tags.filter(isVersionedTag);
      const baselines = baselineVersions(versioned.map(releaseVersionOfTag));

      const releases: ReleaseListItem[] = versioned.map((tag) => ({
        tagId: tag.id,
        type: tag.message.type,
        version: tag.message.version,
        datetime: tag.datetime,
        author: tag.author,
        bump: bumpBetween(
          baselines.get(tag.id) ?? INITIAL_PROJECT_VERSION,
          tag.message.version
        ),
      }));

      return { list: releases, total: releases.length };
    });
  }

  /**
   * What one Release or preview Release changed, in the changes `prepare()`
   * reports, worked out for that Release alone. A Release compares against
   * the full Release it built on, a preview against the last full Release
   * before it, and one with neither against the Project's creation.
   * `unreadable` names every object it could not compare, on either side.
   *
   * Throws `NotFound` for a tag that is no Release of this Project, and
   * `PreconditionFailed` when the side it compares against is not here.
   *
   * @see ../../docs/releases.md
   */
  public changes(props: ReleaseChangesProps): Promise<ReleaseDiff> {
    return this.validated('changes', releaseChangesSchema, props, async () => {
      await this.assertProjectOpens('changes', props.projectId);
      const projectPath = this.pathTo.project(props.projectId);
      const { list: tags } = await this.gitService.tags.list({
        path: projectPath,
      });

      const versioned = tags.filter(isVersionedTag);
      const tag = versioned.find((candidate) => candidate.id === props.tagId);
      if (!tag) {
        throw CoreError.notFound(
          `Provided tag with UUID "${props.tagId}" did not match any Release of Project "${props.projectId}"`
        );
      }

      const baselineVersion = baselineVersions(
        versioned.map(releaseVersionOfTag)
      ).get(tag.id);
      const baseline = versioned.find(
        (candidate) =>
          candidate.message.type === 'release' &&
          candidate.message.version === baselineVersion
      );
      const currentVersion =
        baseline?.message.version ?? INITIAL_PROJECT_VERSION;
      const toRef = tag.commitHash;
      const fromRef =
        baseline === undefined
          ? await this.gitService.rootCommit(projectPath, toRef)
          : baseline.commitHash;

      // A copy whose history is truncated holds no commit the Project was
      // created at, and holds the commit of another Release without the
      // history to it, so both shapes are refused rather than diffed
      if (
        fromRef === null ||
        (await this.tipOf(projectPath, `${fromRef}^{commit}`)) === null
      ) {
        throw CoreError.preconditionFailed(
          `Cannot say what version ${tag.message.version} of Project "${props.projectId}" changed, because version ${currentVersion}, which it was built on, is not in this copy. A copy whose history is truncated, as a provisioned copy's is, holds each Release without the history between them, so clone the Project to read this.`
        );
      }

      const project = await this.projectService.read({
        id: props.projectId,
        commitHash: toRef,
      });
      const { bump, changes, unreadable } = await this.changesBetween(
        props.projectId,
        projectPath,
        fromRef,
        toRef,
        project
      );

      return {
        project,
        // The bump the Release carried, which is the one `list()` shows for
        // it. What the two commits say answers only where the two versions
        // target one Release, which Core's own Releases never do
        bump: bumpBetween(currentVersion, tag.message.version) ?? bump,
        currentVersion,
        nextVersion: tag.message.version,
        ...changes,
        unreadable,
      };
    });
  }

  /**
   * Diffs `draft` against the released `main`, the remote's as last fetched,
   * since it never fetches, and writes nothing. Returns the changes, the next
   * version, what stops the Release, and in `unreadable` every object it could
   * not compare with the last Release, which makes the bump `major`.
   *
   * Throws `PreconditionFailed` off `draft`, with no `main` anywhere, where a
   * branch lacks another's commits and where an object to release or a
   * Destination cannot be read, as `create()` would.
   *
   * @see ../../docs/releases.md
   */
  public prepare(props: PrepareReleaseProps): Promise<ReleasePreparation> {
    return this.validated('prepare', prepareReleaseSchema, props, async () => {
      await this.assertProjectOpens('prepare', props.projectId);
      const { diff, destinationIssues } = await this.diff(
        'prepare',
        props.projectId
      );
      return { ...diff, destinationIssues };
    });
  }

  /**
   * Fetches the remote first, then merges `draft` into the released `main`,
   * writes the next version there and tags it, merges that back into `draft`
   * and pushes `main`, `draft` and the tag in one atomic push. Without a
   * remote it releases locally.
   *
   * Throws `PreconditionFailed` when nothing changed, where `prepare()` does
   * and on a remote without atomic pushes, and `Conflict` while a Destination
   * cannot take `draft`. A failure unwinds its steps, so retry the call.
   *
   * @see ../../docs/releases.md
   */
  public create(props: CreateReleaseProps): Promise<ReleaseResult> {
    return this.mutating('create', createReleaseSchema, props, async () => {
      await this.assertNotProvisioned('create', props.projectId);
      await this.assertProjectOpens('create', props.projectId);

      const projectPath = this.pathTo.project(props.projectId);
      const projectFilePath = this.pathTo.projectFile(props.projectId);

      const hasOrigin = await this.fetchOrigin(projectPath);
      const { diff, destinationIssues, released } = await this.diff(
        'create',
        props.projectId
      );

      if (!diff.bump || !diff.nextVersion) {
        throw CoreError.preconditionFailed(
          'Cannot create a release: no changes detected since the last full release'
        );
      }

      this.assertDestinationsTake('release', destinationIssues);

      const nextVersion = diff.nextVersion;

      const draftBefore = await this.tipOf(
        projectPath,
        projectBranchSchema.enum.draft
      );
      // Null for a clone, which has no local `main` until the switch below
      // creates it at the released commit
      const mainBefore = await this.tipOf(
        projectPath,
        projectBranchSchema.enum.main
      );
      let releaseTagId: string | null = null;

      try {
        // Against the remote's `main` this creates a missing local `main` or
        // fast-forwards a stale one. releasedSide() ruled out a local `main`
        // holding commits the force would drop
        await this.gitService.branches.switch(
          projectPath,
          projectBranchSchema.enum.main,
          released.isRemote
            ? { forceCreate: true, startPoint: released.commit }
            : undefined
        );
        await this.gitService.merge(
          projectPath,
          projectBranchSchema.enum.draft
        );

        const updatedProjectFile = {
          ...diff.project,
          version: nextVersion,
          updated: datetime(),
        };

        await this.jsonFileService.update(
          updatedProjectFile,
          projectFilePath,
          projectFileSchema
        );
        await this.gitService.add(projectPath, [projectFilePath]);
        await this.gitService.commit(projectPath, {
          method: 'release',
          reference: { objectType: 'project', id: props.projectId },
        });
        const releaseTag = await this.gitService.tags.create({
          path: projectPath,
          message: { type: 'release', version: nextVersion },
        });
        releaseTagId = releaseTag.id;
        await this.gitService.branches.switch(
          projectPath,
          projectBranchSchema.enum.draft
        );
        await this.gitService.merge(projectPath, projectBranchSchema.enum.main);

        // A Release is the publish moment. The remote receives `main`,
        // `draft` and the tag together or not at all, so its `draft` never
        // lacks what its `main` released
        if (hasOrigin) {
          await this.gitService.push(projectPath, {
            refs: [
              projectBranchSchema.enum.main,
              projectBranchSchema.enum.draft,
              releaseTag.id,
            ],
            atomic: true,
          });
        }

        this.logService.info({
          source: 'core',
          message: `Released version ${nextVersion} (${diff.bump} bump)`,
          meta: {
            'elek.project.id': props.projectId,
            'elek.release.version': nextVersion,
            'elek.release.bump': diff.bump,
          },
        });

        return {
          version: nextVersion,
          diff,
        };
      } catch (error) {
        await this.unwind(projectPath, releaseTagId, [
          { name: projectBranchSchema.enum.main, tip: mainBefore },
          { name: projectBranchSchema.enum.draft, tip: draftBefore },
        ]);
        throw error;
      }
    });
  }

  /**
   * Fetches the remote first, then writes a pre-release version such as
   * `1.1.0-preview.3` onto `draft`, tags it there and pushes `draft` and the
   * tag in one atomic push. It never touches `main`, so only `create`
   * promotes content.
   *
   * Throws where `create()` does, a Destination that cannot take `draft`
   * included, because a preview build reads the same Mapping. A failure
   * unwinds the version commit and the tag, so `draft` is left as it was.
   *
   * @see ../../docs/releases.md
   */
  public createPreview(
    props: CreatePreviewReleaseProps
  ): Promise<ReleaseResult> {
    return this.mutating(
      'createPreview',
      createPreviewReleaseSchema,
      props,
      async () => {
        await this.assertNotProvisioned('createPreview', props.projectId);
        await this.assertProjectOpens('createPreview', props.projectId);

        const projectPath = this.pathTo.project(props.projectId);
        const projectFilePath = this.pathTo.projectFile(props.projectId);

        const hasOrigin = await this.fetchOrigin(projectPath);
        const { diff, destinationIssues } = await this.diff(
          'createPreview',
          props.projectId
        );

        if (!diff.bump || !diff.nextVersion) {
          throw CoreError.preconditionFailed(
            'Cannot create a preview release: no changes detected since the last full release'
          );
        }

        this.assertDestinationsTake('preview release', destinationIssues);

        const previewNumber = await this.countPreviewsSinceLastRelease(
          projectPath,
          diff.nextVersion
        );
        const previewVersion = `${diff.nextVersion}-preview.${previewNumber + 1}`;

        const updatedProjectFile = {
          ...diff.project,
          version: previewVersion,
          updated: datetime(),
        };

        const draftBefore = await this.tipOf(
          projectPath,
          projectBranchSchema.enum.draft
        );
        let previewTagId: string | null = null;

        try {
          await this.jsonFileService.update(
            updatedProjectFile,
            projectFilePath,
            projectFileSchema
          );
          await this.gitService.add(projectPath, [projectFilePath]);
          await this.gitService.commit(projectPath, {
            method: 'release',
            reference: { objectType: 'project', id: props.projectId },
          });
          const previewTag = await this.gitService.tags.create({
            path: projectPath,
            message: { type: 'preview', version: previewVersion },
          });
          previewTagId = previewTag.id;

          // Previews are deployable, so the tag is published together with
          // the `draft` it was cut from
          if (hasOrigin) {
            await this.gitService.push(projectPath, {
              refs: [projectBranchSchema.enum.draft, previewTag.id],
              atomic: true,
            });
          }

          this.logService.info({
            source: 'core',
            message: `Preview released version ${previewVersion} (${diff.bump} bump)`,
            meta: {
              'elek.project.id': props.projectId,
              'elek.release.version': previewVersion,
              'elek.release.bump': diff.bump,
            },
          });

          return {
            version: previewVersion,
            diff,
          };
        } catch (error) {
          await this.unwind(projectPath, previewTagId, [
            { name: projectBranchSchema.enum.draft, tip: draftBefore },
          ]);
          throw error;
        }
      }
    );
  }

  /**
   * Fetches `origin` and tops up the LFS objects of what arrived, as
   * synchronize() does, when the Project has a remote. Answers whether it
   * has one. A Release builds on the remote's `main` and pushes, so it needs
   * the remote as of the call.
   */
  private async fetchOrigin(projectPath: string): Promise<boolean> {
    const hasOrigin = await this.gitService.remotes.hasOrigin(projectPath);
    if (hasOrigin) {
      await this.gitService.fetch(projectPath);
      await this.gitService.lfs.fetchAll(projectPath);
    }
    return hasOrigin;
  }

  /**
   * Refuses a `draft` missing commits of the remote's `draft` as last
   * fetched. A Release pushes `draft` and would be rejected, and it never
   * rebases, so what prepare() showed is what gets released. A remote
   * without `draft` passes, the Release's push creates it.
   *
   * @see ../../contributing/releases.md
   */
  private async assertDraftNotBehind(
    projectPath: string,
    remoteBranches: string[]
  ): Promise<void> {
    const { draft } = projectBranchSchema.enum;
    const remoteDraft = `origin/${draft}`;
    if (
      remoteBranches.includes(remoteDraft) &&
      !(await this.gitService.isAncestor(projectPath, remoteDraft, draft))
    ) {
      throw CoreError.preconditionFailed(
        `"${draft}" lacks commits of the remote's "${draft}", so the Release's push would be rejected. Synchronize first.`
      );
    }
  }

  /**
   * Picks the commit holding the released state on purpose, never by a read
   * failing: the remote's `main` as last fetched when there is one, else the
   * local `main`. Every Project has a `main` from the commit create() made,
   * so none anywhere is refused rather than read as no Release yet.
   *
   * Also refuses a local `main` holding commits the remote's lacks, and a
   * `draft` missing commits of the remote's, which would count released
   * content as removed. Both would release a guess.
   *
   * @see ../../contributing/releases.md
   */
  private async releasedSide(
    projectPath: string,
    { local, remote }: { local: string[]; remote: string[] }
  ): Promise<ReleasedSide> {
    const { draft, main } = projectBranchSchema.enum;
    const remoteMain = `origin/${main}`;
    const hasLocalMain = local.includes(main);

    if (!remote.includes(remoteMain)) {
      if (!hasLocalMain) {
        throw CoreError.preconditionFailed(
          `There is no "${main}" branch, locally or on the remote, to compare "${draft}" against`
        );
      }
      const commit = await this.gitService.revParse(projectPath, main);
      return { commit, isRemote: false };
    }

    if (
      hasLocalMain &&
      !(await this.gitService.isAncestor(projectPath, main, remoteMain))
    ) {
      throw CoreError.preconditionFailed(
        `The local "${main}" holds commits the remote's "${main}" lacks, so the released state is ambiguous. Push them or reset the local "${main}" to the remote's before releasing.`
      );
    }

    const commit = await this.gitService.revParse(projectPath, remoteMain);
    if (!(await this.gitService.isAncestor(projectPath, commit, draft))) {
      throw CoreError.preconditionFailed(
        `"${draft}" lacks commits of the remote's "${main}", so released content would count as removed. Synchronize first, and if the remote's "${draft}" lacks them too, synchronize the working copy that released them.`
      );
    }
    return { commit, isRemote: true };
  }

  /**
   * The diff behind prepare(), create() and createPreview(), what every
   * Destination of the Project cannot take about `draft`, and the released
   * commit it was taken against, so create() builds on exactly that commit.
   *
   * Refuses a Project off `draft` with the `not_on_draft` cause every
   * refused write carries, and one whose content to release holds an object
   * this Core cannot read, so all three refuse both before they go on.
   * `context` is the calling method, for the message.
   */
  private async diff(
    context: string,
    projectId: string
  ): Promise<{
    diff: ReleaseDiff;
    destinationIssues: DestinationIssue[];
    released: ReleasedSide;
  }> {
    const projectPath = this.pathTo.project(projectId);
    const currentRef = projectBranchSchema.enum.draft;

    const currentBranch = await this.gitService.branches.current(projectPath);
    if (currentBranch !== currentRef) {
      throw notOnDraftError(context, projectId, currentBranch);
    }

    const branches = await this.gitService.branches.list(projectPath);
    await this.assertDraftNotBehind(projectPath, branches.remote);
    const released = await this.releasedSide(projectPath, branches);
    const releasedRef = released.commit;

    const project = await this.projectService.read({ id: projectId });
    const currentVersion = project.version;

    const { bump, changes, unreadable, unreadableToRelease } =
      await this.changesBetween(
        projectId,
        projectPath,
        releasedRef,
        currentRef,
        project
      );

    refuseUnreadable(
      unreadableToRelease,
      `objects of Project "${projectId}" to release`
    );

    // A change inside an object the last Release holds and this Core cannot
    // read cannot be read either, so such a Release carries a change nobody
    // saw and goes out as a major
    let finalBump = unreadable.length > 0 ? 'major' : bump;
    if (!finalBump) {
      const hasContentChanges = await this.hasCommitsBetween(
        projectPath,
        releasedRef,
        currentRef
      );
      if (hasContentChanges) {
        finalBump = 'patch';
      }
    }

    const nextVersion = finalBump
      ? Semver.inc(currentVersion, finalBump)
      : null;

    return {
      diff: {
        project,
        bump: finalBump,
        currentVersion,
        nextVersion,
        ...changes,
        unreadable,
      },
      destinationIssues: await this.destinationIssues(projectId),
      released,
    };
  }

  /**
   * What every Destination of the Project cannot take about the working
   * copy, which is `draft`, each issue the way `checkAll()` reports it.
   * Throws `PreconditionFailed` while a Destination cannot be read.
   *
   * Empty for a Project without a Destination, which costs one look at the
   * folder and reads nothing, so such a Project releases as it did before
   * Destinations existed. The version a Destination uses is read, never one
   * that waits beside it, because a Release is what a site builds on.
   *
   * @see ../../docs/releases.md
   */
  private async destinationIssues(
    projectId: string
  ): Promise<DestinationIssue[]> {
    const { list, unreadable } = await this.destinationService.list({
      projectId,
      limit: 0,
    });
    refuseUnreadable(unreadable, `Destinations of Project "${projectId}"`);
    const issues: DestinationIssue[] = [];
    for (const destination of list) {
      issues.push(
        ...(await this.destinationService.checkAll({
          projectId,
          id: destination.id,
        }))
      );
    }
    return issues;
  }

  /**
   * Refuses a Release while a Destination cannot take what `draft` holds,
   * with every item on the `cause` as `checkAll()` reports it.
   *
   * It runs before anything is written, so the Project stays as it was and
   * the call is retried once the Mapping covers the rest. The message
   * carries ids and counts, the items stay on the cause. See
   * contributing/logging.md
   */
  private assertDestinationsTake(
    what: string,
    issues: DestinationIssue[]
  ): void {
    if (issues.length === 0) {
      return;
    }
    const ids = [...new Set(issues.map((issue) => issue.destinationId))];
    const named =
      ids.length === 1
        ? `Destination "${ids[0]}"`
        : `Destinations ${ids.map((id) => `"${id}"`).join(', ')}`;
    throw CoreError.conflict(
      `Cannot create a ${what}: ${named} of this Project cannot take what "${projectBranchSchema.enum.draft}" holds, ${whatIsLeftOf(issues)}. Each is named on the cause. Map the rest, or remove the Destination.`,
      issues
    );
  }

  /**
   * Every change between two refs and the highest bump among them, which is
   * what `prepare()` reports for `draft` against the released `main` and
   * `changes()` for one Release against the one before it.
   *
   * `toProject` is the Project of the newer ref, which `prepare()` takes from
   * the working copy, so an edit not committed yet still counts, and
   * `changes()` reads at that Release's own commit.
   */
  private async changesBetween(
    projectId: string,
    projectPath: string,
    fromRef: string,
    toRef: string,
    toProject: ProjectFile
  ): Promise<{
    bump: SemverBump | null;
    changes: ReleaseChanges;
    unreadable: UnreadableProjectObject[];
    unreadableToRelease: UnreadableProjectObject[];
  }> {
    const fromProject = await this.getProjectAtRef(
      projectId,
      projectPath,
      fromRef
    );
    const projectDiff = this.diffProject(toProject, fromProject);

    const toCollections = await this.getCollectionsAtRef(
      projectId,
      projectPath,
      toRef,
      toProject.coreVersion
    );
    const fromCollections = await this.getCollectionsAtRef(
      projectId,
      projectPath,
      fromRef,
      fromProject.coreVersion
    );
    const collectionDiff = this.diffCollections(toCollections, fromCollections);

    const toAssets = await this.getAssetsAtRef(
      projectId,
      projectPath,
      toRef,
      toProject.coreVersion
    );
    const fromAssets = await this.getAssetsAtRef(
      projectId,
      projectPath,
      fromRef,
      fromProject.coreVersion
    );
    const assetDiff = this.diffAssets(toAssets, fromAssets);

    const toComponents = await this.getComponentsAtRef(
      projectId,
      projectPath,
      toRef,
      toProject.coreVersion
    );
    const fromComponents = await this.getComponentsAtRef(
      projectId,
      projectPath,
      fromRef,
      fromProject.coreVersion
    );
    const componentDiff = this.diffComponents(toComponents, fromComponents);

    const toDestinations = await this.getDestinationsAtRef(
      projectId,
      projectPath,
      toRef,
      toProject.coreVersion
    );
    const fromDestinations = await this.getDestinationsAtRef(
      projectId,
      projectPath,
      fromRef,
      fromProject.coreVersion
    );
    const destinationDiff = this.diffDestinations(
      toDestinations,
      fromDestinations
    );

    const toContracts = await this.getContractsAtRef(
      projectId,
      projectPath,
      toRef,
      toProject.coreVersion
    );
    const fromContracts = await this.getContractsAtRef(
      projectId,
      projectPath,
      fromRef,
      fromProject.coreVersion
    );
    const contractDiff = this.diffContracts(toContracts, fromContracts);

    const allCollectionIds = new Set([
      ...toCollections.map((c) => c.id),
      ...fromCollections.map((c) => c.id),
    ]);

    const entryDiff = await this.diffEntries(
      projectId,
      projectPath,
      allCollectionIds,
      { ref: fromRef, coreVersion: fromProject.coreVersion },
      { ref: toRef, coreVersion: toProject.coreVersion }
    );

    const unreadable: UnreadableProjectObject[] = [];
    const unreadableToRelease: UnreadableProjectObject[] = [];
    for (const side of [
      unreadableBetween(
        objectTypeSchema.enum.collection,
        toCollections,
        fromCollections
      ),
      unreadableBetween(
        objectTypeSchema.enum.component,
        toComponents,
        fromComponents
      ),
      unreadableBetween(objectTypeSchema.enum.asset, toAssets, fromAssets),
      unreadableBetween(
        objectTypeSchema.enum.destination,
        toDestinations,
        fromDestinations
      ),
      unreadableBetween(
        objectTypeSchema.enum.contract,
        toContracts,
        fromContracts
      ),
    ]) {
      unreadable.push(...side.unreadable);
      unreadableToRelease.push(...side.toRelease);
    }
    // An Entry's whole file answers what moved inside it, so no Entry is one
    // the diff could not compare. One the newer side cannot read still
    // refuses a Release, the way every other object does
    unreadableToRelease.push(...entryDiff.unreadableToRelease);

    let bump: SemverBump | null = null;
    for (const candidate of [
      projectDiff.bump,
      collectionDiff.bump,
      componentDiff.bump,
      assetDiff.bump,
      entryDiff.bump,
      destinationDiff.bump,
      contractDiff.bump,
    ]) {
      if (candidate) {
        bump = bump ? this.higherBump(bump, candidate) : candidate;
      }
    }

    return {
      bump,
      changes: {
        projectChanges: projectDiff.projectChanges,
        collectionChanges: collectionDiff.collectionChanges,
        fieldChanges: collectionDiff.fieldChanges,
        componentChanges: componentDiff.componentChanges,
        componentFieldChanges: componentDiff.componentFieldChanges,
        assetChanges: assetDiff.assetChanges,
        entryChanges: entryDiff.entryChanges,
        destinationChanges: destinationDiff.destinationChanges,
        contractChanges: contractDiff.contractChanges,
      },
      unreadable,
      unreadableToRelease,
    };
  }

  /**
   * The commit a revision points at, or null when it does not resolve, which
   * is what a Project without a local `main` branch answers and what a
   * commit this copy does not hold answers. A hash resolves whether or not
   * the object is there, so ask for `<hash>^{commit}` to learn that.
   */
  private async tipOf(
    projectPath: string,
    rev: string
  ): Promise<string | null> {
    try {
      return await this.gitService.revParse(projectPath, rev);
    } catch {
      return null;
    }
  }

  /**
   * Undoes what a failed release already did and leaves the Project on
   * `draft`, because a half-finished release cannot be completed through the
   * public API and is worse than none. A branch whose tip was null did not
   * exist before, so it is deleted rather than reset.
   *
   * Every step swallows its own failure and warns, so the caller sees the
   * error that caused the unwind rather than one raised while undoing it.
   *
   * @see ../../docs/releases.md
   */
  private async unwind(
    projectPath: string,
    tagId: string | null,
    branches: { name: string; tip: string | null }[]
  ): Promise<void> {
    if (tagId !== null) {
      await this.recovering('delete the tag', () =>
        this.gitService.tags.delete({ path: projectPath, id: tagId })
      );
    }

    for (const { name, tip } of branches) {
      if (tip === null) {
        continue;
      }
      await this.recovering(`reset "${name}"`, async () => {
        if ((await this.tipOf(projectPath, name)) === tip) {
          return;
        }
        await this.gitService.branches.switch(projectPath, name);
        await this.gitService.reset(projectPath, 'hard', tip);
      });
    }

    await this.recovering('switch back to draft', () =>
      this.gitService.branches.switch(
        projectPath,
        projectBranchSchema.enum.draft
      )
    );

    // Only once off them, git refuses to delete the checked-out branch
    for (const { name, tip } of branches) {
      if (tip !== null) {
        continue;
      }
      await this.recovering(`delete "${name}"`, async () => {
        if ((await this.tipOf(projectPath, name)) === null) {
          return;
        }
        await this.gitService.branches.delete(projectPath, name, true);
      });
    }
  }

  /** One step of `unwind`, whose own failure may not replace the original. */
  private async recovering(
    step: string,
    run: () => Promise<unknown>
  ): Promise<void> {
    try {
      await run();
    } catch (error) {
      this.logService.warn({
        source: 'core',
        message: `Failed to ${step} while recovering from a failed release, the Project may need a manual reset`,
        meta: {
          'exception.message':
            error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  /**
   * Reads the project file as it exists at a given git ref, migrated in
   * memory like any read from history, because `main` keeps the shape the
   * Core that last released wrote.
   *
   * A failure throws. Every `main` holds a project file from the commit
   * create() made, so a missing one is an error, not a first Release.
   */
  private async getProjectAtRef(
    projectId: string,
    projectPath: string,
    ref: string
  ): Promise<ProjectFile> {
    const content = await this.gitService.getFileContentAtCommit(
      projectPath,
      this.pathTo.projectFile(projectId),
      ref
    );
    return this.projectService.migrate(JSON.parse(content));
  }

  /**
   * One object file at a git ref: its content as git holds it and, where this
   * Core can read it, the file parsed. It is migrated in memory first, like
   * any read from history, because a ref keeps the shape the Core that wrote
   * it used.
   *
   * A file that still fails its schema keeps its content alone, and one git
   * cannot hand over keeps neither, so a diff never counts either as absent.
   * Both carry on `unreadable` why the read failed.
   */
  private async fileAtRef<T>(
    projectPath: string,
    filePath: string,
    ref: string,
    id: string,
    objectType: string,
    migrate: (potentiallyOutdatedFile: unknown) => T
  ): Promise<FileAtRef<T>> {
    let content: string;
    try {
      content = await this.gitService.getFileContentAtCommit(
        projectPath,
        filePath,
        ref
      );
    } catch (error) {
      this.logService.debug({
        source: 'core',
        message: `Naming ${objectType} "${id}" at ref "${ref}" during release diff as one that cannot be compared, git cannot hand its file over there`,
        meta: { 'file.path': filePath, 'elek.git.ref': ref },
      });
      return {
        id,
        content: null,
        file: null,
        unreadable: unreadableOf(id, error),
      };
    }

    try {
      return { id, content, file: migrate(JSON.parse(content)) };
    } catch (error) {
      this.logService.debug({
        source: 'core',
        message: `Comparing ${objectType} "${id}" at ref "${ref}" by its content alone, its file does not match what this Core expects`,
        meta: { 'file.path': filePath, 'elek.git.ref': ref },
      });
      return { id, content, file: null, unreadable: unreadableOf(id, error) };
    }
  }

  /**
   * Reads asset metadata files as they exist at a given git ref, through
   * `fileAtRef`, so an Asset is present wherever the tree lists it.
   */
  private async getAssetsAtRef(
    projectId: string,
    projectPath: string,
    ref: string,
    coreVersion: Version
  ): Promise<FileAtRef<AssetFile>[]> {
    const assetsPath = this.pathTo.assets(projectId);
    const fileNames = await this.gitService.listTreeAtCommit(
      projectPath,
      assetsPath,
      ref
    );
    const assets: FileAtRef<AssetFile>[] = [];
    const assetIds = objectIdsOf(
      fileNames
        .filter((name) => name.endsWith('.json'))
        .map((name) => name.slice(0, -'.json'.length))
    );

    for (const assetId of assetIds) {
      assets.push(
        await this.fileAtRef(
          projectPath,
          this.pathTo.assetFile(projectId, assetId),
          ref,
          assetId,
          'asset',
          (file) => migrateAssetFile(coreVersion, file)
        )
      );
    }

    return assets;
  }

  /**
   * Reads entry files for a single Collection as they exist at a given git
   * ref, which are the files named by an id, so `collection.json` is no
   * Entry. Reads through `fileAtRef` the way `getAssetsAtRef` does.
   */
  private async getEntriesAtRef(
    projectId: string,
    projectPath: string,
    collectionId: string,
    ref: string,
    coreVersion: Version
  ): Promise<FileAtRef<EntryFile>[]> {
    const entriesPath = this.pathTo.entries(projectId, collectionId);
    const fileNames = await this.gitService.listTreeAtCommit(
      projectPath,
      entriesPath,
      ref
    );
    const entries: FileAtRef<EntryFile>[] = [];
    const entryIds = objectIdsOf(
      fileNames
        .filter((name) => name.endsWith('.json'))
        .map((name) => name.slice(0, -'.json'.length))
    );

    for (const entryId of entryIds) {
      entries.push(
        await this.fileAtRef(
          projectPath,
          this.pathTo.entryFile(projectId, collectionId, entryId),
          ref,
          entryId,
          'entry',
          (file) => migrateEntryFile(coreVersion, file)
        )
      );
    }

    return entries;
  }

  /**
   * Reads Collections as they exist at a given git ref, branch or commit,
   * through `fileAtRef` the way `getAssetsAtRef` does.
   */
  private async getCollectionsAtRef(
    projectId: string,
    projectPath: string,
    ref: string,
    coreVersion: Version
  ): Promise<FileAtRef<CollectionFile>[]> {
    const collectionsPath = this.pathTo.collections(projectId);
    const folderNames = await this.gitService.listTreeAtCommit(
      projectPath,
      collectionsPath,
      ref
    );
    const collections: FileAtRef<CollectionFile>[] = [];

    for (const folderName of objectIdsOf(folderNames)) {
      collections.push(
        await this.fileAtRef(
          projectPath,
          this.pathTo.collectionFile(projectId, folderName),
          ref,
          folderName,
          'collection',
          (file) => migrateCollectionFile(coreVersion, file)
        )
      );
    }

    return collections;
  }

  /**
   * Reads component files as they exist at a given git ref, through
   * `fileAtRef` the way `getAssetsAtRef` does.
   */
  private async getComponentsAtRef(
    projectId: string,
    projectPath: string,
    ref: string,
    coreVersion: Version
  ): Promise<FileAtRef<ComponentFile>[]> {
    const componentsPath = this.pathTo.components(projectId);
    const folderNames = await this.gitService.listTreeAtCommit(
      projectPath,
      componentsPath,
      ref
    );
    const components: FileAtRef<ComponentFile>[] = [];

    for (const folderName of objectIdsOf(folderNames)) {
      components.push(
        await this.fileAtRef(
          projectPath,
          this.pathTo.componentFile(projectId, folderName),
          ref,
          folderName,
          'component',
          (file) => migrateComponentFile(coreVersion, file)
        )
      );
    }

    return components;
  }

  /**
   * Reads Destination files as they exist at a given git ref, through
   * `fileAtRef` the way `getAssetsAtRef` does, each migrated so a
   * Destination an older Core wrote is compared in today's shape.
   */
  private async getDestinationsAtRef(
    projectId: string,
    projectPath: string,
    ref: string,
    coreVersion: Version
  ): Promise<FileAtRef<DestinationFile>[]> {
    const folderNames = await this.gitService.listTreeAtCommit(
      projectPath,
      this.pathTo.destinations(projectId),
      ref
    );
    const destinations: FileAtRef<DestinationFile>[] = [];

    for (const folderName of objectIdsOf(folderNames)) {
      destinations.push(
        await this.fileAtRef(
          projectPath,
          this.pathTo.destinationFile(projectId, folderName),
          ref,
          folderName,
          'destination',
          (file) => migrateDestinationFile(coreVersion, file)
        )
      );
    }

    return destinations;
  }

  /**
   * Reads the Contracts the Project keeps at a given git ref, each migrated
   * and with the versions it holds a copy of there, which are the files
   * beside `contract.json`.
   *
   * A folder the ref holds is a Contract the Project keeps there, whatever
   * its `contract.json` reads like, so one this Core cannot read keeps its
   * versions beside it.
   */
  private async getContractsAtRef(
    projectId: string,
    projectPath: string,
    ref: string,
    coreVersion: Version
  ): Promise<KeptContractAtRef[]> {
    const folderNames = await this.gitService.listTreeAtCommit(
      projectPath,
      this.pathTo.contracts(projectId),
      ref
    );
    const contracts: KeptContractAtRef[] = [];

    for (const folderName of objectIdsOf(folderNames)) {
      const contract = await this.fileAtRef(
        projectPath,
        this.pathTo.contractFile(projectId, folderName),
        ref,
        folderName,
        'contract',
        (file) => migrateContractFile(coreVersion, file)
      );
      const fileNames = await this.gitService.listTreeAtCommit(
        projectPath,
        this.pathTo.contract(projectId, folderName),
        ref
      );
      contracts.push({
        ...contract,
        versions: fileNames
          .filter((name) => name.endsWith('.json') && name !== 'contract.json')
          .map((name) => name.slice(0, -'.json'.length)),
      });
    }

    return contracts;
  }

  /**
   * Diffs two sets of Destinations and returns every change with the bump it
   * contributes.
   *
   * A Destination is read by a site's build rather than by a consumer of the
   * generated client, so what it holds about itself is a patch. One that is
   * gone and one renamed both take a site naming it by that name with them,
   * which is major, and one added is minor like every other object.
   */
  private diffDestinations(
    currentDestinations: FileAtRef<DestinationFile>[],
    releasedDestinations: FileAtRef<DestinationFile>[]
  ): {
    bump: SemverBump | null;
    destinationChanges: DestinationChange[];
  } {
    const destinationChanges: DestinationChange[] = [];
    const currentById = new Map(currentDestinations.map((d) => [d.id, d]));
    const releasedById = new Map(releasedDestinations.map((d) => [d.id, d]));

    for (const [id] of releasedById) {
      if (!currentById.has(id)) {
        destinationChanges.push({
          destinationId: id,
          changeType: 'deleted',
          bump: 'major',
        });
      }
    }

    for (const [id] of currentById) {
      if (!releasedById.has(id)) {
        destinationChanges.push({
          destinationId: id,
          changeType: 'added',
          bump: 'minor',
        });
      }
    }

    // Matched Destinations - what the file says about one
    for (const [id, current] of currentById) {
      const released = releasedById.get(id);
      if (!released) continue;
      // What changed inside an object cannot be read where either side's
      // file fails this Core's schema, so only its presence is reported
      if (current.file === null || released.file === null) continue;
      const to = current.file;
      const from = released.file;

      // A site may name its website by the name the editor gave it, so a
      // rename takes such a site's build away the way a deletion does
      if (to.name !== from.name) {
        destinationChanges.push({
          destinationId: id,
          changeType: 'nameChanged',
          bump: 'major',
        });
      }

      if (to.contract.version !== from.contract.version) {
        destinationChanges.push({
          destinationId: id,
          changeType: 'versionChanged',
          bump: 'patch',
          version: to.contract.version,
        });
      }

      if (isDeepStrictEqual(to.mapping, from.mapping) === false) {
        destinationChanges.push({
          destinationId: id,
          changeType: 'mappingChanged',
          bump: 'patch',
        });
      }

      // A version waiting beside the one in use reaches no site, so it is a
      // change of the Project rather than one of what a Release carries
      if (isDeepStrictEqual(to.waiting, from.waiting) === false) {
        destinationChanges.push({
          destinationId: id,
          changeType: 'waitingVersionChanged',
          bump: 'patch',
        });
      }

      if (
        isDeepStrictEqual(to.createdFromTheme, from.createdFromTheme) === false
      ) {
        destinationChanges.push({
          destinationId: id,
          changeType: 'createdFromThemeChanged',
          bump: 'patch',
        });
      }
    }

    return {
      bump: this.highestBumpOf(destinationChanges),
      destinationChanges,
    };
  }

  /**
   * Diffs the Contracts the Project keeps and returns every change with the
   * bump it contributes.
   *
   * A copy is never rewritten, so a version one side holds and the other
   * does not is the only change inside a Contract besides its name. One the
   * Project keeps no longer and one renamed are both major, because a site
   * building on that Contract reads it by its name.
   */
  private diffContracts(
    currentContracts: KeptContractAtRef[],
    releasedContracts: KeptContractAtRef[]
  ): {
    bump: SemverBump | null;
    contractChanges: ContractChange[];
  } {
    const contractChanges: ContractChange[] = [];
    const currentById = new Map(currentContracts.map((c) => [c.id, c]));
    const releasedById = new Map(releasedContracts.map((c) => [c.id, c]));

    for (const [id] of releasedById) {
      if (!currentById.has(id)) {
        contractChanges.push({
          contractId: id,
          changeType: 'deleted',
          bump: 'major',
        });
      }
    }

    for (const [id] of currentById) {
      if (!releasedById.has(id)) {
        contractChanges.push({
          contractId: id,
          changeType: 'added',
          bump: 'minor',
        });
      }
    }

    // Matched Contracts - the copies kept of it, and its name
    for (const [id, current] of currentById) {
      const released = releasedById.get(id);
      if (!released) continue;

      for (const version of current.versions) {
        if (released.versions.includes(version)) continue;
        contractChanges.push({
          contractId: id,
          changeType: 'versionAdded',
          bump: 'minor',
          version,
        });
      }

      // What changed inside an object cannot be read where either side's
      // file fails this Core's schema, so only its presence is reported
      if (current.file === null || released.file === null) continue;
      // A site's build checks its own Contract's name against this one, so
      // a rename takes its build away the way dropping the Contract does
      if (current.file.name !== released.file.name) {
        contractChanges.push({
          contractId: id,
          changeType: 'nameChanged',
          bump: 'major',
        });
      }
    }

    return { bump: this.highestBumpOf(contractChanges), contractChanges };
  }

  /**
   * Diffs two sets of components and returns all changes with the computed bump level.
   *
   * Component-level changes: added (MINOR), deleted (MAJOR), slugChanged (MAJOR).
   * Field-level changes within matched components reuse the same rules as collection fields.
   */
  private diffComponents(
    currentComponents: FileAtRef<ComponentFile>[],
    releasedComponents: FileAtRef<ComponentFile>[]
  ): {
    bump: SemverBump | null;
    componentChanges: ComponentChange[];
    componentFieldChanges: ComponentFieldChange[];
  } {
    const componentChanges: ComponentChange[] = [];
    const componentFieldChanges: ComponentFieldChange[] = [];
    let highestBump: SemverBump | null = null;

    const currentById = new Map(currentComponents.map((c) => [c.id, c]));
    const releasedById = new Map(releasedComponents.map((c) => [c.id, c]));

    // Deleted components (released but not in current) - MAJOR
    for (const [id] of releasedById) {
      if (!currentById.has(id)) {
        componentChanges.push({
          componentId: id,
          changeType: 'deleted',
          bump: 'major',
        });
        highestBump = 'major';
      }
    }

    // New components (in current but not released) - MINOR
    for (const [id] of currentById) {
      if (!releasedById.has(id)) {
        componentChanges.push({
          componentId: id,
          changeType: 'added',
          bump: 'minor',
        });
        highestBump = this.higherBump(highestBump, 'minor');
      }
    }

    // Matched components - a renamed slug and the field definitions
    for (const [id, current] of currentById) {
      const released = releasedById.get(id);
      if (!released) continue;
      // What changed inside an object cannot be read where either side's
      // file fails this Core's schema, so only its presence is reported
      if (current.file === null || released.file === null) continue;
      const currentComponent = current.file;
      const releasedComponent = released.file;

      // The generated type names, the generated client and the API path are
      // built from the slug, so a rename breaks every consumer of them
      if (currentComponent.slug !== releasedComponent.slug) {
        componentChanges.push({
          componentId: id,
          changeType: 'slugChanged',
          bump: 'major',
        });
        highestBump = 'major';
      }

      const changes = this.diffComponentFieldDefinitions(
        id,
        currentComponent.fieldDefinitions,
        releasedComponent.fieldDefinitions
      );

      componentFieldChanges.push(...changes);

      for (const change of changes) {
        highestBump = this.higherBump(highestBump, change.bump);
      }
    }

    return { bump: highestBump, componentChanges, componentFieldChanges };
  }

  /**
   * Diffs field definitions of a single component.
   * Reuses the same classification rules as collection field diffs.
   */
  private diffComponentFieldDefinitions(
    componentId: string,
    currentFields: FieldDefinition[],
    releasedFields: FieldDefinition[]
  ): ComponentFieldChange[] {
    const changes: ComponentFieldChange[] = [];

    const currentById = new Map(currentFields.map((f) => [f.id, f]));
    const releasedById = new Map(releasedFields.map((f) => [f.id, f]));

    // Deleted fields - MAJOR
    for (const [id, field] of releasedById) {
      if (!currentById.has(id)) {
        changes.push({
          componentId,
          fieldId: id,
          fieldSlug: field.slug,
          changeType: 'deleted',
          bump: 'major',
        });
      }
    }

    // New fields - MINOR
    for (const [id, field] of currentById) {
      if (!releasedById.has(id)) {
        changes.push({
          componentId,
          fieldId: id,
          fieldSlug: field.slug,
          changeType: 'added',
          bump: 'minor',
        });
      }
    }

    // Matched fields - compare property by property
    for (const [id, currentField] of currentById) {
      const releasedField = releasedById.get(id);
      if (!releasedField) continue;

      const fieldChanges = this.diffSingleField(
        componentId,
        currentField,
        releasedField
      );

      // Map FieldChange to ComponentFieldChange
      for (const fc of fieldChanges) {
        changes.push({
          componentId,
          fieldId: fc.fieldId,
          fieldSlug: fc.fieldSlug,
          changeType: fc.changeType,
          bump: fc.bump,
        });
      }
    }

    return changes;
  }

  /**
   * Checks if there are any commits between two refs. Both resolve, because
   * `releasedSide()` picked the released one, so a failed `git log` throws.
   */
  private async hasCommitsBetween(
    projectPath: string,
    from: string,
    to: string
  ): Promise<boolean> {
    const commits = await this.gitService.log(projectPath, {
      between: { from, to },
    });
    return commits.length > 0;
  }

  /**
   * Diffs two sets of collections and returns all changes with the computed bump level.
   *
   * Always collects all changes so they can be displayed to the user.
   */
  private diffCollections(
    currentCollections: FileAtRef<CollectionFile>[],
    releasedCollections: FileAtRef<CollectionFile>[]
  ): {
    bump: SemverBump | null;
    collectionChanges: CollectionChange[];
    fieldChanges: FieldChange[];
  } {
    const collectionChanges: CollectionChange[] = [];
    const fieldChanges: FieldChange[] = [];
    let highestBump: SemverBump | null = null;

    const currentById = new Map(currentCollections.map((c) => [c.id, c]));
    const releasedById = new Map(releasedCollections.map((c) => [c.id, c]));

    // A Collection one side does not hold cannot be read there, so the
    // change says itself whether it holds one Entry. A file this Core
    // cannot parse says nothing, the same as every other property of it
    const holdsOneEntryOf = (collection: FileAtRef<CollectionFile>) =>
      collection.file === null
        ? {}
        : { holdsOneEntry: collection.file.holdsOneEntry };

    // Deleted collections (released but not in current)
    for (const [id, released] of releasedById) {
      if (!currentById.has(id)) {
        collectionChanges.push({
          collectionId: id,
          changeType: 'deleted',
          bump: 'major',
          ...holdsOneEntryOf(released),
        });
        highestBump = 'major';
      }
    }

    // New collections (in current but not released)
    for (const [id, current] of currentById) {
      if (!releasedById.has(id)) {
        collectionChanges.push({
          collectionId: id,
          changeType: 'added',
          bump: 'minor',
          ...holdsOneEntryOf(current),
        });
        highestBump = this.higherBump(highestBump, 'minor');
      }
    }

    // Matched collections - a renamed plural slug and the field definitions
    for (const [id, current] of currentById) {
      const released = releasedById.get(id);
      if (!released) continue;
      // What changed inside an object cannot be read where either side's
      // file fails this Core's schema, so only its presence is reported
      if (current.file === null || released.file === null) continue;
      const currentCollection = current.file;
      const releasedCollection = released.file;

      // The plural slug names the generated types, the generated client and
      // the API path, so a rename breaks every consumer of them. The singular
      // slug reaches none of them
      if (currentCollection.slug.plural !== releasedCollection.slug.plural) {
        collectionChanges.push({
          collectionId: id,
          changeType: 'slugChanged',
          bump: 'major',
        });
        highestBump = 'major';
      }

      const changes = this.diffFieldDefinitions(
        id,
        flattenFieldDefinitions(currentCollection.fieldDefinitions),
        flattenFieldDefinitions(releasedCollection.fieldDefinitions)
      );

      fieldChanges.push(...changes);

      for (const change of changes) {
        highestBump = this.higherBump(highestBump, change.bump);
      }
    }

    return { bump: highestBump, collectionChanges, fieldChanges };
  }

  /**
   * Diffs the project file between current and released.
   *
   * Skips the fields no edit changes: `id`, `objectType`, `created`,
   * `updated`, `version` and `coreVersion`, which only an upgrade raises.
   */
  private diffProject(
    current: ProjectFile,
    released: ProjectFile
  ): {
    bump: SemverBump | null;
    projectChanges: ProjectChange[];
  } {
    const projectChanges: ProjectChange[] = [];
    let highestBump: SemverBump | null = null;

    // MAJOR: default language changed
    if (
      current.settings.language.default !== released.settings.language.default
    ) {
      projectChanges.push({
        changeType: 'defaultLanguageChanged',
        bump: 'major',
      });
      highestBump = 'major';
    }

    // MAJOR: supported language removed
    const currentSupported = new Set(current.settings.language.supported);
    const releasedSupported = new Set(released.settings.language.supported);

    for (const lang of releasedSupported) {
      if (!currentSupported.has(lang)) {
        projectChanges.push({
          changeType: 'supportedLanguageRemoved',
          bump: 'major',
        });
        highestBump = 'major';
        break;
      }
    }

    // MINOR: supported language added
    for (const lang of currentSupported) {
      if (!releasedSupported.has(lang)) {
        projectChanges.push({
          changeType: 'supportedLanguageAdded',
          bump: 'minor',
        });
        highestBump = this.higherBump(highestBump, 'minor');
        break;
      }
    }

    // PATCH: name, description
    if (current.name !== released.name) {
      projectChanges.push({ changeType: 'nameChanged', bump: 'patch' });
      highestBump = this.higherBump(highestBump, 'patch');
    }

    if (current.description !== released.description) {
      projectChanges.push({
        changeType: 'descriptionChanged',
        bump: 'patch',
      });
      highestBump = this.higherBump(highestBump, 'patch');
    }

    return { bump: highestBump, projectChanges };
  }

  /**
   * Diffs two sets of assets and returns all changes with the computed bump level.
   */
  private diffAssets(
    currentAssets: FileAtRef<AssetFile>[],
    releasedAssets: FileAtRef<AssetFile>[]
  ): {
    bump: SemverBump | null;
    assetChanges: AssetChange[];
  } {
    const assetChanges: AssetChange[] = [];
    let highestBump: SemverBump | null = null;

    const currentById = new Map(currentAssets.map((a) => [a.id, a]));
    const releasedById = new Map(releasedAssets.map((a) => [a.id, a]));

    // Deleted assets (released but not in current) - MAJOR
    for (const [id] of releasedById) {
      if (!currentById.has(id)) {
        assetChanges.push({
          assetId: id,
          changeType: 'deleted',
          bump: 'major',
        });
        highestBump = 'major';
      }
    }

    // New assets (in current but not released) - MINOR
    for (const [id] of currentById) {
      if (!releasedById.has(id)) {
        assetChanges.push({ assetId: id, changeType: 'added', bump: 'minor' });
        highestBump = this.higherBump(highestBump, 'minor');
      }
    }

    // Modified assets - compare properties
    for (const [id, currentAsset] of currentById) {
      const releasedAsset = releasedById.get(id);
      if (!releasedAsset) continue;
      // What changed inside an object cannot be read where either side's
      // file fails this Core's schema, so only its presence is reported
      if (currentAsset.file === null || releasedAsset.file === null) continue;
      const current = currentAsset.file;
      const released = releasedAsset.file;

      // Binary changed (extension, mimeType, or size differ) - PATCH
      if (
        current.extension !== released.extension ||
        current.mimeType !== released.mimeType ||
        current.size !== released.size
      ) {
        assetChanges.push({
          assetId: id,
          changeType: 'binaryChanged',
          bump: 'patch',
        });
        highestBump = this.higherBump(highestBump, 'patch');
      }

      // Metadata changed (name, slug or description differ) - PATCH
      if (
        current.name !== released.name ||
        current.slug !== released.slug ||
        current.description !== released.description
      ) {
        assetChanges.push({
          assetId: id,
          changeType: 'metadataChanged',
          bump: 'patch',
        });
        highestBump = this.higherBump(highestBump, 'patch');
      }
    }

    return { bump: highestBump, assetChanges };
  }

  /**
   * Diffs entries across all collections between two refs.
   */
  private async diffEntries(
    projectId: string,
    projectPath: string,
    allCollectionIds: Set<string>,
    releasedAt: { ref: string; coreVersion: Version },
    currentAt: { ref: string; coreVersion: Version }
  ): Promise<{
    bump: SemverBump | null;
    entryChanges: EntryChange[];
    unreadableToRelease: UnreadableProjectObject[];
  }> {
    const entryChanges: EntryChange[] = [];
    const unreadableToRelease: UnreadableProjectObject[] = [];
    let highestBump: SemverBump | null = null;

    for (const collectionId of allCollectionIds) {
      const currentEntries = await this.getEntriesAtRef(
        projectId,
        projectPath,
        collectionId,
        currentAt.ref,
        currentAt.coreVersion
      );
      const releasedEntries = await this.getEntriesAtRef(
        projectId,
        projectPath,
        collectionId,
        releasedAt.ref,
        releasedAt.coreVersion
      );

      const currentById = new Map(currentEntries.map((e) => [e.id, e]));
      const releasedById = new Map(releasedEntries.map((e) => [e.id, e]));

      unreadableToRelease.push(
        ...unreadableBetween(
          objectTypeSchema.enum.entry,
          currentEntries,
          releasedEntries,
          { collectionId }
        ).toRelease
      );

      // Deleted entries - MAJOR
      for (const [id] of releasedById) {
        if (!currentById.has(id)) {
          entryChanges.push({
            collectionId,
            entryId: id,
            changeType: 'deleted',
            bump: 'major',
          });
          highestBump = 'major';
        }
      }

      // New entries - MINOR
      for (const [id] of currentById) {
        if (!releasedById.has(id)) {
          entryChanges.push({
            collectionId,
            entryId: id,
            changeType: 'added',
            bump: 'minor',
          });
          highestBump = this.higherBump(highestBump, 'minor');
        }
      }

      // Modified entries - PATCH
      for (const [id, current] of currentById) {
        const released = releasedById.get(id);
        if (!released) continue;

        // An Entry's only change inside itself is that its Values moved.
        // Where either side's file fails this Core's schema its Values
        // cannot be read, so the whole file answers instead, which counts a
        // file whose shape alone was rewritten as modified. Where git hands
        // a side over no content either, nothing says whether the Values
        // moved, which counts as modified as well
        const hasChanged =
          current.file === null || released.file === null
            ? holdsSameContent(current, released) === false
            : isDeepStrictEqual(current.file.values, released.file.values) ===
              false;

        if (hasChanged) {
          entryChanges.push({
            collectionId,
            entryId: id,
            changeType: 'modified',
            bump: 'patch',
          });
          highestBump = this.higherBump(highestBump, 'patch');
        }
      }
    }

    return { bump: highestBump, entryChanges, unreadableToRelease };
  }

  /**
   * Diffs field definitions of a single collection.
   *
   * Matches fields by UUID and classifies each change.
   * Always collects all changes so they can be displayed to the user.
   */
  private diffFieldDefinitions(
    collectionId: string,
    currentFields: FieldDefinition[],
    releasedFields: FieldDefinition[]
  ): FieldChange[] {
    const changes: FieldChange[] = [];

    const currentById = new Map(currentFields.map((f) => [f.id, f]));
    const releasedById = new Map(releasedFields.map((f) => [f.id, f]));

    // Deleted fields
    for (const [id, field] of releasedById) {
      if (!currentById.has(id)) {
        changes.push({
          collectionId,
          fieldId: id,
          fieldSlug: field.slug,
          changeType: 'deleted',
          bump: 'major',
        });
      }
    }

    // New fields
    for (const [id, field] of currentById) {
      if (!releasedById.has(id)) {
        changes.push({
          collectionId,
          fieldId: id,
          fieldSlug: field.slug,
          changeType: 'added',
          bump: 'minor',
        });
      }
    }

    // Matched fields - compare property by property
    for (const [id, currentField] of currentById) {
      const releasedField = releasedById.get(id);
      if (!releasedField) continue;

      const fieldChanges = this.diffSingleField(
        collectionId,
        currentField,
        releasedField
      );

      changes.push(...fieldChanges);
    }

    return changes;
  }

  /**
   * Compares two versions of the same field definition and returns all detected changes.
   *
   * Collects every change on the field so the full diff can be shown to the user.
   */
  private diffSingleField(
    collectionId: string,
    current: FieldDefinition,
    released: FieldDefinition
  ): FieldChange[] {
    const base = {
      collectionId,
      fieldId: current.id,
      fieldSlug: current.slug,
    };

    return [
      ...this.collectMajorFieldChanges(base, current, released),
      ...this.collectMinorFieldChanges(base, current, released),
      ...this.collectPatchFieldChanges(base, current, released),
    ];
  }

  /**
   * Collects breaking (major) changes between two versions of a field.
   */
  private collectMajorFieldChanges(
    base: Pick<FieldChange, 'collectionId' | 'fieldId' | 'fieldSlug'>,
    current: FieldDefinition,
    released: FieldDefinition
  ): FieldChange[] {
    const changes: FieldChange[] = [];

    if (current.valueType !== released.valueType) {
      changes.push({ ...base, changeType: 'valueTypeChanged', bump: 'major' });
    }

    if (current.fieldType !== released.fieldType) {
      changes.push({ ...base, changeType: 'fieldTypeChanged', bump: 'major' });
    }

    if (current.slug !== released.slug) {
      changes.push({ ...base, changeType: 'slugChanged', bump: 'major' });
    }

    if (this.isMinMaxTightened(current, released)) {
      changes.push({
        ...base,
        changeType: 'minMaxTightened',
        bump: 'major',
      });
    }

    if (released.isRequired === true && current.isRequired === false) {
      changes.push({
        ...base,
        changeType: 'isRequiredToNotRequired',
        bump: 'major',
      });
    }

    if (released.isUnique === true && current.isUnique === false) {
      changes.push({
        ...base,
        changeType: 'isUniqueToNotUnique',
        bump: 'major',
      });
    }

    if (current.fieldType === 'entry' && released.fieldType === 'entry') {
      if (
        isDeepStrictEqual(
          current.ofCollections.toSorted(),
          released.ofCollections.toSorted()
        ) === false
      ) {
        changes.push({
          ...base,
          changeType: 'ofCollectionsChanged',
          bump: 'major',
        });
      }
    }

    if (current.fieldType === 'dynamic' && released.fieldType === 'dynamic') {
      // Narrowing the list permanently strips the Component items it no
      // longer allows, see docs/schema-changes.md. An empty list allows every
      // Component, so replacing it with an explicit list counts as well
      if (
        isDeepStrictEqual(
          current.ofComponents.toSorted(),
          released.ofComponents.toSorted()
        ) === false
      ) {
        changes.push({
          ...base,
          changeType: 'ofComponentsChanged',
          bump: 'major',
        });
      }
    }

    if (current.fieldType === 'slug' && released.fieldType === 'slug') {
      // Changing the slug format re-canonicalises every value, breaking any
      // consumer relying on the slugs.
      if (
        current.separator !== released.separator ||
        current.lowercase !== released.lowercase ||
        current.decamelize !== released.decamelize
      ) {
        changes.push({
          ...base,
          changeType: 'slugFormatChanged',
          bump: 'major',
        });
      }
    }

    return changes;
  }

  /**
   * Collects backwards-compatible (minor) changes between two versions of a field.
   */
  private collectMinorFieldChanges(
    base: Pick<FieldChange, 'collectionId' | 'fieldId' | 'fieldSlug'>,
    current: FieldDefinition,
    released: FieldDefinition
  ): FieldChange[] {
    const changes: FieldChange[] = [];

    if (released.isRequired === false && current.isRequired === true) {
      changes.push({
        ...base,
        changeType: 'isNotRequiredToRequired',
        bump: 'minor',
      });
    }

    if (released.isUnique === false && current.isUnique === true) {
      changes.push({
        ...base,
        changeType: 'isNotUniqueToUnique',
        bump: 'minor',
      });
    }

    return changes;
  }

  /**
   * Collects non-breaking (patch) changes between two versions of a field.
   */
  private collectPatchFieldChanges(
    base: Pick<FieldChange, 'collectionId' | 'fieldId' | 'fieldSlug'>,
    current: FieldDefinition,
    released: FieldDefinition
  ): FieldChange[] {
    const changes: FieldChange[] = [];

    if (this.isMinMaxLoosened(current, released)) {
      changes.push({
        ...base,
        changeType: 'minMaxLoosened',
        bump: 'patch',
      });
    }

    if (isDeepStrictEqual(current.label, released.label) === false) {
      changes.push({ ...base, changeType: 'labelChanged', bump: 'patch' });
    }

    if (
      isDeepStrictEqual(current.description, released.description) === false
    ) {
      changes.push({
        ...base,
        changeType: 'descriptionChanged',
        bump: 'patch',
      });
    }

    if (
      'defaultValue' in current &&
      'defaultValue' in released &&
      isDeepStrictEqual(current.defaultValue, released.defaultValue) === false
    ) {
      changes.push({
        ...base,
        changeType: 'defaultValueChanged',
        bump: 'patch',
      });
    }

    if (current.inputWidth !== released.inputWidth) {
      changes.push({
        ...base,
        changeType: 'inputWidthChanged',
        bump: 'patch',
      });
    }

    if (current.isDisabled !== released.isDisabled) {
      changes.push({
        ...base,
        changeType: 'isDisabledChanged',
        bump: 'patch',
      });
    }

    // A slug's source fields are only a soft generation hint, they never change
    // stored data, so unlike ofCollectionsChanged this is non-breaking.
    if (
      current.fieldType === 'slug' &&
      released.fieldType === 'slug' &&
      isDeepStrictEqual(
        current.ofFieldDefinitions.toSorted(),
        released.ofFieldDefinitions.toSorted()
      ) === false
    ) {
      changes.push({
        ...base,
        changeType: 'ofFieldDefinitionsChanged',
        bump: 'patch',
      });
    }

    return changes;
  }

  /**
   * Checks if min/max constraints have been tightened.
   *
   * Tightening means: new min > old min, or new max < old max.
   * A null value means no constraint (unbounded).
   */
  private isMinMaxTightened(
    current: FieldDefinition,
    released: FieldDefinition
  ): boolean {
    const currentMin = this.getMinMax(current, 'min');
    const releasedMin = this.getMinMax(released, 'min');
    const currentMax = this.getMinMax(current, 'max');
    const releasedMax = this.getMinMax(released, 'max');

    // Tightened min: was null (unbounded) and now has value, or increased
    if (currentMin !== null && releasedMin === null) return true;
    if (currentMin !== null && releasedMin !== null && currentMin > releasedMin)
      return true;

    // Tightened max: was null (unbounded) and now has value, or decreased
    if (currentMax !== null && releasedMax === null) return true;
    if (currentMax !== null && releasedMax !== null && currentMax < releasedMax)
      return true;

    return false;
  }

  /**
   * Checks if min/max constraints have been loosened.
   *
   * Loosening means: new min < old min, or new max > old max.
   */
  private isMinMaxLoosened(
    current: FieldDefinition,
    released: FieldDefinition
  ): boolean {
    const currentMin = this.getMinMax(current, 'min');
    const releasedMin = this.getMinMax(released, 'min');
    const currentMax = this.getMinMax(current, 'max');
    const releasedMax = this.getMinMax(released, 'max');

    // Loosened min: had value and now null (unbounded), or decreased
    if (currentMin === null && releasedMin !== null) return true;
    if (currentMin !== null && releasedMin !== null && currentMin < releasedMin)
      return true;

    // Loosened max: had value and now null (unbounded), or increased
    if (currentMax === null && releasedMax !== null) return true;
    if (currentMax !== null && releasedMax !== null && currentMax > releasedMax)
      return true;

    return false;
  }

  /**
   * Safely extracts min or max from a field definition (not all types have it)
   */
  private getMinMax(
    field: FieldDefinition,
    prop: 'min' | 'max'
  ): number | null {
    switch (field.fieldType) {
      case 'text':
      case 'textarea':
      case 'number':
      case 'range':
      case 'asset':
      case 'entry':
        return field[prop];
      default:
        return null;
    }
  }

  /**
   * Counts existing preview tags for a given base version since the last full
   * release.
   *
   * It walks `GitTagService.list` in the order that method returns, newest
   * first by the tagged commit's author date, and stops at the first
   * `release` tag, skipping `upgrade` tags. Changing that sort order silently
   * breaks preview numbering.
   */
  private async countPreviewsSinceLastRelease(
    projectPath: string,
    baseVersion: string
  ): Promise<number> {
    const tags = await this.gitService.tags.list({ path: projectPath });
    let count = 0;

    for (const tag of tags.list) {
      if (tag.message.type === 'upgrade') continue;

      if (tag.message.type === 'release') {
        // Hit the last full release - stop counting
        break;
      }

      if (tag.message.type === 'preview') {
        // Check if this preview is for the same base version
        const previewBase = tag.message.version.split('-')[0];
        if (previewBase === baseVersion) {
          count++;
        }
      }
    }

    return count;
  }

  /** The highest bump among a list of changes, and null for an empty one */
  private highestBumpOf(
    changes: readonly { bump: SemverBump }[]
  ): SemverBump | null {
    let highest: SemverBump | null = null;
    for (const change of changes) {
      highest = this.higherBump(highest, change.bump);
    }
    return highest;
  }

  /**
   * Returns the higher of two bumps (major > minor > patch)
   */
  private higherBump(a: SemverBump | null, b: SemverBump): SemverBump {
    const order: Record<SemverBump, number> = {
      patch: 0,
      minor: 1,
      major: 2,
    };
    if (a === null) return b;
    return order[a] >= order[b] ? a : b;
  }
}

/**
 * What is left before every Destination takes the Project, in words: how
 * much of a Mapping does not fill, and how many Entries do not fit.
 *
 * Only what is there is named, because a count of zero says nothing about
 * what to do next, and one of the two is always there while a Release is
 * refused.
 */
function whatIsLeftOf(issues: DestinationIssue[]): string {
  const { unmapped, entries } = issueCountsOf(issues);
  const left: string[] = [];
  if (unmapped > 0) {
    left.push(
      unmapped === 1 ? '1 item is unmapped' : `${unmapped} items are unmapped`
    );
  }
  if (entries > 0) {
    left.push(
      entries === 1 ? '1 Entry does not fit' : `${entries} Entries do not fit`
    );
  }
  return left.join(' and ');
}

/**
 * The ids among a ref's tree entries that address an object of the Project,
 * which is every entry that is a UUID.
 *
 * Core writes a `.gitkeep` into each folder of a Project, so a tree lists
 * more than the Project's objects, and a read at a ref leaves out what is
 * none, the way a read of the working copy does.
 */
function objectIdsOf(treeEntries: readonly string[]): string[] {
  return treeEntries.filter((entry) => uuidSchema.safeParse(entry).success);
}

/**
 * Whether the two sides hold the same bytes of an object's file, which is
 * what a diff compares where it cannot read what moved inside the object.
 *
 * False where git cannot hand a side over, because nothing can be compared
 * then.
 */
function holdsSameContent(
  current: FileAtRef<unknown>,
  released: FileAtRef<unknown>
): boolean {
  return (
    current.content !== null &&
    released.content !== null &&
    current.content === released.content
  );
}

/**
 * Every object of one kind that one of the two sides cannot read, which the
 * diffs skip, as `changesBetween` collects them.
 *
 * `unreadable` names each once, with the newer side's error where both sides
 * raised one, and leaves out an object the two sides hold the same bytes of,
 * which moved in nothing. `toRelease` names those of the newer side, which a
 * Release refuses whatever the released side holds.
 */
function unreadableBetween<T>(
  objectType: ObjectType,
  current: readonly FileAtRef<T>[],
  released: readonly FileAtRef<T>[],
  beside: Pick<UnreadableProjectObject, 'collectionId'> = {}
): {
  unreadable: UnreadableProjectObject[];
  toRelease: UnreadableProjectObject[];
} {
  const currentById = new Map(current.map((file) => [file.id, file]));
  const releasedById = new Map(released.map((file) => [file.id, file]));
  const unreadable: UnreadableProjectObject[] = [];
  const toRelease: UnreadableProjectObject[] = [];

  for (const id of new Set([...currentById.keys(), ...releasedById.keys()])) {
    const currentFile = currentById.get(id);
    const releasedFile = releasedById.get(id);
    const read = currentFile?.unreadable ?? releasedFile?.unreadable;
    if (read === undefined) {
      continue;
    }
    const item = { objectType, ...beside, ...read };
    if (currentFile?.unreadable !== undefined) {
      toRelease.push(item);
    }
    // The two sides hold the same bytes, so the diff read that nothing
    // moved inside the object. It makes no major, because no later Release
    // can repair the file the last one carries
    if (
      currentFile === undefined ||
      releasedFile === undefined ||
      holdsSameContent(currentFile, releasedFile) === false
    ) {
      unreadable.push(item);
    }
  }

  return { unreadable, toRelease };
}

/**
 * A versioned git tag as `baselineVersions` orders it. A preview tags a
 * snapshot of `draft` rather than released content, so a Release is built on
 * the full Release before it and never on a preview.
 */
function releaseVersionOfTag(tag: VersionedGitTag): ReleaseVersion {
  return {
    id: tag.id,
    version: tag.message.version,
    isFull: tag.message.type === 'release',
  };
}

/**
 * The commit a Release compares against and builds on, and whether it is the
 * remote's `main` rather than the local one.
 */
interface ReleasedSide {
  commit: string;
  isRemote: boolean;
}

/**
 * One object's file at a git ref, as a diff between two refs reads it.
 *
 * The tree lists the file, so the object is there whatever its shape. `file`
 * is null where this Core cannot read it even migrated, and `content` is
 * what git holds, which is what a diff compares where `file` is null, and
 * null itself where git cannot hand the file over. `unreadable` says why the
 * read failed and is absent exactly where `file` is there.
 */
interface FileAtRef<T> {
  id: string;
  content: string | null;
  file: T | null;
  unreadable?: UnreadableObject;
}

/**
 * One Contract the Project keeps at a git ref, with the versions it holds a
 * copy of there. A copy is never rewritten, so the names of those files are
 * the whole of what can change inside the folder.
 */
interface KeptContractAtRef extends FileAtRef<ContractFile> {
  versions: string[];
}

/** Every change a `ReleaseDiff` carries, without the version it belongs to. */
interface ReleaseChanges {
  projectChanges: ProjectChange[];
  collectionChanges: CollectionChange[];
  fieldChanges: FieldChange[];
  componentChanges: ComponentChange[];
  componentFieldChanges: ComponentFieldChange[];
  assetChanges: AssetChange[];
  entryChanges: EntryChange[];
  destinationChanges: DestinationChange[];
  contractChanges: ContractChange[];
}
