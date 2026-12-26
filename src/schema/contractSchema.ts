import { z } from '@hono/zod-openapi';
import {
  partialTranslatableRecordOf,
  supportedLanguageSchema,
  uuidSchema,
  versionSchema,
  objectTypeSchema,
} from './baseSchema.js';
import { collectionFileSchema } from './collectionSchema.js';
import { componentFileSchema } from './componentSchema.js';
import { destinationTypeSchema } from './destinationSchema.js';
import { baseFileSchema } from './fileSchema.js';

/**
 * The name a Contract is known by, in the shape of a package name, so two
 * Projects on the same theme agree on what it is called.
 */
export const contractNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(
    /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/,
    'String must be a name of lowercase words, digits, dots, dashes and underscores, optionally scoped as "@scope/name"'
  );
export type ContractName = z.infer<typeof contractNameSchema>;

/**
 * Who made a theme, as the theme itself states it and with nothing verified:
 * a name, and an email address, a link or both, the shape npm's `author`
 * carries. `null` stands for the one contact it leaves out.
 *
 * @see ../../docs/destinations.md
 */
export const contractAuthorSchema = z
  .object({
    name: z.string().trim().min(1).max(128),
    email: z.email().max(254).nullable(),
    url: z
      .url({ protocol: /^https?$/ })
      .max(2048)
      .nullable(),
  })
  .refine((author) => author.email !== null || author.url !== null, {
    message:
      'An author gives an email address, a link, or both. State the one it leaves out as null',
  });
export type ContractAuthor = z.infer<typeof contractAuthorSchema>;

/**
 * What a theme says it is for, one text per language and in any set of
 * languages, as a Collection's and a Component's description are. `null` is
 * the one way to say the theme states none, so an empty record is refused
 * rather than read as a second way to say it.
 *
 * Each language holds 512 characters at most, which is a short paragraph.
 * The cap sits here rather than on the shared translatable string, so it
 * reaches no label, Collection or Component, and it ships with the key
 * because a cap added later would stop a kept copy that reads today.
 */
const contractDescriptionSchema = partialTranslatableRecordOf(
  z.string().trim().min(1).max(512)
).refine((description) => Object.keys(description).length > 0, {
  message:
    'A description names at least one language. Use null for no description',
});

/**
 * What a theme states it needs, as Collections and Components in Core's own
 * schemas. This is the `elek.contract.json` of a theme's repository, which
 * `contracts.export()` writes and carries the Core version that wrote it.
 *
 * A Core refuses one a newer major or minor exported, and one that states no
 * Destination type, which every Contract exported before that key does. The
 * copy a Project keeps carries no version of its own, see
 * `contractVersionFileSchema`.
 */
export const contractSchema = z.object({
  /** The exact version of the Core that exported this Contract */
  coreVersion: versionSchema,
  name: contractNameSchema,
  version: versionSchema,
  /** Which type of Destination a theme on this Contract is */
  destinationType: destinationTypeSchema,
  /** Who made the theme, or null while the theme states nobody */
  author: contractAuthorSchema.nullable(),
  /** What the theme is for, or null while the theme says nothing */
  description: contractDescriptionSchema.nullable(),
  collections: z.array(collectionFileSchema),
  components: z.array(componentFileSchema),
});
export type Contract = z.infer<typeof contractSchema>;

/** The name of a theme's Contract inside its repository */
export const CONTRACT_FILE_NAME = 'elek.contract.json';

/**
 * Where a Contract comes from. A git address is the only origin Core reads,
 * and a type added later only adds a member here.
 */
export const contractOriginSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('git'), url: z.string().trim().min(1) }),
]);
export type ContractOrigin = z.infer<typeof contractOriginSchema>;

/**
 * `contracts/<id>/contract.json`, which names the Contract and where it comes
 * from. The Project keeps one per Contract, whatever uses it, and a copy of
 * every version in use sits beside it as `<version>.json`.
 */
export const contractFileSchema = baseFileSchema.extend({
  objectType: z.literal(objectTypeSchema.enum.contract).readonly(),
  name: contractNameSchema,
  origin: contractOriginSchema,
});
export type ContractFile = z.infer<typeof contractFileSchema>;

