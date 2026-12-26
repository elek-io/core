import type { SupportedLanguage, Uuid } from '../schema/baseSchema.js';
import type { FieldDefinition } from '../schema/fieldSchema.js';
import type { ProjectLanguages } from '../schema/projectSchema.js';
import {
  type ComponentResolver,
  getValueSchemaFromFieldDefinition,
} from '../schema/schemaFromFieldDefinition.js';
import type { Value } from '../schema/valueSchema.js';
import {
  contentLossIssues,
  lossOfRemovedField,
  narrowAllowlists,
} from './contentLoss.js';
import type { EntryIssue, EntryIssueType } from './entryIssue.js';
import type { FieldChange } from './fieldDefinitionDiff.js';
import { isDeepStrictEqual } from 'node:util';
import { CoreError, defaultValueOf } from './shared.js';

/**
 * Rejects a resolution naming a field the new definitions do not declare,
 * before anything on disk is touched.
 *
 * Such a slug used to be written into the Entry unvalidated, and throwing
 * from inside the cascade instead would fail with some Entries rewritten and
 * some not. Failing the whole update at the boundary leaves every one of them
 * as it was.
 *
 * @see ../../docs/schema-changes.md
 */
export function assertResolutionSlugsAreKnown(
  resolutions: Record<string, Record<string, Value>> | undefined,
  newFieldDefinitions: FieldDefinition[]
): void {
  if (resolutions === undefined) {
    return;
  }

  const declared = new Set(
    newFieldDefinitions.map((fieldDefinition) => fieldDefinition.slug)
  );

  for (const [entryId, entryResolutions] of Object.entries(resolutions)) {
    for (const fieldSlug of Object.keys(entryResolutions)) {
      if (declared.has(fieldSlug)) {
        continue;
      }
      // Ids and a field slug, both of which a log file may hold
      throw CoreError.badRequest(
        `Resolution for Entry "${entryId}" names field "${fieldSlug}", which the new field definitions do not declare`
      );
    }
  }
}

export interface TransformResult {
  values: Record<string, Value>;
  changed: boolean;
  issues: EntryIssue[];
}

/** True when the Value holds nothing a person wrote in that one language. */
function isEmptyIn(
  value: Exclude<Value, { valueType: 'component' }>,
  language: SupportedLanguage
): boolean {
  const content = value.content[language];
  if (content === undefined || content === null) {
    return true;
  }
  return Array.isArray(content) && content.length === 0;
}

/**
 * What a required field the update adds still asks for: one entry per
 * language the Value it starts with leaves empty, so a resolution knows which
 * words are missing.
 *
 * An optional field asks for nothing, because an empty language is an answer
 * for it. A `dynamic` field holds one list for every language, so it answers
 * with one entry naming no language.
 */
export function missingRequiredOf(
  fieldDefinition: FieldDefinition,
  value: Value,
  languages: ProjectLanguages
): { language?: SupportedLanguage }[] {
  if (fieldDefinition.isRequired === false) {
    return [];
  }
  if (value.valueType === 'component') {
    return value.content.length === 0 ? [{}] : [];
  }
  return languages
    .filter((language) => isEmptyIn(value, language))
    .map((language) => ({ language }));
}

/**
 * Where a refused parse of an existing Value sits: one entry per language the
 * new schema refuses the content of, so an editor is told which word is too
 * long rather than that the Value as a whole is wrong.
 *
 * A Value keeps its content per language, so a tightened `min` or `max`
 * refuses the languages that no longer pass and leaves the others as they
 * are. A refusal naming no language under `content`, such as the one list a
 * `dynamic` field holds for every language, answers with one entry naming
 * none.
 */
export function constraintRefusalsOf(
  issues: readonly { path: readonly PropertyKey[] }[],
  languages: ProjectLanguages
): { language?: SupportedLanguage }[] {
  const refused = languages.filter((language) =>
    issues.some(
      (issue) => issue.path[0] === 'content' && issue.path[1] === language
    )
  );
  if (refused.length === 0) {
    return [{}];
  }
  return refused.map((language) => ({ language }));
}

/**
 * Rebuilds an Entry's values record on a field definition change, matching by
 * UUID, so a slug swap or a rename plus an add with the same slug is safe.
 *
 * Three of those changes delete stored content: a value whose definition is
 * gone, and the items and Entry references a narrowed `ofComponents` or
 * `ofCollections` no longer allows. Each raises a `content_loss` issue, so
 * the caller decides rather than the transform.
 *
 * @see ../../docs/schema-changes.md
 */
