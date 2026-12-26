import Fs from 'fs-extra';
import Os from 'node:os';
import Path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  logAttributeNames,
  logRecordSchema,
  logTailSchema,
  type LogRecord,
  type LogTail,
  type SaveLogTailProps,
} from '../schema/logSchema.js';
import {
  createBareRemoteOf,
  createProject,
  createTmpCore,
  expectTimestampBetween,
  tmpDirPath,
} from '../test/util.js';
import { CoreError } from '../util/shared.js';
import { LogService } from './LogService.js';

/**
 * `core.logger.tail()` reads a window of log files back and hands it over
 * as one gzipped blob. Everything it does is either about what a reader
 * needs (ordering, ids, counts) or about what must not leave the machine.
 * See contributing/logging.md.
 */
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const host = { 'os.type': 'linux', 'host.arch': 'amd64' };

/** A file name winston-daily-rotate-file would have written that many days ago */
function logFileName(daysAgo: number, extension = '.log'): string {
  const date = new Date(Date.now() - daysAgo * DAY_MS);
  return `${date.toISOString().slice(0, 10)}${extension}`;
}

function record(props: Partial<LogRecord> & { message: string }): LogRecord {
  return {
    timestamp: new Date(Date.now() - HOUR_MS).toISOString(),
    level: 'info',
    severityNumber: 9,
    resource: {
      'service.name': 'core',
      'service.version': '0.24.0',
      ...host,
    },
    ...props,
  };
}

async function seedLogFile(
  dir: string,
  name: string,
  lines: unknown[]
): Promise<void> {
  await Fs.mkdirp(dir);
  const body = `${lines
    .map((line) => (typeof line === 'string' ? line : JSON.stringify(line)))
    .join('\n')}\n`;
  const path = Path.join(dir, name);
  if (name.endsWith('.gz')) {
    await Fs.writeFile(path, gzipSync(Buffer.from(body, 'utf8')));
  } else {
    await Fs.writeFile(path, body, 'utf8');
  }
}

function recordsOf(tail: LogTail): LogRecord[] {
  return gunzipSync(Buffer.from(tail.data, 'base64'))
    .toString('utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line): unknown => JSON.parse(line))
    .map((line) => logRecordSchema.parse(line));
}

function messagesOf(tail: LogTail): string[] {
  return recordsOf(tail).map((entry) => entry.message);
}

/** A folder outside the data directory, which is where an app saves a file */
async function saveDir(): Promise<string> {
  const dir = tmpDirPath();
  await Fs.mkdirp(dir);
  return dir;
}

/** The comment lines a saved file opens with, which carry no record */
function headerOf(file: string): string[] {
  return file.split('\n').filter((line) => line.startsWith('#'));
}

function recordsOfFile(file: string): LogRecord[] {
  return file
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line): unknown => JSON.parse(line))
    .map((line) => logRecordSchema.parse(line));
}

function messagesOfFile(file: string): string[] {
  return recordsOfFile(file).map((entry) => entry.message);
}

/** The window the header says the file covers */
function windowOf(file: string): { from: string; to: string } {
  const covered = /^# Covers (\S+) to (\S+)\.$/m.exec(file);
  if (covered?.[1] === undefined || covered[2] === undefined) {
    throw new Error(`The file says no window: ${headerOf(file).join(' ')}`);
  }
  return { from: covered[1], to: covered[2] };
}

/** The `CoreError` a call answered with, or a failure when it answered none */
async function refusalOf(promise: Promise<unknown>): Promise<CoreError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught
  );
  if (error instanceof CoreError === false) {
    throw new Error(`The call was not refused: ${String(error)}`);
  }
  return error;
}

/** Every file below a directory with its size, so a write anywhere shows */
async function filesUnder(dir: string): Promise<string[]> {
  const entries = await Fs.readdir(dir, {
    withFileTypes: true,
    recursive: true,
  });
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const path = Path.join(entry.parentPath, entry.name);
        return `${Path.relative(dir, path)} ${(await Fs.stat(path)).size}`;
      })
  );
  return files.toSorted();
}

