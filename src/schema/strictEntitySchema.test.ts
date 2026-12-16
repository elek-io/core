import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { uuid } from '../test/setup.js';
import {
  getCreateCollectionSchemaFromLanguages,
  getCreateComponentSchemaFromLanguages,
  getCreateEntrySchemaFromFieldDefinitions,
  getEntrySchemaFromFieldDefinitions,
  getUpdateCollectionSchemaFromLanguages,
  getUpdateComponentSchemaFromLanguages,
  getUpdateEntrySchemaFromFieldDefinitions,
} from './strictEntitySchema.js';
import {
  entryTitleFieldTypeSchema,
  flattenFieldDefinitions,
  type FieldDefinition,
  type FieldDefinitionGroup,
  type FieldDefinitionOrGroup,
} from './fieldSchema.js';

const singleLanguage = ['en'] as const;
const bilingual = ['en', 'de'] as const;

type TranslatableString = Record<string, string>;

function titleFieldDef(
  label: TranslatableString,
  description: TranslatableString | null = null,
  slug = 'title'
): FieldDefinition {
  return {
    id: uuid(),
    slug,
    valueType: 'string',
    fieldType: 'text',
    label,
    description,
    isRequired: true,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12',
    min: null,
    max: null,
    defaultValue: null,
  };
}

/** The id of the first field definition of the list that can title an Entry. */
function entryTitleIdOf(fieldDefinitions: FieldDefinitionOrGroup[]): string {
  const candidate = flattenFieldDefinitions(fieldDefinitions).find(
    (fieldDefinition) =>
      entryTitleFieldTypeSchema.safeParse(fieldDefinition.fieldType).success
  );
  return candidate?.id ?? uuid();
}

function fieldGroup(
  label: TranslatableString,
  fieldDefinitions: FieldDefinition[],
  description: TranslatableString | null = null
): FieldDefinitionGroup {
  return {
    isGroup: true,
    id: uuid(),
    label,
    description,
    fieldDefinitions,
  };
}

function bilingualCollection({
  nameSingular = { en: 'Product', de: 'Produkt' },
  namePlural = { en: 'Products', de: 'Produkte' },
  description = { en: 'A product', de: 'Ein Produkt' },
  fieldDefinitions = [titleFieldDef({ en: 'Title', de: 'Titel' })],
  entryTitleFieldDefinitionId = entryTitleIdOf(fieldDefinitions),
}: {
  nameSingular?: TranslatableString;
  namePlural?: TranslatableString;
  description?: TranslatableString;
  fieldDefinitions?: FieldDefinitionOrGroup[];
  entryTitleFieldDefinitionId?: string;
} = {}) {
  return {
    projectId: uuid(),
    icon: 'home' as const,
    name: { singular: nameSingular, plural: namePlural },
    slug: { singular: 'product', plural: 'products' },
    description,
    entryTitleFieldDefinitionId,
    fieldDefinitions,
  };
}

function bilingualComponent({
  name = { en: 'Hero', de: 'Held' },
  description = { en: 'A hero section', de: 'Ein Hero-Bereich' },
  fieldDefinitions = [titleFieldDef({ en: 'Title', de: 'Titel' })],
}: {
  name?: TranslatableString;
  description?: TranslatableString | null;
  fieldDefinitions?: FieldDefinition[];
} = {}) {
  return {
    projectId: uuid(),
    name,
    slug: 'hero',
    description,
    fieldDefinitions,
  };
}

/** A text field whose default names the given languages. */
function textFieldDefWithDefault(
  defaultValue: Record<string, string> | null,
  slug = 'title'
): FieldDefinition {
  return {
    ...titleFieldDef({ en: 'Title', de: 'Titel' }, null, slug),
    valueType: 'string',
    fieldType: 'text',
    isRequired: false,
    defaultValue,
    min: null,
    max: null,
  };
}

/** A markdown field whose default names the given languages. */
function markdownFieldDefWithDefault(
  defaultValue: Record<string, unknown> | null
): FieldDefinition {
  return {
    id: uuid(),
    slug: 'body',
    valueType: 'mdast',
    fieldType: 'markdown',
    label: { en: 'Body', de: 'Inhalt' },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12',
    min: null,
    max: null,
    features: {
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
    },
    ofCollections: [],
    ofAssetMimeTypes: [],
    defaultValue,
  };
}

