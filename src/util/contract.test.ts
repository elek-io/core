import Semver from 'semver';
import { describe, expect, it } from 'vitest';
import type {
  CollectionFile,
  ComponentFile,
  Contract,
  FieldDefinition,
  TextFieldDefinition,
} from '../schema/index.js';
import { installedCoreVersion } from './coreVersion.js';
import { CoreError } from './shared.js';
import {
  classifyContractDuplicates,
  contractLanguages,
  missingContractReferences,
  parseContract,
  referencedIdsOf,
} from './contract.js';

const ids = {
  cars: '00000000-0000-4000-8000-000000000001',
  dealers: '00000000-0000-4000-8000-000000000002',
  gone: '00000000-0000-4000-8000-00000000000f',
  hero: '00000000-0000-4000-8000-000000000003',
  dealerField: '00000000-0000-4000-8000-000000000011',
  blocksField: '00000000-0000-4000-8000-000000000012',
  titleField: '00000000-0000-4000-8000-000000000013',
};

function textField(id: string): TextFieldDefinition {
  return {
    id,
    slug: 'title',
    valueType: 'string',
    fieldType: 'text',
    label: { en: 'Title' },
    description: null,
    defaultValue: null,
    isRequired: true,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12',
    min: null,
    max: null,
  };
}

function entryField(id: string, ofCollections: string[]): FieldDefinition {
  return {
    id,
    slug: 'dealer',
    valueType: 'reference',
    fieldType: 'entry',
    label: { en: 'Dealer' },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12',
    ofCollections,
    min: null,
    max: null,
  };
}

function dynamicField(id: string, ofComponents: string[]): FieldDefinition {
  return {
    id,
    slug: 'blocks',
    valueType: 'component',
    fieldType: 'dynamic',
    label: { en: 'Blocks' },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12',
    ofComponents,
    min: null,
    max: null,
  };
}

function collection(
  id: string,
  fieldDefinitions: FieldDefinition[]
): CollectionFile {
  return {
    objectType: 'collection',
    id,
    created: '2026-11-24T00:00:00.000Z',
    updated: null,
    name: { singular: { en: 'Car' }, plural: { en: 'Cars' } },
    slug: { singular: 'car', plural: 'cars' },
    description: { en: 'Cars' },
    icon: 'car',
    holdsOneEntry: false,
    entryTitleFieldDefinitionId: ids.titleField,
    fieldDefinitions,
  };
}

function component(
  id: string,
  fieldDefinitions: FieldDefinition[]
): ComponentFile {
  return {
    objectType: 'component',
    id,
    created: '2026-11-24T00:00:00.000Z',
    updated: null,
    name: { en: 'Hero' },
    slug: 'hero',
    description: null,
    fieldDefinitions,
  };
}

describe('referencedIdsOf', function () {
  it('names the Collections and Components a field definition points at', function () {
    const referenced = referencedIdsOf([
      entryField(ids.dealerField, [ids.dealers]),
      dynamicField(ids.blocksField, [ids.hero]),
    ]);

    expect([...referenced.collections]).toEqual([
      [ids.dealers, ids.dealerField],
    ]);
    expect([...referenced.components]).toEqual([[ids.hero, ids.blocksField]]);
  });

  it('names nothing for an empty list, which means every one of them', function () {
    const referenced = referencedIdsOf([
      entryField(ids.dealerField, []),
      dynamicField(ids.blocksField, []),
    ]);

    expect(referenced.collections.size).toEqual(0);
    expect(referenced.components.size).toEqual(0);
  });

  it('names nothing for a field that points at nothing', function () {
    const referenced = referencedIdsOf([textField(ids.titleField)]);

    expect(referenced.collections.size).toEqual(0);
    expect(referenced.components.size).toEqual(0);
  });
});

