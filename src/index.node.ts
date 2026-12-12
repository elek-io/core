import Fs from 'fs-extra';
import * as packageJson from '../package.json' with { type: 'json' };
import { LocalApi } from './api/index.js';
import type { Version } from './schema/index.js';
import {
  constructorElekIoCoreSchema,
  type ConstructorElekIoCoreProps,
  type ElekIoCoreOptions,
} from './schema/index.js';
import {
  AccountService,
  AssetService,
  CacheService,
  CloudProjectService,
  CloudService,
  CollectionService,
  ComponentService,
  ContractService,
  DestinationService,
  EntryService,
  GitService,
  JsonFileService,
  OrganizationService,
  PlanService,
  ProjectService,
  ReferenceService,
  ReleaseService,
  ReportService,
  UserService,
} from './service/index.js';
import { LogService } from './service/LogService.js';
import { CloudClient } from './util/cloud.js';
import { GitCredentialRelay } from './util/gitCredentialRelay.js';
import {
  createPathTo,
  resolveCloudGitUrl,
  resolveCloudToken,
  resolveCloudUrl,
  resolveDataDir,
  resolveLogLevel,
  resolveReadOnly,
  resolveRemoteAccessToken,
  type PathTo,
} from './util/node.js';
import { CoreError } from './util/shared.js';
import { finishesWithin, TEARDOWN_BOUND_MS } from './util/teardown.js';

// Export all schemas and shared code that works inside node environments,
// including code that requires filesystem access / git integration etc.
export * from './schema/index.js';
export * from './util/shared.js';
// The `cause` an update throws, so a consumer can branch on it
export type * from './util/entryIssue.js';
// What a Destination cannot take, so a consumer can branch on it
export type * from './util/destinationIssue.js';
// What following a theme's new version left a website with
export type * from './util/destinationVersion.js';
// What a Release would change and what stops it, as `prepare()` answers it
export type * from './util/releasePreparation.js';
// Which of a theme's versions is a pre-release, so a consumer offering one
// reads it the way Core does rather than deriving the rule again
export { isPreReleaseVersion } from './util/theme.js';

/**
 * One step of `dispose()`, as a stall names it.
 *
 * `api` and `relay` each stop listening on their loopback port, `logger`
 * flushes what Core wrote and hands the process-level handlers back.
 */
export type DisposeStep = 'api' | 'relay' | 'logger';

/**
 * What Core calls each step of `dispose()` where a person reads it.
 *
 * A step is a value to branch on, so it is one lowercase word. Core's own
 * `warn` record spells it out through this map, and a host that shows a
 * stalled step has the same words to show.
 */
export const disposeStepNames: Record<DisposeStep, string> = {
  api: 'local API',
  relay: 'credential relay',
  logger: 'logger',
};

/**
 * One part of closing the logger, as a stall names it.
 *
 * `file` and `console` are the two transports Core writes through, each
 * ended before `logger`, winston itself, confirms the close. A part is in a
 * report because its own end never came.
 */
export type LogClosePart = 'file' | 'console' | 'logger';

/**
 * What Core calls each part of closing the logger where a person reads it.
 *
 * A part is a value to branch on, so it is one lowercase word. A host that
 * shows what a stalled close waited for has the same words to show.
 */
export const logClosePartNames: Record<LogClosePart, string> = {
  file: 'log file',
  console: 'console',
  logger: 'logger',
};

/**
 * What `core.logger.close()` reached, for a host that closes the logger on
 * its own.
 *
 * `waitingFor` is empty once winston confirmed the flush, and otherwise
 * holds the parts whose own end never came. `errors` carries each distinct
 * code a transport's error raised, else its name. All three are the close's
 * first result at its deadline, which every later call reads too.
 */
export interface LogCloseResult {
  isFinished: boolean;
  waitingFor: LogClosePart[];
  errors: string[];
}

