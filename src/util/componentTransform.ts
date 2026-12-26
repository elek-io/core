import type { Uuid } from '../schema/baseSchema.js';
import { isDeepStrictEqual } from 'node:util';
import type { FieldDefinition } from '../schema/fieldSchema.js';
import type { ProjectLanguages } from '../schema/projectSchema.js';
import type { ComponentResolver } from '../schema/schemaFromFieldDefinition.js';
import type { Value } from '../schema/valueSchema.js';
import {
  contentLossIssues,
  lossOfRemovedField,
  narrowAllowlists,
} from './contentLoss.js';
import type { EntryIssue, EntryIssueType } from './entryIssue.js';
import {
  constraintRefusalsOf,
  missingRequiredOf,
  type TransformResult,
} from './entryTransform.js';
import type { FieldChange } from './fieldDefinitionDiff.js';
import { getValueSchemaFromFieldDefinition } from '../schema/schemaFromFieldDefinition.js';
import { defaultValueOf } from './shared.js';

/**
 * Rebuilds an Entry's component item values when a Component's field
 * definitions change, matching definitions by UUID rather than by slug.
 *
 * The caller supplies the field list in `referencingDynamicFieldSlugs`, this
 * does not discover it. The nested pass then re-enters every component-valued
 * field, whatever Component it declares, with cycle protection.
 *
 * A change deleting a matched item's value raises a `content_loss` issue.
 *
 * @see ../../contributing/content-loss.md
 */
