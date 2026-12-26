import Fs from 'fs-extra';
import Path from 'node:path';
import {
  contractSchema,
  CONTRACT_FILE_NAME,
  type ExportContractProps,
} from '../schema/index.js';
import { themeContractFileIn } from '../util/node.js';
import { CoreError } from '../util/shared.js';
import { getCore } from './util.js';

/**
 * Writes a Project's Collections and Components to `elek.contract.json`, so
 * a theme states what it needs without anyone writing the file by hand.
 *
 * Run it again after the Project changed and the Contract follows, keeping
 * the name the file already carries unless a new one is given. Every run
 * names the version, because a Project never rewrites a version it keeps.
 * The first run has no file to take the name from, so it needs one. Throws
 * on failure, the binary entry presents the error.
 */
export const exportContractAction = async ({
  project,
  outDir,
  name,
  version,
}: ExportContractProps) => {
  const core = getCore();
  const resolvedOutDir = Path.resolve(outDir);
  const filePath = themeContractFileIn(resolvedOutDir);
  const previous = await readPrevious(filePath);

  const resolvedName = name ?? previous?.name;
  if (resolvedName === undefined) {
    throw CoreError.badRequest(
      `No ${CONTRACT_FILE_NAME} at "${filePath}" to take a name from, so it has to be given. Pass --name.`
    );
  }

  const contract = await core.contracts.export({
    projectId: project,
    name: resolvedName,
    version,
  });

  await Fs.ensureDir(resolvedOutDir);
  await Fs.writeFile(filePath, `${JSON.stringify(contract, null, 2)}\n`);

  // The person at the terminal gets the path they chose, and Core's logger
  // gets the shape of what happened. A log file can be attached to a bug
  // report, so neither the Contract's name nor a path somebody typed goes
  // into it. See contributing/logging.md.
  console.log(`Wrote the Contract to "${filePath}"`);
  core.logger.info({
    source: 'core',
    message: `Wrote the Contract of Project ${project} at version ${contract.version}, with ${contract.collections.length} Collections and ${contract.components.length} Components`,
    meta: {
      'elek.project.id': project,
      'elek.collection.count': contract.collections.length,
    },
  });
};

/**
 * The Contract already at the path, or undefined when there is none, so a
 * rerun keeps the name. A file that is no Contract throws, rather than being
 * overwritten on the strength of a typo in the path.
 */
async function readPrevious(
  filePath: string
): Promise<{ name: string; version: string } | undefined> {
  if ((await Fs.pathExists(filePath)) === false) {
    return undefined;
  }
  const parsed = contractSchema
    .pick({ name: true, version: true })
    .safeParse(await Fs.readJson(filePath).catch(() => undefined));
  if (parsed.success === false) {
    throw CoreError.badRequest(
      `The file at "${filePath}" carries no Contract name and version. Move it aside and run this again, which writes a Contract of its own.`
    );
  }
  return parsed.data;
}