/** A root holding one paragraph, which every feature set allows. */
const oneParagraph = {
  type: 'root',
  children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Hi' }] }],
};

function zodIssuePaths(err: unknown) {
  if (!(err instanceof ZodError)) {
    throw new Error(`expected a ZodError, got ${String(err)}`);
  }
  return err.issues.map((issue) => issue.path);
}

function expectZodIssuesAt(err: unknown, paths: (string | number)[][]) {
  if (!(err instanceof ZodError)) {
    throw new Error(`expected a ZodError, got ${String(err)}`);
  }
  for (const path of paths) {
    const found = err.issues.some((issue) =>
      path.every((segment, i) => issue.path[i] === segment)
    );
    expect(
      found,
      `expected a ZodError issue with path prefix ${JSON.stringify(path)}; got paths ${JSON.stringify(err.issues.map((i) => i.path))}`
    ).toBe(true);
  }
}

// ---------------------------------------------------------------------------
// Collection
// ---------------------------------------------------------------------------

describe('getCreateCollectionSchemaFromLanguages', () => {
  it('accepts a fully translated collection', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    expect(() => schema.parse(bilingualCollection())).not.toThrow();
  });

  it('rejects when a project language is missing on name.singular', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse(
      bilingualCollection({ nameSingular: { en: 'Product' } })
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [['name', 'singular']]);
    }
  });

  it('rejects when a field definition label is missing a language', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse(
      bilingualCollection({
        fieldDefinitions: [titleFieldDef({ en: 'Title' })],
      })
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [['fieldDefinitions', 0, 'label']]);
    }
  });

  it('aggregates every missing-language issue into a single ZodError', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse(
      bilingualCollection({
        nameSingular: { en: 'Product' },
        namePlural: { de: 'Produkte' },
        description: { en: 'A product' },
        fieldDefinitions: [titleFieldDef({ en: 'Title' })],
      })
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [
        ['name', 'singular'],
        ['name', 'plural'],
        ['description'],
        ['fieldDefinitions', 0, 'label'],
      ]);
    }
  });

  it('allows nullable field-definition description to be null', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    expect(() =>
      schema.parse(
        bilingualCollection({
          fieldDefinitions: [titleFieldDef({ en: 'Title', de: 'Titel' }, null)],
        })
      )
    ).not.toThrow();
  });
});

