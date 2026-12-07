import { describe, expect, it } from 'vitest';
import { destinationFileSchema, fieldMappingSchema } from './index.js';

const ids = {
  destination: '00000000-0000-4000-8000-0000000000d0',
  contract: '00000000-0000-4000-8000-0000000000c0',
  cars: '00000000-0000-4000-8000-000000000001',
  ownCars: '00000000-0000-4000-8000-00000000000a',
  title: '00000000-0000-4000-8000-000000000011',
  headline: '00000000-0000-4000-8000-000000000012',
};

/** A `destination.json` as Core writes one */
const stored = {
  objectType: 'destination',
  id: ids.destination,
  coreVersion: '0.29.0',
  created: '2026-11-24T00:00:00.000Z',
  updated: null,
  name: 'autohaus-ebersfelde.de',
  kind: 'website',
  contract: { id: ids.contract, version: '1.0.0' },
  mapping: {
    collections: {
      [ids.cars]: {
        from: { collectionId: ids.ownCars, where: [] },
        fields: {
          [ids.title]: { fill: 'field', fieldDefinitionId: ids.headline },
        },
      },
    },
  },
  waiting: null,
  createdFromTheme: { collectionIds: [], componentIds: [] },
};

/** The stored Destination with one Mapping entry of the caller's shape */
function mapped(collectionMapping: unknown) {
  return {
    ...stored,
    mapping: { collections: { [ids.cars]: collectionMapping } },
  };
}

describe('destinationFileSchema', function () {
  it('reads one as Core writes it', function () {
    expect(destinationFileSchema.parse(stored)).toEqual(stored);
  });

  it('refuses a Mapping that does not say how a field is filled', function () {
    expect(
      destinationFileSchema.safeParse(
        mapped({
          from: { collectionId: ids.ownCars, where: [] },
          fields: { [ids.title]: { fieldDefinitionId: ids.headline } },
        })
      ).success
    ).toBe(false);
  });

  it('refuses a Mapping that does not say which Entries it takes', function () {
    expect(
      destinationFileSchema.safeParse(
        mapped({
          from: { collectionId: ids.ownCars },
          fields: {
            [ids.title]: { fill: 'field', fieldDefinitionId: ids.headline },
          },
        })
      ).success
    ).toBe(false);
  });

  it('refuses one that does not say whether a version waits', function () {
    const { waiting: _waiting, ...withoutWaiting } = stored;

    expect(destinationFileSchema.safeParse(withoutWaiting).success).toBe(false);
  });

  it('refuses one that does not say what it created from its theme', function () {
    const { createdFromTheme: _created, ...withoutCreated } = stored;

    expect(destinationFileSchema.safeParse(withoutCreated).success).toBe(false);
  });

  it('refuses the Mapping of a version that waits the same way', function () {
    expect(
      destinationFileSchema.safeParse({
        ...stored,
        waiting: {
          version: '1.1.0',
          mapping: {
            collections: {
              [ids.cars]: {
                from: { collectionId: ids.ownCars, where: [] },
                fields: { [ids.title]: { fieldDefinitionId: ids.headline } },
              },
            },
          },
        },
      }).success
    ).toBe(false);
  });
});

describe('fieldMappingSchema', function () {
  it('takes a fixed Value of every kind an editor types', function () {
    expect(
      fieldMappingSchema.parse({
        fill: 'fixed',
        value: {
          objectType: 'value',
          valueType: 'string',
          content: { en: 'Aus Ebersfelde' },
        },
      }).fill
    ).toEqual('fixed');
  });

  it('refuses a fixed reference, which carries ids of one Project', function () {
    expect(
      fieldMappingSchema.safeParse({
        fill: 'fixed',
        value: {
          objectType: 'value',
          valueType: 'reference',
          content: { en: [{ objectType: 'asset', id: ids.headline }] },
        },
      }).success
    ).toEqual(false);
  });

  it('joins two fields or more by the separator it names', function () {
    expect(
      fieldMappingSchema.parse({
        fill: 'combined',
        fieldDefinitionIds: [ids.headline, ids.title],
        separator: ' - ',
      })
    ).toEqual({
      fill: 'combined',
      fieldDefinitionIds: [ids.headline, ids.title],
      separator: ' - ',
    });
    expect(
      fieldMappingSchema.safeParse({
        fill: 'combined',
        fieldDefinitionIds: [ids.headline, ids.title],
      }).success
    ).toEqual(false);
    expect(
      fieldMappingSchema.safeParse({
        fill: 'combined',
        fieldDefinitionIds: [ids.headline],
      }).success
    ).toEqual(false);
  });

  it('names `fill` alone when a Mapping does not say how a field is filled', function () {
    const refused = fieldMappingSchema.safeParse({
      fieldDefinitionId: ids.headline,
    });

    expect(refused.success).toBe(false);
    expect(refused.error?.issues.map((issue) => issue.path.join('.'))).toEqual([
      'fill',
    ]);
    expect(refused.error?.issues[0]?.message).toContain(
      "Expected 'field' | 'fixed' | 'combined' | 'options'"
    );
  });

  it('refuses two rows that start from the same option, naming it', function () {
    const twice = {
      fill: 'options',
      fieldDefinitionId: ids.headline,
      options: [
        { from: 'frei', to: 'available' },
        { from: 'verkauft', to: 'sold' },
        { from: 'frei', to: 'sold' },
      ],
    };
    const refused = fieldMappingSchema.safeParse(twice);

    expect(refused.success).toBe(false);
    expect(refused.error?.issues).toMatchObject([
      {
        path: ['options', 2, 'from'],
        message:
          'Two rows start from the option "frei", so which one fills it is not decided. Keep one row per option.',
      },
    ]);
    // A stored one is refused the same way, so it is never read
    expect(
      destinationFileSchema.safeParse(
        mapped({
          from: { collectionId: ids.ownCars, where: [] },
          fields: { [ids.title]: twice },
        })
      ).success
    ).toBe(false);
  });

  it('takes rows that start from different options and end in the same one', function () {
    expect(
      fieldMappingSchema.safeParse({
        fill: 'options',
        fieldDefinitionId: ids.headline,
        options: [
          { from: 'reserviert', to: 'sold' },
          { from: 'verkauft', to: 'sold' },
          { from: 1, to: 'available' },
          { from: '1', to: 'available' },
        ],
      }).success
    ).toBe(true);
  });

  it('names `fill` alone for a way Core does not know', function () {
    const refused = fieldMappingSchema.safeParse({
      fill: 'guessed',
      fieldDefinitionId: ids.headline,
    });

    expect(refused.success).toBe(false);
    expect(refused.error?.issues.map((issue) => issue.path.join('.'))).toEqual([
      'fill',
    ]);
  });
});
