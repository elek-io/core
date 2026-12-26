import Fs from 'fs-extra';
import {
  afterAll,
  assert,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import core, {
  CoreError,
  entryTitleFieldTypeSchema,
  flattenFieldDefinitions,
  uuid,
  type Collection,
  type Contract,
  type EntryCondition,
  type FieldDefinition,
  type Mapping,
  type Value,
} from '../test/setup.js';
import {
  contractFileOf,
  createFakeTheme,
  type FakeTheme,
} from '../test/theme.js';
import {
  createProject,
  expectCoreError,
  titleFieldDefinition,
} from '../test/util.js';

function textField(
  slug: string,
  props: { isRequired?: boolean; max?: number | null } = {}
): FieldDefinition {
  return {
    id: uuid(),
    slug,
    valueType: 'string',
    fieldType: 'text',
    label: { en: slug, de: slug },
    description: null,
    defaultValue: null,
    isRequired: props.isRequired ?? false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12',
    min: null,
    max: props.max ?? null,
  };
}

function numberField(slug: string): FieldDefinition {
  return {
    id: uuid(),
    slug,
    valueType: 'number',
    fieldType: 'number',
    label: { en: slug, de: slug },
    description: null,
    defaultValue: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12',
    min: null,
    max: null,
  };
}

function selectField(slug: string, options: string[]): FieldDefinition {
  return {
    id: uuid(),
    slug,
    valueType: 'string',
    fieldType: 'select',
    label: { en: slug, de: slug },
    description: null,
    defaultValue: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12',
    options: options.map((value) => ({
      value,
      label: { en: value, de: value },
    })),
  };
}

function entryField(slug: string): FieldDefinition {
  return {
    id: uuid(),
    slug,
    valueType: 'reference',
    fieldType: 'entry',
    label: { en: slug, de: slug },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12',
    ofCollections: [],
    min: null,
    max: null,
  };
}

function dynamicField(
  slug: string,
  ofComponents: string[],
  props: { isRequired?: boolean } = {}
): FieldDefinition {
  return {
    id: uuid(),
    slug,
    valueType: 'component',
    fieldType: 'dynamic',
    label: { en: slug, de: slug },
    description: null,
    isRequired: props.isRequired ?? false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12',
    ofComponents,
    min: null,
    max: null,
  };
}

/** One Component item of the Component given, in both languages */
function items(componentId: string, values: Record<string, Value>): Value {
  return {
    objectType: 'value',
    valueType: 'component',
    content: [{ id: uuid(), componentId, values }],
  };
}

/** One string in both languages, or nothing in either */
function text(content: string | null): Value {
  return {
    objectType: 'value',
    valueType: 'string',
    content: { en: content, de: content },
  };
}

/** One string per language */
function textPer(en: string | null, de: string | null): Value {
  return { objectType: 'value', valueType: 'string', content: { en, de } };
}

/** One number in both languages */
function count(content: number | null): Value {
  return {
    objectType: 'value',
    valueType: 'number',
    content: { en: content, de: content },
  };
}

/** References to Entries of one Collection, in both languages */
function references(collectionId: string, ids: string[]): Value {
  const content = ids.map((id) => ({
    objectType: 'entry' as const,
    id,
    collectionId,
  }));
  return {
    objectType: 'value',
    valueType: 'reference',
    content: { en: content, de: content },
  };
}

const themeTitle = textField('title', { isRequired: true });
const themeCode = textField('code', { max: 4 });
const themeTeaser = textField('teaser');
const themeStatus = selectField('status', ['available', 'sold']);
const themeSeats = numberField('seats');
const themeRelated = entryField('related');
const themeHeadline = textField('headline');
const themePhone = textField('phone', { isRequired: true });
const demandedVin = textField('vin', { isRequired: true });
const demandedTitle = textField('title');
const siteHeadline = textField('headline', { isRequired: true, max: 200 });
const siteStandfirst = textField('standfirst');
const siteZustand = selectField('zustand', ['frei', 'verkauft']);
const siteSitze = numberField('sitze');
const siteSeeAlso = entryField('see-also');
const siteTelephone = textField('telephone', { isRequired: true });

/**
 * A Collection, pointed at itself where one of its fields references
 * Entries, which is what the Contract exported from it needs
 */
async function createCollectionOf(props: {
  projectId: string;
  slug: { singular: string; plural: string };
  fieldDefinitions: FieldDefinition[];
  holdsOneEntry?: boolean;
  pointsAt?: string;
}): Promise<Collection> {
  // A dynamic or reference field cannot title an Entry, so a Collection of
  // those alone gets a `title` text field for it
  const titling =
    props.fieldDefinitions.find((field) => {
      return entryTitleFieldTypeSchema.safeParse(field.fieldType).success;
    }) ?? titleFieldDefinition(uuid());
  const fieldDefinitions = props.fieldDefinitions.includes(titling)
    ? props.fieldDefinitions
    : [titling, ...props.fieldDefinitions];
  const created = await core.collections.create({
    projectId: props.projectId,
    icon: 'home',
    ...(props.holdsOneEntry === undefined
      ? {}
      : { holdsOneEntry: props.holdsOneEntry }),
    name: {
      singular: { en: props.slug.singular, de: props.slug.singular },
      plural: { en: props.slug.plural, de: props.slug.plural },
    },
    slug: props.slug,
    description: { en: props.slug.plural, de: props.slug.plural },
    entryTitleFieldDefinitionId: titling.id,
    fieldDefinitions,
  });
  const points = fieldDefinitions.some((field) => {
    return field.fieldType === 'entry';
  });
  if (points === false) {
    return created;
  }
  return core.collections.update({
    projectId: props.projectId,
    id: created.id,
    icon: created.icon,
    name: created.name,
    description: created.description,
    slug: created.slug,
    entryTitleFieldDefinitionId: created.entryTitleFieldDefinitionId,
    fieldDefinitions: created.fieldDefinitions.map((field) =>
      'ofCollections' in field
        ? { ...field, ofCollections: [props.pointsAt ?? created.id] }
        : field
    ),
  });
}

/** The field definition whose Value titles the Entries of a Collection */
function titlingFieldOf(collection: Collection): FieldDefinition {
  const found = flattenFieldDefinitions(collection.fieldDefinitions).find(
    (fieldDefinition) => {
      return fieldDefinition.id === collection.entryTitleFieldDefinitionId;
    }
  );
  if (found === undefined) {
    throw new Error('No field definition of the Collection titles its Entries');
  }
  return found;
}

/** A website on a theme that released the Contract given, and that theme */
async function createWebsite(props: {
  projectId: string;
  name: string;
  contract: Contract;
}) {
  const theme = await createFakeTheme();
  await theme.release({
    tag: `v${props.contract.version}`,
    files: contractFileOf(props.contract),
  });
  const website = await core.destinations.create({
    projectId: props.projectId,
    name: props.name,
    url: theme.url,
  });
  return { website, theme };
}

/**
 * How a Mapping fills a theme's fields, which Entries a website takes, what
 * it creates from its theme and what it refuses to.
 */
describe('a Mapping with an editor’s options', function () {
  let siteProjectId = '';
  let articles: Collection;
  let imprints: Collection;
  let contract: Contract;
  let creatingContract: Contract;
  let demandingContract: Contract;
  let blockingContract: Contract;
  let themePosts: Collection;
  let themeContacts: Collection;
  let creating: {
    pages: Collection;
    landings: Collection;
    galleries: Collection;
    tours: Collection;
    news: Collection;
  };
  let websiteId = '';
  let creatingId = '';
  let demandingId = '';
  let blockingId = '';
  let golf = '';
  let polo = '';
  let theme: FakeTheme;
  const destroy: Array<() => Promise<void>> = [];

  beforeAll(async function () {
    const themeProject = await createProject('Theme of the Contract');
    destroy.push(themeProject.destroy);
    themePosts = await createCollectionOf({
      projectId: themeProject.id,
      slug: { singular: 'post', plural: 'posts' },
      fieldDefinitions: [
        themeTitle,
        themeCode,
        themeTeaser,
        themeStatus,
        themeSeats,
        themeRelated,
        themeHeadline,
      ],
    });
    themeContacts = await createCollectionOf({
      projectId: themeProject.id,
      slug: { singular: 'contact-detail', plural: 'contact-details' },
      fieldDefinitions: [themePhone],
      holdsOneEntry: true,
    });
    contract = await core.contracts.export({
      projectId: themeProject.id,
      name: '@acme/dealer-site',
      version: '1.0.0',
      destinationType: 'website',
    });

    // A theme whose Collections the Project does not have, to create from
    const creatingProject = await createProject('Theme to create from');
    destroy.push(creatingProject.destroy);
    const hero = await core.components.create({
      projectId: creatingProject.id,
      name: { en: 'Hero', de: 'Hero' },
      slug: 'hero',
      description: null,
      fieldDefinitions: [textField('heading'), entryField('about-page')],
    });
    const gallery = await core.components.create({
      projectId: creatingProject.id,
      name: { en: 'Gallery', de: 'Gallery' },
      slug: 'gallery',
      description: null,
      fieldDefinitions: [textField('caption')],
    });
    const pages = await createCollectionOf({
      projectId: creatingProject.id,
      slug: { singular: 'page', plural: 'pages' },
      fieldDefinitions: [
        textField('heading', { isRequired: true }),
        dynamicField('sections', [hero.id]),
      ],
    });
    // The Component of the theme points at the Collection it comes with,
    // which only exists once that Collection is created
    await core.components.update({
      projectId: creatingProject.id,
      id: hero.id,
      name: hero.name,
      slug: hero.slug,
      description: hero.description,
      fieldDefinitions: hero.fieldDefinitions.map((field) =>
        'ofCollections' in field
          ? { ...field, ofCollections: [pages.id] }
          : field
      ),
    });
    const landings = await createCollectionOf({
      projectId: creatingProject.id,
      slug: { singular: 'landing', plural: 'landings' },
      fieldDefinitions: [
        dynamicField('sections', [hero.id]),
        entryField('about'),
      ],
      pointsAt: pages.id,
    });
    const galleries = await createCollectionOf({
      projectId: creatingProject.id,
      slug: { singular: 'gallery-page', plural: 'gallery-pages' },
      fieldDefinitions: [dynamicField('blocks', [gallery.id])],
    });
    const tours = await createCollectionOf({
      projectId: creatingProject.id,
      slug: { singular: 'tour', plural: 'tours' },
      fieldDefinitions: [entryField('nearby')],
    });
    const news = await createCollectionOf({
      projectId: creatingProject.id,
      slug: { singular: 'news-item', plural: 'news' },
      fieldDefinitions: [textField('headline')],
    });
    creating = { pages, landings, galleries, tours, news };
    creatingContract = await core.contracts.export({
      projectId: creatingProject.id,
      name: '@acme/blocks-site',
      version: '1.0.0',
      destinationType: 'website',
    });

    // A theme needing a field the Project has nothing for
    const demandingProject = await createProject('Theme that demands a field');
    destroy.push(demandingProject.destroy);
    await createCollectionOf({
      projectId: demandingProject.id,
      slug: { singular: 'vehicle', plural: 'vehicles' },
      fieldDefinitions: [demandedTitle, demandedVin],
    });
    demandingContract = await core.contracts.export({
      projectId: demandingProject.id,
      name: '@acme/vin-site',
      version: '1.0.0',
      destinationType: 'website',
    });

    // A theme needing a required field whose Component comes with it
    const blockingProject = await createProject('Theme that demands blocks');
    destroy.push(blockingProject.destroy);
    const teaser = await core.components.create({
      projectId: blockingProject.id,
      name: { en: 'Teaser', de: 'Teaser' },
      slug: 'teaser',
      description: null,
      fieldDefinitions: [textField('heading')],
    });
    const stamp = await core.components.create({
      projectId: blockingProject.id,
      name: { en: 'Stamp', de: 'Stamp' },
      slug: 'stamp',
      description: null,
      fieldDefinitions: [textField('caption')],
    });
    await createCollectionOf({
      projectId: blockingProject.id,
      slug: { singular: 'room', plural: 'rooms' },
      fieldDefinitions: [
        textField('title'),
        dynamicField('blocks', [teaser.id], { isRequired: true }),
        dynamicField('marks', [stamp.id]),
      ],
    });
    blockingContract = await core.contracts.export({
      projectId: blockingProject.id,
      name: '@acme/blocks-theme',
      version: '1.0.0',
      destinationType: 'website',
    });

    const siteProject = await createProject('Dealer on its own model');
    destroy.push(siteProject.destroy);
    siteProjectId = siteProject.id;
    articles = await createCollectionOf({
      projectId: siteProjectId,
      slug: { singular: 'article', plural: 'articles' },
      fieldDefinitions: [
        siteHeadline,
        siteStandfirst,
        siteZustand,
        siteSitze,
        siteSeeAlso,
      ],
    });
    imprints = await createCollectionOf({
      projectId: siteProjectId,
      slug: { singular: 'imprint', plural: 'imprints' },
      fieldDefinitions: [siteTelephone],
      holdsOneEntry: true,
    });

    const sold = await core.entries.create({
      projectId: siteProjectId,
      collectionId: articles.id,
      values: {
        headline: text('Polo'),
        standfirst: textPer(null, 'Nur auf Deutsch'),
        zustand: text('verkauft'),
        sitze: count(2),
        'see-also': references(articles.id, []),
      },
    });
    polo = sold.id;
    const forSale = await core.entries.create({
      projectId: siteProjectId,
      collectionId: articles.id,
      values: {
        headline: text('Golf GTI'),
        standfirst: text(null),
        zustand: text('frei'),
        sitze: count(5),
        'see-also': references(articles.id, [sold.id]),
      },
    });
    golf = forSale.id;
    await core.entries.create({
      projectId: siteProjectId,
      collectionId: imprints.id,
      values: { telephone: text('030 123456') },
    });

    const added = await createWebsite({
      projectId: siteProjectId,
      name: 'autohaus-ebersfelde.de',
      contract,
    });
    websiteId = added.website.id;
    theme = added.theme;
    creatingId = (
      await createWebsite({
        projectId: siteProjectId,
        name: 'blocks.example',
        contract: creatingContract,
      })
    ).website.id;
    demandingId = (
      await createWebsite({
        projectId: siteProjectId,
        name: 'vin.example',
        contract: demandingContract,
      })
    ).website.id;
    blockingId = (
      await createWebsite({
        projectId: siteProjectId,
        name: 'blocks.test',
        contract: blockingContract,
      })
    ).website.id;
  });

  afterAll(async function () {
    for (const one of destroy) await one();
  });

  /**
   * The website's Mapping with its posts filled the way given and its
   * contact details filled from the Project's own Collection holding one
   */
  function mappingOf(props: {
    fields: Mapping['collections'][string]['fields'];
    where?: EntryCondition[];
  }): Mapping {
    return {
      collections: {
        [themePosts.id]: {
          from: { collectionId: articles.id, where: props.where ?? [] },
          fields: props.fields,
        },
        [themeContacts.id]: {
          from: { collectionId: imprints.id, where: [] },
          fields: {
            [themePhone.id]: {
              fill: 'field',
              fieldDefinitionId: siteTelephone.id,
            },
          },
        },
      },
    };
  }

  /** The website on the Mapping given, which it keeps afterwards */
  async function withMapping(mapping: Mapping) {
    return core.destinations.update({
      projectId: siteProjectId,
      id: websiteId,
      mapping,
    });
  }

  /** What the website fills one Collection of the Contract with, per Entry */
  async function valuesOf(entryId: string) {
    return core.destinations.values({
      projectId: siteProjectId,
      id: websiteId,
      contractCollectionId: themePosts.id,
      entryId,
    });
  }

  /**
   * The Contract's posts and an archive of the same shape, both of which the
   * related field allows, so a reference to an article lands in whichever of
   * the two takes it
   */
  function withArchive(): { archived: Contract; archiveId: string } {
    const archived = structuredClone(contract);
    archived.name = '@acme/archive-site';
    const posts = archived.collections.find(({ id }) => id === themePosts.id);
    if (posts === undefined) {
      throw new Error('The Contract holds no posts');
    }
    const archive = structuredClone(posts);
    archive.id = uuid();
    archive.slug = { singular: 'archived', plural: 'archive' };
    for (const collection of [posts, archive]) {
      for (const field of collection.fieldDefinitions) {
        if ('ofCollections' in field) {
          field.ofCollections = [posts.id, archive.id];
        }
      }
    }
    archived.collections.push(archive);
    return { archived, archiveId: archive.id };
  }

  /**
   * The posts take what is for sale and the archive what is sold, or the two
   * the other way round
   */
  function splitBy(archiveId: string, isReversed = false): Mapping {
    const fields: Mapping['collections'][string]['fields'] = {
      [themeTitle.id]: { fill: 'field', fieldDefinitionId: siteHeadline.id },
      [themeRelated.id]: {
        fill: 'field',
        fieldDefinitionId: siteSeeAlso.id,
      },
    };
    const forSale = [{ fieldDefinitionId: siteZustand.id, equals: ['frei'] }];
    const sold = [{ fieldDefinitionId: siteZustand.id, equals: ['verkauft'] }];
    return {
      collections: {
        [themePosts.id]: {
          from: {
            collectionId: articles.id,
            where: isReversed ? sold : forSale,
          },
          fields,
        },
        [archiveId]: {
          from: {
            collectionId: articles.id,
            where: isReversed ? forSale : sold,
          },
          fields,
        },
      },
    };
  }

  describe('the ways one field is filled', function () {
    it('fills a field from one field of the Project', async function () {
      await withMapping(
        mappingOf({
          fields: {
            [themeTitle.id]: {
              fill: 'field',
              fieldDefinitionId: siteHeadline.id,
            },
            [themeRelated.id]: {
              fill: 'field',
              fieldDefinitionId: siteSeeAlso.id,
            },
          },
        })
      );

      const values = await valuesOf(golf);
      expect(values['title']).toEqual(text('Golf GTI'));
      // The reference comes back on the Contract's own Collection id, which
      // is what a site built on the Contract reads
      expect(values['related']).toEqual(references(themePosts.id, [polo]));
    });

    it('fills a field from a fixed Value', async function () {
      await withMapping(
        mappingOf({
          fields: {
            [themeTitle.id]: {
              fill: 'field',
              fieldDefinitionId: siteHeadline.id,
            },
            [themeTeaser.id]: {
              fill: 'fixed',
              value: {
                objectType: 'value',
                valueType: 'string',
                content: { en: 'From Ebersfelde', de: 'Aus Ebersfelde' },
              },
            },
          },
        })
      );

      expect((await valuesOf(golf))['teaser']).toEqual(
        textPer('From Ebersfelde', 'Aus Ebersfelde')
      );
      expect((await valuesOf(polo))['teaser']).toEqual(
        textPer('From Ebersfelde', 'Aus Ebersfelde')
      );
    });

    it('fills a field from several fields together', async function () {
      await withMapping(
        mappingOf({
          fields: {
            [themeTitle.id]: {
              fill: 'field',
              fieldDefinitionId: siteHeadline.id,
            },
            [themeTeaser.id]: {
              fill: 'combined',
              fieldDefinitionIds: [siteHeadline.id, siteSitze.id],
              separator: ', ',
            },
          },
        })
      );

      expect((await valuesOf(golf))['teaser']).toEqual(text('Golf GTI, 5'));
    });

    it('fills nothing and names the field when a field definition it joins is gone', async function () {
      // A field definition the Project's Collection no longer holds, which
      // is what deleting one leaves the Mapping with
      const gone = uuid();
      await withMapping(
        mappingOf({
          fields: {
            [themeTitle.id]: {
              fill: 'field',
              fieldDefinitionId: siteHeadline.id,
            },
            [themeTeaser.id]: {
              fill: 'combined',
              fieldDefinitionIds: [siteHeadline.id, gone],
              separator: ' ',
            },
          },
        })
      );

      expect((await valuesOf(golf))['teaser']).toEqual(text(null));
      const issues = await core.destinations.checkAll({
        projectId: siteProjectId,
        id: websiteId,
      });
      expect(
        issues.filter(
          (issue) => issue.contractFieldDefinitionId === themeTeaser.id
        )
      ).toMatchObject([{ issue: 'field_not_mapped' }]);
      expect(
        issues.find(
          (issue) => issue.contractFieldDefinitionId === themeTeaser.id
        )?.message
      ).toContain(gone);
    });

    it('refuses fields put together without the separator between them', async function () {
      const before = await core.destinations.read({
        projectId: siteProjectId,
        id: websiteId,
      });

      await expectCoreError(
        withMapping(
          mappingOf({
            // @ts-expect-error a combined fill names its separator
            fields: {
              [themeTeaser.id]: {
                fill: 'combined',
                fieldDefinitionIds: [siteHeadline.id, siteSitze.id],
              },
            },
          })
        ),
        'BadRequest',
        'separator'
      );

      expect(
        (
          await core.destinations.read({
            projectId: siteProjectId,
            id: websiteId,
          })
        ).mapping
      ).toEqual(before.mapping);
    });

    it('fills a field by matching the options of one field', async function () {
      await withMapping(
        mappingOf({
          fields: {
            [themeTitle.id]: {
              fill: 'field',
              fieldDefinitionId: siteHeadline.id,
            },
            [themeStatus.id]: {
              fill: 'options',
              fieldDefinitionId: siteZustand.id,
              options: [
                { from: 'frei', to: 'available' },
                { from: 'verkauft', to: 'sold' },
              ],
            },
          },
        })
      );

      expect((await valuesOf(golf))['status']).toEqual(text('available'));
      expect((await valuesOf(polo))['status']).toEqual(text('sold'));
    });
  });

  describe('two rows of an options fill', function () {
    it('refuses two rows starting from the same option, naming it', async function () {
      const saved = await core.destinations.read({
        projectId: siteProjectId,
        id: websiteId,
      });

      await expectCoreError(
        withMapping(
          mappingOf({
            fields: {
              [themeStatus.id]: {
                fill: 'options',
                fieldDefinitionId: siteZustand.id,
                options: [
                  { from: 'frei', to: 'available' },
                  { from: 'frei', to: 'sold' },
                ],
              },
            },
          })
        ),
        'BadRequest',
        // The message is the parse failure, which quotes the option escaped
        'Two rows start from the option \\"frei\\"'
      );
      expect(
        (
          await core.destinations.read({
            projectId: siteProjectId,
            id: websiteId,
          })
        ).mapping
      ).toEqual(saved.mapping);
    });
  });

  describe('which Entries the website takes', function () {
    /** The Mapping with the Contract's code field filled, which Polo fits */
    function mappingTaking(where: EntryCondition[]): Mapping {
      return mappingOf({
        where,
        fields: {
          [themeTitle.id]: {
            fill: 'field',
            fieldDefinitionId: siteHeadline.id,
          },
          [themeCode.id]: { fill: 'field', fieldDefinitionId: siteHeadline.id },
          [themeRelated.id]: {
            fill: 'field',
            fieldDefinitionId: siteSeeAlso.id,
          },
        },
      });
    }

    it('leaves out the Entries its conditions do not let through', async function () {
      await withMapping(mappingTaking([]));
      const all = await core.destinations.checkAll({
        projectId: siteProjectId,
        id: websiteId,
      });

      // "Golf GTI" is too long for the Contract's code field, "Polo" fits,
      // and a Value is refused in each language holding it
      expect(all).toMatchObject([
        {
          issue: 'constraint_violation',
          entryId: golf,
          fieldSlug: 'headline',
          language: 'en',
        },
        {
          issue: 'constraint_violation',
          entryId: golf,
          fieldSlug: 'headline',
          language: 'de',
        },
      ]);

      await withMapping(
        mappingTaking([
          { fieldDefinitionId: siteZustand.id, equals: ['verkauft'] },
        ])
      );

      expect(
        await core.destinations.checkAll({
          projectId: siteProjectId,
          id: websiteId,
        })
      ).toEqual([]);
    });

    it('names an Entry pointing at one the website does not take', async function () {
      await withMapping(
        mappingTaking([{ fieldDefinitionId: siteZustand.id, equals: ['frei'] }])
      );
      const all = await core.destinations.checkAll({
        projectId: siteProjectId,
        id: websiteId,
      });

      expect(all).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            issue: 'reference_not_taken',
            entryId: golf,
            contractFieldSlug: 'related',
            message: `The field "related" points at the Entry "${polo}" of the Collection "${articles.id}" of the Project, which the website does not take`,
          }),
        ])
      );
      // The one Entry it takes is checked as before
      expect(all).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ issue: 'constraint_violation' }),
        ])
      );
    });

    it('checks one Entry the same way', async function () {
      await withMapping(
        mappingTaking([{ fieldDefinitionId: siteZustand.id, equals: ['frei'] }])
      );

      expect(
        await core.destinations.check({
          projectId: siteProjectId,
          id: websiteId,
          collectionId: articles.id,
          entryId: polo,
        })
      ).toEqual([]);
      expect(
        await core.destinations.check({
          projectId: siteProjectId,
          id: websiteId,
          collectionId: articles.id,
          entryId: golf,
        })
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ issue: 'reference_not_taken' }),
        ])
      );
    });
  });

  describe('where a reference lands', function () {
    it('lands in the Collection whose conditions take the Entry it points at', async function () {
      const { archived, archiveId } = withArchive();
      const { website } = await createWebsite({
        projectId: siteProjectId,
        name: `archive-${uuid()}.example`,
        contract: archived,
      });
      await core.destinations.update({
        projectId: siteProjectId,
        id: website.id,
        mapping: splitBy(archiveId),
      });

      // Golf is for sale and points at Polo, which is sold
      const values = await core.destinations.values({
        projectId: siteProjectId,
        id: website.id,
        contractCollectionId: themePosts.id,
        entryId: golf,
      });
      expect(values['related']).toEqual(references(archiveId, [polo]));
      const issues = await core.destinations.check({
        projectId: siteProjectId,
        id: website.id,
        collectionId: articles.id,
        entryId: golf,
      });
      expect(
        issues.filter(
          (issue) => issue.contractFieldDefinitionId === themeRelated.id
        )
      ).toEqual([]);
    });

    it('names a reference no Collection the field allows takes', async function () {
      // The posts take what is for sale, and the one Entry of contact
      // details takes what is sold, which the related field does not allow
      await withMapping({
        collections: {
          [themePosts.id]: {
            from: {
              collectionId: articles.id,
              where: [{ fieldDefinitionId: siteZustand.id, equals: ['frei'] }],
            },
            fields: {
              [themeTitle.id]: {
                fill: 'field',
                fieldDefinitionId: siteHeadline.id,
              },
              [themeRelated.id]: {
                fill: 'field',
                fieldDefinitionId: siteSeeAlso.id,
              },
            },
          },
          [themeContacts.id]: {
            from: {
              collectionId: articles.id,
              where: [
                { fieldDefinitionId: siteZustand.id, equals: ['verkauft'] },
              ],
            },
            fields: {
              [themePhone.id]: {
                fill: 'field',
                fieldDefinitionId: siteHeadline.id,
              },
            },
          },
        },
      });

      const issues = await core.destinations.checkAll({
        projectId: siteProjectId,
        id: websiteId,
      });
      expect(
        issues.filter(
          (issue) => issue.contractFieldDefinitionId === themeRelated.id
        )
      ).toMatchObject([
        {
          issue: 'constraint_violation',
          entryId: golf,
          message: `The field "related" points at the Entry "${polo}" of the Collection "${articles.id}" of the Project, which the website takes into no Collection of the Contract the field allows`,
        },
        {
          issue: 'constraint_violation',
          entryId: golf,
          language: 'de',
        },
      ]);
    });
  });

  describe('checking a Mapping before it is saved', function () {
    it('says why an option, a field and a missing field do not fit', async function () {
      const saved = await withMapping(
        mappingOf({
          fields: {
            [themeTitle.id]: {
              fill: 'field',
              fieldDefinitionId: siteHeadline.id,
            },
          },
        })
      );
      const issues = await core.destinations.checkMapping({
        projectId: siteProjectId,
        id: websiteId,
        mapping: mappingOf({
          fields: {
            [themeStatus.id]: {
              fill: 'field',
              fieldDefinitionId: siteZustand.id,
            },
            [themeTeaser.id]: {
              fill: 'field',
              fieldDefinitionId: siteSitze.id,
            },
          },
        }),
      });

      expect(issues).toMatchObject([
        {
          issue: 'field_not_mapped',
          message:
            'No field of the Project fills the required field "title" of "posts"',
        },
        {
          issue: 'does_not_fit',
          message:
            'The field "teaser" takes a Value of type "string" and the field "sitze" of the Project holds one of type "number"',
        },
        {
          issue: 'option_not_matched',
          message:
            'The option "frei" of the field "zustand" of the Project matches no option of the field "status". Match the options, or pick another field.',
        },
        { issue: 'option_not_matched' },
      ]);
      // Nothing of the Mapping it was asked about was saved
      expect(
        (
          await core.destinations.read({
            projectId: siteProjectId,
            id: websiteId,
          })
        ).mapping
      ).toEqual(saved.mapping);
    });

    it('reads no Entry, so a broken Entry raises nothing', async function () {
      const issues = await core.destinations.checkMapping({
        projectId: siteProjectId,
        id: websiteId,
        mapping: mappingOf({
          fields: {
            [themeTitle.id]: {
              fill: 'field',
              fieldDefinitionId: siteHeadline.id,
            },
            [themeCode.id]: {
              fill: 'field',
              fieldDefinitionId: siteHeadline.id,
            },
          },
        }),
      });

      // The whole-Project check names "Golf GTI" for the code field, this
      // one is about the Mapping alone
      expect(issues).toEqual([]);
    });

    it('refuses a Mapping filling a Collection the Contract does not hold', async function () {
      const saved = await core.destinations.read({
        projectId: siteProjectId,
        id: websiteId,
      });

      await expectCoreError(
        core.destinations.update({
          projectId: siteProjectId,
          id: websiteId,
          mapping: {
            collections: {
              [articles.id]: {
                from: { collectionId: articles.id, where: [] },
                fields: {},
              },
            },
          },
        }),
        'BadRequest',
        'does not hold'
      );
      await expectCoreError(
        core.destinations.checkMapping({
          projectId: siteProjectId,
          id: websiteId,
          mapping: {
            collections: {
              [articles.id]: {
                from: { collectionId: articles.id, where: [] },
                fields: {},
              },
            },
          },
        }),
        'BadRequest',
        'does not hold'
      );
      expect(
        (
          await core.destinations.read({
            projectId: siteProjectId,
            id: websiteId,
          })
        ).mapping
      ).toEqual(saved.mapping);
    });

    it('refuses a Mapping filling a field the Collection of the Contract does not hold', async function () {
      const saved = await core.destinations.read({
        projectId: siteProjectId,
        id: websiteId,
      });
      // The Project's own field definition id, where the Contract's belongs
      const keyedByProject = mappingOf({
        fields: {
          [siteHeadline.id]: {
            fill: 'field',
            fieldDefinitionId: siteHeadline.id,
          },
        },
      });
      const named = `the field "${siteHeadline.id}" of the Collection "${themePosts.id}"`;

      await expectCoreError(
        core.destinations.update({
          projectId: siteProjectId,
          id: websiteId,
          mapping: keyedByProject,
        }),
        'BadRequest',
        named
      );
      await expectCoreError(
        core.destinations.checkMapping({
          projectId: siteProjectId,
          id: websiteId,
          mapping: keyedByProject,
        }),
        'BadRequest',
        named
      );
      expect(
        (
          await core.destinations.read({
            projectId: siteProjectId,
            id: websiteId,
          })
        ).mapping
      ).toEqual(saved.mapping);
    });
  });

  describe('the Values of a Mapping that is not saved yet', function () {
    /** The website keeps a Mapping that fills the title alone */
    async function withTitleAlone() {
      return withMapping(
        mappingOf({
          fields: {
            [themeTitle.id]: {
              fill: 'field',
              fieldDefinitionId: siteHeadline.id,
            },
          },
        })
      );
    }

    /** One Entry's Values under the Mapping given, which nothing saves */
    async function valuesUnder(mapping: Mapping, entryId: string) {
      return core.destinations.values({
        projectId: siteProjectId,
        id: websiteId,
        contractCollectionId: themePosts.id,
        entryId,
        mapping,
      });
    }

    it('fills a field every way the Mapping it was given fills one', async function () {
      await withTitleAlone();
      const projectPath = core.util.pathTo.project(siteProjectId);
      const [head] = await core.git.log(projectPath, { limit: 1 });
      const edited = mappingOf({
        fields: {
          [themeTitle.id]: {
            fill: 'field',
            fieldDefinitionId: siteHeadline.id,
          },
          [themeTeaser.id]: {
            fill: 'combined',
            fieldDefinitionIds: [siteHeadline.id, siteSitze.id],
            separator: ', ',
          },
          [themeHeadline.id]: {
            fill: 'fixed',
            value: {
              objectType: 'value',
              valueType: 'string',
              content: { en: 'From Ebersfelde', de: 'Aus Ebersfelde' },
            },
          },
          [themeStatus.id]: {
            fill: 'options',
            fieldDefinitionId: siteZustand.id,
            options: [
              { from: 'frei', to: 'available' },
              { from: 'verkauft', to: 'sold' },
            ],
          },
          [themeRelated.id]: {
            fill: 'field',
            fieldDefinitionId: siteSeeAlso.id,
          },
        },
      });

      expect(await valuesUnder(edited, golf)).toEqual({
        title: text('Golf GTI'),
        teaser: text('Golf GTI, 5'),
        headline: textPer('From Ebersfelde', 'Aus Ebersfelde'),
        status: text('available'),
        related: references(themePosts.id, [polo]),
        code: text(null),
        seats: count(null),
      });
      // What the website keeps still fills the title alone, and the read
      // wrote nothing into the Project
      expect(await valuesOf(golf)).toMatchObject({
        title: text('Golf GTI'),
        teaser: text(null),
      });
      expect((await core.git.log(projectPath, { limit: 1 }))[0]?.hash).toEqual(
        head?.hash
      );
      expect((await core.git.status(projectPath)).files).toEqual([]);
    });

    it('reads which Entries the website takes from it', async function () {
      const { archived, archiveId } = withArchive();
      const { website } = await createWebsite({
        projectId: siteProjectId,
        name: `unsaved-${uuid()}.example`,
        contract: archived,
      });
      // The posts take Golf, which is for sale, and the archive Polo
      await core.destinations.update({
        projectId: siteProjectId,
        id: website.id,
        mapping: splitBy(archiveId),
      });
      const valuesOfGolf = async (mapping?: Mapping) =>
        core.destinations.values({
          projectId: siteProjectId,
          id: website.id,
          contractCollectionId: themePosts.id,
          entryId: golf,
          ...(mapping === undefined ? {} : { mapping }),
        });

      expect((await valuesOfGolf())['related']).toEqual(
        references(archiveId, [polo])
      );
      // The same two Collections, each taking what the other one took
      expect((await valuesOfGolf(splitBy(archiveId, true)))['related']).toEqual(
        references(themePosts.id, [polo])
      );
      // Which is what the website keeps reading it still gives
      expect((await valuesOfGolf())['related']).toEqual(
        references(archiveId, [polo])
      );
    });

    it('reads the saved Mapping when it is given none', async function () {
      const saved = await withTitleAlone();

      expect(await valuesOf(golf)).toEqual(
        await valuesUnder(saved.mapping, golf)
      );
    });

    it('refuses a row the Contract does not hold, and writes nothing', async function () {
      await withTitleAlone();
      const projectPath = core.util.pathTo.project(siteProjectId);
      const [head] = await core.git.log(projectPath, { limit: 1 });

      await expectCoreError(
        valuesUnder(
          mappingOf({
            // The Project's own field definition id, where the Contract's
            // belongs, which is what a Mapping keyed wrong looks like
            fields: {
              [siteHeadline.id]: {
                fill: 'field',
                fieldDefinitionId: siteHeadline.id,
              },
            },
          }),
          golf
        ),
        'BadRequest',
        `the field "${siteHeadline.id}" of the Collection "${themePosts.id}"`
      );

      expect((await core.git.log(projectPath, { limit: 1 }))[0]?.hash).toEqual(
        head?.hash
      );
      expect((await core.git.status(projectPath)).files).toEqual([]);
    });
  });

  describe('a Mapping keyed by what its Contract does not hold', function () {
    it('names every such row in one refusal, with the rows on the cause', async function () {
      const saved = await core.destinations.read({
        projectId: siteProjectId,
        id: websiteId,
      });
      // A Collection and a field of the Project, where the Contract's belong
      const mapping: Mapping = {
        collections: {
          ...mappingOf({
            fields: {
              [siteHeadline.id]: {
                fill: 'field',
                fieldDefinitionId: siteHeadline.id,
              },
            },
          }).collections,
          [articles.id]: {
            from: { collectionId: articles.id, where: [] },
            fields: {},
          },
        },
      };
      const rows = [
        {
          destinationId: websiteId,
          version: saved.contract.version,
          contractCollectionId: articles.id,
        },
        {
          destinationId: websiteId,
          version: saved.contract.version,
          contractCollectionId: themePosts.id,
          contractFieldDefinitionId: siteHeadline.id,
        },
      ];

      for (const refused of [
        () =>
          core.destinations.update({
            projectId: siteProjectId,
            id: websiteId,
            mapping,
          }),
        () =>
          core.destinations.checkMapping({
            projectId: siteProjectId,
            id: websiteId,
            mapping,
          }),
      ]) {
        const error: unknown = await refused().then(
          () => null,
          (caught: unknown) => caught
        );
        expect(error).toMatchObject({ type: 'BadRequest' });
        expect(error instanceof CoreError && error.cause).toEqual(rows);
      }
      expect(
        (
          await core.destinations.read({
            projectId: siteProjectId,
            id: websiteId,
          })
        ).mapping
      ).toEqual(saved.mapping);
    });
  });

  describe('a stored Mapping that leaves out what it says', function () {
    it('is refused for fields put together without their separator', async function () {
      const website = await core.destinations.read({
        projectId: siteProjectId,
        id: websiteId,
      });
      // Written as a second website of the same theme, so nothing of it was
      // ever parsed
      const id = uuid();
      await Fs.outputJson(core.util.pathTo.destinationFile(siteProjectId, id), {
        objectType: 'destination',
        id,
        created: website.created,
        updated: null,
        name: 'without-separator.example',
        destinationType: 'website',
        contract: website.contract,
        mapping: {
          collections: {
            [themePosts.id]: {
              from: { collectionId: articles.id, where: [] },
              fields: {
                [themeTeaser.id]: {
                  fill: 'combined',
                  fieldDefinitionIds: [siteHeadline.id, siteSitze.id],
                },
              },
            },
          },
        },
        waiting: null,
        createdFromTheme: { collectionIds: [], componentIds: [] },
      });
      onTestFinished(async function () {
        await Fs.remove(core.util.pathTo.destination(siteProjectId, id));
      });

      await expectCoreError(
        core.destinations.read({ projectId: siteProjectId, id }),
        'Internal',
        'separator'
      );
    });

    it('is refused when it is read, rather than read with a default', async function () {
      const website = await core.destinations.read({
        projectId: siteProjectId,
        id: websiteId,
      });
      // A `destination.json` saying neither how a field is filled nor which
      // Entries it takes, written as a second website of the same theme so
      // nothing of it was ever parsed
      const id = uuid();
      const path = core.util.pathTo.destinationFile(siteProjectId, id);
      await Fs.outputJson(path, {
        objectType: 'destination',
        id,
        created: website.created,
        updated: null,
        name: 'written-before.example',
        destinationType: 'website',
        contract: website.contract,
        mapping: {
          collections: {
            [themePosts.id]: {
              from: { collectionId: articles.id },
              fields: {
                [themeTitle.id]: { fieldDefinitionId: siteHeadline.id },
              },
            },
          },
        },
        waiting: null,
        createdFromTheme: { collectionIds: [], componentIds: [] },
      });
      onTestFinished(async function () {
        await Fs.remove(core.util.pathTo.destination(siteProjectId, id));
      });

      await expectCoreError(
        core.destinations.read({ projectId: siteProjectId, id }),
        'Internal',
        'where'
      );
      await expectCoreError(
        core.destinations.checkAll({ projectId: siteProjectId, id }),
        'Internal',
        'where'
      );
    });
  });

  describe('creating a Collection from the theme', function () {
    /** The website that creates from its theme, as it stands */
    async function creatingWebsite() {
      return core.destinations.read({
        projectId: siteProjectId,
        id: creatingId,
      });
    }

    /** The Collection of the Project one Collection of the theme is filled from */
    async function filledFrom(contractCollectionId: string) {
      const mapping = (await creatingWebsite()).mapping;
      const id = mapping.collections[contractCollectionId]?.from.collectionId;
      if (id === undefined) {
        throw new Error('Nothing fills it');
      }
      return core.collections.read({ projectId: siteProjectId, id });
    }

    it('refuses one pointing at a Collection of the Contract nothing fills', async function () {
      await expectCoreError(
        core.destinations.createCollection({
          projectId: siteProjectId,
          id: creatingId,
          contractCollectionId: creating['landings'].id,
        }),
        'PreconditionFailed',
        'which no Collection of the Project fills'
      );
      expect((await creatingWebsite()).createdFromTheme.collectionIds).toEqual(
        []
      );
    });

    it('creates the Collection with the Components it needs and fills the Mapping with it', async function () {
      const pages = creating['pages'];
      if (pages === undefined) {
        throw new Error('No Collection to create');
      }

      const website = await core.destinations.createCollection({
        projectId: siteProjectId,
        id: creatingId,
        contractCollectionId: pages.id,
      });
      const created = await filledFrom(pages.id);
      const fields = flattenFieldDefinitions(created.fieldDefinitions);
      const sections = fields.find(({ slug }) => slug === 'sections');
      const component = await core.components.readBySlug({
        projectId: siteProjectId,
        slug: 'hero',
      });

      expect(created.slug).toEqual({ singular: 'page', plural: 'pages' });
      expect(created.id).not.toEqual(pages.id);
      // Every id is the Project's own, and the Mapping points at them
      expect(fields.map(({ id }) => id)).not.toContain(
        flattenFieldDefinitions(pages.fieldDefinitions)[0]?.id
      );
      const mapped = website.mapping.collections[pages.id];
      expect(mapped?.from.collectionId).toEqual(created.id);
      expect(
        Object.values(mapped?.fields ?? {}).map((one) =>
          one.fill === 'field' ? one.fieldDefinitionId : one.fill
        )
      ).toEqual(expect.arrayContaining(fields.map(({ id }) => id)));
      // The Component of the theme came with it, under its own id
      expect(sections).toMatchObject({ ofComponents: [component.id] });
      expect(website.createdFromTheme).toEqual({
        collectionIds: [created.id],
        componentIds: [component.id],
      });
      expect(
        await core.destinations.checkMapping({
          projectId: siteProjectId,
          id: creatingId,
          mapping: website.mapping,
        })
      ).toMatchObject([
        { issue: 'collection_not_mapped' },
        { issue: 'collection_not_mapped' },
        { issue: 'collection_not_mapped' },
        { issue: 'collection_not_mapped' },
      ]);
    });

    it('points a Component of the theme at the Collection it came with', async function () {
      const pages = creating['pages'];
      if (pages === undefined) {
        throw new Error('No Collection to create');
      }
      const component = await core.components.readBySlug({
        projectId: siteProjectId,
        slug: 'hero',
      });
      const about = component.fieldDefinitions.find(
        ({ slug }) => slug === 'about-page'
      );

      // The theme points it at its own Collection, so the Component of the
      // Project points at the one created from it rather than at anything
      expect(about).toMatchObject({
        ofCollections: [(await filledFrom(pages.id)).id],
      });
    });

    it('points a reference at what fills it and reuses a Component it created', async function () {
      const landings = creating['landings'];
      const pages = creating['pages'];
      if (landings === undefined || pages === undefined) {
        throw new Error('No Collection to create');
      }
      const before = await core.components.count({ projectId: siteProjectId });

      await core.destinations.createCollection({
        projectId: siteProjectId,
        id: creatingId,
        contractCollectionId: landings.id,
      });
      const created = await filledFrom(landings.id);
      const about = flattenFieldDefinitions(created.fieldDefinitions).find(
        ({ slug }) => slug === 'about'
      );

      expect(about).toMatchObject({
        ofCollections: [(await filledFrom(pages.id)).id],
      });
      expect(await core.components.count({ projectId: siteProjectId })).toEqual(
        before
      );
    });

    it('titles the created Collection the way the theme titles its Entries', async function () {
      const rooms = blockingContract.collections[0];
      if (rooms === undefined) {
        throw new Error('No Collection in the Contract');
      }
      // A Collection of the theme whose second field titles its Entries, so
      // the first one is not what the created Collection could fall back on
      const subtitle = textField('subtitle');
      const titled = await createWebsite({
        projectId: siteProjectId,
        name: 'titled.test',
        contract: {
          ...blockingContract,
          name: '@acme/titled-theme',
          collections: [
            {
              ...rooms,
              slug: { singular: 'titled-room', plural: 'titled-rooms' },
              fieldDefinitions: [titlingFieldOf(rooms), subtitle],
              entryTitleFieldDefinitionId: subtitle.id,
            },
          ],
          components: [],
        },
      });

      const website = await core.destinations.createCollection({
        projectId: siteProjectId,
        id: titled.website.id,
        contractCollectionId: rooms.id,
      });

      const createdId =
        website.mapping.collections[rooms.id]?.from.collectionId;
      if (createdId === undefined) {
        throw new Error(
          'The Mapping is not filled from the created Collection'
        );
      }
      const created = await core.collections.read({
        projectId: siteProjectId,
        id: createdId,
      });
      // The Project's own field definition, under the slug the theme titles
      // its Entries by rather than the first one it holds
      expect(
        flattenFieldDefinitions(created.fieldDefinitions).find(
          (fieldDefinition) => {
            return fieldDefinition.id === created.entryTitleFieldDefinitionId;
          }
        )?.slug
      ).toEqual('subtitle');
    });

    it('refuses a Contract whose Components point at each other', async function () {
      const rooms = blockingContract.collections[0];
      if (rooms === undefined) {
        throw new Error('No Collection in the Contract');
      }
      const alpha = uuid();
      const beta = uuid();
      const ringOf = (
        id: string,
        slug: string,
        names: string
      ): Contract['components'][number] => ({
        objectType: 'component',
        id,
        created: '2026-11-26T00:00:00.000Z',
        updated: null,
        name: { en: slug, de: slug },
        slug,
        description: null,
        fieldDefinitions: [dynamicField('inner', [names])],
      });
      // A ring Core's own export() cannot write, because a Project refuses
      // a Component naming one that names it back
      const ring = await createWebsite({
        projectId: siteProjectId,
        name: 'ring.test',
        contract: {
          ...blockingContract,
          name: '@acme/ring-theme',
          collections: [
            {
              ...rooms,
              slug: { singular: 'ring-room', plural: 'ring-rooms' },
              fieldDefinitions: [
                titlingFieldOf(rooms),
                dynamicField('blocks', [alpha]),
              ],
            },
          ],
          components: [
            ringOf(alpha, 'alpha', beta),
            ringOf(beta, 'beta', alpha),
          ],
        },
      });

      await expectCoreError(
        core.destinations.createCollection({
          projectId: siteProjectId,
          id: ring.website.id,
          contractCollectionId: rooms.id,
        }),
        'BadRequest',
        'in a ring of Components pointing at each other'
      );
      expect(
        (
          await core.components.list({ projectId: siteProjectId, limit: 0 })
        ).list
          .map(({ slug }) => slug)
          .filter((slug) => slug === 'alpha' || slug === 'beta')
      ).toEqual([]);
    });

    it('refuses a Contract naming a Component it does not hold', async function () {
      const rooms = blockingContract.collections[0];
      if (rooms === undefined) {
        throw new Error('No Collection in the Contract');
      }
      const missing = await createWebsite({
        projectId: siteProjectId,
        name: 'missing.test',
        contract: {
          ...blockingContract,
          name: '@acme/missing-theme',
          collections: [
            {
              ...rooms,
              slug: { singular: 'missing-room', plural: 'missing-rooms' },
              fieldDefinitions: [
                titlingFieldOf(rooms),
                dynamicField('blocks', [uuid()]),
              ],
            },
          ],
          components: [],
        },
      });

      await expectCoreError(
        core.destinations.createCollection({
          projectId: siteProjectId,
          id: missing.website.id,
          contractCollectionId: rooms.id,
        }),
        'BadRequest',
        'which the Contract does not hold'
      );
    });

    it('refuses a Collection of the Contract something already fills', async function () {
      await expectCoreError(
        core.destinations.createCollection({
          projectId: siteProjectId,
          id: creatingId,
          contractCollectionId: creating['pages'].id,
        }),
        'Conflict',
        'is filled from the Collection'
      );
    });

    it('refuses to overwrite a Collection the Project already holds', async function () {
      const news = creating['news'];
      if (news === undefined) {
        throw new Error('No Collection to create');
      }
      const own = await createCollectionOf({
        projectId: siteProjectId,
        slug: { singular: 'news-item', plural: 'news' },
        fieldDefinitions: [textField('own-headline')],
      });

      await expectCoreError(
        core.destinations.createCollection({
          projectId: siteProjectId,
          id: creatingId,
          contractCollectionId: news.id,
        }),
        'Conflict',
        `holds the Collection "${own.id}" under the slug "news" already`
      );
      expect(
        (await creatingWebsite()).mapping.collections[news.id]
      ).toBeUndefined();
      expect(
        flattenFieldDefinitions(
          (
            await core.collections.read({
              projectId: siteProjectId,
              id: own.id,
            })
          ).fieldDefinitions
        ).map(({ slug }) => slug)
      ).toEqual(['own-headline']);
    });

    it('refuses to overwrite a Component the Project already holds', async function () {
      const galleries = creating['galleries'];
      if (galleries === undefined) {
        throw new Error('No Collection to create');
      }
      const own = await core.components.create({
        projectId: siteProjectId,
        name: { en: 'Gallery', de: 'Gallery' },
        slug: 'gallery',
        description: null,
        fieldDefinitions: [textField('own-caption')],
      });

      await expectCoreError(
        core.destinations.createCollection({
          projectId: siteProjectId,
          id: creatingId,
          contractCollectionId: galleries.id,
        }),
        'Conflict',
        `holds the Component "${own.id}" under the slug "gallery" already`
      );
      expect(
        (await creatingWebsite()).mapping.collections[galleries.id]
      ).toBeUndefined();
      expect(
        (
          await core.components.read({ projectId: siteProjectId, id: own.id })
        ).fieldDefinitions.map(({ slug }) => slug)
      ).toEqual(['own-caption']);
    });

    it('points a Collection that references itself at itself', async function () {
      const tours = creating['tours'];
      if (tours === undefined) {
        throw new Error('No Collection to create');
      }

      await core.destinations.createCollection({
        projectId: siteProjectId,
        id: creatingId,
        contractCollectionId: tours.id,
      });
      const created = await filledFrom(tours.id);

      expect(
        flattenFieldDefinitions(created.fieldDefinitions).find(
          ({ slug }) => slug === 'nearby'
        )
      ).toMatchObject({ ofCollections: [created.id] });
    });

    it('answers which Collections the website created, leaving out a deleted one', async function () {
      const created = await core.destinations.createdCollections({
        projectId: siteProjectId,
        id: creatingId,
      });
      const tours = await filledFrom(creating['tours'].id);

      expect(created.map(({ slug }) => slug.plural)).toEqual([
        'pages',
        'landings',
        'tours',
      ]);

      await core.collections.delete({
        projectId: siteProjectId,
        id: tours.id,
      });

      expect(
        (
          await core.destinations.createdCollections({
            projectId: siteProjectId,
            id: creatingId,
          })
        ).map(({ slug }) => slug.plural)
      ).toEqual(['pages', 'landings']);
    });
  });

  /**
   * A create from a theme writes its Components, its Collection and the
   * Mapping one commit at a time, so a write that does not land would leave
   * part of it behind. A `createCollection()` is undone whole instead, and
   * nothing it wrote may refuse the same call made again.
   */
  describe('a create from the theme that does not finish', function () {
    let halfwayId = '';
    let halfway: Contract;
    let yardsA: Collection;
    let yardsB: Collection;

    beforeAll(async function () {
      const themeProject = await createProject('Theme of a halfway create');
      destroy.push(themeProject.destroy);
      const banner = await core.components.create({
        projectId: themeProject.id,
        name: { en: 'Banner', de: 'Banner' },
        slug: 'banner',
        description: null,
        fieldDefinitions: [textField('heading'), entryField('about-hall')],
      });
      const halls = await createCollectionOf({
        projectId: themeProject.id,
        slug: { singular: 'hall', plural: 'halls' },
        fieldDefinitions: [
          textField('name', { isRequired: true }),
          dynamicField('parts', [banner.id]),
        ],
      });
      // The Component of the theme points at the Collection it comes with
      await core.components.update({
        projectId: themeProject.id,
        id: banner.id,
        name: banner.name,
        slug: banner.slug,
        description: banner.description,
        fieldDefinitions: banner.fieldDefinitions.map((field) =>
          'ofCollections' in field
            ? { ...field, ofCollections: [halls.id] }
            : field
        ),
      });
      const badge = await core.components.create({
        projectId: themeProject.id,
        name: { en: 'Badge', de: 'Badge' },
        slug: 'badge',
        description: null,
        fieldDefinitions: [textField('caption')],
      });
      await createCollectionOf({
        projectId: themeProject.id,
        slug: { singular: 'wing', plural: 'wings' },
        fieldDefinitions: [
          textField('label'),
          dynamicField('bits', [badge.id]),
        ],
      });
      await createCollectionOf({
        projectId: themeProject.id,
        slug: { singular: 'note', plural: 'notes' },
        fieldDefinitions: [textField('body')],
      });
      const plaque = await core.components.create({
        projectId: themeProject.id,
        name: { en: 'Plaque', de: 'Plaque' },
        slug: 'plaque',
        description: null,
        fieldDefinitions: [textField('caption'), entryField('about-loft')],
      });
      const lofts = await createCollectionOf({
        projectId: themeProject.id,
        slug: { singular: 'loft', plural: 'lofts' },
        fieldDefinitions: [
          textField('label'),
          dynamicField('pieces', [plaque.id]),
        ],
      });
      await core.components.update({
        projectId: themeProject.id,
        id: plaque.id,
        name: plaque.name,
        slug: plaque.slug,
        description: plaque.description,
        fieldDefinitions: plaque.fieldDefinitions.map((field) =>
          'ofCollections' in field
            ? { ...field, ofCollections: [lofts.id] }
            : field
        ),
      });
      // A Collection the theme restricts a Component's other field to, which
      // the Project fills from one of its own
      const yards = await createCollectionOf({
        projectId: themeProject.id,
        slug: { singular: 'yard', plural: 'yards' },
        fieldDefinitions: [textField('caption')],
      });
      const crest = await core.components.create({
        projectId: themeProject.id,
        name: { en: 'Crest', de: 'Crest' },
        slug: 'crest',
        description: null,
        fieldDefinitions: [
          textField('caption'),
          entryField('about-court'),
          entryField('near-yard'),
        ],
      });
      const courts = await createCollectionOf({
        projectId: themeProject.id,
        slug: { singular: 'court', plural: 'courts' },
        fieldDefinitions: [
          textField('label'),
          dynamicField('bits', [crest.id]),
        ],
      });
      await core.components.update({
        projectId: themeProject.id,
        id: crest.id,
        name: crest.name,
        slug: crest.slug,
        description: crest.description,
        fieldDefinitions: crest.fieldDefinitions.map((field) =>
          'ofCollections' in field
            ? {
                ...field,
                ofCollections: [
                  field.slug === 'near-yard' ? yards.id : courts.id,
                ],
              }
            : field
        ),
      });
      halfway = await core.contracts.export({
        projectId: themeProject.id,
        name: '@acme/halfway-theme',
        version: '1.0.0',
        destinationType: 'website',
      });
      halfwayId = (
        await createWebsite({
          projectId: siteProjectId,
          name: 'halfway.test',
          contract: halfway,
        })
      ).website.id;
      yardsA = await createCollectionOf({
        projectId: siteProjectId,
        slug: { singular: 'yard-a', plural: 'yards-a' },
        fieldDefinitions: [textField('caption')],
      });
      yardsB = await createCollectionOf({
        projectId: siteProjectId,
        slug: { singular: 'yard-b', plural: 'yards-b' },
        fieldDefinitions: [textField('caption')],
      });
      await fillYardsFrom(yardsA.id);
    });

    /** The Collection of the Contract under the plural slug given */
    function contractCollection(plural: string) {
      const found = halfway.collections.find((one) => {
        return one.slug.plural === plural;
      });
      if (found === undefined) {
        throw new Error('No Collection in the Contract');
      }
      return found;
    }

    /** Creates one Collection of the Contract from the theme */
    async function create(contractCollectionId: string) {
      return core.destinations.createCollection({
        projectId: siteProjectId,
        id: halfwayId,
        contractCollectionId,
      });
    }

    /**
     * The website's Mapping, filling the Collection of the Contract its
     * Component's other field is restricted to from the Collection given
     */
    async function fillYardsFrom(collectionId: string) {
      return core.destinations.update({
        projectId: siteProjectId,
        id: halfwayId,
        mapping: {
          collections: {
            [contractCollection('yards').id]: {
              from: { collectionId, where: [] },
              fields: {},
            },
          },
        },
      });
    }

    /** The website that creates from its theme, as it stands */
    async function halfwayWebsite() {
      return core.destinations.read({
        projectId: siteProjectId,
        id: halfwayId,
      });
    }

    /** The Collections of the Project under the plural slug given */
    async function collectionsUnder(plural: string) {
      return (
        await core.collections.list({ projectId: siteProjectId, limit: 0 })
      ).list.filter((one) => one.slug.plural === plural);
    }

    /**
     * Lets every commit through but the next one of a Destination, which is
     * how a write of the record or of the Mapping does not land
     */
    function failTheNextDestinationCommit() {
      const commit = core.git.commit.bind(core.git);
      let failed = false;
      vi.spyOn(core.git, 'commit').mockImplementation(async (path, message) => {
        if (
          failed === false &&
          message.reference.objectType === 'destination'
        ) {
          failed = true;
          throw CoreError.internal('Simulated commit failure');
        }
        return commit(path, message);
      });
      onTestFinished(function () {
        vi.restoreAllMocks();
      });
    }

    /** Lets the Collection of the next create from the theme not land */
    function failTheNextCollection() {
      vi.spyOn(core.collections, 'create').mockRejectedValueOnce(
        CoreError.internal('Simulated Collection failure')
      );
      onTestFinished(function () {
        vi.restoreAllMocks();
      });
    }

    it('writes its Component again rather than leaving one behind', async function () {
      const halls = contractCollection('halls');
      const before = await core.components.count({ projectId: siteProjectId });
      const recorded = (await halfwayWebsite()).createdFromTheme.componentIds;
      failTheNextCollection();

      await expectCoreError(
        create(halls.id),
        'Internal',
        'Simulated Collection failure'
      );
      // The Component went with the Collection that did not land, so no
      // field of it is left for an editor to rename in between
      await expectCoreError(
        core.components.readBySlug({
          projectId: siteProjectId,
          slug: 'banner',
        }),
        'NotFound',
        'banner'
      );
      expect((await halfwayWebsite()).createdFromTheme.componentIds).toEqual(
        recorded
      );

      vi.restoreAllMocks();
      const website = await create(halls.id);
      const created = website.mapping.collections[halls.id]?.from.collectionId;
      const banner = await core.components.readBySlug({
        projectId: siteProjectId,
        slug: 'banner',
      });

      // The call made again writes that Component and points it at the
      // Collection it creates
      expect(
        banner.fieldDefinitions.find(({ slug }) => slug === 'about-hall')
      ).toMatchObject({ ofCollections: [created] });
      expect(website.createdFromTheme.componentIds).toEqual([
        ...recorded,
        banner.id,
      ]);
      expect(await core.components.count({ projectId: siteProjectId })).toEqual(
        before + 1
      );
    });

    it('offers the editor no Component of a create that did not finish', async function () {
      const lofts = contractCollection('lofts');
      const before = await core.components.count({ projectId: siteProjectId });
      const recorded = (await halfwayWebsite()).createdFromTheme.componentIds;
      failTheNextCollection();

      await expectCoreError(
        create(lofts.id),
        'Internal',
        'Simulated Collection failure'
      );
      // Nothing of it is on offer: no Component taking an Entry of any
      // Collection, and none recorded as this website's, so no Entry can
      // come to hold a reference the call made again has to narrow
      expect(await core.components.count({ projectId: siteProjectId })).toEqual(
        before
      );
      expect((await halfwayWebsite()).createdFromTheme.componentIds).toEqual(
        recorded
      );

      vi.restoreAllMocks();
      const website = await create(lofts.id);
      const created = website.mapping.collections[lofts.id]?.from.collectionId;
      const plaque = await core.components.readBySlug({
        projectId: siteProjectId,
        slug: 'plaque',
      });

      expect(created).toBeDefined();
      expect(
        plaque.fieldDefinitions.find(({ slug }) => slug === 'about-loft')
      ).toMatchObject({ ofCollections: [created] });
      expect(website.createdFromTheme.componentIds).toEqual([
        ...recorded,
        plaque.id,
      ]);
    });

    it('restricts its Component to the Collection filling the theme’s other one now', async function () {
      const courts = contractCollection('courts');
      failTheNextCollection();

      await expectCoreError(
        create(courts.id),
        'Internal',
        'Simulated Collection failure'
      );
      // The editor fills the Collection the theme restricts the other field
      // to from another Collection of their own, before the call made again
      vi.restoreAllMocks();
      await fillYardsFrom(yardsB.id);

      const website = await create(courts.id);
      const created = website.mapping.collections[courts.id]?.from.collectionId;
      const crest = await core.components.readBySlug({
        projectId: siteProjectId,
        slug: 'crest',
      });

      expect(
        crest.fieldDefinitions.find(({ slug }) => slug === 'near-yard')
      ).toMatchObject({ ofCollections: [yardsB.id] });
      expect(
        crest.fieldDefinitions.find(({ slug }) => slug === 'about-court')
      ).toMatchObject({ ofCollections: [created] });
    });

    it('leaves no Component behind when the record of one does not land', async function () {
      const wings = contractCollection('wings');
      const before = await core.components.count({ projectId: siteProjectId });
      const recorded = (await halfwayWebsite()).createdFromTheme.componentIds;
      failTheNextDestinationCommit();

      await expectCoreError(
        create(wings.id),
        'Internal',
        'Simulated commit failure'
      );
      expect((await halfwayWebsite()).createdFromTheme.componentIds).toEqual(
        recorded
      );

      // The Component went with the record that did not land, so the call
      // made again writes it rather than asking for it to be renamed
      vi.restoreAllMocks();
      const website = await create(wings.id);
      const badge = await core.components.readBySlug({
        projectId: siteProjectId,
        slug: 'badge',
      });

      expect(
        website.mapping.collections[wings.id]?.from.collectionId
      ).toBeDefined();
      expect(website.createdFromTheme.componentIds).toEqual([
        ...recorded,
        badge.id,
      ]);
      // One Component under the theme's slug, not the one left behind twice
      expect(await core.components.count({ projectId: siteProjectId })).toEqual(
        before + 1
      );
    });

    it('leaves no Collection behind when the Mapping does not land', async function () {
      const notes = contractCollection('notes');
      failTheNextDestinationCommit();

      await expectCoreError(
        create(notes.id),
        'Internal',
        'Simulated commit failure'
      );
      expect(
        (await halfwayWebsite()).mapping.collections[notes.id]
      ).toBeUndefined();

      // The Collection went with the Mapping that did not land, so the slug
      // check of the call made again has nothing to refuse on
      vi.restoreAllMocks();
      const website = await create(notes.id);
      const created = website.mapping.collections[notes.id]?.from.collectionId;

      expect(created).toBeDefined();
      expect((await collectionsUnder('notes')).map(({ id }) => id)).toEqual([
        created,
      ]);
      expect(website.createdFromTheme.collectionIds).toContain(created);
    });
  });

  describe('the version that waits beside the one in use', function () {
    it('gets every way of filling a field, the Values and the check', async function () {
      await withMapping(
        mappingOf({
          fields: {
            [themeTitle.id]: {
              fill: 'field',
              fieldDefinitionId: siteHeadline.id,
            },
          },
        })
      );
      // The theme tags a version holding a Collection the Project lacks
      const caption = textField('caption');
      const offers: Collection = {
        ...structuredClone(creating['news']),
        id: uuid(),
        name: {
          singular: { en: 'offer', de: 'offer' },
          plural: { en: 'offers', de: 'offers' },
        },
        slug: { singular: 'offer', plural: 'offers' },
        entryTitleFieldDefinitionId: caption.id,
        fieldDefinitions: [caption],
      };
      const next: Contract = {
        ...contract,
        version: '1.1.0',
        collections: [...contract.collections, offers],
      };
      await theme.release({ tag: 'v1.1.0', files: contractFileOf(next) });
      const kept = await core.destinations.keepVersion({
        projectId: siteProjectId,
        id: websiteId,
      });
      const waiting = kept.destination.waiting;
      if (waiting === null) {
        throw new Error('No version waits');
      }

      expect(waiting.version).toEqual('1.1.0');
      // What the waiting version needs and nothing fills yet
      expect(
        await core.destinations.checkMapping({
          projectId: siteProjectId,
          id: websiteId,
          mapping: waiting.mapping,
          isWaitingVersion: true,
        })
      ).toMatchObject([
        { issue: 'collection_not_mapped', contractCollectionId: offers.id },
      ]);
      // The Values its Mapping fills, read against its own Contract copy
      expect(
        await core.destinations.values({
          projectId: siteProjectId,
          id: websiteId,
          contractCollectionId: themePosts.id,
          entryId: golf,
          isWaitingVersion: true,
        })
      ).toMatchObject({ title: text('Golf GTI') });
      // And the Values a Mapping of it that is not saved yet would fill
      expect(
        await core.destinations.values({
          projectId: siteProjectId,
          id: websiteId,
          contractCollectionId: themePosts.id,
          entryId: golf,
          mapping: {
            collections: {
              ...waiting.mapping.collections,
              [themePosts.id]: {
                from: { collectionId: articles.id, where: [] },
                fields: {
                  [themeTeaser.id]: {
                    fill: 'fixed',
                    value: {
                      objectType: 'value',
                      valueType: 'string',
                      content: { en: 'Still a draft', de: 'Still a draft' },
                    },
                  },
                },
              },
            },
          },
          isWaitingVersion: true,
        })
      ).toMatchObject({ teaser: text('Still a draft'), title: text(null) });

      const website = await core.destinations.createCollection({
        projectId: siteProjectId,
        id: websiteId,
        contractCollectionId: offers.id,
        isWaitingVersion: true,
      });

      // Created for the version that waits, and the one in use is as it was
      expect(
        website.waiting?.mapping.collections[offers.id]?.from.collectionId
      ).toBeDefined();
      expect(website.mapping.collections[offers.id]).toBeUndefined();
      expect(
        await core.destinations.checkMapping({
          projectId: siteProjectId,
          id: websiteId,
          mapping: website.waiting?.mapping ?? { collections: {} },
          isWaitingVersion: true,
        })
      ).toEqual([]);
    });
  });

  describe('a theme whose words do not cover the Project', function () {
    it('refuses to create from it, naming what it lacks', async function () {
      const oneLanguage = await createProject('Theme in one language', {
        language: { default: 'en', supported: ['en'] },
      });
      destroy.push(oneLanguage.destroy);
      const captionFieldDefinition = {
        ...textField('caption'),
        label: { en: 'caption' },
      };
      await core.collections.create({
        projectId: oneLanguage.id,
        icon: 'home',
        name: { singular: { en: 'listing' }, plural: { en: 'listings' } },
        slug: { singular: 'listing', plural: 'listings' },
        description: { en: 'listings' },
        entryTitleFieldDefinitionId: captionFieldDefinition.id,
        fieldDefinitions: [captionFieldDefinition],
      });
      const narrow = await core.contracts.export({
        projectId: oneLanguage.id,
        name: '@acme/english-site',
        version: '1.0.0',
        destinationType: 'website',
      });
      const { website } = await createWebsite({
        projectId: siteProjectId,
        name: 'english.example',
        contract: narrow,
      });
      const listings = narrow.collections[0];
      if (listings === undefined) {
        throw new Error('No Collection in the Contract');
      }

      await expectCoreError(
        core.destinations.createCollection({
          projectId: siteProjectId,
          id: website.id,
          contractCollectionId: listings.id,
        }),
        'BadRequest',
        '"name"'
      );
      expect(
        (
          await core.destinations.read({
            projectId: siteProjectId,
            id: website.id,
          })
        ).createdFromTheme.collectionIds
      ).toEqual([]);
    });
  });

  describe('creating a field from the theme', function () {
    it('adds it to the Collection filling its Collection of the Contract', async function () {
      await withMapping(
        mappingOf({
          fields: {
            [themeTitle.id]: {
              fill: 'field',
              fieldDefinitionId: siteHeadline.id,
            },
          },
        })
      );

      const website = await core.destinations.createFieldDefinition({
        projectId: siteProjectId,
        id: websiteId,
        contractCollectionId: themePosts.id,
        contractFieldDefinitionId: themeSeats.id,
      });
      const collection = await core.collections.read({
        projectId: siteProjectId,
        id: articles.id,
      });
      const added = flattenFieldDefinitions(collection.fieldDefinitions).find(
        ({ slug }) => slug === 'seats'
      );

      expect(added?.id).not.toEqual(themeSeats.id);
      expect(
        website.mapping.collections[themePosts.id]?.fields[themeSeats.id]
      ).toEqual({ fill: 'field', fieldDefinitionId: added?.id });
      // The Entry the Collection already held carries the new field's
      // starting Value, which is what the website then reads
      const entry = await core.entries.read({
        projectId: siteProjectId,
        collectionId: articles.id,
        id: golf,
      });
      expect(entry.values['seats']).toEqual(count(null));
      expect((await valuesOf(golf))['seats']).toEqual(count(null));
    });

    it('refuses to overwrite a field the Collection already holds', async function () {
      const refused = await core.destinations
        .createFieldDefinition({
          projectId: siteProjectId,
          id: websiteId,
          contractCollectionId: themePosts.id,
          contractFieldDefinitionId: themeHeadline.id,
        })
        .catch((error: unknown) => error);

      expect(refused).toBeInstanceOf(CoreError);
      const message = refused instanceof CoreError ? refused.message : '';
      expect(message).toContain('holds the field "headline" already');
      // The Collection of the Project is named by its id, because the
      // service boundary logs the message, see contributing/logging.md
      expect(message).toContain(articles.id);
      expect(message).not.toContain(articles.slug.plural);
      expect(
        (
          await core.destinations.read({
            projectId: siteProjectId,
            id: websiteId,
          })
        ).mapping.collections[themePosts.id]?.fields[themeHeadline.id]
      ).toBeUndefined();
    });

    it('refuses a field the Collection of the Contract does not hold', async function () {
      await expectCoreError(
        core.destinations.createFieldDefinition({
          projectId: siteProjectId,
          id: websiteId,
          contractCollectionId: themePosts.id,
          contractFieldDefinitionId: uuid(),
        }),
        'NotFound',
        'has no field'
      );
    });

    it('refuses a field something already fills', async function () {
      await expectCoreError(
        core.destinations.createFieldDefinition({
          projectId: siteProjectId,
          id: websiteId,
          contractCollectionId: themePosts.id,
          contractFieldDefinitionId: themeTitle.id,
        }),
        'Conflict',
        'is filled already'
      );
    });

    it('refuses a field of a Collection of the Contract nothing fills', async function () {
      const blocks = flattenFieldDefinitions(
        creating['galleries'].fieldDefinitions
      )[0];
      if (blocks === undefined) {
        throw new Error('No field to create');
      }

      await expectCoreError(
        core.destinations.createFieldDefinition({
          projectId: siteProjectId,
          id: creatingId,
          contractCollectionId: creating['galleries'].id,
          contractFieldDefinitionId: blocks.id,
        }),
        'PreconditionFailed',
        'so there is nothing to add the field'
      );
    });

    it('creates a required field whose Component comes with it, on the retry', async function () {
      const rooms = blockingContract.collections[0];
      const blocks = flattenFieldDefinitions(
        rooms?.fieldDefinitions ?? []
      ).find(({ slug }) => slug === 'blocks');
      const title = flattenFieldDefinitions(rooms?.fieldDefinitions ?? []).find(
        ({ slug }) => slug === 'title'
      );
      if (rooms === undefined || blocks === undefined || title === undefined) {
        throw new Error('No field to create');
      }
      await core.destinations.update({
        projectId: siteProjectId,
        id: blockingId,
        mapping: {
          collections: {
            [rooms.id]: {
              from: { collectionId: articles.id, where: [] },
              fields: {
                [title.id]: {
                  fill: 'field',
                  fieldDefinitionId: siteHeadline.id,
                },
              },
            },
          },
        },
      });
      const created = () =>
        core.destinations.createFieldDefinition({
          projectId: siteProjectId,
          id: blockingId,
          contractCollectionId: rooms.id,
          contractFieldDefinitionId: blocks.id,
        });

      // The Entries hold no Value for it, so the first call refuses, and the
      // Component it wrote for the field is recorded as this website's
      await expectCoreError(created(), 'Conflict', 'require entry resolutions');
      const teaser = await core.components.readBySlug({
        projectId: siteProjectId,
        slug: 'teaser',
      });
      expect(
        (
          await core.destinations.read({
            projectId: siteProjectId,
            id: blockingId,
          })
        ).createdFromTheme.componentIds
      ).toEqual([teaser.id]);

      const website = await core.destinations.createFieldDefinition({
        projectId: siteProjectId,
        id: blockingId,
        contractCollectionId: rooms.id,
        contractFieldDefinitionId: blocks.id,
        resolutions: {
          [golf]: { blocks: items(teaser.id, { heading: text('Golf') }) },
          [polo]: { blocks: items(teaser.id, { heading: text('Polo') }) },
        },
      });
      const collection = await core.collections.read({
        projectId: siteProjectId,
        id: articles.id,
      });
      const added = flattenFieldDefinitions(collection.fieldDefinitions).find(
        ({ slug }) => slug === 'blocks'
      );

      // The field lands on the retry and the Component is there once
      expect(website.mapping.collections[rooms.id]?.fields[blocks.id]).toEqual({
        fill: 'field',
        fieldDefinitionId: added?.id,
      });
      expect(added).toMatchObject({ ofComponents: [teaser.id] });
      expect(website.createdFromTheme.componentIds).toEqual([teaser.id]);
      expect(
        (
          await core.components.list({ projectId: siteProjectId, limit: 0 })
        ).list
          .filter((one) => one.slug === 'teaser')
          .map(({ id }) => id)
      ).toEqual([teaser.id]);
    });

    it('undoes the Component it wrote when the record of it does not land', async function () {
      const rooms = blockingContract.collections[0];
      const marks = flattenFieldDefinitions(rooms?.fieldDefinitions ?? []).find(
        ({ slug }) => slug === 'marks'
      );
      if (rooms === undefined || marks === undefined) {
        throw new Error('No field to create');
      }
      const blocking = async () =>
        core.destinations.read({ projectId: siteProjectId, id: blockingId });
      const before = await core.components.count({ projectId: siteProjectId });
      const recorded = (await blocking()).createdFromTheme.componentIds;
      // Lets every commit through but the next one of a Destination, which
      // is how the record of the Component does not land
      const commit = core.git.commit.bind(core.git);
      let failed = false;
      vi.spyOn(core.git, 'commit').mockImplementation(async (path, message) => {
        if (
          failed === false &&
          message.reference.objectType === 'destination'
        ) {
          failed = true;
          throw CoreError.internal('Simulated commit failure');
        }
        return commit(path, message);
      });
      onTestFinished(function () {
        vi.restoreAllMocks();
      });
      const added = async () =>
        core.destinations.createFieldDefinition({
          projectId: siteProjectId,
          id: blockingId,
          contractCollectionId: rooms.id,
          contractFieldDefinitionId: marks.id,
        });

      await expectCoreError(added(), 'Internal', 'Simulated commit failure');
      // The Component went with the record that did not land, so the call
      // made again writes it rather than asking for it to be renamed
      await expectCoreError(
        core.components.readBySlug({
          projectId: siteProjectId,
          slug: 'stamp',
        }),
        'NotFound',
        'stamp'
      );
      expect((await blocking()).createdFromTheme.componentIds).toEqual(
        recorded
      );

      vi.restoreAllMocks();
      const website = await added();
      const stamp = await core.components.readBySlug({
        projectId: siteProjectId,
        slug: 'stamp',
      });

      const own = flattenFieldDefinitions(
        (
          await core.collections.read({
            projectId: siteProjectId,
            id: articles.id,
          })
        ).fieldDefinitions
      ).find(({ slug }) => slug === 'marks');

      expect(website.mapping.collections[rooms.id]?.fields[marks.id]).toEqual({
        fill: 'field',
        fieldDefinitionId: own?.id,
      });
      expect(website.createdFromTheme.componentIds).toEqual([
        ...recorded,
        stamp.id,
      ]);
      expect(await core.components.count({ projectId: siteProjectId })).toEqual(
        before + 1
      );
    });

    it('needs the Value of a required field the Entries have nothing for', async function () {
      const vehicles = demandingContract.collections[0];
      if (vehicles === undefined) {
        throw new Error('No Collection in the Contract');
      }
      await core.destinations.update({
        projectId: siteProjectId,
        id: demandingId,
        mapping: {
          collections: {
            [vehicles.id]: {
              from: { collectionId: articles.id, where: [] },
              fields: {
                [demandedTitle.id]: {
                  fill: 'field',
                  fieldDefinitionId: siteHeadline.id,
                },
              },
            },
          },
        },
      });

      // The Mapping names the field nothing fills, which is what the editor
      // creates from the theme
      expect(
        await core.destinations.checkMapping({
          projectId: siteProjectId,
          id: demandingId,
          mapping: (
            await core.destinations.read({
              projectId: siteProjectId,
              id: demandingId,
            })
          ).mapping,
        })
      ).toMatchObject([
        {
          issue: 'field_not_mapped',
          contractFieldDefinitionId: demandedVin.id,
        },
      ]);
      const refused = await core.destinations
        .createFieldDefinition({
          projectId: siteProjectId,
          id: demandingId,
          contractCollectionId: vehicles.id,
          contractFieldDefinitionId: demandedVin.id,
        })
        .catch((error: unknown) => error);
      if (refused instanceof CoreError === false) {
        throw new Error('The field was added without a Value for it');
      }

      expect(refused.type).toEqual('Conflict');
      // Its cause names every Entry that needs the Value, the way a field
      // definition change does
      expect(
        (Array.isArray(refused.cause) ? refused.cause : []).map(
          (issue: { entryId: string }) => issue.entryId
        )
      ).toEqual(expect.arrayContaining([golf, polo]));

      const website = await core.destinations.createFieldDefinition({
        projectId: siteProjectId,
        id: demandingId,
        contractCollectionId: vehicles.id,
        contractFieldDefinitionId: demandedVin.id,
        resolutions: {
          [golf]: { vin: text('WVWZZZ1KZAW000001') },
          [polo]: { vin: text('WVWZZZ6RZAW000002') },
        },
      });

      expect(
        website.mapping.collections[vehicles.id]?.fields[demandedVin.id]
      ).toBeDefined();
      expect(
        await core.destinations.checkAll({
          projectId: siteProjectId,
          id: demandingId,
        })
      ).toEqual([]);
    });
  });
});

