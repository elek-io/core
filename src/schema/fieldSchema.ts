import { z } from '@hono/zod-openapi';
import { entriesOf } from '../util/typedObject.js';
import {
  slugSchema,
  partialTranslatableRecordOf,
  partialTranslatableStringSchema,
  uuidSchema,
  type SupportedLanguage,
  type Uuid,
} from './baseSchema.js';
import {
  buildMdAstSchemaForFeatures,
  markdownFeaturesSchema,
} from './buildMdAstSchema.js';
import { mdAstRootSchema, valueTypeSchema } from './valueSchema.js';

export const fieldTypeSchema = z.enum([
  // String Values
  'text',
  'textarea',
  'email',
  'url',
  'ipv4',
  'date',
  'time',
  'datetime',
  'telephone',
  'slug',
  // Number Values
  'number',
  'range',
  // Boolean Values
  'toggle',
  // Select Values (string or number)
  'select',
  // Reference Values
  'asset',
  'entry',
  // Dynamic Values (polymorphic blocks referencing Components)
  'dynamic',
  // Mdast Values (structured rich-text content)
  'markdown',
]);
export type FieldType = z.infer<typeof fieldTypeSchema>;

/**
 * The field types whose Value can title an Entry, which are the one-line
 * ones. Every other type holds no single line to read, `textarea` included.
 *
 * Extracted from `fieldTypeSchema` rather than written out again, so a field
 * type that is renamed or dropped cannot leave a dead name behind here. An
 * app offering the field definition that titles an Entry offers exactly
 * these.
 *
 * @see ../../docs/fields.md
 */
export const entryTitleFieldTypeSchema = fieldTypeSchema.extract([
  'text',
  'email',
  'url',
  'ipv4',
  'date',
  'time',
  'datetime',
  'telephone',
  'slug',
  'select',
]);
export type EntryTitleFieldType = z.infer<typeof entryTitleFieldTypeSchema>;

export const fieldWidthSchema = z.enum(['12', '6', '4', '3']);

//
// Shared helpers reused by multiple schemas
//

const selectOptionSchema = <T extends z.ZodTypeAny>(valueSchema: T) =>
  z.object({ value: valueSchema, label: partialTranslatableStringSchema });

const selectDefaultValueMustBeInOptionsRefinement: [
  (data: {
    defaultValue: string | number | null;
    options: { value: string | number }[];
  }) => boolean,
  { message: string; path: string[] },
] = [
  (data) =>
    data.defaultValue === null ||
    data.options.some((o) => o.value === data.defaultValue),
  {
    message: 'The default value must be one of the defined options',
    path: ['defaultValue'],
  },
];

const minMustBeLessOrEqualMaxRefinement: [
  (data: { min: number | null; max: number | null }) => boolean,
  { message: string; path: string[] },
] = [
  (data) => data.max === null || data.min === null || data.min <= data.max,
  { message: 'min must be less than or equal to max', path: ['min'] },
];

/**
 * A default given per language either names a language or is `null`. An empty
 * record would be a second way to say no default, which `null` already says,
 * so every reader of a field definition has one shape to read.
 */
const translatableDefaultIsNullOrFilledRefinement: [
  (data: { defaultValue: object | null }) => boolean,
  { message: string; path: string[] },
] = [
  (data) =>
    data.defaultValue === null || Object.keys(data.defaultValue).length > 0,
  {
    message:
      'A default value names at least one language. Use null for no default',
    path: ['defaultValue'],
  },
];

/**
 * A string field's default must respect the same length bounds the value
 * itself is validated against, in each language it gives. Without this a
 * definition could ship a default that fails on write. min and max are string
 * lengths here, each optional.
 *
 * The count is Zod's own `codePointLength`, so this refinement and the schema
 * `min` and `max` reach the same verdict on the same string instead of
 * disagreeing over an emoji.
 *
 * Use it through `superRefine`, so the issue names the one language that is
 * too short or too long.
 */
