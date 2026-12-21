import { describe, expect, it } from 'vitest';
import { z } from '@hono/zod-openapi';
import { uuid } from '../test/setup.js';
import {
  dateFieldDefinitionSchema,
  datetimeFieldDefinitionSchema,
  emailFieldDefinitionSchema,
  ipv4FieldDefinitionSchema,
  markdownFieldDefinitionSchema,
  numberFieldDefinitionSchema,
  numberSelectFieldDefinitionSchema,
  rangeFieldDefinitionSchema,
  flattenFieldDefinitions,
  flattenFieldDefinitionsWithPaths,
  resolveOfComponents,
  stringSelectFieldDefinitionSchema,
  telephoneFieldDefinitionSchema,
  textFieldDefinitionSchema,
  textareaFieldDefinitionSchema,
  timeFieldDefinitionSchema,
  urlFieldDefinitionSchema,
  type DynamicFieldDefinition,
} from './fieldSchema.js';
import type { SupportedLanguage } from './baseSchema.js';
import type { MarkdownFeatures } from './buildMdAstSchema.js';

/** All markdown features OFF. Per-test overrides opt in to what's needed. */
const baseMarkdownFeatures: MarkdownFeatures = {
  headings: [],
  blockquotes: false,
  lists: false,
  codeBlocks: false,
  thematicBreak: false,
  rawHtml: false,
  tables: false,
  taskListItems: false,
  footnotes: false,
  emphasis: false,
  strong: false,
  inlineCode: false,
  externalLinks: false,
  entryReferences: false,
  externalImages: false,
  assetReferences: false,
  strikethrough: false,
  hardLineBreaks: false,
};

function makeMarkdownFieldDef(overrides: {
  features?: Partial<MarkdownFeatures>;
  ofCollections?: string[];
  ofAssetMimeTypes?: string[];
  min?: number | null;
  max?: number | null;
  isRequired?: boolean;
  defaultValue?: unknown;
}) {
  return {
    id: uuid(),
    slug: 'body',
    fieldType: 'markdown' as const,
    valueType: 'mdast' as const,
    label: { en: 'Body' },
    description: null,
    isRequired: overrides.isRequired ?? false,
    isDisabled: false,
    isUnique: false as const,
    inputWidth: '12' as const,
    min: overrides.min ?? null,
    max: overrides.max ?? null,
    features: { ...baseMarkdownFeatures, ...overrides.features },
    ofCollections: overrides.ofCollections ?? [],
    ofAssetMimeTypes: overrides.ofAssetMimeTypes ?? [],
    defaultValue: overrides.defaultValue ?? null,
  };
}

const baseDynamicField: DynamicFieldDefinition = {
  id: uuid(),
  slug: 'blocks',
  fieldType: 'dynamic',
  valueType: 'component',
  label: { en: 'Blocks' },
  description: null,
  isRequired: false,
  isDisabled: false,
  isUnique: false,
  inputWidth: '12',
  ofComponents: [],
  min: null,
  max: null,
};

describe('flattenFieldDefinitionsWithPaths', () => {
  const first = { ...baseDynamicField, id: uuid(), slug: 'first' };
  const grouped = { ...baseDynamicField, id: uuid(), slug: 'grouped' };
  const last = { ...baseDynamicField, id: uuid(), slug: 'last' };

  it('pairs each definition with its path, in document order', () => {
    const result = flattenFieldDefinitionsWithPaths([
      first,
      {
        isGroup: true,
        id: uuid(),
        label: { en: 'Group' },
        description: null,
        fieldDefinitions: [grouped],
      },
      last,
    ]);

    expect(result).toStrictEqual([
      { fieldDefinition: first, path: [0] },
      { fieldDefinition: grouped, path: [1, 'fieldDefinitions', 0] },
      { fieldDefinition: last, path: [2] },
    ]);
  });

  it('returns the same definitions as flattenFieldDefinitions', () => {
    const input = [
      first,
      {
        isGroup: true as const,
        id: uuid(),
        label: { en: 'Group' },
        description: null,
        fieldDefinitions: [grouped],
      },
    ];
    expect(
      flattenFieldDefinitionsWithPaths(input).map((e) => e.fieldDefinition)
    ).toStrictEqual(flattenFieldDefinitions(input));
  });
});

