import type { GenerateApiClientProps } from '../schema/index.js';
import {
  flattenFieldDefinitions,
  type Collection,
  type Project,
} from '../index.node.js';
import {
  getCore,
  loadCompiler,
  runOnChange,
  watchProjects,
  AUTO_GENERATED_HEADER,
  toPascalCase,
} from './index.js';
import { generateTypes } from './generateTypesAction.js';
import Path from 'node:path';
import Fs from 'fs-extra';
import CodeBlockWriter from 'code-block-writer';
import assert from 'node:assert';

/**
 * Writes a typed API client to the single `outFile`, overwriting it, from the
 * local Projects and their Collections. No Entry is read.
 *
 * Every Project id, Collection plural slug and flattened field definition is
 * baked into the emitted source, so the client is a snapshot and has to be
 * regenerated when the content model changes. `typesMap` decides which types
 * file each Project's Entry types are imported from.
 *
 * @see ../../docs/api-clients.md
 */
async function generateApiClient(
  outFile: string,
  typesMap: Map<string, string>
) {
  const core = getCore();
  const startedAt = Date.now();
  const writer = new CodeBlockWriter({
    newLine: '\n',
    indentNumberOfSpaces: 2,
    useTabs: false,
    useSingleQuote: true,
  });

  // Pre-compute which entry types each types file provides,
  // so we can write the correct imports up front
  const projects = await core.projects.list({ limit: 0 });
  const entryTypeImports = new Map<string, string[]>(); // typesFile -> entryTypeNames[]
  for (const project of projects.list) {
    const typesFile = typesMap.get(project.id);
    if (!typesFile) continue;

    const collections = await core.collections.list({
      projectId: project.id,
      limit: 0,
      offset: 0,
    });
    const entryTypeNames = collections.list.map(
      (c) => `${toPascalCase(c.slug.plural)}Entry`
    );
    if (entryTypeNames.length > 0) {
      const existing = entryTypeImports.get(typesFile) ?? [];
      existing.push(...entryTypeNames);
      entryTypeImports.set(typesFile, existing);
    }
  }

  // Header
  writer.writeLine(AUTO_GENERATED_HEADER);
  writer.blankLine();

  // Import statements using schemas and types from Core
  writer.writeLine(
    `import { paginatedListOf, getEntrySchemaFromFieldDefinitions, paginationSchema, apiClientSchema, type PaginatedList, type PaginationProps, type ApiClientProps } from '@elek-io/core';`
  );

  // Import entry types for use in return type assertions,
  // and re-export all types for developer convenience
  const typesFileNames = [...typesMap.values()];
  if (typesFileNames.length === 1 && typesFileNames[0]) {
    const typesImport = typesFileNames[0].replace(/\.ts$/, '.js');
    // Import the entry types we reference in the function body
    const allEntryTypes = [...entryTypeImports.values()].flat();
    if (allEntryTypes.length > 0) {
      writer.writeLine(
        `import type { ${allEntryTypes.join(', ')} } from './${typesImport}';`
      );
    }
    // Re-export everything from the types file
    writer.writeLine(`export * from './${typesImport}';`);
  } else {
    // Multiple projects: import and re-export entry types from each file
    for (const [typesFile, entryTypes] of entryTypeImports) {
      const typesImport = typesFile.replace(/\.ts$/, '.js');
      writer.writeLine(
        `import type { ${entryTypes.join(', ')} } from './${typesImport}';`
      );
      writer.writeLine(
        `export type { ${entryTypes.join(', ')} } from './${typesImport}';`
      );
    }
  }
  writer.blankLine();

  // API client function
  writer.writeLine(`/**`);
  writer.writeLine(` * Typed client for the elek.io local API.`);
  writer.writeLine(` * `);
  writer.writeLine(
    ` * Validates its props, throwing a ZodError on a bad baseUrl or apiKey and`
  );
  writer.writeLine(
    ` * on a key it does not know, and needs the local API already running at`
  );
  writer.writeLine(
    ` * baseUrl. Each list() validates the response against the Collection's`
  );
  writer.writeLine(
    ` * field definitions, so an API error response surfaces as a ZodError`
  );
  writer.writeLine(` * rather than as its own envelope.`);
  writer.writeLine(` */`);
  writer.writeLine(`export function apiClient(props: ApiClientProps) {`);
  writer
    .indent(1)
    .write(`const { baseUrl, apiKey } = apiClientSchema.parse(props);`)
    .newLine();
  writer.blankLine();
  writer.indent(1).write(`return {`).newLine();
  writer.indent(2).write(`content: {`).newLine();
  writer.indent(3).write(`v1: {`).newLine();
  writer.indent(4).write(`projects: {`).newLine();
  await writeProjectsObject(writer);
  writer.indent(4).write(`}`).newLine();
  writer.indent(3).write(`}`).newLine();
  writer.indent(2).write(`}`).newLine();
  writer.indent(1).write(`}`).newLine();
  writer.writeLine(`}`);

  await Fs.writeFile(outFile, writer.toString());
  const duration = Date.now() - startedAt;
  core.logger.info({
    source: 'core',
    message: `Generated API Client in "${outFile}" in ${duration}ms`,
  });
}