const translatableStringDefaultLengthSuperRefinement = (
  data: {
    defaultValue: Partial<Record<SupportedLanguage, string>> | null;
    min: number | null;
    max: number | null;
  },
  ctx: z.RefinementCtx
) => {
  if (data.defaultValue === null) {
    return;
  }
  for (const [language, text] of entriesOf(data.defaultValue)) {
    if (text === undefined) {
      continue;
    }
    const length = z.core.util.codePointLength(text);
    if (
      (data.min !== null && length < data.min) ||
      (data.max !== null && length > data.max)
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'The default value length must be within the min and max range',
        path: ['defaultValue', language],
      });
    }
  }
};

/**
 * A number field's default value must respect the same bounds the value itself
 * is validated against. Without this a definition could ship a default that
 * fails on write. min and max are numeric bounds here, each optional.
 */
const numberDefaultWithinRangeRefinement: [
  (data: {
    defaultValue: number | null;
    min: number | null;
    max: number | null;
  }) => boolean,
  { message: string; path: string[] },
] = [
  (data) =>
    data.defaultValue === null ||
    ((data.min === null || data.defaultValue >= data.min) &&
      (data.max === null || data.defaultValue <= data.max)),
  {
    message: 'The default value must be within the min and max range',
    path: ['defaultValue'],
  },
];

/**
 * A unique field may not carry a non-null default value. A shared default
 * could only ever be valid for a single Entry, and adding such a field to a
 * populated Collection would stamp the same value into every Entry at once.
 * Slug fields enforce this structurally, their `defaultValue` is always null.
 *
 * It reads only `isUnique` and `defaultValue`, so it lives on the shared
 * string base and every string field type carries it.
 *
 * @see ../../contributing/adding-a-field-type.md
 */
const uniqueFieldCannotHaveDefaultRefinement: [
  (data: { isUnique: boolean; defaultValue: unknown }) => boolean,
  { message: string; path: string[] },
] = [
  (data) => data.isUnique !== true || data.defaultValue === null,
  {
    message: 'A unique field cannot have a default value',
    path: ['defaultValue'],
  },
];

/**
 * A slug field's separator must be empty (no separator) or one of the RFC 3986
 * unreserved punctuation marks. We use a closed allowlist rather than blocking
 * the characters slugify rewrites or strips, which is an open-ended set (its
 * transliteration table alone has well over a thousand entries). The allowed
 * marks are URL-safe and survive slugify unchanged, so slug values stay
 * canonical and idempotent.
 */
const urlSafeSeparators = new Set(['-', '_', '.', '~']);

export const slugSeparatorSchema = z
  .string()
  .refine((separator) => separator === '' || urlSafeSeparators.has(separator), {
    message: 'Separator must be empty or one of: - _ . ~',
  });

/**
 * Enforces slug uniqueness across the whole Collection or Component, not
 * within a group: the walk flattens groups into one `seen` set, so a
 * definition inside a group collides with a top-level one.
 *
 * The issue lands on the second and later occurrences, at their nested path.
 *
 * Use it through `superRefine`, not `refine`.
 */
export const fieldDefinitionSlugUniquenessSuperRefinement = (
  fieldDefinitionsOrGroups: FieldDefinitionOrGroup[],
  ctx: z.RefinementCtx
) => {
  const seen = new Set<string>();
  for (const { fieldDefinition, path } of flattenFieldDefinitionsWithPaths(
    fieldDefinitionsOrGroups
  )) {
    if (seen.has(fieldDefinition.slug)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Slug already in use',
        path: [...path, 'slug'],
      });
    }
    seen.add(fieldDefinition.slug);
  }
};

/**
 * The properties every field definition family shares.
 *
 * `isUnique` is declared here for all of them, but only string field types
 * may set it true. The number, boolean, reference, dynamic and markdown bases
 * narrow it to `z.literal(false)`, and `slug` narrows it to `z.literal(true)`.
 */
export const fieldDefinitionBaseSchema = z.object({
  id: uuidSchema.readonly(),
  slug: slugSchema,
  label: partialTranslatableStringSchema,
  description: partialTranslatableStringSchema.nullable(),
  isRequired: z.boolean(),
  isDisabled: z.boolean(),
  isUnique: z.boolean(),
  inputWidth: fieldWidthSchema,
});
export type FieldDefinitionBase = z.infer<typeof fieldDefinitionBaseSchema>;

