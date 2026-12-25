import { execFile, spawn, type ExecFileException } from 'node:child_process';
import Fs from 'fs-extra';
import Os from 'node:os';
import Path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Logger } from 'winston';
import { transports as winstonTransports } from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';
import { LogService } from './LogService.js';
import type { ElekIoCoreOptions } from '../schema/index.js';
import { createPathTo } from '../util/node.js';
import { finishesWithin, TEARDOWN_BOUND_MS } from '../util/teardown.js';
import {
  cleanupTimeoutMs,
  hungTeardownMs,
  logDrainTimeoutMs,
  testTimeoutMs,
} from '../test/budgets.js';
import { uuid } from '../util/shared.js';

/** One of the transports a logger writes through, as LogService has it */
type LogTransport = Logger['transports'][number];

/**
 * The record calls a host writes through, every one of which goes through
 * the same `write()` and owns no log file.
 */
const recordLevels = ['debug', 'info', 'warn', 'error'] as const;

const options: ElekIoCoreOptions = {
  log: { level: 'debug', hasProcessErrorHandlers: true },
  cache: true,
  cloud: { url: 'https://api.elek.io', gitUrl: 'https://*.git.elek.io' },
  dataDir: Path.join(Os.tmpdir(), `elek-io-core-logservice-test-${uuid()}`),
  isReadOnly: false,
};
const pathTo = createPathTo(options.dataDir);

/**
 * By when a close Core gave up on has to have resolved.
 *
 * The bound itself plus the margin the suite's own cleanup measurement
 * carries, because what is read here is the give-up rather than a wait for
 * something hung. `hungTeardownMs` is three times the bound, so a bound that
 * regressed to twice it would pass that.
 */
const gaveUpByMs = TEARDOWN_BOUND_MS + cleanupTimeoutMs;

afterAll(async function () {
  await Fs.remove(options.dataDir);
});

/**
 * A LogService and the rotating file it writes through, which is where an
 * `fs` error on a log file arrives.
 *
 * A stuck transport never emits `finish`, which is what winston waits for on
 * every transport before it emits its own. A stuck file is ended for real
 * once the test is done, so removing the data directory cannot meet a file
 * another handle still holds.
 */
function logServiceWithItsFile(props?: {
  isFileStuck?: boolean;
  isConsoleStuck?: boolean;
}): {
  log: LogService;
  rotatingFile: DailyRotateFile;
  consoleTransport: LogTransport;
} {
  const createTransports = LogService.createTransports.bind(LogService);
  let built: DailyRotateFile | undefined;
  let builtConsole: LogTransport | undefined;
  vi.spyOn(LogService, 'createTransports').mockImplementation(
    (logOptions, logPathTo) => {
      const transports = createTransports(logOptions, logPathTo);
      built = transports.rotatingFile;
      builtConsole = transports.transportsByPart.get('console');
      const file = transports.rotatingFile;
      if (props?.isFileStuck === true && file !== undefined) {
        vi.spyOn(file, 'end').mockImplementation(() => file);
      }
      const consoleTransport = transports.transportsByPart.get('console');
      if (props?.isConsoleStuck === true && consoleTransport !== undefined) {
        vi.spyOn(consoleTransport, 'end').mockImplementation(
          () => consoleTransport
        );
      }
      return transports;
    }
  );
  onTestFinished(async () => {
    vi.restoreAllMocks();
    const file = built;
    if (props?.isFileStuck !== true || file === undefined) {
      return;
    }
    await finishesWithin(
      new Promise<void>((resolve) => {
        file.once('finish', () => resolve());
        file.end();
      }),
      hungTeardownMs
    );
  });

  const log = new LogService(options, pathTo);
  if (built === undefined || builtConsole === undefined) {
    throw new Error('the LogService built no transports to hand back');
  }

  return { log, rotatingFile: built, consoleTransport: builtConsole };
}

/**
 * A LogService whose logger also holds a transport that never ends and no
 * part of a close names, so both of Core's own transports finish and
 * winston's own `finish` never comes.
 */
function logServiceWhoseLoggerNeverFinishes(): LogService {
  const createTransports = LogService.createTransports.bind(LogService);
  const stuck = new winstonTransports.Console({ silent: true });
  vi.spyOn(stuck, 'end').mockImplementation(() => stuck);
  vi.spyOn(LogService, 'createTransports').mockImplementation(
    (logOptions, logPathTo) => {
      const transports = createTransports(logOptions, logPathTo);
      return { ...transports, transports: [...transports.transports, stuck] };
    }
  );
  onTestFinished(() => {
    vi.restoreAllMocks();
  });

  return new LogService(options, pathTo);
}

/**
 * Raises an error on one of the transports, the way a failed rotation does.
 *
 * Node unpipes a transport that raised, which closes it, and winston
 * re-emits the error on the logger, where the listener Core registers
 * records what it was and writes the record naming it. So the emit answers
 * rather than throwing it back at whoever raised it.
 *
 * It takes what an `error` event carries, which is anything an emitter
 * passes it, rather than an `Error` alone.
 */
function raise(transport: LogTransport, error: unknown): void {
  transport.emit('error', error);
}

/**
 * Raises a rotation error on the log file and waits for the end that error
 * causes, so what follows reads a part that ended before the close.
 */
function raiseAndAwaitTheFilesEnd(
  transport: DailyRotateFile
): Promise<boolean> {
  const ended = new Promise<void>((resolve) => {
    transport.once('finish', () => resolve());
  });
  raise(transport, archiveFailed());

  return finishesWithin(ended, hungTeardownMs);
}

/** A rotation error naming the log file it could not archive. */
function archiveFailed(): Error {
  return Object.assign(
    new Error(
      `Error occurred while writing ${Path.join(pathTo.logs, '2026-12-03.log')}.gz: no space left on device`
    ),
    { code: 'ENOSPC' }
  );
}

