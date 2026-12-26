import Fs from 'fs-extra';
import Os from 'node:os';
import Path from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import type { Logform, Logger } from 'winston';
import { createLogger, format, transports } from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';
import * as packageJson from '../../package.json' with { type: 'json' };
import type { LogCloseResult, LogClosePart } from '../index.node.js';
import { type ElekIoCoreOptions } from '../schema/index.js';
import { redactUrlCredentials } from '../util/git.js';
import type { PathTo } from '../util/node.js';
import { CoreError } from '../util/shared.js';
import { finishesWithin, TEARDOWN_BOUND_MS } from '../util/teardown.js';
import {
  DAY_MS,
  gzip,
  HOST_ARCHS,
  MASKED_COUNT,
  OS_TYPES,
  REDACTED,
  REDACTED_COUNT,
  REDACTED_EMAIL,
  SECRET_KEY_PARTS,
  SEVERITY_NUMBERS,
  TAIL_FILE_HEADER,
  TAIL_MARKER,
  TAIL_WINDOW_MS,
  TailBuffer,
} from '../util/log.js';
import type {
  LogProps,
  LogRecord,
  LogResource,
  LogTail,
  SaveLogTailProps,
} from '../schema/logSchema.js';
import {
  logConsoleTransportSchema,
  logRecordSchema,
  logSchema,
  logSourceSchema,
  saveLogTailSchema,
} from '../schema/logSchema.js';

/**
 * Writes records to the console and to daily rotated files under
 * `<dataDir>/logs`, kept 30 days. `log.level` decides which are written.
 *
 * A log file can be handed to someone else, so a caller must never pass a
 * name a User typed or any authored content. Ids, paths and counts are what
 * belongs in a record.
 *
 * @see ../../docs/usage.md
 */
export class LogService {
  private readonly logger: Logger;
  private readonly pathTo: PathTo;
  private readonly transportsByPart: Map<LogClosePart, LogTransport>;
  private readonly transportErrors = new Set<string>();
  private readonly finishedParts = new Set<LogClosePart>();
  private closePromise: Promise<LogCloseResult> | undefined;

  constructor(options: ElekIoCoreOptions, pathTo: PathTo) {
    this.pathTo = pathTo;
    const {
      transports: logTransports,
      rotatingFile,
      transportsByPart,
    } = LogService.createTransports(options, pathTo);
    this.transportsByPart = transportsByPart;

    // What a transport raised is kept, because a close that stalls has no
    // stream left to write a record to, and this is the clue such a record
    // would have carried. Its own end is recorded from here rather than from
    // the close, because an error ends a transport while Core runs, and a
    // part that ended before the close is no part the close waited for
    for (const [part, transport] of transportsByPart) {
      transport.on('error', (error) => {
        this.transportErrors.add(LogService.errorLabelOf(error));
      });
      transport.once('finish', () => this.finishedParts.add(part));
    }

    rotatingFile.on('rotate', (oldFilename, newFilename) => {
      this.info({
        message: `Rotated log file from ${oldFilename} to ${newFilename}`,
        source: 'core',
      });
    });

    rotatingFile.on('error', (error) => {
      this.error({
        message: `Error rotating log file: ${error.message}`,
        source: 'core',
        meta: {
          'exception.type': error.name,
          'exception.message': error.message,
        },
      });
    });

    this.logger = createLogger({
      level: options.log.level,
      // The timestamp every record is written with. Set once here rather
      // than per transport, so the console formatting its own copy cannot
      // change what lands in the file
      format: format.timestamp(),
      transports: logTransports,
    });
  }

  /**
   * How something happened: reads, cache decisions, git commands that only
   * asked the repository something.
   *
   * The default `log.level` is `info`, so a debug record is dropped unless
   * the level was lowered at construction. Ids, paths, counts and slugs only,
   * never a name or authored content, and for `source: 'core'` a `meta` key
   * has to be a declared attribute name.
   */
  public debug(props: LogProps) {
    this.write('debug', props);
  }

  /**
   * The load-bearing level. Every file, Project or remote mutation belongs
   * here, because a packaged host runs Core at `info` and this is the whole
   * of what a User's machine records.
   *
   * Same payload rule as `debug`. `logSchema.parse` throws a `ZodError`
   * rather than a `CoreError` when `source` or `message` is not what the type
   * says.
   */
  public info(props: LogProps) {
    this.write('info', props);
  }