describe('the tail a report carries', function () {
  it('covers the last 24 hours and says how it is encoded', async function () {
    const { core } = createTmpCore();

    const tail = await core.logger.tail();

    expect(logTailSchema.safeParse(tail).success).toBe(true);
    expect(tail.encoding).toBe('gzip+base64');
    expect(Date.parse(tail.to) - Date.parse(tail.from)).toBe(DAY_MS);
    expect(tail.isTruncated).toBe(false);
  });

  it('marks in the log file where it ended, since the last lines can be missing', async function () {
    // winston hands a record to a write stream and has no per transport
    // flush, so a tail collected right after a crash can stop short of the
    // interesting lines. The marker says where it stopped
    const { core } = createTmpCore();

    const tail = await core.logger.tail();

    expect(messagesOf(tail)).toContain('Collecting a log tail');
  });

  it('reads an old plain file next to a gzipped one, oldest record first', async function () {
    // The transport only gzips on a rotation event while the process is
    // running, so closing the app leaves yesterday's file plain forever
    const { core } = createTmpCore();
    const logs = core.util.pathTo.logs;
    await seedLogFile(logs, logFileName(2), [
      record({
        message: 'older, still plain',
        timestamp: new Date(Date.now() - 4 * HOUR_MS).toISOString(),
      }),
    ]);
    await seedLogFile(logs, logFileName(1, '.log.gz'), [
      record({
        message: 'newer, rotated and gzipped',
        timestamp: new Date(Date.now() - 2 * HOUR_MS).toISOString(),
      }),
    ]);

    const messages = messagesOf(await core.logger.tail());

    expect(messages.indexOf('older, still plain')).toBeGreaterThanOrEqual(0);
    expect(messages.indexOf('older, still plain')).toBeLessThan(
      messages.indexOf('newer, rotated and gzipped')
    );
  });

  it('drops a record older than the window', async function () {
    const { core } = createTmpCore();
    await seedLogFile(core.util.pathTo.logs, logFileName(1), [
      record({
        message: 'inside the window',
        timestamp: new Date(Date.now() - 3 * HOUR_MS).toISOString(),
      }),
      record({
        message: 'outside the window',
        timestamp: new Date(Date.now() - 30 * HOUR_MS).toISOString(),
      }),
    ]);

    const messages = messagesOf(await core.logger.tail());

    expect(messages).toContain('inside the window');
    expect(messages).not.toContain('outside the window');
  });

  it('never opens a log file from a day the window cannot reach', async function () {
    // 30 days are kept and one of them measured 78 MB, so which files are
    // opened is the difference between a tail and a stall
    const { core } = createTmpCore();
    await seedLogFile(core.util.pathTo.logs, logFileName(10), [
      record({ message: 'ten days ago' }),
    ]);

    expect(messagesOf(await core.logger.tail())).not.toContain('ten days ago');
  });

  it('ignores the rotation audit file, whatever is in it', async function () {
    // The dotfile the transport keeps its rotation state in. It is named
    // for a hash rather than a day, and nothing in it is a log record
    const { core } = createTmpCore();
    const logs = core.util.pathTo.logs;
    await Fs.mkdirp(logs);
    await Fs.writeFile(
      Path.join(logs, '.52822b-audit.json'),
      JSON.stringify(record({ message: 'not a log file' })),
      'utf8'
    );

    const tail = await core.logger.tail();

    expect(logTailSchema.safeParse(tail).success).toBe(true);
    expect(messagesOf(tail).length).toBeGreaterThan(0);
    expect(messagesOf(tail)).not.toContain('not a log file');
  });

  it('gives up on a file that will not decompress and reads the rest', async function () {
    const { core } = createTmpCore();
    const logs = core.util.pathTo.logs;
    await Fs.mkdirp(logs);
    await Fs.writeFile(
      Path.join(logs, logFileName(2, '.log.gz')),
      Buffer.from('this was never gzipped'),
      'utf8'
    );
    await seedLogFile(logs, logFileName(1), [
      record({ message: 'the file that still reads' }),
    ]);

    expect(messagesOf(await core.logger.tail())).toContain(
      'the file that still reads'
    );
  });

  it('keeps the records a half written line sits next to', async function () {
    // A log file is read while it is being written, so the last line of it
    // is regularly half a record
    const { core } = createTmpCore();
    await seedLogFile(core.util.pathTo.logs, logFileName(1), [
      record({ message: 'before the damage' }),
      '{"timestamp":"2026-08-21T14:0',
      '',
      'not json at all',
      // Valid JSON, but nothing a log file ever wrote
      { hello: 'world' },
      record({ message: 'after the damage' }),
    ]);

    const messages = messagesOf(await core.logger.tail());

    expect(messages).toContain('before the damage');
    expect(messages).toContain('after the damage');
  });
});