//
// Direct Field definitions (basic fields of type string, number, boolean)
//

//
// String based Field definitions
//

// Everything a string field carries but its default. `text` and `textarea`
// hold one default per language, every other string type one for all of them,
// and zod's safeExtend only narrows a key, so the two shapes cannot share a
// refined base. The unique/default rule is applied to both.
const stringFieldDefinitionShape = {
  ...fieldDefinitionBaseSchema.shape,
  valueType: z.literal(valueTypeSchema.enum.string),
};

// The unique/default rule lives here, so every string field type holding one
// default inherits it. Types that narrow an inherited key (a stricter
// `defaultValue`, for example) have to use safeExtend, since zod refuses to
// overwrite keys on a schema carrying refinements via extend.
export const stringFieldDefinitionBaseSchema = z
  .object({
    ...stringFieldDefinitionShape,
    defaultValue: z.string().nullable(),
  })
  .refine(...uniqueFieldCannotHaveDefaultRefinement);

export const textFieldDefinitionSchema = z
  .object({
    ...stringFieldDefinitionShape,
    fieldType: z.literal(fieldTypeSchema.enum.text),
    // A theme's own words, so the default holds one per language and a
    // language it leaves out stays empty, see ../../docs/fields.md
    defaultValue: partialTranslatableStringSchema.nullable(),
    min: z.int().min(1).nullable(),
    max: z.int().min(1).nullable(),
  })
  .refine(...uniqueFieldCannotHaveDefaultRefinement)
  .refine(...minMustBeLessOrEqualMaxRefinement)
  .refine(...translatableDefaultIsNullOrFilledRefinement)
  .superRefine(translatableStringDefaultLengthSuperRefinement);
export type TextFieldDefinition = z.infer<typeof textFieldDefinitionSchema>;

export const textareaFieldDefinitionSchema = z
  .object({
    ...stringFieldDefinitionShape,
    fieldType: z.literal(fieldTypeSchema.enum.textarea),
    defaultValue: partialTranslatableStringSchema.nullable(),
    min: z.int().min(1).nullable(),
    max: z.int().min(1).nullable(),
  })
  .refine(...uniqueFieldCannotHaveDefaultRefinement)
  .refine(...minMustBeLessOrEqualMaxRefinement)
  .refine(...translatableDefaultIsNullOrFilledRefinement)
  .superRefine(translatableStringDefaultLengthSuperRefinement);
export type TextareaFieldDefinition = z.infer<
  typeof textareaFieldDefinitionSchema
>;

export const emailFieldDefinitionSchema =
  stringFieldDefinitionBaseSchema.safeExtend({
    fieldType: z.literal(fieldTypeSchema.enum.email),
    defaultValue: z.email().nullable(),
  });
export type EmailFieldDefinition = z.infer<typeof emailFieldDefinitionSchema>;

export const urlFieldDefinitionSchema =
  stringFieldDefinitionBaseSchema.safeExtend({
    fieldType: z.literal(fieldTypeSchema.enum.url),
    defaultValue: z.url().nullable(),
  });
export type UrlFieldDefinition = z.infer<typeof urlFieldDefinitionSchema>;

export const ipv4FieldDefinitionSchema =
  stringFieldDefinitionBaseSchema.safeExtend({
    fieldType: z.literal(fieldTypeSchema.enum.ipv4),
    defaultValue: z.ipv4().nullable(),
  });
export type Ipv4FieldDefinition = z.infer<typeof ipv4FieldDefinitionSchema>;

export const dateFieldDefinitionSchema =
  stringFieldDefinitionBaseSchema.safeExtend({
    fieldType: z.literal(fieldTypeSchema.enum.date),
    defaultValue: z.iso.date().nullable(),
  });
export type DateFieldDefinition = z.infer<typeof dateFieldDefinitionSchema>;

export const timeFieldDefinitionSchema =
  stringFieldDefinitionBaseSchema.safeExtend({
    fieldType: z.literal(fieldTypeSchema.enum.time),
    defaultValue: z.iso.time().nullable(),
  });