  /**
   * Something anomalous Core recovered from, such as a file it skipped. A
   * slow operation is not one: duration is a value on the record and never
   * an input to the level.
   *
   * Same payload rule as `debug`.
   */
  public warn(props: LogProps) {
    this.write('warn', props);
  }

  /**
   * A `CoreError` at a service boundary, or a failure Core could not recover
   * from. The call only writes a record, it neither throws nor rethrows, so
   * the caller still owns the failure.
   *
   * Same payload rule as `debug`. The error's own type belongs in `meta` as
   * `error.type` rather than pasted into the message.
   */
  public error(props: LogProps) {
    this.write('error', props);
  }

  /**
   * Reads the last 24 hours of log files back as one gzipped blob. It writes
   * before it reads: an info record marking where the tail ended, then a
   * yielded macrotask, a hedge against winston's missing per-transport flush
   * rather than a guarantee the last lines are there.
   *
   * The scrubbers mask the home directory, a git signature, a credential in a
   * URL and an address, and drop secret-named keys. Ids, paths and timestamps
   * stay exact, so a tail is still personal data needing consent.
   *
   * @see ../../contributing/logging.md
   */
  public async tail(): Promise<LogTail> {
    const collected = await this.collectTail();
    const data = await gzip(Buffer.from(collected.records, 'utf8'));

    return {
      encoding: 'gzip+base64',
      from: collected.from,
      to: collected.to,
      isTruncated: collected.isTruncated,
      data: data.toString('base64'),
    };
  }

  /**
   * Writes the same window as a plain text file at `filePath`, for an
   * application whose User saves their diagnostics and reads what they
   * send. A comment header says what is in the file and what is not.
   *
   * Core opens no Project, so the call works in read-only mode and on a
   * provisioned copy, and a `filePath` inside a Project is written like
   * any other. Throws `BadRequest` for props it refuses and `Internal`
   * for every other failure, naming the reason and the path.
   *
   * @see ../../contributing/logging.md
   */
  public async saveTail(props: SaveLogTailProps): Promise<void> {
    const parsed = saveLogTailSchema.safeParse(props);
    if (parsed.success === false) {
      throw CoreError.badRequest(parsed.error.message, parsed.error);
    }

    try {
      const collected = await this.collectTail();
      await Fs.writeFile(
        parsed.data.filePath,
        LogService.toTailFile(collected),
        'utf8'
      );
    } catch (error) {
      // Reading Core's own log files is part of the call, so a failure
      // there is the call's failure too. The reason and the path are what
      // the filesystem's own error says, and `assets.save()` hands the
      // same one over as `Internal`
      throw CoreError.fromUnknown(error);
    }
  }

  /**
   * Collects the window both `tail()` and `saveTail()` hand over, so the
   * two cannot drift apart. It writes before it reads: an info record
   * marking where the tail ended, then a yielded macrotask, a hedge
   * against winston's missing per-transport flush.
   *
   * The scrubbers mask the home directory, a git signature, a credential in
   * a URL and an address, and drop secret-named keys. Ids, paths and
   * timestamps stay exact, so a tail is still personal data.
   *
   * @see ../../contributing/logging.md
   */
  private async collectTail(): Promise<CollectedTail> {
    // winston hands a record to a write stream and there is no per
    // transport flush, so a tail collected right after a crash can stop
    // short of the lines it was collected for. Yielding a macrotask gives
    // the stream a chance to drain, and the marker says in the file where
    // the tail ended. A hedge rather than a fix, see docs/features.md
    this.info({ source: 'core', message: TAIL_MARKER });
    await new Promise((resolve) => setImmediate(resolve));

    const to = new Date();
    const from = new Date(to.getTime() - TAIL_WINDOW_MS);
    const buffer = new TailBuffer();
    const scrub = LogService.createLogScrubber({
      homedir: Os.homedir(),
      platform: process.platform,
    });
    let unreadableLines = 0;
    let unreadableFiles = 0;

    for (const name of await LogService.logFilesInWindow(
      this.pathTo.logs,
      from,
      to
    )) {
      const read = await LogService.readLogFile(
        Path.join(this.pathTo.logs, name),
        (line) => {
          const record = LogService.toTailRecord(line);
          if (record === null) {
            // A blank line carries nothing, so nothing of it went
            // missing. Every other line a record did not come out of did
            if (line.trim() !== '') {
              unreadableLines += 1;
            }
            return;
          }
          const time = Date.parse(record.timestamp);
          if (time < from.getTime() || time > to.getTime()) {
            return;
          }
          buffer.add(scrub(record));
        }
      );
      if (read === false) {
        unreadableFiles += 1;
      }
    }

    return {
      records: buffer.end(),
      from: from.toISOString(),
      to: to.toISOString(),
      isTruncated: buffer.isTruncated,
      unreadableLines,
      unreadableFiles,
    };
  }