// Other test files share this worker process, so assert on deltas, not
// absolute process listener counts.
describe('LogService teardown', function () {
  it('returns process listeners to baseline after create + close', async function () {
    const baseUncaught = process.listenerCount('uncaughtException');
    const baseUnhandled = process.listenerCount('unhandledRejection');

    const log = new LogService(options, pathTo);
    expect(process.listenerCount('uncaughtException')).toBe(baseUncaught + 1);
    expect(process.listenerCount('unhandledRejection')).toBe(baseUnhandled + 1);

    await log.close();
    expect(process.listenerCount('uncaughtException')).toBe(baseUncaught);
    expect(process.listenerCount('unhandledRejection')).toBe(baseUnhandled);
  });

  it('does not accumulate listeners across many create / close cycles', async function () {
    const baseUncaught = process.listenerCount('uncaughtException');
    const baseUnhandled = process.listenerCount('unhandledRejection');

    for (let i = 0; i < 15; i++) {
      const log = new LogService(options, pathTo);
      await log.close();
    }

    expect(process.listenerCount('uncaughtException')).toBe(baseUncaught);
    expect(process.listenerCount('unhandledRejection')).toBe(baseUnhandled);
  });
});

describe('LogService double close', function () {
  it('resolves a second close, so a double dispose does not hang', async function () {
    // winston ends the underlying stream on the first call, and an ended
    // stream never emits `finish` again
    const log = new LogService(options, pathTo);

    await log.close();
    const second = log.close();
    expect(
      await finishesWithin(second, hungTeardownMs),
      'close() never resolved'
    ).toBe(true);
    expect((await second).isFinished).toBe(true);
  });

  it('resolves both when two closes are in flight at once', async function () {
    const log = new LogService(options, pathTo);

    const both = Promise.all([log.close(), log.close()]);
    expect(
      await finishesWithin(both, hungTeardownMs),
      'close() never resolved'
    ).toBe(true);
    expect((await both).map((result) => result.isFinished)).toEqual([
      true,
      true,
    ]);
  });
});

describe('a close that finishes', function () {
  it('reports no part as stalled and no error', async function () {
    const log = new LogService(options, pathTo);

    expect(await log.close()).toEqual({
      isFinished: true,
      waitingFor: [],
      errors: [],
    });
  });
});

describe('a close that never finishes', function () {
  it('names every part whose end never came, and gives up on its own', async function () {
    const { log } = logServiceWithItsFile({ isFileStuck: true });

    const startedAt = Date.now();
    const closed = await log.close();

    expect(closed).toEqual({
      isFinished: false,
      // The console ends with the pipe and is left out, so what is named is
      // the transport that stopped coming back and winston waiting on it
      waitingFor: ['file', 'logger'],
      errors: [],
    });
    expect(
      Date.now() - startedAt,
      'close() has to give up at the bound Core states, or a host waits longer on a handle nothing gives back than Core says it will.'
    ).toBeLessThan(gaveUpByMs);
  });

  it('names the console where that is the end nothing came back from', async function () {
    const { log } = logServiceWithItsFile({ isConsoleStuck: true });

    expect(await log.close()).toEqual({
      isFinished: false,
      waitingFor: ['console', 'logger'],
      errors: [],
    });
  });

  it('names winston alone once both transports have finished', async function () {
    const log = logServiceWhoseLoggerNeverFinishes();

    expect(await log.close()).toEqual({
      isFinished: false,
      waitingFor: ['logger'],
      errors: [],
    });
  });
});

describe('an error the log file raised', function () {
  it('reaches the close as its code, and as its name where it has none', async function () {
    // The close itself finishes, because Node unpipes a transport that
    // raised and winston then has nothing left to wait for on it
    const { log, rotatingFile } = logServiceWithItsFile();

    raise(rotatingFile, archiveFailed());
    raise(rotatingFile, archiveFailed());
    raise(rotatingFile, new TypeError('cb is not a function'));

    const closed = await log.close();

    expect(closed).toEqual({
      isFinished: true,
      waitingFor: [],
      errors: ['ENOSPC', 'TypeError'],
    });
    expect(
      closed.errors.join(' '),
      'The report carries the code rather than the message, which names the log file.'
    ).not.toContain(pathTo.logs);
  });

  it('reaches a close given up on, naming only the parts that never ended', async function () {
    // What a report of a stall is for: a rotation that failed while Core
    // ran, hours before the shutdown something else stalls
    const { log, rotatingFile } = logServiceWithItsFile({
      isConsoleStuck: true,
    });

    expect(
      await raiseAndAwaitTheFilesEnd(rotatingFile),
      'The error has to end the log file, or the part that ended before the close is not what this reads.'
    ).toBe(true);

    expect(await log.close()).toEqual({
      isFinished: false,
      // The log file had ended on the unpipe its error caused, so naming it
      // would point at the transport that raised rather than at the end
      // nothing came back from
      waitingFor: ['console', 'logger'],
      errors: ['ENOSPC'],
    });
  });
});

/** Every record the log files of this test file's data directory hold */
async function logFileContent(): Promise<string> {
  const names = await Fs.readdir(pathTo.logs);
  const files = await Promise.all(
    names
      .filter((name) => name.endsWith('.log'))
      .map((name) => Fs.readFile(Path.join(pathTo.logs, name), 'utf8'))
  );

  return files.join('');
}