export type TimeFieldDefinition = z.infer<typeof timeFieldDefinitionSchema>;

export const datetimeFieldDefinitionSchema =
  stringFieldDefinitionBaseSchema.safeExtend({
    fieldType: z.literal(fieldTypeSchema.enum.datetime),
    defaultValue: z.iso.datetime().nullable(),
  });
export type DatetimeFieldDefinition = z.infer<
  typeof datetimeFieldDefinitionSchema
>;

export const telephoneFieldDefinitionSchema =
  stringFieldDefinitionBaseSchema.safeExtend({
    fieldType: z.literal(fieldTypeSchema.enum.telephone),
    defaultValue: z.e164().nullable(),
  });
export type TelephoneFieldDefinition = z.infer<
  typeof telephoneFieldDefinitionSchema
>;

export const stringSelectFieldDefinitionSchema = stringFieldDefinitionBaseSchema
  .extend({
    fieldType: z.literal(fieldTypeSchema.enum.select),
    options: z.array(selectOptionSchema(z.string())).min(1),
  })
  .refine(...selectDefaultValueMustBeInOptionsRefinement);
export type StringSelectFieldDefinition = z.infer<
  typeof stringSelectFieldDefinitionSchema
>;

export const slugFieldDefinitionSchema =
  stringFieldDefinitionBaseSchema.safeExtend({
    fieldType: z.literal(fieldTypeSchema.enum.slug),
    // Slugs are always unique within their Collection
    isUnique: z.literal(true),
    // A fixed default slug could only ever be valid for one Entry
    defaultValue: z.null(),
    separator: slugSeparatorSchema,
    lowercase: z.boolean(),
    decamelize: z.boolean(),
    // Source field definition ids to soft-generate from (empty = standalone)
    ofFieldDefinitions: z.array(uuidSchema),
  });
export type SlugFieldDefinition = z.infer<typeof slugFieldDefinitionSchema>;

// The unique/default rule lives on the string base above (an editor validates
// a single field against its per-type schema), so the union needs no refine.
export const stringFieldDefinitionSchema = z.union([
  textFieldDefinitionSchema,
  textareaFieldDefinitionSchema,
  emailFieldDefinitionSchema,
  urlFieldDefinitionSchema,
  ipv4FieldDefinitionSchema,
  dateFieldDefinitionSchema,
  timeFieldDefinitionSchema,
  datetimeFieldDefinitionSchema,
  telephoneFieldDefinitionSchema,
  stringSelectFieldDefinitionSchema,
  slugFieldDefinitionSchema,
]);
export type StringFieldDefinition = z.infer<typeof stringFieldDefinitionSchema>;

//
// Number based Field definitions
//

// The number base declares min, max and defaultValue, so both bound rules live
// here and every number field type inherits them. Types that narrow one of
// those keys have to use safeExtend, see the string base above.
export const numberFieldDefinitionBaseSchema = fieldDefinitionBaseSchema
  .extend({
    valueType: z.literal(valueTypeSchema.enum.number),
    min: z.number().nullable(),
    max: z.number().nullable(),
    isUnique: z.literal(false),
    defaultValue: z.number().nullable(),
  })
  .refine(...minMustBeLessOrEqualMaxRefinement)
  .refine(...numberDefaultWithinRangeRefinement);

export const numberFieldDefinitionSchema =
  numberFieldDefinitionBaseSchema.extend({
    fieldType: z.literal(fieldTypeSchema.enum.number),
  });
export type NumberFieldDefinition = z.infer<typeof numberFieldDefinitionSchema>;

export const rangeFieldDefinitionSchema =
  numberFieldDefinitionBaseSchema.safeExtend({
    fieldType: z.literal(fieldTypeSchema.enum.range),
    // Overwrite from nullable to required because a range needs min, max and default to work and is required, since it always returns a number
    isRequired: z.literal(true),
    min: z.number(),
    max: z.number(),
    defaultValue: z.number(),
  });
export type RangeFieldDefinition = z.infer<typeof rangeFieldDefinitionSchema>;