  /**
   * The saved file: a comment header, then the records as they are.
   *
   * The header says what the file holds, and what Core dropped or could
   * not read, because a reader of the file has nothing else to read it
   * from.
   * Every gap is stated either way, so no line that is absent reads as
   * nothing lost. A comment rather than a record of its own, so no line
   * of the file claims to be one a log file held.
   *
   * @see ../../contributing/logging.md
   */
  private static toTailFile(collected: CollectedTail): string {
    return `${[
      TAIL_FILE_HEADER.title,
      TAIL_FILE_HEADER.window
        .replace('{from}', collected.from)
        .replace('{to}', collected.to),
      collected.isTruncated
        ? TAIL_FILE_HEADER.dropped
        : TAIL_FILE_HEADER.droppedNone,
      TAIL_FILE_HEADER.unreadableLines.replace(
        '{count}',
        String(collected.unreadableLines)
      ),
      TAIL_FILE_HEADER.unreadableFiles.replace(
        '{count}',
        String(collected.unreadableFiles)
      ),
      collected.records,
    ]
      .filter((part) => part !== '')
      .join('\n')}\n`;
  }

  /**
   * Masks a text with the rules a tail runs over its records: the home
   * directory becomes `~`, and a git signature, a credential in an
   * address and an email address become a label saying what they were.
   *
   * For an application that shows text Core wrote, a message or a stack
   * included, so it keeps no copy of these rules. It reads the running
   * process's home directory, needs no Project and no User and never
   * throws. It cannot see a secret it has no shape for.
   *
   * @see ../../contributing/logging.md
   */
  public mask(text: string): string {
    const mask = LogService.createLogMasker({
      homedir: Os.homedir(),
      platform: process.platform,
    });
    return mask(text);
  }

  /**
   * Hands one record to winston, unless the logger is closed.
   *
   * A write after `close()` is dropped rather than thrown, because winston
   * ends the underlying stream and writing to an ended one raises
   * `ERR_STREAM_WRITE_AFTER_END`. The payload is still validated, so a
   * malformed one fails whether or not teardown has run.
   */
  private write(
    level: 'debug' | 'info' | 'warn' | 'error',
    props: LogProps
  ): void {
    const { source, message, meta } = logSchema.parse(props);

    if (this.closePromise) {
      return;
    }

    this.logger[level](message, { source, meta });
  }

  /**
   * Flushes and closes the logger, removing the process-level exception and
   * rejection handlers it registered. `isFinished` says whether winston
   * confirmed the flush within the bound, and a close given up on reports
   * which parts of it never ended and what its transports raised.
   *
   * Safe to call twice and concurrently. The first call's promise is kept and
   * handed back to every later one, because winston ends the underlying
   * stream and an ended stream never emits `finish` again.
   */
  public close(): Promise<LogCloseResult> {
    this.closePromise ??= this.closeOnce();

    return this.closePromise;
  }

  /**
   * The close `close()` keeps, so every caller reads one result.
   *
   * Every part records its own `finish` as it arrives, the transports from
   * the constructor and winston from here, so the parts nothing recorded one
   * for when the bound wins are what the close was waiting for.
   */
  private async closeOnce(): Promise<LogCloseResult> {
    const finished = new Promise<void>((resolve) => {
      // Remove the process handlers first, synchronously, so an ended
      // logger is never left with a live exception or rejection handler
      this.logger.exceptions.unhandle();
      this.logger.rejections.unhandle();
      // Graceful flush, ends each transport before emitting 'finish'
      this.logger.once('finish', () => {
        this.finishedParts.add('logger');
        resolve();
      });
      this.logger.end();
    });

    const isFinished = await finishesWithin(finished, TEARDOWN_BOUND_MS);
    // The transports first and winston last, so a report reads in the order
    // the close works through them
    const parts: LogClosePart[] = [...this.transportsByPart.keys(), 'logger'];

    return {
      isFinished,
      waitingFor: isFinished
        ? []
        : parts.filter((part) => this.finishedParts.has(part) === false),
      errors: [...this.transportErrors],
    };
  }