describe('what a tail leaves behind', function () {
  it('takes the home directory out of a path and keeps the structure', async function () {
    const { core } = createTmpCore();
    const path = Path.join(
      Os.homedir(),
      'elek.io',
      'projects',
      'a3f',
      'collections',
      'b71.json'
    );
    await seedLogFile(core.util.pathTo.logs, logFileName(1), [
      record({
        message: `Created file "${path}"`,
        attributes: { 'file.path': path },
      }),
    ]);

    const created = recordsOf(await core.logger.tail()).find((entry) =>
      entry.message.startsWith('Created file')
    );

    // The path is the join key against the repository, so only the account
    // name comes out of it
    expect(created?.message).toContain(
      Path.join('~', 'elek.io', 'projects', 'a3f', 'collections', 'b71.json')
    );
    expect(created?.message).not.toContain(Os.homedir());
    expect(created?.attributes?.['file.path']).not.toContain(Os.homedir());
    expect(created?.attributes?.['redaction.masked.count']).toBe(2);
  });

  it('drops a key the meta of a host should not be carrying', async function () {
    // Desktop's meta arrives over IPC with a shape Core cannot type, so
    // the key names are all there is to go on
    const { core } = createTmpCore();
    await seedLogFile(core.util.pathTo.logs, logFileName(1), [
      record({
        message: 'Navigated',
        resource: { 'service.name': 'desktop', ...host },
        attributes: {
          accessToken: 'ghp_notreal',
          apiKey: 'sk-notreal',
          route: '/projects/a3f',
        },
      }),
    ]);

    const navigated = recordsOf(await core.logger.tail()).find(
      (entry) => entry.message === 'Navigated'
    );

    expect(navigated?.attributes).toEqual({
      route: '/projects/a3f',
      'redaction.redacted.count': 2,
    });
  });

  it('never drops a name Core declared, which is what makes the denylist safe', function () {
    // The denylist matches key names by substring and runs over every
    // record, so a Core attribute matching one would silently disappear
    const scrub = LogService.createLogScrubber({
      homedir: '/home/nils',
      platform: 'linux',
    });
    const attributes = Object.fromEntries(
      logAttributeNames.map((name) => [name, 'kept'])
    );

    const scrubbed = scrub(
      record({ message: 'every declared name', attributes })
    );

    expect(Object.keys(scrubbed.attributes ?? {}).toSorted()).toEqual(
      [...logAttributeNames].toSorted()
    );
  });
});

