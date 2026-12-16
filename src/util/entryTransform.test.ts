import { describe, expect, it } from 'vitest';
import { v4 as uuid } from 'uuid';
import { transformEntryValues } from './entryTransform.js';
import { diffFieldDefinitions } from './fieldDefinitionDiff.js';
import type { FieldDefinition } from '../schema/fieldSchema.js';
import type { ProjectLanguages } from '../schema/projectSchema.js';
import type {
  ComponentValue,
  ReferencedValue,
  Value,
} from '../schema/valueSchema.js';

const languages: ProjectLanguages = ['en', 'de'];
const entryId = uuid();
const collectionId = uuid();

function makeTextField(
  overrides: Partial<FieldDefinition> & { id: string; slug: string }
): FieldDefinition {
  return {
    valueType: 'string',
    fieldType: 'text',
    label: { en: overrides.slug },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12',
    defaultValue: null,
    min: null,
    max: null,
    ...overrides,
  } as FieldDefinition;
}

function makeStringValue(content: Record<string, string | null>): Value {
  return {
    objectType: 'value',
    valueType: 'string',
    content,
  };
}

describe('transformEntryValues', () => {
  it('returns unchanged values when no changes', () => {
    const fieldId = uuid();
    const defs = [makeTextField({ id: fieldId, slug: 'title' })];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: 'Hello', de: 'Hallo' }),
    };
    const changes = diffFieldDefinitions(defs, defs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      defs,
      defs,
      changes,
      languages
    );

    expect(result.changed).toBe(false);
    expect(result.issues).toHaveLength(0);
    expect(result.values).toEqual(values);
  });

  it('renames slug keys based on UUID mapping', () => {
    const fieldId = uuid();
    const oldDefs = [makeTextField({ id: fieldId, slug: 'title' })];
    const newDefs = [makeTextField({ id: fieldId, slug: 'name' })];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: 'Hello', de: 'Hello' }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.changed).toBe(true);
    expect(result.values['name']).toEqual(
      makeStringValue({ en: 'Hello', de: 'Hello' })
    );
    expect(result.values['title']).toBeUndefined();
    expect(result.issues).toHaveLength(0);
  });

  it('handles slug swaps correctly (A↔B)', () => {
    const idA = uuid();
    const idB = uuid();
    const oldDefs = [
      makeTextField({ id: idA, slug: 'title' }),
      makeTextField({ id: idB, slug: 'name' }),
    ];
    const newDefs = [
      makeTextField({ id: idA, slug: 'name' }),
      makeTextField({ id: idB, slug: 'title' }),
    ];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: 'A-value', de: 'A-value' }),
      name: makeStringValue({ en: 'B-value', de: 'B-value' }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.changed).toBe(true);
    expect(result.values['name']).toEqual(
      makeStringValue({ en: 'A-value', de: 'A-value' })
    );
    expect(result.values['title']).toEqual(
      makeStringValue({ en: 'B-value', de: 'B-value' })
    );
  });

  it('handles rename + add-with-same-slug', () => {
    const idA = uuid();
    const idB = uuid();
    const oldDefs = [makeTextField({ id: idA, slug: 'title' })];
    const newDefs = [
      makeTextField({ id: idA, slug: 'name' }),
      makeTextField({ id: idB, slug: 'title', defaultValue: 'default' }),
    ];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: 'Original', de: 'Original' }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.values['name']).toEqual(
      makeStringValue({ en: 'Original', de: 'Original' })
    );
    expect(result.values['title']).toEqual(
      makeStringValue({ en: 'default', de: 'default' })
    );
    expect(result.issues).toHaveLength(0);
  });

  it('reports content_loss for a removed field holding a value', () => {
    const idA = uuid();
    const idB = uuid();
    const oldDefs = [
      makeTextField({ id: idA, slug: 'title' }),
      makeTextField({ id: idB, slug: 'subtitle' }),
    ];
    const newDefs = [makeTextField({ id: idA, slug: 'title' })];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: 'Keep', de: 'Keep' }),
      subtitle: makeStringValue({ en: 'Remove', de: 'Remove' }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.changed).toBe(true);
    expect(result.values['title']).toBeDefined();
    expect(result.values['subtitle']).toBeUndefined();
    expect(result.issues).toHaveLength(1);
    const issue = result.issues[0]!;
    expect(issue.issue).toBe('content_loss');
    expect(issue.issue === 'content_loss' && issue.reason).toBe(
      'field_removed'
    );
    expect(issue.fieldDefinitionId).toBe(idB);
    expect(issue.fieldSlug).toBe('subtitle');
    expect(issue.entryId).toBe(entryId);
    expect(issue.collectionId).toBe(collectionId);
    expect(issue.issue === 'content_loss' && issue.currentValue).toEqual(
      makeStringValue({ en: 'Remove', de: 'Remove' })
    );
  });

  it('reports no content_loss for a removed field holding nothing', () => {
    const idA = uuid();
    const idB = uuid();
    const oldDefs = [
      makeTextField({ id: idA, slug: 'title' }),
      makeTextField({ id: idB, slug: 'subtitle' }),
    ];
    const newDefs = [makeTextField({ id: idA, slug: 'title' })];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: 'Keep', de: 'Keep' }),
      subtitle: makeStringValue({ en: null, de: null }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.changed).toBe(true);
    expect(result.values['subtitle']).toBeUndefined();
    expect(result.issues).toHaveLength(0);
  });

  it('populates optional added field with null content', () => {
    const existingId = uuid();
    const newId = uuid();
    const oldDefs = [makeTextField({ id: existingId, slug: 'title' })];
    const newDefs = [
      makeTextField({ id: existingId, slug: 'title' }),
      makeTextField({ id: newId, slug: 'subtitle', isRequired: false }),
    ];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: 'Hello', de: 'Hello' }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.changed).toBe(true);
    expect(result.values['subtitle']).toEqual({
      objectType: 'value',
      valueType: 'string',
      content: { en: null, de: null },
    });
    expect(result.issues).toHaveLength(0);
  });

  it('populates added field with its default in each language', () => {
    const existingId = uuid();
    const newId = uuid();
    const oldDefs = [makeTextField({ id: existingId, slug: 'title' })];
    const newDefs = [
      makeTextField({ id: existingId, slug: 'title' }),
      makeTextField({
        id: newId,
        slug: 'subtitle',
        isRequired: true,
        defaultValue: { en: 'Contact', de: 'Kontakt' },
      }),
    ];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: 'Hello', de: 'Hello' }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.values['subtitle']).toEqual({
      objectType: 'value',
      valueType: 'string',
      content: { en: 'Contact', de: 'Kontakt' },
    });
    expect(result.issues).toHaveLength(0);
  });

  it('leaves a language the added field has no default for empty', () => {
    const existingId = uuid();
    const newId = uuid();
    const oldDefs = [makeTextField({ id: existingId, slug: 'title' })];
    const newDefs = [
      makeTextField({ id: existingId, slug: 'title' }),
      makeTextField({
        id: newId,
        slug: 'subtitle',
        defaultValue: { en: 'Contact' },
      }),
    ];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: 'Hello', de: 'Hello' }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.values['subtitle']).toEqual({
      objectType: 'value',
      valueType: 'string',
      content: { en: 'Contact', de: null },
    });
    expect(result.issues).toHaveLength(0);
  });

  it('names the language a required added field is left empty in', () => {
    const existingId = uuid();
    const newId = uuid();
    const oldDefs = [makeTextField({ id: existingId, slug: 'title' })];
    const newDefs = [
      makeTextField({ id: existingId, slug: 'title' }),
      makeTextField({
        id: newId,
        slug: 'subtitle',
        isRequired: true,
        defaultValue: { en: 'Contact' },
      }),
    ];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: 'Hello', de: 'Hello' }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.issues).toMatchObject([
      { issue: 'missing_required', fieldSlug: 'subtitle', language: 'de' },
    ]);
  });

  it('reports missing_required for added required field without default', () => {
    const existingId = uuid();
    const newId = uuid();
    const oldDefs = [makeTextField({ id: existingId, slug: 'title' })];
    const newDefs = [
      makeTextField({ id: existingId, slug: 'title' }),
      makeTextField({
        id: newId,
        slug: 'email',
        isRequired: true,
        fieldType: 'email' as const,
        valueType: 'string' as const,
      }),
    ];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: 'Hello', de: 'Hello' }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    // One per language, because a required field is open in each of them
    expect(result.issues).toHaveLength(2);
    expect(result.issues.map((issue) => issue.issue)).toEqual([
      'missing_required',
      'missing_required',
    ]);
    expect(result.issues[0]!.fieldSlug).toBe('email');
    expect(result.issues[0]!.entryId).toBe(entryId);
    expect(result.issues[0]!.collectionId).toBe(collectionId);
    expect(
      result.issues.map((issue) =>
        issue.issue === 'missing_required' ? issue.language : undefined
      )
    ).toEqual(['en', 'de']);
  });

  it('reports type_mismatch when valueType changes', () => {
    const fieldId = uuid();
    const oldDefs = [makeTextField({ id: fieldId, slug: 'count' })];
    const newDefs: FieldDefinition[] = [
      {
        id: fieldId,
        slug: 'count',
        valueType: 'number' as const,
        fieldType: 'number' as const,
        label: { en: 'count', de: 'count' },
        description: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12' as const,
        defaultValue: null,
        min: null,
        max: null,
      },
    ];
    const values: Record<string, Value> = {
      count: makeStringValue({ en: 'not a number', de: 'not a number' }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.issues).toHaveLength(1);
    const issue = result.issues[0]!;
    expect(issue.issue).toBe('type_mismatch');
    expect(issue.issue === 'type_mismatch' && issue.currentValue).toEqual(
      makeStringValue({ en: 'not a number', de: 'not a number' })
    );
    // A changed valueType is no question of one language
    expect(issue).not.toHaveProperty('language');
  });

  it('reports constraint_violation when value fails new constraints', () => {
    const fieldId = uuid();
    const oldDefs = [
      makeTextField({ id: fieldId, slug: 'title', isRequired: false }),
    ];
    const newDefs = [
      makeTextField({ id: fieldId, slug: 'title', isRequired: true }),
    ];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: null }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.issues).toMatchObject([
      { issue: 'constraint_violation', fieldSlug: 'title', language: 'en' },
      { issue: 'constraint_violation', fieldSlug: 'title', language: 'de' },
    ]);
  });

  it('names only the language a tightened max refuses', () => {
    const fieldId = uuid();
    const oldDefs = [makeTextField({ id: fieldId, slug: 'words' })];
    const newDefs = [makeTextField({ id: fieldId, slug: 'words', max: 3 })];
    const values: Record<string, Value> = {
      words: makeStringValue({ en: 'Hi', de: 'Kontaktieren' }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.issues).toMatchObject([
      { issue: 'constraint_violation', fieldSlug: 'words', language: 'de' },
    ]);
  });

  it('names no language where the refusal is of the one list a dynamic field holds', () => {
    const fieldId = uuid();
    const dynamicField = (min: number | null): FieldDefinition => ({
      id: fieldId,
      slug: 'blocks',
      valueType: 'component' as const,
      fieldType: 'dynamic' as const,
      label: { en: 'Blocks', de: 'Blocks' },
      description: null,
      isRequired: false,
      isDisabled: false,
      isUnique: false,
      inputWidth: '12' as const,
      ofComponents: [],
      min,
      max: null,
    });
    const oldDefs = [dynamicField(null)];
    const newDefs = [dynamicField(1)];
    const values: Record<string, Value> = {
      blocks: { objectType: 'value', valueType: 'component', content: [] },
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages,
      () => []
    );

    expect(result.issues).toMatchObject([
      { issue: 'constraint_violation', fieldSlug: 'blocks' },
    ]);
    expect(result.issues[0]!).not.toHaveProperty('language');
  });

  it('includes transformedValues in issues', () => {
    const existingId = uuid();
    const newId = uuid();
    const oldDefs = [makeTextField({ id: existingId, slug: 'title' })];
    const newDefs = [
      makeTextField({ id: existingId, slug: 'title' }),
      makeTextField({ id: newId, slug: 'required-field', isRequired: true }),
    ];
    const values: Record<string, Value> = {
      title: makeStringValue({ en: 'Hello', de: 'Hello' }),
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.issues).toHaveLength(2);
    expect(result.issues[0]!.transformedValues['title']).toEqual(
      makeStringValue({ en: 'Hello', de: 'Hello' })
    );
  });

  it('reports content_loss when ofComponents narrows', () => {
    const fieldId = uuid();
    const compA = uuid();
    const compB = uuid();
    const oldDefs: FieldDefinition[] = [
      {
        id: fieldId,
        slug: 'blocks',
        valueType: 'component' as const,
        fieldType: 'dynamic' as const,
        label: { en: 'Blocks', de: 'Blocks' },
        description: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12' as const,
        ofComponents: [compA, compB],
        min: null,
        max: null,
      },
    ];
    const newDefs: FieldDefinition[] = [
      { ...oldDefs[0]!, ofComponents: [compA] } as FieldDefinition,
    ];
    const values: Record<string, Value> = {
      blocks: {
        objectType: 'value',
        valueType: 'component',
        content: [
          { id: uuid(), componentId: compA, values: {} },
          { id: uuid(), componentId: compB, values: {} },
        ],
      },
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);
    const componentResolver = () => [];

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages,
      componentResolver
    );

    expect(result.changed).toBe(true);
    const blocks = result.values['blocks'] as ComponentValue;
    expect(blocks.content).toHaveLength(1);
    expect(blocks.content[0]!.componentId).toBe(compA);

    expect(result.issues).toHaveLength(1);
    const issue = result.issues[0]!;
    if (
      issue.issue !== 'content_loss' ||
      issue.reason !== 'components_narrowed'
    ) {
      throw new Error(`expected a narrowed ofComponents, got ${issue.issue}`);
    }
    expect(issue.fieldDefinitionId).toBe(fieldId);
    expect(issue.fieldSlug).toBe('blocks');
    expect(issue.itemCount).toBe(1);
    expect(issue.currentValue.content).toHaveLength(1);
    expect(issue.currentValue.content[0]!.componentId).toBe(compB);
  });

  it('reports content_loss per language when ofCollections narrows', () => {
    const fieldId = uuid();
    const collA = uuid();
    const collB = uuid();
    const oldDefs: FieldDefinition[] = [
      {
        id: fieldId,
        slug: 'related',
        valueType: 'reference' as const,
        fieldType: 'entry' as const,
        label: { en: 'Related', de: 'Related' },
        description: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12' as const,
        ofCollections: [collA, collB],
        min: null,
        max: null,
      },
    ];
    const newDefs: FieldDefinition[] = [
      { ...oldDefs[0]!, ofCollections: [collA] } as FieldDefinition,
    ];
    const refA = {
      id: uuid(),
      objectType: 'entry' as const,
      collectionId: collA,
    };
    const refB = {
      id: uuid(),
      objectType: 'entry' as const,
      collectionId: collB,
    };
    const values: Record<string, Value> = {
      related: {
        objectType: 'value',
        valueType: 'reference',
        content: {
          en: [refA, refB],
          de: [refA],
        },
      },
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.changed).toBe(true);
    const related = result.values['related'] as ReferencedValue;
    expect(related.content.en).toHaveLength(1);
    const firstRef = related.content.en![0]!;
    expect('collectionId' in firstRef && firstRef.collectionId).toBe(collA);
    expect(related.content.de).toHaveLength(1);

    // Only `en` holds a reference into collB, so only `en` loses one
    expect(result.issues).toHaveLength(1);
    const issue = result.issues[0]!;
    if (
      issue.issue !== 'content_loss' ||
      issue.reason !== 'collections_narrowed'
    ) {
      throw new Error(`expected a narrowed ofCollections, got ${issue.issue}`);
    }
    expect(issue.fieldDefinitionId).toBe(fieldId);
    expect(issue.fieldSlug).toBe('related');
    expect(issue.language).toBe('en');
    expect(issue.itemCount).toBe(1);
    expect(issue.currentValue.content.en).toHaveLength(1);
    expect(issue.currentValue.content.de).toBeUndefined();
  });

  it('keeps an Asset reference inside a narrowed ofCollections', () => {
    const fieldId = uuid();
    const collA = uuid();
    const collB = uuid();
    const oldDefs: FieldDefinition[] = [
      {
        id: fieldId,
        slug: 'related',
        valueType: 'reference' as const,
        fieldType: 'entry' as const,
        label: { en: 'Related', de: 'Related' },
        description: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12' as const,
        ofCollections: [collA, collB],
        min: null,
        max: null,
      },
    ];
    const newDefs: FieldDefinition[] = [
      { ...oldDefs[0]!, ofCollections: [collA] } as FieldDefinition,
    ];
    const asset = { id: uuid(), objectType: 'asset' as const };
    const values: Record<string, Value> = {
      related: {
        objectType: 'value',
        valueType: 'reference',
        content: { en: [asset], de: [asset] },
      },
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    // `ofCollections` constrains Entry references only, so nothing is lost.
    // The Value still fails the `entry` field's own schema, which is a
    // resolvable issue and not this rule's business
    expect(
      result.issues.filter((issue) => issue.issue === 'content_loss')
    ).toHaveLength(0);
    const related = result.values['related'] as ReferencedValue;
    expect(related.content.en).toHaveLength(1);
    expect(related.content.de).toHaveLength(1);
  });

  it('does not strip component items when ofComponents is empty (all allowed)', () => {
    const fieldId = uuid();
    const compA = uuid();
    const oldDefs: FieldDefinition[] = [
      {
        id: fieldId,
        slug: 'blocks',
        valueType: 'component' as const,
        fieldType: 'dynamic' as const,
        label: { en: 'Blocks', de: 'Blocks' },
        description: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12' as const,
        ofComponents: [] as string[],
        min: null,
        max: null,
      },
    ];
    const newDefs: FieldDefinition[] = [{ ...oldDefs[0]! }];
    const values: Record<string, Value> = {
      blocks: {
        objectType: 'value',
        valueType: 'component',
        content: [{ id: uuid(), componentId: compA, values: {} }],
      },
    };
    const changes = diffFieldDefinitions(oldDefs, newDefs);

    const result = transformEntryValues(
      entryId,
      collectionId,
      values,
      oldDefs,
      newDefs,
      changes,
      languages
    );

    expect(result.issues).toHaveLength(0);
    const blocks = result.values['blocks'] as ComponentValue;
    expect(blocks.content).toHaveLength(1);
  });
});
