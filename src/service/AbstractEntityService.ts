import Fs from 'fs-extra';
import Path from 'node:path';
import type { ZodType } from 'zod';
import { z } from '@hono/zod-openapi';
import { CoreError } from '../util/shared.js';
import {
  collectionFileSchema,
  componentFileSchema,
  contractFileSchema,
  destinationFileSchema,
  entryFileSchema,
  fileReferenceSchema,
  objectTypeSchema,
  projectBranchSchema,
  projectFileSchema,
  upgradeableFileSchema,
  type CollectionFile,
  type ComponentFile,
  type ContractFile,
  type DestinationFile,
  type ElekIoCoreOptions,
  type EntryFile,
  type FileReference,
  type ObjectType,
  type ProjectFile,
  type ProjectLanguages,
  type ServiceType,
  type UnreadableObject,
  type Uuid,
  type Version,
} from '../schema/index.js';
import { notOnDraftError } from '../util/git.js';
import { migrateEntryFile } from './migrations/index.js';
import { unreadableOf } from '../util/unreadable.js';
import {
  files,
  folders,
  isFileNotFound,
  isNotEmpty,
  type PathTo,
} from '../util/node.js';
import { AbstractService } from './AbstractService.js';
import type { CacheService } from './CacheService.js';
import type { GitService } from './GitService.js';
import type { JsonFileService } from './JsonFileService.js';
import type { LogService } from './LogService.js';

/**
 * The base every entity service extends, for entities stored as files or
 * folders on disk. It hands them three things:
 *
 * - git-backed writes that roll the working tree back when the body throws
 * - list reads that answer what they could not read beside what they read
 * - reference listing over a Project's folders
 */
export abstract class AbstractEntityService extends AbstractService {
  protected readonly gitService: GitService;
  protected readonly jsonFileService: JsonFileService;
  protected readonly cacheService: CacheService;

  protected constructor(
    type: ServiceType,
    options: ElekIoCoreOptions,
    pathTo: PathTo,
    logService: LogService,
    gitService: GitService,
    jsonFileService: JsonFileService,
    cacheService: CacheService
  ) {
    super(type, options, pathTo, logService);
    this.gitService = gitService;
    this.jsonFileService = jsonFileService;
    this.cacheService = cacheService;
  }

  /**
   * Throws a logged `CoreError.preconditionFailed` when the Project's
   * working tree is off `draft`, the branch Core commits every change to.
   * Called by every method that writes Project content or pushes, right
   * after `assertNotProvisioned`, so a provisioned copy keeps its own cause.
   *
   * A folder that holds no git repository, because the Project is not on disk
   * at all or because something left half of one behind, has no branch to
   * read. The guard leaves it to the read that follows, which raises
   * `NotFound`, rather than answering a git failure for a state that says
   * nothing about the branch.
   */
  protected async assertOnDraft(
    context: string,
    projectId: string
  ): Promise<void> {
    const projectPath = this.pathTo.project(projectId);
    // `.git` is a folder in a Project and a file in a worktree, so its
    // presence is what tells a repository from a folder, either way
    if (!(await Fs.pathExists(Path.join(projectPath, '.git')))) {
      return;
    }
    const branch = await this.gitService.branches.current(projectPath);
    if (branch === projectBranchSchema.enum.draft) {
      return;
    }
    // An upgrade in flight, on the branch it switched the tree to itself,
    // and only for the upgrade's own calls. Every other caller keeps the
    // refusal, so nothing lands on a branch a failed upgrade deletes
    const upgrade = AbstractEntityService.upgradeInFlight();
    if (
      branch !== '' &&
      upgrade?.projectPath === projectPath &&
      upgrade.branch === branch
    ) {
      return;
    }
    const error = notOnDraftError(context, projectId, branch);
    this.logBoundaryError(context, error);
    throw error;
  }

  /**
   * Reads and parses `project.json`, through `JsonFileService`'s cache when
   * caching is on.
   *
   * An fs failure other than a missing file raises a raw error here,
   * becoming a `CoreError` only once the `validated()` boundary converts it,
   * so callers must not reach for this outside one. A file no schema of
   * this Core reads already arrives as a `CoreError` naming it, with the
   * `ZodError` on its cause.
   */
  protected async readProjectFile(projectId: Uuid): Promise<ProjectFile> {
    return this.jsonFileService.read(
      this.pathTo.projectFile(projectId),
      projectFileSchema
    );
  }

