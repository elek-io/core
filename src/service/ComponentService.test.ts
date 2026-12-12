import Fs from 'fs-extra';
import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';
import ElekIoCore from '../index.node.js';
import { CoreError } from '../util/shared.js';
import core, {
  type ComponentValue,
  type DirectStringValue,
  type Project,
  uuid,
} from '../test/setup.js';
import {
  createProject,
  expectCoreError,
  titleFieldDefinition,
  titleValue,
} from '../test/util.js';

describe('ComponentService', function () {
  let project: Project & { destroy: () => Promise<void> };

  beforeAll(async function () {
    project = await createProject('ComponentService Test');
  });

  afterAll(async function () {
    await project.destroy();
  });

  it('should be able to create, read, update, list, count, and delete Components', async function () {
    // Create a Component
    const heroComponent = await core.components.create({
      projectId: project.id,
      name: { en: 'Hero', de: 'Hero' },
      slug: 'hero',
      description: { en: 'A hero section', de: 'A hero section' },
      fieldDefinitions: [
        {
          id: uuid(),
          slug: 'title',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Title', de: 'Title' },
          description: null,
          defaultValue: null,
          isRequired: true,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
        {
          id: uuid(),
          slug: 'subtitle',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Subtitle', de: 'Subtitle' },
          description: null,
          defaultValue: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
      ],
    });

    expect(heroComponent.id).to.be.a('string');
    expect(heroComponent.slug).to.equal('hero');
    expect(heroComponent.objectType).to.equal('component');

    // Read the Component
    const readComponent = await core.components.read({
      projectId: project.id,
      id: heroComponent.id,
    });
    expect(readComponent.slug).to.equal('hero');

    // Read by slug
    const readBySlug = await core.components.readBySlug({
      projectId: project.id,
      slug: 'hero',
    });
    expect(readBySlug.id).to.equal(heroComponent.id);

    // Read by slug with a key the call does not know, which the slug index
    // used to answer anyway. TypeScript does not check a key in a spread
    const misspelled = { commitHsh: 'abc' };
    const reading = core.components.readBySlug({
      projectId: project.id,
      slug: 'hero',
      ...misspelled,
    });
    await expect(reading).rejects.toMatchObject({ type: 'BadRequest' });
    await expect(reading).rejects.toThrow('commitHsh');

    // Count
    const count = await core.components.count({ projectId: project.id });
    expect(count).to.equal(1);

    // List
    const listed = await core.components.list({ projectId: project.id });
    expect(listed.total).to.equal(1);
    expect(listed.list[0]!.id).to.equal(heroComponent.id);

    // Update the Component (rename a field slug)
    const titleFieldId = heroComponent.fieldDefinitions[0]!.id;
    const subtitleFieldId = heroComponent.fieldDefinitions[1]!.id;
    const updatedComponent = await core.components.update({
      projectId: project.id,
      id: heroComponent.id,
      name: { en: 'Hero Section', de: 'Hero Section' },
      slug: 'hero',
      description: {
        en: 'An updated hero section',
        de: 'An updated hero section',
      },
      fieldDefinitions: [
        {
          id: titleFieldId,
          slug: 'heading', // renamed from 'title'
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Heading', de: 'Heading' },
          description: null,
          defaultValue: null,
          isRequired: true,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
        {
          id: subtitleFieldId,
          slug: 'subtitle',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Subtitle', de: 'Subtitle' },
          description: null,
          defaultValue: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
      ],
    });
    expect(updatedComponent.name.en).to.equal('Hero Section');
    expect(updatedComponent.fieldDefinitions[0]!.slug).to.equal('heading');

    // Create a second Component to test delete protection
    const cardComponent = await core.components.create({
      projectId: project.id,
      name: { en: 'Card', de: 'Card' },
      slug: 'card',
      description: null,
      fieldDefinitions: [
        {
          id: uuid(),
          slug: 'label',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Label', de: 'Label' },
          description: null,
          defaultValue: null,
          isRequired: true,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
      ],
    });

    // Create a Collection with a dynamic field referencing the hero component
    const pagesTitleFieldId = uuid();
    const pagesCollection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Page', de: 'Page' },
        plural: { en: 'Pages', de: 'Pages' },
      },
      description: {
        en: 'Pages with dynamic blocks',
        de: 'Pages with dynamic blocks',
      },
      slug: { singular: 'page', plural: 'pages' },
      entryTitleFieldDefinitionId: pagesTitleFieldId,
      fieldDefinitions: [
        titleFieldDefinition(pagesTitleFieldId),
        {
          id: uuid(),
          slug: 'blocks',
          valueType: 'component',
          fieldType: 'dynamic',
          label: { en: 'Blocks', de: 'Blocks' },
          description: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          ofComponents: [heroComponent.id],
          min: null,
          max: null,
        },
      ],
    });

    // Create an Entry with component data
    const entry = await core.entries.create({
      projectId: project.id,
      collectionId: pagesCollection.id,
      values: {
        ...titleValue(),
        blocks: {
          objectType: 'value',
          valueType: 'component',
          content: [
            {
              id: uuid(),
              componentId: heroComponent.id,
              values: {
                heading: {
                  objectType: 'value',
                  valueType: 'string',
                  content: { en: 'Welcome', de: 'Welcome' },
                },
                subtitle: {
                  objectType: 'value',
                  valueType: 'string',
                  content: { en: null, de: null },
                },
              },
            },
          ],
        },
      },
    });
    expect(entry.id).to.be.a('string');

    // Delete protection: hero component is referenced by the collection
    await expect(
      core.components.delete({
        projectId: project.id,
        id: heroComponent.id,
      })
    ).rejects.toThrow();

    // Card component is not referenced, should delete fine
    await core.components.delete({
      projectId: project.id,
      id: cardComponent.id,
    });
    const countAfterDelete = await core.components.count({
      projectId: project.id,
    });
    expect(countAfterDelete).to.equal(1);

    // History
    const history = await core.components.history({
      projectId: project.id,
      id: heroComponent.id,
    });
    expect(history.length).to.be.greaterThan(0);

    // Clean up
    await core.entries.delete({
      projectId: project.id,
      collectionId: pagesCollection.id,
      id: entry.id,
    });
    await core.collections.delete({
      projectId: project.id,
      id: pagesCollection.id,
    });
    await core.components.delete({
      projectId: project.id,
      id: heroComponent.id,
    });
  });

  it('should detect circular component references', async function () {
    const compA = await core.components.create({
      projectId: project.id,
      name: { en: 'Component A', de: 'Component A' },
      slug: 'comp-a',
      description: null,
      fieldDefinitions: [
        {
          id: uuid(),
          slug: 'label',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Label', de: 'Label' },
          description: null,
          defaultValue: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
      ],
    });

    // Create Component B that references A - this is fine
    const compB = await core.components.create({
      projectId: project.id,
      name: { en: 'Component B', de: 'Component B' },
      slug: 'comp-b',
      description: null,
      fieldDefinitions: [
        {
          id: uuid(),
          slug: 'nested-a',
          valueType: 'component',
          fieldType: 'dynamic',
          label: { en: 'Nested A', de: 'Nested A' },
          description: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          ofComponents: [compA.id],
          min: null,
          max: null,
        },
      ],
    });

    // Now try to update A to reference B - creating a cycle A->B->A
    await expect(
      core.components.update({
        projectId: project.id,
        id: compA.id,
        name: { en: 'Component A', de: 'Component A' },
        slug: 'comp-a',
        description: null,
        fieldDefinitions: [
          {
            id: uuid(),
            slug: 'nested-b',
            valueType: 'component',
            fieldType: 'dynamic',
            label: { en: 'Nested B', de: 'Nested B' },
            description: null,
            isRequired: false,
            isDisabled: false,
            isUnique: false,
            inputWidth: '12',
            ofComponents: [compB.id],
            min: null,
            max: null,
          },
        ],
      })
    ).rejects.toThrow();

    // Clean up
    await core.components.delete({ projectId: project.id, id: compB.id });
    await core.components.delete({ projectId: project.id, id: compA.id });
  });

  it('should allow an unconstrained dynamic field', async function () {
    // An empty ofComponents means "any Component", which the schema builder
    // answers with one permissive item schema and never recurses into. It
    // declares no edge, so it can be part of no cycle.
    //
    // Its own Project, because a Component holding such a field counts as
    // referencing every other one, which protects them all from deletion.
    const ownProject = await createProject('Unconstrained Dynamic Field Test');
    const unconstrained = (slugSuffix: string) => ({
      id: uuid(),
      slug: `blocks-${slugSuffix}`,
      valueType: 'component' as const,
      fieldType: 'dynamic' as const,
      label: { en: 'Blocks', de: 'Blocks' },
      description: null,
      isRequired: false,
      isDisabled: false,
      isUnique: false as const,
      inputWidth: '12' as const,
      ofComponents: [],
      min: null,
      max: null,
    });

    try {
      const first = await core.components.create({
        projectId: ownProject.id,
        name: { en: 'Any One', de: 'Any One' },
        slug: 'any-one',
        description: null,
        fieldDefinitions: [unconstrained('one')],
      });

      // Updating it walked every Component in the Project, its own id
      // included, and reported the Component as its own cycle
      await expect(
        core.components.update({
          projectId: ownProject.id,
          id: first.id,
          name: { en: 'Any One', de: 'Any One' },
          slug: 'any-one',
          description: null,
          fieldDefinitions: [unconstrained('one')],
        })
      ).resolves.toMatchObject({ id: first.id });

      // And creating a second one reached the first twice on the same walk
      await expect(
        core.components.create({
          projectId: ownProject.id,
          name: { en: 'Any Two', de: 'Any Two' },
          slug: 'any-two',
          description: null,
          fieldDefinitions: [unconstrained('two')],
        })
      ).resolves.toMatchObject({ slug: 'any-two' });
    } finally {
      await ownProject.destroy();
    }
  });

  it('should reject duplicate component slugs', async function () {
    const comp = await core.components.create({
      projectId: project.id,
      name: { en: 'Unique', de: 'Unique' },
      slug: 'unique-slug',
      description: null,
      fieldDefinitions: [],
    });

    await expect(
      core.components.create({
        projectId: project.id,
        name: { en: 'Duplicate', de: 'Duplicate' },
        slug: 'unique-slug',
        description: null,
        fieldDefinitions: [],
      })
    ).rejects.toMatchObject({
      type: 'Conflict',
      // Every holder by id, never the slug the caller sent, which the
      // service boundary would log. See contributing/logging.md
      cause: [comp.id],
      message: expect.not.stringContaining('unique-slug') as string,
    });

    await core.components.delete({ projectId: project.id, id: comp.id });
  });

  it('rejects a slug that is not canonical already', async function () {
    // The slug a Component is stored and checked under is the one that was
    // sent, so the schema takes no string a slugifier would still change
    await expect(
      core.components.create({
        projectId: project.id,
        name: { en: 'Loud', de: 'Loud' },
        slug: 'Not A Slug',
        description: null,
        fieldDefinitions: [],
      })
    ).rejects.toMatchObject({ type: 'BadRequest' });
  });

  it('should cascade slug renames through entry data for nested components', async function () {
    // Create inner component with a field we'll rename
    const innerFieldId = uuid();
    const innerComponent = await core.components.create({
      projectId: project.id,
      name: { en: 'Inner', de: 'Inner' },
      slug: 'inner',
      description: null,
      fieldDefinitions: [
        {
          id: innerFieldId,
          slug: 'old-name',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Name', de: 'Name' },
          description: null,
          defaultValue: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
      ],
    });

    // Create outer component that references inner
    const outerComponent = await core.components.create({
      projectId: project.id,
      name: { en: 'Outer', de: 'Outer' },
      slug: 'outer',
      description: null,
      fieldDefinitions: [
        {
          id: uuid(),
          slug: 'nested',
          valueType: 'component',
          fieldType: 'dynamic',
          label: { en: 'Nested', de: 'Nested' },
          description: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          ofComponents: [innerComponent.id],
          min: null,
          max: null,
        },
      ],
    });

    // Create collection with dynamic field -> outer component
    const blockPageTitleFieldId = uuid();
    const collection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Block Page', de: 'Block Page' },
        plural: { en: 'Block Pages', de: 'Block Pages' },
      },
      description: {
        en: 'Pages with nested blocks',
        de: 'Pages with nested blocks',
      },
      slug: { singular: 'block-page', plural: 'block-pages' },
      entryTitleFieldDefinitionId: blockPageTitleFieldId,
      fieldDefinitions: [
        titleFieldDefinition(blockPageTitleFieldId),
        {
          id: uuid(),
          slug: 'sections',
          valueType: 'component',
          fieldType: 'dynamic',
          label: { en: 'Sections', de: 'Sections' },
          description: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          ofComponents: [outerComponent.id],
          min: null,
          max: null,
        },
      ],
    });

    // Create entry with nested component data
    const entry = await core.entries.create({
      projectId: project.id,
      collectionId: collection.id,
      values: {
        ...titleValue(),
        sections: {
          objectType: 'value',
          valueType: 'component',
          content: [
            {
              id: uuid(),
              componentId: outerComponent.id,
              values: {
                nested: {
                  objectType: 'value',
                  valueType: 'component',
                  content: [
                    {
                      id: uuid(),
                      componentId: innerComponent.id,
                      values: {
                        'old-name': {
                          objectType: 'value',
                          valueType: 'string',
                          content: { en: 'Hello', de: 'Hello' },
                        },
                      },
                    },
                  ],
                },
              },
            },
          ],
        },
      },
    });

    // Rename inner component's field slug from 'old-name' to 'new-name'
    await core.components.update({
      projectId: project.id,
      id: innerComponent.id,
      name: { en: 'Inner', de: 'Inner' },
      slug: 'inner',
      description: null,
      fieldDefinitions: [
        {
          id: innerFieldId,
          slug: 'new-name', // renamed
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Name', de: 'Name' },
          description: null,
          defaultValue: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
      ],
    });

    // Read the entry back and verify the slug was cascaded
    const updatedEntry = await core.entries.read({
      projectId: project.id,
      collectionId: collection.id,
      id: entry.id,
    });

    const sections = updatedEntry.values['sections'] as ComponentValue;
    expect(sections).toBeDefined();
    const outerContent = sections.content[0]!;
    const innerContent = (outerContent.values['nested'] as ComponentValue)
      .content[0]!;

    // The old key should be gone, the new key should exist
    expect(innerContent.values['old-name']).toBeUndefined();
    expect(innerContent.values['new-name']).toBeDefined();
    expect(
      (innerContent.values['new-name'] as DirectStringValue).content.en
    ).to.equal('Hello');

    // Clean up
    await core.entries.delete({
      projectId: project.id,
      collectionId: collection.id,
      id: entry.id,
    });
    await core.collections.delete({
      projectId: project.id,
      id: collection.id,
    });
    await core.components.delete({
      projectId: project.id,
      id: outerComponent.id,
    });
    await core.components.delete({
      projectId: project.id,
      id: innerComponent.id,
    });
  });

  it('should validate entries with nested component references', async function () {
    // Create Component B (simple)
    const compB = await core.components.create({
      projectId: project.id,
      name: { en: 'Comp B', de: 'Comp B' },
      slug: 'comp-b-nested',
      description: null,
      fieldDefinitions: [
        {
          id: uuid(),
          slug: 'item-count',
          valueType: 'number',
          fieldType: 'number',
          label: { en: 'Count', de: 'Count' },
          description: null,
          defaultValue: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
      ],
    });

    // Create Component A with dynamic field -> B
    const compA = await core.components.create({
      projectId: project.id,
      name: { en: 'Comp A', de: 'Comp A' },
      slug: 'comp-a-nested',
      description: null,
      fieldDefinitions: [
        {
          id: uuid(),
          slug: 'title',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Title', de: 'Title' },
          description: null,
          defaultValue: null,
          isRequired: true,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
        {
          id: uuid(),
          slug: 'children',
          valueType: 'component',
          fieldType: 'dynamic',
          label: { en: 'Children', de: 'Children' },
          description: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          ofComponents: [compB.id],
          min: null,
          max: null,
        },
      ],
    });

    // Collection with dynamic field -> A
    const nestedPageTitleFieldId = uuid();
    const collection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Nested Page', de: 'Nested Page' },
        plural: { en: 'Nested Pages', de: 'Nested Pages' },
      },
      description: {
        en: 'Testing nested components',
        de: 'Testing nested components',
      },
      slug: { singular: 'nested-page', plural: 'nested-pages' },
      entryTitleFieldDefinitionId: nestedPageTitleFieldId,
      fieldDefinitions: [
        titleFieldDefinition(nestedPageTitleFieldId),
        {
          id: uuid(),
          slug: 'blocks',
          valueType: 'component',
          fieldType: 'dynamic',
          label: { en: 'Blocks', de: 'Blocks' },
          description: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          ofComponents: [compA.id],
          min: null,
          max: null,
        },
      ],
    });

    // Create entry with nested component data (A containing B)
    const entry = await core.entries.create({
      projectId: project.id,
      collectionId: collection.id,
      values: {
        ...titleValue(),
        blocks: {
          objectType: 'value',
          valueType: 'component',
          content: [
            {
              id: uuid(),
              componentId: compA.id,
              values: {
                title: {
                  objectType: 'value',
                  valueType: 'string',
                  content: { en: 'Hello', de: 'Hello' },
                },
                children: {
                  objectType: 'value',
                  valueType: 'component',
                  content: [
                    {
                      id: uuid(),
                      componentId: compB.id,
                      values: {
                        'item-count': {
                          objectType: 'value',
                          valueType: 'number',
                          content: { en: 42, de: 42 },
                        },
                      },
                    },
                  ],
                },
              },
            },
          ],
        },
      },
    });
    expect(entry.id).to.be.a('string');

    // Read back to verify
    const readEntry = await core.entries.read({
      projectId: project.id,
      collectionId: collection.id,
      id: entry.id,
    });
    expect(readEntry.id).to.equal(entry.id);

    // Clean up
    await core.entries.delete({
      projectId: project.id,
      collectionId: collection.id,
      id: entry.id,
    });
    await core.collections.delete({
      projectId: project.id,
      id: collection.id,
    });
    await core.components.delete({ projectId: project.id, id: compA.id });
    await core.components.delete({ projectId: project.id, id: compB.id });
  });
});

describe('ComponentService - read at a commit', function () {
  let project: Project & { destroy: () => Promise<void> };

  beforeAll(async function () {
    project = await createProject('ComponentService Commit Test');
  });

  afterAll(async function () {
    await project.destroy();
  });

  it('reads the historical version of a Component at a given commit hash', async function () {
    const component = await core.components.create({
      projectId: project.id,
      name: { en: 'Orig', de: 'Orig' },
      slug: 'historic',
      description: { en: 'Original', de: 'Original' },
      fieldDefinitions: [
        {
          id: uuid(),
          slug: 'title',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Title', de: 'Title' },
          description: null,
          defaultValue: null,
          isRequired: true,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
      ],
    });

    const historyAfterCreate = await core.components.history({
      projectId: project.id,
      id: component.id,
    });
    const creationHash =
      historyAfterCreate[historyAfterCreate.length - 1]!.hash;

    // A metadata-only update (name), no field definition changes.
    await core.components.update({
      projectId: project.id,
      id: component.id,
      name: { en: 'Changed', de: 'Changed' },
      slug: 'historic',
      description: { en: 'Original', de: 'Original' },
      fieldDefinitions: component.fieldDefinitions,
    });

    const historical = await core.components.read({
      projectId: project.id,
      id: component.id,
      commitHash: creationHash,
    });
    expect(historical.name.en).to.equal('Orig');

    const current = await core.components.read({
      projectId: project.id,
      id: component.id,
    });
    expect(current.name.en).to.equal('Changed');

    await core.components.delete({ projectId: project.id, id: component.id });
  });
});

describe('ComponentService - update slug conflict', function () {
  let project: Project & { destroy: () => Promise<void> };

  beforeAll(async function () {
    project = await createProject('ComponentService Slug Conflict Test');
  });

  afterAll(async function () {
    await project.destroy();
  });

  const textComponent = (slug: string) => ({
    projectId: project.id,
    name: { en: slug, de: slug },
    slug,
    description: { en: slug, de: slug },
    fieldDefinitions: [
      {
        id: uuid(),
        slug: 'title',
        valueType: 'string' as const,
        fieldType: 'text' as const,
        label: { en: 'Title', de: 'Title' },
        description: null,
        defaultValue: null,
        isRequired: true,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12' as const,
        min: null,
        max: null,
      },
    ],
  });

  it('rejects updating a Component slug to one already used by another Component', async function () {
    const alpha = await core.components.create(textComponent('alpha'));
    const beta = await core.components.create(textComponent('beta'));

    await expect(
      core.components.update({
        projectId: project.id,
        id: beta.id,
        name: beta.name,
        slug: 'alpha', // conflicts with the alpha component
        description: beta.description,
        fieldDefinitions: beta.fieldDefinitions,
      })
    ).rejects.toMatchObject({
      type: 'Conflict',
      cause: [alpha.id],
      message: expect.stringContaining('already in use') as string,
    });

    await core.components.delete({ projectId: project.id, id: alpha.id });
    await core.components.delete({ projectId: project.id, id: beta.id });
  });
});

describe('ComponentService - cascade over a nested dynamic field', function () {
  let project: Project & { destroy: () => Promise<void> };
  let subComponentId: string;
  let quoteComponentId: string;
  let collectionId: string;
  let entryId: string;
  let nestedFieldId: string;
  let bodyFieldId: string;

  const nestedField = (max: number | null) => ({
    id: nestedFieldId,
    slug: 'nested',
    valueType: 'component' as const,
    fieldType: 'dynamic' as const,
    label: { en: 'Nested', de: 'Verschachtelt' },
    description: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false as const,
    inputWidth: '12' as const,
    ofComponents: [subComponentId],
    min: null,
    max,
  });

  const bodyField = () => ({
    id: bodyFieldId,
    slug: 'body',
    valueType: 'string' as const,
    fieldType: 'text' as const,
    label: { en: 'Body', de: 'Text' },
    description: null,
    defaultValue: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12' as const,
    min: null,
    max: null,
  });

  beforeAll(async function () {
    project = await createProject('ComponentService Nested Cascade Test');

    const sub = await core.components.create({
      projectId: project.id,
      name: { en: 'Sub', de: 'Sub' },
      slug: 'sub',
      description: null,
      fieldDefinitions: [
        {
          id: uuid(),
          slug: 'caption',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Caption', de: 'Beschriftung' },
          description: null,
          defaultValue: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
      ],
    });
    subComponentId = sub.id;

    bodyFieldId = uuid();
    nestedFieldId = uuid();
    const quote = await core.components.create({
      projectId: project.id,
      name: { en: 'Quote', de: 'Zitat' },
      slug: 'quote',
      description: null,
      fieldDefinitions: [bodyField(), nestedField(null)],
    });
    quoteComponentId = quote.id;

    const articleTitleFieldId = uuid();
    const collection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Article', de: 'Artikel' },
        plural: { en: 'Articles', de: 'Artikel' },
      },
      description: { en: 'Articles', de: 'Artikel' },
      slug: { singular: 'article', plural: 'articles' },
      entryTitleFieldDefinitionId: articleTitleFieldId,
      fieldDefinitions: [
        titleFieldDefinition(articleTitleFieldId),
        {
          id: uuid(),
          slug: 'blocks',
          valueType: 'component',
          fieldType: 'dynamic',
          label: { en: 'Blocks', de: 'Blocks' },
          description: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          ofComponents: [quoteComponentId],
          min: null,
          max: null,
        },
      ],
    });
    collectionId = collection.id;

    const entry = await core.entries.create({
      projectId: project.id,
      collectionId,
      values: {
        ...titleValue(),
        blocks: {
          objectType: 'value',
          valueType: 'component',
          content: [
            {
              id: uuid(),
              componentId: quoteComponentId,
              values: {
                body: {
                  objectType: 'value',
                  valueType: 'string',
                  content: { en: 'Quoted', de: 'Zitiert' },
                },
                nested: {
                  objectType: 'value',
                  valueType: 'component',
                  content: [
                    {
                      id: uuid(),
                      componentId: subComponentId,
                      values: {
                        caption: {
                          objectType: 'value',
                          valueType: 'string',
                          content: { en: 'Sub', de: 'Sub' },
                        },
                      },
                    },
                  ],
                },
              },
            },
          ],
        },
      },
    });
    entryId = entry.id;
  });

  afterAll(async function () {
    await project.destroy();
  });

  it('revalidates an updated nested dynamic field against its Components', async function () {
    // Changing any property marks the field updated, which re-validates
    // every existing item against the new schema. A component field needs
    // a resolver to build that schema, and without one the cascade ends as
    // Internal rather than doing what docs/schema-changes.md promises.
    await expect(
      core.components.update({
        projectId: project.id,
        id: quoteComponentId,
        name: { en: 'Quote', de: 'Zitat' },
        slug: 'quote',
        description: null,
        fieldDefinitions: [bodyField(), nestedField(5)],
      })
    ).resolves.toMatchObject({ id: quoteComponentId });

    const entry = await core.entries.read({
      projectId: project.id,
      collectionId,
      id: entryId,
    });
    const blocks = entry.values['blocks'];
    assert(blocks?.valueType === 'component');
    expect(blocks.content).toHaveLength(1);
  });
});