describe('an error the console raised', function () {
  it('leaves the application running, and the log file holds what failed', async function () {
    // The console is the one part whose failure the durable sink can still
    // record, which is the other half of why only the log file handles an
    // uncaught exception
    const { log, consoleTransport } = logServiceWithItsFile();

    raise(
      consoleTransport,
      Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })
    );

    expect(await log.close()).toEqual({
      isFinished: true,
      waitingFor: [],
      errors: ['EPIPE'],
    });
    expect(
      log.fileErrors(),
      'The console failing says nothing about the log file, which still works.'
    ).toEqual([]);

    const content = await logFileContent();
    expect(content).toContain(
      '"level":"error","severityNumber":17,"message":"Error on the console: EPIPE"'
    );
    expect(content).toContain('"attributes":{"error.type":"EPIPE"}');
  });
});

describe('what the log file raised', function () {
  it('is empty while nothing failed, so an application reads no failure into a working log file', function () {
    const log = new LogService(options, pathTo);
    onTestFinished(async function () {
      await log.close();
    });

    expect(log.fileErrors()).toEqual([]);
  });

  it('names each distinct label the log file raised, and not one the console raised', function () {
    // What an application asks to tell a person that its diagnostics are
    // incomplete. The console failing leaves the log file intact, so it is
    // no answer to that question
    const { log, rotatingFile, consoleTransport } = logServiceWithItsFile();

    raise(rotatingFile, archiveFailed());
    raise(rotatingFile, archiveFailed());
    raise(rotatingFile, new TypeError('cb is not a function'));
    raise(
      consoleTransport,
      Object.assign(new Error('write EPIPE'), {
        code: 'EPIPE',
      })
    );

    expect(log.fileErrors()).toEqual(['ENOSPC', 'TypeError']);
    expect(
      log.fileErrors().join(' '),
      'The answer carries the code rather than the message, which names the log file.'
    ).not.toContain(pathTo.logs);
  });

  it('writes one record per distinct label, so the record of a failure cannot raise the next one for ever', function () {
    // The record goes through the logger, so a log file that failed raises
    // again on the record naming it. Two labels is the whole of a real
    // failure: its own, and the write after the end its close caused
    const { log, rotatingFile } = logServiceWithItsFile();
    const records = vi.spyOn(log, 'error');

    raise(rotatingFile, archiveFailed());
    raise(rotatingFile, archiveFailed());
    raise(rotatingFile, new TypeError('cb is not a function'));

    expect(records.mock.calls.map(([props]) => props.message)).toEqual([
      'Error on the log file: ENOSPC. elek.io Core goes on, and only its diagnostics are incomplete.',
      'Error on the log file: TypeError. elek.io Core goes on, and only its diagnostics are incomplete.',
    ]);
  });

  it('names the logger itself for an error no transport of its own carried', function () {
    // winston re-emits a transport's error with that transport, and an
    // `error` event on the logger itself carries none. The record then
    // names the part a stalled close names, rather than reading as the
    // log file having failed
    const log = new LogService(options, pathTo);
    const records = vi.spyOn(log, 'error');
    onTestFinished(async function () {
      await log.close();
    });

    loggerOf(log).emit(
      'error',
      Object.assign(new Error('a logger error'), {
        code: 'ERR_STREAM_DESTROYED',
      })
    );

    expect(records.mock.calls.map(([props]) => props.message)).toEqual([
      'Error on the logger: ERR_STREAM_DESTROYED',
    ]);
    expect(
      log.fileErrors(),
      'The logger is no log file, so nothing about one is answered for it.'
    ).toEqual([]);
  });

  it('records what the stream behind the console raised, which reaches no transport', async function () {
    // A write to a pipe whose reader went away raises on the stream Node
    // hands the console transport, and reaches neither that transport nor
    // the logger. The host beside this one drives the real failure
    const { log } = logServiceWithItsFile();
    const records = vi.spyOn(log, 'error');

    process.stdout.emit(
      'error',
      Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })
    );

    expect(records.mock.calls.map(([props]) => props.message)).toEqual([
      'Error on the console: EPIPE',
    ]);
    expect(
      log.fileErrors(),
      'The console failing says nothing about the log file, which still works.'
    ).toEqual([]);
    await log.close();
  });

  it.skipIf(process.platform === 'win32')(
    'logs through the console alone when it cannot even make the log directory',
    function () {
      // What the rotator throws out of its own constructor, which reaches
      // no stream and no transport: `mkDirForFile` rethrows every
      // `mkdirSync` error but `EEXIST`, which is `ENOTDIR` on macOS for a
      // `logs` that is a file and `EACCES` here for a directory nobody may
      // write in. A mode decides nothing about writing on Windows
      const dataDir = Path.join(options.dataDir, 'a-directory-nobody-writes');
      Fs.mkdirpSync(dataDir);
      Fs.chmodSync(dataDir, 0o500);
      onTestFinished(function () {
        Fs.chmodSync(dataDir, 0o700);
      });
      const ownPathTo = createPathTo(dataDir);
      const built = LogService.createTransports(
        { ...options, dataDir },
        ownPathTo
      );

      expect(built.rotatingFile).toBeUndefined();
      expect(built.fileError).toBeInstanceOf(Error);
      expect([...built.transportsByPart.keys()]).toEqual(['console']);

      const log = new LogService({ ...options, dataDir }, ownPathTo);
      onTestFinished(async function () {
        await log.close();
      });

      expect(() =>
        log.info({ source: 'core', message: 'A record with no log file' })
      ).not.toThrow();
      expect(log.fileErrors()).toEqual(['EACCES']);
    }
  );

  it('names what an error event carried that is no Error at all', function () {
    // Anything can be emitted on an `error` event, and a label is read off
    // an Error alone. Reading a code off a string would throw inside the
    // listener that is there to keep the host running
    const { log, rotatingFile } = logServiceWithItsFile();

    expect(() => raise(rotatingFile, 'a string nobody wrapped')).not.toThrow();
    expect(log.fileErrors()).toEqual(['Error']);
  });
});