describe('missingContractReferences', function () {
  it('is empty when every reference is held', function () {
    expect(
      missingContractReferences({
        collections: [
          collection(ids.cars, [
            entryField(ids.dealerField, [ids.dealers]),
            dynamicField(ids.blocksField, [ids.hero]),
          ]),
          collection(ids.dealers, [textField(ids.titleField)]),
        ],
        components: [component(ids.hero, [textField(ids.titleField)])],
      })
    ).toEqual([]);
  });

  it('names a Collection a field definition points at and nothing holds', function () {
    expect(
      missingContractReferences({
        collections: [
          collection(ids.cars, [entryField(ids.dealerField, [ids.gone])]),
        ],
        components: [],
      })
    ).toEqual([
      {
        objectType: 'collection',
        id: ids.gone,
        referencedBy: ids.cars,
        fieldDefinitionId: ids.dealerField,
      },
    ]);
  });

  it('names a Component a field definition points at and nothing holds', function () {
    expect(
      missingContractReferences({
        collections: [
          collection(ids.cars, [dynamicField(ids.blocksField, [ids.gone])]),
        ],
        components: [],
      })
    ).toEqual([
      {
        objectType: 'component',
        id: ids.gone,
        referencedBy: ids.cars,
        fieldDefinitionId: ids.blocksField,
      },
    ]);
  });

  it("names one a Component's own field definition points at", function () {
    expect(
      missingContractReferences({
        collections: [],
        components: [
          component(ids.hero, [entryField(ids.dealerField, [ids.gone])]),
        ],
      })
    ).toEqual([
      {
        objectType: 'collection',
        id: ids.gone,
        referencedBy: ids.hero,
        fieldDefinitionId: ids.dealerField,
      },
    ]);
  });

  it('names one inside a group of field definitions', function () {
    const grouped = collection(ids.cars, []);
    grouped.fieldDefinitions = [
      {
        isGroup: true,
        id: '00000000-0000-4000-8000-0000000000a1',
        label: { en: 'Details' },
        description: null,
        fieldDefinitions: [entryField(ids.dealerField, [ids.gone])],
      },
    ];

    expect(
      missingContractReferences({ collections: [grouped], components: [] })
    ).toEqual([
      {
        objectType: 'collection',
        id: ids.gone,
        referencedBy: ids.cars,
        fieldDefinitionId: ids.dealerField,
      },
    ]);
  });
});

function contractOf(props: {
  collections?: CollectionFile[];
  components?: ComponentFile[];
}): Contract {
  return {
    coreVersion: installedCoreVersion,
    name: '@acme/dealer-site',
    version: '1.0.0',
    destinationType: 'website',
    author: null,
    description: null,
    collections: props.collections ?? [],
    components: props.components ?? [],
  };
}

describe('contractLanguages', function () {
  it('names every language the names, descriptions and labels carry, in the order they appear', function () {
    const cars = collection(ids.cars, [textField(ids.titleField)]);
    cars.description = { en: 'Cars', de: 'Autos' };
    const hero = component(ids.hero, [
      { ...textField(ids.blocksField), label: { fr: 'Titre' } },
    ]);
    hero.name = { it: 'Eroe' };

    expect(
      contractLanguages(contractOf({ collections: [cars], components: [hero] }))
    ).toEqual(['en', 'de', 'it', 'fr']);
  });

  it("leaves the Contract's own description out", function () {
    const cars = collection(ids.cars, [textField(ids.titleField)]);
    const stated = contractOf({ collections: [cars] });
    stated.description = { fr: 'Un site de concessionnaire' };

    // An import never adds a language to a Project only for what the theme
    // says about itself
    expect(contractLanguages(stated)).toEqual(['en']);
  });

  it("reads a group's own label and the labels inside it", function () {
    const grouped = collection(ids.cars, []);
    grouped.fieldDefinitions = [
      {
        isGroup: true,
        id: '00000000-0000-4000-8000-0000000000a1',
        label: { es: 'Detalles' },
        description: null,
        fieldDefinitions: [
          { ...textField(ids.titleField), description: { nl: 'Titel' } },
        ],
      },
    ];

    expect(contractLanguages(contractOf({ collections: [grouped] }))).toEqual([
      'en',
      'es',
      'nl',
    ]);
  });

  it("reads the labels of a select field's options", function () {
    const cars = collection(ids.cars, [
      textField(ids.titleField),
      {
        id: ids.dealerField,
        slug: 'fuel',
        valueType: 'string',
        fieldType: 'select',
        label: { en: 'Fuel' },
        description: null,
        defaultValue: null,
        isRequired: false,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12',
        options: [{ value: 'petrol', label: { pl: 'Benzyna' } }],
      },
    ]);

    expect(contractLanguages(contractOf({ collections: [cars] }))).toEqual([
      'en',
      'pl',
    ]);
  });

  it('names none for a Contract holding nothing', function () {
    expect(contractLanguages(contractOf({}))).toEqual([]);
  });
});