describe('collapsing what repeated', function () {
  it('turns a run of identical records into one and a count', async function () {
    // 20789 copies of one stack were 67% of a measured day. Without this a
    // report would spend its whole budget on them
    const { core } = createTmpCore();
    const last = new Date(Date.now() - HOUR_MS).toISOString();
    await seedLogFile(core.util.pathTo.logs, logFileName(1), [
      ...[5, 4, 3, 2].map((hoursAgo) =>
        record({
          level: 'error',
          severityNumber: 17,
          message: 'uncaughtException: write EPIPE',
          timestamp: new Date(Date.now() - hoursAgo * HOUR_MS).toISOString(),
        })
      ),
      record({
        level: 'error',
        severityNumber: 17,
        message: 'uncaughtException: write EPIPE',
        timestamp: last,
      }),
    ]);

    const repeated = recordsOf(await core.logger.tail()).filter(
      (entry) => entry.message === 'uncaughtException: write EPIPE'
    );

    expect(repeated).toHaveLength(1);
    expect(repeated[0]?.attributes?.['elek.log.repeat.count']).toBe(5);
    // The first timestamp stays exact and the last one says how long it ran
    expect(repeated[0]?.attributes?.['elek.log.repeat.last_timestamp']).toBe(
      last
    );
  });

  it('leaves a record that repeated but not consecutively', async function () {
    const { core } = createTmpCore();
    await seedLogFile(core.util.pathTo.logs, logFileName(1), [
      record({
        message: 'Cache miss',
        timestamp: new Date(Date.now() - 3 * HOUR_MS).toISOString(),
      }),
      record({
        message: 'Created file',
        timestamp: new Date(Date.now() - 2 * HOUR_MS).toISOString(),
      }),
      record({
        message: 'Cache miss',
        timestamp: new Date(Date.now() - HOUR_MS).toISOString(),
      }),
    ]);

    const messages = messagesOf(await core.logger.tail());

    expect(messages.filter((message) => message === 'Cache miss')).toHaveLength(
      2
    );
  });

  it('drops the oldest records when the ceiling bites, and says so', async function () {
    const { core } = createTmpCore();
    const filler = 'x'.repeat(1000);
    await seedLogFile(
      core.util.pathTo.logs,
      logFileName(1),
      Array.from({ length: 5000 }, (_unused, index) =>
        record({
          message: `${index} ${filler}`,
          timestamp: new Date(Date.now() - 12 * HOUR_MS + index).toISOString(),
        })
      )
    );

    const tail = await core.logger.tail();
    const messages = messagesOf(tail);

    expect(tail.isTruncated).toBe(true);
    // A report is about what just happened, so the newest records stay
    expect(messages).toContain(`4999 ${filler}`);
    expect(messages).not.toContain(`0 ${filler}`);
  });
});