  /**
   * What an error a transport raised is called in a report: its `code`
   * where it carries one, else its `name`.
   *
   * Never its message. A rotation error's message names the log file, a log
   * directory sits under the home directory by default, and `dispose()`
   * hands a stall to a host unscrubbed.
   *
   * @see ../../contributing/logging.md
   */
  private static errorLabelOf(error: Error): string {
    const code = 'code' in error ? error.code : undefined;

    return typeof code === 'string' ? code : error.name;
  }

  /**
   * Builds the part of the Resource that is the same for every record of
   * this process.
   *
   * Static and taking its inputs rather than reading `process`, so what a
   * platform is written as can be asserted for all of them from any one.
   */
  public static createLogResource(props: {
    coreVersion: string;
    platform: string;
    arch: string;
  }): LogResourceBase {
    return {
      'service.version': props.coreVersion,
      'os.type': OS_TYPES[props.platform] ?? props.platform,
      'host.arch': HOST_ARCHS[props.arch] ?? props.arch,
    };
  }

  /**
   * Turns what winston hands a transport into the record written to a log
   * file, following the OpenTelemetry Logs Data Model.
   *
   * The record is built from an allowlist rather than from whatever is
   * left on the info object. Core's log files can be attached to a bug
   * report, so a field nobody reviewed must not reach one: winston's own
   * uncaught exception record carries `process.cwd`, `process.execPath`
   * and `process.argv`, none of which Core authored. See
   * contributing/logging.md.
   */
  public static toLogRecord(
    info: Logform.TransformableInfo,
    resource: LogResourceBase,
    hostVersion?: string
  ): LogRecord {
    const source = logSourceSchema.safeParse(info['source']).data ?? 'core';
    // Core stamps its own version on its own records. A host's is only known
    // if it declared one through `log.hostVersion`, so a record it did not
    // declare for stays unversioned rather than borrowing Core's, which would
    // read as a lie to whoever opens the file.
    const serviceVersion =
      source === 'core' ? resource['service.version'] : hostVersion;
    const attributes = {
      ...LogService.exceptionAttributes(info),
      ...LogService.metaAttributes(info['meta']),
    };
    const message =
      typeof info.message === 'string' ? info.message : String(info.message);

    return {
      timestamp:
        typeof info['timestamp'] === 'string'
          ? info['timestamp']
          : new Date().toISOString(),
      level: info.level,
      severityNumber: LogService.severityNumberOf(info.level),
      // winston joins the stack onto an exception message, which belongs in
      // exception.stacktrace rather than in the Body
      message: LogService.isThrown(info)
        ? (message.split('\n')[0] ?? message)
        : message,
      resource: {
        'service.name': source,
        ...(serviceVersion === undefined
          ? {}
          : { 'service.version': serviceVersion }),
        'os.type': resource['os.type'],
        'host.arch': resource['host.arch'],
      },
      ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
    };
  }

