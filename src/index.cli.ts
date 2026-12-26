#! /usr/bin/env node

import { Command } from '@commander-js/extra-typings';
import * as packageJson from '../package.json' with { type: 'json' };
import {
  configureCore,
  exportAction,
  generateApiClientAction,
  exportContractAction,
  generateTypesAction,
  importContractAction,
  provisionAction,
  startApiAction,
  websiteAddAction,
  websiteMoveAction,
  websiteUpdateAction,
} from './cli/index.js';
import {
  apiStartSchema,
  exportSchema,
  generateApiClientSchema,
  exportContractSchema,
  generateTypesSchema,
  importContractSchema,
  provisionSchema,
  websiteAddSchema,
  websiteMoveSchema,
  websiteUpdateSchema,
} from './schema/index.js';
import { CoreError } from './util/shared.js';

const program = new Command()
  .name('elek')
  .description('CLI for elek.io')
  .version(packageJson.default.version)
  .option(
    '--data-dir <path>',
    'The directory Core reads and writes data in. Overrides the ELEK_IO_DATA_DIR environment variable and defaults to ~/elek.io.'
  )
  .hook('preAction', (thisCommand) => {
    const { dataDir } = thisCommand.opts();
    // Only skip when the flag is absent. An empty string must reach the
    // constructor so it throws instead of silently using another directory.
    if (dataDir !== undefined) {
      configureCore({ dataDir });
    }
  });

program
  .command('generate:client')
  .description('Generates a JS/TS API Client')
  .argument(
    '[outDir]',
    'The directory to generate the API Client in',
    './.elek.io'
  )
  .argument(
    '[language]',
    'The programming language of the generated API Client. Choose "ts" if you bundle it yourself in your TypeScript project, or "js" if you want a ready-to-use JavaScript API Client.',
    'ts'
  )
  .argument(
    '[format]',
    'The output format of the generated API Client. Choose "esm" for ES Modules, or "cjs" for CommonJS. This option is only relevant if you choose "js" as the language.',
    'esm'
  )
  .argument(
    '[target]',
    'The target environment of the generated API Client. Choose this depending on the JavaScript runtime you want to support. This option is only relevant if you choose "js" as the language.',
    'es2020'
  )
  .option(
    '-w, --watch',
    'Watches for changes in your Projects and regenerates the API Client automatically.'
  )
  .action(async (outDir, language, format, target, options) => {
    const props = generateApiClientSchema.parse({
      outDir,
      language,
      format,
      target,
      options,
    });

    await generateApiClientAction(props);
  });

program
  .command('generate:types')
  .description(
    'Generates TypeScript type definitions from Project content models'
  )
  .argument('[outDir]', 'The directory to generate the types in', './.elek.io')
  .argument(
    '[language]',
    'The output language. Choose "ts" for TypeScript source, or "js" to compile to JavaScript with .d.ts declarations.',
    'ts'
  )
  .argument(
    '[projects]',
    'One or more Project IDs, separated by commas. If not provided, all Projects will be used.',
    'all'
  )
  .option(
    '-w, --watch',
    'Watches for changes in your Projects and regenerates types automatically.'
  )
  .action(async (outDir, language, projects, options) => {
    const props = generateTypesSchema.parse({
      outDir,
      language,
      projects,
      options,
    });

    await generateTypesAction(props);
  });

program
  .command('export:contract')
  .description(
    "Exports the Collections and Components of a Project as a theme's elek.contract.json"
  )
  .requiredOption(
    '-p, --project <id>',
    'The ID of the Project to write the Contract of'
  )
  .argument(
    '[outDir]',
    "The directory to write the Contract in, which is the theme's repository",
    '.'
  )
  .option(
    '-n, --name <name>',
    'The name of the Contract, such as "@acme/dealer-site". Kept from the Contract already in the directory when left out, which the first run has none of.'
  )
  // Not `--version`, which the program's own version option answers first
  .requiredOption(
    '--contract-version <version>',
    'The version of the Contract, such as "1.2.0", on every run, because a Project never rewrites a version it keeps.'
  )
  .option(
    '--destination-type <type>',
    'The type of Destination a theme on this Contract is, which is "website". Kept from the Contract already in the directory when left out, which the first run has none of.'
  )
  .option(
    '--author-name <name>',
    'The name of whoever made the theme, such as "Agentur Pagelkau". Kept from the Contract already in the directory when left out.'
  )
  .option(
    '--author-email <email>',
    'An email address to reach them at, such as "hallo@pagelkau.example". An author gives this, a link, or both.'
  )
  .option(
    '--author-url <url>',
    'A link to reach them at, such as "https://pagelkau.example". An author gives this, an email address, or both.'
  )
  .option(
    '--description <text>',
    'What the theme is for, in one language. Needs --description-language, and a run keeps every other language the Contract already carries.'
  )
  .option(
    '--description-language <code>',
    'The language --description is written in, such as "en". Required with it and defaulting to none.'
  )
  .action(async (outDir, options) => {
    const { contractVersion, ...rest } = options;
    const props = exportContractSchema.parse({
      outDir,
      ...rest,
      version: contractVersion,
    });

    await exportContractAction(props);
  });

