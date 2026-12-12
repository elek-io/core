import Fs from 'fs-extra';
import NodeFs from 'node:fs';
import Os from 'node:os';
import Path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type DailyRotateFile from 'winston-daily-rotate-file';
import { LocalApi } from '../api/index.js';
import ElekIoCore from '../index.node.js';
import { logRecordSchema, type LogRecord } from '../schema/logSchema.js';
import { LogService } from '../service/LogService.js';
import { GitCredentialRelay } from '../util/gitCredentialRelay.js';
import { uuid } from '../util/shared.js';
import { finishesWithin, TEARDOWN_BOUND_MS } from '../util/teardown.js';
import {
  cleanupTimeoutMs,
  hungTeardownMs,
  slowestLogDrainMs,
} from './budgets.js';
import sharedCore from './setup.js';
import { removeTree } from './sweep.js';
import { cleanUpTmpCore } from './util.js';

/**
 * Drives every teardown step into never finishing, which is what a cleanup
 * looks like when one of its steps stops coming back.
 *
 * Each perturbation costs its bound in real time. Faking the timers would
 * take that back and leave the real IO of the steps around it unscheduled,
 * so the bounds are waited out instead.
 *
 * @see ../../contributing/testing.md
 */

/**
 * The level a packaged host runs at, stated rather than resolved, so the
 * record a stall writes is written whatever ELEK_IO_LOG_LEVEL says. Every
 * Core below keeps the process handlers a host gets, and is disposed.
 */
const log = { level: 'info' } as const;

/**
 * By when a step Core gave up on has to have been given up on.
 *
 * The bound itself plus the margin the suite's own cleanup measurement
 * carries, because what is read here is the give-up rather than a wait for
 * something hung. `hungTeardownMs` is three times the bound, so a bound that
 * regressed to twice it would pass that.
 */
const gaveUpByMs = TEARDOWN_BOUND_MS + cleanupTimeoutMs;

/** A never settling promise, standing in for a handle nothing releases. */
function neverFinishes(): Promise<never> {
  return new Promise<never>(() => {});
}

/**
 * A data directory of its own, removed once the perturbation is restored.
 *
 * The removal retries like the suite's own, because the transport a stuck
 * log file test ends by hand can still hold the file it wrote.
 */
function tmpDataDir(): string {
  const dataDir = Path.join(Os.tmpdir(), `elek-io-core-teardown-${uuid()}`);
  onTestFinished(async () => {
    vi.restoreAllMocks();
    await removeTree(dataDir);
  });
  return dataDir;
}

/**
 * A Core one of whose log transports never emits `finish`, which is what
 * winston waits for on every transport before it emits its own, and the
 * rotating file it writes through, which is where an `fs` error arrives.
 *
 * A stuck file is ended for real once the test is done, so removing the
 * data directory cannot meet a file another handle still holds.
 */
function coreWithAStuckTransport(
  dataDir: string,
  stuck: 'file' | 'console'
): { core: ElekIoCore; rotatingFile: DailyRotateFile } {
  const createTransports = LogService.createTransports.bind(LogService);
  let rotatingFile: DailyRotateFile | undefined;
  vi.spyOn(LogService, 'createTransports').mockImplementation(
    (options, pathTo) => {
      const built = createTransports(options, pathTo);
      rotatingFile = built.rotatingFile;
      const transport = built.transportsByPart.get(stuck);
      if (transport !== undefined) {
        vi.spyOn(transport, 'end').mockImplementation(() => transport);
      }
      return built;
    }
  );
  onTestFinished(async () => {
    vi.restoreAllMocks();
    const file = rotatingFile;
    await finishesWithin(
      new Promise<void>((resolve) => {
        if (file === undefined || stuck !== 'file') {
          resolve();
          return;
        }
        file.once('finish', () => resolve());
        file.end();
      }),
      hungTeardownMs
    );
  });

  const core = new ElekIoCore({ dataDir, log });
  if (rotatingFile === undefined) {
    throw new Error('the Core built no rotating log file to hand back');
  }

  return { core, rotatingFile };
}

/**
 * Raises an error on the log file, the way a failed rotation does, and waits
 * for the end that error causes.
 *
 * Node unpipes a transport that raised and winston bubbles the error onto a
 * logger carrying no listener of its own, so the emit throws, once Core has
 * recorded what it was. What is left is a part that ended long before the
 * close, which is the ordinary shape of a failed rotation.
 */
function raiseAndAwaitTheFilesEnd(
  transport: DailyRotateFile
): Promise<boolean> {
  const ended = new Promise<void>((resolve) => {
    transport.once('finish', () => resolve());
  });
  try {
    transport.emit(
      'error',
      Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
    );
  } catch {
    // What the logger rethrew, which is not what any of this asserts
  }

  return finishesWithin(ended, hungTeardownMs);
}

