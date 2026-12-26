import slugify from '@sindresorhus/slugify';
import { v4 as generateUuid } from 'uuid';
import { type SupportedLanguage, type Uuid } from '../schema/baseSchema.js';
import type { FieldDefinition } from '../schema/fieldSchema.js';
import type { ProjectLanguages } from '../schema/projectSchema.js';
import type {
  CoreErrorReason,
  CoreErrorType,
} from '../schema/serviceSchema.js';
import type { Value } from '../schema/valueSchema.js';

// Framework-agnostic mdast rendering primitive, surfaced on the main
// @elek-io/core entry for both node and browser. Framework bindings such as
// @elek-io/core/astro wrap it. See docs/markdown-content.md.
export * from './mdastRender.js';

/**
 * A v4, randomly generated id.
 *
 * The one reason a consumer calls it: field-definition ids are
 * caller-supplied, so `collections.create()` and `components.create()` expect
 * one `uuid()` per field definition.
 */
export function uuid(): Uuid {
  return generateUuid();
}

/**
 * Returns a string representing date and time in a simplified format based on
 * ISO 8601, always in UTC.
 *
 * An absent value yields now, which is how every `created` and `updated`
 * stamp is made. Only `undefined` and the empty string count as absent, so
 * `datetime(0)` is the epoch rather than now, and the empty string is in
 * there because `new Date('')` is an invalid date.
 *
 * @example 'YYYY-MM-DDTHH:mm:ss.sssZ'
 * @see https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date/toISOString
 */
export function datetime(value?: number | string | Date) {
  if (value === undefined || value === '') {
    return new Date().toISOString();
  }
  return new Date(value).toISOString();
}

/**
 * Options controlling how a string is slugified.
 * A subset of @sindresorhus/slugify's options, defaulting to Core's
 * conventional slug format.
 */
export interface SlugOptions {
  separator?: string;
  lowercase?: boolean;
  decamelize?: boolean;
}

/**
 * Returns the slug of given string.
 *
 * Without options the conventional format is used (separator "-",
 * lowercase, decamelize). A `slug` field passes its configured options so
 * its values can be validated as already-canonical via idempotency.
 */
export function slug(string: string, options?: SlugOptions): string {
  return slugify(string, {
    // An empty separator is valid (no separator), so we keep it via ??
    separator: options?.separator ?? '-',
    lowercase: options?.lowercase ?? true,
    decamelize: options?.decamelize ?? true,
  });
}

/**
 * One slot per language of the Project, each holding what `contentOf` reads
 * for it. Every Value Core writes carries one, so a language is never absent
 * from a stored Value.
 */
function contentOf<T>(
  languages: ProjectLanguages,
  contentIn: (language: SupportedLanguage) => T
): Partial<Record<SupportedLanguage, T>> {
  return Object.fromEntries(
    languages.map((language) => [language, contentIn(language)])
  );
}

/**
 * The Value a new Entry starts with for one field definition.
 *
 * Each language gets the field's own default for it, and a language the field
 * gives none for stays empty. A markdown tree is copied per language, so an
 * edit to one Entry's tree leaves the field definition and every other Entry
 * alone. A reference field and a `dynamic` field start with an empty list,
 * which still leaves a required field for its caller to fill.
 *
 * @see ../../docs/schema-changes.md
 */
export function defaultValueOf(
  fieldDefinition: FieldDefinition,
  languages: ProjectLanguages
): Value {
  switch (fieldDefinition.valueType) {
    case 'string': {
      const given = fieldDefinition.defaultValue;
      return {
        objectType: 'value',
        valueType: 'string',
        content: contentOf(languages, (language) =>
          given === null || typeof given === 'string'
            ? given
            : (given[language] ?? null)
        ),
      };
    }

    case 'number':
      return {
        objectType: 'value',
        valueType: 'number',
        content: contentOf(languages, () => fieldDefinition.defaultValue),
      };

    case 'boolean':
      // A toggle is always required and always carries a default
      return {
        objectType: 'value',
        valueType: 'boolean',
        content: contentOf(languages, () => fieldDefinition.defaultValue),
      };

    case 'reference':
      return {
        objectType: 'value',
        valueType: 'reference',
        content: contentOf(languages, () => []),
      };

    case 'component':
      return { objectType: 'value', valueType: 'component', content: [] };

    case 'mdast': {
      const given = fieldDefinition.defaultValue;
      return {
        objectType: 'value',
        valueType: 'mdast',
        content: contentOf(languages, (language) => {
          const tree = given === null ? undefined : given[language];
          return tree === undefined ? null : structuredClone(tree);
        }),
      };
    }
  }
}

// --- Error types ---

