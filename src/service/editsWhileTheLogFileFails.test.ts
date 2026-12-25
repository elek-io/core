import Fs from 'fs-extra';
import Os from 'node:os';
import Path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import ElekIoCore from '../index.node.js';
import { logDrainTimeoutMs } from '../test/budgets.js';
import { testUserProps } from '../test/setup.js';
import {
  cleanUpTmpCore,
  createTmpCore,
  projectUpdateProps,
} from '../test/util.js';
import { uuid } from '../util/shared.js';

/**
 * What a log file that failed costs the work itself: nothing. A host opens a
 * Project, edits it and saves it the way it does with a log file that works.
 *
 * The hosts of LogService.test.ts prove that the process survives and says
 * what failed, through records alone. This runs the Project calls a person's
 * work goes through, on a Core whose log file cannot be opened at all and on
 * one whose log file works, and reads the same answer off both.
 *
 * @see ../../contributing/logging.md
 */

/** What the Project steps answered, as the one answer both Cores are read by */
interface ProjectAnswer {
  openedName: string;
  savedName: string;
  commits: number;
  listed: number;
}

/**
 * Creates a Project, reads it, renames it, reads it again and asks for its
 * history, which is a real commit per write.
 *
 * Every step is a call a person's own work goes through, and the answer
 * carries what each one came back with rather than only whether it threw.
 */
async function editsAProject(core: ElekIoCore): Promise<ProjectAnswer> {
  await core.user.set(testUserProps);
  const created = await core.projects.create({
    name: 'A Project of this test',
    description: 'What a host still does while its log file fails',
    settings: { language: { default: 'en', supported: ['en', 'de'] } },
  });

  const opened = await core.projects.read({ id: created.id });
  await core.projects.update({
    ...projectUpdateProps(opened),
    name: 'A Project this test renamed',
  });
  const saved = await core.projects.read({ id: created.id });
  const history = await core.projects.history({ id: created.id });

  return {
    openedName: opened.name,
    savedName: saved.name,
    commits: history.fullHistory.length,
    listed: (await core.projects.list()).list.length,
  };
}

/**
 * A Core whose log file cannot be opened at all: a file sits where the
 * `logs` directory belongs, which is the one planting that leaves the data
 * directory itself writable, so every Project step still runs under it.
 *
 * Built here rather than through `createTmpCore`, because the file has to be
 * there before the constructor opens the log file.
 */
function coreWhoseLogFileCannotBeOpened(): {
  core: ElekIoCore;
  dataDir: string;
} {
  const dataDir = Path.join(
    Os.tmpdir(),
    `elek-io-core-log-file-fails-${uuid()}`
  );
  Fs.outputFileSync(
    Path.join(dataDir, 'logs'),
    'a file where the logs directory belongs'
  );
  const core = new ElekIoCore({ dataDir, log: { level: 'debug' } });
  onTestFinished(() => cleanUpTmpCore(core, dataDir));

  return { core, dataDir };
}

describe('a host that edits a Project while its log file fails', function () {
  it('answers every step what the same host answers with a working log file', async function () {
    const failing = coreWhoseLogFileCannotBeOpened();
    const working = createTmpCore({ log: { level: 'debug' } });

    const whileFailing = await editsAProject(failing.core);
    const whileWorking = await editsAProject(working.core);

    expect(
      whileFailing,
      'A log file that failed changes no Project, so both Cores answer the same.'
    ).toEqual(whileWorking);
    expect(whileFailing.savedName).toBe('A Project this test renamed');
    await vi.waitFor(
      () =>
        expect(
          failing.core.logger.fileErrors(),
          'The host that could not open its log file is the one that names a failure.'
        ).not.toHaveLength(0),
      { timeout: logDrainTimeoutMs }
    );
    expect(
      failing.core.logger.fileErrors().join(' '),
      'The answer carries the label rather than the message, which names the log file.'
    ).not.toContain(failing.dataDir);
    expect(
      working.core.logger.fileErrors(),
      'Nothing failed on the working log file, so there is nothing to name.'
    ).toEqual([]);
  });
});