/** The records of a Core's log directory, in the order they were written. */
async function readRecords(dir: string): Promise<LogRecord[]> {
  const names = await Fs.readdir(dir);
  const contents = await Promise.all(
    names
      .filter((name) => name.endsWith('.log'))
      .map((name) => Fs.readFile(Path.join(dir, name), 'utf8'))
  );

  return contents
    .join('\n')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line): unknown => JSON.parse(line))
    .map((line) => logRecordSchema.parse(line));
}

/**
 * Holds every write a file stream makes back for the slowest drain of a log
 * record measured, so a record reaches its file well after the stream took
 * it, which is what a slow runner does to the last ones. Restored with the
 * other mocks once the test is done.
 */
function holdBackFileWrites(): void {
  const { write, writev } = NodeFs;
  vi.spyOn(NodeFs, 'write').mockImplementation((...args) => {
    setTimeout(() => write(...args), slowestLogDrainMs);
  });
  vi.spyOn(NodeFs, 'writev').mockImplementation((...args) => {
    setTimeout(() => writev(...args), slowestLogDrainMs);
  });
}

describe('a step of dispose that never finishes', function () {
  it('names the local API, and leaves a record saying so', async function () {
    const dataDir = tmpDataDir();
    const stalling = new ElekIoCore({ dataDir, log });
    vi.spyOn(LocalApi.prototype, 'stop').mockReturnValue(neverFinishes());

    const disposing = stalling.dispose();
    expect(
      await finishesWithin(disposing, hungTeardownMs),
      'dispose() did not resolve, so nothing bounded the step'
    ).toBe(true);
    expect((await disposing).stalledSteps).toEqual(['api']);

    const stalls = (await readRecords(stalling.util.pathTo.logs)).filter(
      (record) => record.attributes?.['elek.teardown.step'] !== undefined
    );
    expect(stalls.map((record) => [record.level, record.message])).toEqual([
      [
        'warn',
        `Gave up on the local API after ${TEARDOWN_BOUND_MS}ms while disposing elek.io Core`,
      ],
    ]);
    expect(stalls[0]?.attributes).toMatchObject({
      'elek.teardown.step': 'api',
      'elek.duration_ms': TEARDOWN_BOUND_MS,
    });
  });

  it('names the credential relay, and closes the logger anyway', async function () {
    const dataDir = tmpDataDir();
    const stalling = new ElekIoCore({ dataDir, log });
    vi.spyOn(GitCredentialRelay.prototype, 'close').mockReturnValue(
      neverFinishes()
    );
    holdBackFileWrites();

    const disposing = stalling.dispose();
    expect(
      await finishesWithin(disposing, hungTeardownMs),
      'dispose() did not resolve, so nothing bounded the step'
    ).toBe(true);
    expect((await disposing).stalledSteps).toEqual(['relay']);

    const messages = (await readRecords(stalling.util.pathTo.logs)).map(
      (record) => record.message
    );
    expect(messages).toContain(
      `Gave up on the credential relay after ${TEARDOWN_BOUND_MS}ms while disposing elek.io Core`
    );
    // The logger ran after the stalled step and flushed, which is what put
    // the record above on disk
    expect(messages).toContain('Disposing elek.io Core');
  });

  it('names the logger and the part of its close that never finished', async function () {
    const dataDir = tmpDataDir();
    // Other test files share this worker process, so the counts below are
    // read as deltas rather than as absolutes
    const uncaught = process.listenerCount('uncaughtException');
    const unhandled = process.listenerCount('unhandledRejection');
    const { core: stalling } = coreWithAStuckTransport(dataDir, 'file');

    const disposing = stalling.dispose();
    expect(
      await finishesWithin(disposing, hungTeardownMs),
      'dispose() did not resolve, so nothing bounded the step'
    ).toBe(true);
    // No record of its own can name this, so what dispose() hands back is
    // the only place a host reads it
    expect(await disposing).toEqual({
      stalledSteps: ['logger'],
      loggerStall: { waitingFor: ['file', 'logger'], errors: [] },
    });
    // The same bounded result every later caller of close() gets back
    expect(await stalling.logger.close()).toEqual({
      isFinished: false,
      waitingFor: ['file', 'logger'],
      errors: [],
    });
    // close() unhandles before it ends the stream, so a flush nobody waits
    // for any more still hands the process-level handlers back
    expect([
      process.listenerCount('uncaughtException'),
      process.listenerCount('unhandledRejection'),
    ]).toEqual([uncaught, unhandled]);
    // A host disposing on quit and again on a signal waits for nothing the
    // first call already gave up on
    const startedAt = Date.now();
    expect((await stalling.dispose()).stalledSteps).toEqual(['logger']);
    expect(Date.now() - startedAt).toBeLessThan(TEARDOWN_BOUND_MS);
  });

  it('hands on every part and every error the close reported', async function () {
    const dataDir = tmpDataDir();
    // A rotation that failed while Core ran and a console nothing comes back
    // from, which is a close given up on with an error behind it
    const { core: stalling, rotatingFile } = coreWithAStuckTransport(
      dataDir,
      'console'
    );

    expect(
      await raiseAndAwaitTheFilesEnd(rotatingFile),
      'The error has to end the log file, or the part that ended before the close is not what this reads.'
    ).toBe(true);

    expect(await stalling.dispose()).toEqual({
      stalledSteps: ['logger'],
      // The log file ended on the unpipe its error caused, so what is named
      // is the end nothing came back from rather than the part that raised
      loggerStall: { waitingFor: ['console', 'logger'], errors: ['ENOSPC'] },
    });
  });

  it('rejects when a step fails rather than reporting a stall', async function () {
    const dataDir = tmpDataDir();
    const failing = new ElekIoCore({ dataDir, log });
    vi.spyOn(LocalApi.prototype, 'stop').mockRejectedValue(
      new Error('the port is gone')
    );

    await expect(failing.dispose()).rejects.toThrow('the port is gone');

    vi.restoreAllMocks();
    expect(await failing.dispose()).toEqual({
      stalledSteps: [],
      loggerStall: null,
    });
  });
});

