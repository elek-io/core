import { isDeepStrictEqual } from 'node:util';
import {
  checkAllDestinationSchema,
  checkDestinationSchema,
  checkMappingSchema,
  collectionFileSchema,
  contractFileSchema,
  contractVersionFileSchema,
  countDestinationsSchema,
  createContractFieldSchema,
  createdCollectionsSchema,
  createDestinationSchema,
  createFromContractSchema,
  deleteDestinationSchema,
  destinationFileSchema,
  destinationHistorySchema,
  destinationValuesSchema,
  entryFileSchema,
  flattenFieldDefinitions,
  keepDestinationVersionSchema,
  listDestinationsSchema,
  newerDestinationVersionsSchema,
  objectTypeSchema,
  projectScopeSchema,
  readDestinationSchema,
  serviceTypeSchema,
  switchDestinationVersionSchema,
  updateDestinationSchema,
  type CheckAllDestinationProps,
  type CheckDestinationProps,
  type CheckMappingProps,
  type Collection,
  type CollectionFile,
  type CollectionMapping,
  type ComponentFile,
  type Contract,
  type ContractCopy,
  type ContractFile,
  type ContractOrigin,
  type ContractVersionFile,
  type CountDestinationsProps,
  type CreateContractFieldProps,
  type CreatedCollectionsProps,
  type CreateDestinationProps,
  type CreateFromContractProps,
  type CrudServiceWithListCount,
  type DeleteDestinationProps,
  type Destination,
  type DestinationFile,
  type DestinationHistoryProps,
  type DestinationValuesProps,
  type ElekIoCoreOptions,
  type EntryFile,
  type FieldDefinition,
  type FieldDefinitionOrGroup,
  type GitCommit,
  type KeepDestinationVersionProps,
  type KeptContract,
  type ListDestinationsProps,
  type Mapping,
  type NewerDestinationVersionsProps,
  type PaginatedList,
  type ReadDestinationProps,
  type SwitchDestinationVersionProps,
  type UpdateDestinationProps,
  type Uuid,
  type Version,
  type Value,
} from '../schema/index.js';
import { collectionUpdateProps } from '../util/collection.js';
import { keptAtOrigin, withoutVersions } from '../util/contract.js';
import {
  contractComponentsNeeded,
  fieldDefinitionsFromContract,
  unfilledMessage,
} from '../util/contractCreate.js';
import {
  contractValuesOf,
  entryTakers,
  entryIssuesOf,
  mappingByMatchingIds,
  mappingForVersion,
  mappingIssuesOf,
  rowsNotOfContract,
} from '../util/destinationCheck.js';
import type {
  DestinationIssue,
  DestinationMappingIssue,
} from '../util/destinationIssue.js';
import type {
  KeptVersion,
  SwitchedVersion,
} from '../util/destinationVersion.js';
import type { PathTo } from '../util/node.js';
import { CoreError, datetime, uuid } from '../util/shared.js';
import { refuseUnreadable } from '../util/unreadable.js';
import { isNewerVersion } from '../util/theme.js';
import { AbstractEntityService } from './AbstractEntityService.js';
import { migrateDestinationFile } from './migrations/index.js';
import type { CacheService } from './CacheService.js';
import type { CollectionService } from './CollectionService.js';
import type { ComponentService } from './ComponentService.js';
import type { ContractService } from './ContractService.js';
import type { GitService } from './GitService.js';
import type { JsonFileService } from './JsonFileService.js';
import type { LogService } from './LogService.js';

/**
 * Destinations, each the folder `destinations/<uuid>/` holding
 * `destination.json`: one place a Project's content goes, the Contract it
 * follows, the version of it in use and the Mapping that fills it.
 *
 * A website is the one kind. `create()` reads a theme's Contract from its
 * git address, keeps it in the Project and writes the Destination,
 * `check()` and `checkAll()` say what the website cannot take, and
 * `keepVersion()` and `switchVersion()` follow a theme's newer version.
 *
 * @see ../../docs/destinations.md
 */