describe('a default names only languages the Project holds', () => {
  it('takes a default that leaves a language of the Project out', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    expect(() =>
      schema.parse(
        bilingualCollection({
          fieldDefinitions: [textFieldDefWithDefault({ en: 'Contact' })],
        })
      )
    ).not.toThrow();
  });

  it('takes a default in every language of the Project', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    expect(() =>
      schema.parse(
        bilingualCollection({
          fieldDefinitions: [
            textFieldDefWithDefault({ en: 'Contact', de: 'Kontakt' }),
          ],
        })
      )
    ).not.toThrow();
  });

  it('refuses a language the Project does not hold, naming the field', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse(
      bilingualCollection({
        fieldDefinitions: [
          textFieldDefWithDefault({ en: 'Contact', fr: 'Contact' }),
        ],
      })
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [
        ['fieldDefinitions', 0, 'defaultValue'],
      ]);
      expect(
        result.error.issues.some((issue) => issue.message.includes('fr'))
      ).toBe(true);
    }
  });

  it('refuses it inside a group, at the nested path', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse(
      bilingualCollection({
        fieldDefinitions: [
          titleFieldDef({ en: 'Title', de: 'Titel' }),
          fieldGroup({ en: 'SEO', de: 'SEO' }, [
            textFieldDefWithDefault({ fr: 'Contact' }, 'meta-title'),
          ]),
        ],
      })
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [
        ['fieldDefinitions', 1, 'fieldDefinitions', 0, 'defaultValue'],
      ]);
    }
  });

  it('refuses it on a markdown default too', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse(
      bilingualCollection({
        fieldDefinitions: [
          titleFieldDef({ en: 'Title', de: 'Titel' }),
          markdownFieldDefWithDefault({ fr: oneParagraph }),
        ],
      })
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [
        ['fieldDefinitions', 1, 'defaultValue'],
      ]);
    }
  });

  it('refuses it on an update too', () => {
    const schema = getUpdateCollectionSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse({
      ...bilingualCollection({
        fieldDefinitions: [textFieldDefWithDefault({ fr: 'Contact' })],
      }),
      id: uuid(),
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [
        ['fieldDefinitions', 0, 'defaultValue'],
      ]);
    }
  });

  it("refuses it on a Component's field definition", () => {
    const schema = getCreateComponentSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse(
      bilingualComponent({
        fieldDefinitions: [textFieldDefWithDefault({ fr: 'Contact' })],
      })
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [
        ['fieldDefinitions', 0, 'defaultValue'],
      ]);
    }
  });

  it("refuses it on a Component's update too", () => {
    const schema = getUpdateComponentSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse({
      ...bilingualComponent({
        fieldDefinitions: [textFieldDefWithDefault({ fr: 'Contact' })],
      }),
      id: uuid(),
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [
        ['fieldDefinitions', 0, 'defaultValue'],
      ]);
    }
  });

  it('leaves a field type holding one default for every language alone', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    expect(() =>
      schema.parse(
        bilingualCollection({
          fieldDefinitions: [
            titleFieldDef({ en: 'Title', de: 'Titel' }),
            {
              ...titleFieldDef({ en: 'Mail', de: 'Mail' }, null, 'mail'),
              fieldType: 'email',
              defaultValue: 'hello@elek.io',
            } as FieldDefinition,
          ],
        })
      )
    ).not.toThrow();
  });

  it('takes a null default in every language of the Project', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    expect(() =>
      schema.parse(
        bilingualCollection({
          fieldDefinitions: [textFieldDefWithDefault(null)],
        })
      )
    ).not.toThrow();
  });
});

describe('getCreateCollectionSchemaFromLanguages with grouped fields', () => {
  it('accepts a fully translated group', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    expect(() =>
      schema.parse(
        bilingualCollection({
          fieldDefinitions: [
            fieldGroup(
              { en: 'SEO', de: 'SEO' },
              [titleFieldDef({ en: 'Meta', de: 'Meta' }, null, 'meta')],
              { en: 'Metadata', de: 'Metadaten' }
            ),
          ],
        })
      )
    ).not.toThrow();
  });

  it('reports a grouped field definition at its nested path, not its flattened index', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse(
      bilingualCollection({
        fieldDefinitions: [
          titleFieldDef({ en: 'Title', de: 'Titel' }),
          fieldGroup({ en: 'SEO', de: 'SEO' }, [
            titleFieldDef({ en: 'Meta', de: 'Meta' }, null, 'meta'),
            titleFieldDef({ en: 'Keywords' }, null, 'keywords'),
          ]),
        ],
      })
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      // The flattened index of `keywords` is 2, which is past the end of the
      // two-element `fieldDefinitions` array.
      expect(zodIssuePaths(result.error)).toStrictEqual([
        ['fieldDefinitions', 1, 'fieldDefinitions', 1, 'label', 'de'],
      ]);
    }
  });

  it('rejects a group label missing a language', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse(
      bilingualCollection({
        fieldDefinitions: [
          fieldGroup({ en: 'SEO' }, [
            titleFieldDef({ en: 'Meta', de: 'Meta' }, null, 'meta'),
          ]),
        ],
      })
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [['fieldDefinitions', 0, 'label']]);
    }
  });

  it('rejects a group description missing a language but allows null', () => {
    const schema = getCreateCollectionSchemaFromLanguages([...bilingual]);
    const withPartial = schema.safeParse(
      bilingualCollection({
        fieldDefinitions: [
          fieldGroup(
            { en: 'SEO', de: 'SEO' },
            [titleFieldDef({ en: 'Meta', de: 'Meta' }, null, 'meta')],
            { en: 'Metadata' }
          ),
        ],
      })
    );
    expect(withPartial.success).toBe(false);
    if (!withPartial.success) {
      expectZodIssuesAt(withPartial.error, [
        ['fieldDefinitions', 0, 'description'],
      ]);
    }

    expect(() =>
      schema.parse(
        bilingualCollection({
          fieldDefinitions: [
            fieldGroup({ en: 'SEO', de: 'SEO' }, [
              titleFieldDef({ en: 'Meta', de: 'Meta' }, null, 'meta'),
            ]),
          ],
        })
      )
    ).not.toThrow();
  });
});

