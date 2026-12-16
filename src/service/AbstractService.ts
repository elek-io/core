import Fs from 'fs-extra';
import { AsyncLocalStorage } from 'node:async_hooks';
import { ZodError, type ZodType } from 'zod';
import {
  upgradeableFileSchema,
  type ElekIoCoreOptions,
  type ServiceType,
  type Version,
} from '../schema/index.js';
import { compareCoreVersion, versionSkewError } from '../util/coreVersion.js';
import { isFileNotFound, type PathTo } from '../util/node.js';
import { CoreError } from '../util/shared.js';
import type { LogService } from './LogService.js';

/**
 * The service boundary every public method enters through. `validated()` and
 * `mutating()` parse the input, log any failure once with the service type
 * and the method as attributes, and normalize whatever the body throws into a
 * `CoreError`, which is what makes the promise in `docs/error-handling.md`
 * hold. So no public method returns or throws without passing through one
 * of the two, or through `guarded()` for a method that takes no input.
 *
 * @see ../../contributing/error-handling-internals.md
 */
export abstract class AbstractService {
  public readonly type: ServiceType;
  public readonly options: ElekIoCoreOptions;
  protected readonly pathTo: PathTo;
  protected readonly logService: LogService;

  protected constructor(
    type: ServiceType,
    options: ElekIoCoreOptions,
    pathTo: PathTo,
    logService: LogService
  ) {
    this.type = type;
    this.options = options;
    this.pathTo = pathTo;
    this.logService = logService;
  }

  /**
   * Logs a `CoreError` at a service boundary.
   *
   * The type and the method are attributes rather than a `[Type]
   * (Service.method)` prefix on the message: both ends were parsing that
   * string back apart.
   *
   * @see ../../contributing/logging.md
   */
  protected logBoundaryError(context: string, error: CoreError): void {
    this.logService.error({
      source: 'core',
      message: boundaryMessage(error),
      meta: {
        'error.type': error.type,
        'code.function.name': `${this.type}.${context}`,
        'elek.error.status_code': error.statusCode,
      },
    });
  }

