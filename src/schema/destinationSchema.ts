import { z } from '@hono/zod-openapi';
import {
  objectTypeSchema,
  slugSchema,
  uuidSchema,
  versionSchema,
} from './baseSchema.js';
import { baseFileSchema } from './fileSchema.js';
import {
  directBooleanValueSchema,
  directNumberValueSchema,
  directStringValueSchema,
  mdastValueSchema,
  valueSchema,
} from './valueSchema.js';

/** What one option of a `select` field carries, which is its own Value */
export const optionValueSchema = z.union([z.string(), z.number()]);
export type OptionValue = z.infer<typeof optionValueSchema>;

/**
 * Which option of the Contract's field one option of the Project's field
 * becomes. Matched once here rather than per Entry, so an option without a
 * match is named while the Mapping is made.
 */
export const optionMatchSchema = z.object({
  from: optionValueSchema,
  to: optionValueSchema,
});
export type OptionMatch = z.infer<typeof optionMatchSchema>;

/**
 * A Value typed into the Mapping rather than read from an Entry. Every kind
 * but a reference and Component items, because both carry ids of one Project
 * that say nothing about a Contract.
 */
export const fixedValueSchema = z.union([
  directStringValueSchema,
  directNumberValueSchema,
  directBooleanValueSchema,
  mdastValueSchema,
]);
export type FixedValue = z.infer<typeof fixedValueSchema>;

/**
 * How one field of the Contract is filled. Both sides are matched by id,
 * never by slug, the rule every schema change follows.
 *
 * `fill` says which way: one field of the Project, a fixed Value, several
 * fields joined by `separator`, or one field whose options are matched onto
 * the Contract's. Every Mapping names it, a stored one included, and it is
 * what the union discriminates on, so one that leaves it out or carries a
 * way Core does not know is refused for `fill` alone.
 */
export const fieldMappingSchema = z.discriminatedUnion('fill', [
  z.object({
    fill: z.literal('field'),
    fieldDefinitionId: uuidSchema,
  }),
  z.object({
    fill: z.literal('fixed'),
    value: fixedValueSchema,
  }),
  z.object({
    fill: z.literal('combined'),
    fieldDefinitionIds: z.array(uuidSchema).min(2),
    separator: z.string().max(16),
  }),
  z.object({
    fill: z.literal('options'),
    fieldDefinitionId: uuidSchema,
    options: z.array(optionMatchSchema).superRefine((options, context) => {
      // Two rows from one option leave which one fills it undecided, so
      // the editor keeps one rather than Core picking either
      const seen = new Set<string | number>();
      options.forEach(({ from }, index) => {
        if (seen.has(from)) {
          context.addIssue({
            code: 'custom',
            path: [index, 'from'],
            message: `Two rows start from the option "${from}", so which one fills it is not decided. Keep one row per option.`,
          });
        }
        seen.add(from);
      });
    }),
  }),
]);
export type FieldMapping = z.infer<typeof fieldMappingSchema>;

/**
 * One condition on which Entries a website takes, met by an Entry whose
 * Value for that field definition is one of `equals` in any language of the
 * Project.
 */
export const entryConditionSchema = z.object({
  fieldDefinitionId: uuidSchema,
  equals: z.array(z.union([z.string(), z.number(), z.boolean()])).nonempty(),
});
export type EntryCondition = z.infer<typeof entryConditionSchema>;

/**
 * Which Project Collection feeds one Collection of the Contract, which of
 * its Entries the website takes, and which of its field definitions fills
 * each field, keyed by the Contract's own ids.
 *
 * `where` holds the conditions an Entry has to meet, all of them. Every
 * Mapping names it, a stored one included, and an empty list takes every
 * Entry of the Collection.
 */
export const collectionMappingSchema = z.object({
  from: z.object({
    collectionId: uuidSchema,
    where: z.array(entryConditionSchema),
  }),
  fields: z.record(uuidSchema, fieldMappingSchema),
});
export type CollectionMapping = z.infer<typeof collectionMappingSchema>;