program
  .command('import:contract')
  .description(
    "Imports a theme's elek.contract.json as a new Project, under the Contract's own Collection and Component ids"
  )
  .argument(
    '[dir]',
    "The directory holding the elek.contract.json, which is the theme's repository",
    '.'
  )
  .requiredOption(
    '--default-language <code>',
    'The language the new Project opens in, such as "en". It supports this one beside every language the Contract carries.'
  )
  .option(
    '-n, --name <name>',
    "The name of the new Project. Defaults to the Contract's name."
  )
  .option(
    '--description <text>',
    "The description of the new Project. Defaults to the Contract's name and version."
  )
  .action(async (dir, options) => {
    const props = importContractSchema.parse({ dir, ...options });

    await importContractAction(props);
  });

program
  .command('api:start')
  .description('Starts the local API')
  .argument('[port]', 'The port to run the local API on', '31310')
  .action(async (port) => {
    const props = apiStartSchema.parse({ port });

    await startApiAction(props);
  });

program
  .command('export')
  .description('Exports locally available Projects to JSON')
  .argument('[outDir]', 'The directory to write the JSON to', './.elek.io')
  .argument(
    '[projects]',
    'One or more Project IDs, separated by commas to export. If not provided, all Projects will be exported.',
    'all'
  )
  .argument(
    '[template]',
    'The template to use for exporting Projects. Choose "nested" to export all Projects in a single, nested file or "separate" to export each Project in a separate folder with individual files.',
    'nested'
  )
  .option(
    '-w, --watch',
    'Watches for changes in your Projects and updates the JSON file automatically.'
  )
  .action(async (outDir, projects, template, options) => {
    const props = exportSchema.parse({
      outDir,
      projects,
      template,
      options,
    });

    await exportAction(props);
  });

program
  .command('provision')
  .description(
    'Provisions a copy of a Project from its remote into the data directory, meant for CI builds'
  )
  .requiredOption('-p, --project <id>', 'The ID of the Project to provision')
  .requiredOption(
    '-u, --url <url>',
    'The remote repository URL to provision from'
  )
  .option(
    '-r, --ref <ref>',
    'The content state to provision: a channel ("release", "preview" or "draft") or an exact Release version. The ELEK_IO_CHANNEL environment variable overrides this option. Defaults to "release".'
  )
  .action(async (options) => {
    // Provisioning never mutates the Project or its remote and must
    // work without a User being set
    configureCore({ isReadOnly: true });
    const props = provisionSchema.parse(options);

    await provisionAction(props);
  });

program
  .command('website:add')
  .description(
    "Adds a website to a Project from its theme's git address, and says what it cannot take yet"
  )
  .requiredOption(
    '-p, --project <id>',
    'The ID of the Project to add the website to'
  )
  .requiredOption(
    '-n, --name <name>',
    'The name of the website, such as "autohaus-ebersfelde.de"'
  )
  .requiredOption(
    '-t, --theme <address>',
    'The git address of the theme the website runs on. Core reads it with your own git access and refuses one carrying a credential.'
  )
  // Not `--version`, which the program's own version option answers first
  .option(
    '--theme-version <version>',
    'The version of the theme to use. Defaults to the newest version tagged at the address.'
  )
  .action(async (options) => {
    const { themeVersion, ...rest } = options;
    const props = websiteAddSchema.parse({
      ...rest,
      ...(themeVersion === undefined ? {} : { version: themeVersion }),
    });

    await websiteAddAction(props);
  });

program
  .command('website:update')
  .description(
    "Brings a theme's newer version to a website of a Project and switches to it, or says what the new version cannot take yet"
  )
  .requiredOption(
    '-p, --project <id>',
    'The ID of the Project the website belongs to'
  )
  .requiredOption(
    '-n, --name <website>',
    'The name of the website, such as "autohaus-ebersfelde.de", or its ID'
  )
  // Not `--version`, which the program's own version option answers first
  .option(
    '--theme-version <version>',
    'The version of the theme to switch to. Defaults to the newest version tagged at its address.'
  )
  .option(
    '--replace-waiting <version>',
    'The version that waits beside the one in use, which another version replaces along with its Mapping. Required while one waits.'
  )
  .action(async (options) => {
    const { themeVersion, replaceWaiting, ...rest } = options;
    const props = websiteUpdateSchema.parse({
      ...rest,
      ...(themeVersion === undefined ? {} : { version: themeVersion }),
      ...(replaceWaiting === undefined ? {} : { replacing: replaceWaiting }),
    });

    await websiteUpdateAction(props);
  });

program
  .command('website:move')
  .description(
    "Moves the theme of a website of a Project to another git address, which every website of the Project on that theme follows. The address it came from stays in the Project's history"
  )
  .requiredOption(
    '-p, --project <id>',
    'The ID of the Project the website belongs to'
  )
  .requiredOption(
    '-n, --name <website>',
    'The name of the website, such as "autohaus-ebersfelde.de", or its ID'
  )
  .requiredOption(
    '-t, --theme <address>',
    'The git address the theme moved to. Core reads it with your own git access and refuses one carrying a credential.'
  )
  .action(async (options) => {
    const props = websiteMoveSchema.parse(options);

    await websiteMoveAction(props);
  });

// Error presentation for every command in one place: actions throw,
// the binary prints the actionable message instead of a stack trace
// and exits non-zero
try {
  await program.parseAsync();
} catch (error) {
  console.error(error instanceof CoreError ? error.message : String(error));
  process.exit(1);
}