export const numberSelectFieldDefinitionSchema = numberFieldDefinitionBaseSchema
  .safeExtend({
    fieldType: z.literal(fieldTypeSchema.enum.select),
    options: z.array(selectOptionSchema(z.number())).min(1),
    // min/max don't apply to a fixed option list, which makes the inherited
    // bound rules vacuous here
    min: z.literal(null),
    max: z.literal(null),
  })
  .refine(...selectDefaultValueMustBeInOptionsRefinement);
export type NumberSelectFieldDefinition = z.infer<
  typeof numberSelectFieldDefinitionSchema
>;

//
// Boolean based Field definitions
//

export const booleanFieldDefinitionBaseSchema =
  fieldDefinitionBaseSchema.extend({
    valueType: z.literal(valueTypeSchema.enum.boolean),
    // Overwrite from nullable to required because a boolean needs a default to work and is required, since it always is either true or false
    isRequired: z.literal(true),
    defaultValue: z.boolean(),
    isUnique: z.literal(false),
  });

export const toggleFieldDefinitionSchema =
  booleanFieldDefinitionBaseSchema.extend({
    fieldType: z.literal(fieldTypeSchema.enum.toggle),
  });
export type ToggleFieldDefinition = z.infer<typeof toggleFieldDefinitionSchema>;

/**
 * The direct families, meaning the `string`, `number` and `boolean` value
 * types, whose content is stored inline in the Entry file rather than as a
 * reference to something else.
 *
 * `fieldType: 'select'` appears twice in this union, once per value type.
 * The discriminator is `valueType`, not `fieldType`.
 */
export const directFieldDefinitionSchema = z.union([
  stringFieldDefinitionSchema,
  numberFieldDefinitionSchema,
  rangeFieldDefinitionSchema,
  numberSelectFieldDefinitionSchema,
  toggleFieldDefinitionSchema,
]);
export type DirectFieldDefinition = z.infer<typeof directFieldDefinitionSchema>;

//
// Reference based Field definitions
//

export const referenceFieldDefinitionBaseSchema =
  fieldDefinitionBaseSchema.extend({
    valueType: z.literal(valueTypeSchema.enum.reference),
    isUnique: z.literal(false),
  });

export const assetFieldDefinitionSchema = referenceFieldDefinitionBaseSchema
  .extend({
    fieldType: z.literal(fieldTypeSchema.enum.asset),
    min: z.int().min(1).nullable(),
    max: z.int().min(1).nullable(),
    /**
     * Allowed MIME types for referenced Assets. Empty array = any MIME.
     * Enforced at write time by `ReferenceService.validateValueReferences`,
     * which reads each referenced Asset's `mimeType` and compares against
     * this list. Schema-level enforcement isn't possible because asset
     * references carry only `id` - MIME info lives on the asset file.
     */
    ofAssetMimeTypes: z.array(z.string()),
  })
  .refine(...minMustBeLessOrEqualMaxRefinement);
export type AssetFieldDefinition = z.infer<typeof assetFieldDefinitionSchema>;

export const entryFieldDefinitionSchema = referenceFieldDefinitionBaseSchema
  .extend({
    fieldType: z.literal(fieldTypeSchema.enum.entry),
    ofCollections: z.array(uuidSchema),
    min: z.int().min(1).nullable(),
    max: z.int().min(1).nullable(),
  })
  .refine(...minMustBeLessOrEqualMaxRefinement);
export type EntryFieldDefinition = z.infer<typeof entryFieldDefinitionSchema>;

/**
 * The reference families. A reference field stores ids alone, so nothing
 * about a target is checked when a definition or a value parses here.
 *
 * `ofCollections` is enforced by the value schema `schemaFromFieldDefinition`
 * builds, and target existence plus `ofAssetMimeTypes` at write time, by
 * `ReferenceService.validateValueReferences`.
 */
export const referenceFieldDefinitionSchema = z.union([
  assetFieldDefinitionSchema,
  entryFieldDefinitionSchema,
]);
export type ReferenceFieldDefinition = z.infer<
  typeof referenceFieldDefinitionSchema
>;

/**
 * A dynamic field embeds Components by reference, and its Entry data is an
 * ordered array of polymorphic component items.
 *
 * An empty `ofComponents` allows any Component of the Project, it is not an
 * invalid definition. A non-empty one restricts to the listed ids.
 */