describe('the scrubbers a tail runs, for the records Core did not author', function () {
  const timestamp = '2026-08-21T14:02:11.000Z';

  function scrubbed(props: {
    message: string;
    homedir?: string;
    platform?: string;
  }): LogRecord {
    const scrub = LogService.createLogScrubber({
      homedir: props.homedir ?? '/home/nils',
      platform: props.platform ?? 'linux',
    });
    return scrub(record({ message: props.message, timestamp }));
  }

  it('matches the home directory whatever its case on Windows', function () {
    // C:\Users\Nils and C:\users\nils both occur, and a path can arrive
    // with either separator
    const backslashed = scrubbed({
      message: 'Created file "C:\\users\\nils\\elek.io\\projects\\a3f.json"',
      homedir: 'C:\\Users\\Nils',
      platform: 'win32',
    });
    const slashed = scrubbed({
      message: 'Created file "C:/Users/Nils/elek.io/projects/a3f.json"',
      homedir: 'C:\\Users\\Nils',
      platform: 'win32',
    });

    expect(backslashed.message).toBe(
      'Created file "~\\elek.io\\projects\\a3f.json"'
    );
    expect(slashed.message).toBe('Created file "~/elek.io/projects/a3f.json"');
  });

  it('matches the home directory exactly everywhere else', function () {
    expect(scrubbed({ message: '/HOME/NILS/elek.io' }).message).toBe(
      '/HOME/NILS/elek.io'
    );
  });

  it('matches the home directory percent encoded in a file address', function () {
    // A renderer loaded from a file puts its own stack frames in a
    // `file://` address, where a space and an umlaut arrive encoded
    expect(
      scrubbed({
        message:
          'at render (file:///C:/Users/J%C3%B6rg%20M%C3%BCller/AppData/Local/app/index.js:1:1)',
        homedir: 'C:\\Users\\Jörg Müller',
        platform: 'win32',
      }).message
    ).toBe('at render (file:///~/AppData/Local/app/index.js:1:1)');
    // The needle carries the leading separator everywhere but Windows, so
    // what is left of `file:///home/jörg` is the two slashes of the scheme
    expect(
      scrubbed({
        message: 'at render (file:///home/j%C3%B6rg/app/index.js:1:1)',
        homedir: '/home/jörg',
      }).message
    ).toBe('at render (file://~/app/index.js:1:1)');
  });

  it('matches a home directory holding half a character, rather than throwing', function () {
    // Windows hands an unpaired surrogate through from USERPROFILE, which
    // a `file://` address spells as the replacement character
    const homedir = `C:\\Users\\J${String.fromCharCode(0xd800)}rg`;

    expect(
      scrubbed({
        message: `Created file "${homedir}\\elek.io\\a3f.json"`,
        homedir,
        platform: 'win32',
      }).message
    ).toBe('Created file "~\\elek.io\\a3f.json"');
    expect(
      scrubbed({
        message: 'at render (file:///C:/Users/J%EF%BF%BDrg/app/index.js:1:1)',
        homedir,
        platform: 'win32',
      }).message
    ).toBe('at render (file:///~/app/index.js:1:1)');
  });

  it('takes the git signature off a command line an older Core wrote', function () {
    expect(
      scrubbed({
        message:
          'Executed "git commit --author=John Doe <john.doe@test.com> --message=Create entry a3f"',
      }).message
    ).toBe(
      'Executed "git commit --author=[redacted] --message=Create entry a3f"'
    );
    expect(
      scrubbed({ message: 'git config --local user.name John Doe' }).message
    ).toBe('git config --local user.name [redacted]');
    expect(
      scrubbed({ message: 'git config --local user.email john@test.com' })
        .message
    ).toBe('git config --local user.email [redacted]');
  });

  it('leaves a command line the write site already redacted alone', function () {
    const already = scrubbed({
      message:
        'Executed "git commit --author=[redacted] --message=Create entry a3f"',
    });

    expect(already.message).toBe(
      'Executed "git commit --author=[redacted] --message=Create entry a3f"'
    );
    expect(already.attributes?.['redaction.masked.count']).toBeUndefined();
  });

  it('takes a credential out of a URL and keeps the host', function () {
    expect(
      scrubbed({
        message: 'Cloning https://nils:ghp_notreal@github.com/a/b.git',
      }).message
    ).toBe('Cloning https://[redacted]@github.com/a/b.git');
  });

  it('names an address rather than removing it', function () {
    expect(
      scrubbed({ message: 'Reached out to me@example.com.' }).message
    ).toBe('Reached out to [email].');
  });

  it('names an address a colon follows, which is how git reports a refusal', function () {
    expect(
      scrubbed({
        message: 'mara@autohaus-ebersfelde.de: Permission denied (publickey).',
      }).message
    ).toBe('[email]: Permission denied (publickey).');
  });

  it('leaves the SSH shorthand, where the user is part of the address', function () {
    expect(
      scrubbed({ message: 'Remote git@github.com:elek-io/core.git' }).message
    ).toBe('Remote git@github.com:elek-io/core.git');
    // The same shorthand as git prints it, with the path on the colon
    expect(
      scrubbed({ message: 'Cloning git@github.com:elek-io/core.git into' })
        .message
    ).toBe('Cloning git@github.com:elek-io/core.git into');
  });

  it('takes all of a password holding an at sign out of an address', function () {
    expect(
      scrubbed({ message: 'Cloning https://nils:p@ssw0rd@github.com/a/b.git' })
        .message
    ).toBe('Cloning https://[redacted]@github.com/a/b.git');
  });

  it('reaches into a nested attribute, since a host meta may nest', function () {
    const scrub = LogService.createLogScrubber({
      homedir: '/home/nils',
      platform: 'linux',
    });

    const result = scrub(
      record({
        message: 'Initializing elek.io Core',
        timestamp,
        attributes: { options: { dataDir: '/home/nils/elek.io', token: 'x' } },
      })
    );

    expect(result.attributes).toEqual({
      options: { dataDir: '~/elek.io' },
      'redaction.masked.count': 1,
      'redaction.redacted.count': 1,
    });
  });
});

/**
 * `core.logger.saveTail()` writes the same window as a plain text file
 * where an application's User picked, so they can read what they attach to
 * a report. See contributing/logging.md.
 */