  /**
   * Builds the transports a LogService logs through, each under the part a
   * stalled close names it by.
   *
   * Static so the exception handling policy can be asserted directly.
   * `service/index.ts` is not re-exported from the package entries, so this
   * stays internal to Core. Only the rotating file handles exceptions and
   * rejections, never the console, which would loop.
   *
   * @see ../../contributing/logging.md
   */
  public static createTransports(
    options: ElekIoCoreOptions,
    pathTo: PathTo
  ): {
    transports: Logger['transports'];
    rotatingFile: DailyRotateFile;
    transportsByPart: Map<LogClosePart, LogTransport>;
  } {
    const resource = LogService.createLogResource({
      coreVersion: packageJson.default.version,
      platform: process.platform,
      arch: process.arch,
    });

    const rotatingFile = new DailyRotateFile({
      dirname: pathTo.logs,
      filename: '%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      zippedArchive: true,
      maxFiles: '30d',
      // winston registers its process-level listeners because a transport
      // declares these, so leaving them off is what keeps Core out of the
      // host's error handling entirely.
      handleExceptions: options.log.hasProcessErrorHandlers,
      handleRejections: options.log.hasProcessErrorHandlers,
      format: format.combine(
        format((info) => {
          // What reaches the file is the record, not whatever winston left
          // on the info object
          const record = LogService.toLogRecord(
            info,
            resource,
            options.log.hostVersion
          );
          for (const key of Object.keys(info)) {
            delete info[key];
          }
          return Object.assign(info, record);
        })(),
        // Insertion order rather than winston's default alphabetical one, so
        // a line reads timestamp first. Still circular safe, which matters
        // for the meta a host hands Core over IPC
        format.json({ deterministic: false })
      ),
    });
    // The transport is done with a record once it handed it to its file
    // stream, so its `finish`, and winston's with it, would come while the
    // stream is still writing the last ones. winston's own file transport
    // holds its `finish` until its stream finished, and this one is given
    // the same wait, so a close that finished within its bound has had the
    // stream write everything it took. It goes once winston-daily-rotate-file
    // gives its transport a `_final` of its own, which this assignment would
    // otherwise replace unseen
    rotatingFile._final = (callback) => {
      rotatingFile.logStream.end(() => callback());
    };

    const consoleTransport = new transports.Console({
      format: format.combine(
        format.colorize(),
        format.timestamp({ format: 'HH:mm:ss' }),
        format.printf((props) => {
          // winston stashes the extra arguments of a log call under a symbol
          // key its TransformableInfo type does not describe, so reaching them
          // means naming both the key and what it holds
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          const splatArgs = props[Symbol.for('splat') as unknown as string] as
            Record<string, unknown>[] | undefined;
          const result = logConsoleTransportSchema.safeParse({
            ...splatArgs?.[0],
            timestamp: props['timestamp'],
            level: props.level,
            message: props.message,
          });

          if (result.success) {
            const { timestamp, level, source, message } = result.data;
            return `${timestamp} [${source}] ${level}: ${message}`;
          }

          // Fallback for logs not originating from LogService (e.g. unhandled exceptions caught by winston)
          return `${String(props['timestamp'])} ${props.level}: ${String(props.message)}`;
        })
      ),
    });

    const transportsByPart = new Map<LogClosePart, LogTransport>([
      ['file', rotatingFile],
      ['console', consoleTransport],
    ]);

    return {
      transports: [...transportsByPart.values()],
      rotatingFile,
      transportsByPart,
    };
  }

  /**
   * Takes out of a record what must not leave the machine, and says how
   * much it took.
   *
   * OpenTelemetry's redaction processor stamps `redaction.redacted.count`
   * and `redaction.masked.count` on a record it changed, so a reader can
   * tell a deliberate gap from an empty one. A tail carries the same two.
   *
   * The machine is an input rather than something this reads off
   * `process`, so what Windows does with a home directory it spells two
   * ways can be asserted from anywhere.
   */
  public static createLogScrubber(props: {
    homedir: string;
    platform: string;
  }): (record: LogRecord) => LogRecord {
    const mask = LogService.createLogMasker(props);

    return (record) => {
      const counts: RedactionCounts = { masked: 0, redacted: 0 };
      const message = LogService.scrubValue(record.message, mask, counts);
      const scrubbed = LogService.scrubValue(
        record.attributes ?? {},
        mask,
        counts
      );
      const attributes: Record<string, unknown> = {
        ...(typeof scrubbed === 'object' && scrubbed !== null ? scrubbed : {}),
      };
      if (counts.redacted > 0) {
        attributes[REDACTED_COUNT] = counts.redacted;
      }
      if (counts.masked > 0) {
        attributes[MASKED_COUNT] = counts.masked;
      }

      const next: LogRecord = {
        ...record,
        message: typeof message === 'string' ? message : record.message,
      };
      if (Object.keys(attributes).length > 0) {
        next.attributes = attributes;
      } else {
        delete next.attributes;
      }
      return next;
    };
  }

  private static severityNumberOf(level: string): number {
    // 0 is UNSPECIFIED, which is what a level Core does not know is
    return SEVERITY_NUMBERS.get(level) ?? 0;
  }

  /** True for the records winston writes itself, which Core never authored */
  private static isThrown(info: Logform.TransformableInfo): boolean {
    return info['exception'] === true || info['rejection'] === true;
  }