export class DestinationService
  extends AbstractEntityService
  implements CrudServiceWithListCount<Destination>
{
  private contractService: ContractService;
  private collectionService: CollectionService;
  private componentService: ComponentService;

  public constructor(
    options: ElekIoCoreOptions,
    pathTo: PathTo,
    logService: LogService,
    gitService: GitService,
    jsonFileService: JsonFileService,
    cacheService: CacheService,
    contractService: ContractService,
    collectionService: CollectionService,
    componentService: ComponentService
  ) {
    super(
      serviceTypeSchema.enum.Destination,
      options,
      pathTo,
      logService,
      gitService,
      jsonFileService,
      cacheService
    );
    this.contractService = contractService;
    this.collectionService = collectionService;
    this.componentService = componentService;
  }

  /**
   * Adds a Destination to the Project and commits. A website, the one `kind`
   * there is, comes from its theme's git address, at the newest version
   * tagged there or at the one given, and its Contract is kept once per
   * address.
   *
   * Throws `PreconditionFailed` read-only, on a provisioned copy, off `draft`
   * or while a kept Contract is unreadable, `Conflict` on a name in use, and
   * what `ContractService.readFromTheme` throws, before anything is written.
   *
   * @see ../../docs/destinations.md
   */
  public async create(props: CreateDestinationProps): Promise<Destination> {
    this.assertNotReadOnly('create');
    const { projectId } = this.parseOrThrow(
      'create',
      projectScopeSchema,
      props,
      createDestinationSchema
    );
    await this.assertNotProvisioned('create', projectId);
    await this.assertProjectOpens('create', projectId);
    await this.assertOnDraft('create', projectId);

    return this.mutating(
      'create',
      createDestinationSchema,
      props,
      async (validatedProps) => {
        await this.assertNameIsFree(
          validatedProps.projectId,
          validatedProps.name
        );

        const theme = await this.contractService.readFromTheme({
          url: validatedProps.url,
          ...(validatedProps.version === undefined
            ? {}
            : { version: validatedProps.version }),
        });
        const kept = await this.keepContract({
          projectId: validatedProps.projectId,
          origin: { kind: 'git', url: validatedProps.url },
          contract: theme.contract,
          commit: theme.commit,
        });

        const id = uuid();
        const destinationFile: DestinationFile = {
          objectType: 'destination',
          id,
          created: datetime(),
          updated: null,
          name: validatedProps.name,
          kind: validatedProps.kind,
          contract: { id: kept.id, version: theme.version },
          mapping: mappingByMatchingIds({
            contract: theme.contract,
            collections: await this.readCollections(validatedProps.projectId),
          }),
          waiting: null,
          createdFromTheme: { collectionIds: [], componentIds: [] },
        };

        await this.createObjectFile(validatedProps.projectId, {
          objectType: 'destination',
          file: destinationFile,
        });

        return this.toDestination(destinationFile);
      }
    );
  }

  /**
   * A Destination of the Project, as it is now or as it was at the commit
   * given. Throws `NotFound` when the Project holds none under that id.
   */
  public async read(props: ReadDestinationProps): Promise<Destination> {
    return this.validated(
      'read',
      readDestinationSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('read', validatedProps.projectId);
        const destinationFilePath = this.pathTo.destinationFile(
          validatedProps.projectId,
          validatedProps.id
        );
        if (validatedProps.commitHash === undefined) {
          return this.toDestination(
            await this.jsonFileService.read(
              destinationFilePath,
              destinationFileSchema
            )
          );
        }
        const content = await this.gitService.getFileContentAtCommit(
          this.pathTo.project(validatedProps.projectId),
          destinationFilePath,
          validatedProps.commitHash
        );
        return this.toDestination(
          this.migrate(
            await this.readProjectVersionAtCommit(
              validatedProps.projectId,
              validatedProps.commitHash
            ),
            JSON.parse(content)
          )
        );
      }
    );
  }

  /**
   * The git log scoped to the Destination's own `destination.json`, newest
   * first and unpaginated, rather than the Project's own history.
   *
   * Reads git without touching the working tree.
   */
  public async history(props: DestinationHistoryProps): Promise<GitCommit[]> {
    return this.validated(
      'history',
      destinationHistorySchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('history', validatedProps.projectId);
        return this.gitService.log(
          this.pathTo.project(validatedProps.projectId),
          {
            filePath: this.pathTo.destinationFile(
              validatedProps.projectId,
              validatedProps.id
            ),
          }
        );
      }
    );
  }

  /**
   * Renames a Destination, replaces the Mapping of the version in use, the
   * Mapping of the version that waits, or all of them, and commits. What is
   * left out stays as it is, and no version in use changes here.
   *
   * Throws `PreconditionFailed` in read-only mode, on a provisioned copy, off
   * the `draft` branch and for a `waitingMapping` while no version waits,
   * `Conflict` on a name another Destination uses, `NotFound` for an unknown
   * id, and one `BadRequest` naming every row of both Mappings its Contract
   * does not hold, on the `cause`. What a Mapping leaves unfilled is saved,
   * so an editor maps in steps, and `checkMapping()` says what is left.
   */
  public async update(props: UpdateDestinationProps): Promise<Destination> {
    this.assertNotReadOnly('update');
    const { projectId } = this.parseOrThrow(
      'update',
      projectScopeSchema,
      props,
      updateDestinationSchema
    );
    await this.assertNotProvisioned('update', projectId);
    await this.assertProjectOpens('update', projectId);
    await this.assertOnDraft('update', projectId);

    return this.mutating(
      'update',
      updateDestinationSchema,
      props,
      async (validatedProps) => {
        const previous = await this.read({
          projectId: validatedProps.projectId,
          id: validatedProps.id,
        });
        if (
          validatedProps.name !== undefined &&
          validatedProps.name !== previous.name
        ) {
          await this.assertNameIsFree(
            validatedProps.projectId,
            validatedProps.name,
            validatedProps.id
          );
        }
        if (
          validatedProps.waitingMapping !== undefined &&
          previous.waiting === null
        ) {
          throw CoreError.preconditionFailed(
            `No version of its Contract waits beside the one Destination "${validatedProps.id}" uses, so there is no Mapping of a waiting version to replace`
          );
        }
        await this.assertMappingsAreOfContract(
          validatedProps.projectId,
          previous,
          [
            ...(validatedProps.mapping === undefined
              ? []
              : [{ mapping: validatedProps.mapping, isWaitingVersion: false }]),
            ...(validatedProps.waitingMapping === undefined
              ? []
              : [
                  {
                    mapping: validatedProps.waitingMapping,
                    isWaitingVersion: true,
                  },
                ]),
          ]
        );
        const waiting =
          validatedProps.waitingMapping === undefined ||
          previous.waiting === null
            ? previous.waiting
            : { ...previous.waiting, mapping: validatedProps.waitingMapping };

        return this.write(validatedProps.projectId, {
          ...previous,
          ...(validatedProps.name === undefined
            ? {}
            : { name: validatedProps.name }),
          ...(validatedProps.mapping === undefined
            ? {}
            : { mapping: validatedProps.mapping }),
          waiting,
        });
      }
    );
  }

  /**
   * Removes a Destination and commits. The Contract it followed stays in the
   * Project, whether or not another Destination still uses it.
   *
   * Throws `PreconditionFailed` in read-only mode, on a provisioned copy and
   * off the `draft` branch, and `NotFound` for an unknown id.
   */
  public async delete(props: DeleteDestinationProps): Promise<void> {
    this.assertNotReadOnly('delete');
    const { projectId } = this.parseOrThrow(
      'delete',
      projectScopeSchema,
      props,
      deleteDestinationSchema
    );
    await this.assertNotProvisioned('delete', projectId);
    await this.assertProjectOpens('delete', projectId);
    await this.assertOnDraft('delete', projectId);

    return this.mutating(
      'delete',
      deleteDestinationSchema,
      props,
      async (validatedProps) => {
        // Read first, so an unknown id is NotFound rather than a commit of
        // nothing
        await this.read({
          projectId: validatedProps.projectId,
          id: validatedProps.id,
        });
        const projectPath = this.pathTo.project(validatedProps.projectId);
        const destinationPath = this.pathTo.destination(
          validatedProps.projectId,
          validatedProps.id
        );

        await this.withGitRollback(projectPath, async () => {
          // Through the file service, so what it cached below the folder goes
          // with it and a later read does not answer from the cache
          await this.jsonFileService.delete(destinationPath);
          await this.gitService.add(projectPath, [destinationPath]);
          await this.gitService.commit(projectPath, {
            method: 'delete',
            reference: { objectType: 'destination', id: validatedProps.id },
          });
        });
      }
    );
  }

  /**
   * One page of the Project's Destinations, newest first.
   *
   * Every Destination is read before the page is cut, because the folder
   * order says nothing about when one was added, so `total` counts the
   * folders while the page comes out of the ones that read. `unreadable`
   * holds every one that did not, whichever page is asked for.
   */
  public async list(
    props: ListDestinationsProps
  ): Promise<PaginatedList<Destination>> {
    return this.validated(
      'list',
      listDestinationsSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('list', validatedProps.projectId);
        const limit = validatedProps.limit ?? 15;
        const offset = validatedProps.offset ?? 0;
        const ids = await this.destinationIds(validatedProps.projectId);
        const { list: destinations, unreadable } = await this.collectResults(
          ids,
          (id) => this.read({ projectId: validatedProps.projectId, id })
        );
        const newestFirst = destinations.toSorted((a, b) => {
          return b.created.localeCompare(a.created);
        });
        return {
          total: ids.length,
          limit,
          offset,
          list:
            limit === 0
              ? newestFirst.slice(offset)
              : newestFirst.slice(offset, offset + limit),
          unreadable,
        };
      }
    );
  }

  /**
   * How many Destinations the Project holds, without reading one, so it
   * counts the ones `list` answers in `unreadable` as well
   */
  public async count(props: CountDestinationsProps): Promise<number> {
    return this.validated(
      'count',
      countDestinationsSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('count', validatedProps.projectId);
        return (await this.destinationIds(validatedProps.projectId)).length;
      }
    );
  }

  /**
   * Parses against the full Destination file schema, so `id`, `objectType`,
   * `created`, `updated`, the Mapping and what the website created from its
   * theme all have to be present and valid.
   *
   * A half-built object about to be passed to `create` therefore returns
   * false. It never throws.
   */
  public isDestination(obj: unknown): obj is Destination {
    return destinationFileSchema.safeParse(obj).success;
  }

  /**
   * Migrates a potentially outdated Destination file to the current schema, from the
   * Core version of the `project.json` it belongs to.
   *
   * Throws `BadRequest` when the file does not match what Core expects, with
   * the underlying `ZodError` as its cause, and `VersionSkew` for a
   * `fromVersion` of a newer major or minor. Reads no disk.
   */
  public migrate(
    fromVersion: Version,
    potentiallyOutdatedDestinationFile: unknown
  ) {
    return migrateDestinationFile(
      fromVersion,
      potentiallyOutdatedDestinationFile
    );
  }

  /**
   * What the Destination cannot take about one Entry: every issue of its
   * Mapping, and every Value of that Entry the Contract refuses.
   *
   * Empty when the Entry fits. An Entry whose Collection fills nothing of
   * the Contract, and one the website does not take, raise no issue of their
   * own, and the Mapping's issues still come back. It reads every Collection
   * of the Project, and the Entries this one points at.
   *
   * With `isWaitingVersion` it reads the version that waits and its own
   * Mapping, and throws `PreconditionFailed` while none waits.
   */
  public async check(
    props: CheckDestinationProps
  ): Promise<DestinationIssue[]> {
    return this.validated(
      'check',
      checkDestinationSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('check', validatedProps.projectId);
        const { destination, contract, mapping } = await this.readWithContract(
          validatedProps.projectId,
          validatedProps.id,
          validatedProps.isWaitingVersion
        );
        const collection = await this.jsonFileService.read(
          this.pathTo.collectionFile(
            validatedProps.projectId,
            validatedProps.collectionId
          ),
          collectionFileSchema
        );
        const entry = await this.jsonFileService.read(
          this.pathTo.entryFile(
            validatedProps.projectId,
            validatedProps.collectionId,
            validatedProps.entryId
          ),
          entryFileSchema
        );

        const collections = await this.readCollections(
          validatedProps.projectId
        );
        const languages = await this.readProjectLanguages(
          validatedProps.projectId
        );

        return [
          ...mappingIssuesOf({
            destinationId: destination.id,
            contract,
            mapping,
            collections,
            languages,
          }),
          ...entryIssuesOf({
            destinationId: destination.id,
            contract,
            mapping,
            collection,
            entry,
            languages,
            entryTakers: await this.readEntryTakers({
              projectId: validatedProps.projectId,
              mapping,
              collections,
              among: entryReferencesOf(entry),
            }),
          }),
        ];
      }
    );
  }

  /**
   * What the Destination cannot take about the whole Project: every issue of
   * its Mapping once, and every Value of every Entry the Contract refuses.
   *
   * Empty when the website can take the Project as it is. It reads every
   * Collection of the Project and every Entry of the mapped ones, so it
   * costs one read per Entry. An Entry the website does not take is left
   * out, which is what makes a condition worth setting.
   *
   * With `isWaitingVersion` it reads the version that waits and its own
   * Mapping, and throws `PreconditionFailed` while none waits.
   */
  public async checkAll(
    props: CheckAllDestinationProps
  ): Promise<DestinationIssue[]> {
    return this.validated(
      'checkAll',
      checkAllDestinationSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('checkAll', validatedProps.projectId);
        const { destination, contract, mapping } = await this.readWithContract(
          validatedProps.projectId,
          validatedProps.id,
          validatedProps.isWaitingVersion
        );

        return this.projectIssues(validatedProps.projectId, {
          destination,
          contract,
          mapping,
        });
      }
    );
  }

  /**
   * The versions tagged at the website's theme that are newer than the one
   * it uses, newest first, read with the person's own git access. Empty when
   * it uses the newest.
   *
   * The version that waits is among them until the website switches to it.
   * Throws what `core.contracts.versionsFromTheme()` throws about the
   * address, and `NotFound` for a Destination the Project does not hold.
   *
   * @see ../../docs/destinations.md
   */
  public async newerVersions(
    props: NewerDestinationVersionsProps
  ): Promise<string[]> {
    return this.validated(
      'newerVersions',
      newerDestinationVersionsSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens(
          'newerVersions',
          validatedProps.projectId
        );
        const destination = await this.read({
          projectId: validatedProps.projectId,
          id: validatedProps.id,
        });
        const kept = await this.contractService.read({
          projectId: validatedProps.projectId,
          id: destination.contract.id,
        });
        const versions = await this.contractService.versionsFromTheme({
          url: kept.origin.url,
        });
        return versions.filter((version) => {
          return isNewerVersion(version, destination.contract.version);
        });
      }
    );
  }

  /**
   * Keeps a newer version of the theme's Contract beside the one in use, the
   * newest tagged unless one is given, with a Mapping of its own, and commits.
   *
   * Its Mapping is the one it replaces, with what the version in use lacks
   * filled by matching id. It replaces a waiting version only where
   * `replacing` names it. Throws `PreconditionFailed` otherwise, for an older
   * version and a new copy while a kept Contract is unreadable, `BadRequest`
   * for a version whose Contract carries another name.
   *
   * @see ../../docs/destinations.md
   */
  public async keepVersion(
    props: KeepDestinationVersionProps
  ): Promise<KeptVersion> {
    this.assertNotReadOnly('keepVersion');
    const { projectId } = this.parseOrThrow(
      'keepVersion',
      projectScopeSchema,
      props,
      keepDestinationVersionSchema
    );
    await this.assertNotProvisioned('keepVersion', projectId);
    await this.assertProjectOpens('keepVersion', projectId);
    await this.assertOnDraft('keepVersion', projectId);

    return this.mutating(
      'keepVersion',
      keepDestinationVersionSchema,
      props,
      async (validatedProps) => {
        const destination = await this.read({
          projectId: validatedProps.projectId,
          id: validatedProps.id,
        });
        const kept = await this.contractService.read({
          projectId: validatedProps.projectId,
          id: destination.contract.id,
        });
        const theme = await this.contractService.readFromTheme({
          url: kept.origin.url,
          ...(validatedProps.version === undefined
            ? {}
            : { version: validatedProps.version }),
        });

        if (theme.version === destination.contract.version) {
          return {
            outcome: 'in-use' as const,
            version: theme.version,
            destination,
          };
        }
        if (
          isNewerVersion(theme.version, destination.contract.version) === false
        ) {
          throw CoreError.preconditionFailed(
            `Version "${theme.version}" of the theme is older than version "${destination.contract.version}", which Destination "${destination.id}" uses. Name a newer version, or add a website on the older one.`
          );
        }
        this.assertReplacesWhatWaits(
          destination,
          theme.version,
          validatedProps.replacing
        );

        // The name of the version this website uses, rather than the one
        // `contract.json` carries, which a second website keeping a renamed
        // version of the same theme writes
        const inUse = await this.contractService.readVersion({
          projectId: validatedProps.projectId,
          id: destination.contract.id,
          version: destination.contract.version,
        });
        // The Contract a switch would put the website on, resolved before the
        // name is checked and before anything is written. A copy is never
        // rewritten, so a version the Project already holds a copy of keeps
        // that Contract whatever the theme answers at its tag now, and only a
        // version no copy exists for takes what the theme just answered.
        //
        // Which versions the Project holds is read again here rather than
        // taken from the read above, because reading the theme takes long
        // enough for another call's copy of this version to land in between.
        // A copy landing after this read still escapes the name check and the
        // Mapping, as docs/destinations.md:319 says.
        const held = await this.contractService.read({
          projectId: validatedProps.projectId,
          id: destination.contract.id,
        });
        const hasCopy = held.versions.includes(theme.version);
        const copy = hasCopy
          ? (
              await this.contractService.readVersion({
                projectId: validatedProps.projectId,
                id: destination.contract.id,
                version: theme.version,
              })
            ).contract
          : theme.contract;
        if (copy.name !== inUse.contract.name) {
          throw CoreError.badRequest(
            hasCopy
              ? `The Project's own copy of version "${theme.version}" carries the Contract "${copy.name}" while Destination "${destination.id}" follows "${inUse.contract.name}". A copy is never rewritten, so keep a version the Project holds no copy of, or add a website for the other Contract.`
              : `Version "${theme.version}" of the theme carries the Contract "${copy.name}" while Destination "${destination.id}" follows "${inUse.contract.name}". Keep the name the Contract had, or add a website for the other theme.`
          );
        }

        if (hasCopy === false) {
          await this.keepContract({
            projectId: validatedProps.projectId,
            origin: kept.origin,
            contract: theme.contract,
            commit: theme.commit,
          });
        }
        const waiting = {
          version: theme.version,
          mapping: mappingForVersion({
            contract: copy,
            inUse: inUse.contract,
            replaced: destination.waiting?.mapping ?? destination.mapping,
            collections: await this.readCollections(validatedProps.projectId),
          }),
        };
        // Keeping the version that already waits again fills only what the
        // Project gained under an id the version in use does not hold, so
        // nothing is written while it fills the same
        if (
          destination.waiting?.version === waiting.version &&
          isDeepStrictEqual(destination.waiting.mapping, waiting.mapping)
        ) {
          return {
            outcome: 'waiting' as const,
            version: theme.version,
            destination,
          };
        }

        return {
          outcome: 'waiting' as const,
          version: theme.version,
          destination: await this.write(validatedProps.projectId, {
            ...destination,
            waiting,
          }),
        };
      }
    );
  }

  /**
   * Switches the website to the version that waits, with the Mapping that
   * waits with it, and commits. Nothing waits afterwards.
   *
   * It switches only once nothing of the Project is left that the waiting
   * version cannot take. Otherwise the website keeps the version it uses and
   * the outcome is `kept`, with every item named in `issues`. Throws
   * `PreconditionFailed` while no version waits.
   *
   * @see ../../docs/destinations.md
   */
  public async switchVersion(
    props: SwitchDestinationVersionProps
  ): Promise<SwitchedVersion> {
    this.assertNotReadOnly('switchVersion');
    const { projectId } = this.parseOrThrow(
      'switchVersion',
      projectScopeSchema,
      props,
      switchDestinationVersionSchema
    );
    await this.assertNotProvisioned('switchVersion', projectId);
    await this.assertProjectOpens('switchVersion', projectId);
    await this.assertOnDraft('switchVersion', projectId);

    return this.mutating(
      'switchVersion',
      switchDestinationVersionSchema,
      props,
      async (validatedProps) => {
        const { destination, contract, mapping } = await this.readWithContract(
          validatedProps.projectId,
          validatedProps.id,
          true
        );
        const waiting = destination.waiting;
        // readWithContract refused a Destination with nothing waiting already,
        // so this only narrows `waiting`
        if (waiting === null) {
          throw CoreError.preconditionFailed(
            `No version of its Contract waits beside the one Destination "${destination.id}" uses`
          );
        }

        const issues = await this.projectIssues(validatedProps.projectId, {
          destination,
          contract,
          mapping,
        });
        if (issues.length > 0) {
          return { outcome: 'kept' as const, issues, destination };
        }

        return {
          outcome: 'switched' as const,
          issues,
          destination: await this.write(validatedProps.projectId, {
            ...destination,
            contract: { ...destination.contract, version: waiting.version },
            mapping: waiting.mapping,
            waiting: null,
          }),
        };
      }
    );
  }

  /**
   * What a Mapping the Project has not saved yet leaves the Contract
   * without, so an app checks the Mapping an editor is building before it
   * saves it. No Entry is read.
   *
   * Empty when the Mapping fills every Collection and required field of the
   * Contract from something that fits. Throws `BadRequest` naming every row
   * the Contract does not hold, on the `cause`, and `PreconditionFailed` for
   * `isWaitingVersion` while no version waits.
   *
   * @see ../../docs/destinations.md
   */
  public async checkMapping(
    props: CheckMappingProps
  ): Promise<DestinationMappingIssue[]> {
    return this.validated(
      'checkMapping',
      checkMappingSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('checkMapping', validatedProps.projectId);
        const { destination, contract } = await this.readWithContract(
          validatedProps.projectId,
          validatedProps.id,
          validatedProps.isWaitingVersion
        );
        await this.assertMappingsAreOfContract(
          validatedProps.projectId,
          destination,
          [
            {
              mapping: validatedProps.mapping,
              isWaitingVersion: validatedProps.isWaitingVersion === true,
            },
          ]
        );

        return mappingIssuesOf({
          destinationId: destination.id,
          contract,
          mapping: validatedProps.mapping,
          collections: await this.readCollections(validatedProps.projectId),
          languages: await this.readProjectLanguages(validatedProps.projectId),
        });
      }
    );
  }

  /**
   * The Values one Entry of the Project gives one Collection of the
   * Contract, keyed by its own field slugs, which is what a site reads.
   *
   * Every way of filling a field is applied, so a fixed Value, joined
   * fields and matched options read as they do in a build, whether or not
   * the website takes the Entry. A `mapping` is read in place of the one
   * the Project has saved, and nothing of it is saved, which is what an
   * editor building a Mapping sees. Throws `NotFound` for a Collection or
   * Entry that is not there, `PreconditionFailed` for one nothing fills,
   * and `BadRequest` for a `mapping` the Contract does not hold.
   *
   * @see ../../docs/destinations.md
   */
  public async values(
    props: DestinationValuesProps
  ): Promise<Record<string, Value>> {
    return this.validated(
      'values',
      destinationValuesSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens('values', validatedProps.projectId);
        const {
          destination,
          contract,
          mapping: saved,
        } = await this.readWithContract(
          validatedProps.projectId,
          validatedProps.id,
          validatedProps.isWaitingVersion
        );
        if (validatedProps.mapping !== undefined) {
          await this.assertMappingsAreOfContract(
            validatedProps.projectId,
            destination,
            [
              {
                mapping: validatedProps.mapping,
                isWaitingVersion: validatedProps.isWaitingVersion === true,
              },
            ]
          );
        }
        const mapping = validatedProps.mapping ?? saved;
        const contractCollection = contractCollectionOf(
          contract,
          validatedProps.contractCollectionId
        );
        const collectionMapping = mapping.collections[contractCollection.id];
        if (collectionMapping === undefined) {
          throw CoreError.preconditionFailed(
            `No Collection of the Project fills "${contractCollection.slug.plural}" of the Contract, so there is no Entry to read it from`
          );
        }
        const collection = await this.jsonFileService.read(
          this.pathTo.collectionFile(
            validatedProps.projectId,
            collectionMapping.from.collectionId
          ),
          collectionFileSchema
        );
        const entry = await this.jsonFileService.read(
          this.pathTo.entryFile(
            validatedProps.projectId,
            collection.id,
            validatedProps.entryId
          ),
          entryFileSchema
        );

        return contractValuesOf({
          contract,
          mapping,
          contractCollectionId: contractCollection.id,
          collection,
          entry,
          languages: await this.readProjectLanguages(validatedProps.projectId),
          entryTakers: await this.readEntryTakers({
            projectId: validatedProps.projectId,
            mapping,
            collections: await this.readCollections(validatedProps.projectId),
            among: entryReferencesOf(entry),
          }),
        });
      }
    );
  }

  /**
   * The Collections this website created from its theme, in the order they
   * were created, so an app shows them under the website they belong to.
   *
   * A Collection deleted since is left out rather than reported, because a
   * Collection the Project no longer holds is one the Mapping no longer
   * fills anything from, which the check reports.
   */
  public async createdCollections(
    props: CreatedCollectionsProps
  ): Promise<Collection[]> {
    return this.validated(
      'createdCollections',
      createdCollectionsSchema,
      props,
      async (validatedProps) => {
        await this.assertProjectOpens(
          'createdCollections',
          validatedProps.projectId
        );
        const destination = await this.read({
          projectId: validatedProps.projectId,
          id: validatedProps.id,
        });
        const created: Collection[] = [];
        for (const id of destination.createdFromTheme.collectionIds) {
          const collection = await this.collectionService
            .read({ projectId: validatedProps.projectId, id })
            .catch(notFoundAsUndefined);
          if (collection !== undefined) {
            created.push(collection);
          }
        }
        return created;
      }
    );
  }

  /**
   * Creates and commits the Collection one Collection of the Contract needs
   * from the theme, the Components it needs and the Mapping filled with it.
   *
   * Throws `Conflict` for a Collection of the Project under that slug, a
   * Component under one of the theme's and a Collection of the Contract
   * something already fills, and `PreconditionFailed` for a Collection its
   * fields point at that nothing fills, or a Collection or Component of the
   * Project that does not read. Nothing is written then.
   *
   * @see ../../docs/destinations.md
   */
  public async createCollection(
    props: CreateFromContractProps
  ): Promise<Destination> {
    this.assertNotReadOnly('createCollection');
    const { projectId } = this.parseOrThrow(
      'createCollection',
      projectScopeSchema,
      props,
      createFromContractSchema
    );
    await this.assertNotProvisioned('createCollection', projectId);
    await this.assertProjectOpens('createCollection', projectId);
    await this.assertOnDraft('createCollection', projectId);

    return this.mutating(
      'createCollection',
      createFromContractSchema,
      props,
      async (validatedProps) => {
        const { destination, contract, mapping } = await this.readWithContract(
          validatedProps.projectId,
          validatedProps.id,
          validatedProps.isWaitingVersion
        );
        const contractCollection = contractCollectionOf(
          contract,
          validatedProps.contractCollectionId
        );
        const named = `"${contractCollection.slug.plural}" of the Contract`;
        const filled = mapping.collections[contractCollection.id];
        if (filled !== undefined) {
          throw CoreError.conflict(
            `The Collection ${named} is filled from the Collection "${filled.from.collectionId}" of the Project. Replace the Mapping to fill it from another one.`
          );
        }
        const clashing = await this.collectionService
          .resolveCollectionId({
            projectId: validatedProps.projectId,
            idOrSlug: contractCollection.slug.plural,
          })
          .catch(notFoundAsUndefined);
        if (clashing !== undefined) {
          throw CoreError.conflict(
            `The Project holds the Collection "${clashing}" under the slug "${contractCollection.slug.plural}" already. Fill ${named} from it, or rename one of the two.`
          );
        }
        const collectionIds = sourceCollectionIds(mapping);
        const plan = await this.planComponents({
          projectId: validatedProps.projectId,
          destination,
          contract,
          fieldDefinitions: contractCollection.fieldDefinitions,
        });
        // The create claims a Collection slug, and a Component slug for
        // every Component of the plan, so a Collection or Component of the
        // Project that does not read holds one it cannot be kept off. One
        // refusal names them all, before the first write
        const unreadable = [
          ...(
            await this.collectionService.list({
              projectId: validatedProps.projectId,
              limit: 0,
            })
          ).unreadable,
        ];
        const kinds = ['Collections'];
        if (plan.toCreate.length > 0) {
          unreadable.push(
            ...(
              await this.componentService.list({
                projectId: validatedProps.projectId,
                limit: 0,
              })
            ).unreadable
          );
          kinds.push('Components');
        }
        refuseUnreadable(
          unreadable,
          `${kinds.join(' and ')} of Project "${validatedProps.projectId}"`
        );
        // A field pointing at the Collection being created is filled by it
        // the moment it exists, which is the one reference nothing fills
        // beforehand. Everything else is refused here, before a Component
        // or the Collection itself is written
        this.assertReferencesAreFilled({
          named: `The Collection ${named}`,
          fieldDefinitions: contractCollection.fieldDefinitions,
          collectionIds,
          plan,
          itself: contractCollection.id,
        });
        for (const component of plan.toCreate) {
          this.assertReferencesAreFilled({
            named: `The Component "${component.slug}" of the Contract`,
            fieldDefinitions: component.fieldDefinitions,
            collectionIds,
            plan,
            itself: contractCollection.id,
          });
        }

        // A create from the theme is all or nothing: the Components, the
        // Collection, what points at it and the Mapping filled from it are
        // undone together, so a failure anywhere in them leaves nothing a
        // call made again meets under the theme's slug
        return this.undoneOnFailure(validatedProps.projectId, async () => {
          const components = await this.createComponents({
            projectId: validatedProps.projectId,
            destination,
            plan,
            collectionIds,
          });
          const fields = fieldDefinitionsFromContract({
            fieldDefinitions: contractCollection.fieldDefinitions,
            collectionIds,
            componentIds: components.of,
          });
          // The Contract's own title field definition, as the Project's own.
          // It is one of the Contract Collection's definitions, which the
          // Contract would not parse without, so the translation holds it
          const entryTitleFieldDefinitionId = fields.fieldDefinitionIds.get(
            contractCollection.entryTitleFieldDefinitionId
          );
          if (entryTitleFieldDefinitionId === undefined) {
            throw CoreError.internal(
              `The Collection ${named} names the field definition "${contractCollection.entryTitleFieldDefinitionId}" as the one titling its Entries, which it does not hold`
            );
          }
          const created = await this.collectionService.create({
            projectId: validatedProps.projectId,
            name: contractCollection.name,
            slug: contractCollection.slug,
            description: contractCollection.description,
            icon: contractCollection.icon,
            holdsOneEntry: contractCollection.holdsOneEntry,
            fieldDefinitions: fields.fieldDefinitions,
            entryTitleFieldDefinitionId,
          });
          const itself = selfReferencingIds(
            contractCollection.fieldDefinitions,
            contractCollection.id,
            fields.fieldDefinitionIds
          );
          if (itself.size > 0) {
            await this.collectionService.update({
              ...collectionUpdateProps(validatedProps.projectId, created),
              fieldDefinitions: withSelfReferences(
                created.fieldDefinitions,
                itself,
                created.id
              ),
            });
          }
          await this.pointComponentsAtCollection({
            projectId: validatedProps.projectId,
            written: plan.toCreate,
            of: components.of,
            contractCollectionId: contractCollection.id,
            collectionId: created.id,
          });

          return this.writeWithMapping({
            projectId: validatedProps.projectId,
            destination: components.destination,
            isWaitingVersion: validatedProps.isWaitingVersion === true,
            mapping: {
              collections: {
                ...mapping.collections,
                [contractCollection.id]: {
                  from: { collectionId: created.id, where: [] },
                  fields: Object.fromEntries(
                    [...fields.fieldDefinitionIds].map(([contractId, own]) => [
                      contractId,
                      { fill: 'field' as const, fieldDefinitionId: own },
                    ])
                  ),
                },
              },
            },
            createdFromTheme: {
              ...components.destination.createdFromTheme,
              collectionIds: [
                ...components.destination.createdFromTheme.collectionIds,
                created.id,
              ],
            },
          });
        });
      }
    );
  }

  /**
   * Adds and commits the field definition one field of the Contract needs
   * to the Collection of the Project filling it, and fills the Mapping.
   *
   * Throws `PreconditionFailed` while nothing fills that Collection of the
   * Contract, or while a Component it creates does not read, `Conflict` for
   * a field something already fills or a field definition under that slug,
   * and whatever a field definition change throws until `resolutions`
   * carries the Value of a required field.
   *
   * @see ../../docs/destinations.md
   */
  public async createFieldDefinition(
    props: CreateContractFieldProps
  ): Promise<Destination> {
    this.assertNotReadOnly('createFieldDefinition');
    const { projectId } = this.parseOrThrow(
      'createFieldDefinition',
      projectScopeSchema,
      props,
      createContractFieldSchema
    );
    await this.assertNotProvisioned('createFieldDefinition', projectId);
    await this.assertProjectOpens('createFieldDefinition', projectId);
    await this.assertOnDraft('createFieldDefinition', projectId);

    return this.mutating(
      'createFieldDefinition',
      createContractFieldSchema,
      props,
      async (validatedProps) => {
        const { destination, contract, mapping } = await this.readWithContract(
          validatedProps.projectId,
          validatedProps.id,
          validatedProps.isWaitingVersion
        );
        const contractCollection = contractCollectionOf(
          contract,
          validatedProps.contractCollectionId
        );
        const contractField = flattenFieldDefinitions(
          contractCollection.fieldDefinitions
        ).find(({ id }) => id === validatedProps.contractFieldDefinitionId);
        if (contractField === undefined) {
          throw CoreError.notFound(
            `The Collection "${contractCollection.slug.plural}" of the Contract has no field "${validatedProps.contractFieldDefinitionId}"`
          );
        }
        const named = `"${contractField.slug}" of "${contractCollection.slug.plural}"`;
        const collectionMapping = mapping.collections[contractCollection.id];
        if (collectionMapping === undefined) {
          throw CoreError.preconditionFailed(
            `No Collection of the Project fills "${contractCollection.slug.plural}" of the Contract, so there is nothing to add the field ${named} to. Fill it, or create it from the theme.`
          );
        }
        const filled = collectionMapping.fields[contractField.id];
        if (filled !== undefined) {
          throw CoreError.conflict(
            `The field ${named} is filled already. Replace the Mapping to fill it from another field.`
          );
        }
        const collection = await this.collectionService.read({
          projectId: validatedProps.projectId,
          id: collectionMapping.from.collectionId,
        });
        const clashing = flattenFieldDefinitions(
          collection.fieldDefinitions
        ).find(({ slug }) => slug === contractField.slug);
        if (clashing !== undefined) {
          // The Collection of the Project is named by id, never by the slug
          // an editor typed, which the service boundary logs. A field slug
          // names a position in the content model and stays. See
          // contributing/logging.md
          throw CoreError.conflict(
            `The Collection "${collection.id}" of the Project holds the field "${clashing.slug}" already. Fill the field ${named} from it, or rename one of the two.`
          );
        }
        const collectionIds = sourceCollectionIds(mapping);
        const fieldDefinitionIds = sourceFieldDefinitionIds(collectionMapping);
        const plan = await this.planComponents({
          projectId: validatedProps.projectId,
          destination,
          contract,
          fieldDefinitions: [contractField],
        });
        // Before a Component or the field itself is written
        this.assertReferencesAreFilled({
          named: `The field ${named}`,
          fieldDefinitions: [contractField],
          collectionIds,
          plan,
          fieldDefinitionIds,
        });
        for (const component of plan.toCreate) {
          this.assertReferencesAreFilled({
            named: `The Component "${component.slug}" of the Contract`,
            fieldDefinitions: component.fieldDefinitions,
            collectionIds,
            plan,
          });
        }

        const components = await this.createComponents({
          projectId: validatedProps.projectId,
          destination,
          plan,
          collectionIds,
        });
        const fields = fieldDefinitionsFromContract({
          fieldDefinitions: [contractField],
          collectionIds,
          componentIds: components.of,
          fieldDefinitionIds,
        });
        const own = fields.fieldDefinitionIds.get(contractField.id);
        if (own === undefined) {
          throw CoreError.internal(
            `The field ${named} was not created, so the Mapping was left as it is`
          );
        }

        await this.collectionService.update({
          ...collectionUpdateProps(validatedProps.projectId, collection),
          fieldDefinitions: [
            ...collection.fieldDefinitions,
            ...fields.fieldDefinitions,
          ],
          ...(validatedProps.resolutions === undefined
            ? {}
            : { resolutions: validatedProps.resolutions }),
        });

        return this.writeWithMapping({
          projectId: validatedProps.projectId,
          destination: components.destination,
          isWaitingVersion: validatedProps.isWaitingVersion === true,
          mapping: {
            collections: {
              ...mapping.collections,
              [contractCollection.id]: {
                ...collectionMapping,
                fields: {
                  ...collectionMapping.fields,
                  [contractField.id]: {
                    fill: 'field',
                    fieldDefinitionId: own,
                  },
                },
              },
            },
          },
        });
      }
    );
  }

  /**
   * What the Destination cannot take about the whole Project, through the
   * Contract and Mapping given, so one check serves the version in use and
   * the one that waits.
   */
  private async projectIssues(
    projectId: Uuid,
    through: {
      destination: DestinationFile;
      contract: ContractCopy;
      mapping: Mapping;
    }
  ): Promise<DestinationIssue[]> {
    const languages = await this.readProjectLanguages(projectId);
    const collections = await this.readCollections(projectId);
    const issues: DestinationIssue[] = mappingIssuesOf({
      destinationId: through.destination.id,
      contract: through.contract,
      mapping: through.mapping,
      collections,
      languages,
    });
    const takers = await this.readEntryTakers({
      projectId,
      mapping: through.mapping,
      collections,
    });

    const collectionIds = new Set(
      Object.values(through.mapping.collections).map((collection) => {
        return collection.from.collectionId;
      })
    );
    // Over what the Project holds rather than over what the Mapping names,
    // because a Mapping naming a Collection the Project dropped is reported
    // above rather than skipped here
    for (const collection of collections.filter((one) => {
      return collectionIds.has(one.id);
    })) {
      const collectionId = collection.id;
      const entryReferences = await this.listReferences(
        objectTypeSchema.enum.entry,
        projectId,
        collectionId
      );
      for (const entryReference of entryReferences) {
        const entry = await this.jsonFileService.read(
          this.pathTo.entryFile(projectId, collectionId, entryReference.id),
          entryFileSchema
        );
        issues.push(
          ...entryIssuesOf({
            destinationId: through.destination.id,
            contract: through.contract,
            mapping: through.mapping,
            collection,
            entry,
            languages,
            entryTakers: takers,
          })
        );
      }
    }

    return issues;
  }

  /**
   * Runs a step that commits more than once and, when it throws, moves the
   * Project back to the commit the step started on, because
   * `withGitRollback` resets to `HEAD`, which those commits are already in.
   * A step of a create from a theme that does not finish then leaves no
   * Collection and no Component for the next call to refuse on. A failure
   * of the reset itself is logged and swallowed.
   *
   * @see ../../contributing/error-handling-internals.md
   */
  private async undoneOnFailure<T>(
    projectId: Uuid,
    step: () => Promise<T>
  ): Promise<T> {
    const projectPath = this.pathTo.project(projectId);
    const started = await this.gitService.revParse(projectPath, 'HEAD');
    try {
      return await step();
    } catch (error) {
      try {
        if ((await this.gitService.revParse(projectPath, 'HEAD')) !== started) {
          await this.gitService.reset(projectPath, 'hard', started);
        }
      } catch (undoing) {
        this.logService.error({
          source: 'core',
          message: `Failed to undo a half written create from a theme, manual git reset may be needed: ${undoing instanceof Error ? undoing.message : String(undoing)}`,
          meta: {
            'elek.project.id': projectId,
            'exception.message':
              undoing instanceof Error ? undoing.message : String(undoing),
          },
        });
      }
      throw error;
    }
  }

  /** Writes a changed Destination file, stamps `updated` and commits */
  private async write(
    projectId: Uuid,
    destination: DestinationFile
  ): Promise<Destination> {
    const projectPath = this.pathTo.project(projectId);
    const destinationFilePath = this.pathTo.destinationFile(
      projectId,
      destination.id
    );
    const destinationFile: DestinationFile = {
      ...destination,
      updated: datetime(),
    };

    await this.withGitRollback(projectPath, async () => {
      await this.jsonFileService.update(
        destinationFile,
        destinationFilePath,
        destinationFileSchema
      );
      await this.gitService.add(projectPath, [destinationFilePath]);
      await this.gitService.commit(projectPath, {
        method: 'update',
        reference: { objectType: 'destination', id: destination.id },
      });
    });

    return this.toDestination(destinationFile);
  }

  /**
   * Keeps a theme's Contract in the Project and commits: `contract.json` once
   * per origin, and the copy of the given version beside it. An origin the
   * Project already keeps comes back as it is, with the copy added when it is
   * new, so a second website on one theme shares it. The name follows the
   * Contract read at the origin, and a copy is never rewritten.
   *
   * Both callers read the origin with `readFromTheme()` first, which refuses
   * an address Core does not accept, so none is written into the Project.
   * Throws `PreconditionFailed` while a Contract the Project keeps cannot be
   * read, because it may be the one of this origin.
   */
  private async keepContract(props: ContractToKeep): Promise<KeptContract> {
    const { projectId, origin, contract, commit } = props;
    // The record of the origin, which is the first of them while a pull has
    // landed a second one. Moving a Contract names every one instead
    const [kept] = keptAtOrigin({
      projectId,
      kept: await this.contractService.list({ projectId, limit: 0 }),
      origin,
    });
    const hasVersion = kept?.versions.includes(contract.version) === true;
    const isNameChanged = kept !== undefined && kept.name !== contract.name;
    if (kept !== undefined && hasVersion && isNameChanged === false) {
      return kept;
    }

    const id = kept?.id ?? uuid();
    const versionFilePath = this.pathTo.contractVersionFile(
      projectId,
      id,
      contract.version
    );
    const versionFile: ContractVersionFile = {
      version: contract.version,
      commit,
      contract,
    };

    if (kept === undefined) {
      await this.createObjectFile(
        projectId,
        {
          objectType: 'contract',
          file: {
            objectType: 'contract',
            id,
            created: datetime(),
            updated: null,
            name: contract.name,
            origin,
          },
        },
        [
          {
            file: versionFile,
            path: versionFilePath,
            schema: contractVersionFileSchema,
          },
        ]
      );
      return this.contractService.read({ projectId, id });
    }

    const projectPath = this.pathTo.project(projectId);
    const contractFilePath = this.pathTo.contractFile(projectId, id);
    // Only what this call creates. A rollback removes it before it resets,
    // so a file that was already there must not be in the list: a reset
    // that fails too would leave it gone
    const created = hasVersion ? [] : [versionFilePath];
    await this.withGitRollback(
      projectPath,
      async () => {
        const written: string[] = [];
        if (isNameChanged) {
          const contractFile: ContractFile = {
            ...withoutVersions(kept),
            name: contract.name,
            updated: datetime(),
          };
          await this.jsonFileService.update(
            contractFile,
            contractFilePath,
            contractFileSchema
          );
          written.push(contractFilePath);
        }
        if (hasVersion === false) {
          await this.jsonFileService.create(
            versionFile,
            versionFilePath,
            contractVersionFileSchema
          );
          written.push(versionFilePath);
        }
        await this.gitService.add(projectPath, written);
        await this.gitService.commit(projectPath, {
          method: 'update',
          reference: { objectType: 'contract', id },
        });
      },
      created
    );

    return this.contractService.read({ projectId, id });
  }

  /**
   * A Destination with the Contract copy and the Mapping of the version it
   * uses, or of the version that waits beside it.
   *
   * Throws `PreconditionFailed` for the waiting version while none waits,
   * because there is nothing to read it against.
   */
  private async readWithContract(
    projectId: Uuid,
    id: Uuid,
    isWaitingVersion = false
  ): Promise<{
    destination: DestinationFile;
    contract: ContractCopy;
    mapping: Mapping;
  }> {
    const destination = await this.read({ projectId, id });
    const waiting = destination.waiting;
    if (isWaitingVersion && waiting === null) {
      throw CoreError.preconditionFailed(
        `No version of its Contract waits beside the one Destination "${id}" uses`
      );
    }
    const through =
      isWaitingVersion && waiting !== null
        ? { version: waiting.version, mapping: waiting.mapping }
        : {
            version: destination.contract.version,
            mapping: destination.mapping,
          };
    const version = await this.contractService.readVersion({
      projectId,
      id: destination.contract.id,
      version: through.version,
    });
    return {
      destination,
      contract: version.contract,
      mapping: through.mapping,
    };
  }

  /**
   * Throws `Conflict` naming the Destination that already carries the name,
   * because a person picks a website by its own name.
   */
  private async assertNameIsFree(
    projectId: Uuid,
    name: string,
    exceptId?: Uuid
  ): Promise<void> {
    const ids = await this.destinationIds(projectId);
    for (const id of ids) {
      if (id === exceptId) {
        continue;
      }
      const destination = await this.read({ projectId, id }).catch(
        () => undefined
      );
      if (destination?.name === name) {
        throw CoreError.conflict(
          `The name is already in use by Destination "${id}"`
        );
      }
    }
  }

  /** The ids of the Project's Destination folders */
  private async destinationIds(projectId: Uuid): Promise<Uuid[]> {
    const references = await this.listReferences(
      objectTypeSchema.enum.destination,
      projectId
    );
    return references.map(({ id }) => id);
  }

  /**
   * Which Collections of the Contract take each Entry of the Project, by id,
   * among the ones named or every Entry of the Collections it takes a part of.
   *
   * Reads the Entry files of a Collection the Mapping reads through a
   * condition and weighs them with `entryTakers`, which a site's build reads
   * through as well. An Entry that is gone is left out, which a reference
   * pointing at it is reported for elsewhere.
   */
  private async readEntryTakers(props: {
    projectId: Uuid;
    mapping: Mapping;
    collections: readonly CollectionFile[];
    among?: ReadonlyArray<{ collectionId: Uuid; id: Uuid }>;
  }): Promise<Map<Uuid, Uuid[]>> {
    const byId = new Map(props.collections.map((one) => [one.id, one]));
    return entryTakers({
      mapping: props.mapping,
      read: async (collectionId) => {
        const collection = byId.get(collectionId);
        if (collection === undefined) {
          return null;
        }
        const ids =
          props.among === undefined
            ? (
                await this.listReferences(
                  objectTypeSchema.enum.entry,
                  props.projectId,
                  collectionId
                )
              ).map(({ id }) => id)
            : props.among
                .filter((one) => one.collectionId === collectionId)
                .map(({ id }) => id);
        const entries: EntryFile[] = [];
        for (const id of ids) {
          const entry = await this.jsonFileService
            .read(
              this.pathTo.entryFile(props.projectId, collectionId, id),
              entryFileSchema
            )
            .catch(notFoundAsUndefined);
          if (entry !== undefined) {
            entries.push(entry);
          }
        }
        return { collection, entries };
      },
    });
  }

  /**
   * Throws `PreconditionFailed` naming the version that waits when keeping
   * another one would replace it while `replacing` does not name it exactly,
   * because the replacement drops its Mapping's rows for what only it held.
   * A `replacing` while nothing waits is refused too, so a stale one is heard.
   */
  private assertReplacesWhatWaits(
    destination: DestinationFile,
    version: string,
    replacing: string | undefined
  ): void {
    const waiting = destination.waiting?.version;
    if (waiting === undefined) {
      if (replacing !== undefined) {
        throw CoreError.preconditionFailed(
          `No version waits beside version "${destination.contract.version}", which Destination "${destination.id}" uses, so there is no version "${replacing}" to replace. Keep the version without naming one to replace.`
        );
      }
      return;
    }
    if (waiting === version || replacing === waiting) {
      return;
    }
    throw CoreError.preconditionFailed(
      `Version "${waiting}" waits beside version "${destination.contract.version}", which Destination "${destination.id}" uses. Keeping version "${version}" replaces it and its Mapping, so name version "${waiting}" as the one it replaces.`
    );
  }

  /**
   * Throws one `BadRequest` naming every row of the Mappings given that is
   * keyed by a Collection the Contract at its version does not hold, or by a
   * field that Collection does not hold, because such a row fills nothing and
   * no check reads it. The rows are on the `cause` in the shape a sync's
   * refusal carries. What the Contract holds and a Mapping leaves out is
   * saved as it is, so an editor maps in steps.
   */
  private async assertMappingsAreOfContract(
    projectId: Uuid,
    destination: DestinationFile,
    mappings: Array<{ mapping: Mapping; isWaitingVersion: boolean }>
  ): Promise<void> {
    const rows: Array<{
      destinationId: Uuid;
      version: string;
      contractCollectionId: Uuid;
      contractFieldDefinitionId?: Uuid;
    }> = [];
    for (const { mapping, isWaitingVersion } of mappings) {
      const version = isWaitingVersion
        ? destination.waiting?.version
        : destination.contract.version;
      if (version === undefined) {
        continue;
      }
      const kept = await this.contractService.readVersion({
        projectId,
        id: destination.contract.id,
        version,
      });
      for (const row of rowsNotOfContract(kept.contract, mapping)) {
        rows.push({ destinationId: destination.id, version, ...row });
      }
    }
    if (rows.length === 0) {
      return;
    }
    const named = rows.map((row) => {
      const field =
        row.contractFieldDefinitionId === undefined
          ? ''
          : `the field "${row.contractFieldDefinitionId}" of `;
      return `${field}the Collection "${row.contractCollectionId}" at version ${row.version}`;
    });
    throw CoreError.badRequest(
      `The Mapping of Destination "${destination.id}" fills what the Contract does not hold: ${named.join(', ')}. Key every Collection of a Mapping by the Contract's own Collection id, and every field by the Contract's own field definition id.`,
      rows
    );
  }

  /**
   * Which Component of the Project each Component of the Contract the given
   * field definitions need is, and which of them are not there yet,
   * dependencies first.
   *
   * A Component this website created from its theme before is one of them,
   * so creating a second Collection needing it works. One the Project holds
   * under the same slug and this website did not create throws `Conflict`,
   * because those are two sets of fields under one slug. A Component the
   * Contract does not hold, and Components pointing at each other, throw
   * `BadRequest`. Nothing is written.
   */
  private async planComponents(props: {
    projectId: Uuid;
    destination: DestinationFile;
    contract: ContractCopy;
    fieldDefinitions: readonly FieldDefinitionOrGroup[];
  }): Promise<{ held: Map<Uuid, Uuid>; toCreate: ComponentFile[] }> {
    const needed = contractComponentsNeeded({
      fieldDefinitions: props.fieldDefinitions,
      contract: props.contract,
    });
    if (needed.unfilled.length > 0) {
      throw CoreError.badRequest(
        `The Contract at version ${props.contract.version} names ${unfilledMessage(needed.unfilled)}, so nothing can be created from it`
      );
    }
    if (needed.cyclic.length > 0) {
      throw CoreError.badRequest(
        `The Contract at version ${props.contract.version} holds the Component "${needed.cyclic.join('", "')}" in a ring of Components pointing at each other, so nothing can be created from it`
      );
    }
    const held = new Map<Uuid, Uuid>();
    const toCreate: ComponentFile[] = [];
    for (const component of needed.components) {
      const own = await this.componentService
        .resolveComponentId({
          projectId: props.projectId,
          idOrSlug: component.slug,
        })
        .catch(notFoundAsUndefined);
      if (own === undefined) {
        toCreate.push(component);
        continue;
      }
      if (
        props.destination.createdFromTheme.componentIds.includes(own) === false
      ) {
        throw CoreError.conflict(
          `The Project holds the Component "${own}" under the slug "${component.slug}" already, and this website did not create it from its theme. Rename one of the two.`
        );
      }
      held.set(component.id, own);
    }
    return { held, toCreate };
  }

  /**
   * Creates the Components of a plan, each after the ones its own fields
   * name, and answers which Component of the Project each one of the
   * Contract is now, beside the Destination as it now stands.
   *
   * Each Component and its record under `createdFromTheme` stand or fall
   * together, because whatever comes after them may refuse. A Component this
   * website created is used again, so recording it is what makes the retry
   * of a refused create work rather than meet its own Component as the
   * editor's own, and a record that does not land takes its Component with
   * it so that retry does not meet an unrecorded one either.
   */
  private async createComponents(props: {
    projectId: Uuid;
    destination: DestinationFile;
    plan: { held: Map<Uuid, Uuid>; toCreate: ComponentFile[] };
    collectionIds: ReadonlyMap<Uuid, Uuid>;
  }): Promise<{
    of: Map<Uuid, Uuid>;
    destination: DestinationFile;
  }> {
    const of = new Map<Uuid, Uuid>(props.plan.held);
    let destination = props.destination;
    for (const component of props.plan.toCreate) {
      const fields = fieldDefinitionsFromContract({
        fieldDefinitions: component.fieldDefinitions,
        collectionIds: props.collectionIds,
        componentIds: of,
      });
      const written = await this.undoneOnFailure(props.projectId, async () => {
        const own = await this.componentService.create({
          projectId: props.projectId,
          name: component.name,
          slug: component.slug,
          description: component.description,
          fieldDefinitions: fields.fieldDefinitions.flatMap((fieldOrGroup) => {
            return 'isGroup' in fieldOrGroup ? [] : [fieldOrGroup];
          }),
        });
        return {
          id: own.id,
          destination: await this.write(props.projectId, {
            ...destination,
            createdFromTheme: {
              ...destination.createdFromTheme,
              componentIds: [
                ...destination.createdFromTheme.componentIds,
                own.id,
              ],
            },
          }),
        };
      });
      of.set(component.id, written.id);
      destination = written.destination;
    }
    return { of, destination };
  }

  /**
   * Points the fields of the Components written for a Collection at it,
   * which is the one reference nothing could fill while they were written,
   * because the Collection had no id of its own yet.
   *
   * Only the Components this create wrote carry that reference empty, so
   * only those are read. A Component this website created from its theme
   * before was pointed at what the theme points it at when it was written.
   * The fields are found by the slug they were just written with, and one
   * already pointing at the Collection is left as it is.
   */
  private async pointComponentsAtCollection(props: {
    projectId: Uuid;
    written: readonly ComponentFile[];
    of: ReadonlyMap<Uuid, Uuid>;
    contractCollectionId: Uuid;
    collectionId: Uuid;
  }): Promise<void> {
    for (const one of props.written) {
      const own = props.of.get(one.id);
      if (own === undefined) {
        continue;
      }
      const slugs = new Set(
        selfReferencingFields(
          one.fieldDefinitions,
          props.contractCollectionId
        ).map((field) => field.slug)
      );
      if (slugs.size === 0) {
        continue;
      }
      const component = await this.componentService.read({
        projectId: props.projectId,
        id: own,
      });
      const ids = new Set(
        flattenFieldDefinitions([...component.fieldDefinitions])
          .filter((field) => {
            return (
              slugs.has(field.slug) &&
              'ofCollections' in field &&
              field.ofCollections.includes(props.collectionId) === false
            );
          })
          .map((field) => field.id)
      );
      if (ids.size === 0) {
        continue;
      }
      await this.componentService.update({
        projectId: props.projectId,
        id: component.id,
        name: component.name,
        slug: component.slug,
        description: component.description,
        fieldDefinitions: withSelfReferences(
          component.fieldDefinitions,
          ids,
          props.collectionId
        ).flatMap((fieldOrGroup) => {
          return 'isGroup' in fieldOrGroup ? [] : [fieldOrGroup];
        }),
      });
    }
  }

  /**
   * Throws `PreconditionFailed` naming everything the field definitions
   * point at that nothing of the Project fills, the Components of a plan
   * counted as filled, so a create refuses before it writes anything.
   *
   * `itself` is the Collection of the Contract being created, which its own
   * fields may point at, because it fills itself the moment it exists.
   */
  private assertReferencesAreFilled(props: {
    named: string;
    fieldDefinitions: readonly FieldDefinitionOrGroup[];
    collectionIds: ReadonlyMap<Uuid, Uuid>;
    plan: { held: Map<Uuid, Uuid>; toCreate: ComponentFile[] };
    fieldDefinitionIds?: ReadonlyMap<Uuid, Uuid>;
    itself?: Uuid;
  }): void {
    const planned = new Map<Uuid, Uuid>([
      ...props.plan.held,
      ...props.plan.toCreate.map((component): [Uuid, Uuid] => [
        component.id,
        uuid(),
      ]),
    ]);
    const unfilled = fieldDefinitionsFromContract({
      fieldDefinitions: props.fieldDefinitions,
      collectionIds: props.collectionIds,
      componentIds: planned,
      ...(props.fieldDefinitionIds === undefined
        ? {}
        : { fieldDefinitionIds: props.fieldDefinitionIds }),
    }).unfilled.filter((one) => {
      return one.objectType !== 'collection' || one.id !== props.itself;
    });
    if (unfilled.length > 0) {
      throw CoreError.preconditionFailed(
        `${props.named} points at ${unfilledMessage(unfilled)}. Fill it, or create it from the theme, first.`
      );
    }
  }

  /**
   * Writes a Destination with the Mapping of the version in use or of the
   * one that waits replaced, and what it created from its theme where that
   * grew, and commits.
   */
  private async writeWithMapping(props: {
    projectId: Uuid;
    destination: DestinationFile;
    mapping: Mapping;
    isWaitingVersion: boolean;
    createdFromTheme?: DestinationFile['createdFromTheme'];
  }): Promise<Destination> {
    const waiting = props.destination.waiting;
    return this.write(props.projectId, {
      ...props.destination,
      ...(props.isWaitingVersion && waiting !== null
        ? { waiting: { ...waiting, mapping: props.mapping } }
        : { mapping: props.mapping }),
      ...(props.createdFromTheme === undefined
        ? {}
        : { createdFromTheme: props.createdFromTheme }),
    });
  }

  /**
   * The one seam between the on-disk `DestinationFile` and the returned
   * `Destination`. Today it is a plain spread, because `Destination` is
   * `destinationFileSchema.openapi('Destination')` and the two shapes are
   * identical. It is kept for the point where they diverge.
   */
  private toDestination(destinationFile: DestinationFile): Destination {
    return {
      ...destinationFile,
    };
  }
}

