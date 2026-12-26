import Fs from 'fs-extra';
import Path from 'node:path';
import type { z } from 'zod';
import {
  contractSchema,
  CONTRACT_FILE_NAME,
  type ContractAuthor,
  type DestinationType,
  type ExportContractProps,
  type SupportedLanguage,
} from '../schema/index.js';
import { themeContractFileIn } from '../util/node.js';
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

type PreviousContract = z.infer<typeof previousContractSchema>;

/** What a theme states about itself, as `export()` takes it */
type ContractDescription = Partial<Record<SupportedLanguage, string>>;

/**
 * One value a run leaves unstated, and the option that states it. `stated`
 * names what the Contract at the path would have carried, and `sentence`
 * what no file states, so one refusal reads as whole sentences.
 */
interface MissingValue {
  /** The bare noun, such as `name`, which each frame below words itself */
  stated?: string;
  sentence?: string;
  /** The option that states it, which every one of them has */
  option: string;
}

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
export const exportContractAction = async (props: ExportContractProps) => {
  const core = getCore();
  const resolvedOutDir = Path.resolve(props.outDir);
  const filePath = themeContractFileIn(resolvedOutDir);
  const previous = await readPrevious(filePath);
  const stated = resolveProps({ filePath, previous, given: props });

  const contract = await core.contracts.export({
    projectId: props.project,
    name: stated.name,
    version: props.version,
    destinationType: stated.destinationType,
    ...(stated.author === null ? {} : { author: stated.author }),
    ...(stated.description === null ? {} : { description: stated.description }),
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
    message: `Wrote the Contract of Project ${props.project} at version ${contract.version}, with ${contract.collections.length} Collections and ${contract.components.length} Components`,
    meta: {
      'elek.project.id': props.project,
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
 * Destination type rather than refusing the file itself. A file that states
 * one of them in a shape Core does not read is refused by that key's name.
 */
async function readPrevious(
  filePath: string
): Promise<PreviousContract | undefined> {
  if ((await Fs.pathExists(filePath)) === false) {
    return undefined;
  }
  const parsed = previousContractSchema.safeParse(
    await Fs.readJson(filePath).catch(() => undefined)
  );
  if (parsed.success === true) {
    return parsed.data;
  }
  const keys = [
    ...new Set(
      parsed.error.issues.flatMap(({ path }) => {
        const [first] = path;
        return typeof first === 'string' ? [first] : [];
      })
    ),
  ];
  // A file whose name or version Core does not read says nothing about which
  // Contract it is, so it is no Contract rather than one with a bad key
  if (keys.length === 0 || keys.includes('name') || keys.includes('version')) {
    throw CoreError.badRequest(
      `The file at "${filePath}" carries no Contract name and version. Move it aside and run this again, which writes a Contract of its own.`,
      parsed.error
    );
  }
  throw CoreError.badRequest(
    `The ${CONTRACT_FILE_NAME} at "${filePath}" states ${joined(keys.map((key) => `"${key}"`))} in a shape Core does not read. Correct it in the file, or move the file aside and run this again, which writes a Contract of its own.`,
    parsed.error
  );
}

/**
 * Every value the export takes, with each one the run leaves out taken from
 * the Contract at the path.
 *
 * Throws one `BadRequest` naming every value neither the run nor the file
 * states and the option that states each, so a run with several mistakes
 * learns all of them at once rather than one after each run.
 */
function resolveProps(props: {
  filePath: string;
  previous: PreviousContract | undefined;
  given: ExportContractProps;
}): {
  name: string;
  destinationType: DestinationType;
  author: ContractAuthor | null;
  description: ContractDescription | null;
} {
  const { given, previous } = props;
  const missing: MissingValue[] = [];

  const name = given.name ?? previous?.name;
  if (name === undefined) {
    missing.push({ stated: 'name', option: '--name' });
  }
  const destinationType = given.destinationType ?? previous?.destinationType;
  if (destinationType === undefined) {
    missing.push({ stated: 'Destination type', option: '--destination-type' });
  }
  const author = resolveAuthor(
    {
      previous: previous?.author ?? null,
      name: given.authorName,
      email: given.authorEmail,
      url: given.authorUrl,
    },
    missing
  );
  const description = resolveDescription(
    {
      previous: previous?.description ?? null,
      text: given.description,
      language: given.descriptionLanguage,
    },
    missing
  );

  if (
    name === undefined ||
    destinationType === undefined ||
    missing.length > 0
  ) {
    throw CoreError.badRequest(
      refusalOf(missing, props.filePath, previous !== undefined)
    );
  }
  return { name, destinationType, author, description };
}

/**
 * The one refusal of a run that leaves something unstated: what the file at
 * the path does not state, what the run does not state, and every option to
 * pass. It names the file as it is, so a file that is there is never
 * reported as one that is not.
 */
function refusalOf(
  missing: readonly MissingValue[],
  filePath: string,
  hasFile: boolean
): string {
  const stated = missing.flatMap(({ stated: what }) =>
    what === undefined ? [] : [what]
  );
  const sentences = missing.flatMap(({ sentence }) =>
    sentence === undefined ? [] : [sentence]
  );
  const options = missing.map(({ option }) => option);
  return [
    ...(stated.length === 0
      ? []
      : [
          hasFile
            ? `The ${CONTRACT_FILE_NAME} at "${filePath}" states ${joined(stated.map((what) => `no ${what}`))}.`
            : `There is no ${CONTRACT_FILE_NAME} at "${filePath}" to take ${joined(stated.map((what) => `a ${what}`))} from.`,
        ]),
    ...sentences,
    `Pass ${joined(options)}.`,
  ].join(' ');
}

/** Every item of a list, with `and` before the last */
function joined(items: readonly string[]): string {
  const last = items.slice(-1).join('');
  const rest = items.slice(0, -1);
  return rest.length === 0 ? last : `${rest.join(', ')} and ${last}`;
}

/**
 * The author to write, each part taken from the file at the path where the
 * run gives none, and null while neither names one.
 *
 * A contact with no name to go with, and a name with no contact, are
 * collected into `missing` rather than thrown, because Core's own schema
 * asks for both and one refusal names every mistake of the run.
 */
function resolveAuthor(
  props: {
    previous: ContractAuthor | null;
    name: string | undefined;
    email: string | undefined;
    url: string | undefined;
  },
  missing: MissingValue[]
): ContractAuthor | null {
  const name = props.name ?? props.previous?.name;
  const email = props.email ?? props.previous?.email ?? null;
  const url = props.url ?? props.previous?.url ?? null;
  if (name === undefined) {
    if (email === null && url === null) {
      return null;
    }
    missing.push({
      sentence: 'An author gives a name beside its email address or its link.',
      option: '--author-name',
    });
    return null;
  }
  if (email === null && url === null) {
    missing.push({
      sentence: 'An author gives an email address, a link, or both.',
      option: '--author-email or --author-url',
    });
    return null;
  }
  return { name, email, url };
}

/**
 * The description to write, with the language the run gives set and every
 * other language taken from the file at the path, and null while neither
 * names one.
 *
 * A text without its language, and a language without its text, are
 * collected into `missing` rather than thrown, because neither of the two
 * says anything alone and one refusal names every mistake of the run.
 */
function resolveDescription(
  props: {
    previous: ContractDescription | null;
    text: string | undefined;
    language: SupportedLanguage | undefined;
  },
  missing: MissingValue[]
): ContractDescription | null {
  if (props.text === undefined) {
    if (props.language !== undefined) {
      missing.push({
        sentence: 'A description language needs the text it belongs to.',
        option: '--description',
      });
      return null;
    }
    return props.previous;
  }
  if (props.language === undefined) {
    missing.push({
      sentence: 'A description needs the language it is written in.',
      option: '--description-language',
    });
    return null;
  }
  return { ...props.previous, [props.language]: props.text };
}
