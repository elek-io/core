import { describe, expect, it } from 'vitest';
import { v4 as uuid } from 'uuid';
import type { FieldDefinition } from '../schema/fieldSchema.js';
import type { ProjectLanguages } from '../schema/projectSchema.js';
import type { Value } from '../schema/valueSchema.js';
import { missingRequiredOf } from './entryTransform.js';
import { defaultValueOf } from './shared.js';

const languages: ProjectLanguages = ['en', 'de'];

function makeField(overrides: Record<string, unknown>): FieldDefinition {
  return {
    id: uuid(),
    slug: 'test',
    label: { en: 'Test' },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12',
    ...overrides,
  } as FieldDefinition;
}

const makeTextField = (overrides: Record<string, unknown>) =>
  makeField({
    valueType: 'string',
    fieldType: 'text',
    min: null,
    max: null,
    defaultValue: null,
    ...overrides,
  });

const paragraph = (text: string) => ({
  type: 'root',
  children: [{ type: 'paragraph', children: [{ type: 'text', value: text }] }],
});

const makeMarkdownField = (overrides: Record<string, unknown>) =>
  makeField({
    valueType: 'mdast',
    fieldType: 'markdown',
    min: null,
    max: null,
    features: {},
    ofCollections: [],
    ofAssetMimeTypes: [],
    defaultValue: null,
    ...overrides,
  });

describe('defaultValueOf', () => {
  describe('text, textarea and markdown hold one default per language', () => {
    it('gives each language the words the field has for it', () => {
      const field = makeTextField({
        defaultValue: { en: 'Contact', de: 'Kontakt' },
      });

      expect(defaultValueOf(field, languages)).toEqual({
        objectType: 'value',
        valueType: 'string',
        content: { en: 'Contact', de: 'Kontakt' },
      });
    });

    it('leaves a language the field gives no default for empty', () => {
      const field = makeTextField({ defaultValue: { en: 'Contact' } });

      expect(defaultValueOf(field, languages)).toEqual({
        objectType: 'value',
        valueType: 'string',
        content: { en: 'Contact', de: null },
      });
    });

    it('leaves every language empty without a default', () => {
      expect(defaultValueOf(makeTextField({}), languages)).toEqual({
        objectType: 'value',
        valueType: 'string',
        content: { en: null, de: null },
      });
    });

    it('gives a textarea its words per language too', () => {
      const field = makeTextField({
        fieldType: 'textarea',
        defaultValue: { de: 'Impressum' },
      });

      expect(defaultValueOf(field, languages).content).toEqual({
        en: null,
        de: 'Impressum',
      });
    });

    it('gives each language its own markdown tree', () => {
      const field = makeMarkdownField({
        defaultValue: { en: paragraph('Hi'), de: paragraph('Hallo') },
      });

      expect(defaultValueOf(field, languages)).toEqual({
        objectType: 'value',
        valueType: 'mdast',
        content: { en: paragraph('Hi'), de: paragraph('Hallo') },
      });
    });

    it('leaves a markdown language the field gives no tree for empty', () => {
      const field = makeMarkdownField({
        defaultValue: { en: paragraph('Hi') },
      });

      expect(defaultValueOf(field, languages).content).toEqual({
        en: paragraph('Hi'),
        de: null,
      });
    });

    it('leaves every language empty without a markdown default', () => {
      expect(defaultValueOf(makeMarkdownField({}), languages)).toEqual({
        objectType: 'value',
        valueType: 'mdast',
        content: { en: null, de: null },
      });
    });

    it('copies a markdown tree, so no Entry edits the field definition', () => {
      const tree = paragraph('Hi');
      const field = makeMarkdownField({ defaultValue: { en: tree } });

      const first = defaultValueOf(field, languages);
      const second = defaultValueOf(field, languages);

      expect(first.content).not.toBe(second.content);
      expect(
        first.valueType === 'mdast' ? first.content.en : undefined
      ).not.toBe(tree);
    });
  });

  describe('every other field type holds one default for every language', () => {
    it('writes a string default of a formatted type into every language', () => {
      const field = makeField({
        valueType: 'string',
        fieldType: 'email',
        defaultValue: 'hello@elek.io',
      });

      expect(defaultValueOf(field, languages).content).toEqual({
        en: 'hello@elek.io',
        de: 'hello@elek.io',
      });
    });

    it('writes a number default into every language', () => {
      const field = makeField({
        valueType: 'number',
        fieldType: 'number',
        min: null,
        max: null,
        defaultValue: 42,
      });

      expect(defaultValueOf(field, languages)).toEqual({
        objectType: 'value',
        valueType: 'number',
        content: { en: 42, de: 42 },
      });
    });

    it('leaves a number without a default empty in every language', () => {
      const field = makeField({
        valueType: 'number',
        fieldType: 'number',
        min: null,
        max: null,
        defaultValue: null,
      });

      expect(defaultValueOf(field, languages).content).toEqual({
        en: null,
        de: null,
      });
    });

    it('writes a toggle default into every language', () => {
      const field = makeField({
        valueType: 'boolean',
        fieldType: 'toggle',
        isRequired: true,
        defaultValue: false,
      });

      expect(defaultValueOf(field, languages)).toEqual({
        objectType: 'value',
        valueType: 'boolean',
        content: { en: false, de: false },
      });
    });

    it('starts a reference field with an empty list per language', () => {
      const field = makeField({
        valueType: 'reference',
        fieldType: 'asset',
        min: null,
        max: null,
        ofAssetMimeTypes: [],
      });

      expect(defaultValueOf(field, languages)).toEqual({
        objectType: 'value',
        valueType: 'reference',
        content: { en: [], de: [] },
      });
    });

    it('starts a dynamic field with one empty list', () => {
      const field = makeField({
        valueType: 'component',
        fieldType: 'dynamic',
        ofComponents: [],
        min: null,
        max: null,
      });

      expect(defaultValueOf(field, languages)).toEqual({
        objectType: 'value',
        valueType: 'component',
        content: [],
      });
    });
  });
});