/**
 * Which Project content fills a Contract, keyed by the Contract's Collection
 * ids. A Collection the Contract names and the Mapping does not hold is
 * unmapped, which the check reports.
 */
export const mappingSchema = z.object({
  collections: z.record(uuidSchema, collectionMappingSchema),
});
export type Mapping = z.infer<typeof mappingSchema>;

/**
 * The types of Destination content goes to. A website is the first, and a
 * type added later only adds a member here.
 */
export const destinationTypeSchema = z.enum(['website']);
export type DestinationType = z.infer<typeof destinationTypeSchema>;

/**
 * A newer version of the Contract that waits beside the one in use, with a
 * Mapping of its own the editor fills while the website goes on using the
 * version it uses.
 */
export const waitingVersionSchema = z.object({
  version: versionSchema,
  mapping: mappingSchema,
});
export type WaitingVersion = z.infer<typeof waitingVersionSchema>;

/**
 * `destinations/<id>/destination.json`: one place a Project's content goes,
 * the Contract it follows, the version of it in use, the Mapping that fills
 * it, and the newer version waiting beside it where one does.
 */
export const destinationFileSchema = baseFileSchema.extend({
  objectType: z.literal(objectTypeSchema.enum.destination).readonly(),
  name: z.string().trim().min(1).max(128),
  destinationType: destinationTypeSchema,
  contract: z.object({ id: uuidSchema, version: versionSchema }),
  mapping: mappingSchema,
  /** Null while no newer version waits, which is what a new website is */
  waiting: waitingVersionSchema.nullable(),
  /**
   * What this website created from its theme, in the order it was created,
   * so an app groups those Collections under the website they came from and
   * a second Collection reuses the Components the first one needed. A
   * Collection deleted since is still named here and holds nothing, which is
   * why `createdCollections()` reads them against the Project.
   */
  createdFromTheme: z.object({
    collectionIds: z.array(uuidSchema),
    componentIds: z.array(uuidSchema),
  }),
});
export type DestinationFile = z.infer<typeof destinationFileSchema>;

export const destinationSchema = destinationFileSchema.openapi('Destination');
export type Destination = z.infer<typeof destinationSchema>;

/**
 * Adding one Destination, by the `destinationType` it is. A website is read
 * from its theme's git address, at the newest version tagged there or at the
 * one given. A type added later only adds a member here.
 */
export const createDestinationSchema = z.discriminatedUnion('destinationType', [
  z.strictObject({
    projectId: uuidSchema.readonly(),
    destinationType: z.literal(destinationTypeSchema.enum.website),
    name: z.string().trim().min(1).max(128),
    url: z.string().trim().min(1),
    version: versionSchema.optional(),
  }),
]);
export type CreateDestinationProps = z.infer<typeof createDestinationSchema>;

export const readDestinationSchema = z.strictObject({
  projectId: uuidSchema.readonly(),
  id: uuidSchema.readonly(),
  /** Reads the Destination as it was at that commit */
  commitHash: z.string().optional().readonly(),
});
export type ReadDestinationProps = z.infer<typeof readDestinationSchema>;

/**
 * The ids every other call of a Destination is scoped by, which is `read`
 * without the commit it may read at.
 */
const destinationScopeSchema = readDestinationSchema.omit({
  commitHash: true,
});

export const destinationHistorySchema = destinationScopeSchema.extend({});
export type DestinationHistoryProps = z.infer<typeof destinationHistorySchema>;

export const updateDestinationSchema = destinationScopeSchema.extend({
  name: z.string().trim().min(1).max(128).optional(),
  mapping: mappingSchema.optional(),
  /** The Mapping of the version that waits, rather than the one in use */
  waitingMapping: mappingSchema.optional(),
});
export type UpdateDestinationProps = z.infer<typeof updateDestinationSchema>;