/** A Contract read from a theme, to keep in the Project at its origin */
interface ContractToKeep {
  projectId: Uuid;
  origin: ContractOrigin;
  contract: Contract;
  /** The commit of the origin the Contract was read from */
  commit: string;
}

/**
 * The Collection of a Contract by its id. Throws `NotFound`, because a
 * Collection of the Contract nothing names is one no Mapping, Value or
 * create can be about.
 */
function contractCollectionOf(
  contract: ContractCopy,
  id: Uuid
): CollectionFile {
  const collection = contract.collections.find((candidate) => {
    return candidate.id === id;
  });
  if (collection === undefined) {
    throw CoreError.notFound(
      `The Contract at version ${contract.version} has no Collection "${id}"`
    );
  }
  return collection;
}

/** Which Collection of the Project fills each one of the Contract */
function sourceCollectionIds(mapping: Mapping): Map<Uuid, Uuid> {
  return new Map(
    Object.entries(mapping.collections).map(
      ([contractId, collectionMapping]) => {
        return [contractId, collectionMapping.from.collectionId];
      }
    )
  );
}

/**
 * Which field definition of the Project fills each field of the Contract,
 * for the Collection one entry of the Mapping is about. Only a field filled
 * from one field definition of its own is in there, because nothing else is
 * a field a created one could point at.
 */