describe('resolveOfComponents', () => {
  it('expands an empty ofComponents to all component ids', () => {
    const componentIds = [uuid(), uuid(), uuid()];

    const result = resolveOfComponents(baseDynamicField, componentIds);

    expect(result).toEqual(componentIds);
  });

  it('returns the field-defined ofComponents in order when non-empty', () => {
    const a = uuid();
    const b = uuid();
    const componentIds = [a, b, uuid()];

    const result = resolveOfComponents(
      { ...baseDynamicField, ofComponents: [a, b] },
      componentIds
    );

    expect(result).toEqual([a, b]);
  });

  it('names a Component the field lists twice once', () => {
    const a = uuid();
    const b = uuid();

    const result = resolveOfComponents(
      { ...baseDynamicField, ofComponents: [a, b, a] },
      [a, b]
    );

    expect(result).toEqual([a, b]);
  });
});

describe('markdownFieldDefinitionSchema', () => {
  it('accepts a minimal valid markdown field definition', () => {
    expect(() =>
      markdownFieldDefinitionSchema.parse(makeMarkdownFieldDef({}))
    ).not.toThrow();
  });

  describe('taskListItems requires lists', () => {
    it('rejects taskListItems: true when lists: false', () => {
      expect(() =>
        markdownFieldDefinitionSchema.parse(
          makeMarkdownFieldDef({
            features: { lists: false, taskListItems: true },
          })
        )
      ).toThrow(/taskListItems requires lists/i);
    });

    it('accepts taskListItems: true when lists: true', () => {
      expect(() =>
        markdownFieldDefinitionSchema.parse(
          makeMarkdownFieldDef({
            features: { lists: true, taskListItems: true },
          })
        )
      ).not.toThrow();
    });

    it('accepts taskListItems: false regardless of lists', () => {
      expect(() =>
        markdownFieldDefinitionSchema.parse(
          makeMarkdownFieldDef({
            features: { lists: false, taskListItems: false },
          })
        )
      ).not.toThrow();
    });
  });

  describe('defaultValue must satisfy features, in each language', () => {
    /** A root holding one heading of the given depth. */
    const headingTree = (depth: number) => ({
      type: 'root',
      children: [
        {
          type: 'heading',
          depth,
          children: [{ type: 'text', value: 'Hello' }],
        },
      ],
    });

    it('accepts null defaultValue regardless of features', () => {
      expect(() =>
        markdownFieldDefinitionSchema.parse(
          makeMarkdownFieldDef({ defaultValue: null })
        )
      ).not.toThrow();
    });

    it('refuses an empty defaultValue, so only null means none', () => {
      const result = markdownFieldDefinitionSchema.safeParse(
        makeMarkdownFieldDef({ defaultValue: {} })
      );

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['defaultValue']);
    });

    it('rejects defaultValue using a node type not enabled by features', () => {
      // tables disabled, but defaultValue tries to contain a table.
      expect(() =>
        markdownFieldDefinitionSchema.parse(
          makeMarkdownFieldDef({
            features: { tables: false },
            defaultValue: {
              en: {
                type: 'root',
                children: [
                  {
                    type: 'table',
                    align: [null],
                    children: [
                      {
                        type: 'tableRow',
                        children: [
                          {
                            type: 'tableCell',
                            children: [{ type: 'text', value: 'x' }],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            },
          })
        )
      ).toThrow();
    });

    it('accepts a tree per language using only enabled node types', () => {
      const result = markdownFieldDefinitionSchema.safeParse(
        makeMarkdownFieldDef({
          features: { headings: [2] },
          defaultValue: { en: headingTree(2), de: headingTree(2) },
        })
      );

      expect(result.success).toBe(true);
      expect(Object.keys(result.data?.defaultValue ?? {})).toEqual([
        'en',
        'de',
      ]);
    });

    it('rejects a heading depth outside features.headings, naming its language', () => {
      const result = markdownFieldDefinitionSchema.safeParse(
        makeMarkdownFieldDef({
          features: { headings: [3, 4, 5, 6] },
          defaultValue: { en: headingTree(3), de: headingTree(1) },
        })
      );

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path.slice(0, 2)).toEqual([
        'defaultValue',
        'de',
      ]);
    });

    it('refuses a language the schema does not know', () => {
      const result = markdownFieldDefinitionSchema.safeParse(
        makeMarkdownFieldDef({
          features: { headings: [2] },
          defaultValue: { xx: headingTree(2) },
        })
      );

      expect(result.success).toBe(false);
    });

    it('refuses a default written as one tree for every language', () => {
      const result = markdownFieldDefinitionSchema.safeParse(
        makeMarkdownFieldDef({
          features: { headings: [2] },
          defaultValue: headingTree(2),
        })
      );

      expect(result.success).toBe(false);
    });
  });

  describe('min/max constraint', () => {
    it('rejects min > max', () => {
      expect(() =>
        markdownFieldDefinitionSchema.parse(
          makeMarkdownFieldDef({ min: 5, max: 2 })
        )
      ).toThrow();
    });

    it('accepts min === max', () => {
      expect(() =>
        markdownFieldDefinitionSchema.parse(
          makeMarkdownFieldDef({ min: 3, max: 3 })
        )
      ).not.toThrow();
    });
  });
});

describe('stringSelectFieldDefinitionSchema defaultValue refinement', () => {
  const makeSelectFieldDef = (defaultValue: string | null) => ({
    id: uuid(),
    slug: 'choice',
    valueType: 'string' as const,
    fieldType: 'select' as const,
    label: { en: 'Choice' },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12' as const,
    defaultValue,
    options: [
      { value: 'a', label: { en: 'A' } },
      { value: 'b', label: { en: 'B' } },
    ],
  });

  it('accepts a non-null defaultValue that is one of the options', () => {
    expect(() =>
      stringSelectFieldDefinitionSchema.parse(makeSelectFieldDef('a'))
    ).not.toThrow();
  });

  it('accepts a null defaultValue', () => {
    expect(() =>
      stringSelectFieldDefinitionSchema.parse(makeSelectFieldDef(null))
    ).not.toThrow();
  });

  it('rejects a non-null defaultValue that is not among the options', () => {
    expect(() =>
      stringSelectFieldDefinitionSchema.parse(makeSelectFieldDef('c'))
    ).toThrow();
  });
});

describe('numberSelectFieldDefinitionSchema defaultValue refinement', () => {
  // A number select forces min and max to null, so the bound rules it inherits
  // from the number base are vacuous and only the option rule applies.
  const makeNumberSelectFieldDef = (defaultValue: number | null) => ({
    id: uuid(),
    slug: 'choice',
    valueType: 'number' as const,
    fieldType: 'select' as const,
    label: { en: 'Choice' },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false as const,
    inputWidth: '12' as const,
    min: null,
    max: null,
    defaultValue,
    options: [
      { value: 1, label: { en: 'One' } },
      { value: 2, label: { en: 'Two' } },
    ],
  });

  it('accepts a non-null defaultValue that is one of the options', () => {
    expect(() =>
      numberSelectFieldDefinitionSchema.parse(makeNumberSelectFieldDef(1))
    ).not.toThrow();
  });

  it('accepts a null defaultValue', () => {
    expect(() =>
      numberSelectFieldDefinitionSchema.parse(makeNumberSelectFieldDef(null))
    ).not.toThrow();
  });

  it('rejects a non-null defaultValue that is not among the options', () => {
    expect(() =>
      numberSelectFieldDefinitionSchema.parse(makeNumberSelectFieldDef(3))
    ).toThrow();
  });
});

describe('a text or textarea default holds one Value per language', () => {
  const makeTextFieldDef = (overrides: {
    fieldType?: 'text' | 'textarea';
    min?: number | null;
    max?: number | null;
    isUnique?: boolean;
    defaultValue?: Partial<Record<SupportedLanguage, string>> | null;
  }) => ({
    id: uuid(),
    slug: 'title',
    valueType: 'string' as const,
    fieldType: overrides.fieldType ?? ('text' as const),
    label: { en: 'Title' },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: overrides.isUnique ?? false,
    inputWidth: '12' as const,
    min: overrides.min ?? null,
    max: overrides.max ?? null,
    defaultValue: overrides.defaultValue ?? null,
  });

  const parseTextFieldDef = (
    overrides: Parameters<typeof makeTextFieldDef>[0]
  ) =>
    (overrides.fieldType === 'textarea'
      ? textareaFieldDefinitionSchema
      : textFieldDefinitionSchema
    ).safeParse(makeTextFieldDef(overrides));

  for (const fieldType of ['text', 'textarea'] as const) {
    it(`takes a ${fieldType} default in each language`, () => {
      const result = parseTextFieldDef({
        fieldType,
        defaultValue: { en: 'Contact', de: 'Kontakt' },
      });

      expect(result.success).toBe(true);
      expect(result.data?.defaultValue).toEqual({
        en: 'Contact',
        de: 'Kontakt',
      });
    });

    it(`takes a ${fieldType} default that names one language alone`, () => {
      expect(
        parseTextFieldDef({ fieldType, defaultValue: { en: 'Contact' } })
          .success
      ).toBe(true);
    });

    it(`refuses an empty ${fieldType} default, so only null means none`, () => {
      const result = parseTextFieldDef({ fieldType, defaultValue: {} });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['defaultValue']);
      expect(result.error?.issues[0]?.message).toMatch(
        /names at least one language/
      );
    });
  }

  it('accepts a null defaultValue even when min and max are set', () => {
    expect(
      parseTextFieldDef({ min: 2, max: 5, defaultValue: null }).success
    ).toBe(true);
  });

  it('accepts a defaultValue whose length is within the range', () => {
    expect(
      parseTextFieldDef({ min: 2, max: 5, defaultValue: { en: 'abc' } }).success
    ).toBe(true);
  });

  it('accepts a defaultValue length equal to min or max', () => {
    expect(
      parseTextFieldDef({ min: 2, max: 5, defaultValue: { en: 'ab' } }).success
    ).toBe(true);
    expect(
      parseTextFieldDef({ min: 2, max: 5, defaultValue: { en: 'abcde' } })
        .success
    ).toBe(true);
  });

  it('accepts any defaultValue when min and max are null', () => {
    expect(
      parseTextFieldDef({ defaultValue: { en: 'anything at all' } }).success
    ).toBe(true);
  });

  it('rejects a defaultValue shorter than min, naming the language', () => {
    const result = parseTextFieldDef({
      min: 3,
      defaultValue: { en: 'abc', de: 'ab' },
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(1);
    expect(result.error?.issues[0]?.path).toEqual(['defaultValue', 'de']);
  });

  it('rejects a defaultValue longer than max, naming the language', () => {
    const result = parseTextFieldDef({
      max: 3,
      defaultValue: { en: 'abcd', de: 'abc' },
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(1);
    expect(result.error?.issues[0]?.path).toEqual(['defaultValue', 'en']);
  });

  it('rejects a textarea defaultValue outside the range too', () => {
    expect(
      parseTextFieldDef({
        fieldType: 'textarea',
        max: 3,
        defaultValue: { de: 'abcd' },
      }).success
    ).toBe(false);
  });

  it('refuses a language the schema does not know', () => {
    const result = textFieldDefinitionSchema.safeParse({
      ...makeTextFieldDef({}),
      defaultValue: { xx: 'Contact' },
    });

    expect(result.success).toBe(false);
  });

  it('refuses a default written as one string for every language', () => {
    for (const schema of [
      textFieldDefinitionSchema,
      textareaFieldDefinitionSchema,
    ]) {
      expect(
        schema.safeParse({
          ...makeTextFieldDef({}),
          defaultValue: 'Kontakt',
        }).success
      ).toBe(false);
    }
  });

  it('refuses a default on a unique field, in every language', () => {
    const result = parseTextFieldDef({
      isUnique: true,
      defaultValue: { en: 'Contact', de: 'Kontakt' },
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toMatch(
      /unique field cannot have a default/i
    );
  });

  it('counts a defaultValue in code points, as the Value it has to pass does', () => {
    // Two emoji are two code points and four UTF-16 code units. Counting
    // code units here would refuse a default the Value itself takes, so the
    // bound Zod applies to the Value is asserted next to the refinement.
    const twoEmoji = '\u{1F600}\u{1F600}';

    expect(z.string().min(2).max(2).safeParse(twoEmoji).success).toBe(true);
    expect(
      parseTextFieldDef({ min: 2, max: 2, defaultValue: { en: twoEmoji } })
        .success
    ).toBe(true);
  });

  it('rejects a defaultValue of more code points than max', () => {
    expect(
      parseTextFieldDef({
        max: 2,
        defaultValue: { en: '\u{1F600}'.repeat(3) },
      }).success
    ).toBe(false);
  });
});

describe('numberFieldDefinitionSchema defaultValue range refinement', () => {
  const makeNumberFieldDef = (overrides: {
    min?: number | null;
    max?: number | null;
    defaultValue?: number | null;
  }) => ({
    id: uuid(),
    slug: 'quantity',
    valueType: 'number' as const,
    fieldType: 'number' as const,
    label: { en: 'Count' },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false as const,
    inputWidth: '12' as const,
    min: overrides.min ?? null,
    max: overrides.max ?? null,
    defaultValue: overrides.defaultValue ?? null,
  });

  it('accepts a null defaultValue even when min and max are set', () => {
    expect(() =>
      numberFieldDefinitionSchema.parse(
        makeNumberFieldDef({ min: 0, max: 10, defaultValue: null })
      )
    ).not.toThrow();
  });

  it('accepts a defaultValue within the range', () => {
    expect(() =>
      numberFieldDefinitionSchema.parse(
        makeNumberFieldDef({ min: 0, max: 10, defaultValue: 5 })
      )
    ).not.toThrow();
  });

  it('accepts a defaultValue equal to min or max', () => {
    expect(() =>
      numberFieldDefinitionSchema.parse(
        makeNumberFieldDef({ min: 0, max: 10, defaultValue: 0 })
      )
    ).not.toThrow();
    expect(() =>
      numberFieldDefinitionSchema.parse(
        makeNumberFieldDef({ min: 0, max: 10, defaultValue: 10 })
      )
    ).not.toThrow();
  });

  it('accepts any defaultValue when min and max are null', () => {
    expect(() =>
      numberFieldDefinitionSchema.parse(
        makeNumberFieldDef({ defaultValue: 9999 })
      )
    ).not.toThrow();
  });

  it('rejects a defaultValue below min', () => {
    expect(() =>
      numberFieldDefinitionSchema.parse(
        makeNumberFieldDef({ min: 0, defaultValue: -1 })
      )
    ).toThrow();
  });

  it('rejects a defaultValue above max', () => {
    expect(() =>
      numberFieldDefinitionSchema.parse(
        makeNumberFieldDef({ max: 10, defaultValue: 11 })
      )
    ).toThrow();
  });
});

describe('rangeFieldDefinitionSchema defaultValue range refinement', () => {
  const makeRangeFieldDef = (overrides: {
    min: number;
    max: number;
    defaultValue: number;
  }) => ({
    id: uuid(),
    slug: 'volume',
    valueType: 'number' as const,
    fieldType: 'range' as const,
    label: { en: 'Volume' },
    description: null,
    isRequired: true as const,
    isDisabled: false,
    isUnique: false as const,
    inputWidth: '12' as const,
    min: overrides.min,
    max: overrides.max,
    defaultValue: overrides.defaultValue,
  });

  it('accepts a defaultValue within the range', () => {
    expect(() =>
      rangeFieldDefinitionSchema.parse(
        makeRangeFieldDef({ min: 0, max: 10, defaultValue: 5 })
      )
    ).not.toThrow();
  });

  it('accepts a defaultValue equal to min or max', () => {
    expect(() =>
      rangeFieldDefinitionSchema.parse(
        makeRangeFieldDef({ min: 0, max: 10, defaultValue: 0 })
      )
    ).not.toThrow();
    expect(() =>
      rangeFieldDefinitionSchema.parse(
        makeRangeFieldDef({ min: 0, max: 10, defaultValue: 10 })
      )
    ).not.toThrow();
  });

  it('rejects a defaultValue below min', () => {
    expect(() =>
      rangeFieldDefinitionSchema.parse(
        makeRangeFieldDef({ min: 0, max: 10, defaultValue: -1 })
      )
    ).toThrow();
  });

  it('rejects a defaultValue above max', () => {
    expect(() =>
      rangeFieldDefinitionSchema.parse(
        makeRangeFieldDef({ min: 0, max: 10, defaultValue: 999 })
      )
    ).toThrow();
  });
});

describe('unique string fields cannot carry a default (per field type)', () => {
  // The Add Field editor validates a single field against its per-type leaf
  // schema, so every string field type has to carry the unique/default rule.
  // `text` and `textarea` hold a default per language, so they apply the rule
  // beside the shared string base rather than through it.
  const stringFieldTypes: {
    fieldType: string;
    schema: z.ZodType;
    defaultValue: string | Partial<Record<SupportedLanguage, string>>;
    extra?: Record<string, unknown>;
  }[] = [
    {
      fieldType: 'text',
      schema: textFieldDefinitionSchema,
      defaultValue: { en: 'foo', de: 'foo' },
      extra: { min: null, max: null },
    },
    {
      fieldType: 'textarea',
      schema: textareaFieldDefinitionSchema,
      defaultValue: { en: 'foo', de: 'foo' },
      extra: { min: null, max: null },
    },
    {
      fieldType: 'email',
      schema: emailFieldDefinitionSchema,
      defaultValue: 'a@b.com',
    },
    {
      fieldType: 'url',
      schema: urlFieldDefinitionSchema,
      defaultValue: 'https://elek.io',
    },
    {
      fieldType: 'ipv4',
      schema: ipv4FieldDefinitionSchema,
      defaultValue: '127.0.0.1',
    },
    {
      fieldType: 'date',
      schema: dateFieldDefinitionSchema,
      defaultValue: '2024-01-01',
    },
    {
      fieldType: 'time',
      schema: timeFieldDefinitionSchema,
      defaultValue: '12:00:00',
    },
    {
      fieldType: 'datetime',
      schema: datetimeFieldDefinitionSchema,
      defaultValue: '2024-01-01T00:00:00.000Z',
    },
    {
      fieldType: 'telephone',
      schema: telephoneFieldDefinitionSchema,
      defaultValue: '+491234567890',
    },
    {
      fieldType: 'select',
      schema: stringSelectFieldDefinitionSchema,
      defaultValue: 'foo',
      extra: { options: [{ value: 'foo', label: { en: 'Foo' } }] },
    },
  ];

  const makeFieldDef = (
    fieldType: string,
    isUnique: boolean,
    defaultValue: string | Partial<Record<SupportedLanguage, string>> | null,
    extra: Record<string, unknown> = {}
  ) => ({
    id: uuid(),
    slug: 'sku',
    valueType: 'string' as const,
    fieldType,
    label: { en: 'SKU' },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique,
    inputWidth: '12' as const,
    defaultValue,
    ...extra,
  });

  for (const { fieldType, schema, defaultValue, extra } of stringFieldTypes) {
    it(`rejects a unique ${fieldType} field with a non-null default at the leaf schema`, () => {
      expect(() =>
        schema.parse(makeFieldDef(fieldType, true, defaultValue, extra))
      ).toThrow(/unique field cannot have a default/i);
    });

    it(`accepts a unique ${fieldType} field with a null default`, () => {
      expect(() =>
        schema.parse(makeFieldDef(fieldType, true, null, extra))
      ).not.toThrow();
    });

    it(`accepts a non-unique ${fieldType} field with a default`, () => {
      expect(() =>
        schema.parse(makeFieldDef(fieldType, false, defaultValue, extra))
      ).not.toThrow();
    });
  }
});
