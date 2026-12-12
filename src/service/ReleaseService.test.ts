import Fs from 'fs-extra';
import Path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import core, {
  CoreError,
  flattenFieldDefinitions,
  projectFileSchema,
  uuid,
  type Asset,
  type Collection,
  type Component,
  type Entry,
  type Project,
} from '../test/setup.js';
import {
  collectionUpdateProps,
  componentUpdateProps,
  createAsset,
  createCollection,
  createComponent,
  createEntry,
  createMediaComponent,
  createProject,
  ensureCleanGitStatus,
  execGit,
  expectCoreError,
} from '../test/util.js';

/** An optional text field, so a test can restate a whole definition list. */
function textField(slug: string) {
  return {
    id: uuid(),
    slug,
    valueType: 'string' as const,
    fieldType: 'text' as const,
    label: { en: slug, de: slug },
    description: null,
    defaultValue: null,
    isRequired: false,
    isDisabled: false,
    isUnique: false,
    inputWidth: '12' as const,
    min: null,
    max: null,
  };
}

/**
 * Commits what `write` leaves behind on `main`, the released side, and
 * switches back to `draft`.
 *
 * It stands for a Release an older Core made, whose files this Core cannot
 * read, which `create()` refuses to make itself.
 */
async function commitOnMain(
  projectId: string,
  write: () => Promise<string[]>
): Promise<void> {
  const projectPath = core.util.pathTo.project(projectId);
  await core.git.branches.switch(projectPath, 'main');
  const paths = await write();
  await core.git.add(projectPath, paths);
  await core.git.commit(projectPath, {
    method: 'update',
    reference: { objectType: 'project', id: projectId },
  });
  await core.git.branches.switch(projectPath, 'draft');
}