  /**
   * Reads an Entry file, fast-pathing a current-version file and falling back
   * to `migrateEntryFile(unsafeRead)` only on a shape mismatch, which arrives
   * as the `ZodError` on the cause of the read's own failure, so an Entry a
   * pull brought in is migrated rather than refused. Any other read error is
   * a real failure and propagates.
   *
   * The migration starts from the Core version of `project.json`, read on
   * that fallback alone. It carries no version guard, because every scan
   * that calls it in a loop guards its Project once at its entry point.
   */
  protected async readMigratedEntryFile(
    projectId: Uuid,
    entryFilePath: string
  ): Promise<EntryFile> {
    try {
      return await this.jsonFileService.read(entryFilePath, entryFileSchema);
    } catch (error) {
      if (!(error instanceof CoreError && error.cause instanceof z.ZodError)) {
        throw error;
      }
      const projectFile = await this.readProjectFile(projectId);
      return migrateEntryFile(
        projectFile.coreVersion,
        await this.jsonFileService.unsafeRead(entryFilePath)
      );
    }
  }

  /**
   * The Core version of `project.json` as it was at `commitHash`, which
   * every read of a file at that commit migrates from.
   *
   * No other file carries a Core version, so every file in a commit has the
   * shape the `project.json` of that same commit names.
   *
   * @see ../../contributing/migration-and-history-flow.md
   */
  protected async readProjectVersionAtCommit(
    projectId: Uuid,
    commitHash: string
  ): Promise<Version> {
    const content = await this.gitService.getFileContentAtCommit(
      this.pathTo.project(projectId),
      this.pathTo.projectFile(projectId),
      commitHash
    );
    const projectFile = upgradeableFileSchema.parse(JSON.parse(content));
    return projectFile.coreVersion;
  }

  /**
   * Returns the project's supported languages, used to build strict
   * entity schemas before `validated()` runs.
   */
  protected async readProjectLanguages(
    projectId: Uuid
  ): Promise<ProjectLanguages> {
    const projectFile = await this.readProjectFile(projectId);
    return projectFile.settings.language.supported;
  }

  /**
   * Every Collection of a Project, in folder order, parsed against the full
   * Collection schema. One that does not parse fails the read rather than
   * being dropped, because a Contract exported from the Project and a
   * Mapping read against it are about all of them or none.
   */
  protected async readCollections(projectId: Uuid): Promise<CollectionFile[]> {
    const references = await this.listReferences(
      objectTypeSchema.enum.collection,
      projectId
    );
    return Promise.all(
      references.map(({ id }) =>
        this.jsonFileService.read(
          this.pathTo.collectionFile(projectId, id),
          collectionFileSchema
        )
      )
    );
  }