describe('ComponentService - update entry resolutions', function () {
  let project: Project & { destroy: () => Promise<void> };
  let heroId: string;
  let collectionId: string;
  let entryId: string;
  let itemId: string;

  // Adds a new REQUIRED field with no default to the hero Component, which
  // cannot be auto-resolved for the existing entry's component item.
  const heroWithRequiredSubtitle = () => ({
    projectId: project.id,
    id: heroId,
    name: { en: 'Hero', de: 'Hero' },
    slug: 'hero',
    description: { en: 'Hero', de: 'Hero' },
    fieldDefinitions: [
      {
        id: titleFieldId,
        slug: 'title',
        valueType: 'string' as const,
        fieldType: 'text' as const,
        label: { en: 'Title', de: 'Title' },
        description: null,
        defaultValue: null,
        isRequired: true,
        isDisabled: false,
        isUnique: false,
        inputWidth: '12' as const,
        min: null,
        max: null,
      },
      {
        id: uuid(),
        slug: 'subtitle',
        valueType: 'string' as const,
        fieldType: 'text' as const,
        label: { en: 'Subtitle', de: 'Subtitle' },
        description: null,
        defaultValue: null,
        isRequired: true, // new required field, no default -> missing_required issue
        isDisabled: false,
        isUnique: false,
        inputWidth: '12' as const,
        min: null,
        max: null,
      },
    ],
  });

  let titleFieldId: string;

  beforeAll(async function () {
    project = await createProject('ComponentService Resolutions Test');

    titleFieldId = uuid();
    const hero = await core.components.create({
      projectId: project.id,
      name: { en: 'Hero', de: 'Hero' },
      slug: 'hero',
      description: { en: 'Hero', de: 'Hero' },
      fieldDefinitions: [
        {
          id: titleFieldId,
          slug: 'title',
          valueType: 'string',
          fieldType: 'text',
          label: { en: 'Title', de: 'Title' },
          description: null,
          defaultValue: null,
          isRequired: true,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          min: null,
          max: null,
        },
      ],
    });
    heroId = hero.id;

    const pageTitleFieldId = uuid();
    const collection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Page', de: 'Page' },
        plural: { en: 'Pages', de: 'Pages' },
      },
      description: { en: 'Pages', de: 'Pages' },
      slug: { singular: 'page', plural: 'pages' },
      entryTitleFieldDefinitionId: pageTitleFieldId,
      fieldDefinitions: [
        titleFieldDefinition(pageTitleFieldId),
        {
          id: uuid(),
          slug: 'blocks',
          valueType: 'component',
          fieldType: 'dynamic',
          label: { en: 'Blocks', de: 'Blocks' },
          description: null,
          isRequired: false,
          isDisabled: false,
          isUnique: false,
          inputWidth: '12',
          ofComponents: [heroId],
          min: null,
          max: null,
        },
      ],
    });
    collectionId = collection.id;

    itemId = uuid();
    const entry = await core.entries.create({
      projectId: project.id,
      collectionId,
      values: {
        ...titleValue(),
        blocks: {
          objectType: 'value',
          valueType: 'component',
          content: [
            {
              id: itemId,
              componentId: heroId,
              values: {
                title: {
                  objectType: 'value',
                  valueType: 'string',
                  content: { en: 'Welcome', de: 'Welcome' },
                },
              },
            },
          ],
        },
      },
    });
    entryId = entry.id;
  });

  afterAll(async function () {
    await project.destroy();
  });

  it('throws a conflict when field changes need unresolved entry resolutions', async function () {
    await expect(
      core.components.update(heroWithRequiredSubtitle())
    ).rejects.toThrow(/require entry resolutions/);
  });

  it('rejects a resolution value that fails the new field schema', async function () {
    await expect(
      core.components.update({
        ...heroWithRequiredSubtitle(),
        resolutions: {
          // Generically a valid Value, but the wrong valueType for a string field.
          [entryId]: {
            [itemId]: {
              subtitle: {
                objectType: 'value',
                valueType: 'number',
                content: { en: 1, de: 1 },
              },
            },
          },
        },
      })
    ).rejects.toThrow(/Resolution validation failed/);
  });

  it('rejects a resolution naming a field the new definitions do not declare', async function () {
    // A stale slug used to be written into the Entry with no validation at
    // all, so it has to be caught at the boundary and leave every Entry
    // untouched
    const before = await core.entries.read({
      projectId: project.id,
      collectionId,
      id: entryId,
    });

    await expect(
      core.components.update({
        ...heroWithRequiredSubtitle(),
        resolutions: {
          [entryId]: {
            [itemId]: {
              subtitle: {
                objectType: 'value',
                valueType: 'string',
                content: { en: 'Sub', de: 'Sub' },
              },
              'gone-away': {
                objectType: 'value',
                valueType: 'string',
                content: { en: 'Stale', de: 'Stale' },
              },
            },
          },
        },
      })
    ).rejects.toMatchObject({ type: 'BadRequest' });

    const after = await core.entries.read({
      projectId: project.id,
      collectionId,
      id: entryId,
    });
    expect(after.values).toEqual(before.values);
  });
});