export function transformComponentValues(
  entryId: Uuid,
  collectionId: Uuid,
  entryValues: Record<string, Value>,
  componentId: Uuid,
  oldComponentFieldDefinitions: FieldDefinition[],
  newComponentFieldDefinitions: FieldDefinition[],
  changes: FieldChange[],
  referencingDynamicFieldSlugs: string[],
  languages: ProjectLanguages,
  componentResolver?: ComponentResolver,
  visited: Set<string> = new Set()
): TransformResult {
  const issues: EntryIssue[] = [];
  let changed = false;

  // Cycle protection: track component types we've recursed *through*
  // (not the target componentId itself - we always need to process that)

  const newValues = { ...entryValues };

  // Build UUID lookup maps for the component's field definitions
  const oldSlugToUuid = new Map(
    oldComponentFieldDefinitions.map((fieldDefinition) => [
      fieldDefinition.slug,
      fieldDefinition.id,
    ])
  );
  const uuidToNewFieldDef = new Map(
    newComponentFieldDefinitions.map((fieldDefinition) => [
      fieldDefinition.id,
      fieldDefinition,
    ])
  );

  const updatedFieldIds = new Set(
    changes
      .filter(
        (change): change is Extract<FieldChange, { changeType: 'updated' }> =>
          change.changeType === 'updated'
      )
      .map((change) => change.newFieldDefinition.id)
  );
  const addedFieldIds = new Set(
    changes
      .filter(
        (change): change is Extract<FieldChange, { changeType: 'added' }> =>
          change.changeType === 'added'
      )
      .map((change) => change.fieldDefinition.id)
  );

  for (const dynamicSlug of referencingDynamicFieldSlugs) {
    const dynamicValue = newValues[dynamicSlug];
    if (!dynamicValue || dynamicValue.valueType !== 'component') continue;

    const newContent = dynamicValue.content.map((item) => {
      if (item.componentId !== componentId) {
        // Not the component we're transforming - recurse into nested items
        // Cycle protection: skip if we've already recursed through this component type
        if (visited.has(item.componentId)) {
          return item;
        }
        const nestedVisited = new Set(visited);
        nestedVisited.add(item.componentId);
        const nestedResult = transformNestedComponentItems(
          entryId,
          collectionId,
          item.values,
          componentId,
          oldComponentFieldDefinitions,
          newComponentFieldDefinitions,
          changes,
          languages,
          componentResolver,
          nestedVisited
        );
        if (nestedResult.changed) {
          changed = true;
          issues.push(...nestedResult.issues);
          return { ...item, values: nestedResult.values };
        }
        issues.push(...nestedResult.issues);
        return item;
      }

      // This item matches the component - rebuild its values
      const rebuiltValues: Record<string, Value> = {};
      const itemIssues: EntryIssue[] = [];

      // Map existing values to new slugs via UUID
      for (const [oldSlug, value] of Object.entries(item.values)) {
        const fieldUuid = oldSlugToUuid.get(oldSlug);
        if (!fieldUuid) continue; // Orphaned
        const newFieldDef = uuidToNewFieldDef.get(fieldUuid);
        if (!newFieldDef) {
          // Removed, so the item's value for it goes
          itemIssues.push(
            ...contentLossIssues(
              {
                entryId,
                collectionId,
                fieldDefinitionId: fieldUuid,
                // The new definitions declare no slug for it, so the old one
                fieldSlug: oldSlug,
                componentItemId: item.id,
                transformedValues: {},
              },
              lossOfRemovedField(value)
            )
          );
          continue;
        }

        // Minus what the new allowlists no longer allow, the same rule the
        // Collection cascade applies
        const narrowed = narrowAllowlists(value, newFieldDef);
        const processedValue = narrowed.value;
        itemIssues.push(
          ...contentLossIssues(
            {
              entryId,
              collectionId,
              fieldDefinitionId: fieldUuid,
              fieldSlug: newFieldDef.slug,
              componentItemId: item.id,
              transformedValues: {},
            },
            narrowed.losses
          )
        );

        // Validate if field was updated
        if (updatedFieldIds.has(fieldUuid)) {
          const schema = getValueSchemaFromFieldDefinition(
            newFieldDef,
            languages,
            componentResolver
          );
          const result = schema.safeParse(processedValue);
          if (!result.success) {
            const oldFieldDef = oldComponentFieldDefinitions.find(
              (fieldDefinition) => fieldDefinition.id === fieldUuid
            );
            const isTypeMismatch =
              oldFieldDef !== undefined &&
              oldFieldDef.valueType !== newFieldDef.valueType;
            const issueType: EntryIssueType = isTypeMismatch
              ? 'type_mismatch'
              : 'constraint_violation';

            // The same rule the Collection cascade applies: a changed
            // `valueType` names no language, a tightened constraint names
            // each language it refuses
            const refusals = isTypeMismatch
              ? [{}]
              : constraintRefusalsOf(result.error.issues, languages);
            for (const refusal of refusals) {
              itemIssues.push({
                entryId,
                collectionId,
                fieldDefinitionId: fieldUuid,
                fieldSlug: newFieldDef.slug,
                issue: issueType,
                currentValue: value,
                componentItemId: item.id,
                ...refusal,
                transformedValues: {}, // Filled later
              });
            }
          }
        }

        rebuiltValues[newFieldDef.slug] = processedValue;
      }

      // Add new fields
      for (const fieldId of addedFieldIds) {
        const fieldDef = uuidToNewFieldDef.get(fieldId)!;
        const defaultValue = defaultValueOf(fieldDef, languages);
        rebuiltValues[fieldDef.slug] = defaultValue;
        for (const missing of missingRequiredOf(
          fieldDef,
          defaultValue,
          languages
        )) {
          itemIssues.push({
            entryId,
            collectionId,
            fieldDefinitionId: fieldId,
            fieldSlug: fieldDef.slug,
            issue: 'missing_required',
            ...missing,
            componentItemId: item.id,
            transformedValues: {}, // Filled later
          });
        }
      }

      issues.push(...itemIssues);

      if (isDeepStrictEqual(item.values, rebuiltValues) === false) {
        changed = true;
      }

      return { ...item, values: rebuiltValues };
    });

    if (changed || issues.length > 0) {
      const value: Value = {
        ...dynamicValue,
        content: newContent,
      };
      newValues[dynamicSlug] = value;
    }
  }

  // Fill transformedValues after newValues is fully updated
  for (const issue of issues) {
    issue.transformedValues = newValues;
  }

  return { values: newValues, changed, issues };
}

/**
 * Re-enters `transformComponentValues` once per component-valued field,
 * whatever Component that field declares, with its own copy of `visited` per
 * branch.
 *
 * So a Component reached down two paths is transformed on both, while a path
 * that revisits a Component type stops.
 */
function transformNestedComponentItems(
  entryId: Uuid,
  collectionId: Uuid,
  values: Record<string, Value>,
  componentId: Uuid,
  oldComponentFieldDefinitions: FieldDefinition[],
  newComponentFieldDefinitions: FieldDefinition[],
  changes: FieldChange[],
  languages: ProjectLanguages,
  componentResolver?: ComponentResolver,
  visited: Set<string> = new Set()
): TransformResult {
  let changed = false;
  const issues: EntryIssue[] = [];
  const newValues = { ...values };

  for (const [slug, value] of Object.entries(values)) {
    if (value.valueType !== 'component') continue;

    const result = transformComponentValues(
      entryId,
      collectionId,
      { [slug]: value },
      componentId,
      oldComponentFieldDefinitions,
      newComponentFieldDefinitions,
      changes,
      [slug],
      languages,
      componentResolver,
      new Set(visited)
    );

    if (result.changed) {
      changed = true;
      newValues[slug] = result.values[slug]!;
    }
    issues.push(...result.issues);
  }

  return { values: newValues, changed, issues };
}