function sourceFieldDefinitionIds(
  collectionMapping: CollectionMapping
): Map<Uuid, Uuid> {
  const ids = new Map<Uuid, Uuid>();
  for (const [contractId, fieldMapping] of Object.entries(
    collectionMapping.fields
  )) {
    if (fieldMapping.fill === 'field') {
      ids.set(contractId, fieldMapping.fieldDefinitionId);
    }
  }
  return ids;
}

/**
 * The field definitions of the Contract that point at the Collection of the
 * Contract being created, which is the one reference a create can only fill
 * once that Collection exists. Read for the Collection's own fields and for
 * those of every Component it needs.
 */
function selfReferencingFields(
  fieldDefinitions: readonly FieldDefinitionOrGroup[],
  contractCollectionId: Uuid
): FieldDefinition[] {
  return flattenFieldDefinitions([...fieldDefinitions]).filter((field) => {
    return (
      'ofCollections' in field &&
      field.ofCollections.includes(contractCollectionId)
    );
  });
}

/**
 * The field definitions of the Project, by id, that fill the ones of the
 * Contract pointing at the Collection being created.
 */
function selfReferencingIds(
  fieldDefinitions: readonly FieldDefinitionOrGroup[],
  contractCollectionId: Uuid,
  fieldDefinitionIds: ReadonlyMap<Uuid, Uuid>
): Set<Uuid> {
  return new Set(
    selfReferencingFields(fieldDefinitions, contractCollectionId).flatMap(
      (field) => {
        const own = fieldDefinitionIds.get(field.id);
        return own === undefined ? [] : [own];
      }
    )
  );
}

