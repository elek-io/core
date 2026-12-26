import { z } from '@hono/zod-openapi';
import { versionSchema, type LogLevel } from './baseSchema.js';

export const logSourceSchema = z.enum(['core', 'desktop']);
export type LogSource = z.infer<typeof logSourceSchema>;

/**
 * The props of every `core.logger` call, as they are read at runtime.
 *
 * A closed set, as the props of every call Core parses are: a key beside the
 * three below is refused rather than dropped, so a misspelled one fails
 * instead of being written as something else. The refusal is Zod's own error
 * rather than a `CoreError`, the same way a `source` nobody declared already
 * fails.
 *
 * `meta` itself stays a free record, so a misspelled attribute name writes
 * a wrong key into a log file instead of throwing inside a log call.
 */
export const logSchema = z.strictObject({
  source: logSourceSchema,
  message: z.string(),
  /**
   * Attributes of the log record, as flat dotted keys
   *
   * Semantic Convention names where one exists, the `elek.` namespace
   * for the rest.
   *
   * @example { 'elek.project.id': '...', 'code.function.name': 'Asset.create' }
   * @see ../../contributing/logging.md
   */
  meta: z.record(z.string(), z.unknown()).optional(),
});

/**
 * What a caller hands `core.logger`.
 *
 * The type is narrower than `logSchema` on purpose, and only for Core's own
 * records. `logSchema` keeps `meta` free at runtime, so an attribute name
 * nobody declared writes a wrong key into a log file instead of throwing
 * inside a log call. A host logging through Core keeps that free `meta`,
 * which the sink scrubs.
 *
 * @see ../../contributing/logging.md
 */
export type LogProps =
  | { source: 'core'; message: string; meta?: LogAttributes }
  | {
      source: Exclude<LogSource, 'core'>;
      message: string;
      meta?: Record<string, unknown>;
    };

/**
 * One record as the console transport's formatter reads it back.
 *
 * Strict through `logSchema`, which holds because the formatter builds this
 * object itself out of a record Core wrote. Anything else, such as an
 * exception winston caught, misses `source` and is printed plain either way.
 */
export const logConsoleTransportSchema = logSchema.extend({
  timestamp: z.string(),
  level: z.string(),
});
export type LogConsoleTransportProps = z.infer<
  typeof logConsoleTransportSchema
>;

/**
 * The SeverityNumber of each level Core logs at
 *
 * OpenTelemetry fixes the ranges (TRACE 1-4, DEBUG 5-8, INFO 9-12,
 * WARN 13-16, ERROR 17-20, FATAL 21-24) and OTel-native tooling filters
 * on the number rather than the text. A level Core does not know maps to
 * 0, which is UNSPECIFIED.
 */
export const logSeverityNumbers: Record<LogLevel, number> = {
  debug: 5,
  info: 9,
  warn: 13,
  error: 17,
};

export const logSeverityNumberSchema = z.number().int().min(0).max(24);

/**
 * The OpenTelemetry Resource of a log record: what emitted it,
 * rather than what happened
 */
export const logResourceSchema = z.object({
  'service.name': logSourceSchema,
  /**
   * Only set for records Core emitted. Core does not know the version of
   * a host that logs through it
   */
  'service.version': versionSchema.optional(),
  'os.type': z.string(),
  'host.arch': z.string(),
});
export type LogResource = z.infer<typeof logResourceSchema>;

/**
 * Every attribute name Core writes.
 *
 * An attribute key would otherwise be a free string, so a typo would write
 * itself into a log file and be found by nobody. These names are the ones
 * `LogProps` accepts for a record Core wrote, so an undeclared one fails the
 * build. A Semantic Convention name is used wherever one exists, and the
 * `elek.` namespace for the rest.
 *
 * @see ../../contributing/logging.md
 */