async function writeProjectsObject(writer: CodeBlockWriter) {
  const projects = await getCore().projects.list({ limit: 0 });

  for (let index = 0; index < projects.list.length; index++) {
    const project = projects.list[index];
    assert(project, 'Project not found by index');

    writer.indent(1).quote(project.id).write(`: {`).newLine();
    writer.indent(2).write(`collections: {`).newLine();
    await writeCollectionsObject(writer, project);
    writer.indent(2).write(`},`).newLine();
    writer.indent(1).write(`},`).newLine();
  }
}

async function writeCollectionsObject(
  writer: CodeBlockWriter,
  project: Project
) {
  const collections = await getCore().collections.list({
    projectId: project.id,
    limit: 0,
  });

  for (let index = 0; index < collections.list.length; index++) {
    const collection = collections.list[index];
    assert(collection, 'Collection not found by index');

    writer.indent(3).quote(collection.slug.plural).write(`: {`).newLine();
    writer.indent(4).write(`entries: {`).newLine();
    writeEntriesObject(writer, project, collection);
    writer.indent(4).write(`},`).newLine();
    writer.indent(3).write(`},`).newLine();
  }
}

function writeEntriesObject(
  writer: CodeBlockWriter,
  project: Project,
  collection: Collection
) {
  writer
    .indent(5)
    .write(`list: async (props?: PaginationProps) => {`)
    .newLine();
  writer.indent(6).write(`paginationSchema.parse(props);`).newLine();
  writer
    .indent(6)
    .write(
      `const entrySchema = paginatedListOf(getEntrySchemaFromFieldDefinitions(`
    )
    .newLine();
  writer.setIndentationLevel(6);
  writer.indent(() => {
    writer
      .write(
        JSON.stringify(
          flattenFieldDefinitions(collection.fieldDefinitions),
          null,
          2
        )
      )
      .write(`,`)
      .newLine();
    writer.write(JSON.stringify(project.settings.language.supported)).newLine();
  });
  writer.setIndentationLevel(0);
  writer.indent(6).write(`));`).newLine();
  writer.blankLine();
  writeFetch(
    writer,
    `/content/v1/projects/${project.id}/collections/${collection.slug.plural}/entries`
  );
  writer.blankLine();
  // The Zod schema validates the shape at runtime, but its inferred type is wider
  // than the generated entry type - the double cast is safe because Zod guarantees
  // the data matches the schema, and the generated type is a strict narrowing of it.
  const entryTypeName = `${toPascalCase(collection.slug.plural)}Entry`;
  writer
    .indent(6)
    .write(
      `return entrySchema.parse(entries) as unknown as PaginatedList<${entryTypeName}>;`
    )
    .newLine();
  writer.indent(5).write(`},`).newLine();
}