describe('ReleaseService', function () {
  let project: Project & { destroy: () => Promise<void> };
  let collection: Collection;
  let component: Component;
  let asset: Asset;
  let entry: Entry;

  beforeAll(async function () {
    project = await createProject();
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  /** The Project version committed on a branch */
  async function versionAt(branch: string): Promise<string> {
    const content = await core.git.getFileContentAtCommit(
      core.util.pathTo.project(project.id),
      core.util.pathTo.projectFile(project.id),
      branch
    );
    return projectFileSchema.parse(JSON.parse(content)).version;
  }

  it('should refuse to prepare a release off the draft branch', async function () {
    await core.projects.branches.switch({ id: project.id, branch: 'main' });

    try {
      await expect(
        core.releases.prepare({ projectId: project.id })
      ).rejects.toMatchObject({
        type: 'PreconditionFailed',
        reason: 'not_on_draft',
      });
    } finally {
      await core.projects.branches.switch({ id: project.id, branch: 'draft' });
    }
  });

  it('should detect new collections as MINOR bump on first release', async function () {
    collection = await createCollection(project.id);

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('minor');
    expect(diff.currentVersion).toEqual('0.0.1');
    expect(diff.nextVersion).toEqual('0.1.0');
    expect(diff.collectionChanges.length).toBeGreaterThanOrEqual(1);
    expect(
      diff.collectionChanges.some(
        (c) => c.changeType === 'added' && c.collectionId === collection.id
      )
    ).toBe(true);
  });

  it('should create a preview release before full release', async function () {
    const result = await core.releases.createPreview({
      projectId: project.id,
    });

    expect(result.version).toEqual('0.1.0-preview.1');
    expect(result.diff.bump).toEqual('minor');

    // Verify project version was updated to preview
    const updatedProject = await core.projects.read({ id: project.id });
    expect(updatedProject.version).toEqual('0.1.0-preview.1');

    // Verify we're still on draft and main was not touched
    const projectPath = core.util.pathTo.project(project.id);
    expect(await core.git.branches.current(projectPath)).toEqual('draft');
    expect(await versionAt('main')).toEqual('0.0.1');
  });

  it('should increment preview number on subsequent preview releases', async function () {
    // Make a small change so there's something new
    collection.name.singular.en = 'Preview Product';
    await core.collections.update(
      collectionUpdateProps(project.id, collection)
    );

    const result = await core.releases.createPreview({
      projectId: project.id,
    });

    expect(result.version).toEqual('0.1.0-preview.2');
  });

  it('should create a first full release successfully', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('0.1.0');
    expect(result.diff.bump).toEqual('minor');

    // Verify project version was updated
    const updatedProject = await core.projects.read({ id: project.id });
    expect(updatedProject.version).toEqual('0.1.0');

    // Verify main holds the Release and we're back on draft
    const projectPath = core.util.pathTo.project(project.id);
    expect(await versionAt('main')).toEqual('0.1.0');
    expect(await core.git.branches.current(projectPath)).toEqual('draft');
  });

  it('should detect no changes after a release', async function () {
    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toBeNull();
    expect(diff.nextVersion).toBeNull();
  });

  it('should return error when creating a release with no changes', async function () {
    await expect(
      core.releases.create({ projectId: project.id })
    ).rejects.toThrow();
  });

  it('should return error when creating a preview release with no changes', async function () {
    await expect(
      core.releases.createPreview({ projectId: project.id })
    ).rejects.toThrow();
  });

  it('should detect PATCH bump for label changes', async function () {
    collection.name.singular.en = 'Updated Product';
    await core.collections.update(
      collectionUpdateProps(project.id, collection)
    );

    const diff = await core.releases.prepare({ projectId: project.id });

    // Collection field definitions didn't change, but the collection was updated
    // This shows as content-only changes (PATCH) since it's a commit between branches
    expect(diff.bump).toEqual('patch');
  });

  it('should create a patch release', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('0.1.1');
    expect(result.diff.bump).toEqual('patch');
  });

  it('should detect PATCH bump for field label changes', async function () {
    const field = collection.fieldDefinitions[0]!;
    field.label.en = 'Updated Label';

    await core.collections.update(
      collectionUpdateProps(project.id, collection)
    );

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('patch');
    expect(diff.fieldChanges.some((c) => c.changeType === 'labelChanged')).toBe(
      true
    );
  });

  it('should create another patch release for field label change', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('0.1.2');
  });

  it('should detect MINOR bump when a field becomes required', async function () {
    // The entry reference field is currently not required
    const entryRefField = flattenFieldDefinitions(
      collection.fieldDefinitions
    ).find((fd) => fd.fieldType === 'entry')!;
    (entryRefField as { isRequired: boolean }).isRequired = true;

    await core.collections.update(
      collectionUpdateProps(project.id, collection)
    );

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('minor');
    expect(
      diff.fieldChanges.some((c) => c.changeType === 'isNotRequiredToRequired')
    ).toBe(true);
  });

  it('should create a minor release', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('0.2.0');
  });

  it('should detect MAJOR bump when a field is deleted', async function () {
    // Remove the entry reference field
    collection.fieldDefinitions = collection.fieldDefinitions.filter(
      (fd) => !('fieldType' in fd) || fd.fieldType !== 'entry'
    );

    await core.collections.update(
      collectionUpdateProps(project.id, collection)
    );

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(diff.fieldChanges.some((c) => c.changeType === 'deleted')).toBe(
      true
    );
  });

  it('should create a major release', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('1.0.0');
  });

  it('should reset preview numbering after a full release', async function () {
    // Make a change after the full release
    collection.description.en = 'Changed description after v1';
    await core.collections.update(
      collectionUpdateProps(project.id, collection)
    );

    const result = await core.releases.createPreview({
      projectId: project.id,
    });

    // New base version (1.0.1 patch), preview count resets to 1
    expect(result.version).toEqual('1.0.1-preview.1');
  });

  it('should still be able to do a full release after preview', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('1.0.1');
  });

  it('should detect MAJOR bump when a collection is deleted', async function () {
    await core.collections.delete({
      projectId: project.id,
      id: collection.id,
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(diff.collectionChanges.some((c) => c.changeType === 'deleted')).toBe(
      true
    );
  });

  it('should create a major release for deleted collection', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('2.0.0');
  });

  it('should detect MINOR bump when an asset is added', async function () {
    // Create a new collection and asset for subsequent tests
    collection = await createCollection(project.id);
    asset = await createAsset(project.id);

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('minor');
    expect(
      diff.assetChanges.some(
        (c) => c.changeType === 'added' && c.assetId === asset.id
      )
    ).toBe(true);
  });

  it('should create a minor release for added asset and collection', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('2.1.0');
  });

  it('should detect PATCH bump when asset metadata changes', async function () {
    await core.assets.update({
      projectId: project.id,
      id: asset.id,
      name: 'Updated Asset Name',
      slug: asset.slug,
      description: 'Updated description',
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('patch');
    expect(
      diff.assetChanges.some(
        (c) => c.changeType === 'metadataChanged' && c.assetId === asset.id
      )
    ).toBe(true);
  });

  it('should create a patch release for asset metadata change', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('2.1.1');
  });

  it('should detect MAJOR bump when an asset is deleted', async function () {
    await core.assets.delete({
      projectId: project.id,
      id: asset.id,
      extension: asset.extension,
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(
      diff.assetChanges.some(
        (c) => c.changeType === 'deleted' && c.assetId === asset.id
      )
    ).toBe(true);
  });

  it('should create a major release for deleted asset', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('3.0.0');
  });

  it('should detect MINOR bump when an entry is added', async function () {
    // Need an asset for the entry's asset reference field
    asset = await createAsset(project.id);
    entry = await createEntry(project.id, collection.id, asset.id);

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('minor');
    expect(
      diff.entryChanges.some(
        (c) => c.changeType === 'added' && c.entryId === entry.id
      )
    ).toBe(true);
  });

  it('should create a minor release for added entry', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('3.1.0');
  });

  it('should detect PATCH bump when entry values change', async function () {
    await core.entries.update({
      projectId: project.id,
      collectionId: collection.id,
      id: entry.id,
      values: {
        ...entry.values,
        'product-name': {
          objectType: 'value',
          valueType: 'string',
          content: {
            en: 'Modified Product Name',
            de: 'Modified Product Name',
          },
        },
      },
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('patch');
    expect(
      diff.entryChanges.some(
        (c) => c.changeType === 'modified' && c.entryId === entry.id
      )
    ).toBe(true);
  });

  it('should create a patch release for modified entry', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('3.1.1');
  });

  it('should detect MAJOR bump when an entry is deleted', async function () {
    await core.entries.delete({
      projectId: project.id,
      collectionId: collection.id,
      id: entry.id,
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(
      diff.entryChanges.some(
        (c) => c.changeType === 'deleted' && c.entryId === entry.id
      )
    ).toBe(true);
  });

  it('should create a major release for deleted entry', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('4.0.0');
  });

  it('should detect PATCH bump when project name changes', async function () {
    await core.projects.update({
      id: project.id,
      name: 'Renamed Project',
      description: project.description,
      settings: project.settings,
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('patch');
    expect(
      diff.projectChanges.some((c) => c.changeType === 'nameChanged')
    ).toBe(true);
  });

  it('should create a patch release for project name change', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('4.0.1');
    // Update local reference
    // Project state is re-read in subsequent tests to avoid stale references
  });

  it('should detect MINOR bump when a supported language is added', async function () {
    const currentProject = await core.projects.read({ id: project.id });

    await core.projects.update({
      id: project.id,
      name: currentProject.name,
      description: currentProject.description,
      settings: {
        language: {
          default: currentProject.settings.language.default,
          supported: [...currentProject.settings.language.supported, 'fr'],
        },
      },
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('minor');
    expect(
      diff.projectChanges.some((c) => c.changeType === 'supportedLanguageAdded')
    ).toBe(true);
  });

  it('should create a minor release for added language', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('4.1.0');
    // Project state is re-read in subsequent tests to avoid stale references
  });

  it('should detect MAJOR bump when the default language changes', async function () {
    const currentProject = await core.projects.read({ id: project.id });

    await core.projects.update({
      id: project.id,
      name: currentProject.name,
      description: currentProject.description,
      settings: {
        language: {
          default: 'de',
          supported: currentProject.settings.language.supported,
        },
      },
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(
      diff.projectChanges.some((c) => c.changeType === 'defaultLanguageChanged')
    ).toBe(true);
  });

  it('should create a major release for default language change', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('5.0.0');
    // Project state is re-read in subsequent tests to avoid stale references
  });

  it('should detect MAJOR bump when a supported language is removed', async function () {
    const currentProject = await core.projects.read({ id: project.id });

    await core.projects.update({
      id: project.id,
      name: currentProject.name,
      description: currentProject.description,
      settings: {
        language: {
          default: currentProject.settings.language.default,
          supported: currentProject.settings.language.supported.filter(
            (l) => l !== 'en'
          ),
        },
      },
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(
      diff.projectChanges.some(
        (c) => c.changeType === 'supportedLanguageRemoved'
      )
    ).toBe(true);
  });

  it('should create a major release for removed language', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('6.0.0');
  });

  // --- Component version bump tests ---

  it('should detect MINOR bump when a component is added', async function () {
    component = await core.components.create({
      projectId: project.id,
      name: { de: 'Hero', fr: 'Hero' },
      slug: 'hero',
      description: { de: 'A hero section', fr: 'A hero section' },
      fieldDefinitions: [
        {
          id: uuid(),
          slug: 'title',
          valueType: 'string',
          fieldType: 'text',
          label: { de: 'Title', fr: 'Title' },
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

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('minor');
    expect(
      diff.componentChanges.some(
        (c) => c.changeType === 'added' && c.componentId === component.id
      )
    ).toBe(true);
  });

  it('should create a minor release for added component', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('6.1.0');
  });

  it('should detect PATCH bump when component field label changes', async function () {
    const field = component.fieldDefinitions[0]!;
    field.label.de = 'Updated Title Label';

    await core.components.update(componentUpdateProps(project.id, component));

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('patch');
    expect(
      diff.componentFieldChanges.some((c) => c.changeType === 'labelChanged')
    ).toBe(true);
  });

  it('should create a patch release for component field label change', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('6.1.1');
  });

  it('should detect MINOR bump when a component field is added', async function () {
    component.fieldDefinitions.push({
      id: uuid(),
      slug: 'subtitle',
      valueType: 'string',
      fieldType: 'text',
      label: { de: 'Subtitle', fr: 'Subtitle' },
      description: null,
      defaultValue: null,
      isRequired: false,
      isDisabled: false,
      isUnique: false,
      inputWidth: '12',
      min: null,
      max: null,
    });

    await core.components.update(componentUpdateProps(project.id, component));

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('minor');
    expect(
      diff.componentFieldChanges.some((c) => c.changeType === 'added')
    ).toBe(true);
  });

  it('should create a minor release for added component field', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('6.2.0');
  });

  it('should detect MAJOR bump when a component field slug changes', async function () {
    const field = component.fieldDefinitions[0]!;
    field.slug = 'heading';

    await core.components.update(componentUpdateProps(project.id, component));

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(
      diff.componentFieldChanges.some((c) => c.changeType === 'slugChanged')
    ).toBe(true);
  });

  it('should create a major release for component field slug change', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('7.0.0');
  });

  it('should detect MAJOR bump when a component field is deleted', async function () {
    component.fieldDefinitions = component.fieldDefinitions.slice(0, 1);

    await core.components.update(componentUpdateProps(project.id, component));

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(
      diff.componentFieldChanges.some((c) => c.changeType === 'deleted')
    ).toBe(true);
  });

  it('should create a major release for deleted component field', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('8.0.0');
  });

  it('should detect MAJOR bump when a component is deleted', async function () {
    await core.components.delete({
      projectId: project.id,
      id: component.id,
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(
      diff.componentChanges.some(
        (c) => c.changeType === 'deleted' && c.componentId === component.id
      )
    ).toBe(true);
  });

  it('should create a major release for deleted component', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('9.0.0');
  });
});

describe('ReleaseService - slug field changes', function () {
  let project: Project & { destroy: () => Promise<void> };
  const titleFieldId = uuid();
  const slugFieldId = uuid();
  let collection: Collection;

  function titleDef() {
    return {
      id: titleFieldId,
      slug: 'title',
      valueType: 'string' as const,
      fieldType: 'text' as const,
      label: { en: 'Title', de: 'Title' },
      description: null,
      isRequired: false,
      isDisabled: false,
      isUnique: false,
      inputWidth: '12' as const,
      defaultValue: null,
      min: null,
      max: null,
    };
  }

  function slugDef(opts: {
    separator?: string;
    ofFieldDefinitions?: string[];
  }) {
    return {
      id: slugFieldId,
      slug: 'slug',
      valueType: 'string' as const,
      fieldType: 'slug' as const,
      label: { en: 'Slug', de: 'Slug' },
      description: null,
      isRequired: false,
      isDisabled: false,
      isUnique: true as const,
      inputWidth: '12' as const,
      defaultValue: null,
      separator: opts.separator ?? '-',
      lowercase: true,
      decamelize: true,
      ofFieldDefinitions: opts.ofFieldDefinitions ?? [titleFieldId],
    };
  }

  beforeAll(async function () {
    project = await createProject();
    collection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Page', de: 'Page' },
        plural: { en: 'Pages', de: 'Pages' },
      },
      slug: { singular: 'page', plural: 'pages' },
      description: { en: 'Pages', de: 'Pages' },
      entryTitleFieldDefinitionId: titleFieldId,
      fieldDefinitions: [titleDef(), slugDef({})],
    });
    // Establish a released baseline to diff against
    await core.releases.create({ projectId: project.id });
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('detects a MAJOR slugFormatChanged when the separator changes', async function () {
    await core.collections.update({
      ...collectionUpdateProps(project.id, collection),
      fieldDefinitions: [titleDef(), slugDef({ separator: '_' })],
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(
      diff.fieldChanges.some(
        (c) => c.changeType === 'slugFormatChanged' && c.bump === 'major'
      )
    ).toBe(true);
  });

  it('detects a PATCH ofFieldDefinitionsChanged when the source fields change', async function () {
    await core.collections.update({
      ...collectionUpdateProps(project.id, collection),
      fieldDefinitions: [titleDef(), slugDef({ ofFieldDefinitions: [] })],
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(
      diff.fieldChanges.some(
        (c) =>
          c.changeType === 'ofFieldDefinitionsChanged' && c.bump === 'patch'
      )
    ).toBe(true);
    expect(
      diff.fieldChanges.some((c) => c.changeType === 'slugFormatChanged')
    ).toBe(false);
  });
});

describe('ReleaseService - a renamed Asset slug', function () {
  let project: Project & { destroy: () => Promise<void> };
  let asset: Asset;

  beforeAll(async function () {
    project = await createProject();
    asset = await createAsset(project.id, 'first-slug');
    // Establish a released baseline to diff against
    await core.releases.create({ projectId: project.id });
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('counts a changed slug as a change to the Asset, since it moves the file on a site', async function () {
    await core.assets.update({
      projectId: project.id,
      id: asset.id,
      name: asset.name,
      slug: 'second-slug',
      description: asset.description,
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('patch');
    expect(diff.assetChanges).toEqual([
      { assetId: asset.id, changeType: 'metadataChanged', bump: 'patch' },
    ]);
  });
});

describe('ReleaseService - list', function () {
  let project: Project & { destroy: () => Promise<void> };
  let collection: Collection;

  beforeAll(async function () {
    project = await createProject();
    collection = await createCollection(project.id);
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('should list nothing before the first Release', async function () {
    const { list, total } = await core.releases.list({ projectId: project.id });

    expect(list).toEqual([]);
    expect(total).toEqual(0);
  });

  it('should list every Release and preview with its type and version', async function () {
    await core.releases.createPreview({ projectId: project.id });
    collection.name.singular.en = 'Listed Product';
    await core.collections.update(
      collectionUpdateProps(project.id, collection)
    );
    await core.releases.create({ projectId: project.id });

    const { list, total } = await core.releases.list({ projectId: project.id });

    expect(total).toEqual(2);
    const published = list.map(({ type, version }) => ({ type, version }));
    expect(published).toContainEqual({
      type: 'preview',
      version: '0.1.0-preview.1',
    });
    expect(published).toContainEqual({ type: 'release', version: '0.1.0' });

    // Every entry names the tag it was read from, which is how a
    // caller addresses that Release in git
    const { list: tags } = await core.git.tags.list({
      path: core.util.pathTo.project(project.id),
    });
    for (const release of list) {
      expect(tags.some((tag) => tag.id === release.tagId)).toBe(true);
    }
  });

  it('should order Releases newest first', async function () {
    // Tags of one test run can share a timestamp, so the assertion is
    // that the order is descending, not that it is strict
    const { list } = await core.releases.list({ projectId: project.id });

    const datetimes = list.map((release) => release.datetime);
    expect(datetimes).toEqual(datetimes.toSorted().toReversed());
  });

  it('should ignore a tag that carries no version', async function () {
    // Core tags its own upgrades, and those are not Releases
    await core.git.tags.create({
      path: core.util.pathTo.project(project.id),
      message: { type: 'upgrade', coreVersion: '1.0.0' },
    });

    const { list: tags } = await core.git.tags.list({
      path: core.util.pathTo.project(project.id),
    });
    expect(tags.length).toEqual(3);

    const { list, total } = await core.releases.list({ projectId: project.id });
    expect(total).toEqual(2);
    expect(list.map((release) => release.version).toSorted()).toEqual([
      '0.1.0',
      '0.1.0-preview.1',
    ]);
  });
});

describe('ReleaseService - a renamed Component', function () {
  let project: Project & { destroy: () => Promise<void> };
  let component: Component;

  beforeAll(async function () {
    project = await createProject();
    component = await createComponent(project.id);
    // Establish a released baseline to diff against
    await core.releases.create({ projectId: project.id });
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('reports a Component created and renamed in one draft as added alone', async function () {
    const teaser = await core.components.create({
      projectId: project.id,
      name: { en: 'Teaser', de: 'Teaser' },
      slug: 'teaser',
      description: null,
      fieldDefinitions: [textField('headline')],
    });

    await core.components.update({
      ...componentUpdateProps(project.id, teaser),
      slug: 'promo',
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    // The released side holds no such Component, so there is nothing to break
    expect(diff.bump).toEqual('minor');
    expect(diff.componentChanges).toEqual([
      { componentId: teaser.id, changeType: 'added', bump: 'minor' },
    ]);
  });

  it('creates a minor Release for the added Component', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('0.2.0');
  });

  it('reports no change for a rename undone in the same draft', async function () {
    await core.components.update({
      ...componentUpdateProps(project.id, component),
      slug: 'banner',
    });
    await core.components.update({
      ...componentUpdateProps(project.id, component),
      slug: 'hero',
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    // The diff compares the released state against the draft state, not the
    // commits in between, so only the patch default is left
    expect(diff.componentChanges).toEqual([]);
    expect(diff.bump).toEqual('patch');
  });

  it('reports a rename and a field change of one draft as one MAJOR', async function () {
    const subtitle = textField('subtitle');

    await core.components.update({
      ...componentUpdateProps(project.id, component),
      slug: 'banner',
      fieldDefinitions: [...component.fieldDefinitions, subtitle],
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(diff.componentChanges).toEqual([
      { componentId: component.id, changeType: 'slugChanged', bump: 'major' },
    ]);
    expect(diff.componentFieldChanges).toEqual([
      {
        componentId: component.id,
        fieldId: subtitle.id,
        fieldSlug: 'subtitle',
        changeType: 'added',
        bump: 'minor',
      },
    ]);
  });

  it('raises the major version when it releases the rename', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('1.0.0');
    expect(result.diff.bump).toEqual('major');
  });

  it('leaves a Component whose localized name changes a PATCH', async function () {
    const released = await core.components.read({
      projectId: project.id,
      id: component.id,
    });

    await core.components.update({
      ...componentUpdateProps(project.id, released),
      name: { en: 'Banner section', de: 'Banner section' },
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('patch');
    expect(diff.componentChanges).toEqual([]);
    expect(diff.componentFieldChanges).toEqual([]);
  });
});

describe('ReleaseService - a renamed Collection and a narrowed dynamic field', function () {
  let project: Project & { destroy: () => Promise<void> };
  let hero: Component;
  let media: Component;
  let collection: Collection;
  const blocksFieldId = uuid();
  /** Titles the Entries, so a test that restates the fields restates it. */
  const headlineField = textField('headline');

  function blocksField(ofComponents: string[]) {
    return {
      id: blocksFieldId,
      slug: 'blocks',
      valueType: 'component' as const,
      fieldType: 'dynamic' as const,
      label: { en: 'Blocks', de: 'Blocks' },
      description: null,
      isRequired: false,
      isDisabled: false,
      isUnique: false as const,
      inputWidth: '12' as const,
      ofComponents,
      min: null,
      max: null,
    };
  }

  beforeAll(async function () {
    project = await createProject();
    hero = await createComponent(project.id);
    media = await createMediaComponent(project.id);
    collection = await core.collections.create({
      projectId: project.id,
      icon: 'home',
      name: {
        singular: { en: 'Page', de: 'Page' },
        plural: { en: 'Pages', de: 'Pages' },
      },
      slug: { singular: 'page', plural: 'pages' },
      description: { en: 'Pages', de: 'Pages' },
      entryTitleFieldDefinitionId: headlineField.id,
      fieldDefinitions: [headlineField, blocksField([hero.id, media.id])],
    });
    // Establish a released baseline to diff against
    await core.releases.create({ projectId: project.id });
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('reports a renamed plural slug as a MAJOR change of its own', async function () {
    await core.collections.update({
      ...collectionUpdateProps(project.id, collection),
      slug: { singular: 'page', plural: 'articles' },
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(diff.collectionChanges).toEqual([
      { collectionId: collection.id, changeType: 'slugChanged', bump: 'major' },
    ]);
    expect(diff.fieldChanges).toEqual([]);
  });

  it('raises the major version when it releases the rename', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('1.0.0');
    expect(result.diff.bump).toEqual('major');
  });

  it('leaves a renamed singular slug a PATCH', async function () {
    await core.collections.update({
      ...collectionUpdateProps(project.id, collection),
      slug: { singular: 'article', plural: 'articles' },
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    // Nothing a consumer is built against carries the singular slug, so
    // only the patch default is left
    expect(diff.bump).toEqual('patch');
    expect(diff.collectionChanges).toEqual([]);
  });

  it('leaves a Collection whose localized name changes a PATCH', async function () {
    await core.collections.update({
      ...collectionUpdateProps(project.id, collection),
      slug: { singular: 'page', plural: 'articles' },
      name: {
        singular: { en: 'Article', de: 'Article' },
        plural: { en: 'Articles', de: 'Articles' },
      },
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('patch');
    expect(diff.collectionChanges).toEqual([]);
  });

  it('reports a narrowed dynamic field as a MAJOR change of its own', async function () {
    await core.collections.update({
      ...collectionUpdateProps(project.id, collection),
      slug: { singular: 'page', plural: 'articles' },
      fieldDefinitions: [headlineField, blocksField([hero.id])],
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(diff.fieldChanges).toEqual([
      {
        collectionId: collection.id,
        fieldId: blocksFieldId,
        fieldSlug: 'blocks',
        changeType: 'ofComponentsChanged',
        bump: 'major',
      },
    ]);
    expect(diff.collectionChanges).toEqual([]);
  });

  it('raises the major version when it releases the narrowed field', async function () {
    const result = await core.releases.create({ projectId: project.id });

    expect(result.version).toEqual('2.0.0');
    expect(result.diff.bump).toEqual('major');
  });

  it('leaves an added field a MINOR', async function () {
    const title = textField('title');

    await core.collections.update({
      ...collectionUpdateProps(project.id, collection),
      slug: { singular: 'page', plural: 'articles' },
      fieldDefinitions: [headlineField, blocksField([hero.id]), title],
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('minor');
    expect(diff.fieldChanges).toEqual([
      {
        collectionId: collection.id,
        fieldId: title.id,
        fieldSlug: 'title',
        changeType: 'added',
        bump: 'minor',
      },
    ]);
    expect(diff.collectionChanges).toEqual([]);
  });
});

describe('ReleaseService - a dynamic field inside a Component', function () {
  let project: Project & { destroy: () => Promise<void> };
  let hero: Component;
  let media: Component;
  let section: Component;
  const fieldIds = { blocks: uuid(), sections: uuid() };

  /** A dynamic field of the Component, so a test can restate both of them. */
  function dynamicField(slug: 'blocks' | 'sections', ofComponents: string[]) {
    return {
      id: fieldIds[slug],
      slug,
      valueType: 'component' as const,
      fieldType: 'dynamic' as const,
      label: { en: slug, de: slug },
      description: null,
      isRequired: false,
      isDisabled: false,
      isUnique: false as const,
      inputWidth: '12' as const,
      ofComponents,
      min: null,
      max: null,
    };
  }

  beforeAll(async function () {
    project = await createProject();
    hero = await createComponent(project.id);
    media = await createMediaComponent(project.id);
    section = await core.components.create({
      projectId: project.id,
      name: { en: 'Section', de: 'Section' },
      slug: 'section',
      description: null,
      fieldDefinitions: [
        dynamicField('blocks', [hero.id, media.id]),
        dynamicField('sections', []),
      ],
    });
    // Establish a released baseline to diff against
    await core.releases.create({ projectId: project.id });
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('reports a narrowed list as a MAJOR change of the Component field', async function () {
    await core.components.update({
      ...componentUpdateProps(project.id, section),
      fieldDefinitions: [
        dynamicField('blocks', [hero.id]),
        dynamicField('sections', []),
      ],
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    expect(diff.bump).toEqual('major');
    expect(diff.componentFieldChanges).toEqual([
      {
        componentId: section.id,
        fieldId: fieldIds.blocks,
        fieldSlug: 'blocks',
        changeType: 'ofComponentsChanged',
        bump: 'major',
      },
    ]);
    expect(diff.componentChanges).toEqual([]);
  });

  it('reports an empty list replaced by an explicit one as a MAJOR change', async function () {
    await core.components.update({
      ...componentUpdateProps(project.id, section),
      fieldDefinitions: [
        dynamicField('blocks', [hero.id, media.id]),
        dynamicField('sections', [hero.id, media.id]),
      ],
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    // The generated types restate the declared list, so an empty list and the
    // explicit list it resolves to are not the same contract
    expect(diff.bump).toEqual('major');
    expect(diff.componentFieldChanges).toEqual([
      {
        componentId: section.id,
        fieldId: fieldIds.sections,
        fieldSlug: 'sections',
        changeType: 'ofComponentsChanged',
        bump: 'major',
      },
    ]);
    expect(diff.componentChanges).toEqual([]);
  });

  it('leaves the same list in a different order a PATCH', async function () {
    await core.components.update({
      ...componentUpdateProps(project.id, section),
      fieldDefinitions: [
        dynamicField('blocks', [media.id, hero.id]),
        dynamicField('sections', []),
      ],
    });

    const diff = await core.releases.prepare({ projectId: project.id });

    // The lists are compared sorted, so the order they are declared in is no
    // part of the contract and reordering alone changes nothing
    expect(diff.componentFieldChanges).toEqual([]);
    expect(diff.bump).toEqual('patch');
  });
});

describe('ReleaseService - an object Core cannot read', function () {
  /**
   * Removes the loose git object of a file as one ref holds it. The tree
   * still lists the file, so git can name it and cannot hand its content
   * over, which is what a damaged object store leaves behind.
   */
  async function dropBlobAt(
    projectId: string,
    filePath: string,
    ref: string
  ): Promise<void> {
    const projectPath = core.util.pathTo.project(projectId);
    const relativePath = Path.relative(projectPath, filePath)
      .split(Path.sep)
      .join('/');
    const hash = await execGit(projectPath, [
      'rev-parse',
      `${ref}:${relativePath}`,
    ]);
    await Fs.remove(
      Path.join(projectPath, '.git', 'objects', hash.slice(0, 2), hash.slice(2))
    );
  }

  it('names an Asset git cannot hand over at the released ref, rather than reporting it as added', async function () {
    const project = await createProject('Dropped released blob');
    const asset = await createAsset(project.id);
    await core.releases.create({ projectId: project.id });
    await core.assets.update({
      projectId: project.id,
      id: asset.id,
      name: 'Another name',
      slug: asset.slug,
      description: 'Another description',
    });
    await dropBlobAt(
      project.id,
      core.util.pathTo.assetFile(project.id, asset.id),
      'main'
    );

    const prepared = await core.releases.prepare({ projectId: project.id });

    expect(prepared.assetChanges).toEqual([]);
    expect(prepared.unreadable).toEqual([
      {
        objectType: 'asset',
        id: asset.id,
        type: 'Internal',
        message: expect.any(String) as string,
      },
    ]);
    expect(prepared.bump).toEqual('major');
    await project.destroy();
  });

  it('refuses a Release while git cannot hand over a file to release, rather than reporting it as deleted', async function () {
    const project = await createProject('Dropped draft blob');
    const asset = await createAsset(project.id);
    await core.releases.create({ projectId: project.id });
    await core.assets.update({
      projectId: project.id,
      id: asset.id,
      name: 'Another name',
      slug: asset.slug,
      description: 'Another description',
    });
    await dropBlobAt(
      project.id,
      core.util.pathTo.assetFile(project.id, asset.id),
      'draft'
    );

    await expectCoreError(
      core.releases.prepare({ projectId: project.id }),
      'PreconditionFailed',
      'Repair or remove'
    );
    await project.destroy();
  });
});

describe('ReleaseService - a last Release Core cannot compare with', function () {
  let project: Project & { destroy: () => Promise<void> };
  let collection: Collection;
  let entry: Entry;

  beforeAll(async function () {
    project = await createProject();
    collection = await createCollection(project.id);
    const asset = await createAsset(project.id);
    entry = await createEntry(project.id, collection.id, asset.id);
    await core.releases.create({ projectId: project.id });

    // The Collection and its Entry as a Core that stored them differently
    // left them, on the released side alone, which is what a Release made
    // before a change of the format holds. create() refuses such a file in
    // the content to release, so the released side is written here
    await commitOnMain(project.id, async function () {
      const collectionFilePath = core.util.pathTo.collectionFile(
        project.id,
        collection.id
      );
      const entryFilePath = core.util.pathTo.entryFile(
        project.id,
        collection.id,
        entry.id
      );
      await Fs.writeJson(collectionFilePath, {
        ...(await Fs.readJson(collectionFilePath)),
        coreVersion: '0.1.0',
        fieldDefinitions: { title: { valueType: 'string' } },
      });
      await Fs.writeJson(entryFilePath, {
        ...(await Fs.readJson(entryFilePath)),
        coreVersion: '0.1.0',
        values: [{ fieldDefinitionId: uuid(), content: { en: 'A', de: 'A' } }],
      });
      return [collectionFilePath, entryFilePath];
    });
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('names the objects of the last Release it could not compare, and never an Entry', async function () {
    const prepared = await core.releases.prepare({ projectId: project.id });

    // An Entry's whole file says whether it changed, so the list names the
    // Collection alone and the Entry is reported as modified
    // Strictly, because an item carries no `reason` where the error raised
    // none, and a caller tells an absent key from one holding undefined
    expect(prepared.unreadable).toStrictEqual([
      {
        objectType: 'collection',
        id: collection.id,
        type: 'BadRequest',
        message: expect.any(String) as string,
      },
    ]);
    expect(prepared.entryChanges).toEqual([
      {
        collectionId: collection.id,
        entryId: entry.id,
        changeType: 'modified',
        bump: 'patch',
      },
    ]);
    expect(prepared.collectionChanges).toEqual([]);
    expect(prepared.fieldChanges).toEqual([]);
  });

  it('is a major, as a preview Release and as a Release', async function () {
    const prepared = await core.releases.prepare({ projectId: project.id });

    expect(prepared.bump).toEqual('major');
    expect(prepared.nextVersion).toEqual('1.0.0');

    const preview = await core.releases.createPreview({
      projectId: project.id,
    });
    const released = await core.releases.create({ projectId: project.id });

    expect(preview.version).toEqual('1.0.0-preview.1');
    expect(preview.diff.bump).toEqual('major');
    expect(released.version).toEqual('1.0.0');
    expect(released.diff.bump).toEqual('major');

    // What that Release changed names it too, so a developer reading a past
    // Release sees what its major comes from
    const { list } = await core.releases.list({ projectId: project.id });
    const changes = await core.releases.changes({
      projectId: project.id,
      tagId:
        list.find((release) => release.version === released.version)?.tagId ??
        '',
    });

    expect(changes.bump).toEqual('major');
    expect(changes.unreadable.map(({ id }) => id)).toEqual([collection.id]);
  });

  it('refuses the Release after it, which still holds what nothing can read', async function () {
    // The Release above carried the files nothing can read, and the content
    // to release still holds them, so the next Release is refused whatever
    // the last one carries
    await core.projects.update({
      id: project.id,
      name: 'Renamed Project',
      description: project.description,
      settings: project.settings,
    });

    await expectCoreError(
      core.releases.prepare({ projectId: project.id }),
      'PreconditionFailed',
      'Repair or remove'
    );
  });

  it('leaves what both sides hold in the same shape out of what it could not compare', async function () {
    // That Release and the one before it hold the same bytes of the files,
    // so the diff read that nothing moved inside them. No later Release is
    // a major for a file none of them can repair
    const tag = await core.git.tags.create({
      path: core.util.pathTo.project(project.id),
      message: { type: 'release', version: '1.0.1' },
    });

    const changes = await core.releases.changes({
      projectId: project.id,
      tagId: tag.id,
    });

    expect(changes.unreadable).toEqual([]);
    expect(changes.collectionChanges).toEqual([]);
    expect(changes.bump).toEqual('patch');
  });
});

describe('ReleaseService - an object to release Core cannot read', function () {
  let project: Project & { destroy: () => Promise<void> };
  let collection: Collection;
  let entry: Entry;

  beforeAll(async function () {
    project = await createProject();
    collection = await createCollection(project.id);
    const asset = await createAsset(project.id);
    entry = await createEntry(project.id, collection.id, asset.id);
    await core.releases.create({ projectId: project.id });

    // Both files in a shape this Core does not read, committed on `draft`,
    // which is what a Release would carry
    const projectPath = core.util.pathTo.project(project.id);
    const collectionFilePath = core.util.pathTo.collectionFile(
      project.id,
      collection.id
    );
    const entryFilePath = core.util.pathTo.entryFile(
      project.id,
      collection.id,
      entry.id
    );
    await Fs.writeJson(collectionFilePath, {
      ...(await Fs.readJson(collectionFilePath)),
      fieldDefinitions: { title: { valueType: 'string' } },
    });
    await Fs.writeJson(entryFilePath, {
      ...(await Fs.readJson(entryFilePath)),
      values: [{ fieldDefinitionId: uuid(), content: { en: 'A', de: 'A' } }],
    });
    await core.git.add(projectPath, [collectionFilePath, entryFilePath]);
    await core.git.commit(projectPath, {
      method: 'update',
      reference: { objectType: 'project', id: project.id },
    });
  });

  afterAll(async function () {
    await project.destroy();
  });

  afterEach(async function ({ task }) {
    await ensureCleanGitStatus(task, project.id);
  });

  it('refuses a Release and a preview Release, naming each object to repair or remove', async function () {
    const projectPath = core.util.pathTo.project(project.id);
    const tagsBefore = await core.git.tags.list({ path: projectPath });

    for (const refused of [
      core.releases.prepare({ projectId: project.id }),
      core.releases.create({ projectId: project.id }),
      core.releases.createPreview({ projectId: project.id }),
    ]) {
      const error = await refused.then(
        () => null,
        (caught: unknown) => caught
      );

      expect(error).toMatchObject({
        type: 'PreconditionFailed',
        reason: 'unreadable_objects',
        cause: [
          {
            objectType: 'collection',
            id: collection.id,
            type: 'BadRequest',
          },
          {
            objectType: 'entry',
            collectionId: collection.id,
            id: entry.id,
            type: 'BadRequest',
          },
        ],
      });
      expect(error instanceof CoreError && error.message).toContain(
        `"${collection.id}" (BadRequest), "${entry.id}" (BadRequest). Each is on the cause with why. Repair or remove each, then try again.`
      );
    }

    // It refuses before anything is written, so the Project stays as it was
    expect(await core.git.tags.list({ path: projectPath })).toEqual(tagsBefore);
    expect(await core.git.branches.current(projectPath)).toEqual('draft');
  });
});