describe('classifyContractDuplicates', function () {
  it('is null when every id and slug is its own', function () {
    const dealers = collection(ids.dealers, [textField(ids.titleField)]);
    dealers.slug = { singular: 'dealer', plural: 'dealers' };

    expect(
      classifyContractDuplicates(
        contractOf({
          collections: [collection(ids.cars, []), dealers],
          components: [component(ids.hero, [])],
        })
      )
    ).toBeNull();
  });

  it('refuses two Collections under one id, naming it', function () {
    const again = collection(ids.cars, []);
    again.slug = { singular: 'auto', plural: 'autos' };

    const error = classifyContractDuplicates(
      contractOf({ collections: [collection(ids.cars, []), again] })
    );

    expect(error?.type).toEqual('BadRequest');
    expect(error?.message).toContain(`"${ids.cars}"`);
  });

  it('refuses two Collections under one plural slug, naming both by id', function () {
    const error = classifyContractDuplicates(
      contractOf({
        collections: [collection(ids.cars, []), collection(ids.dealers, [])],
      })
    );

    expect(error?.type).toEqual('BadRequest');
    expect(error?.message).toContain(`"${ids.cars}"`);
    expect(error?.message).toContain(`"${ids.dealers}"`);
    expect(error?.message).not.toContain('cars"');
  });

  it('refuses two Components under one id', function () {
    const again = component(ids.hero, []);
    again.slug = 'banner';

    expect(
      classifyContractDuplicates(
        contractOf({ components: [component(ids.hero, []), again] })
      )?.message
    ).toContain(`"${ids.hero}"`);
  });

  it('refuses two Components under one slug, naming both by id', function () {
    const error = classifyContractDuplicates(
      contractOf({
        components: [component(ids.hero, []), component(ids.gone, [])],
      })
    );

    expect(error?.type).toEqual('BadRequest');
    expect(error?.message).toContain(`"${ids.hero}"`);
    expect(error?.message).toContain(`"${ids.gone}"`);
  });
});