function writeFetch(
  writer: CodeBlockWriter,
  to: string,
  method: Request['method'] = 'GET'
) {
  writer
    .write('const response = await fetch(`${baseUrl}')
    .write(to)
    .write('`, ')
    .block(() => {
      writer.writeLine(`method: '${method}',`);
      writer
        .write(`headers: `)
        .block(() => {
          writer.writeLine(`'Authorization': \`Bearer \${apiKey}\`,`);
          writer.writeLine(`'Content-Type': 'application/json'`);
        })
        .newLine();
    })
    .write(`);`)
    .newLine();
  writer.writeLine(`const entries = await response.json();`);
}

async function generateApiClientAs({
  outDir,
  language,
  format,
  target,
}: GenerateApiClientProps) {
  const core = getCore();
  const resolvedOutDir = Path.resolve(outDir);
  await Fs.ensureDir(resolvedOutDir);

  // Generate types first, then import them in the client. They read every
  // Project, Collection and Component and stop on one that cannot be read,
  // so the client below reads nothing they did not
  const typesMap = await generateTypes({ outDir, projects: 'all' });

  const outFileTs = Path.join(resolvedOutDir, 'client.ts');
  await generateApiClient(outFileTs, typesMap);

  if (language === 'js') {
    const compileToJs = await loadCompiler();
    const startedAt = Date.now();
    // Convert file paths into POSIX-style (forward slashes - even on Windows),
    // since tsdown treats these as glob patterns
    // @see https://tsdown.dev/options/entry#using-glob-patterns
    const toPosix = (p: string) => p.split(Path.sep).join(Path.posix.sep);

    // Collect all generated TS files (client + types) as entry points
    const tsFiles = [outFileTs];
    for (const typesFileName of typesMap.values()) {
      tsFiles.push(Path.join(resolvedOutDir, typesFileName));
    }
    const normalizedEntries = tsFiles.map(toPosix);

    // Use tsdown to compile the generated TS files
    // to JS in the specified module format and target environment
    await compileToJs({
      config: false, // Do not use tsdown config file of Core
      // Peer dependencies of the generated client, so they stay imports
      deps: { neverBundle: ['@elek-io/core', 'zod'] },
      entry: normalizedEntries,
      outDir: resolvedOutDir,
      format,
      target,
      platform: 'neutral',
      sourcemap: true,
      clean: false,
      dts: true,
      minify: true,
    });

    // Remove the generated TS sources after compiling to JS
    for (const tsFile of tsFiles) {
      await Fs.remove(tsFile);
    }
    const duration = Date.now() - startedAt;
    core.logger.info({
      source: 'core',
      message: `Compiled API Client and types to JavaScript in ${duration}ms`,
    });
  }
}

/**
 * Writes into the caller's project: it creates `outDir`, then `types.ts` or
 * one `types-{projectId}.ts` per Project plus `client.ts`, overwriting on
 * every run without removing files of Projects that are gone.
 *
 * `language: 'js'` compiles those through the lazily imported optional peer
 * `tsdown` and deletes the `.ts` sources. An install without `tsdown` and
 * `typescript`, and anything Core cannot read, throw `PreconditionFailed`.
 * With `options.watch` it resolves after the first run, leaving a watcher.
 *
 * @see ../../docs/api-clients.md
 */
export const generateApiClientAction = async ({
  outDir,
  language,
  format,
  target,
  options,
}: GenerateApiClientProps) => {
  await generateApiClientAs({ outDir, language, format, target, options });

  if (options.watch === true) {
    const core = getCore();
    core.logger.info({
      source: 'core',
      message: 'Watching for changes to regenerate the API Client',
    });

    watchProjects().on('all', (event, path) => {
      core.logger.info({
        source: 'core',
        message: `Regenerating API Client due to ${event} on "${path}"`,
      });
      void runOnChange(() =>
        generateApiClientAs({
          outDir,
          language,
          format,
          target,
          options,
        })
      );
    });
  }
};
