import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sync } from 'astro';
import Os from 'node:os';
import Path from 'node:path';
import Fs from 'fs-extra';
import core, { uuid } from './test/setup.js';
import { createProject } from './test/util.js';
import type { Asset, Project } from './index.node.js';

/**
 * Own test file on purpose, every sync() spins up a full Astro pipeline in the
 * worker process.
 *
 * Asserts what the loader hands to Astro, which is where Core's responsibility
 * ends. Astro's own substitution needs a rendered page, which this environment
 * cannot produce, so what proves the handover is that Astro collected the
 * image as an import of its own.
 *
 * @see ../contributing/testing.md
 */
describe('Assets through astro:assets', function () {
  let project: Project & { destroy: () => Promise<void> };
  let image: Asset;
  let animation: Asset;
  let document: Asset;
  let root: string;
  let cacheDir: string;

  beforeAll(async function () {
    project = await createProject('Astro Assets Test');
    image = await core.assets.create({
      projectId: project.id,
      filePath: Path.resolve('src/test/data/150x150.png'),
      name: 'A picture',
      slug: 'a-picture',
      description: 'An image Asset, which Astro can process',
    });

    // An image format Astro accepts but its image pipeline does not
    // process, so it is not an image as far as the loader is concerned
    animation = await core.assets.create({
      projectId: project.id,
      filePath: Path.resolve('src/test/data/150x150.apng'),
      name: 'An animation',
      slug: 'an-animation',
      description: 'An image Asset in a format Astro cannot process',
    });

    // A non-image Asset, which Astro's image pipeline cannot touch
    const documentDir = Path.join(Os.tmpdir(), `elek-io-core-test-${uuid()}`);
    const documentPath = Path.join(documentDir, 'handbook.pdf');
    await Fs.outputFile(documentPath, '%PDF-1.4 not a real pdf\n');
    document = await core.assets.create({
      projectId: project.id,
      filePath: documentPath,
      name: 'A document',
      slug: 'a-document',
      description: 'A non-image Asset, which is served as it is',
    });
    await Fs.remove(documentDir);

    root = Path.join(Os.tmpdir(), `elek-io-core-test-${uuid()}`);
    const srcDir = Path.join(root, 'src');
    await Fs.ensureDir(srcDir);
    await Fs.symlink(
      Path.resolve('node_modules'),
      Path.join(root, 'node_modules')
    );

    const entryPath = Path.resolve('src/index.astro.ts').replaceAll('\\', '/');
    await Fs.writeFile(
      Path.join(srcDir, 'content.config.ts'),
      `
import { defineElekConfig, elekCollections } from '${entryPath}';

const config = defineElekConfig({
  projects: {
    website: { id: '${project.id}' },
  },
});

export const collections = { ...(await elekCollections(config)) };
`
    );

    // Astro's content store would otherwise land in node_modules,
    // which every test root shares through its symlink
    cacheDir = Path.join(root, '.cache');
    await sync({ root, configFile: false, logLevel: 'info', cacheDir });
  });

  afterAll(async function () {
    await project.destroy();
    await Fs.remove(root);
  });

  /**
   * Astro's content store, as it was written to disk
   *
   * Read as text on purpose. The store is serialized as a flat graph
   * of deduplicated values, so parsing it would mean depending on that
   * format too. Every assertion below is about a value being present.
   */
  function storeContents(): Promise<string> {
    return Fs.readFile(Path.join(cacheDir, 'data-store.json'), 'utf-8');
  }

  /**
   * The image imports Astro emits for the build, as it wrote them
   *
   * Read as text for the same reason as the store above.
   */
  function imageImportContents(): Promise<string> {
    return Fs.readFile(
      Path.join(root, '.astro', 'content-assets.mjs'),
      'utf-8'
    );
  }

  it('should hand an image Asset to Astro as an image to resolve', async function () {
    const store = await storeContents();
    const fileName = `${image.slug}.${image.extension}`;

    // Resolved relative to the entry's own file, which is what anchors
    // the import Astro records
    expect(store).toContain(
      JSON.stringify(`src/elek/website/images/${fileName}`)
    );

    // Astro took the marker and emitted an image import of its own, which
    // is the only proof the handover worked, since the substitution needs a
    // rendered page. What the store keeps of the marker afterwards is
    // Astro's business and differs across the peer range.
    expect(await imageImportContents()).toContain(`./${fileName}`);
  });

  it('should hand an apng Asset over as a public URL', async function () {
    // Astro accepts an apng as an input format from 7.2.5 on, but its image
    // service processes one on no release in the peer range, so handing it to
    // the pipeline fails the build with UnsupportedImageFormat. It takes the
    // public route a non-image takes instead, on every astro in the range.
    // See ../contributing/astro-entry.md
    const fileName = `${animation.slug}.${animation.extension}`;
    const store = await storeContents();

    expect(animation.extension).toBe('apng');
    expect(store).toContain(JSON.stringify(`/elek/website/assets/${fileName}`));
    expect(await imageImportContents()).not.toContain(`./${fileName}`);
  });

  it('should hand a non-image Asset over as a public URL', async function () {
    const store = await storeContents();
    const fileName = `${document.slug}.${document.extension}`;

    expect(store).toContain(JSON.stringify(`/elek/website/assets/${fileName}`));
    // Nothing for Astro's image pipeline to pick up here
    expect(store).not.toContain(`__ASTRO_IMAGE_./${fileName}`);
    expect(await imageImportContents()).not.toContain(`./${fileName}`);
  });

  it('should save each Asset next to its own kind', async function () {
    // Images below src/, where Astro can process them
    expect(
      await Fs.pathExists(
        Path.join(
          root,
          'src',
          'elek',
          'website',
          'images',
          `${image.slug}.${image.extension}`
        )
      )
    ).toBe(true);
    // Everything else below public/, which is what serves it
    expect(
      await Fs.pathExists(
        Path.join(
          root,
          'public',
          'elek',
          'website',
          'assets',
          `${document.slug}.${document.extension}`
        )
      )
    ).toBe(true);
  });

  /**
   * Runs last, since it syncs again into the same root.
   */
  it('should keep an image importable when a sync changes nothing', async function () {
    // The loader skips an Asset whose data has not changed, so a
    // second sync stores nothing for it. What keeps the image in the
    // build across that is Astro, rebuilding its image imports from
    // the store it restored. Where it does not, a site builds once
    // and loses every image on the build after, which is what sets
    // the peer floor. See contributing/peer-dependencies.md.
    await sync({ root, configFile: false, logLevel: 'info', cacheDir });

    expect(await imageImportContents()).toContain(
      `./${image.slug}.${image.extension}`
    );
  });

  /**
   * Runs last as well, and is the only test that changes the Project.
   */
  it('should save a binary again after its directory was cleaned and forget a deleted Asset', async function () {
    // Two things a repeated build has to survive, in one sync because
    // each one costs a full Astro pipeline.
    //
    // The Asset itself did not change, so its digest still matches the
    // one the store holds and the loader would skip it. Skipping is
    // only safe while the binary is still on disk, and a cleaned
    // output directory is normal: the directories are derived
    // artifacts, so they are gitignored and a fresh checkout has
    // neither. Without the check the site builds once and loses every
    // binary on the build after.
    const imagePath = Path.join(
      root,
      'src',
      'elek',
      'website',
      'images',
      `${image.slug}.${image.extension}`
    );
    await Fs.remove(imagePath);
    expect(await Fs.pathExists(imagePath)).toBe(false);

    // And an Asset deleted in the Desktop app has to leave the store,
    // otherwise the built site keeps serving it until the cache is
    // cleared by hand
    await core.assets.delete({
      projectId: project.id,
      id: document.id,
      extension: document.extension,
    });

    await sync({ root, configFile: false, logLevel: 'info', cacheDir });

    expect(await Fs.pathExists(imagePath)).toBe(true);
    expect(await storeContents()).not.toContain(document.id);
  });
});