/**
 * What `dispose()` gave up on, so a host can say so instead of guessing.
 *
 * `stalledSteps` is empty when every step finished, which is the ordinary
 * case. A stalled step also leaves a `warn` record behind, except the
 * logger, whose own stream has ended by the time it is known. `loggerStall`
 * carries what that record cannot, the parts of the close whose end never
 * came and the error codes its transports raised, and is null when the
 * logger closed.
 */
export interface DisposeResult {
  stalledSteps: DisposeStep[];
  loggerStall: Omit<LogCloseResult, 'isFinished'> | null;
}

/**
 * elek.io Core, the entry point every service hangs off.
 *
 * Constructing it resolves its own `ELEK_IO_` environment variables once,
 * never at import, creates `<dataDir>/projects` and empties `<dataDir>/tmp`
 * on disk, and registers process-level exception and rejection handlers
 * unless `log.hasProcessErrorHandlers` is false. An invalid option throws
 * `BadRequest` before the constructor reads the environment, and one
 * `BadRequest` then names every unusable `ELEK_IO_` value it read.
 *
 * @see ../docs/usage.md
 */
export default class ElekIoCore {
  public readonly coreVersion: Version;
  public readonly options: ElekIoCoreOptions;
  private readonly pathTo: PathTo;
  private readonly utilities: { pathTo: PathTo };
  private readonly logService: LogService;
  private readonly userService: UserService;
  private readonly gitService: GitService;
  private readonly jsonFileService: JsonFileService;
  private readonly cacheService: CacheService;
  private readonly assetService: AssetService;
  private readonly projectService: ProjectService;
  private readonly collectionService: CollectionService;
  private readonly componentService: ComponentService;
  private readonly contractService: ContractService;
  private readonly destinationService: DestinationService;
  private readonly entryService: EntryService;
  private readonly referenceService: ReferenceService;
  private readonly releaseService: ReleaseService;
  private readonly cloudClient: CloudClient;
  private readonly gitCredentialRelay: GitCredentialRelay;
  private readonly accountService: AccountService;
  private readonly reportService: ReportService;
  private readonly organizationService: OrganizationService;
  private readonly cloudProjectService: CloudProjectService;
  private readonly planService: PlanService;
  private readonly cloudService: CloudService;
  private readonly localApi: LocalApi;