  /**
   * Parses `data` against `schema` or throws a logged `CoreError.badRequest`.
   * Used at service boundaries before `validated()` when a small pre-parse is
   * needed (e.g. to extract an ID required to build the full strict schema).
   *
   * `wholeSchema` is the call's whole props schema, passed wherever `schema`
   * reads a part of the props. The refusal then comes from it, so one error
   * names a bad id beside every key the call does not know rather than the id
   * alone. Where it takes what the pre-parse refused, the pre-parse's own
   * refusal stands.
   */
  protected parseOrThrow<T>(
    context: string,
    schema: ZodType<T>,
    data: unknown,
    wholeSchema?: ZodType
  ): T {
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      const whole = wholeSchema?.safeParse(data);
      const refused = whole?.success === false ? whole.error : parsed.error;
      const error = CoreError.badRequest(refused.message, refused);
      this.logBoundaryError(context, error);
      throw error;
    }
    return parsed.data;
  }

  /**
   * Throws a logged `CoreError.preconditionFailed` when Core is in
   * read-only mode. mutating() calls this before validating, methods
   * that read before they can validate call it directly at their
   * entry point.
   */
  protected assertNotReadOnly(context: string): void {
    if (this.options.isReadOnly !== true) {
      return;
    }
    const error = CoreError.preconditionFailed(
      `Cannot ${context} because Core is in read-only mode`,
      undefined,
      'read_only_mode'
    );
    this.logBoundaryError(context, error);
    throw error;
  }

  /**
   * Throws a logged `CoreError.preconditionFailed` when the Project is
   * a provisioned copy, which the next provision run would overwrite.
   * Called by every method that mutates Project content, at the point
   * where the Project ID is first known. Project deletion is exempt,
   * it is the escape hatch that removes a provisioned copy.
   */
  protected async assertNotProvisioned(
    context: string,
    projectId: string
  ): Promise<void> {
    const isProvisioned = await Fs.pathExists(
      this.pathTo.projectProvisionedMarker(projectId)
    );
    if (!isProvisioned) {
      return;
    }
    const error = CoreError.preconditionFailed(
      `Cannot ${context} because Project "${projectId}" is a provisioned copy. The next provision run overwrites it. Delete it and clone the Project to work on it.`,
      undefined,
      'provisioned_copy'
    );
    this.logBoundaryError(context, error);
    throw error;
  }

  /**
   * The upgrade whose own calls are running right now, as the Project path
   * and the branch it drove that Project's working tree onto.
   *
   * An `AsyncLocalStorage`, so the allowance reaches the upgrade's own call
   * chain and nothing else. Static, because the upgrade runs in
   * `ProjectService` and those writes run in its sibling services.
   *
   * @see ../../contributing/error-handling-internals.md
   */
  private static readonly upgrade = new AsyncLocalStorage<{
    projectPath: string;
    branch: string;
  }>();

  /**
   * Runs the body with its own calls on `projectPath` allowed: writes on
   * `branch` beside `draft`, and reads and writes of a Project of another
   * major and minor, which is what an upgrade is there to change.
   *
   * The allowance ends with the body, whatever it does, so a failed upgrade
   * leaves no Project writable off `draft`.
   */
  protected static upgradingOn<T>(
    projectPath: string,
    branch: string,
    body: () => Promise<T>
  ): Promise<T> {
    return AbstractService.upgrade.run({ projectPath, branch }, body);
  }

  /** The upgrade in flight, which `assertOnDraft` and the version guard let through */
  protected static upgradeInFlight():
    { projectPath: string; branch: string } | undefined {
    return AbstractService.upgrade.getStore();
  }

  /**
   * Throws a logged `VersionSkew` while `project.json` names a Core of
   * another major and minor than the installed one, so nothing of the
   * Project is read, saved or deleted by a Core that does not open it.
   *
   * Called by every public method at the point where the Project id is first
   * known, beside `assertNotProvisioned`. A read-only Core and a provisioned
   * copy read an older Project too, because they write nothing, and so does
   * a call that passes `runsOnAnOlderProject`. A Project delete is exempt
   * and keeps its own guards. A newer Project is refused either way.
   *
   * @see ../../docs/schema-changes.md
   */
  protected async assertProjectOpens(
    context: string,
    projectId: string,
    runsOnAnOlderProject = false
  ): Promise<void> {
    // The upgrade's own calls, which are what moves the Project onto this
    // Core's version, so the guard would otherwise refuse every one of them
    if (
      AbstractService.upgradeInFlight()?.projectPath ===
      this.pathTo.project(projectId)
    ) {
      return;
    }
    const version = await this.readProjectCoreVersion(context, projectId);
    const comparison = compareCoreVersion(version);
    if (comparison === 'same') {
      return;
    }
    if (
      comparison === 'older' &&
      (runsOnAnOlderProject || (await this.readsAnOlderProject(projectId)))
    ) {
      return;
    }
    throw this.logged(
      context,
      versionSkewError({ what: `Project "${projectId}"`, version, comparison })
    );
  }

  /**
   * Whether this Core reads a Project an older Core wrote without upgrading
   * it, which a read-only Core and a provisioned copy do because neither
   * writes into the Project.
   */
  private async readsAnOlderProject(projectId: string): Promise<boolean> {
    if (this.options.isReadOnly === true) {
      return true;
    }
    return Fs.pathExists(this.pathTo.projectProvisionedMarker(projectId));
  }

  /**
   * The Core version `project.json` names, read loosely so a Project an
   * older Core wrote answers it too.
   *
   * A file that is not there, does not hold JSON or names no readable
   * version refuses with the error of that read, because the guard runs
   * outside `validated()` for a call that parses its props in two stages.
   * Every refusal is a logged `CoreError`, so such a call answers one too.
   */
  private async readProjectCoreVersion(
    context: string,
    projectId: string
  ): Promise<Version> {
    const path = this.pathTo.projectFile(projectId);
    let text: string;
    try {
      text = await Fs.readFile(path, { flag: 'r', encoding: 'utf8' });
    } catch (error) {
      if (isFileNotFound(error)) {
        throw this.logged(
          context,
          CoreError.notFound(`File "${path}" does not exist`)
        );
      }
      // Every other read failure, such as a path that is no file at all,
      // carries the error of that read as its cause, because the guard runs
      // outside the boundary that would normalize it
      throw this.logged(context, CoreError.fromUnknown(error));
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw this.logged(
        context,
        CoreError.internal(`File "${path}" does not hold valid JSON`, error)
      );
    }
    const parsed = upgradeableFileSchema.safeParse(json);
    if (parsed.success === false) {
      throw this.logged(
        context,
        CoreError.badRequest(
          `File "${path}" names no Core version this Core can read, so there is no version to open the Project by.`,
          parsed.error
        )
      );
    }
    return parsed.data.coreVersion;
  }

  /** Logs the error at the boundary and hands it back to be thrown */
  private logged(context: string, error: CoreError): CoreError {
    this.logBoundaryError(context, error);
    return error;
  }

  /**
   * `validated()` plus the read-only guard, which throws a logged
   * `CoreError.preconditionFailed` before the input is parsed, because the
   * operation is forbidden regardless of its input.
   *
   * That guard is all it adds. The provisioned-copy and draft-branch guards
   * are not included, so the caller has to call
   * `assertNotProvisioned(context, projectId)` and `assertOnDraft(context,
   * projectId)` itself once the Project id is known.
   */
  protected async mutating<TSchema, TResult>(
    context: string,
    schema: ZodType<TSchema>,
    data: unknown,
    body: (props: TSchema) => Promise<TResult>
  ): Promise<TResult> {
    this.assertNotReadOnly(context);
    return this.validated(context, schema, data, body);
  }

  /**
   * Validates input with a Zod schema and runs the body if valid. Belongs at
   * the entry point of every public service method taking props.
   *
   * Whatever the body throws is logged once here, and anything that is not
   * already a `CoreError` is replaced by `CoreError.fromUnknown`, type
   * `Internal`, keeping the original as its `cause`. That replacement is the
   * mechanism behind the everything-is-a-`CoreError` promise.
   */
  protected async validated<TSchema, TResult>(
    context: string,
    schema: ZodType<TSchema>,
    data: unknown,
    body: (props: TSchema) => Promise<TResult>
  ): Promise<TResult> {
    const parsed = this.parseOrThrow(context, schema, data);
    return this.guarded(context, () => body(parsed));
  }

  /**
   * The boundary `validated()` runs its body in, for a public method that
   * takes no input and so has nothing to parse. Whatever the body throws is
   * logged once and normalized into a `CoreError`.
   */
  protected async guarded<TResult>(
    context: string,
    body: () => Promise<TResult>
  ): Promise<TResult> {
    try {
      return await body();
    } catch (error) {
      const coreError =
        error instanceof CoreError ? error : CoreError.fromUnknown(error);
      this.logBoundaryError(context, coreError);
      throw coreError;
    }
  }
}

/**
 * What a boundary error says in a log file, which is not always what it says
 * to the caller.
 *
 * A Zod failure is logged as its shape, the path and code of each issue, never
 * the issue messages, which a refinement authors and which can hold the Value
 * that was rejected. The thrown error keeps the full message.
 *
 * @see ../../contributing/logging.md
 */
function boundaryMessage(error: CoreError): string {
  if (!(error.cause instanceof ZodError)) {
    return error.message;
  }
  const issues = error.cause.issues.map(
    (issue) => `${issue.path.join('.') || '<root>'} (${issue.code})`
  );
  return `Validation failed at ${issues.join(', ')}`;
}