describe('a record call the log file raises out of', function () {
  // Every level, because a host writes through all four and `write()` is
  // what each of them goes through. A Project operation writes a `debug`
  // record per git command, so the level this file writes least is the one
  // a person's own work writes most
  for (const level of recordLevels) {
    it(`does not hand the caller what the log file raised, and names it instead, ${level}`, async function () {
      // A removal past maxFiles that meets something other than the archive
      // raises while winston is still inside the call that rotated, which
      // used to leave the caller holding an `fs` error about a file it does
      // not own
      const { log, rotatingFile } = logServiceWithItsFile();
      onTestFinished(async function () {
        await log.close();
      });
      // On the stream the transport writes to rather than on its `log`, so
      // the transport's own code still runs and answers its write callback
      vi.spyOn(rotatingFile.logStream, 'write').mockImplementationOnce(() => {
        throw Object.assign(new Error('write after end'), {
          code: 'ERR_STREAM_WRITE_AFTER_END',
        });
      });

      expect(() =>
        log[level]({
          source: 'core',
          message: 'A record the log file raised on',
        })
      ).not.toThrow();
      await vi.waitFor(
        () => expect(log.fileErrors()).toEqual(['ERR_STREAM_WRITE_AFTER_END']),
        { timeout: logDrainTimeoutMs }
      );
    });
  }

  it('still refuses a payload that is not valid, which the caller owns', function () {
    const { log, rotatingFile } = logServiceWithItsFile();
    onTestFinished(async function () {
      await log.close();
    });
    raise(rotatingFile, archiveFailed());

    expect(() =>
      // @ts-expect-error a source the union does not carry, which is what
      // the schema is there to catch whether or not the log file failed
      log.info({ source: 42, message: 'A payload the schema refuses' })
    ).toThrow();
  });
});

/**
 * What a host of Core fails at, as the failure a test plants.
 *
 * `start` is a log file Core cannot open, `blocked` a logs directory it
 * cannot even make, which is what the rotator throws out of its own
 * constructor, and `mode` a logs directory that is there and refuses every
 * write, where the directory the rotator makes is there already and the
 * open behind it fails. The other three are the steps of a date rotation:
 * creating the next day's file, archiving the one before it, and removing
 * the oldest past `maxFiles`. `stall` is that first step raising out of the
 * transport's `log` while it is still piped, the one throw winston answers
 * no write callback for.
 */
const hostCases = [
  'start',
  'blocked',
  'mode',
  'rotation',
  'stall',
  'archive',
  'removal',
] as const;
type HostCase = (typeof hostCases)[number];

/**
 * A case whose failure is planted through a directory mode, which decides
 * nothing about writing a file on Windows.
 */
const needsFileModes = new Set<HostCase>(['blocked', 'mode', 'stall']);

/**
 * A case whose failure is planted in the logs directory once the host runs,
 * rather than before its Core is built.
 */
const plantedWhileRunning = new Set<HostCase>([
  'rotation',
  'stall',
  'archive',
  'removal',
]);

/** What a host process left behind */
interface HostRun {
  exitCode: number | null;
  output: string;
  dataDir: string;
}

/**
 * What a spawned host gets before it is killed, in milliseconds.
 *
 * Half the per-test budget, the way concurrentRuns.test.ts bounds a run of
 * its own, so a host that never exits is killed and reported with its own
 * output while this test still has time to fail on that.
 */
const hostRunMs = testTimeoutMs / 2;

/**
 * What a child needs to import Core's own source: Node strips the types
 * itself, and this maps the `.js` specifiers TypeScript writes onto the
 * `.ts` files they name.
 *
 * Written out beside the host rather than kept in `src`, the way
 * published-docs.test.ts writes the script its consumer runs.
 */
const typeScriptHook = `
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('.') && specifier.endsWith('.js')) {
    try {
      return await next(specifier.replace(/\\.js$/, '.ts'), context);
    } catch {
      // Not one of Core's own TypeScript files after all
    }
  }
  return next(specifier, context);
}
`;

/** The directory of this test file, which Core's source sits under */
const sourceDir = Path.dirname(fileURLToPath(import.meta.url));

/**
 * An application that runs Core and meets one failure of the log file, as a
 * script of its own.
 *
 * A process of its own is the only place the answer is readable: what ended
 * the host was winston's own exception handler or Node's unhandled `error`
 * event, and both end a test worker just as silently.
 */
