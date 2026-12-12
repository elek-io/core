import Path from 'node:path';
import Fs from 'fs-extra';
import type {
  Asset,
  Collection,
  Component,
  Entry,
  ExportProps,
  Project,
} from '../schema/index.js';
import { refuseUnreadable } from '../util/unreadable.js';
import { getCore, runOnChange, watchProjects } from './index.js';

async function exportFile({
  resolvedOutDir,
  name,
  content,
}: {
  resolvedOutDir: string;
  options: ExportProps['options'];
  name: string;
  content: unknown;
}) {
  await Fs.writeFile(
    Path.join(resolvedOutDir, `${name}.json`),
    JSON.stringify(content, null, 2)
  );
}

/**
 * The objects of one Project an export writes, read before anything is
 * written, so an object Core cannot read stops the export with nothing of
 * it on disk
 */
interface ProjectContent {
  project: Project;
  assets: Asset[];
  components: Component[];
  collections: Array<{ collection: Collection; entries: Entry[] }>;
}

async function readProjectContent(project: Project): Promise<ProjectContent> {
  const core = getCore();
  const projectId = project.id;
  const { list: assets, unreadable: unreadableAssets } = await core.assets.list(
    { projectId, limit: 0 }
  );
  refuseUnreadable(unreadableAssets, `Assets of Project "${projectId}"`);
  const { list: components, unreadable: unreadableComponents } =
    await core.components.list({ projectId, limit: 0 });
  refuseUnreadable(
    unreadableComponents,
    `Components of Project "${projectId}"`
  );
  const { list: collections, unreadable: unreadableCollections } =
    await core.collections.list({ projectId, limit: 0 });
  refuseUnreadable(
    unreadableCollections,
    `Collections of Project "${projectId}"`
  );
  const withEntries: ProjectContent['collections'] = [];
  for (const collection of collections) {
    const { list: entries, unreadable } = await core.entries.list({
      projectId,
      collectionId: collection.id,
      limit: 0,
    });
    refuseUnreadable(
      unreadable,
      `Entries of Collection "${collection.id}" of Project "${projectId}"`
    );
    withEntries.push({ collection, entries });
  }
  return { project, assets, components, collections: withEntries };
}

function nestedOf(content: ProjectContent): Project & {
  assets: Record<string, Asset>;
  components: Record<string, Component>;
  collections: Record<
    string,
    Collection & {
      entries: Record<string, Entry>;
    }
  >;
} {
  return {
    ...content.project,
    assets: Object.fromEntries(
      content.assets.map((asset) => [asset.id, { ...asset }])
    ),
    components: Object.fromEntries(
      content.components.map((component) => [component.slug, { ...component }])
    ),
    collections: Object.fromEntries(
      content.collections.map(({ collection, entries }) => [
        collection.slug.plural,
        {
          ...collection,
          entries: Object.fromEntries(
            entries.map((entry) => [entry.id, { ...entry }])
          ),
        },
      ])
    ),
  };
}

async function exportProjectsNested({
  resolvedOutDir,
  contents,
  options,
}: {
  resolvedOutDir: string;
  contents: ProjectContent[];
  options: ExportProps['options'];
}) {
  const [only] = contents;
  if (contents.length === 1 && only !== undefined) {
    await exportFile({
      resolvedOutDir,
      options,
      name: `project-${only.project.id}`,
      content: nestedOf(only),
    });
    return;
  }
  await exportFile({
    resolvedOutDir,
    options,
    name: 'projects',
    content: Object.fromEntries(
      contents.map((content) => [content.project.id, nestedOf(content)])
    ),
  });
}