describe('the tail a person saves as a file', function () {
  it('writes the window where the application asked, as text rather than a blob', async function () {
    const { core } = createTmpCore();
    await seedLogFile(core.util.pathTo.logs, logFileName(1), [
      record({
        message: 'inside the window',
        timestamp: new Date(Date.now() - 3 * HOUR_MS).toISOString(),
      }),
      record({
        message: 'outside the window',
        timestamp: new Date(Date.now() - 30 * HOUR_MS).toISOString(),
      }),
    ]);
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    await core.logger.saveTail({ filePath });

    const bytes = await Fs.readFile(filePath);
    // The gzip magic, which is what a reader would need a tool for
    expect([bytes[0], bytes[1]]).not.toEqual([0x1f, 0x8b]);
    const file = bytes.toString('utf8');
    expect(file.startsWith('# elek.io Core log tail\n')).toBe(true);
    expect(messagesOfFile(file)).toContain('inside the window');
    expect(messagesOfFile(file)).not.toContain('outside the window');
  });

  it('replaces a file already at the path', async function () {
    const { core } = createTmpCore();
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');
    await Fs.writeFile(filePath, 'an older tail of this app', 'utf8');

    await core.logger.saveTail({ filePath });

    const file = await Fs.readFile(filePath, 'utf8');
    expect(file).not.toContain('an older tail of this app');
    expect(messagesOfFile(file)).toContain('Collecting a log tail');
  });

  it('holds the records of the gzipped tail and nothing else', async function () {
    const { core } = createTmpCore();
    await seedLogFile(core.util.pathTo.logs, logFileName(1), [
      record({
        message: 'Created entry a3f',
        attributes: { 'elek.entry.id': 'a3f' },
        timestamp: new Date(Date.now() - 3 * HOUR_MS).toISOString(),
      }),
    ]);
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    await core.logger.saveTail({ filePath });
    const tail = await core.logger.tail();

    const file = await Fs.readFile(filePath, 'utf8');
    const seeded = (entry: LogRecord) => entry.message === 'Created entry a3f';
    // Every line of the file is that header or a record, and the records
    // are the gzipped tail's own
    expect(headerOf(file)).toHaveLength(5);
    expect(headerOf(file).length + recordsOfFile(file).length).toBe(
      file.trimEnd().split('\n').length
    );
    expect(recordsOfFile(file).filter(seeded)).toEqual(
      recordsOf(tail).filter(seeded)
    );
  });

  it('masks what the gzipped tail masks, so the file carries no more', async function () {
    const { core } = createTmpCore();
    const path = Path.join(Os.homedir(), 'elek.io', 'projects', 'a3f.json');
    await seedLogFile(core.util.pathTo.logs, logFileName(1), [
      record({
        message: `Created file "${path}"`,
        attributes: { 'file.path': path },
      }),
      record({
        message: 'Cloning https://nils:ghp_notreal@github.com/a/b.git',
      }),
      record({ message: 'Reached out to mara@autohaus-ebersfelde.de.' }),
      record({
        message: 'Executed "git commit --author=John Doe <john.doe@test.com>"',
      }),
    ]);
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    await core.logger.saveTail({ filePath });

    const file = await Fs.readFile(filePath, 'utf8');
    expect(file).not.toContain(Os.homedir());
    expect(messagesOfFile(file)).toContain(
      `Created file "${Path.join('~', 'elek.io', 'projects', 'a3f.json')}"`
    );
    expect(file).not.toContain('ghp_notreal');
    expect(file).toContain('https://[redacted]@github.com/a/b.git');
    expect(file).not.toContain('mara@autohaus-ebersfelde.de');
    expect(file).toContain('[email]');
    expect(file).not.toContain('John Doe');
    expect(file).toContain('--author=[redacted]');
  });

  it('says in the file which window it covers', async function () {
    const { core } = createTmpCore();
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    const before = Date.now();
    await core.logger.saveTail({ filePath });
    const after = Date.now();

    const covered = windowOf(await Fs.readFile(filePath, 'utf8'));
    expect(Date.parse(covered.to) - Date.parse(covered.from)).toBe(DAY_MS);
    // The window ends when the file was written, which is what a reader
    // joins the records against
    expectTimestampBetween(
      covered.to,
      { before, after },
      'the end of the window the file says it covers'
    );
    for (const entry of recordsOfFile(await Fs.readFile(filePath, 'utf8'))) {
      expect(Date.parse(entry.timestamp)).toBeGreaterThanOrEqual(
        Date.parse(covered.from)
      );
      expect(Date.parse(entry.timestamp)).toBeLessThanOrEqual(
        Date.parse(covered.to)
      );
    }
  });

  it('says in the file that no record of the window went', async function () {
    const { core } = createTmpCore();
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    await core.logger.saveTail({ filePath });

    expect(headerOf(await Fs.readFile(filePath, 'utf8'))).toContain(
      '# Core dropped no record of that window.'
    );
  });

  it('still says what it covers where the window holds no record', async function () {
    // At `error` the marker is dropped with every other info record, so a
    // window with nothing in it is what the file has to say something about
    const { core } = createTmpCore({ log: { level: 'error' } });
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    await core.logger.saveTail({ filePath });

    const file = await Fs.readFile(filePath, 'utf8');
    expect(recordsOfFile(file)).toEqual([]);
    expect(headerOf(file)).toHaveLength(5);
    // The header and nothing else, so no blank line stands in for a record
    expect(file).toBe(`${headerOf(file).join('\n')}\n`);
  });

  it('says in the file that the oldest records went when the ceiling bit', async function () {
    const { core } = createTmpCore();
    const filler = 'x'.repeat(1000);
    await seedLogFile(
      core.util.pathTo.logs,
      logFileName(1),
      Array.from({ length: 5000 }, (_unused, index) =>
        record({
          message: `${index} ${filler}`,
          timestamp: new Date(Date.now() - 12 * HOUR_MS + index).toISOString(),
        })
      )
    );
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    await core.logger.saveTail({ filePath });

    const file = await Fs.readFile(filePath, 'utf8');
    expect(headerOf(file)).toContain(
      '# Core dropped the oldest records of that window to stay under the size limit.'
    );
    expect(messagesOfFile(file)).toContain(`4999 ${filler}`);
    expect(messagesOfFile(file)).not.toContain(`0 ${filler}`);
  });
});