function hostScript(props: {
  kase: HostCase | 'uncaught';
  hasProcessErrorHandlers: boolean;
  dataDir: string;
  waitBound: number;
}): string {
  const waitBound = props.waitBound;

  return `
import Fs from 'node:fs';
import Path from 'node:path';
import { pathToFileURL } from 'node:url';

const { LogService } = await import(
  pathToFileURL(${JSON.stringify(Path.join(sourceDir, 'LogService.ts'))}).href
);
const { createPathTo } = await import(
  pathToFileURL(${JSON.stringify(Path.join(sourceDir, '..', 'util', 'node.ts'))}).href
);

const kase = ${JSON.stringify(props.kase)};
const dir = ${JSON.stringify(props.dataDir)};
const pathTo = createPathTo(dir);
const logs = pathTo.logs;
const sleep = () => new Promise((resolve) => setTimeout(resolve, 20));

// The name the rotating file gives the day of a timestamp, read off the
// same clock the rotator reads
const nameOf = (time) => {
  const day = new Date(time);
  const pad = (value) => String(value).padStart(2, '0');
  return (
    day.getFullYear() + '-' + pad(day.getMonth() + 1) + '-' + pad(day.getDate()) + '.log'
  );
};

// The bound the test measured for one record reaching the file it is read
// from, rather than a round count nobody measured. A wait that runs out
// says so, so a host never goes on with a step that never happened
const waitMs = ${String(waitBound)};
const waitFor = async (answer) => {
  const until = Date.now() + waitMs;
  for (;;) {
    const reached = answer();
    if (reached !== undefined) return reached;
    if (Date.now() >= until) {
      console.log('[host] the wait ran out after ' + waitMs + 'ms');
      return undefined;
    }
    await sleep();
  }
};

if (kase === 'start') {
  // A file where the logs directory belongs, so the log file cannot be
  // opened at all. The transport creates no directory that exists
  Fs.mkdirSync(dir, { recursive: true });
  Fs.writeFileSync(logs, 'a file where the logs directory belongs');
}

if (kase === 'blocked') {
  // A logs directory Core cannot even make, which the rotator raises out
  // of its own constructor rather than on any stream
  Fs.mkdirSync(dir, { recursive: true });
  Fs.chmodSync(dir, 0o500);
}

if (kase === 'mode') {
  // A logs directory that is there and refuses every write, which is the
  // one the rotator makes no directory for and opens its stream in: the
  // failure then arrives on that stream, after the constructor returned
  Fs.mkdirSync(logs, { recursive: true });
  Fs.chmodSync(logs, 0o500);
}

const log = new LogService(
  {
    log: {
      level: 'debug',
      hasProcessErrorHandlers: ${String(props.hasProcessErrorHandlers)},
    },
    cache: true,
    cloud: { url: 'https://api.elek.io', gitUrl: 'https://*.git.elek.io' },
    dataDir: dir,
    isReadOnly: false,
  },
  pathTo
);
console.log('[host] started');
log.info({ source: 'core', message: 'a record before the failure' });

if (kase === 'uncaught') {
  setTimeout(() => {
    throw new Error('the application itself failed');
  }, 200);
  setTimeout(() => {
    console.log('[host] alive, fileErrors ' + JSON.stringify(log.fileErrors()));
  }, 600);
} else {
  const plantsInTheLogs = ${JSON.stringify([
    ...plantedWhileRunning,
  ])}.includes(kase);
  const first = plantsInTheLogs
    ? await waitFor(() =>
        Fs.readdirSync(logs).filter((name) => name.endsWith('.log'))[0]
      )
    : undefined;

  if (plantsInTheLogs) {
    const realNow = Date.now;
    Date.now = () => realNow() + (kase === 'removal' ? 31 : 1) * 24 * 60 * 60 * 1000;
    // Each one is a real fs failure of one step, rather than an error
    // emitted by hand: the next day's name taken by a directory, the day's
    // own directory gone under a parent that refuses one, the file of the
    // day before unreadable, and the archive past maxFiles taken by a
    // directory its removal cannot unlink
    if (kase === 'rotation') Fs.mkdirSync(Path.join(logs, nameOf(Date.now())));
    if (kase === 'stall') {
      Fs.rmSync(logs, { recursive: true, force: true });
      Fs.chmodSync(dir, 0o500);
    }
    if (kase === 'archive') Fs.chmodSync(Path.join(logs, first), 0o000);
    if (kase === 'removal') Fs.mkdirSync(Path.join(logs, first + '.gz'));
  }

  const startedAt = Date.now();
  // Every level, because a host writes through all four and a Project
  // operation writes a debug record for each git command it runs. The first
  // call is the one the planted failure raises out of, and the three after
  // it write to the stream that failure ended
  for (const level of ${JSON.stringify(recordLevels)}) {
    try {
      log[level]({
        source: 'core',
        message: 'the ' + level + ' record that meets the failure',
      });
      console.log('[host] the ' + level + ' call returned');
    } catch (error) {
      console.log(
        '[host] the ' + level + ' call threw ' + (error.code ?? error.name)
      );
    }
  }

  await waitFor(() => (log.fileErrors().length > 0 ? true : undefined));
  console.log('[host] waited ' + (Date.now() - startedAt) + 'ms');
  log.info({ source: 'core', message: 'a record after the failure' });
  console.log('[host] alive, fileErrors ' + JSON.stringify(log.fileErrors()));
  console.log('[host] close ' + JSON.stringify(await log.close()));
}
`;
}

/** Runs one application that meets a failure of the log file. */
async function runHost(props: {
  kase: HostCase | 'uncaught';
  hasProcessErrorHandlers: boolean;
}): Promise<HostRun> {
  const hostDir = Path.join(
    options.dataDir,
    'hosts',
    `${props.kase}-${String(props.hasProcessErrorHandlers)}`
  );
  const dataDir = Path.join(hostDir, 'data');
  const hookPath = Path.join(hostDir, 'resolve-typescript.mjs');
  const scriptPath = Path.join(hostDir, 'host.mjs');
  await Fs.outputFile(hookPath, typeScriptHook);
  await Fs.outputFile(
    scriptPath,
    hostScript({ ...props, dataDir, waitBound: logDrainTimeoutMs })
  );

  return new Promise<HostRun>((resolve) => {
    execFile(
      process.execPath,
      [
        '--import',
        `data:text/javascript,import { register } from "node:module"; register(${JSON.stringify(
          pathToFileURL(hookPath).href
        )});`,
        scriptPath,
      ],
      { encoding: 'utf8', timeout: hostRunMs },
      (error: ExecFileException | null, stdout, stderr) => {
        resolve({
          exitCode:
            error === null
              ? 0
              : typeof error.code === 'number'
                ? error.code
                : null,
          output: `${stdout}${stderr}`,
          dataDir,
        });
      }
    );
  });
}

/**
 * Every host of Core keeps running through a failure of its log file, and
 * says what the failure was. Each case plants a real `fs` failure of one
 * step and runs the host as a process of its own, because what used to end
 * it was `process.exit(1)` inside winston's exception handler.
 */