async function exportProjectsSeparate({
  resolvedOutDir,
  contents,
  options,
}: {
  resolvedOutDir: string;
  contents: ProjectContent[];
  options: ExportProps['options'];
}) {
  for (const { project, assets, components, collections } of contents) {
    const projectOutDir = Path.join(resolvedOutDir, `project-${project.id}`);
    await Fs.ensureDir(projectOutDir);

    await exportFile({
      resolvedOutDir: projectOutDir,
      options,
      name: `project`,
      content: project,
    });

    const copied: Asset[] = [];
    const assetOutDir = Path.join(projectOutDir, 'assets');
    await Fs.ensureDir(assetOutDir);
    for (const asset of assets) {
      const assetDestination = Path.join(
        assetOutDir,
        `${asset.slug}.${asset.extension}`
      );
      await Fs.copyFile(asset.absolutePath, assetDestination);
      copied.push({
        ...asset,
        absolutePath: assetDestination,
      });
    }
    await exportFile({
      resolvedOutDir: assetOutDir,
      options,
      name: `assets`,
      content: copied,
    });

    const componentsOutDir = Path.join(projectOutDir, 'components');
    await Fs.ensureDir(componentsOutDir);
    for (const component of components) {
      await exportFile({
        resolvedOutDir: componentsOutDir,
        options,
        name: component.slug,
        content: component,
      });
    }
    await exportFile({
      resolvedOutDir: componentsOutDir,
      options,
      name: 'components',
      content: components,
    });

    const collectionsOutDir = Path.join(projectOutDir, 'collections');
    await Fs.ensureDir(collectionsOutDir);
    for (const { collection, entries } of collections) {
      const collectionOutDir = Path.join(
        collectionsOutDir,
        collection.slug.plural
      );
      await Fs.ensureDir(collectionOutDir);
      await exportFile({
        resolvedOutDir: collectionOutDir,
        options,
        name: `collection`,
        content: collection,
      });
      await exportFile({
        resolvedOutDir: collectionOutDir,
        options,
        name: `entries`,
        content: entries,
      });
    }
    await exportFile({
      resolvedOutDir: collectionsOutDir,
      options,
      name: `collections`,
      content: collections.map(({ collection }) => collection),
    });
  }
}

async function exportProjects({
  outDir,
  projects,
  template,
  options,
}: ExportProps) {
  const core = getCore();
  const projectsToExport: Project[] = [];
  const resolvedOutDir = Path.resolve(outDir);

  if (projects === 'all') {
    const { list, unreadable } = await core.projects.list({ limit: 0 });
    refuseUnreadable(unreadable, 'Projects');
    projectsToExport.push(...list);
  } else {
    for (const projectId of projects) {
      const project = await core.projects.read({ id: projectId });
      projectsToExport.push(project);
    }
  }

  // Every object is read before the first write, so a refusal leaves no
  // part of an export behind
  const contents: ProjectContent[] = [];
  for (const project of projectsToExport) {
    contents.push(await readProjectContent(project));
  }

  await Fs.ensureDir(resolvedOutDir);
  switch (template) {
    case 'nested':
      await exportProjectsNested({ resolvedOutDir, contents, options });
      break;
    case 'separate':
      await exportProjectsSeparate({ resolvedOutDir, contents, options });
      break;
  }
}

/**
 * Writes the export into the caller's own project. It creates `outDir` and
 * writes JSON there, `nested` one file per run, `separate` a folder tree per
 * Project that also copies in every Asset binary as `<slug>.<extension>` and
 * rewrites that Asset's `absolutePath` to the copy. A re-run overwrites but never removes a file
 * for content that is gone, and references inside Entry values stay
 * unresolved ids. Content it cannot read, and a Project under `all`, stop it
 * with `PreconditionFailed` before it writes anything. With `options.watch`
 * it resolves after the first export while a watcher goes on re-exporting.
 *
 * @see ../../docs/export.md
 */
export const exportAction = async ({
  outDir,
  projects,
  template,
  options,
}: ExportProps) => {
  await exportProjects({ outDir, projects, template, options });

  if (options.watch === true) {
    const core = getCore();
    core.logger.info({
      source: 'core',
      message: 'Watching for changes to export Projects',
    });

    watchProjects().on('all', (event, path) => {
      core.logger.info({
        source: 'core',
        message: `Re-Exporting Projects due to ${event} on "${path}"`,
      });
      void runOnChange(() =>
        exportProjects({ outDir, projects, template, options })
      );
    });
  }
};