export const dynamicFieldDefinitionSchema = fieldDefinitionBaseSchema
  .extend({
    valueType: z.literal(valueTypeSchema.enum.component),
    fieldType: z.literal(fieldTypeSchema.enum.dynamic),
    isUnique: z.literal(false),
    ofComponents: z.array(uuidSchema),
    min: z.int().min(1).nullable(),
    max: z.int().min(1).nullable(),
  })
  .refine(...minMustBeLessOrEqualMaxRefinement);
export type DynamicFieldDefinition = z.infer<
  typeof dynamicFieldDefinitionSchema
>;

//
// Mdast Field definitions (structured rich-text content)
//

/**
 * A markdown field stores rich body content as a structured mdast tree, one
 * tree per language. The writer experience is markdown-style, the storage
 * shape is the structured AST.
 *
 * `buildMdAstSchemaForFeatures` builds the per-field schema that validates a
 * tree at write time. Existence and MIME validation lives in
 * `ReferenceService.validateValueReferences`, because both need IO.
 *
 * @see ../../contributing/markdown-internals.md
 */
export const markdownFieldDefinitionSchema = fieldDefinitionBaseSchema
  .extend({
    valueType: z.literal(valueTypeSchema.enum.mdast),
    fieldType: z.literal(fieldTypeSchema.enum.markdown),
    // Mdast trees can't be sensibly unique-indexed.
    isUnique: z.literal(false),
    /** Minimum number of top-level blocks. */
    min: z.int().min(1).nullable(),
    /** Maximum number of top-level blocks. */
    max: z.int().min(1).nullable(),
    features: markdownFeaturesSchema,
    /** Empty array = any Collection allowed for entryReference targets. */
    ofCollections: z.array(uuidSchema),
    /** Empty array = any MIME allowed for assetReference targets. */
    ofAssetMimeTypes: z.array(z.string()),
    /**
     * One tree per language, which an Entry starts with in that language. A
     * language the theme leaves out stays empty, see ../../docs/fields.md
     */
    defaultValue: partialTranslatableRecordOf(mdAstRootSchema).nullable(),
  })
  .refine(...minMustBeLessOrEqualMaxRefinement)
  .refine(...translatableDefaultIsNullOrFilledRefinement)
  .superRefine((def, ctx) => {
    // Refinement 1: taskListItems requires lists
    if (def.features.taskListItems && !def.features.lists) {
      ctx.addIssue({
        code: 'custom',
        message: 'taskListItems requires lists to be enabled',
        path: ['features', 'taskListItems'],
      });
    }

    // Refinement 2: each language's defaultValue tree must satisfy the
    // features-derived tree schema. Catches contradictory configs early
    // (e.g. defaultValue contains a `table` node but features.tables is
    // false). Mirrors `selectDefaultValueMustBeInOptionsRefinement`.
    if (def.defaultValue !== null) {
      const featureSchema = buildMdAstSchemaForFeatures({
        features: def.features,
        ofCollections: def.ofCollections,
        min: def.min,
        max: def.max,
        // For defaultValue validation, treat as required so we don't
        // accept `null` (we already know every tree it holds is one).
        isRequired: true,
      });
      for (const [language, tree] of entriesOf(def.defaultValue)) {
        if (tree === undefined) {
          continue;
        }
        const result = featureSchema.safeParse(tree);
        if (result.success) {
          continue;
        }
        for (const issue of result.error.issues) {
          ctx.addIssue({
            code: 'custom',
            message: `defaultValue: ${issue.message}`,
            path: ['defaultValue', language, ...issue.path],
          });
        }
      }
    }
  });
export type MarkdownFieldDefinition = z.infer<
  typeof markdownFieldDefinitionSchema
>;

export const fieldDefinitionSchema = z.union([
  directFieldDefinitionSchema,
  referenceFieldDefinitionSchema,
  dynamicFieldDefinitionSchema,
  markdownFieldDefinitionSchema,
]);
export type FieldDefinition = z.infer<typeof fieldDefinitionSchema>;