describe('an application whose log file fails', function () {
  for (const hasProcessErrorHandlers of [true, false]) {
    // A mode decides nothing about reading or writing a file on Windows, so
    // the cases a mode plants are the cases that cannot run there. The
    // start case plants a file instead and runs everywhere, which is the
    // one macOS answers with the rotator's own throw
    for (const kase of hostCases) {
      it.skipIf(
        process.platform === 'win32' &&
          (kase === 'archive' || needsFileModes.has(kase))
      )(
        `keeps running and names the failure, ${kase}, with the process error handlers ${hasProcessErrorHandlers ? 'on' : 'off'}`,
        async function () {
          const run = await runHost({ kase, hasProcessErrorHandlers });

          // The console transport colorizes its level, so a line is read
          // from the label on rather than from the level
          const labels = [
            ...run.output.matchAll(/Error on the log file: ([A-Z_]+)/g),
          ].map((match) => match[1]);

          expect(run.exitCode, `The host did not survive:\n${run.output}`).toBe(
            0
          );
          expect(run.output).toContain('[host] alive');
          for (const level of recordLevels) {
            expect(
              run.output,
              `A ${level} record never hands its caller what the log file raised, which is the only level a host owns.`
            ).toContain(`[host] the ${level} call returned`);
          }
          expect(
            labels,
            'Core writes the failure on its own console for every host, which is what a CLI and a build show.'
          ).not.toHaveLength(0);
          expect(
            [...new Set(labels)],
            'One record per distinct label is what keeps a record of the failure from raising the next one for ever.'
          ).toHaveLength(labels.length);
          expect(run.output).toMatch(/fileErrors \["[A-Z_]+"/);
          expect(
            labels.join(' '),
            'The record carries the label rather than the message, which names the log file.'
          ).not.toContain(Path.join(run.dataDir, 'logs'));
          expect(
            run.output,
            'A transport that never answers its write callback stalls the close, which gives up on the log file after its bound.'
          ).toContain('[host] close {"isFinished":true');
          expect(
            run.output,
            'The wait is bounded by what a drain was measured to take, so a host that runs out of it says so.'
          ).not.toContain('[host] the wait ran out');
        }
      );
    }
  }

  it('still ends on an uncaught error of the application itself', async function () {
    // What `log.hasProcessErrorHandlers` is for, and what a listener on the
    // logger must not take over: Core writes the exception into the log file
    // and winston ends the process, as the docs say
    const run = await runHost({
      kase: 'uncaught',
      hasProcessErrorHandlers: true,
    });

    expect(run.exitCode, run.output).toBe(1);
    expect(run.output).toContain('[host] started');
    expect(
      run.output,
      'The log file did not fail, so nothing about it belongs in the answer.'
    ).toContain('fileErrors []');
    const logs = Path.join(run.dataDir, 'logs');
    const name = (await Fs.readdir(logs)).find((file) => file.endsWith('.log'));
    expect(await Fs.readFile(Path.join(logs, name ?? ''), 'utf8')).toContain(
      'uncaughtException: the application itself failed'
    );
  });
});

/**
 * The winston logger a LogService writes through, which is private to it.
 *
 * An `error` event carrying no transport of its own reaches the logger
 * alone, and `logger` is the part a record then names.
 */
function loggerOf(log: LogService): Logger {
  return (log as unknown as { logger: Logger }).logger;
}

/**
 * An application whose console cannot be written: its standard output is a
 * pipe whose reader went away, which is the real failure behind the 20789
 * records of contributing/logging.md rather than an emitted one.
 *
 * It keeps writing until the log file holds the record of the failure,
 * because the first record can reach the pipe before the reader goes.
 */
function consoleHostScript(props: {
  dataDir: string;
  hasProcessErrorHandlers: boolean;
  waitBound: number;
}): string {
  return `
import Fs from 'node:fs';
import Path from 'node:path';
import { pathToFileURL } from 'node:url';

const { LogService } = await import(
  pathToFileURL(${JSON.stringify(Path.join(sourceDir, 'LogService.ts'))}).href
);
const { createPathTo } = await import(
  pathToFileURL(${JSON.stringify(Path.join(sourceDir, '..', 'util', 'node.ts'))}).href
);

const dir = ${JSON.stringify(props.dataDir)};
const pathTo = createPathTo(dir);
const log = new LogService(
  {
    log: {
      level: 'debug',
      hasProcessErrorHandlers: ${String(props.hasProcessErrorHandlers)},
    },
    cache: true,
    cloud: { url: 'https://api.elek.io', gitUrl: 'https://*.git.elek.io' },
    dataDir: dir,
    isReadOnly: false,
  },
  pathTo
);

const holdsTheFailure = () =>
  Fs.readdirSync(pathTo.logs)
    .filter((name) => name.endsWith('.log'))
    .some((name) =>
      Fs.readFileSync(Path.join(pathTo.logs, name), 'utf8').includes(
        'Error on the console'
      )
    );

const until = Date.now() + ${String(props.waitBound)};
for (let round = 0; holdsTheFailure() === false && Date.now() < until; round += 1) {
  log.info({ source: 'core', message: 'a record number ' + round });
  await new Promise((resolve) => setTimeout(resolve, 20));
}
await log.close();
`;
}

/** Runs one application whose standard output nobody reads any more. */
async function runConsoleHost(hasProcessErrorHandlers: boolean): Promise<{
  exitCode: number | null;
  records: string;
  stderr: string;
}> {
  const hostDir = Path.join(
    options.dataDir,
    'hosts',
    `console-${String(hasProcessErrorHandlers)}`
  );
  const dataDir = Path.join(hostDir, 'data');
  const hookPath = Path.join(hostDir, 'resolve-typescript.mjs');
  const scriptPath = Path.join(hostDir, 'host.mjs');
  await Fs.outputFile(hookPath, typeScriptHook);
  await Fs.outputFile(
    scriptPath,
    consoleHostScript({
      dataDir,
      hasProcessErrorHandlers,
      waitBound: logDrainTimeoutMs,
    })
  );

  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        '--import',
        `data:text/javascript,import { register } from "node:module"; register(${JSON.stringify(
          pathToFileURL(hookPath).href
        )});`,
        scriptPath,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    // The reader of the host's standard output goes away, so every write
    // the console transport makes raises on the stream Node hands it
    child.stdout.destroy();
    const killer = setTimeout(() => child.kill('SIGKILL'), hostRunMs);
    child.on('exit', (code) => {
      clearTimeout(killer);
      const logs = Path.join(dataDir, 'logs');
      const names = Fs.existsSync(logs)
        ? Fs.readdirSync(logs).filter((name) => name.endsWith('.log'))
        : [];
      resolve({
        exitCode: code,
        records: names
          .map((name) => Fs.readFileSync(Path.join(logs, name), 'utf8'))
          .join(''),
        stderr,
      });
    });
  });
}

