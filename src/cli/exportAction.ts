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

async function exportProjectNested({
  projectToExport,
}: {
  resolvedOutDir: string;
  projectToExport: Project;
  options: ExportProps['options'];
}): Promise<
  Project & {
    assets: Record<string, Asset>;
    components: Record<string, Component>;
    collections: Record<
      string,
      Collection & {
        entries: Record<string, Entry>;
      }
    >;
  }
> {
  const core = getCore();
  const projectId = projectToExport.id;
  const { list: assets, unreadable: unreadableAssets } = await core.assets.list(
    { projectId, limit: 0 }
  );
  refuseUnreadable(unreadableAssets, `Assets of Project "${projectId}"`);
  let assetContent = {};
  for (const asset of assets) {
    assetContent = { ...assetContent, [asset.id]: { ...asset } };
  }

  let componentContent: Record<string, Component> = {};
  const { list: components, unreadable: unreadableComponents } =
    await core.components.list({ projectId, limit: 0 });
  refuseUnreadable(
    unreadableComponents,
    `Components of Project "${projectId}"`
  );
  for (const component of components) {
    componentContent = {
      ...componentContent,
      [component.slug]: { ...component },
    };
  }

  let collectionContent: Record<
    string,
    Collection & {
      entries: Record<string, Entry>;
    }
  > = {};
  const { list: collections, unreadable: unreadableCollections } =
    await core.collections.list({ projectId, limit: 0 });
  refuseUnreadable(
    unreadableCollections,
    `Collections of Project "${projectId}"`
  );
  for (const collection of collections) {
    let entryContent: Record<string, Entry> = {};
    const { list: entries, unreadable } = await core.entries.list({
      projectId,
      collectionId: collection.id,
      limit: 0,
    });
    refuseUnreadable(
      unreadable,
      `Entries of Collection "${collection.id}" of Project "${projectId}"`
    );
    for (const entry of entries) {
      entryContent = { ...entryContent, [entry.id]: { ...entry } };
    }

    collectionContent = {
      ...collectionContent,
      [collection.slug.plural]: { ...collection, entries: entryContent },
    };
  }

  return {
    ...projectToExport,
    assets: assetContent,
    components: componentContent,
    collections: collectionContent,
  };
}

async function exportProjectsNested({
  resolvedOutDir,
  projectsToExport,
  options,
}: {
  resolvedOutDir: string;
  projectsToExport: Project[];
  options: ExportProps['options'];
}) {
  if (projectsToExport.length === 1) {
    const projectToExport = projectsToExport[0]!;
    const project = await exportProjectNested({
      resolvedOutDir,
      projectToExport,
      options,
    });
    await exportFile({
      resolvedOutDir,
      options,
      name: `project-${projectToExport.id}`,
      content: project,
    });
  } else {
    let projects: Record<
      string,
      Awaited<ReturnType<typeof exportProjectNested>>
    > = {};
    for (const project of projectsToExport) {
      projects = {
        ...projects,
        [project.id]: await exportProjectNested({
          resolvedOutDir,
          projectToExport: project,
          options,
        }),
      };
    }
    await exportFile({
      resolvedOutDir,
      options,
      name: 'projects',
      content: projects,
    });
  }
}

async function exportProjectsSeparate({
  resolvedOutDir,
  projectsToExport,
  options,
}: {
  resolvedOutDir: string;
  projectsToExport: Project[];
  options: ExportProps['options'];
}) {
  const core = getCore();
  for (const project of projectsToExport) {
    const projectOutDir = Path.join(resolvedOutDir, `project-${project.id}`);
    await Fs.ensureDir(projectOutDir);

    await exportFile({
      resolvedOutDir: projectOutDir,
      options,
      name: `project`,
      content: project,
    });

    const { list: tmpAssets, unreadable: unreadableAssets } =
      await core.assets.list({ projectId: project.id, limit: 0 });
    refuseUnreadable(unreadableAssets, `Assets of Project "${project.id}"`);
    const assets: Asset[] = [];
    const assetOutDir = Path.join(projectOutDir, 'assets');
    await Fs.ensureDir(assetOutDir);
    for (const asset of tmpAssets) {
      const assetDestination = Path.join(
        assetOutDir,
        `${asset.id}.${asset.extension}`
      );
      await Fs.copyFile(asset.absolutePath, assetDestination);
      assets.push({
        ...asset,
        absolutePath: assetDestination,
      });
    }
    await exportFile({
      resolvedOutDir: assetOutDir,
      options,
      name: `assets`,
      content: assets,
    });

    const { list: components, unreadable: unreadableComponents } =
      await core.components.list({ projectId: project.id, limit: 0 });
    refuseUnreadable(
      unreadableComponents,
      `Components of Project "${project.id}"`
    );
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

    const { list: collections, unreadable: unreadableCollections } =
      await core.collections.list({ projectId: project.id, limit: 0 });
    refuseUnreadable(
      unreadableCollections,
      `Collections of Project "${project.id}"`
    );
    const collectionsOutDir = Path.join(projectOutDir, 'collections');
    await Fs.ensureDir(collectionsOutDir);
    for (const collection of collections) {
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
      const { list: entries, unreadable } = await core.entries.list({
        projectId: project.id,
        collectionId: collection.id,
        limit: 0,
      });
      refuseUnreadable(
        unreadable,
        `Entries of Collection "${collection.id}" of Project "${project.id}"`
      );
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

      content: collections,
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
  await Fs.ensureDir(resolvedOutDir);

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

  switch (template) {
    case 'nested':
      await exportProjectsNested({
        resolvedOutDir,
        projectsToExport,
        options,
      });
      break;
    case 'separate':
      await exportProjectsSeparate({
        resolvedOutDir,
        projectsToExport,
        options,
      });
      break;
  }
}

/**
 * Writes the export into the caller's own project. It creates `outDir` and
 * writes JSON there, `nested` one file per run, `separate` a folder tree per
 * Project that also copies in every Asset binary and rewrites that Asset's
 * `absolutePath` to the copy. A re-run overwrites but never removes a file
 * for content that is gone, and references inside Entry values stay
 * unresolved ids. Content it cannot read, and a Project under `all`, stop it
 * with `PreconditionFailed`. With `options.watch` it resolves after the first
 * export while a watcher goes on re-exporting, so the process stays alive.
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