/**
 * A group of field definitions, displayed as a named fieldset. Purely
 * presentational, it affects neither Entry data nor validation, and ordering
 * follows position in the parent array.
 *
 * A group holds any field definition, markdown included, except another
 * group.
 */
export const fieldDefinitionGroupSchema = z.object({
  isGroup: z.literal(true),
  id: uuidSchema.readonly(),
  label: partialTranslatableStringSchema,
  description: partialTranslatableStringSchema.nullable(),
  fieldDefinitions: z.array(fieldDefinitionSchema), // No refinement for unique slugs here, since this takes place at the parent level in the collectionSchema (all definitions need to be compared together)
});
export type FieldDefinitionGroup = z.infer<typeof fieldDefinitionGroupSchema>;

/**
 * Only a Collection's `fieldDefinitions` accepts this union. A Component
 * takes a flat `FieldDefinition[]` and rejects groups.
 */
export const fieldDefinitionOrGroupSchema = z.union([
  fieldDefinitionGroupSchema,
  fieldDefinitionSchema,
]);
export type FieldDefinitionOrGroup = z.infer<
  typeof fieldDefinitionOrGroupSchema
>;

/**
 * Flattens groups away, preserving order with a group's children spliced in
 * place.
 *
 * An index into the result no longer addresses a definition in the original
 * array, so anything building an issue path has to use
 * `flattenFieldDefinitionsWithPaths` instead.
 */
export function flattenFieldDefinitions(
  fieldDefinitionsOrGroups: FieldDefinitionOrGroup[]
): FieldDefinition[] {
  return fieldDefinitionsOrGroups.flatMap((fieldDefinitionOrGroup) =>
    'isGroup' in fieldDefinitionOrGroup
      ? fieldDefinitionOrGroup.fieldDefinitions
      : [fieldDefinitionOrGroup]
  );
}

export interface FieldDefinitionWithPath {
  fieldDefinition: FieldDefinition;
  /** Path relative to the `fieldDefinitions` array that was passed in. */
  path: (string | number)[];
}

/**
 * Like `flattenFieldDefinitions`, but pairs each definition with its path in
 * the original nested array. Validation uses this to attach issues to the
 * definition the user actually edited, since a flattened index does not
 * address a grouped definition and can even run past the array's end.
 */
export function flattenFieldDefinitionsWithPaths(
  fieldDefinitionsOrGroups: FieldDefinitionOrGroup[]
): FieldDefinitionWithPath[] {
  return fieldDefinitionsOrGroups.flatMap((fieldDefinitionOrGroup, index) =>
    'isGroup' in fieldDefinitionOrGroup
      ? fieldDefinitionOrGroup.fieldDefinitions.map(
          (fieldDefinition, childIndex) => ({
            fieldDefinition,
            path: [index, 'fieldDefinitions', childIndex],
          })
        )
      : [{ fieldDefinition: fieldDefinitionOrGroup, path: [index] }]
  );
}

/**
 * Validates each slug field's `ofFieldDefinitions` source references against
 * the sibling field definitions of the same Collection. Each source must:
 * exist in the Collection, point to a non-slug string field, not be the slug
 * field itself, and not be duplicated.
 *
 * Use via superRefine at the Collection level, where all definitions are visible.
 */
export const slugSourceReferencesSuperRefinement = (
  fieldDefinitionsOrGroups: FieldDefinitionOrGroup[],
  ctx: z.RefinementCtx
) => {
  const withPaths = flattenFieldDefinitionsWithPaths(fieldDefinitionsOrGroups);
  const byId = new Map(
    withPaths.map(({ fieldDefinition }) => [
      fieldDefinition.id,
      fieldDefinition,
    ])
  );

  const validateSlugField = (
    fieldDefinition: FieldDefinition,
    path: (string | number)[]
  ) => {
    if (fieldDefinition.fieldType !== 'slug') {
      return;
    }
    const seen = new Set<string>();
    fieldDefinition.ofFieldDefinitions.forEach((sourceId, sourceIndex) => {
      const issuePath = [...path, 'ofFieldDefinitions', sourceIndex];
      if (sourceId === fieldDefinition.id) {
        ctx.addIssue({
          code: 'custom',
          message: 'A slug field cannot reference itself as a source',
          path: issuePath,
        });
        return;
      }
      if (seen.has(sourceId)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Duplicate slug source field definition',
          path: issuePath,
        });
        return;
      }
      seen.add(sourceId);
      const target = byId.get(sourceId);
      if (!target) {
        ctx.addIssue({
          code: 'custom',
          message:
            'Slug source field definition does not exist in this Collection',
          path: issuePath,
        });
        return;
      }
      if (target.valueType !== 'string' || target.fieldType === 'slug') {
        ctx.addIssue({
          code: 'custom',
          message: 'A slug source must be a non-slug string field',
          path: issuePath,
        });
      }
    });
  };

  for (const { fieldDefinition, path } of withPaths) {
    validateSlugField(fieldDefinition, path);
  }
};