/**
 * The console failing is the mirror of the log file failing: the durable
 * sink is the one that can still record it. A write to a pipe whose reader
 * went away raises on the stream Node hands the console transport, which
 * reaches neither that transport nor the logger.
 */
describe('a tail while the log file fails', function () {
  it('answers what it could read rather than the fs error of the read', async function () {
    // The survival path is what makes this reachable: a host that used to
    // end before any call now asks for a tail, and the `fs` error of
    // reading the directory carries its absolute path, which sits under
    // the home directory by default
    const dataDir = Path.join(options.dataDir, 'tail-of-a-file');
    const ownPathTo = createPathTo(dataDir);
    await Fs.outputFile(
      ownPathTo.logs,
      'a file where the logs directory belongs'
    );
    const log = new LogService({ ...options, dataDir }, ownPathTo);
    onTestFinished(async function () {
      await log.close();
    });

    const tail = await log.tail();

    expect(tail.encoding).toBe('gzip+base64');
    expect(tail.isTruncated).toBe(false);
    expect(
      gunzipSync(Buffer.from(tail.data, 'base64')).toString('utf8'),
      'No log file could be read, so the tail carries no record of one.'
    ).toBe('');
    expect(
      JSON.stringify(tail),
      'A tail carries no path of its own, let alone the one the read failed on.'
    ).not.toContain(dataDir);
  });
});

describe('a console that cannot be written', function () {
  for (const hasProcessErrorHandlers of [true, false]) {
    it(`leaves the application running and the log file holds what failed, with the process error handlers ${hasProcessErrorHandlers ? 'on' : 'off'}`, async function () {
      const run = await runConsoleHost(hasProcessErrorHandlers);

      expect(
        run.exitCode,
        `The host did not survive its own console:\n${run.stderr}`
      ).toBe(0);
      expect(
        run.records,
        'The log file is the sink that did not fail, so it is where the failure is recorded.'
      ).toMatch(
        /"level":"error","severityNumber":17,"message":"Error on the console: [A-Z_]+"/
      );
    });
  }
});

describe('LogService payload', function () {
  it('refuses a key it does not know, naming it', function () {
    // TypeScript does not check a key in a spread, which is how a
    // misspelled one reaches a log call at all. Dropped, `mta` wrote a
    // record without the attributes it was given
    const log = new LogService(options, pathTo);
    onTestFinished(async function () {
      await log.close();
    });

    expect(() =>
      log.info({
        source: 'core',
        message: 'A record with a misspelled meta',
        // @ts-expect-error the key the schema is there to catch
        mta: { 'elek.project.id': uuid() },
      })
    ).toThrow('mta');
  });

  it('still formats the console line of a record it took', function () {
    // The console formatter reads the record back through the same schema,
    // so a key it does not know would print the plain fallback rather than
    // the formatted line
    const { transportsByPart } = LogService.createTransports(options, pathTo);

    const formatted = transportsByPart.get('console')?.format?.transform({
      level: 'info',
      message: 'A console record',
      timestamp: '10:11:12',
      [Symbol.for('level')]: 'info',
      [Symbol.for('splat')]: [{ source: 'core', meta: undefined }],
    });

    expect(String(Reflect.get(formatted ?? {}, Symbol.for('message')))).toMatch(
      /\[core\].*info.*: A console record/
    );
  });
});

describe('LogService writes after close', function () {
  it('drops a record instead of throwing at the ended stream', function () {
    // Teardown races the last in-flight service call, and a host that logs
    // through core.logger may still hold it after dispose()
    const log = new LogService(options, pathTo);

    return log.close().then(() => {
      expect(() =>
        log.info({ source: 'core', message: 'after close' })
      ).not.toThrow();
    });
  });

  it('still rejects a malformed payload', function () {
    const log = new LogService(options, pathTo);

    return log.close().then(() => {
      // @ts-expect-error a source the union does not carry, which is what
      // the schema is there to catch whether or not teardown has run
      expect(() => log.info({ source: 42, message: 'after close' })).toThrow();
    });
  });
});

describe('LogService exception handling', function () {
  it('does not let the console transport handle exceptions', function () {
    // The console transport writing an uncaught exception to a stdout that
    // is itself broken is what closed the loop: an EPIPE from the console
    // write became a new uncaughtException, which winston wrote to the
    // console again, 5450 times a second for 13 minutes. See
    // contributing/logging.md.
    const handlers = LogService.createTransports(
      options,
      pathTo
    ).transports.filter((transport) => transport.handleExceptions === true);

    expect(handlers).toHaveLength(1);
    expect(handlers[0]).toBeInstanceOf(DailyRotateFile);
  });

  it('does not let the console transport handle rejections either', function () {
    const handlers = LogService.createTransports(
      options,
      pathTo
    ).transports.filter((transport) => transport.handleRejections === true);

    expect(handlers).toHaveLength(1);
    expect(handlers[0]).toBeInstanceOf(DailyRotateFile);
  });

  it('keeps the durable sink handling them, so nothing is lost', function () {
    const { rotatingFile } = LogService.createTransports(options, pathTo);

    expect(rotatingFile?.handleExceptions).toBe(true);
    expect(rotatingFile?.handleRejections).toBe(true);
  });
});