describe('the bound of a step', function () {
  /** The timers of this worker that are keeping its event loop alive. */
  function referencedTimers(): number {
    return process
      .getActiveResourcesInfo()
      .filter((resource) => resource === 'Timeout').length;
  }

  it('holds the event loop, so an idle host cannot exit past it', function () {
    let finish = (): void => {};
    const work = new Promise<void>((resolve) => {
      finish = resolve;
    });

    // Read with nothing awaited in between, so no other timer of this
    // worker can appear or go between the two readings
    const before = referencedTimers();
    const bounded = finishesWithin(work, hungTeardownMs);
    const waiting = referencedTimers();

    expect(
      waiting - before,
      'An unreferenced bound only holds while something else keeps the loop alive, so a host with nothing left to do would exit before dispose() resolved and report nothing.'
    ).toBe(1);

    finish();
    return bounded.then((finished) => {
      expect(finished).toBe(true);
      expect(
        referencedTimers(),
        'A bound that is no longer waited on has to be cleared, or finishing work still costs the bound.'
      ).toBe(before);
    });
  });
});

describe('the bound a consumer reads', function () {
  it('is the one Core gives a step', async function () {
    const usage = Path.join(
      Path.dirname(fileURLToPath(import.meta.url)),
      '../../docs/usage.md'
    );

    expect(
      await Fs.readFile(usage, 'utf8'),
      'A consumer sizes their own shutdown on this number, so the doc has to carry the bound Core runs on.'
    ).toContain(`${TEARDOWN_BOUND_MS.toLocaleString('en-US')}ms`);
  });
});