describe('what a saved tail says it could not read', function () {
  it('counts the lines no record came out of', async function () {
    const { core } = createTmpCore();
    await seedLogFile(core.util.pathTo.logs, logFileName(1), [
      record({ message: 'before the damage' }),
      '{"timestamp":"2026-08-21T14:0',
      '',
      'not json at all',
      // Valid JSON, but nothing a log file ever wrote
      { hello: 'world' },
      record({ message: 'after the damage' }),
    ]);
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    await core.logger.saveTail({ filePath });

    const file = await Fs.readFile(filePath, 'utf8');
    // The blank line is no record either and carries nothing, so the three
    // that were meant to be records are what the file counts
    expect(headerOf(file)).toContain(
      '# Core could not read 3 lines of the log files it read for that window.'
    );
    expect(messagesOfFile(file)).toContain('before the damage');
    expect(messagesOfFile(file)).toContain('after the damage');
  });

  it('counts a log file whose read stopped before its end', async function () {
    const { core } = createTmpCore();
    const logs = core.util.pathTo.logs;
    await Fs.mkdirp(logs);
    await Fs.writeFile(
      Path.join(logs, logFileName(2, '.log.gz')),
      Buffer.from('this was never gzipped'),
      'utf8'
    );
    await seedLogFile(logs, logFileName(1), [
      record({ message: 'the file that still reads' }),
    ]);
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    await core.logger.saveTail({ filePath });

    const file = await Fs.readFile(filePath, 'utf8');
    expect(headerOf(file)).toContain(
      '# Core could not read 1 of the log files it read for that window to the end.'
    );
    expect(messagesOfFile(file)).toContain('the file that still reads');
  });

  it('says it read every line and every file where it did', async function () {
    const { core } = createTmpCore();
    await seedLogFile(core.util.pathTo.logs, logFileName(1), [
      record({ message: 'a record and nothing else' }),
    ]);
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    await core.logger.saveTail({ filePath });

    // Both sides are stated, so no missing line reads as nothing lost
    const header = headerOf(await Fs.readFile(filePath, 'utf8'));
    expect(header).toContain(
      '# Core could not read 0 lines of the log files it read for that window.'
    );
    expect(header).toContain(
      '# Core could not read 0 of the log files it read for that window to the end.'
    );
  });

  // chmod does not take a read permission away on Windows, so the folder
  // this needs cannot be set up there
  it.skipIf(process.platform === 'win32')(
    'writes the header alone for a log folder of its own it cannot read',
    async function () {
      const { core } = createTmpCore();
      const logs = core.util.pathTo.logs;
      await Fs.mkdirp(logs);
      await Fs.chmod(logs, 0o000);
      const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

      await core.logger.saveTail({ filePath });
      await Fs.chmod(logs, 0o700);

      // The reader answers no log file for that folder, as it does for
      // `tail()`, so the file holds no record and counts nothing it read
      const file = await Fs.readFile(filePath, 'utf8');
      expect(file).toBe(`${headerOf(file).join('\n')}\n`);
      expect(headerOf(file)).toContain(
        '# Core could not read 0 lines of the log files it read for that window.'
      );
      expect(headerOf(file)).toContain(
        '# Core could not read 0 of the log files it read for that window to the end.'
      );
    }
  );
});