/**
 * The field definitions with the Collection added to the `ofCollections` of
 * every one of `ids`, which is how a Collection created from the theme comes
 * to point at itself.
 */
function withSelfReferences(
  fieldDefinitions: readonly FieldDefinitionOrGroup[],
  ids: ReadonlySet<Uuid>,
  collectionId: Uuid
): FieldDefinitionOrGroup[] {
  const one = (field: FieldDefinition): FieldDefinition => {
    if (ids.has(field.id) === false) {
      return field;
    }
    if (field.fieldType === 'entry' || field.fieldType === 'markdown') {
      return {
        ...field,
        ofCollections: [...field.ofCollections, collectionId],
      };
    }
    return field;
  };
  return fieldDefinitions.map((fieldOrGroup) => {
    return 'isGroup' in fieldOrGroup
      ? {
          ...fieldOrGroup,
          fieldDefinitions: fieldOrGroup.fieldDefinitions.map(one),
        }
      : one(fieldOrGroup);
  });
}

/** Every Entry of the Project one Entry's Values point at */
function entryReferencesOf(
  entry: EntryFile
): Array<{ collectionId: Uuid; id: Uuid }> {
  const references: Array<{ collectionId: Uuid; id: Uuid }> = [];
  for (const value of Object.values(entry.values)) {
    if (value.valueType !== 'reference') {
      continue;
    }
    for (const entries of Object.values(value.content)) {
      for (const reference of entries ?? []) {
        if (reference.objectType === 'entry') {
          references.push({
            collectionId: reference.collectionId,
            id: reference.id,
          });
        }
      }
    }
  }
  return references;
}

/**
 * Undefined for a `NotFound`, so a read of something that may be gone reads
 * as absent rather than failing. Anything else is thrown on.
 */
function notFoundAsUndefined(error: unknown): undefined {
  if (error instanceof CoreError && error.type === 'NotFound') {
    return undefined;
  }
  throw error;
}