  /**
   * Runs an operation and, when it throws, removes every `cleanupPaths` entry
   * and resets the working tree before re-throwing the original error.
   *
   * The reset is `git reset --hard HEAD`, so it is repository wide and keeps
   * whatever the operation already committed. A body that has to be
   * all-or-nothing therefore makes exactly one commit. It also leaves
   * untracked files alone, which is what `cleanupPaths` is for.
   *
   * @see ../../contributing/error-handling-internals.md
   */
  protected async withGitRollback<T>(
    projectPath: string,
    operation: () => Promise<T>,
    cleanupPaths?: string[]
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      for (const cleanupPath of cleanupPaths ?? []) {
        await Fs.remove(cleanupPath).catch((e: unknown) =>
          this.logService.error({
            source: 'core',
            message: `Failed to remove "${cleanupPath}" during rollback: ${e instanceof Error ? e.message : String(e)}`,
            meta: {
              'file.path': cleanupPath,
              'exception.message': e instanceof Error ? e.message : String(e),
            },
          })
        );
      }
      try {
        // A hard reset restores files on disk and clears every cache
        // (handled centrally in GitService), so cached contents stay in sync
        await this.gitService.reset(projectPath, 'hard', 'HEAD');
      } catch (resetError) {
        this.logService.error({
          source: 'core',
          message: `Failed to reset working tree during rollback, manual git reset may be needed: ${resetError instanceof Error ? resetError.message : String(resetError)}`,
          meta: {
            'exception.message':
              resetError instanceof Error
                ? resetError.message
                : String(resetError),
          },
        });
        // The reset did not run to completion, so it could not clear the
        // caches itself. Drop them defensively since disk state is now uncertain
        this.cacheService.clear();
      }
      throw error;
    }
  }

  /**
   * Writes the file of a new object into a folder of its own, with every file
   * of `beside` inside that folder, then adds and commits them as one
   * `create`. A failure removes the folder and resets the working tree, so
   * nothing of it stays.
   *
   * The id is the one the file carries, which the caller picks: `create()` a
   * new one, and an import the Contract's own. So no public call takes an id
   * it is given. Guards and validation are the caller's.
   */
  protected async createObjectFile(
    projectId: Uuid,
    created: ObjectFileToCreate,
    beside: readonly FileBeside[] = []
  ): Promise<void> {
    const projectPath = this.pathTo.project(projectId);
    const { id } = created.file;
    const folderPath = {
      collection: this.pathTo.collection,
      component: this.pathTo.component,
      contract: this.pathTo.contract,
      destination: this.pathTo.destination,
    }[created.objectType](projectId, id);

    await this.withGitRollback(projectPath, async () => {
      await Fs.ensureDir(folderPath);
      let filePath: string;
      switch (created.objectType) {
        case 'collection':
          filePath = this.pathTo.collectionFile(projectId, id);
          await this.jsonFileService.create(
            created.file,
            filePath,
            collectionFileSchema
          );
          break;
        case 'component':
          filePath = this.pathTo.componentFile(projectId, id);
          await this.jsonFileService.create(
            created.file,
            filePath,
            componentFileSchema
          );
          break;
        case 'contract':
          filePath = this.pathTo.contractFile(projectId, id);
          await this.jsonFileService.create(
            created.file,
            filePath,
            contractFileSchema
          );
          break;
        case 'destination':
          filePath = this.pathTo.destinationFile(projectId, id);
          await this.jsonFileService.create(
            created.file,
            filePath,
            destinationFileSchema
          );
          break;
      }
      for (const { file, path, schema } of beside) {
        await this.jsonFileService.create(file, path, schema);
      }
      await this.gitService.add(projectPath, [
        filePath,
        ...beside.map(({ path }) => path),
      ]);
      await this.gitService.commit(projectPath, {
        method: 'create',
        reference: { objectType: created.objectType, id },
      });
    }, [folderPath]);
  }

  /**
   * Reads every id, keeping their order, and answers what read beside what
   * did not, each by its id and the `CoreError` its read raised.
   *
   * Nothing unreadable fails the call. It logs one warning naming the ids
   * and the error types, never a message, because a validation message can
   * hold the Value it rejected.
   */
  protected async collectResults<T>(
    ids: readonly string[],
    read: (id: string) => Promise<T>
  ): Promise<{ list: T[]; unreadable: UnreadableObject[] }> {
    const results = await Promise.all(
      ids.map(async (id) => {
        try {
          return { id, isRead: true as const, value: await read(id) };
        } catch (error) {
          return { id, isRead: false as const, error };
        }
      })
    );
    const list: T[] = [];
    const unreadable: UnreadableObject[] = [];
    for (const result of results) {
      if (result.isRead) {
        list.push(result.value);
        continue;
      }
      unreadable.push(unreadableOf(result.id, result.error));
    }
    if (unreadable.length > 0) {
      this.logService.warn({
        source: 'core',
        message: `Could not read ${unreadable.length} of ${ids.length} ${this.type} objects: ${unreadable
          .map(({ id, type }) => `"${id}" (${type})`)
          .join(', ')}`,
      });
    }
    return { list, unreadable };
  }

  /**
   * Returns a list of all file references of given project and type
   *
   * Every type but `project` needs a `projectId`, and `entry` needs a
   * `collectionId` as well. A missing one throws `BadRequest`, an
   * unsupported type `Internal`, and a directory that is not there
   * `NotFound`.
   *
   * A file or folder whose name does not parse is warned about and dropped
   * rather than failing the list.
   */
  protected async listReferences(
    type: ObjectType,
    projectId?: string,
    collectionId?: string
  ): Promise<FileReference[]> {
    switch (type) {
      case objectTypeSchema.enum.asset:
        if (!projectId) {
          throw CoreError.badRequest('Missing required parameter "projectId"');
        }
        // Core writes a .gitkeep into every Project folder, so git
        // tracks it while it is still empty
        return this.getFileReferences(this.pathTo.assets(projectId), [
          '.gitkeep',
        ]);

      case objectTypeSchema.enum.project:
        return this.getFolderReferences(this.pathTo.projects);

      case objectTypeSchema.enum.collection:
        if (!projectId) {
          throw CoreError.badRequest('Missing required parameter "projectId"');
        }
        return this.getFolderReferences(this.pathTo.collections(projectId));

      case objectTypeSchema.enum.component:
        if (!projectId) {
          throw CoreError.badRequest('Missing required parameter "projectId"');
        }
        return this.getFolderReferences(this.pathTo.components(projectId));

      case objectTypeSchema.enum.contract:
        if (!projectId) {
          throw CoreError.badRequest('Missing required parameter "projectId"');
        }
        return this.getFolderReferences(this.pathTo.contracts(projectId));

      case objectTypeSchema.enum.destination:
        if (!projectId) {
          throw CoreError.badRequest('Missing required parameter "projectId"');
        }
        return this.getFolderReferences(this.pathTo.destinations(projectId));

      case objectTypeSchema.enum.entry:
        if (!projectId) {
          throw CoreError.badRequest('Missing required parameter "projectId"');
        }
        if (!collectionId) {
          throw CoreError.badRequest(
            'Missing required parameter "collectionId"'
          );
        }
        // Entries live in the Collection folder, next to the
        // Collection's own file
        return this.getFileReferences(
          this.pathTo.collection(projectId, collectionId),
          ['collection.json']
        );

      default:
        throw CoreError.internal(
          `Trying to list files of unsupported type "${type}"`
        );
    }
  }

  private async getFolderReferences(path: string): Promise<FileReference[]> {
    const possibleFolders = await folders(path).catch(notFoundIfMissing(path));
    const results = possibleFolders.map((possibleFolder) => {
      const parsed = fileReferenceSchema.safeParse({
        id: possibleFolder.name,
      });

      if (parsed.success) {
        return parsed.data;
      }

      this.logService.warn({
        source: 'core',
        message: `Function "getFolderReferences" is ignoring folder "${possibleFolder.name}" in "${path}" as it does not match the expected format`,
        meta: { 'file.name': possibleFolder.name, 'file.directory': path },
      });

      return null;
    });

    return results.filter(isNotEmpty);
  }

  /**
   * Searches for all files inside given folder,
   * parses their names and returns them as FileReference
   *
   * Ignores files if the extension is not supported.
   *
   * @param ignore Names of the files Core writes into this folder
   * itself. They are never entities and are skipped silently, so a
   * consumer is not warned about files that are supposed to be there.
   * Everything else that does not parse is still warned about.
   */
  private async getFileReferences(
    path: string,
    ignore: string[]
  ): Promise<FileReference[]> {
    const possibleFiles = await files(path).catch(notFoundIfMissing(path));
    const results = possibleFiles.map((possibleFile) => {
      if (ignore.includes(possibleFile.name)) {
        return null;
      }

      const fileNameArray = possibleFile.name.split('.');

      const parsed = fileReferenceSchema.safeParse({
        id: fileNameArray[0],
        extension: fileNameArray[1],
      });

      if (parsed.success) {
        return parsed.data;
      }

      this.logService.warn({
        source: 'core',
        message: `Function "getFileReferences" is ignoring file "${possibleFile.name}" in "${path}" as it does not match the expected format`,
        meta: { 'file.name': possibleFile.name, 'file.directory': path },
      });

      return null;
    });

    return results.filter(isNotEmpty);
  }
}

/** The file of a new object `createObjectFile()` writes, by its type */
type ObjectFileToCreate =
  | { objectType: 'collection'; file: CollectionFile }
  | { objectType: 'component'; file: ComponentFile }
  | { objectType: 'contract'; file: ContractFile }
  | { objectType: 'destination'; file: DestinationFile };

/**
 * A file that is no object file, written into the folder of the object
 * `createObjectFile()` creates, such as a Contract's copy of one version
 */
interface FileBeside {
  file: unknown;
  /** Inside the object's folder, so removing that folder undoes it */
  path: string;
  schema: ZodType;
}

/**
 * Turns a missing directory into the `NotFound` an absent entity answers
 * with, so listing the Entries of a Collection that is not there fails the
 * same way reading it does. Anything else a read of the directory raises is
 * a real failure and passes through.
 *
 * @see ../../docs/error-handling.md
 */
function notFoundIfMissing(path: string): (error: unknown) => never {
  return (error) => {
    if (isFileNotFound(error)) {
      throw CoreError.notFound(`Directory "${path}" does not exist`);
    }
    throw error;
  };
}
