import Fs from 'fs-extra';
import Path from 'node:path';
import {
  CONTRACT_FILE_NAME,
  type ImportContractProps,
} from '../schema/index.js';
import { parseContract } from '../util/contract.js';
import { isFileNotFound, themeContractFileIn } from '../util/node.js';
import { CoreError } from '../util/shared.js';
import { getCore } from './util.js';

/**
 * Makes a new Project from the `elek.contract.json` in a directory, under
 * the Contract's own Collection and Component ids, so a theme's author
 * changes it and exports the next version with the ids every website binds
 * to. The name defaults to the Contract's, and the description to its name
 * and version.
 *
 * Prints the new Project's id. Throws on failure, the binary entry presents
 * the error.
 */
export const importContractAction = async ({
  dir,
  defaultLanguage,
  name,
  description,
}: ImportContractProps) => {
  const core = getCore();
  const filePath = themeContractFileIn(Path.resolve(dir));
  const text = await Fs.readFile(filePath, 'utf8').catch((error: unknown) => {
    if (isFileNotFound(error)) {
      throw CoreError.notFound(
        `No ${CONTRACT_FILE_NAME} at "${filePath}". Run this in the theme's repository, or name the directory holding it.`
      );
    }
    throw error;
  });
  const contract = parseContract(text, `The file at "${filePath}"`);

  const project = await core.contracts.import({
    contract,
    name: name ?? contract.name,
    description: description ?? `${contract.name} ${contract.version}`,
    defaultLanguage,
  });

  // The person at the terminal gets the id to open the Project by, and
  // Core's logger gets ids and counts. A log file can be attached to a bug
  // report, so neither a name nor a path somebody typed goes into it. See
  // contributing/logging.md.
  console.log(`Imported the Contract as Project ${project.id}`);
  core.logger.info({
    source: 'core',
    message: `Imported a Contract as Project ${project.id}, with ${contract.collections.length} Collections and ${contract.components.length} Components`,
    meta: {
      'elek.project.id': project.id,
      'elek.collection.count': contract.collections.length,
    },
  });
};