/**
 * A create from a theme claims a Collection slug, and a Component slug for
 * every Component it writes, so it refuses while a Collection or Component
 * of the Project does not read, before its first write.
 */
describe('a create from the theme beside an object that does not read', function () {
  const destroy: Array<() => Promise<void>> = [];
  let siteProjectId = '';
  let websiteId = '';
  let themeContract: Contract;
  let own: Collection;
  let ownComponentId = '';

  beforeAll(async function () {
    const themeProject = await createProject('Theme beside a broken object');
    destroy.push(themeProject.destroy);
    const card = await core.components.create({
      projectId: themeProject.id,
      name: { en: 'Card', de: 'Card' },
      slug: 'card',
      description: null,
      fieldDefinitions: [textField('caption')],
    });
    await createCollectionOf({
      projectId: themeProject.id,
      slug: { singular: 'shelf', plural: 'shelves' },
      fieldDefinitions: [textField('label'), dynamicField('parts', [card.id])],
    });
    await createCollectionOf({
      projectId: themeProject.id,
      slug: { singular: 'crate', plural: 'crates' },
      fieldDefinitions: [textField('label')],
    });
    await createCollectionOf({
      projectId: themeProject.id,
      slug: { singular: 'bin', plural: 'bins' },
      fieldDefinitions: [textField('label')],
    });
    themeContract = await core.contracts.export({
      projectId: themeProject.id,
      name: '@acme/beside-a-broken-object',
      version: '1.0.0',
      destinationType: 'website',
    });

    const siteProject = await createProject('A Project with a broken object');
    destroy.push(siteProject.destroy);
    siteProjectId = siteProject.id;
    own = await createCollectionOf({
      projectId: siteProjectId,
      slug: { singular: 'note', plural: 'notes' },
      fieldDefinitions: [textField('body')],
    });
    ownComponentId = (
      await core.components.create({
        projectId: siteProjectId,
        name: { en: 'Stamp', de: 'Stamp' },
        slug: 'stamp',
        description: null,
        fieldDefinitions: [textField('caption')],
      })
    ).id;
    websiteId = (
      await createWebsite({
        projectId: siteProjectId,
        name: 'broken.test',
        contract: themeContract,
      })
    ).website.id;
  });

  afterAll(async function () {
    for (const one of destroy) {
      await one();
    }
  });

  /** The Collection of the Contract under the plural slug given */
  function contractCollection(plural: string) {
    const found = themeContract.collections.find((one) => {
      return one.slug.plural === plural;
    });
    if (found === undefined) {
      throw new Error('No Collection in the Contract');
    }
    return found;
  }

  /** The field of the Contract's Collection under the slug given */
  function contractField(plural: string, slug: string) {
    const found = flattenFieldDefinitions(
      contractCollection(plural).fieldDefinitions
    ).find((one) => one.slug === slug);
    if (found === undefined) {
      throw new Error('No field in the Collection of the Contract');
    }
    return found;
  }

  /**
   * Commits the content given and resets to it, which is how the running
   * Core drops what it cached of the file
   */
  async function writeAndCommit(path: string, content: string) {
    const projectPath = core.util.pathTo.project(siteProjectId);
    await Fs.writeFile(path, content);
    await core.git.add(projectPath, [path]);
    await core.git.commit(projectPath, {
      method: 'update',
      reference: { objectType: 'project', id: siteProjectId },
    });
    await core.git.reset(projectPath, 'hard', 'HEAD');
  }

  /** Commits the file without its slug and answers what it held before */
  async function breakFile(path: string): Promise<string> {
    const asWritten = await Fs.readFile(path, 'utf8');
    const { slug: _, ...withoutTheSlug } = JSON.parse(asWritten) as Record<
      string,
      unknown
    >;
    await writeAndCommit(path, JSON.stringify(withoutTheSlug, null, 2));
    return asWritten;
  }

  /** The commit the Project stands on and what its working tree carries */
  async function treeOf() {
    const projectPath = core.util.pathTo.project(siteProjectId);
    return {
      head: await core.git.revParse(projectPath, 'HEAD'),
      files: (await core.git.status(projectPath)).files,
    };
  }

  it('refuses a Collection while a Collection of the Project does not read', async function () {
    const path = core.util.pathTo.collectionFile(siteProjectId, own.id);
    const asWritten = await breakFile(path);
    const before = await treeOf();

    try {
      await expectCoreError(
        core.destinations.createCollection({
          projectId: siteProjectId,
          id: websiteId,
          contractCollectionId: contractCollection('crates').id,
        }),
        'PreconditionFailed',
        `"${own.id}"`,
        'unreadable_objects'
      );

      // Nothing is written then: no commit of its own, no change left
      // behind and no Collection recorded as created from the theme
      expect(await treeOf()).toEqual(before);
      expect(
        (
          await core.destinations.read({
            projectId: siteProjectId,
            id: websiteId,
          })
        ).createdFromTheme.collectionIds
      ).toEqual([]);
    } finally {
      await writeAndCommit(path, asWritten);
    }

    // Once the file reads again the same call goes through
    const website = await core.destinations.createCollection({
      projectId: siteProjectId,
      id: websiteId,
      contractCollectionId: contractCollection('crates').id,
    });

    expect(website.createdFromTheme.collectionIds).toHaveLength(1);
  });

  it('refuses a Collection whose Component it writes while a Component does not read', async function () {
    const path = core.util.pathTo.componentFile(siteProjectId, ownComponentId);
    const asWritten = await breakFile(path);
    const before = await treeOf();

    try {
      // The Collection of the theme needs the theme's own Component, so
      // the create claims a Component slug as well as a Collection one
      await expectCoreError(
        core.destinations.createCollection({
          projectId: siteProjectId,
          id: websiteId,
          contractCollectionId: contractCollection('shelves').id,
        }),
        'PreconditionFailed',
        `"${ownComponentId}"`,
        'unreadable_objects'
      );

      expect(await treeOf()).toEqual(before);
      await expectCoreError(
        core.components.readBySlug({ projectId: siteProjectId, slug: 'card' }),
        'NotFound',
        'card'
      );
      // A Collection of the theme needing no Component claims no Component
      // slug, so the Component that does not read stops nothing
      await expect(
        core.destinations.createCollection({
          projectId: siteProjectId,
          id: websiteId,
          contractCollectionId: contractCollection('bins').id,
        })
      ).resolves.toMatchObject({ id: websiteId });
    } finally {
      await writeAndCommit(path, asWritten);
    }
  });

  it('names both kinds in one refusal when a Collection and a Component do not read', async function () {
    const collectionPath = core.util.pathTo.collectionFile(
      siteProjectId,
      own.id
    );
    const componentPath = core.util.pathTo.componentFile(
      siteProjectId,
      ownComponentId
    );
    const collectionAsWritten = await breakFile(collectionPath);
    const componentAsWritten = await breakFile(componentPath);
    const before = await treeOf();

    try {
      // One refusal rather than the Collection's alone, because the create
      // claims a slug of each kind before it writes either
      const refused = await core.destinations
        .createCollection({
          projectId: siteProjectId,
          id: websiteId,
          contractCollectionId: contractCollection('shelves').id,
        })
        .catch((error: unknown) => error);

      expect(refused).toBeInstanceOf(CoreError);
      assert(refused instanceof CoreError);
      expect(refused.type).toEqual('PreconditionFailed');
      expect(refused.reason).toEqual('unreadable_objects');
      expect(refused.message).toContain(own.id);
      expect(refused.message).toContain(ownComponentId);
      expect(await treeOf()).toEqual(before);
    } finally {
      await writeAndCommit(collectionPath, collectionAsWritten);
      await writeAndCommit(componentPath, componentAsWritten);
    }
  });

  it('refuses a field whose Component it writes while a Component does not read', async function () {
    const shelves = contractCollection('shelves');
    await core.destinations.update({
      projectId: siteProjectId,
      id: websiteId,
      mapping: {
        collections: {
          [shelves.id]: {
            from: { collectionId: own.id, where: [] },
            fields: {},
          },
        },
      },
    });
    const path = core.util.pathTo.componentFile(siteProjectId, ownComponentId);
    const asWritten = await breakFile(path);
    const before = await treeOf();

    try {
      await expectCoreError(
        core.destinations.createFieldDefinition({
          projectId: siteProjectId,
          id: websiteId,
          contractCollectionId: shelves.id,
          contractFieldDefinitionId: contractField('shelves', 'parts').id,
        }),
        'PreconditionFailed',
        `"${ownComponentId}"`,
        'unreadable_objects'
      );

      // Its first write is that Component, so nothing is written then
      expect(await treeOf()).toEqual(before);
      expect(
        flattenFieldDefinitions(
          (
            await core.collections.read({
              projectId: siteProjectId,
              id: own.id,
            })
          ).fieldDefinitions
        ).map(({ slug }) => slug)
      ).not.toContain('parts');
    } finally {
      await writeAndCommit(path, asWritten);
    }
  });
});
