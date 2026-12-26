import Fs from 'fs-extra';
import Path from 'node:path';
import type { z } from 'zod';
import {
  contractSchema,
  CONTRACT_FILE_NAME,
  type ContractAuthor,
  type ExportContractProps,
  type SupportedLanguage,
} from '../schema/index.js';
import { CoreError } from '../util/shared.js';
import { getCore } from './util.js';

/**
 * What a rerun takes from the Contract already at the path: the name and the
 * version every Contract carries, and the three keys a Contract exported
 * before them leaves out, each read as absent.
 */
const previousContractSchema = contractSchema
  .pick({ name: true, version: true })
  .extend(
    contractSchema
      .pick({ destinationType: true, author: true, description: true })
      .partial().shape
  );

/**
 * Writes a Project's Collections and Components to `elek.contract.json`, so
 * a theme states what it needs without anyone writing the file by hand.
 *
 * Run it again after the Project changed and the Contract follows, keeping
 * every value the file already carries unless a new one is given. Every run
 * names the version, because a Project never rewrites a version it keeps.
 * The first run has no file to take a value from, so it needs the name and
 * the Destination type. Throws on failure, the binary entry presents the
 * error.
 */
export const exportContractAction = async ({
  project,
  outDir,
  name,
  version,
  destinationType,
  authorName,
  authorEmail,
  authorUrl,
  description,
  descriptionLanguage,
}: ExportContractProps) => {
  const core = getCore();
  const resolvedOutDir = Path.resolve(outDir);
  const filePath = Path.join(resolvedOutDir, CONTRACT_FILE_NAME);
  const previous = await readPrevious(filePath);

  const resolvedName = name ?? previous?.name;
  if (resolvedName === undefined) {
    throw CoreError.badRequest(
      `No ${CONTRACT_FILE_NAME} at "${filePath}" to take a name from, so it has to be given. Pass --name.`
    );
  }

  const resolvedDestinationType = destinationType ?? previous?.destinationType;
  if (resolvedDestinationType === undefined) {
    throw CoreError.badRequest(
      `No ${CONTRACT_FILE_NAME} at "${filePath}" to take a Destination type from, so it has to be given. Pass --destination-type.`
    );
  }

  const author = resolveAuthor({
    filePath,
    previous: previous?.author ?? null,
    name: authorName,
    email: authorEmail,
    url: authorUrl,
  });
  const resolvedDescription = resolveDescription({
    previous: previous?.description ?? null,
    text: description,
    language: descriptionLanguage,
  });

  const contract = await core.contracts.export({
    projectId: project,
    name: resolvedName,
    version,
    destinationType: resolvedDestinationType,
    ...(author === null ? {} : { author }),
    ...(resolvedDescription === null
      ? {}
      : { description: resolvedDescription }),
  });

  await Fs.ensureDir(resolvedOutDir);
  await Fs.writeFile(filePath, `${JSON.stringify(contract, null, 2)}\n`);

  // The person at the terminal gets the path they chose, and Core's logger
  // gets the shape of what happened. A log file can be attached to a bug
  // report, so neither the Contract's name nor a path somebody typed goes
  // into it, and neither does what the theme says about its own author.
  // See contributing/logging.md.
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
 * rerun keeps what it states. A file that is no Contract throws, rather than
 * being overwritten on the strength of a typo in the path.
 *
 * The three keys a Contract exported before them leaves out are read as
 * absent, so a rerun over such a file keeps its name and asks for the
 * Destination type rather than refusing the file itself.
 */
async function readPrevious(
  filePath: string
): Promise<z.infer<typeof previousContractSchema> | undefined> {
  if ((await Fs.pathExists(filePath)) === false) {
    return undefined;
  }
  const parsed = previousContractSchema.safeParse(
    await Fs.readJson(filePath).catch(() => undefined)
  );
  if (parsed.success === false) {
    throw CoreError.badRequest(
      `The file at "${filePath}" carries no Contract name and version. Move it aside and run this again, which writes a Contract of its own.`
    );
  }
  return parsed.data;
}

/**
 * The author to write, each part taken from the file at the path where the
 * run gives none, and null while neither names one.
 *
 * Throws `BadRequest` for a contact with no name to go with, and for a name
 * with no contact, which is what Core's own schema asks for.
 */
function resolveAuthor(props: {
  filePath: string;
  previous: ContractAuthor | null;
  name: string | undefined;
  email: string | undefined;
  url: string | undefined;
}): ContractAuthor | null {
  const name = props.name ?? props.previous?.name;
  const email = props.email ?? props.previous?.email ?? null;
  const url = props.url ?? props.previous?.url ?? null;
  if (name === undefined) {
    if (email === null && url === null) {
      return null;
    }
    throw CoreError.badRequest(
      `No ${CONTRACT_FILE_NAME} at "${props.filePath}" to take an author's name from, so it has to be given. Pass --author-name.`
    );
  }
  if (email === null && url === null) {
    throw CoreError.badRequest(
      'An author gives an email address, a link, or both. Pass --author-email, --author-url, or both.'
    );
  }
  return { name, email, url };
}

/**
 * The description to write, with the language the run gives set and every
 * other language taken from the file at the path, and null while neither
 * names one.
 *
 * Throws `BadRequest` for a text without its language and for a language
 * without its text, because neither of the two says anything alone.
 */
function resolveDescription(props: {
  previous: Partial<Record<SupportedLanguage, string>> | null;
  text: string | undefined;
  language: SupportedLanguage | undefined;
}): Partial<Record<SupportedLanguage, string>> | null {
  if (props.text === undefined) {
    if (props.language !== undefined) {
      throw CoreError.badRequest(
        'A description language needs the text it belongs to. Pass --description.'
      );
    }
    return props.previous;
  }
  if (props.language === undefined) {
    throw CoreError.badRequest(
      'A description needs the language it is written in. Pass --description-language.'
    );
  }
  return { ...props.previous, [props.language]: props.text };
}
