import { exec as gitExec } from 'dugite';
import Fs from 'fs-extra';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import ElekIoCore from '../index.node.js';
import core, { type Collection } from '../test/setup.js';
import {
  createAsset,
  createCollection,
  createComponent,
  createProject,
} from '../test/util.js';

/**
 * A git command that rewrites a working tree under a running Core has to
 * clear every cache that mirrors it, the slug indexes as well as the file
 * cache. A hard reset stands in for all of them, since a pull, a rebase or
 * a switch clears through the same `CacheService`.
 */
describe('caches after git rewrites the working tree', function () {
  async function projectWithRenamedCollection() {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const collection = await createCollection(project.id);
    await core.collections.update({
      projectId: project.id,
      id: collection.id,
      icon: collection.icon,
      name: collection.name,
      description: collection.description,
      entryTitleFieldDefinitionId: collection.entryTitleFieldDefinitionId,
      fieldDefinitions: collection.fieldDefinitions,
      slug: { singular: 'article', plural: 'articles' },
    });
    // Back to the commit before the rename, so "products" is on disk again
    await core.git.reset(
      core.util.pathTo.project(project.id),
      'hard',
      'HEAD~1'
    );
    return { project, collection };
  }

  async function projectWithRenamedComponent() {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const component = await createComponent(project.id);
    await core.components.update({
      projectId: project.id,
      id: component.id,
      name: component.name,
      description: component.description,
      fieldDefinitions: component.fieldDefinitions,
      slug: 'banner',
    });
    // Back to the commit before the rename, so "hero" is on disk again
    await core.git.reset(
      core.util.pathTo.project(project.id),
      'hard',
      'HEAD~1'
    );
    return { project, component };
  }

  async function projectWithRenamedAsset() {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const asset = await createAsset(project.id, 'first-slug');
    await core.assets.update({
      projectId: project.id,
      id: asset.id,
      name: asset.name,
      slug: 'second-slug',
      description: asset.description,
    });
    // A refused create leaves the index cached under the renamed slug,
    // because it writes nothing and so drops nothing. Without it the reset
    // would be followed by a rebuild either way, and the drop would prove
    // nothing
    await expect(createAsset(project.id, 'second-slug')).rejects.toMatchObject({
      type: 'Conflict',
    });
    // Back to the commit before the rename, so "first-slug" is on disk again
    await core.git.reset(
      core.util.pathTo.project(project.id),
      'hard',
      'HEAD~1'
    );
    return { project, asset };
  }

  it('resolves a Collection slug against the tree the reset left behind', async function () {
    const { project, collection } = await projectWithRenamedCollection();

    await expect(
      core.collections.readBySlug({ projectId: project.id, slug: 'articles' })
    ).rejects.toMatchObject({ type: 'NotFound' });
    const products = await core.collections.readBySlug({
      projectId: project.id,
      slug: 'products',
    });
    expect(products.id).toBe(collection.id);
  });

  it('keeps a Collection slug unique against the tree the reset left behind', async function () {
    const { project } = await projectWithRenamedCollection();

    await expect(createCollection(project.id)).rejects.toMatchObject({
      type: 'Conflict',
    });
  });

  it('resolves a Component slug against the tree the reset left behind', async function () {
    const { project, component } = await projectWithRenamedComponent();

    await expect(
      core.components.readBySlug({ projectId: project.id, slug: 'banner' })
    ).rejects.toMatchObject({ type: 'NotFound' });
    const hero = await core.components.readBySlug({
      projectId: project.id,
      slug: 'hero',
    });
    expect(hero.id).toBe(component.id);
  });

  it('keeps a Component slug unique against the tree the reset left behind', async function () {
    const { project } = await projectWithRenamedComponent();

    await expect(createComponent(project.id)).rejects.toMatchObject({
      type: 'Conflict',
    });
  });

  it('keeps an Asset slug unique against the tree the reset left behind', async function () {
    const { project, asset } = await projectWithRenamedAsset();

    const error = await createAsset(project.id, 'first-slug').then(
      () => null,
      (caught: unknown) => caught
    );

    expect(
      error,
      'the slug the reset brought back to be refused'
    ).toMatchObject({ type: 'Conflict', cause: [asset.id] });
    // And the renamed slug the cached index held is free again
    await expect(createAsset(project.id, 'second-slug')).resolves.toMatchObject(
      { slug: 'second-slug' }
    );
  });
});

