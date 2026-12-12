import Fs from 'fs-extra';
import { ZodError, type ZodType } from 'zod';
import type { ElekIoCoreOptions, ServiceType } from '../schema/index.js';
import type { PathTo } from '../util/node.js';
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