/**
 * `contracts/<id>/<version>.json`, one copy of the Contract at one version,
 * with the commit of its origin it was read from.
 *
 * The copy carries no Core version, because it is a file of the Project and
 * follows that Project's own `project.json` like every other file. Only a
 * Core of the Project's minor writes one, after the check the Contract came
 * in through.
 */
export const contractVersionFileSchema = z.object({
  version: versionSchema,
  commit: z.string().trim().min(1),
  contract: contractSchema.omit({ coreVersion: true }),
});
export type ContractVersionFile = z.infer<typeof contractVersionFileSchema>;

/**
 * A Contract as every check reads it, which compares its Collections and its
 * Components alone: the copy a Project keeps, and a published Contract too.
 */
export type ContractCopy = ContractVersionFile['contract'];

/** A Contract the Project keeps, with the versions it holds a copy of */
export const keptContractSchema = contractFileSchema.extend({
  versions: z.array(versionSchema),
});
export type KeptContract = z.infer<typeof keptContractSchema>;

export const contractFromProjectSchema = z.strictObject({
  projectId: uuidSchema.readonly(),
  name: contractNameSchema,
  version: versionSchema,
  destinationType: destinationTypeSchema,
  /** Written as null when it is left out */
  author: contractAuthorSchema.optional(),
  /** Written as null when it is left out */
  description: contractDescriptionSchema.optional(),
});
export type ContractFromProjectProps = z.infer<
  typeof contractFromProjectSchema
>;

export const projectFromContractSchema = z.strictObject({
  contract: contractSchema,
  name: z.string().trim().min(1),
  description: z.string().trim().min(1),
  /**
   * The language the new Project opens in, which it supports beside every
   * language the Contract carries
   */
  defaultLanguage: supportedLanguageSchema,
});
export type ProjectFromContractProps = z.infer<
  typeof projectFromContractSchema
>;

export const readThemeContractSchema = z.strictObject({
  url: z.string().trim().min(1),
  version: versionSchema.optional(),
});
export type ReadThemeContractProps = z.infer<typeof readThemeContractSchema>;

export const themeVersionsSchema = readThemeContractSchema.omit({
  version: true,
});
export type ThemeVersionsProps = z.infer<typeof themeVersionsSchema>;

/** A Contract read from a theme, with the version and commit it came from */
export const themeContractSchema = z.object({
  contract: contractSchema,
  version: versionSchema,
  commit: z.string(),
});
export type ThemeContract = z.infer<typeof themeContractSchema>;

/**
 * The Core version a published Contract carries, read on its own, so a
 * Contract that names none is refused with the step that adds it rather
 * than with a schema's own words.
 */
export const contractCoreVersionSchema = z.looseObject(
  contractSchema.pick({ coreVersion: true }).shape
);

export const migrateContractSchema = z.looseObject(
  contractFileSchema.pick({ id: true }).shape
);
export type MigrateContractProps = z.infer<typeof migrateContractSchema>;

export const readContractSchema = z.strictObject({
  projectId: uuidSchema.readonly(),
  id: uuidSchema.readonly(),
});
export type ReadContractProps = z.infer<typeof readContractSchema>;

export const readContractVersionSchema = readContractSchema.extend({
  version: versionSchema,
});
export type ReadContractVersionProps = z.infer<
  typeof readContractVersionSchema
>;

export const listContractsSchema = z.strictObject({
  projectId: uuidSchema.readonly(),
  limit: z.number().optional(),
  offset: z.number().optional(),
});
export type ListContractsProps = z.infer<typeof listContractsSchema>;

export const countContractsSchema = z.strictObject({
  projectId: uuidSchema.readonly(),
});
export type CountContractsProps = z.infer<typeof countContractsSchema>;

/**
 * The props of a move, which change the address a Contract the Project keeps
 * comes from and nothing else, because its name follows the theme.
 */
export const updateContractSchema = readContractSchema.extend({
  origin: contractOriginSchema,
});
export type UpdateContractProps = z.infer<typeof updateContractSchema>;