  constructor(props?: ConstructorElekIoCoreProps) {
    this.coreVersion = packageJson.default.version;
    const parsedProps = constructorElekIoCoreSchema.safeParse(props);
    if (parsedProps.success === false) {
      throw CoreError.badRequest(parsedProps.error.message, parsedProps.error);
    }

    // Every environment value is resolved before the first refusal is
    // thrown, so an environment holding two unusable values names both
    // rather than only the first. The value beside each call stands in for
    // a refused one, which the throw below keeps out of this Core
    const refusals: string[] = [];
    const resolved = <T>(resolve: () => T, whenRefused: T): T => {
      try {
        return resolve();
      } catch (error) {
        if (error instanceof CoreError) {
          refusals.push(error.message);
          return whenRefused;
        }
        throw error;
      }
    };
    const logLevel = resolved(
      () => resolveLogLevel(parsedProps.data?.log?.level),
      'info'
    );
    const isReadOnly = resolved(
      () => resolveReadOnly(parsedProps.data?.isReadOnly),
      false
    );
    const cloudUrl = resolved(
      () => resolveCloudUrl(parsedProps.data?.cloud?.url),
      ''
    );
    const cloudGitUrl = resolved(
      () => resolveCloudGitUrl(parsedProps.data?.cloud?.gitUrl, cloudUrl),
      null
    );
    // The token is a credential Core may forget while it runs, so it stays
    // out of the options, which are configuration a host may log. Resolved
    // before the logger, which registers process handlers a throw would leak
    const cloudToken = resolved(
      () => resolveCloudToken(parsedProps.data?.cloud?.token),
      null
    );
    if (refusals.length > 0) {
      throw CoreError.badRequest(
        `elek.io Core cannot use its environment:\n${refusals
          .map((refusal) => `- ${refusal}`)
          .join('\n')}`
      );
    }
    this.options = {
      log: {
        level: logLevel,
        hasProcessErrorHandlers:
          parsedProps.data?.log?.hasProcessErrorHandlers ?? true,
        // Spread rather than assigned, so an undeclared host version stays
        // absent instead of being written as an explicit undefined
        ...(parsedProps.data?.log?.hostVersion === undefined
          ? {}
          : { hostVersion: parsedProps.data.log.hostVersion }),
      },
      cache: parsedProps.data?.cache ?? true,
      dataDir: resolveDataDir(parsedProps.data?.dataDir),
      cloud: {
        url: cloudUrl,
        gitUrl: cloudGitUrl,
      },
      isReadOnly,
    };
    const remoteToken = resolveRemoteAccessToken();
    this.pathTo = createPathTo(this.options.dataDir);
    this.utilities = { pathTo: this.pathTo };

    this.logService = new LogService(this.options, this.pathTo);
    this.cloudClient = new CloudClient(
      this.options.cloud.url,
      this.coreVersion,
      cloudToken,
      this.logService
    );
    this.gitCredentialRelay = new GitCredentialRelay({
      cloudGitUrl: this.options.cloud.gitUrl,
      remoteToken,
      cloudClient: this.cloudClient,
      logService: this.logService,
      pathTo: this.pathTo,
    });
    this.cacheService = new CacheService(this.options.cache);
    this.jsonFileService = new JsonFileService(
      this.options,
      this.pathTo,
      this.logService,
      this.cacheService
    );
    this.userService = new UserService(
      this.pathTo,
      this.logService,
      this.jsonFileService
    );
    this.gitService = new GitService(
      this.options,
      this.pathTo,
      this.logService,
      this.userService,
      this.cacheService,
      this.gitCredentialRelay
    );
    this.referenceService = new ReferenceService(
      this.coreVersion,
      this.options,
      this.pathTo,
      this.logService,
      this.gitService,
      this.jsonFileService,
      this.cacheService
    );
    this.collectionService = new CollectionService(
      this.coreVersion,
      this.options,
      this.pathTo,
      this.logService,
      this.jsonFileService,
      this.cacheService,
      this.gitService,
      this.referenceService
    );
    this.componentService = new ComponentService(
      this.coreVersion,
      this.options,
      this.pathTo,
      this.logService,
      this.jsonFileService,
      this.cacheService,
      this.gitService
    );
    this.entryService = new EntryService(
      this.coreVersion,
      this.options,
      this.pathTo,
      this.logService,
      this.jsonFileService,
      this.cacheService,
      this.gitService,
      this.collectionService,
      this.componentService,
      this.referenceService
    );
    this.assetService = new AssetService(
      this.coreVersion,
      this.options,
      this.pathTo,
      this.logService,
      this.jsonFileService,
      this.cacheService,
      this.gitService,
      this.referenceService
    );
    this.projectService = new ProjectService(
      this.coreVersion,
      this.options,
      this.pathTo,
      this.logService,
      this.jsonFileService,
      this.cacheService,
      this.gitService,
      this.assetService,
      this.collectionService,
      this.componentService,
      this.entryService,
      this.referenceService
    );
    // After the Project service, which an import creates its Project with
    this.contractService = new ContractService(
      this.coreVersion,
      this.options,
      this.pathTo,
      this.logService,
      this.gitService,
      this.jsonFileService,
      this.cacheService,
      this.projectService
    );
    this.destinationService = new DestinationService(
      this.coreVersion,
      this.options,
      this.pathTo,
      this.logService,
      this.gitService,
      this.jsonFileService,
      this.cacheService,
      this.contractService,
      this.collectionService,
      this.componentService
    );
    this.releaseService = new ReleaseService(
      this.coreVersion,
      this.options,
      this.pathTo,
      this.logService,
      this.gitService,
      this.jsonFileService,
      this.projectService,
      this.destinationService
    );
    this.reportService = new ReportService(
      this.coreVersion,
      this.options,
      this.pathTo,
      this.logService,
      this.cloudClient
    );
    this.accountService = new AccountService(
      this.options,
      this.pathTo,
      this.logService,
      this.cloudClient,
      this.userService
    );
    this.organizationService = new OrganizationService(
      this.options,
      this.pathTo,
      this.logService,
      this.cloudClient
    );
    this.cloudProjectService = new CloudProjectService(
      this.options,
      this.pathTo,
      this.logService,
      this.cloudClient
    );
    this.planService = new PlanService(
      this.options,
      this.pathTo,
      this.logService,
      this.cloudClient
    );
    this.cloudService = new CloudService(
      this.accountService,
      this.reportService,
      this.organizationService,
      this.cloudProjectService,
      this.planService
    );

    // Every cache that mirrors a working tree, cleared together whenever
    // git or Core changes one. See CacheService
    this.cacheService.register(() => this.jsonFileService.clearCache());
    this.cacheService.register(() => this.collectionService.clearSlugIndex());
    this.cacheService.register(() => this.componentService.clearSlugIndex());
    this.cacheService.register(() => this.assetService.clearSlugIndex());

    this.localApi = new LocalApi(
      this.logService,
      this.projectService,
      this.collectionService,
      this.componentService,
      this.entryService,
      this.assetService
    );

    this.logService.info({
      source: 'core',
      message: `Initializing elek.io Core ${this.coreVersion}`,
      meta: {
        'elek.options.log.level': this.options.log.level,
        'elek.options.log.has_process_error_handlers':
          this.options.log.hasProcessErrorHandlers,
        'elek.options.cache': this.options.cache,
        'elek.options.data_dir': this.options.dataDir,
        'elek.options.is_read_only': this.options.isReadOnly,
      },
    });
    if (this.options.cloud.gitUrl === null) {
      this.logService.warn({
        source: 'core',
        message:
          'Installs no credential helper for elek.io Cloud\'s git hosts, because the host of cloud.url carries no "api." label to derive them from. Set cloud.gitUrl or ELEK_IO_CLOUD_GIT_URL',
      });
    }

    Fs.mkdirpSync(this.pathTo.projects);
    Fs.mkdirpSync(this.pathTo.tmp);
    Fs.emptyDirSync(this.pathTo.tmp);
  }