const statusCodes: Record<CoreErrorType, number> = {
  NotFound: 404,
  BadRequest: 400,
  Unauthorized: 401,
  Conflict: 409,
  PreconditionFailed: 412,
  UpgradeFailed: 422,
  VersionSkew: 422,
  RateLimited: 429,
  Internal: 500,
};

/**
 * The only error a service method throws, so `error instanceof CoreError` is
 * the whole catch.
 *
 * `type` is the nine-way discriminant to branch on. `statusCode` is the HTTP
 * status the local API answers with and is not unique, `UpgradeFailed` and
 * `VersionSkew` are both 422. `reason` names what Core refused for, where it
 * has a value for it. `cause` keeps whatever was originally thrown. The
 * factories below only pick a `type`, so none of them repeats this.
 *
 * @see ../../docs/error-handling.md
 */
export class CoreError extends Error {
  public readonly type: CoreErrorType;
  public readonly statusCode: number;
  public readonly reason: CoreErrorReason | undefined;

  constructor(
    type: CoreErrorType,
    message: string,
    cause?: unknown,
    reason?: CoreErrorReason
  ) {
    super(message, { cause });
    this.name = 'CoreError';
    this.type = type;
    this.statusCode = statusCodes[type];
    this.reason = reason;
  }

  /** The Project, entity or git object the id or slug names is not on disk. */
  static notFound(message: string, cause?: unknown) {
    return new CoreError('NotFound', message, cause);
  }
  /**
   * Input Core cannot accept: a failed boundary parse, whose `ZodError`
   * arrives as `cause`, an unsupported Asset MIME type, a malformed
   * `ELEK_IO_` value. `reason` names what it refused for, wherever
   * `CoreErrorReason` holds a value for it.
   */
  static badRequest(
    message: string,
    cause?: unknown,
    reason?: CoreErrorReason
  ) {
    return new CoreError('BadRequest', message, cause, reason);
  }
  /**
   * No User is configured for a commit, or the remote or elek.io Cloud
   * rejected the credential. The remote refusing, as opposed to
   * `preconditionFailed`, which is Core refusing.
   */
  static unauthorized(message: string, cause?: unknown) {
    return new CoreError('Unauthorized', message, cause);
  }
  /**
   * The input is valid but the current state refuses it: a slug or unique
   * Value another Entry already holds, uncommitted changes, deleting content
   * something still references, or an elek.io address not verified yet.
   */
  static conflict(message: string, cause?: unknown) {
    return new CoreError('Conflict', message, cause);
  }
  /**
   * The write is refused before it runs, in read-only mode, on a provisioned
   * copy, or with no remote configured. `mutating()` raises it before the
   * input is even parsed. `reason` names what it refused for, wherever
   * `CoreErrorReason` holds a value for it.
   */
  static preconditionFailed(
    message: string,
    cause?: unknown,
    reason?: CoreErrorReason
  ) {
    return new CoreError('PreconditionFailed', message, cause, reason);
  }
  /**
   * A Project upgrade cannot run: the Project file carries no readable Core
   * version, the Project is newer than the installed Core, or it is already
   * current and `force` was not set.
   */
  static upgradeFailed(message: string, cause?: unknown) {
    return new CoreError('UpgradeFailed', message, cause);
  }
  /**
   * Data on disk was written by a Core of another major and minor than the
   * one installed, so the fix is a dependency update or an upgrade of the
   * Project. Shares 422 with `UpgradeFailed`, which is why `type` is the
   * discriminant, and `reason` says which direction it is.
   */
  static versionSkew(
    message: string,
    cause?: unknown,
    reason?: CoreErrorReason
  ) {
    return new CoreError('VersionSkew', message, cause, reason);
  }
  /**
   * elek.io Cloud refused because this client passed its rate limit. Only
   * the `core.cloud` calls reach it, so nothing else raises it.
   */
  static rateLimited(message: string, cause?: unknown) {
    return new CoreError('RateLimited', message, cause);
  }
  /**
   * Core's own failure, or one nobody planned for: a failed git command, an
   * unreadable file, a Cloud 5xx. Not a caller's to fix, which is what
   * separates it from `badRequest`.
   */
  static internal(message: string, cause?: unknown) {
    return new CoreError('Internal', message, cause);
  }
  /**
   * Wraps anything caught into `Internal`, taking the message from
   * `e.message` for an `Error` and `String(e)` otherwise, keeping the
   * original as `cause`.
   *
   * It does not pass a `CoreError` through, it flattens one to `Internal` and
   * 500, so guard the way `AbstractService.validated()` does.
   */
  static fromUnknown(e: unknown) {
    return new CoreError(
      'Internal',
      e instanceof Error ? e.message : String(e),
      e
    );
  }
}