describe("the cleanup of a test's Core", function () {
  it('fails in seconds naming a dispose step that never finished', async function () {
    const dataDir = tmpDataDir();
    const stalling = new ElekIoCore({ dataDir, log });
    vi.spyOn(LocalApi.prototype, 'stop').mockReturnValue(neverFinishes());

    const startedAt = Date.now();
    await expect(cleanUpTmpCore(stalling, dataDir)).rejects.toThrow(
      'gave up on: local API'
    );

    expect(Date.now() - startedAt).toBeLessThan(hungTeardownMs);
    // Every step after the stalled one still ran
    expect(await Fs.pathExists(dataDir)).toBe(false);
  });

  it('fails in seconds naming the credential relay', async function () {
    const dataDir = tmpDataDir();
    const stalling = new ElekIoCore({ dataDir, log });
    vi.spyOn(GitCredentialRelay.prototype, 'close').mockReturnValue(
      neverFinishes()
    );

    const startedAt = Date.now();
    await expect(cleanUpTmpCore(stalling, dataDir)).rejects.toThrow(
      'gave up on: credential relay'
    );

    expect(Date.now() - startedAt).toBeLessThan(hungTeardownMs);
    expect(await Fs.pathExists(dataDir)).toBe(false);
  });

  it('fails in seconds naming the logger and what its close waited for', async function () {
    const dataDir = tmpDataDir();
    const { core: stalling } = coreWithAStuckTransport(dataDir, 'file');

    const startedAt = Date.now();
    // The stuck transport still holds the log file, so the directory is
    // left to the helper above, which ends the transport for real first
    const failure = await cleanUpTmpCore(
      stalling,
      dataDir,
      async () => {}
    ).then(
      () => 'the cleanup resolved, so nothing named the stalled step',
      (error: unknown) => (error instanceof Error ? error.message : '')
    );

    expect(failure).toContain('gave up on: logger');
    expect(failure).toContain(
      'Closing the logger was waiting for: log file, logger.'
    );
    expect(
      failure,
      'Nothing here reads whether the close is still waiting, so the failure cannot say it is.'
    ).not.toContain('still waiting');
    expect(
      Date.now() - startedAt,
      'The cleanup has to fail at the bound Core gives a step, or it reports a bound that regressed as one that held.'
    ).toBeLessThan(gaveUpByMs);
  });

  it('fails naming what the transports raised', async function () {
    const dataDir = tmpDataDir();
    const { core: stalling, rotatingFile } = coreWithAStuckTransport(
      dataDir,
      'console'
    );

    expect(
      await raiseAndAwaitTheFilesEnd(rotatingFile),
      'The error has to end the log file, or the part that ended before the close is not what this reads.'
    ).toBe(true);
    // The removal is not what this reads, so the directory is left to the
    // helper above
    const failure = await cleanUpTmpCore(
      stalling,
      dataDir,
      async () => {}
    ).then(
      () => 'the cleanup resolved, so nothing named the stalled step',
      (error: unknown) => (error instanceof Error ? error.message : '')
    );

    expect(failure).toContain('gave up on: logger');
    expect(failure).toContain(
      'Closing the logger was waiting for: console, logger.'
    );
    expect(
      failure,
      'A rotation that failed is the clue the record Core cannot write would have carried, so the failure has to name it.'
    ).toContain('Its transports raised: ENOSPC.');
  });

  it('fails in seconds naming the data directory', async function () {
    const dataDir = tmpDataDir();
    const stalling = new ElekIoCore({ dataDir, log });

    const startedAt = Date.now();
    await expect(
      cleanUpTmpCore(stalling, dataDir, () => neverFinishes())
    ).rejects.toThrow('gave up on: data directory');

    expect(Date.now() - startedAt).toBeLessThan(hungTeardownMs);
    // Whoever reads the log of a failed run finds the step there too. The
    // shared Core writes it, because the test's own logger is closed by
    // then, and winston has no per transport flush, so the read repeats
    await vi.waitFor(
      async () => {
        const records = await readRecords(sharedCore.util.pathTo.logs);
        expect(
          records.map((record) => [record.level, record.message])
        ).toContainEqual([
          'error',
          "The cleanup of a test's Core gave up on: data directory",
        ]);
      },
      { timeout: hungTeardownMs, interval: 20 }
    );
  });

  it('fails nothing when a step is only slow', async function () {
    const dataDir = tmpDataDir();
    const slow = new ElekIoCore({ dataDir, log });
    // A fraction of the bound rather than a hair under it, so no jitter on
    // a slow runner can turn a slow step into a reported stall
    const slowly = async (path: string) => {
      await new Promise((resolve) => setTimeout(resolve, cleanupTimeoutMs / 3));
      await Fs.remove(path);
    };

    await expect(
      cleanUpTmpCore(slow, dataDir, slowly)
    ).resolves.toBeUndefined();
    expect(await Fs.pathExists(dataDir)).toBe(false);
  });

  it('fails nothing while a log file in the directory is still held', async function () {
    const dataDir = tmpDataDir();
    const held = new ElekIoCore({ dataDir, log });
    // Disposed first, so what the removal meets is the contention below
    // rather than whatever the steps before it cost on a slow runner
    expect(await held.dispose()).toEqual({
      stalledSteps: [],
      loggerStall: null,
    });
    // A file put back into the log directory stands in for whatever held the
    // one a cleanup on Windows could not remove, which was never recorded.
    // The window is a fraction of the bound, so retries are left inside it
    // after the last file went back. Two writers, neither sleeping, so a
    // removal has no gap between two files to slip through
    const writingUntil = Date.now() + cleanupTimeoutMs / 6;
    let isWriting = true;
    const writers = [0, 1].map(async (writer) => {
      for (let round = 0; isWriting && Date.now() < writingUntil; round++) {
        await Fs.outputFile(
          Path.join(held.util.pathTo.logs, `held-${writer}-${round}.log`),
          'x'
        ).catch(() => undefined);
      }
    });

    await expect(cleanUpTmpCore(held, dataDir)).resolves.toBeUndefined();

    isWriting = false;
    await Promise.all(writers);
  });

  it('reports nothing when every step finishes', async function () {
    const dataDir = tmpDataDir();
    const finishing = new ElekIoCore({ dataDir, log });

    expect(await finishing.dispose()).toEqual({
      stalledSteps: [],
      loggerStall: null,
    });
    await expect(cleanUpTmpCore(finishing, dataDir)).resolves.toBeUndefined();
    expect(await Fs.pathExists(dataDir)).toBe(false);
  });
});