export const logAttributeNames = [
  // Semantic Conventions, stable as of semconv 1.43.0
  'code.function.name',
  'error.type',
  'exception.message',
  'exception.stacktrace',
  'exception.type',
  'http.request.method',
  'http.response.status_code',
  'http.route',
  'server.address',

  // Semantic Conventions, still incubating as of semconv 1.43.0
  'file.directory',
  'file.name',
  'file.path',

  // The OpenTelemetry Collector's redaction processor, whose counters
  // `LogService.tail()` stamps for the same reason it does
  'redaction.masked.count',
  'redaction.redacted.count',

  // elek.io's own, where no convention exists
  'elek.asset.id',
  'elek.cache.cleared_count',
  'elek.collection.count',
  'elek.collection.id',
  'elek.component.id',
  'elek.duration_ms',
  'elek.entry.id',
  'elek.entry.value.count',
  'elek.entry.value.slugs',
  'elek.error.status_code',
  'elek.field_definition.ids',
  'elek.git.command',
  'elek.git.ref',
  'elek.log.repeat.count',
  'elek.log.repeat.last_timestamp',
  'elek.method',
  'elek.object.id',
  'elek.object.type',
  'elek.options.data_dir',
  'elek.options.cache',
  'elek.options.is_read_only',
  'elek.options.log.has_process_error_handlers',
  'elek.options.log.level',
  'elek.project.count',
  'elek.project.id',
  'elek.release.bump',
  'elek.release.version',
  'elek.request.id',
  'elek.request.lookup',
  'elek.teardown.step',
  'elek.upgrade.from_version',
  'elek.upgrade.to_version',
] as const;
export type LogAttributeName = (typeof logAttributeNames)[number];

/** The attributes of a record Core wrote itself */
export type LogAttributes = Partial<Record<LogAttributeName, unknown>>;

/**
 * One line of a log file, following the OpenTelemetry Logs Data Model
 *
 * `level` and `message` keep their winston names, because that is what
 * an OTel winston bridge maps to SeverityText and Body. Everything Core
 * owns carries the OTel name.
 *
 * @see ../../contributing/logging.md
 */
export const logRecordSchema = z.object({
  timestamp: z.iso.datetime(),
  level: z.string(),
  severityNumber: logSeverityNumberSchema,
  message: z.string(),
  resource: logResourceSchema,
  attributes: z.record(z.string(), z.unknown()).optional(),
  /**
   * Reserved. Nothing fills these until an OpenTelemetry SDK is part of
   * Core, so they stay unset rather than being written empty
   */
  traceId: z.string().optional(),
  spanId: z.string().optional(),
  traceFlags: z.number().int().optional(),
});
export type LogRecord = z.infer<typeof logRecordSchema>;

/**
 * A window of log records, ready to be handed to someone else
 *
 * What `core.logger.tail()` returns and what a report carries when the
 * User consented to attaching their logs. The doc below says what a tail
 * may contain.
 *
 * @see ../../contributing/logging.md
 */
export const logTailSchema = z.object({
  encoding: z.literal('gzip+base64'),
  /** Start of the window the records come from, inclusive */
  from: z.iso.datetime(),
  /** End of the window the records come from, inclusive */
  to: z.iso.datetime(),
  /**
   * Whether the oldest records were dropped to stay under the size
   * ceiling. Expected to be false: collapsing the repeated records is
   * what keeps a tail small, and it is worth far more than a bigger cap
   */
  isTruncated: z.boolean(),
  /** The records, one JSON object per line, gzipped and then base64 encoded */
  data: z.string(),
});
export type LogTail = z.infer<typeof logTailSchema>;

/**
 * The props of `core.logger.saveTail()`
 *
 * `filePath` is where the file lands, with the same contract as
 * `core.assets.save()`: a relative path resolves against the working
 * directory of the process, the parent folder has to exist, and a file
 * already there is overwritten.
 *
 * @see ../../contributing/logging.md
 */
export const saveLogTailSchema = z.strictObject({
  filePath: z.string().readonly(),
});
export type SaveLogTailProps = z.infer<typeof saveLogTailSchema>;