describe('getUpdateCollectionSchemaFromLanguages', () => {
  it('accepts a fully translated update payload', () => {
    const schema = getUpdateCollectionSchemaFromLanguages([...bilingual]);
    expect(() =>
      schema.parse({ id: uuid(), ...bilingualCollection() })
    ).not.toThrow();
  });

  it('rejects a missing language on description', () => {
    const schema = getUpdateCollectionSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse({
      id: uuid(),
      ...bilingualCollection({ description: { en: 'A product' } }),
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [['description']]);
    }
  });
});

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

describe('getCreateComponentSchemaFromLanguages', () => {
  it('accepts a fully translated component', () => {
    const schema = getCreateComponentSchemaFromLanguages([...bilingual]);
    expect(() => schema.parse(bilingualComponent())).not.toThrow();
  });

  it('rejects when a project language is missing on name', () => {
    const schema = getCreateComponentSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse(
      bilingualComponent({ name: { en: 'Hero' } })
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [['name']]);
    }
  });

  it('accepts a null description (nullable)', () => {
    const schema = getCreateComponentSchemaFromLanguages([...bilingual]);
    expect(() =>
      schema.parse(bilingualComponent({ description: null }))
    ).not.toThrow();
  });

  it('aggregates name and field-definition issues into one ZodError', () => {
    const schema = getCreateComponentSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse(
      bilingualComponent({
        name: { en: 'Hero' },
        fieldDefinitions: [titleFieldDef({ de: 'Titel' })],
      })
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [
        ['name'],
        ['fieldDefinitions', 0, 'label'],
      ]);
    }
  });
});

describe('getUpdateComponentSchemaFromLanguages', () => {
  it('accepts a fully translated update payload', () => {
    const schema = getUpdateComponentSchemaFromLanguages([...bilingual]);
    expect(() =>
      schema.parse({ id: uuid(), ...bilingualComponent() })
    ).not.toThrow();
  });

  it('rejects a missing language on a field-definition label', () => {
    const schema = getUpdateComponentSchemaFromLanguages([...bilingual]);
    const result = schema.safeParse({
      id: uuid(),
      ...bilingualComponent({
        fieldDefinitions: [titleFieldDef({ de: 'Titel' })],
      }),
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [['fieldDefinitions', 0, 'label']]);
    }
  });
});

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

describe('getEntrySchemaFromFieldDefinitions', () => {
  it('generates a valid entry schema with dynamic values', () => {
    const schema = getEntrySchemaFromFieldDefinitions(
      [titleFieldDef({ en: 'Title' })],
      [...singleLanguage]
    );
    const valid = {
      objectType: 'entry',
      id: uuid(),
      coreVersion: '0.16.0',
      created: new Date().toISOString(),
      updated: null,
      values: {
        title: {
          objectType: 'value',
          valueType: 'string',
          content: { en: 'Hello' },
        },
      },
    };
    expect(() => schema.parse(valid)).not.toThrow();
  });

  it('strips a value whose slug matches no field definition, so a client generated before a field was added still parses', () => {
    const schema = getEntrySchemaFromFieldDefinitions(
      [titleFieldDef({ en: 'Title' })],
      [...singleLanguage]
    );
    const value = {
      objectType: 'value',
      valueType: 'string',
      content: { en: 'Hello' },
    };

    const parsed = schema.parse({
      objectType: 'entry',
      id: uuid(),
      coreVersion: '0.16.0',
      created: new Date().toISOString(),
      updated: null,
      values: { title: value, subtitle: value },
    });

    expect(parsed.values).not.toHaveProperty('subtitle');
  });
});