  private static exceptionAttributes(
    info: Logform.TransformableInfo
  ): Record<string, unknown> {
    if (!LogService.isThrown(info)) {
      return {};
    }

    const attributes: Record<string, unknown> = {};
    const error: unknown = info['error'];
    if (error instanceof Error) {
      attributes['exception.type'] = error.name;
      attributes['exception.message'] = error.message;
    } else if (typeof error === 'string') {
      // Anything can be thrown, not only an Error
      attributes['exception.message'] = error;
    } else if (error !== undefined && error !== null) {
      attributes['exception.message'] = JSON.stringify(error);
    }
    if (typeof info['stack'] === 'string') {
      attributes['exception.stacktrace'] = info['stack'];
    }
    return attributes;
  }

  private static metaAttributes(meta: unknown): Record<string, unknown> {
    if (typeof meta !== 'object' || meta === null) {
      return {};
    }
    return { ...meta };
  }

  /**
   * Rewrites what a string must not say, for text Core did not author.
   *
   * Core decides at the call site what it writes down, so inside a record
   * this is only ever a backstop: for winston's uncaught exception text,
   * and for the `meta` a host logs through Core. `mask()` hands the same
   * rules to an application for text of its own. It preserves the kind of
   * what it took out rather than removing it, because an absence reads as
   * "this did not happen".
   */
  private static createLogMasker(props: {
    homedir: string;
    platform: string;
  }): (value: string) => string {
    const home = LogService.homeExpressions(props);

    return (value) => {
      let masked = redactUrlCredentials(
        value
          // The git signature, which `redactGitArgs` takes out at the write
          // site. This is the backstop under it
          .replace(/--author=[^\s<][^<>\n]*<[^>\n]*>/g, `--author=${REDACTED}`)
          .replace(/--author=\S+/g, `--author=${REDACTED}`)
          .replace(/\buser\.(name|email)\s+\S.*/g, `user.$1 ${REDACTED}`)
      )
        // An address, which a colon may follow: git says
        // `mara@autohaus-ebersfelde.de: Permission denied`. The SSH
        // shorthand `git@host:org/repo` is the colon followed by a path,
        // and stays, the user being part of the address there
        .replace(
          /(?<![\w@.-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?![\w-])(?!:[\w~./-])/g,
          REDACTED_EMAIL
        );
      for (const expression of home) {
        masked = masked.replace(expression, '~');
      }
      return masked;
    };
  }

  /**
   * The home directory as it can appear in a string.
   *
   * On Windows both `C:\Users\Nils` and `C:\users\nils` occur, and a path
   * can arrive with either separator, so the needle is matched case
   * insensitively and in both spellings there. A stack frame of a renderer
   * loaded from a file shows the third spelling, percent encoded inside a
   * `file://` address, which is where a space or an umlaut in the folder
   * name would otherwise survive.
   */
  private static homeExpressions(props: {
    homedir: string;
    platform: string;
  }): RegExp[] {
    const { homedir, platform } = props;
    if (homedir.length < 2) {
      return [];
    }
    const isWindows = platform === 'win32';
    const slashed = isWindows ? homedir.replaceAll('\\', '/') : homedir;
    const needles = new Set([
      homedir,
      slashed,
      LogService.percentEncode(slashed),
    ]);
    return [...needles].map(
      (needle) =>
        new RegExp(LogService.escapeRegExp(needle), isWindows ? 'gi' : 'g')
    );
  }

  /**
   * A path as a `file://` address spells it.
   *
   * `encodeURI` leaves the separators and the Windows drive letter alone
   * and encodes a space, an umlaut and the rest, which is what a URL
   * carries. The two characters it keeps and a URL does not are added.
   *
   * Half a character, which Windows hands through from `USERPROFILE`,
   * becomes the replacement character first, which is what a URL spells
   * it as and what `encodeURI` alone throws over.
   */
  private static percentEncode(path: string): string {
    return encodeURI(path.toWellFormed())
      .replaceAll('#', '%23')
      .replaceAll('?', '%3F');
  }

  private static escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private static isSecretAttributeKey(key: string): boolean {
    const lowercased = key.toLowerCase();
    return SECRET_KEY_PARTS.some((part) => lowercased.includes(part));
  }

  private static scrubValue(
    value: unknown,
    mask: (value: string) => string,
    counts: RedactionCounts
  ): unknown {
    if (typeof value === 'string') {
      const masked = mask(value);
      if (masked !== value) {
        counts.masked += 1;
      }
      return masked;
    }
    if (Array.isArray(value)) {
      return value.map((entry: unknown) =>
        LogService.scrubValue(entry, mask, counts)
      );
    }
    if (typeof value === 'object' && value !== null) {
      const scrubbed: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(value)) {
        if (LogService.isSecretAttributeKey(key)) {
          counts.redacted += 1;
          continue;
        }
        scrubbed[key] = LogService.scrubValue(entry, mask, counts);
      }
      return scrubbed;
    }
    return value;
  }