/**
 * Validates the field definition a Collection names as the one whose Value
 * titles its Entries. It has to be one of that Collection's own definitions,
 * at the top level or inside a group, and of a type in
 * `entryTitleFieldTypeSchema`. A group's own id is no field definition, so it
 * is reported as missing.
 *
 * Use it through `superRefine` on the Collection, where the id and the
 * definitions are both visible, not on the `fieldDefinitions` array.
 *
 * @see ../../docs/fields.md
 */
export const entryTitleFieldDefinitionSuperRefinement = (
  collection: {
    entryTitleFieldDefinitionId: Uuid;
    fieldDefinitions: FieldDefinitionOrGroup[];
  },
  ctx: z.RefinementCtx
) => {
  const target = flattenFieldDefinitions(collection.fieldDefinitions).find(
    (fieldDefinition) =>
      fieldDefinition.id === collection.entryTitleFieldDefinitionId
  );
  if (!target) {
    ctx.addIssue({
      code: 'custom',
      message:
        'The field definition that titles an Entry does not exist in this Collection',
      path: ['entryTitleFieldDefinitionId'],
    });
    return;
  }
  if (entryTitleFieldTypeSchema.safeParse(target.fieldType).success === false) {
    ctx.addIssue({
      code: 'custom',
      message: `A "${target.fieldType}" field definition cannot title an Entry, which takes one of: ${entryTitleFieldTypeSchema.options.join(', ')}`,
      path: ['entryTitleFieldDefinitionId'],
    });
  }
};

/**
 * Uniqueness is enforced only on top-level Collection fields, so slug fields
 * and `isUnique: true` are not allowed inside Component field definitions.
 * Nested-component uniqueness has an ambiguous scope (within-item vs
 * within-entry vs collection vs project) and Components are reused across
 * Collections, so we deliberately defer it rather than advertise an unenforced
 * flag.
 *
 * Use via superRefine on a Component's `fieldDefinitions` array.
 *
 * @see ../../docs/features.md
 */
export const forbidUniqueAndSlugInComponentSuperRefinement = (
  fieldDefinitions: FieldDefinition[],
  ctx: z.RefinementCtx
) => {
  fieldDefinitions.forEach((fieldDefinition, index) => {
    if (fieldDefinition.fieldType === 'slug') {
      ctx.addIssue({
        code: 'custom',
        message: 'Slug fields are not supported inside Components',
        path: [index, 'fieldType'],
      });
    }
    if (fieldDefinition.isUnique === true) {
      ctx.addIssue({
        code: 'custom',
        message: 'Unique fields are not supported inside Components',
        path: [index, 'isUnique'],
      });
    }
  });
};

/**
 * Resolves the effective list of Component IDs a dynamic field references.
 * An empty `ofComponents` array means "all Components in the Project".
 *
 * The list is deduped, because a field naming one Component twice allows it
 * once. A duplicate would otherwise reach a discriminated union and the
 * generated types as two members of one Component.
 */
export function resolveOfComponents(
  fieldDefinition: DynamicFieldDefinition,
  allComponentIds: readonly Uuid[]
): readonly Uuid[] {
  return fieldDefinition.ofComponents.length > 0
    ? [...new Set(fieldDefinition.ofComponents)]
    : allComponentIds;
}