describe('getCreateEntrySchemaFromFieldDefinitions', () => {
  it('generates a valid create entry schema with dynamic values', () => {
    const schema = getCreateEntrySchemaFromFieldDefinitions(
      [titleFieldDef({ en: 'Title' })],
      [...singleLanguage]
    );
    const valid = {
      projectId: uuid(),
      collectionId: uuid(),
      values: {
        title: {
          objectType: 'value',
          valueType: 'string',
          content: { en: 'Hello' },
        },
      },
    };
    expect(() => schema.parse(valid)).not.toThrow();
  });

  it('refuses a key it does not know, and names it', () => {
    const schema = getCreateEntrySchemaFromFieldDefinitions(
      [titleFieldDef({ en: 'Title' })],
      [...singleLanguage]
    );

    const result = schema.safeParse({
      projectId: uuid(),
      collectionId: uuid(),
      values: {
        title: {
          objectType: 'value',
          valueType: 'string',
          content: { en: 'Hello' },
        },
      },
      // Built back from `createEntrySchema.shape`, which used to drop
      // whatever the shape did not name
      misspelledKey: true,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        code: 'unrecognized_keys',
        keys: ['misspelledKey'],
      }),
    ]);
  });

  it('rejects entry values whose content is missing a project language', () => {
    const schema = getCreateEntrySchemaFromFieldDefinitions(
      [titleFieldDef({ en: 'Title', de: 'Titel' })],
      [...bilingual]
    );
    const invalid = {
      projectId: uuid(),
      collectionId: uuid(),
      values: {
        title: {
          objectType: 'value',
          valueType: 'string',
          content: { en: 'Hello' },
        },
      },
    };

    const result = schema.safeParse(invalid);
    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [['values', 'title', 'content']]);
    }
  });

  it('refuses a required field left empty in one language, naming it', () => {
    const schema = getCreateEntrySchemaFromFieldDefinitions(
      [titleFieldDef({ en: 'Title', de: 'Titel' })],
      [...bilingual]
    );

    const result = schema.safeParse({
      projectId: uuid(),
      collectionId: uuid(),
      values: {
        title: {
          objectType: 'value',
          valueType: 'string',
          content: { en: 'Contact', de: null },
        },
      },
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expectZodIssuesAt(result.error, [['values', 'title', 'content', 'de']]);
    }
  });

  it('takes a required field that holds a word in every language', () => {
    const schema = getCreateEntrySchemaFromFieldDefinitions(
      [titleFieldDef({ en: 'Title', de: 'Titel' })],
      [...bilingual]
    );

    expect(
      schema.safeParse({
        projectId: uuid(),
        collectionId: uuid(),
        values: {
          title: {
            objectType: 'value',
            valueType: 'string',
            content: { en: 'Contact', de: 'Kontakt' },
          },
        },
      }).success
    ).toBe(true);
  });
});

describe('getUpdateEntrySchemaFromFieldDefinitions', () => {
  it('refuses a key it does not know, and names it', () => {
    const schema = getUpdateEntrySchemaFromFieldDefinitions(
      [titleFieldDef({ en: 'Title' })],
      [...singleLanguage]
    );

    const result = schema.safeParse({
      id: uuid(),
      projectId: uuid(),
      collectionId: uuid(),
      values: {
        title: {
          objectType: 'value',
          valueType: 'string',
          content: { en: 'Hello' },
        },
      },
      objectType: 'entry',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        code: 'unrecognized_keys',
        keys: ['objectType'],
      }),
    ]);
  });

  it('generates a valid update entry schema with dynamic values', () => {
    const schema = getUpdateEntrySchemaFromFieldDefinitions(
      [titleFieldDef({ en: 'Title' })],
      [...singleLanguage]
    );
    const valid = {
      id: uuid(),
      projectId: uuid(),
      collectionId: uuid(),
      values: {
        title: {
          objectType: 'value',
          valueType: 'string',
          content: { en: 'Hello' },
        },
      },
    };
    expect(() => schema.parse(valid)).not.toThrow();
  });
});