  /**
   * Reads one line of a log file as a record.
   *
   * A half written last line is the ordinary case rather than an error,
   * so anything that is not a record is skipped instead of throwing.
   */
  private static toTailRecord(line: string): LogRecord | null {
    if (line.trim() === '') {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return null;
    }
    return logRecordSchema.safeParse(parsed).data ?? null;
  }

  /** The day a log file is named after, or null for anything else */
  private static logFileDate(name: string): number | null {
    const match = /^(\d{4}-\d{2}-\d{2})\.log(\.gz)?$/.exec(name);
    if (match === null) {
      return null;
    }
    return Date.parse(`${match[1]}T00:00:00.000Z`);
  }

  /**
   * The log files that can hold a record of the window, oldest first.
   *
   * Keyed off the extension rather than the date, because the transport only
   * gzips on a rotation event while the process is running. A file is named
   * after a local date while a record is stamped in UTC, so the range is padded
   * by a day on either side, and the record's own timestamp decides.
   *
   * @see ../../contributing/logging.md
   */
  private static async logFilesInWindow(
    dir: string,
    from: Date,
    to: Date
  ): Promise<string[]> {
    if ((await Fs.pathExists(dir)) === false) {
      return [];
    }
    const names = await Fs.readdir(dir);

    return names
      .flatMap((name) => {
        const date = LogService.logFileDate(name);
        return date === null ? [] : [{ name, date }];
      })
      .filter(
        (file) =>
          file.date + 2 * DAY_MS >= from.getTime() &&
          file.date - DAY_MS <= to.getTime()
      )
      .toSorted((a, b) => a.date - b.date)
      .map((file) => file.name);
  }

  /**
   * Streams a log file line by line, gunzipping a rotated one on the way.
   * Answers false where it gave up before the end of the file.
   *
   * Never read into memory whole: a real one measured 78 MB, and the
   * point of collapsing during the read is that it never has to be.
   */
  private static async readLogFile(
    path: string,
    onLine: (line: string) => void
  ): Promise<boolean> {
    const file = Fs.createReadStream(path);
    const isGzipped = path.endsWith('.gz');
    const stream = isGzipped ? file.pipe(createGunzip()) : file;
    if (isGzipped) {
      // `pipe` does not forward an error, so a file that cannot be read
      // would otherwise leave the gunzip stream waiting for a chunk that
      // never comes, and the tail with it
      file.on('error', (error) => stream.destroy(error));
    }
    const lines = createInterface({ input: stream, crlfDelay: Infinity });

    try {
      for await (const line of lines) {
        onLine(line);
      }
      return true;
    } catch {
      // A truncated or corrupt file gives up what it already read, which
      // is better than a report with no logs in it at all. What is left
      // of it is lost, so the caller counts the file and the saved file
      // says so
      return false;
    } finally {
      lines.close();
      stream.destroy();
      file.destroy();
    }
  }
}

/** One of the transports a logger writes through */
type LogTransport = Logger['transports'][number];

/** The Resource without the part that differs per record */
type LogResourceBase = Omit<LogResource, 'service.name'>;

/** How much of a record was rewritten, and how much of it went */
type RedactionCounts = { masked: number; redacted: number };

/**
 * One collected window, before it is gzipped or written as a file.
 *
 * `records` is the collapsed, scrubbed window as one JSON object per line,
 * which is what `LogTail.data` carries gzipped. `from`, `to` and
 * `isTruncated` are `LogTail`'s own, so both callers answer the same
 * window. The two counts are what the collector could not read of the
 * log files it opened, a day on either side of the window included, and
 * only the saved file states them.
 */
type CollectedTail = {
  records: string;
  from: string;
  to: string;
  isTruncated: boolean;
  unreadableLines: number;
  unreadableFiles: number;
};