describe('parseContract', function () {
  const where = 'The file at "/srv/theme/elek.contract.json"';

  it('answers the Contract a file holds', function () {
    const contract = contractOf({
      collections: [collection(ids.cars, [textField(ids.titleField)])],
    });

    expect(parseContract(JSON.stringify(contract), where)).toEqual(contract);
  });

  it('refuses a file that does not parse as JSON, naming the file', function () {
    expect(() => parseContract('{ "name": ', where)).toThrow(
      `${where} is no Contract: it does not parse as JSON.`
    );
  });

  it('refuses JSON that is no Contract, naming the file', function () {
    expect(() =>
      parseContract(
        `{ "coreVersion": "${installedCoreVersion}", "name": "@acme/site", "destinationType": "website" }`,
        where
      )
    ).toThrow(`${where} is no Contract:`);
  });

  it('refuses a Contract that names no Core version, with the step that writes one', function () {
    expect(() => parseContract('{ "name": "@acme/site" }', where)).toThrow(
      `${where} names no Core version of its own. Export the Contract again with "elek export:contract", commit it and tag that version again.`
    );
  });

  it('refuses a Contract that states no Destination type, with the edit that writes one', function () {
    const { destinationType: _, ...stated } = contractOf({});

    expect(() => parseContract(JSON.stringify(stated), where)).toThrow(
      `${where} states no Destination type. Write "destinationType": "website" into it, with "author": null and "description": null for the ones the theme leaves out, then commit it and tag that version again.`
    );
  });

  it('names every other issue of a Contract that states no Destination type', function () {
    const { destinationType: _, ...stated } = contractOf({});
    const broken = {
      ...stated,
      author: {
        name: 'Agentur Pagelkau',
        email: 'hallo(at)pagelkau.example',
        url: null,
      },
    };

    // One refusal, so the theme edits, commits and tags that version again
    // once rather than once per problem
    let thrown: unknown = null;
    try {
      parseContract(JSON.stringify(broken), where);
    } catch (caught) {
      thrown = caught;
    }
    const message = thrown instanceof CoreError ? thrown.message : '';
    expect(message).toContain('states no Destination type');
    expect(message).toContain('"author"');
    expect(message).toContain('Invalid email address');
    // The key the first sentence names is not repeated among the issues
    expect(message).not.toContain('"destinationType"\n      ]');
  });

  it('refuses a Destination type Core does not know with the Contract as a whole', function () {
    const stated = { ...contractOf({}), destinationType: 'ftp' };

    // A type it does know is missing, a type it does not know is wrong, so
    // the second is for the schema rather than for the hand edit
    expect(() => parseContract(JSON.stringify(stated), where)).toThrow(
      `${where} is no Contract:`
    );
  });

  it('leaves JSON that is no object at all to the full parse', function () {
    // Nothing to read a Core version off, so the version check steps aside
    // and the Contract's own schema says what the file is not
    expect(() => parseContract('"@acme/site"', where)).toThrow(
      `${where} is no Contract:`
    );
    expect(() => parseContract('null', where)).toThrow(
      `${where} is no Contract:`
    );
  });

  it('refuses a Contract a newer Core exported, naming both versions', function () {
    const contract = contractOf({});
    const newer = `${Semver.major(installedCoreVersion)}.${
      Semver.minor(installedCoreVersion) + 1
    }.0`;

    let error: unknown = null;
    try {
      parseContract(JSON.stringify({ ...contract, coreVersion: newer }), where);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(CoreError);
    expect(error instanceof CoreError && error.type).toEqual('VersionSkew');
    expect(error instanceof CoreError && error.reason).toEqual(
      'newer_core_version'
    );
    expect(error instanceof CoreError && error.message).toContain(newer);
    expect(error instanceof CoreError && error.message).toContain(
      installedCoreVersion
    );
  });

  it('reads a Contract a newer patch of this minor exported', function () {
    const contract = contractOf({});
    const newerPatch = `${Semver.major(installedCoreVersion)}.${Semver.minor(
      installedCoreVersion
    )}.${Semver.patch(installedCoreVersion) + 1}`;

    expect(
      parseContract(
        JSON.stringify({ ...contract, coreVersion: newerPatch }),
        where
      )
    ).toEqual({ ...contract, coreVersion: newerPatch });
  });

  it('reads a Contract an older Core exported with the installed schemas', function () {
    const contract = contractOf({});

    expect(
      parseContract(
        JSON.stringify({ ...contract, coreVersion: '0.1.0' }),
        where
      )
    ).toEqual({ ...contract, coreVersion: '0.1.0' });
  });

  it('takes a text default given per language', function () {
    const field = textField(ids.titleField);
    const contract = contractOf({
      collections: [
        collection(ids.cars, [
          { ...field, defaultValue: { en: 'Contact', de: 'Kontakt' } },
        ]),
      ],
    });

    expect(parseContract(JSON.stringify(contract), where)).toEqual(contract);
  });

  it('refuses a text default a theme wrote as one string', function () {
    const field = textField(ids.titleField);
    const contract = {
      ...contractOf({ collections: [collection(ids.cars, [field])] }),
      collections: [
        {
          ...collection(ids.cars, []),
          fieldDefinitions: [{ ...field, defaultValue: 'Kontakt' }],
        },
      ],
    };

    expect(() => parseContract(JSON.stringify(contract), where)).toThrow(
      `${where} is no Contract:`
    );
  });
});