/**
 * With `cache: false` nothing derived from the files is kept between calls,
 * because another application writes them. That is how the Astro loaders run
 * while elek.io Desktop edits the same Project.
 */
describe('caches with caching off', function () {
  it('resolves a slug another Core just moved to a different Collection', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const renamed = await createCollection(project.id);
    // The loaders' Core, on the data directory the shared Core writes to
    const reader = new ElekIoCore({
      dataDir: core.options.dataDir,
      cache: false,
      log: { hasProcessErrorHandlers: false },
    });
    onTestFinished(async () => {
      await reader.dispose();
    });
    await reader.collections.resolveCollectionId({
      projectId: project.id,
      idOrSlug: 'products',
    });

    // The writer renames the Collection and gives its slug to a new one
    await core.collections.update({
      projectId: project.id,
      id: renamed.id,
      icon: renamed.icon,
      name: renamed.name,
      description: renamed.description,
      entryTitleFieldDefinitionId: renamed.entryTitleFieldDefinitionId,
      fieldDefinitions: renamed.fieldDefinitions,
      slug: { singular: 'article', plural: 'articles' },
    });
    const replacement = await createCollection(project.id);

    expect(
      await reader.collections.resolveCollectionId({
        projectId: project.id,
        idOrSlug: 'products',
      })
    ).toBe(replacement.id);
  });
});

/**
 * A mutation of a Collection or Component used to write the index it read
 * before its git step back into the cache. A clear landing during that step,
 * from a sync pulling in the background, was then undone.
 */
describe('caches while a Collection is being created', function () {
  /** A Collection like `renamed`, under another slug */
  function createLike(
    projectId: string,
    like: Collection,
    slug: { singular: string; plural: string }
  ) {
    return core.collections.create({
      projectId,
      icon: like.icon,
      name: like.name,
      description: like.description,
      entryTitleFieldDefinitionId: like.entryTitleFieldDefinitionId,
      fieldDefinitions: like.fieldDefinitions,
      slug,
    });
  }

  it('keeps a clear that lands while the create commits', async function () {
    const project = await createProject();
    onTestFinished(() => project.destroy());
    const projectPath = core.util.pathTo.project(project.id);
    const products = await createCollection(project.id);
    const posts = await createLike(project.id, products, {
      singular: 'post',
      plural: 'posts',
    });
    // Warms the index, so the create below reads it from the cache
    await core.collections.readBySlug({ projectId: project.id, slug: 'posts' });

    // While the create commits, "posts" becomes "articles" and the caches
    // are cleared, the way a pull running alongside it would
    const commit = core.git.commit.bind(core.git);
    vi.spyOn(core.git, 'commit').mockImplementationOnce(
      async (path, message) => {
        await commit(path, message);
        const filePath = core.util.pathTo.collectionFile(project.id, posts.id);
        const file: unknown = await Fs.readJson(filePath);
        await Fs.writeJson(filePath, {
          ...Object(file),
          slug: { singular: 'article', plural: 'articles' },
        });
        // A Project's git config holds no identity, and CI has no global one
        await gitExec(
          [
            '-c',
            'user.name=Remote Person',
            '-c',
            'user.email=remote@example.com',
            'commit',
            '--all',
            '-m',
            'Pulled',
          ],
          projectPath
        );
        await core.git.reset(projectPath, 'hard', 'HEAD');
      }
    );
    await createLike(project.id, products, {
      singular: 'news-item',
      plural: 'news',
    });

    await expect(
      core.collections.readBySlug({ projectId: project.id, slug: 'posts' })
    ).rejects.toMatchObject({ type: 'NotFound' });
    await expect(
      createLike(project.id, products, {
        singular: 'article',
        plural: 'articles',
      })
    ).rejects.toMatchObject({ type: 'Conflict' });
  });
});