export function transformEntryValues(
  entryId: Uuid,
  collectionId: Uuid,
  entryValues: Record<string, Value>,
  oldFieldDefinitions: FieldDefinition[],
  newFieldDefinitions: FieldDefinition[],
  changes: FieldChange[],
  languages: ProjectLanguages,
  componentResolver?: ComponentResolver
): TransformResult {
  const issues: EntryIssue[] = [];

  // Build UUID lookup maps
  const oldSlugToUuid = new Map(
    oldFieldDefinitions.map((fieldDefinition) => [
      fieldDefinition.slug,
      fieldDefinition.id,
    ])
  );
  const uuidToNewFieldDef = new Map(
    newFieldDefinitions.map((fieldDefinition) => [
      fieldDefinition.id,
      fieldDefinition,
    ])
  );

  // Track which changes are updates (need validation)
  const updatedFieldIds = new Set(
    changes
      .filter(
        (change): change is Extract<FieldChange, { changeType: 'updated' }> =>
          change.changeType === 'updated'
      )
      .map((fieldChange) => fieldChange.newFieldDefinition.id)
  );

  // Track which fields were added
  const addedFieldIds = new Set(
    changes
      .filter(
        (change): change is Extract<FieldChange, { changeType: 'added' }> =>
          change.changeType === 'added'
      )
      .map((change) => change.fieldDefinition.id)
  );

  const newValues: Record<string, Value> = {};

  // Step 1: Process existing values - map old slugs to new slugs via UUID
  for (const [oldSlug, value] of Object.entries(entryValues)) {
    const fieldUuid = oldSlugToUuid.get(oldSlug);
    if (!fieldUuid) {
      // No UUID mapping found - orphaned value, skip (auto-strip)
      continue;
    }

    const newFieldDef = uuidToNewFieldDef.get(fieldUuid);
    if (!newFieldDef) {
      // UUID not in new defs - the field was removed and its value goes
      issues.push(
        ...contentLossIssues(
          {
            entryId,
            collectionId,
            fieldDefinitionId: fieldUuid,
            // The new definitions declare no slug for it, so the old one
            fieldSlug: oldSlug,
            transformedValues: {},
          },
          lossOfRemovedField(value)
        )
      );
      continue;
    }

    // Place value under new slug (handles renames), minus what the new
    // allowlists no longer allow
    const narrowed = narrowAllowlists(value, newFieldDef);
    const processedValue = narrowed.value;
    issues.push(
      ...contentLossIssues(
        {
          entryId,
          collectionId,
          fieldDefinitionId: fieldUuid,
          fieldSlug: newFieldDef.slug,
          transformedValues: {},
        },
        narrowed.losses
      )
    );

    // If field was updated (any property changed), validate against new schema
    if (updatedFieldIds.has(fieldUuid)) {
      const schema = getValueSchemaFromFieldDefinition(
        newFieldDef,
        languages,
        componentResolver
      );
      const result = schema.safeParse(processedValue);
      if (!result.success) {
        // Determine issue type based on whether valueType changed
        const oldFieldDef = oldFieldDefinitions.find(
          (fieldDefinition) => fieldDefinition.id === fieldUuid
        );
        const isTypeMismatch =
          oldFieldDef !== undefined &&
          oldFieldDef.valueType !== newFieldDef.valueType;
        const issueType: EntryIssueType = isTypeMismatch
          ? 'type_mismatch'
          : 'constraint_violation';

        // A changed `valueType` is no question of one language, so it names
        // none. A tightened constraint is, so each language it refuses gets
        // its own issue
        const refusals = isTypeMismatch
          ? [{}]
          : constraintRefusalsOf(result.error.issues, languages);
        for (const refusal of refusals) {
          issues.push({
            entryId,
            collectionId,
            fieldDefinitionId: fieldUuid,
            fieldSlug: newFieldDef.slug,
            issue: issueType,
            currentValue: value,
            ...refusal,
            transformedValues: {}, // Will be filled after full rebuild
          });
        }
      }
    }

    newValues[newFieldDef.slug] = processedValue;
  }

  // Step 2: Process added fields - populate with defaults
  for (const fieldId of addedFieldIds) {
    const fieldDef = uuidToNewFieldDef.get(fieldId)!;
    const defaultValue = defaultValueOf(fieldDef, languages);
    newValues[fieldDef.slug] = defaultValue;

    // A required field the default leaves empty cannot auto-resolve, in each
    // language it leaves empty
    for (const missing of missingRequiredOf(
      fieldDef,
      defaultValue,
      languages
    )) {
      issues.push({
        entryId,
        collectionId,
        fieldDefinitionId: fieldId,
        fieldSlug: fieldDef.slug,
        issue: 'missing_required',
        ...missing,
        transformedValues: {}, // Will be filled after full rebuild
      });
    }
  }

  // Fill transformedValues on all issues
  for (const issue of issues) {
    issue.transformedValues = newValues;
  }

  const changed = isDeepStrictEqual(entryValues, newValues) === false;

  return { values: newValues, changed, issues };
}