describe('missingRequiredOf', () => {
  it('asks for nothing on an optional field, whatever it holds', () => {
    const field = makeTextField({});

    expect(
      missingRequiredOf(field, defaultValueOf(field, languages), languages)
    ).toEqual([]);
  });

  it('names each language a required field has no default for', () => {
    const field = makeTextField({
      isRequired: true,
      defaultValue: { en: 'Contact' },
    });

    expect(
      missingRequiredOf(field, defaultValueOf(field, languages), languages)
    ).toEqual([{ language: 'de' }]);
  });

  it('names every language of a required field with no default at all', () => {
    const field = makeTextField({ isRequired: true });

    expect(
      missingRequiredOf(field, defaultValueOf(field, languages), languages)
    ).toEqual([{ language: 'en' }, { language: 'de' }]);
  });

  it('asks for nothing when a required field has every language', () => {
    const field = makeTextField({
      isRequired: true,
      defaultValue: { en: 'Contact', de: 'Kontakt' },
    });

    expect(
      missingRequiredOf(field, defaultValueOf(field, languages), languages)
    ).toEqual([]);
  });

  it('counts an empty list of references as empty, as the value schema does', () => {
    const field = makeField({
      valueType: 'reference',
      fieldType: 'asset',
      isRequired: true,
      min: null,
      max: null,
      ofAssetMimeTypes: [],
    });

    expect(
      missingRequiredOf(field, defaultValueOf(field, languages), languages)
    ).toEqual([{ language: 'en' }, { language: 'de' }]);
  });

  it('names no language for a required dynamic field, which holds one list', () => {
    const field = makeField({
      valueType: 'component',
      fieldType: 'dynamic',
      isRequired: true,
      ofComponents: [],
      min: null,
      max: null,
    });

    expect(
      missingRequiredOf(field, defaultValueOf(field, languages), languages)
    ).toEqual([{}]);
  });

  it('asks for nothing from a required dynamic field holding an item', () => {
    const field = makeField({
      valueType: 'component',
      fieldType: 'dynamic',
      isRequired: true,
      ofComponents: [],
      min: null,
      max: null,
    });
    const value: Value = {
      objectType: 'value',
      valueType: 'component',
      content: [{ id: uuid(), componentId: uuid(), values: {} }],
    };

    expect(missingRequiredOf(field, value, languages)).toEqual([]);
  });

  it('names each language a required markdown field has no tree for', () => {
    const field = makeMarkdownField({
      isRequired: true,
      defaultValue: { de: paragraph('Hallo') },
    });

    expect(
      missingRequiredOf(field, defaultValueOf(field, languages), languages)
    ).toEqual([{ language: 'en' }]);
  });
});