export const deleteDestinationSchema = destinationScopeSchema.extend({});
export type DeleteDestinationProps = z.infer<typeof deleteDestinationSchema>;

export const listDestinationsSchema = z.strictObject({
  projectId: uuidSchema.readonly(),
  limit: z.number().optional(),
  offset: z.number().optional(),
});
export type ListDestinationsProps = z.infer<typeof listDestinationsSchema>;

export const countDestinationsSchema = z.strictObject({
  projectId: uuidSchema.readonly(),
});
export type CountDestinationsProps = z.infer<typeof countDestinationsSchema>;

export const migrateDestinationSchema = z.looseObject(
  destinationFileSchema.pick({ id: true }).shape
);
export type MigrateDestinationProps = z.infer<typeof migrateDestinationSchema>;

export const checkDestinationSchema = destinationScopeSchema.extend({
  entryId: uuidSchema,
  collectionId: uuidSchema,
  /** Checks the version that waits rather than the one in use */
  isWaitingVersion: z.boolean().optional(),
});
export type CheckDestinationProps = z.infer<typeof checkDestinationSchema>;

export const checkAllDestinationSchema = destinationScopeSchema.extend({
  /** Checks the version that waits rather than the one in use */
  isWaitingVersion: z.boolean().optional(),
});
export type CheckAllDestinationProps = z.infer<
  typeof checkAllDestinationSchema
>;

export const checkMappingSchema = destinationScopeSchema.extend({
  mapping: mappingSchema,
  /** Checks it against the version that waits rather than the one in use */
  isWaitingVersion: z.boolean().optional(),
});
export type CheckMappingProps = z.infer<typeof checkMappingSchema>;

export const destinationValuesSchema = destinationScopeSchema.extend({
  contractCollectionId: uuidSchema,
  entryId: uuidSchema,
  /** Reads this Mapping rather than the one the Project has saved */
  mapping: mappingSchema.optional(),
  /** Reads the version that waits rather than the one in use */
  isWaitingVersion: z.boolean().optional(),
});
export type DestinationValuesProps = z.infer<typeof destinationValuesSchema>;

export const createdCollectionsSchema = destinationScopeSchema.extend({});
export type CreatedCollectionsProps = z.infer<typeof createdCollectionsSchema>;

export const createFromContractSchema = destinationScopeSchema.extend({
  contractCollectionId: uuidSchema,
  /** Creates it for the version that waits rather than the one in use */
  isWaitingVersion: z.boolean().optional(),
});
export type CreateFromContractProps = z.infer<typeof createFromContractSchema>;

export const createContractFieldSchema = createFromContractSchema.extend({
  contractFieldDefinitionId: uuidSchema,
  /**
   * The Value of the new field per Entry of the Collection, keyed by Entry
   * id and then by the field's own slug, which a required field with no
   * default value needs, the same as a field definition change does
   */
  resolutions: z
    .record(uuidSchema, z.record(slugSchema, valueSchema))
    .optional(),
});
export type CreateContractFieldProps = z.infer<
  typeof createContractFieldSchema
>;

export const newerDestinationVersionsSchema = destinationScopeSchema.extend({});
export type NewerDestinationVersionsProps = z.infer<
  typeof newerDestinationVersionsSchema
>;

export const keepDestinationVersionSchema = destinationScopeSchema.extend({
  /** The newest version tagged at the theme when left out */
  version: versionSchema.optional(),
  /**
   * The version that waits, which keeping another one replaces along with
   * its Mapping. Required while one waits, and refused while none does
   */
  replacing: versionSchema.optional(),
});
export type KeepDestinationVersionProps = z.infer<
  typeof keepDestinationVersionSchema
>;

export const switchDestinationVersionSchema = destinationScopeSchema.extend({});
export type SwitchDestinationVersionProps = z.infer<
  typeof switchDestinationVersionSchema
>;