describe('what a saved tail refuses', function () {
  it('refuses a folder that does not exist, naming the reason and the path', async function () {
    const { core } = createTmpCore();
    const filePath = Path.join(await saveDir(), 'no-such-folder', 'tail.txt');

    const error = await refusalOf(core.logger.saveTail({ filePath }));

    expect(error.type).toBe('Internal');
    expect(error.message).toContain('no such file or directory');
    expect(error.message).toContain(filePath);
  });

  // chmod does not take a write permission away on Windows, so the folder
  // this needs cannot be set up there
  it.skipIf(process.platform === 'win32')(
    'refuses a folder it cannot write to, naming the reason and the path',
    async function () {
      const { core } = createTmpCore();
      const dir = Path.join(await saveDir(), 'read-only');
      await Fs.mkdirp(dir);
      await Fs.chmod(dir, 0o500);
      const filePath = Path.join(dir, 'tail.txt');

      const error = await refusalOf(core.logger.saveTail({ filePath }));
      await Fs.chmod(dir, 0o700);

      expect(error.type).toBe('Internal');
      expect(error.message).toContain('permission denied');
      expect(error.message).toContain(filePath);
    }
  );

  it('refuses props it does not know, before it reads a log file', async function () {
    const { core } = createTmpCore();
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const props = { filePath, keepRecords: 10 } as SaveLogTailProps;
    const error = await refusalOf(core.logger.saveTail(props));

    expect(error.type).toBe('BadRequest');
    expect(error.message).toContain('keepRecords');
    expect(await Fs.pathExists(filePath)).toBe(false);
  });
});

describe('where a saved tail does not write', function () {
  it('saves while Core is read-only', async function () {
    const { core } = createTmpCore({ isReadOnly: true });
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    await core.logger.saveTail({ filePath });

    expect(messagesOfFile(await Fs.readFile(filePath, 'utf8'))).toContain(
      'Collecting a log tail'
    );
  });

  it('saves on a provisioned copy and writes into no Project', async function () {
    // The call names no Project, so a provisioned copy is in the data
    // directory rather than in the call. What it must not do is write there
    const remoteProject = await createProject('Remote Project');
    const remotePath = await createBareRemoteOf(remoteProject.id);
    const { core } = createTmpCore();
    await core.projects.provision({
      id: remoteProject.id,
      url: remotePath,
      ref: 'draft',
    });
    const before = await filesUnder(core.util.pathTo.projects);
    const filePath = Path.join(await saveDir(), 'elek-io-log.txt');

    await core.logger.saveTail({ filePath });

    expect(
      (await core.projects.read({ id: remoteProject.id })).isProvisioned
    ).toBe(true);
    expect(await Fs.pathExists(filePath)).toBe(true);
    expect(await filesUnder(core.util.pathTo.projects)).toEqual(before);
  });
});