describe('ComponentService - a Component that does not read', function () {
  let project: Project & { destroy: () => Promise<void> };

  beforeAll(async function () {
    project = await createProject('ComponentService Unreadable Test');
  });

  afterAll(async function () {
    await project.destroy();
  });

  /** A Component under the slug given, with one text field */
  async function componentNamed(on: ElekIoCore, slug: string) {
    return on.components.create({
      projectId: project.id,
      name: { en: slug, de: slug },
      slug,
      description: null,
      fieldDefinitions: [titleFieldDefinition(uuid())],
    });
  }

  /** A Collection under the slugs given, with one text field */
  async function collectionNamed(
    on: ElekIoCore,
    slug: { singular: string; plural: string }
  ) {
    const fieldDefinitionId = uuid();
    return on.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: slug.singular, de: slug.singular },
        plural: { en: slug.plural, de: slug.plural },
      },
      slug,
      description: { en: slug.plural, de: slug.plural },
      entryTitleFieldDefinitionId: fieldDefinitionId,
      fieldDefinitions: [titleFieldDefinition(fieldDefinitionId)],
    });
  }

  it('refuses a write that claims a slug while a Component of the Project does not read', async function () {
    const unreadable = await componentNamed(core, 'older-component');
    const other = await componentNamed(core, 'readable-component');
    const filePath = core.util.pathTo.componentFile(project.id, unreadable.id);
    const asWritten = await Fs.readFile(filePath, 'utf8');
    const { slug: _, ...withoutTheSlug } = JSON.parse(asWritten) as Record<
      string,
      unknown
    >;
    await Fs.writeFile(filePath, JSON.stringify(withoutTheSlug, null, 2));

    // A Core of its own, because the one that wrote the file still holds it
    const reader = new ElekIoCore({ log: { level: 'debug' } });
    try {
      // A read, a list and a delete claim no slug either, so the Project
      // stays open to the repair rather than closing around it
      await expect(
        reader.components.read({ projectId: project.id, id: other.id })
      ).resolves.toMatchObject({ id: other.id });
      const listed = await reader.components.list({
        projectId: project.id,
        limit: 0,
      });
      expect(listed.unreadable.map(({ id }) => id)).toEqual([unreadable.id]);
      expect(listed.list.map(({ id }) => id)).toContain(other.id);
      const spare = await componentNamed(core, 'a-spare-component');
      await expect(
        reader.components.delete({ projectId: project.id, id: spare.id })
      ).resolves.toBeUndefined();
      // The slug the unreadable Component carries is unknown, so no write
      // can keep a slug free while it is there
      await expectCoreError(
        componentNamed(reader, 'a-new-component'),
        'PreconditionFailed',
        `"${unreadable.id}"`,
        'unreadable_objects'
      );
      await expectCoreError(
        reader.components.update({
          projectId: project.id,
          id: other.id,
          name: other.name,
          slug: 'another-component',
          description: other.description,
          fieldDefinitions: other.fieldDefinitions,
        }),
        'PreconditionFailed',
        `"${unreadable.id}"`,
        'unreadable_objects'
      );
      // An update that keeps its own slug claims none, so it still goes
      // through and the Component stays editable while the repair waits
      await expect(
        reader.components.update({
          projectId: project.id,
          id: other.id,
          name: { en: 'A new name', de: 'A new name' },
          slug: other.slug,
          description: other.description,
          fieldDefinitions: other.fieldDefinitions,
        })
      ).resolves.toMatchObject({ slug: 'readable-component' });
      // A Collection carries a slug of its own kind, which this file is
      // none of, so a Collection write goes through
      await expect(
        collectionNamed(reader, { singular: 'beside', plural: 'besides' })
      ).resolves.toMatchObject({ slug: { plural: 'besides' } });
      // Once the file reads again the next claim goes through, on the Core
      // that just refused rather than a restarted one
      await Fs.writeFile(filePath, asWritten);
      await expect(
        componentNamed(reader, 'a-repaired-component')
      ).resolves.toMatchObject({ slug: 'a-repaired-component' });
    } finally {
      // Back to what Core wrote, so the Project is left as it was found
      await Fs.writeFile(filePath, asWritten);
      await reader.dispose();
    }
  });

  it('names every Component that holds a slug two of them share', async function () {
    const first = await componentNamed(core, 'shared-component');
    const second = await componentNamed(core, 'own-component');
    // A second holder, as a merge or a hand edit can leave one, which no
    // write of Core makes on its own
    const secondPath = core.util.pathTo.componentFile(project.id, second.id);
    const asWritten = await Fs.readFile(secondPath, 'utf8');
    await Fs.writeFile(
      secondPath,
      JSON.stringify(
        { ...(JSON.parse(asWritten) as object), slug: 'shared-component' },
        null,
        2
      )
    );
    const projectPath = core.util.pathTo.project(project.id);
    await core.git.add(projectPath, [secondPath]);
    await core.git.commit(projectPath, {
      method: 'update',
      reference: { objectType: 'component', id: second.id },
    });

    // A Core of its own, because the one that wrote the file still holds it
    const reader = new ElekIoCore({ log: { level: 'debug' } });
    try {
      const error = await componentNamed(reader, 'shared-component').then(
        () => null,
        (caught: unknown) => caught
      );

      expect(error).toBeInstanceOf(CoreError);
      assert(error instanceof CoreError);
      expect(error.type).toEqual('Conflict');
      expect(error.message).toContain(first.id);
      expect(error.message).toContain(second.id);
      expect(error.cause).toEqual([first.id, second.id].toSorted());
      // The slug is made from what a User typed, so it stays out of the
      // message the service boundary logs
      expect(error.message).not.toContain('shared-component');
    } finally {
      await reader.dispose();
    }
  });
});