  /**
   * The same `LogService` Core writes its own records through. Records land
   * in daily rotated JSONL files under `<dataDir>/logs`, each built from an
   * allowlist so nothing a User typed reaches a log file.
   *
   * `dispose()` closes it.
   */
  public get logger() {
    return this.logService;
  }

  /**
   * Utility / helper functions
   *
   * The exposed pathTo is rooted at this instances resolved dataDir
   */
  public get util() {
    return this.utilities;
  }

  /**
   * Shells out to real git through dugite, against a Project's repository on
   * disk. An escape hatch below the services rather than an alternative to
   * them.
   *
   * A mutating command throws `PreconditionFailed` in read-only mode, and
   * `Unauthorized` when no User is set, because a commit is authored with
   * that User.
   */
  public get git(): GitService {
    return this.gitService;
  }

  /**
   * The User currently working with Core, stored once per data directory in
   * `user.json` rather than per Project.
   *
   * It authors every commit, so it has to be set before any mutating call
   * unless Core runs read-only.
   */
  public get user(): UserService {
    return this.userService;
  }

  /**
   * Projects, each its own git repository under `<dataDir>/projects/<id>`.
   * `clone`, `provision`, `synchronize` and the `branches` calls live here
   * too, and every mutating call commits.
   *
   * @see ../docs/git-and-sync.md
   */
  public get projects(): ProjectService {
    return this.projectService;
  }

  /**
   * Assets, each two files: the binary and its `.json` metadata. Deleting one
   * an Entry still references throws `Conflict`.
   *
   * @see ../docs/asset-management.md
   */
  public get assets(): AssetService {
    return this.assetService;
  }