describe('LogService process error handlers', function () {
  it('leaves the transport flags off when opted out, which is what winston keys on', function () {
    const { transports } = LogService.createTransports(
      { ...options, log: { ...options.log, hasProcessErrorHandlers: false } },
      pathTo
    );

    expect(
      transports.filter((transport) => transport.handleExceptions === true)
    ).toHaveLength(0);
    expect(
      transports.filter((transport) => transport.handleRejections === true)
    ).toHaveLength(0);
  });

  it('registers them by default, which is what Core has always done', async function () {
    const baseUncaught = process.listenerCount('uncaughtException');
    const baseUnhandled = process.listenerCount('unhandledRejection');

    const log = new LogService(options, pathTo);

    expect(process.listenerCount('uncaughtException')).toBe(baseUncaught + 1);
    expect(process.listenerCount('unhandledRejection')).toBe(baseUnhandled + 1);
    await log.close();
  });

  it('registers none when the host owns its own error handling', async function () {
    // What the Astro entry does. Inside a build the host owns the process,
    // and Core taking it over is what let one broken pipe run away.
    const baseUncaught = process.listenerCount('uncaughtException');
    const baseUnhandled = process.listenerCount('unhandledRejection');

    const log = new LogService(
      { ...options, log: { ...options.log, hasProcessErrorHandlers: false } },
      pathTo
    );

    expect(process.listenerCount('uncaughtException')).toBe(baseUncaught);
    expect(process.listenerCount('unhandledRejection')).toBe(baseUnhandled);
    await log.close();
  });

  it('hands the process handlers back as soon as the log file fails', function () {
    // A log file that failed is no sink for an uncaught exception, and
    // winston writes one to no other transport. Keeping its handler would
    // leave an application that threw running, with the error written
    // nowhere, where Node's own default ends it and prints the stack
    const baseUncaught = process.listenerCount('uncaughtException');
    const baseUnhandled = process.listenerCount('unhandledRejection');
    const { log, rotatingFile } = logServiceWithItsFile();
    onTestFinished(async function () {
      await log.close();
    });

    expect(process.listenerCount('uncaughtException')).toBe(baseUncaught + 1);
    raise(rotatingFile, archiveFailed());

    expect(process.listenerCount('uncaughtException')).toBe(baseUncaught);
    expect(process.listenerCount('unhandledRejection')).toBe(baseUnhandled);
  });

  it('leaves no process handler behind when a transport raises after the close', async function () {
    // winston adds a transport that raised back on the logger, and `add`
    // registers the process-level handlers again for a transport that
    // declares them. A host that disposed would carry Core's handlers
    // after all, which `dispose()` says it does not
    const baseUncaught = process.listenerCount('uncaughtException');
    const baseUnhandled = process.listenerCount('unhandledRejection');
    const { log, rotatingFile } = logServiceWithItsFile();

    await log.close();
    raise(rotatingFile, archiveFailed());

    expect(process.listenerCount('uncaughtException')).toBe(baseUncaught);
    expect(process.listenerCount('unhandledRejection')).toBe(baseUnhandled);
  });

  it('closes cleanly when it registered none', async function () {
    const baseUncaught = process.listenerCount('uncaughtException');

    const log = new LogService(
      { ...options, log: { ...options.log, hasProcessErrorHandlers: false } },
      pathTo
    );
    await log.close();

    expect(process.listenerCount('uncaughtException')).toBe(baseUncaught);
  });
});

/**
 * `core.logger.mask()` is what an application showing text Core wrote runs
 * it through, so it keeps no copy of these rules. See
 * contributing/logging.md.
 */
describe('the masker an application can call', function () {
  it('masks a credential, an address and this process home directory', async function () {
    const log = new LogService(options, pathTo);
    const home = Os.homedir();

    expect(
      log.mask(
        `Cloning https://nils:ghp_notreal@github.com/a/b.git into ${Path.join(home, 'elek.io')}`
      )
    ).toBe(
      `Cloning https://[redacted]@github.com/a/b.git into ${Path.join('~', 'elek.io')}`
    );
    expect(log.mask('mara@autohaus-ebersfelde.de: Permission denied')).toBe(
      '[email]: Permission denied'
    );
    expect(log.mask('Remote git@github.com:elek-io/core.git')).toBe(
      'Remote git@github.com:elek-io/core.git'
    );
    await log.close();
  });

  it('runs the rules a tail runs, rather than a copy of them', async function () {
    const log = new LogService(options, pathTo);
    const scrub = LogService.createLogScrubber({
      homedir: Os.homedir(),
      platform: process.platform,
    });
    const text = `git commit --author=John Doe <john.doe@test.com> in ${Os.homedir()} from https://nils:ghp_notreal@github.com/a/b.git`;

    expect(log.mask(text)).toBe(
      scrub({
        timestamp: '2026-08-21T14:02:11.000Z',
        level: 'info',
        severityNumber: 9,
        message: text,
        resource: {
          'service.name': 'core',
          'service.version': '0.0.0',
          'os.type': 'linux',
          'host.arch': 'amd64',
        },
      }).message
    );
    await log.close();
  });

  it('answers any string without throwing, since it guards text it did not build', async function () {
    const log = new LogService(options, pathTo);
    const strange = [
      '',
      ' ',
      '[]{}()*+?^$|\\',
      '%',
      '%E0%A4%A',
      '\u{1F600}',
      '\uD800',
      'a@b',
      'https://',
      '@'.repeat(500),
      'x'.repeat(100_000),
    ];

    for (const text of strange) {
      expect(typeof log.mask(text)).toBe('string');
    }
    await log.close();
  });
});