  /**
   * Collections, each carrying the field definitions every Entry inside it
   * has to follow. Editing them cascades into the existing Entries.
   *
   * @see ../docs/schema-changes.md
   */
  public get collections(): CollectionService {
    return this.collectionService;
  }

  /**
   * Components, reusable named groups of field definitions that Collections
   * reference, so a change here reaches every Collection using it.
   *
   * @see ../docs/concepts.md
   */
  public get components(): ComponentService {
    return this.componentService;
  }

  /**
   * Entries. Every write is validated against the Collection's field
   * definitions, its unique fields and its reference targets before anything
   * reaches disk, and a successful call commits.
   *
   * @see ../docs/references.md
   */
  public get entries(): EntryService {
    return this.entryService;
  }

  /**
   * Contracts, each stating what a theme needs as Collections and
   * Components. Export one from a Project, read one from a theme's git
   * address, and read the ones the Project keeps for its Destinations.
   *
   * @see ../docs/destinations.md
   */
  public get contracts(): ContractService {
    return this.contractService;
  }

  /**
   * Destinations, each one place a Project's content goes. Add a website
   * from its theme's git address, map the Project onto it, create what its
   * theme needs and the Project lacks, and ask what it cannot take.
   *
   * @see ../docs/destinations.md
   */
  public get destinations(): DestinationService {
    return this.destinationService;
  }

  /**
   * Scans Entry references (reverse delete gates, forward write and sync gates)
   */
  public get references(): ReferenceService {
    return this.referenceService;
  }

  /**
   * Releases. Diffs the `draft` branch against `main`, computes the
   * semver bump from what changed, and merges, leaving a tagged snapshot.
   *
   * @see ../docs/releases.md
   */
  public get releases(): ReleaseService {
    return this.releaseService;
  }

  /**
   * Everything Core does against elek.io Cloud: signing in to an account,
   * its organizations, their Projects and plans, and sending a bug report or
   * feedback
   */
  public get cloud(): CloudService {
    return this.cloudService;
  }

  /**
   * The local, read-only REST API over the Projects in this data directory.
   * Assembled with Core, but nothing listens until `start()`.
   *
   * @see ../docs/local-api.md
   */
  public get api(): LocalApi {
    return this.localApi;
  }

  /**
   * Stops the local API and the loopback listener git's credential helper
   * reaches, then closes the logger, removing the process-level exception
   * and rejection handlers.
   *
   * Every step is bounded, so one that never finishes costs seconds rather
   * than the whole shutdown, and `stalledSteps` names it. So does a `warn`
   * record, except the logger, which answers `loggerStall` instead. Safe to
   * call twice, and a later record is dropped rather than thrown.
   *
   * @see ../docs/usage.md
   */
  public async dispose(): Promise<DisposeResult> {
    const stalledSteps: DisposeStep[] = [];
    let loggerStall: DisposeResult['loggerStall'] = null;
    const bounded = async (step: DisposeStep, work: Promise<unknown>) => {
      if (await finishesWithin(work, TEARDOWN_BOUND_MS)) {
        return;
      }
      stalledSteps.push(step);
      this.logService.warn({
        source: 'core',
        message: `Gave up on the ${disposeStepNames[step]} after ${TEARDOWN_BOUND_MS}ms while disposing elek.io Core`,
        meta: {
          'elek.teardown.step': step,
          'elek.duration_ms': TEARDOWN_BOUND_MS,
        },
      });
    };

    await bounded('api', this.localApi.stop());
    await bounded('relay', this.gitCredentialRelay.close());
    // Logged before closing so the final line is flushed
    this.logService.info({ source: 'core', message: 'Disposing elek.io Core' });
    // The logger bounds its own flush and says which part of it never
    // finished, because the record that would name it cannot reach a stream
    // winston has ended. Bounded there rather than here, so there is one
    // bound on the step and the report comes from inside it
    const closed = await this.logService.close();
    if (closed.isFinished === false) {
      stalledSteps.push('logger');
      loggerStall = { waitingFor: closed.waitingFor, errors: closed.errors };
    }

    return { stalledSteps, loggerStall };
  }
}
