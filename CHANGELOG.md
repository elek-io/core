# @elek-io/core

## 0.33.0

### Minor Changes

- 3457c72: **A Contract states which type of Destination its theme is, who made the theme and what it is for.** `core.contracts.export()` takes a `destinationType`, an `author` with an email address, a link or both, and a `description` of one text per language. A website takes the type its theme's Contract states, so `core.destinations.create()` names none.
  
  ```typescript
  const contract = await core.contracts.export({
    projectId: project.id,
    name: '@acme/dealer-site',
    version: '1.0.0',
    destinationType: 'website',
    author: {
      name: 'Agentur Pagelkau',
      email: 'hallo@pagelkau.example',
      url: 'https://pagelkau.example',
    },
    description: { en: 'A site for car dealers', de: 'Eine Haendlerseite' },
  });
  ```
  
  - Every one of the three keys is required. `destinationType` names a type and takes no `null`, while `author` and `description` take one, which says the theme states none. An `author` or a `description` left out of `export()` is written as `null`, and Core takes neither from a `package.json`.
  - Core refuses an `email` that is no email address, a `url` that is no `http` or `https` address, and an author with neither of the two. Both are the theme's own claim and nothing about them is verified.
  - `description` carries any set of languages, one included, as a Collection's and a Component's description do, with at most 512 characters per language. `{}` is refused, because `null` already says the theme states none. An import adds no language to a Project for it, because it is what the theme says about itself rather than content.
  - The copy a Project keeps carries all three, so an app shows the type, the author and the description of a website without reading its theme again.
  - The author, the description and the link are content the theme's author wrote, so none of them reaches a log file.
  - `elek export:contract` takes `--destination-type`, `--author-name`, `--author-email`, `--author-url`, and `--description` with `--description-language`. A rerun keeps each value the file states, as it keeps `--name`, and a run with a text and a language sets that one language and keeps the others. The first run needs `--destination-type`. No option clears an author or a description: write `null` into the file, which a rerun keeps.
  - The docs ask a theme's author for the address of the company rather than of a person, because every client Project keeps the Contract in its Git history.
  - See [`destinations.md`](https://github.com/elek-io/core/blob/main/docs/destinations.md#a-contract).
  
  **Breaking: every key that says which member of a closed set an object is reads `type` or `<noun>Type`, and never `kind`.**
  
  - `destinationKindSchema` and `DestinationKind` are `destinationTypeSchema` and `DestinationType`. An application that imports either name imports the new one.
  - A Destination's `kind` is `destinationType`, and the `kind` of a Contract's `origin` is `type`, as in `origin: { type: 'git', url }`. An application that reads `destination.kind` or `origin.kind` reads the new key.
  - The reference issues of an Entry write branch on `issue` rather than on `kind`, as every other issue of Core does, and `refKind` is `refType`. An application that reads the `cause` when `core.entries.create()` or `core.entries.update()` refuses a reference reads the new keys.
  - `DanglingReference.targetKind` is `targetType`. An application that reads the `cause` when a synchronization refuses a dangling reference reads the new key.
  - `core.destinations.create()` takes no `kind` at all, because the Contract states the type.
  - `core.contracts.update()` takes `origin: { type: 'git', url }`.
  
  **Breaking: a Contract or a Contract copy written before these three keys does not read, and there is no migration.**
  
  - A theme's `elek.contract.json` that states no `destinationType` is refused with `BadRequest`, so `core.contracts.readFromTheme()`, `core.contracts.import()`, adding a website from that theme, moving its address and a site's `defineElekConfig()` all stop.
  - A `contracts/{contractId}/{version}.json` copy or a `destinations/{destinationId}/destination.json` written before them does not read either, so `core.projects.upgrade()` refuses with `Conflict`, naming each such Contract and Destination by id and changing nothing.
  - **The hand step.** In every `contracts/{contractId}/{version}.json` of the Project, add `"destinationType": "website"` to the Contract inside the copy, with `"author": null` and `"description": null` for the ones the theme states none of. In every `destinations/{destinationId}/destination.json`, rename `"kind"` to `"destinationType"`, and in every `contracts/{contractId}/contract.json` rename the `"kind"` of `"origin"` to `"type"`. A Project that a Core older than 0.32.0 wrote also needs the hand steps Core 0.32.0 names for `holdsOneEntry` and for the default per language, in its `collection.json` and `component.json` files and in the same copies. Make every edit in one pass and commit once, then upgrade the Project with `core.projects.upgrade()`.
  - **For a theme**, add `"destinationType": "website"`, `"author": null` and `"description": null` by hand to the `elek.contract.json` of every version it tagged, at the commit its tag names, because each copy a Project keeps carries `null` for both. Commit each file and tag its version again. Push each tag to the theme's address with `git push --force <address> v<version>`, because Core reads the tag there and an ordinary push refuses to replace a tag the address already holds. Adding a website reads the version it takes, and moving a theme to another address compares each version a Project keeps a copy of against that copy. Do not export a version again for this. `elek export:contract` writes the Collections and Components the Project holds now, which can differ from those of the copy, and a move then refuses that version. A version that a Core older than 0.32.0 exported also needs `"coreVersion": "0.32.0"` at its top and the hand steps Core 0.32.0 names, in the same file. State an author and a description in the next version you export.
- 2a445f1: **A theme that moved keeps every website on it.** `core.contracts.update({ projectId, id, origin })` changes the git address a Project keeps for a theme, and `elek website:move --project <id> --name <website> --theme <address>` does it in one command. Every website on that theme follows, each keeping its Mapping, the version it uses and the version that waits.
  
  ```bash
  elek website:move --project <id> --name autohaus-ebersfelde.de --theme https://git.pagelkau.example/dealer-site.git
  ```
  
  - Core reads the new address with your own git access and checks there every version the Project keeps a copy of. A version it does not tag, carries another Contract at, or tags without a Contract of that version, is refused with `BadRequest` naming every such version, and an address another Contract of the Project comes from with `Conflict` naming every Contract that comes from it.
  - The address the theme came from stays in the Project's history, in the commits written before the move. The command names every other website of the Project that moved with it.
  - See [`destinations.md`](https://github.com/elek-io/core/blob/main/docs/destinations.md#moving-a-theme-to-another-address).
- f9185a9: **A patch of Core changes the shape of no file it stores, and Core's own suite now holds that rule.** `docs/schema-changes.md` states it, and no check held it before this release. Core carries a committed copy of the shape of every file it stores, and the suite compares each shape with that copy on every change. A difference passes only where a minor or a major release carries it. The `elek.contract.json` a theme holds is in the comparison too.
  
  - `core.util.pathTo` carries three more members, each taking a root of its own in place of the data directory: `projectFileIn(folder)`, the `project.json` of a clone or a provisioned copy, `themeContractFileIn(folder)`, the `elek.contract.json` in a theme's repository, and `copiedAssetsFileIn(astroRoot, alias)`, the record of the Assets one build copied.
  - The three sit on `core.util.pathTo` alone, and no entry point exports them as names of their own.
  - Every path Core builds is the path it built before, and beside those three members this change alters no call, no type and no stored file.
- ecfc9a9: **The Values of a Mapping an editor has not saved yet.** `core.destinations.values()` takes a `mapping` and reads it in place of the one the website has saved, for the Values and for which Entries the website takes. Nothing of it is saved, so an app shows a real Value from the Project's own Entries while the editor is still picking fields.
  
  ```typescript
  const values = await core.destinations.values({
    projectId: project.id,
    id: website.id,
    contractCollectionId: contractCarsId,
    entryId: entry.id,
    mapping: edited,
  });
  ```
  
  - Without a `mapping` the saved one is read, as before. A `mapping` keyed by a Collection or field the Contract does not hold throws `BadRequest`, the way `checkMapping()` refuses one.
  - See [`destinations.md`](https://github.com/elek-io/core/blob/main/docs/destinations.md#checking-a-mapping-before-it-is-saved-and-the-values-it-fills).
  
  **A field that masks a credential in a git address hides exactly the part Core's own refusal goes by.** `addressCredential()` answers which part that is, on the node entry and the browser entry.
  
  - An address Core refuses because it carries a credential now carries the reason `address_carries_credential`, which tells it from an address that holds no theme Core can read. No refusal of an unsafe address repeats the address.
  - See [`git-and-sync.md`](https://github.com/elek-io/core/blob/main/docs/git-and-sync.md#which-part-of-an-address-is-a-credential).
  
  **Core's browser entry now exports the types of what a website cannot take, of a kept theme version and of a Release's preparation.** An app in a renderer branches on them.

## 0.32.0

### Minor Changes

- d43d200: **A `text`, `textarea` or `markdown` field holds its default in each language.** A theme gives its own words, such as a button's label or a footer's heading, as that field's default, one per language, so a German page never starts with the English word. Every other field type keeps one default that goes into every language.
  
  ```typescript
  {
    slug: 'contact-label',
    fieldType: 'text',
    valueType: 'string',
    defaultValue: { en: 'Contact', de: 'Kontakt' },
    // every other key unchanged
  }
  ```
  
  - A language a default leaves out stays empty. Core copies no language into another, so an editor fills it in.
  - `null` is the one way to say there is no default. `{}` is refused, naming the field definition.
  - A default naming a language the Project does not hold is refused, naming the field definition and the language.
  - Each language of a `text` or `textarea` default has to meet the field's `min` and `max`, and each language of a `markdown` default its `features`. The issue names the language.
  - A required field whose default leaves a language empty raises one `missing_required` issue per language, and a tightened constraint one `constraint_violation` per language whose content it refuses. Both carry the new `language` on `EntryTransformIssue`. A `type_mismatch` names no language, and neither does a `dynamic` field's issue, because it holds one list for every language.
  - `defaultValueOf(fieldDefinition, languages)` is exported on the node entry and the browser entry. It gives the Value a new Entry starts with, which an app offering a create form fills from. It replaces the internal `buildDefaultValue()` and never answers `null`.
  - `elek generate:types` writes the default as one slot per language it gives, such as `defaultValue: { en: 'Contact'; de: 'Kontakt' };`.
  
  **Breaking:** a stored `text`, `textarea` or `markdown` `defaultValue` holding one string or one tree does not read, and there is no migration.
  
  - A `collection.json` or `component.json` carrying one does not read, so `core.projects.upgrade()` refuses with `Conflict`, naming each such Collection and Component. A read-only Core and a provisioned copy read a Project an older Core wrote without upgrading it. For them, `core.collections.read()` and `core.components.read()` throw `Internal`, and `list()` answers the entity in `unreadable` rather than in `list`.
  - A theme's `elek.contract.json` carrying one is refused with `BadRequest`, so `core.contracts.readFromTheme()` and adding a website from that theme both stop.
  - **The hand step.** In every `collections/{collectionId}/collection.json` and `components/{componentId}/component.json` of the Project, and in each Collection and Component of every Contract copy under `contracts/{contractId}/{version}.json`, replace each `text`, `textarea` and `markdown` `defaultValue` with a record keyed by language, such as `"Kontakt"` becoming `{ "de": "Kontakt" }`. A default that is already `null` needs no change. The rename to `holdsOneEntry` in this release asks for its own hand step in the same `collection.json` files and Contract copies. Make both edits in one pass and commit once, then upgrade the Project with `core.projects.upgrade()`. For a theme, make both edits in the Project you export its Contract from, not in its `elek.contract.json`. If you do not have that Project, make one with `elek import:contract` before you install this Core. After the upgrade, export the Contract again with `elek export:contract`, commit it and tag that version again.
  - `TextFieldDefinition`, `TextareaFieldDefinition`, `MarkdownFieldDefinition`, the field definitions of a `Contract` and the field definition schemas of `GET /openapi.json` all carry the new shape.
  - A generated API client embeds the field definitions as they are stored, and a generated types file narrows each default to what it holds, so run `elek generate:client` and `elek generate:types` again.
- 93508f6: **elek.io Core is published under the Functional Source License, Version 1.1, MIT Future License**, `FSL-1.1-MIT`, which `LICENSE` carries word for word and `package.json` names by its SPDX id, so npm names it and GitHub links it. Every release of Core also becomes MIT 2 years after it was made available. The license covers elek.io Core. elek.io Desktop gets its own license with its release, and elek.io Cloud its own terms.
  
  **Beside the license, the README answers in a table what an agency or a freelancer, a developer and anybody else can and cannot do with Core.** Building a client's website, app or portal with Core and charging for that work is allowed, so are keeping the code you write for a client closed, running Core on your own servers or a client's as part of your services while each client follows the license too, shipping the API client Core generates in a closed app with this license and the copyright notice beside it, and using Core without paying us. A Competing Use is not, such as a hosted CMS built on Core, and neither is the elek.io name or logo on your own product. Where the table and the license differ, the license decides.
  
  **Below its title and description, the README says that Core is in Alpha** and not ready for production use, with a link to what does not work yet and one to GitHub Discussions, so npm and GitHub both show it above the install command.
  
  No export, type or behavior changes.
- 0654a9c: **An error of Core's own log file no longer ends your application, and Core says what it was.** A rotation, an archive or a removal of a log file that failed used to exit the process with code 1 about 10ms later, silently under the default `log.hasProcessErrorHandlers`, so whatever was not saved was lost. A `logs` directory Core cannot write in ended every start the same way. Core now survives all of them, with the process error handlers on and off, and every other call keeps working.
  
  - Core writes each failure on its own console as an `error` record naming the part and the code: `Error on the log file: ENOSPC. elek.io Core goes on, and only its diagnostics are incomplete.` A command line tool and a build show that line and go on, with nothing to subscribe to. It carries the code rather than the message, which names the log file's own path.
  - `core.logger.fileErrors()` answers each distinct code the log file raised since Core started, or the error's name where it has none, for an application that tells a person its diagnostics are incomplete. It is empty while nothing failed.
  - `core.logger.debug()`, `info()`, `warn()` and `error()` never throw for a log file that failed. A payload that is not valid still throws, as before.
  - `core.logger.tail()` answers the records it could read. A log directory it cannot read holds no log file it can tail, so that answer carries no record rather than the `fs` error of the read, whose message names the directory.
  - A console that cannot be written is the mirror of it. Your application keeps running and the log file holds an `Error on the console: EPIPE` record, because the sink that failed is not the one it writes to. That covers a pipe whose reader went away, which raises on the stream Node hands the console rather than on Core's logger.
  - An uncaught error of your own application still ends it with the process error handlers on, which is what they are for. Only the log file handles them, and a log file that failed is no sink for one, so Core hands them back the moment it fails. Your own handling then takes the uncaught error, or Node's default prints its stack and ends your application.
  - Core does not repair the log file. An error of a transport takes it out of the logger, so later records reach the console alone and the log file keeps the records that reached it, which can stop short of the last ones written. An error of the log file's own stream leaves the transport in place, so the next rotation writes the file again once the cause has cleared.
- 42913e5: **Three of Core's own dependencies moved, `hono` across a major.**
  
  | Dependency                   | From    | To      |
  | ---------------------------- | ------- | ------- |
  | `@hono/node-server`          | 2.1.11  | 2.1.13  |
  | `@scalar/hono-api-reference` | 0.12.30 | 0.12.34 |
  | `hono`                       | 4.13.24 | 5.0.3   |
  
  Five packages they bring moved with them: `@scalar/client-side-rendering` 0.4.29 to 0.4.33, `@scalar/helpers` 0.21.2 to 0.21.5, `@scalar/schemas` 0.23.0 to 0.25.0, `@scalar/types` 0.35.0 to 0.37.0 and `@scalar/validation` 0.6.9 to 0.6.11.
  
  These moves add, remove or rename no export of any entry point and change no public type. Every peer range is as it was, zod's floor included, because `@scalar/types` still asks for `zod@^4.6.7`.
  
  - **`hono` 5 is ESM only and asks for Node 22.12.0 or later.** Core is ESM and runs on Node 24. The local API serves every route as before, and its log records still name the Project, Collection, Entry or Asset a request addressed.
  - **An install resolves one copy of `hono`**, because `@scalar/hono-api-reference` 0.12.34 accepts `hono@^4.12.5 || ^5.0.0`.
  - **`@hono/node-server` 2.1.13 is a security release** of the server the local API runs on, with eight advisories fixed. A request whose path holds a percent-encoded dot segment, such as `%2e%2e`, now gets `400` with an empty body, where the server used to resolve the segment before Core matched a route.
  - **The page `elek api:start` serves at `/` now declares its language**, `<html lang="en">`, and is otherwise the same HTML.
  
  **The reference page at `/` runs on a newer Scalar**, `@scalar/api-reference` 1.89.0 instead of 1.87.1. Core carries that package's browser bundle inside `dist/node`, so a release of Core is what updates it.
  
  - **The bundle is 4.90 MB instead of 4.72 MB.**
  - An operation shows its method, its path and a Test button in a bar under its title, which stays in view while the operation scrolls. Its actions sit beside that bar as icons.
  - The bundle holds an "Open in" menu for ChatGPT, Claude, Perplexity, Grok and Cursor. Core turns it off with `hideOpenInAiLinks`, so the page shows none of it.
  - The page still loads no font and asks no host but the one it came from.
  
  **`chokidar` moved from 6.0.0 to 6.0.1.** Core's CLI carries it inside `dist/cli` for `elek generate:types --watch`, which regenerates on an Entry change as before.
  
  **`docs/api-clients.md` covers TypeScript 7.1.** TypeScript 7.1 compiles generated clients and types without tsdown's deprecation warning, and needs the same `tsconfig.json` as 7.0.
- 33f8a2c: **`core.logger.saveTail()` writes the log tail as a plain text file at the path your application hands it**, so a person can attach the file to a report and read what they send. No network is involved, and no gunzip step either.
  
  ```typescript
  await core.logger.saveTail({ filePath: '/home/you/Desktop/elek-io-log.txt' });
  ```
  
  - The file opens with a comment header saying what it is, which window it covers and what Core dropped or could not read, then carries the records below it, one JSON object per line. The oldest records the ceiling dropped, the lines no record came out of and the log files whose read stopped early are each stated either way.
  - It holds what `core.logger.tail()` holds, because both collect the window through one reader: the same marker, the same 24 hours, the same collapsing of repeated records, the same size ceiling and the same scrubbers. A saved file is the same personal data, so ask for consent before you write one.
  - For `filePath`, a relative path resolves against the working directory of the process, the parent folder has to exist, and a file already there is replaced.
  - It throws `CoreError` of type `BadRequest` for props it refuses, and of type `Internal` for a folder that is missing, one that Core cannot write to, or a `filePath` that is a folder, naming the reason and the path. A log file of Core's own that it cannot read throws nothing, and the header counts it. A log directory it cannot read throws nothing either, and the file holds the header alone, with both counts at 0. Unlike the calls that write a record, it refuses props with a `CoreError` rather than with a `ZodError`.
  - Core opens no Project to write it, so it works in read-only mode and on a provisioned copy. A `filePath` inside a Project is written like any other one, so your application checks where it sends the file.
  - `saveLogTailSchema` and `SaveLogTailProps` are exported on the node entry and the browser entry.
- 54f4885: **A Collection that holds one Entry carries `holdsOneEntry`, not `isSingleEntry`.** The key says how many Entries the Collection holds rather than naming a kind of Collection, because elek.io gives a Collection that holds one Entry no name of its own. Every message about one says that it holds one Entry, in place of Single Entry.
  
  ```typescript
  const contactDetails = await core.collections.create({
    projectId: project.id,
    holdsOneEntry: true,
    // every other key unchanged
  });
  ```
  
  **Breaking:** nothing reads `isSingleEntry` any more, neither on a call nor in a file, and there is no migration.
  
  - A `collection.json` carrying `isSingleEntry` does not read, so `core.projects.upgrade()` refuses with `Conflict`, naming each such Collection. A read-only Core and a provisioned copy read a Project an older Core wrote without upgrading it. For them, `core.collections.read()` throws `Internal` naming the file and `holdsOneEntry`, the key the file misses, and `core.collections.list()` answers the Collection in `unreadable` rather than in `list`. Nothing reads it as a Collection holding a list.
  - A theme's `elek.contract.json` carrying `isSingleEntry` is refused with `BadRequest`, naming the file, so `core.contracts.readFromTheme()` and adding a website from that theme both stop.
  - **The hand step.** In every `collections/{collectionId}/collection.json` of the Project, and in each Collection of every Contract copy under `contracts/{contractId}/{version}.json`, rename the key `isSingleEntry` to `holdsOneEntry`. The default per language of a `text`, `textarea` or `markdown` field in this release asks for its own hand step in the same `collection.json` files and Contract copies, and in every `component.json`. Make both edits in one pass and commit once, then upgrade the Project with `core.projects.upgrade()`. For a theme, make both edits in the Project you export its Contract from, not in its `elek.contract.json`. If you do not have that Project, make one with `elek import:contract` before you install this Core. After the upgrade, export the Contract again with `elek export:contract`, commit it and tag that version again.
  - `Collection`, `CreateCollectionProps`, `UpdateCollectionProps`, the Collections of a `Contract`, the `CollectionChange` of a Release and the `Collection` schema of `GET /openapi.json` all carry `holdsOneEntry`. `elek generate:types` and `elek generate:client` read every Collection of the Project, so both stop until the key is renamed.
- cf96e8e: **A Core opens a Project only with its own major and minor.** An older Core used to read a Project a newer one saved and drop at the next save everything it did not know, committing that. Now `project.json` carries the one Core version a Project has. While its major and minor do not match the installed Core, whichever patch is newer, Core refuses to read, save or delete anything in that Project, apart from the calls below and the upgrade itself.
  
  - `VersionSkew` carries the reason `older_core_version` or `newer_core_version`, so an app says either "upgrade this Project" or "update elek.io".
  - `core.projects.list()` answers such a Project in `unreadable` with that reason, its `name` and its `remoteOriginUrl`, so an app names the Project and can delete it. `core.projects.listOutdated()` answers every Project of an older major or minor.
  - `core.projects.delete()` keeps its own guards and removes a Project that does not open, and `core.projects.getChanges()`, which those guards ask, reads git alone. `core.projects.branches.switch({ branch: 'draft' })` runs on a Project of an older major or minor too, with no options at all, because it commits nothing and discards nothing and `draft` is the branch an upgrade needs.
  - `core.projects.clone()` keeps a Project of an older major or minor and refuses one of a newer, leaving nothing on this computer. `core.projects.synchronize()` reads the remote's own `project.json` before it integrates anything, so a sync no longer pushes back less than a teammate shared.
  - A read-only Core and a provisioned copy read a Project of an older major or minor too, because neither writes into it.
  
  **An upgrade reads every file first and writes almost nothing.** `core.projects.upgrade()` reads every file of the Project with the installed schemas and changes nothing while one does not read. With a remote it takes in what teammates shared before it writes, refusing a remote a newer Core wrote, and then writes `project.json` and the files a migration changes and no other file, so a teammate's edit of any other file meets no conflict. A teammate's upgrade that comes in this way is the upgrade, so it writes nothing of its own. It shares the result in the same step, and a rule of the sync that breaks keeps the upgraded Project without sharing it and says so.
  
  **Breaking: only `project.json` carries a Core version.** Every other file and every object Core answers loses `coreVersion`, which no reader could keep right. A read of a file at a commit migrates from the version that commit's `project.json` names.
  
  ```typescript
  const { list, unreadable } = await core.projects.list({ limit: 0 });
  
  for (const project of unreadable) {
    // "a newer elek.io saved this" or "this Project needs an upgrade"
    console.log(project.name, project.reason, project.remoteOriginUrl);
  }
  ```
  
  An application that read `coreVersion` off an Asset, a Collection, a Component, an Entry, a Contract or a Destination reads it off the Project instead. `core.entries.migrate()`, and the same method of the Asset, Collection, Component, Contract and Destination services, takes that version as its first argument, and `core.references.readEntryFileMigrating()` takes the Project's id before the file path.
  
  **Breaking: a Contract carries one Core version at its top.** `core.contracts.export()` writes the version of the Core that exported it into `elek.contract.json`, and the Collections and Components inside a Contract carry none. Wherever Core reads a published Contract, it refuses one a newer major or minor exported, and one that names no version at all, as every Contract exported before this release does, with the step that writes one: export it again with `elek export:contract`, commit it and tag that version again. The copy a Project keeps carries no version and follows the Project's own `project.json`.

### Patch Changes

- f3ab90b: **Every code block of the documentation names its language**, so code is colored as the language it is written in and a diagram, a tree or a log reads as plain text instead of being colored as code. The two blocks that show the markup Core's markdown defaults render name HTML.
  
  **A block that shows a file names it in a comment on its first line.** The workflow in `docs/provisioning.md` is `.github/workflows/deploy.yml`, the Astro page that lists Assets in `docs/usage.md` is `src/pages/assets.astro`, and in `docs/markdown-content.md` the page with a collected footnotes section is the `src/pages/posts/[slug].astro` above it while the React renderers are `src/components/MdastContent.tsx`. The name reads as a comment on GitHub and in the installed package, and a renderer that takes a file name from a first-line comment shows it as the block's head instead.
  
  No export, type or behavior changes, and every page answers what it answered before.

## 0.31.0

### Minor Changes

- a95f591: **A build reads the content its ref names, or refuses.** Provisioning no longer reads another application's working copy for a Release, and no longer falls back onto the copy in the data directory when it cannot reach the remote, so a deploy cannot publish unreleased or older content without anyone noticing.
  
  - A copy no provisioning marker names, such as the one elek.io Desktop keeps, is read as it is for `ref: 'draft'` only. Every other ref throws `PreconditionFailed` naming the Project, the ref and the ways out: `ELEK_IO_CHANNEL=draft` for the drafts, or `ref: 'draft'` while that variable names no other channel, or another `ELEK_IO_DATA_DIR` for the ref that was asked for.
  - A fetch that fails on an existing copy throws `PreconditionFailed` with git's failure as its `cause`, instead of building that copy behind a warning. For `release`, `preview` and a version the message names pinning the exact version the copy already holds as the way to build without the network. For `draft` it says there is none, because provisioning fetches the drafts on every run.
  - `Unauthorized` still passes through unchanged, and an exact version the copy already holds still skips the remote entirely.
  - A failure after the fetch, such as a checkout that cannot move the copy onto the ref, stops with its own error rather than reading the copy as it stands.
  - Every Astro loader refuses a copy no provisioning marker names while `ELEK_IO_CHANNEL` asks for `release` or `preview`, for a Project declared without a `remoteUrl` as well. An unset variable and `draft` read the copy as it is, so `astro dev` still shows the live drafts of a Project the loaders read on their own. Where `elek()` provisions the Project, those drafts need `ELEK_IO_CHANNEL=draft` or `ref: 'draft'`, because the default `release` refuses that copy.
  - A Project declared with a `ref` and no `remoteUrl` fails the config where it is declared, naming the alias. Only `elek()` reads the ref, and it provisions from the remote.
  
  **Breaking:** `ProvisionSource` loses `local-fallback` and `ProvisionResult` loses `warning`, which nothing can set any more.
  
  ```typescript
  const { project, source } = await core.projects.provision({
    id: '<project-id>',
    url: 'https://github.com/acme/website-content.git',
  });
  ```
  
  An application that read `warning` to show the fallback drops that branch, and one that matched `'local-fallback'` catches the `PreconditionFailed` instead.
- 205876c: **A call refuses a key it does not know, naming it, rather than dropping it.** The top level of a call's props is a closed set now, on every surface but the two named below, so a misspelled key fails with `BadRequest` instead of making Core do something other than what you asked. `read({ commitHsh })` used to answer the Entry as it is now, and `check({ isWaitingVerison: true })` used to check the version in use. One refusal names every key the call does not know, beside everything else that is wrong with the props, and the `ZodError` on the `cause` carries them in `keys`.
  
  **What to change in your code.** A call that passes a whole object it read is refused, because a Project, an Asset, a Collection, a Component and an Entry each carry `objectType`, `coreVersion`, `created` and `updated`, which no call takes. A Project also carries `version`, `remoteOriginUrl` and `isProvisioned`, and an Asset `extension`, `mimeType`, `size` and `absolutePath`, which their `update()` does not take. Pass the keys the call names:
  
  ```typescript
  const collection = await core.collections.read({ projectId, id });
  
  // Refused, naming those four keys
  await core.collections.update({ ...collection, projectId, icon: 'newspaper' });
  
  // Taken, the keys update() names
  await core.collections.update({
    projectId,
    id: collection.id,
    name: collection.name,
    slug: collection.slug,
    description: collection.description,
    icon: 'newspaper',
    fieldDefinitions: collection.fieldDefinitions,
    entryTitleFieldDefinitionId: collection.entryTitleFieldDefinitionId,
  });
  ```
  
  TypeScript does not check a key in a spread, so the compiler says nothing about either line. The local API answers `422` for a query parameter it does not know, naming it the same way, and a generated API client refuses an unknown key in `apiClient({ baseUrl, apiKey })` once it is generated again, while the pagination of its `list()` refuses one at once. `core.logger` refuses one as well, with the `ZodError` itself rather than a `CoreError`, the same way it already refuses a `source` it does not know.
  
  Reading a file is not a call, so the refusal of an unknown key never stops a Project an older Core wrote from reading or upgrading. Two surfaces parse no props and still take a key they do not know: `core.git` with its options objects, and `core.references.findEntriesReferencing()`. `core.git.tags` is not part of this and refuses one. `docs/error-handling.md` says what each one does with such a key. An object nested in the props can also drop a key it does not know, such as `portt` in the `localApi` of `core.user.set()`.
- cce91c8: **A Release names every object Core could not compare with the last Release, and goes out as a major while there are any.** A diff compared a file one side holds in a shape this Core cannot read by its content alone and added no bump for it, so a change inside such an object reached a site as a patch. Those objects are now named in `unreadable`, and that makes the Release a major.
  
  ```typescript
  const prepared = await core.releases.prepare({ projectId: project.id });
  prepared.unreadable; // [{ objectType: 'collection', id, type: 'BadRequest', message }]
  prepared.bump; // 'major' while it has items
  ```
  
  - `ReleaseDiff` gains `unreadable: UnreadableProjectObject[]`, empty when every object read. An object literal typed as one needs the key. `prepare()` and `changes()` both answer it, so a past Release says what it could not compare too.
  - `UnreadableProjectObject` is new: the `id`, `type`, `reason` and `message` every list answers an unreadable object with, the `objectType` beside them, and the `collectionId` of an Entry or the `version` of a Contract copy. A synchronization refused over files Core cannot read carries the same shape on its `cause`.
  - `prepare()`, `create()` and `createPreview()` throw `PreconditionFailed` with the reason `unreadable_objects` while the content to release holds an object this Core cannot read, naming each one and what to do with it. A Release may carry no object the Core that cuts it could not read, not even one the last Release carries with the same bytes. `unreadable` leaves that one out, because no later Release can repair the file the last one carries, so the major names a change inside an object alone.
  - An object whose file holds a newer `coreVersion` than this Core, such as one a newer Core created, is one of those objects, with `VersionSkew` as its `type`. Nothing in it is broken, so the refusal names the dependency update for it rather than a repair. A Project that holds such a file releases nothing until the `@elek-io/core` dependency is at least the version the item names, or the object is gone. The read of the working copy still answers such a file, so a site's build takes it.
  - No Entry is ever in `unreadable`. An Entry's whole file says whether it changed, so a Release that only rewrote its shape is a `modified` Entry as before.
  - A file git cannot hand over, which a damaged object store leaves behind, is one Core cannot read rather than an object added on the one side and deleted on the other. A Release no longer drops such an object.
- 517d126: **An Astro site's build takes the Assets the content it reads references, and no others, and it says which files it made public.** A build copies no Asset an editor keeps in the Project for another reason, and removes a file it copied once the last reference to that Asset is gone.
  
  ```typescript
  // src/content.config.ts
  export const collections = {
    ...(await elekCollections(config, {
      collections: { website: ['pages', 'posts'] },
      assets: { website: true },
    })),
  };
  ```
  
  - A reference counts wherever it sits: a reference field, a field of a Component item, or an `assetReference` node of a markdown field. Core's own value walker finds them, the one the delete and the sync gate read through, so each of the three counts for a build exactly as it counts for those two. An `assetReference` in a fixed Value of a website's Mapping counts for a build alone, because neither gate reads a Destination.
  - The Collections under `collections` are what a build reads, so one you leave out publishes nothing. A theme that wants every Asset of a Project, a gallery for example, reads a Collection that references them.
  - On a site built on its own Contract the Entries are the ones the website takes and the Values are the ones its Mapping fills, so an Asset only an Entry the website leaves out points at stays out too.
  - Every file below the public directory can be downloaded and indexed whether a page links it or not, so the build lists each one by its address on the site in its `[elek-assets]` output. An image is not among them, it reaches the output only where a page imports it.
  - An Asset whose last reference is gone leaves the site on the next build, on a checkout an earlier build already wrote into as well, as long as that build kept the record. The build keeps a record of what it wrote in `src/elek/<alias>/copied-assets.json`, and removes only files a build of that Project wrote, never a file of your own in a shared directory. A record that is there and cannot be read refuses the build, naming the file and the two directories to delete. Where Astro's own `publicDir` lies outside the Astro project, the build records nothing it writes there, so it removes none of those files, and it says so in a warning.
  - **A checkout an earlier version built holds no such record**, so the first build in it removes nothing that version copied and keeps publishing those files. It says so in a warning naming the image and the public directory. Delete the files an earlier build copied in both once, then build again, and a file of your own in either of them is none of them.
  - A reference to an Asset the Project does not hold stops the build with `Conflict`, naming every Entry and field slug that holds one. The build names each Entry and slug once per Asset, so the same field in two Component items of one Entry is named once. An Entry's own Value never holds such a reference through Core, because a write and a sync both refuse it.
  - In `astro dev` an Assets collection follows the Entries of the Collections it was named beside the Project's Assets, so an Asset comes in without a restart as soon as an Entry the site reads references it.
  
  **`elekAssetsLoader` takes a required `collections`, which breaks a loader you declared yourself.** Name every Collection the site reads there, by plural slug or id, the same two `elekCollections()` takes. An empty list fails where you declared the loader, and so does naming a Project under `assets` while naming none of its Collections under `collections`, because nothing would be copied. The bare `elekCollections(config)` fails the same way on a Project that holds no Collection at all, and says to add the Collection the site reads to the Project.
  
  ```typescript
  websiteAssets: defineCollection({
    loader: elekAssetsLoader({
      config,
      project: 'website',
      collections: ['pages', 'posts'],
    }),
  }),
  ```
  
  **A directory Astro cannot use now fails the build with `BadRequest` before anything is copied, naming each setting**, where every Asset in it used to be stored with `src` or `href` null and a warning. `imageDir` has to stay inside the Astro project and outside Astro's own `publicDir`, which publishes the original of every image beside the processed copy, and `publicDir` has to stay inside Astro's own `publicDir`. So a site that renames Astro's own `publicDir` names a `publicDir` inside it rather than keeping the default.
- 65449f3: **A Collection or Component slug claim is refused while Core cannot read an object of that kind.** `core.collections.create()`, `core.components.create()` and an `update()` that changes the slug throw `PreconditionFailed` with the reason `unreadable_objects`, naming each Collection, or each Component, the Project holds and Core cannot read. A slug can only be kept free against the objects Core reads, so a write before this release could take the slug a file nobody can read carries. `core.assets.create()` and `core.assets.update()` refuse the same way.
  
  ```typescript
  const refused = await core.collections
    .create({ projectId: project.id, ...collectionProps })
    .catch((error: unknown) => error);
  // PreconditionFailed, reason 'unreadable_objects'. Its cause holds each
  // Collection the way collections.list() answers it in unreadable
  ```
  
  - A write that keeps an object under its own slug claims none, so it goes through while the repair waits, and so does every read, list and delete. The Project stays open to repair.
  - An object of one kind never refuses a write of the other kind, because a slug is unique per kind and each kind has a map of its own.
  - Once the file reads again the next claim goes through, without restarting Core. Deleting the object through Core frees its slug the same way.
  
  **A taken slug names every object that holds it.** A slug claim through `create()`, or through an `update()` that changes the slug, throws `Conflict` naming every Collection, Component or Asset that holds the slug, by id, with those ids on the `cause`. For a Collection and a Component it named the first holder only and carried no `cause`. More than one holder comes from a writer outside Core, such as a merge. Neither refusal carries the slug, which is made from a name a User typed.
  
  **A create from a theme refuses the same way, before it writes anything.** `core.destinations.createCollection()` claims a Collection slug, and the slug of every Component the theme's fields need it to write, so one refusal names the Collections of the Project that do not read and, where it writes a Component, the Components too. `core.destinations.createFieldDefinition()` claims only the slug of a Component it writes, so it names the Components.
  
  **A running Core sees an object another writer added at the next rebuild of its slug index**, because a claim reads the map it has rather than listing the Project again. `core.projects.synchronize()` refuses a merged tree holding two objects under one slug.
  
  See `docs/storage-layout.md` and `docs/destinations.md`.
- 19ec05d: **Three of Core's own dependencies moved.**
  
  | Dependency                   | From    | To      |
  | ---------------------------- | ------- | ------- |
  | `@hono/zod-openapi`          | 1.6.3   | 1.6.4   |
  | `@scalar/hono-api-reference` | 0.12.28 | 0.12.30 |
  | `hono`                       | 4.13.23 | 4.13.24 |
  
  Four packages they bring moved with them: `@scalar/client-side-rendering` 0.4.27 to 0.4.29, `@scalar/helpers` 0.21.0 to 0.21.2, `@scalar/schemas` 0.22.1 to 0.23.0 and `@scalar/types` 0.34.1 to 0.35.0.
  
  These moves add, remove or rename no export of any entry point and change no public type. Every peer range is as it was, zod's floor included, because `@scalar/types` still asks for `zod@^4.6.7`.
  
  `hono` stays on the 4 line. `@scalar/hono-api-reference` 0.12.30 declares `hono@^4.12.5`, so hono 5 would leave that peer unmet and make an install resolve two physical copies of hono.
  
  **The reference page `elek api:start` serves at `/` runs on a newer Scalar**, `@scalar/api-reference` 1.87.1 instead of 1.86.1. Core carries that package's browser bundle inside `dist/node`, so a release of Core is what updates it.
  
  - **The bundle is 4.72 MB instead of 4.73 MB.** Scalar moved the API Client's read-only responses onto its own code block and left CodeMirror's CSS and HTML modes out of the file.
  - **The bundle now carries Scalar's own MIT license text.** The notice beside it already names that license, and the Apache 2.0 license of the parser Scalar vendors into the file.
  - A response's code block renders a long body in a viewport and highlights it as it arrives, a response description keeps its Markdown, and the search, the sidebar and the links below the API title behave differently in several places.
  - The page is served as the same HTML, byte for byte. The bundle names no host it did not name before and still no font file, and the OpenAPI document behind the page is unchanged.
- 739c2ee: **`ELEK_IO_READ_ONLY` takes `true` and `false`, and refuses anything else.** A value Core does not know used to count as false, so `TRUE`, `1` or `yes` left Core writing where it was meant to only read. Such a value now stops the constructor with a `CoreError` of type `BadRequest`, naming both values it takes and the one it got. An empty or whitespace-only value still counts as unset. The `isReadOnly` option still wins over the variable, and Core then leaves it unread.
  
  **The constructor names every unusable `ELEK_IO_` value it reads in one refusal.** It used to throw at the first one, so an environment with two mistakes in it took two runs to find them both. The message opens with `elek.io Core cannot use its environment:` and lists each unusable value on a line of its own, a single one included, so code that compared the whole old message no longer matches it.
- 1d6bd11: **An Asset keeps the name it was given and carries a slug of its own beside it.** `core.assets.create()` and `core.assets.update()` take a required `slug` and store `name` as it was typed, trimmed at its ends. A Core before this release ran `name` through its slugifier, so `"My Logo"` was stored as `"my-logo"`, and `"写真"` became an empty name that failed the file's own schema.
  
  ```typescript
  const asset = await core.assets.create({
    projectId: project.id,
    filePath: Path.resolve('./logo.png'),
    name: 'My Logo',
    slug: 'my-logo',
    description: 'The company logo',
  });
  ```
  
  What the slug is and what it does:
  
  - 1 to 128 chars, lowercase with hyphens, no reserved values, and unique within the Project. Core never derives one from the name, so suggest one in your own interface as you do for a Collection or a Component.
  - `create()`, and an `update()` that changes it, throw `Conflict` naming every Asset that holds it by id, with those ids on the `cause`. Neither message carries the slug, which is made from what a User typed.
  - It names the Asset's file where the Asset leaves the Project: `<slug>.<extension>` in a site `elekAssetsLoader` builds and in a `separate` export. Inside the Project the binary keeps `lfs/<id>.<extension>`.
  - A changed slug moves the address of the file a site serves at the next build, as a renamed Entry slug moves its page, and counts as a `metadataChanged` patch in a Release's diff.
  - `core.projects.synchronize()` refuses a merged tree holding two Assets under one slug, with `Conflict` carrying `{ objectType: 'asset', ids }`, as it does for two Collections or two Components.
  
  **An older Project has to add the key to every `assets/<id>.json` by hand.** There is no migration. The older Core had slugified the name, so copy `name` into `slug`:
  
  ```diff
     "name": "my-logo",
  +  "slug": "my-logo",
     "description": "The company logo",
  ```
  
  Two Assets that were left under one name need two different slugs, because a slug is unique within the Project. A name that is a reserved slug, such as `settings`, or longer than 128 chars is no slug either, so pick another one for that Asset.
  
  Until the key is there the Asset is one Core cannot read: `assets.list()` answers it in `unreadable` and leaves it out of `list`, `assets.read()` throws `Internal`, and `projects.upgrade()` refuses the whole Project with `BadRequest`. A sync and a site build refuse as they do for any file Core cannot read, see `docs/git-and-sync.md`.
  
  **A write that claims a slug is refused meanwhile**, with `PreconditionFailed` and the reason `unreadable_objects`, naming each Asset that does not read. That is `assets.create()` and an `assets.update()` that changes the slug, because Core cannot keep a slug free that it cannot read. An `update()` that keeps the Asset under its own slug still goes through, so the Project stays editable while the repair waits.
  
  A running Core sees the repaired file at once, because it keeps no content of a file that did not read. Commit the edit, through `core.git` for one, because a sync refuses uncommitted changes. A read at a `commitHash` an older Core wrote keeps failing afterward, because the Project's history still holds the file without the key.
  
  See `docs/asset-management.md`.

## 0.30.0

### Minor Changes

- 536e04c: **A Mapping fills each field of a Contract in one of four ways, so a theme's field takes what the Project holds however the two are shaped.** `fill` says which way, and a field filled from one field definition of the Project is one of them.
  
  ```typescript
  await core.destinations.update({
    projectId: project.id,
    id: website.id,
    mapping: {
      collections: {
        [contractCarsId]: {
          from: {
            collectionId: vehicles.id,
            where: [{ fieldDefinitionId: status.id, equals: ['for-sale'] }],
          },
          fields: {
            [contractTitleId]: {
              fill: 'combined',
              fieldDefinitionIds: [make.id, model.id],
              separator: ' ',
            },
            [contractStatusId]: {
              fill: 'options',
              fieldDefinitionId: status.id,
              options: [{ from: 'for-sale', to: 'available' }],
            },
            [contractBodyId]: {
              fill: 'field',
              fieldDefinitionId: body.id,
            },
          },
        },
      },
    },
  });
  ```
  
  - `fixed` takes a Value typed into the Mapping, in every language of the Project, and the field's own rules are read against it. A reference and Component items cannot be fixed, their ids belong to one Project.
  - `combined` joins the Values of two field definitions or more into one text per language, leaving out the ones holding nothing there. A row one of whose field definitions is gone fills nothing and is reported, rather than joining what is left.
  - `options` matches each option of a `select` field onto an option of the Contract's own, once in the Mapping rather than per Entry. Two rows starting from one option are refused with `BadRequest` naming it.
  
  **A website takes the Entries its Mapping's conditions let through, such as only the cars for sale.** `from.where` holds the conditions an Entry has to meet, all of them, and a Collection without one gives the website every Entry of it. An Entry the website leaves out raises nothing in a check and reaches no site, and one it takes while pointing at an Entry it leaves out is reported, because a page of it would link to something the website does not hold.
  
  **The check says why a field cannot be filled the way it is mapped, before any Entry is read.** Two issues join the ones a Destination reports, `does_not_fit` for a Value of another kind, a fixed Value the field refuses, fields joined into a field taking no text, a condition on a Value there is nothing to compare and a Single Entry of the Contract filled from a Collection holding a list, and `option_not_matched` for an option of the Project's field that becomes none of the Contract's. `reference_not_taken` joins them for an Entry pointing at one the website does not take.
  
  ```typescript
  const issues = await core.destinations.checkMapping({
    projectId: project.id,
    id: website.id,
    mapping: edited,
  });
  const values = await core.destinations.values({
    projectId: project.id,
    id: website.id,
    contractCollectionId: contractCarsId,
    entryId: entry.id,
  });
  ```
  
  `checkMapping()` answers what a Mapping that is not saved yet leaves the Contract without and reads no Entry, so an app checks what an editor is building before it saves it. `values()` answers one Entry's Values keyed by the field slugs of one Collection of the Contract, every way of filling applied, which is the shape a site reads and what an editor mapping a field sees of their own content. `update()` saves whatever a Mapping leaves unfilled, so an editor maps in steps, and the one Mapping it refuses is one filling a Collection or a field its Contract does not hold. Its `BadRequest`, and that of `checkMapping()`, names every such row, of both Mappings when an `update()` is given both, each on the `cause` as `{ destinationId, version, contractCollectionId, contractFieldDefinitionId }`, the last left out for a Collection.
  
  **A website creates the Collection or the field its theme needs and the Project has nothing for, and the Mapping points at it right away.**
  
  ```typescript
  await core.destinations.createCollection({
    projectId: project.id,
    id: website.id,
    contractCollectionId: contractCarsId,
  });
  ```
  
  - `createCollection()` writes the Collection the theme states with the Components its `dynamic` fields need, and `createFieldDefinition()` adds one field of the theme to the Collection of the Project filling its Collection.
  - Every id is the Project's own, and the names, slugs, labels, descriptions, default values and rules are the theme's, the field definition titling the created Collection's Entries included. A field a create writes that points at another Collection of the Contract points at the Collection of the Project filling it then, and one pointing at its own Collection at the created one.
  - No Collection, Component or field definition the Project already holds is replaced. One the Project already carries under the theme's slug throws `Conflict` naming it, and so does a Collection or field of the Contract something already fills. A Component this website created from its theme before is used again rather than created twice, and it is recorded as this website's the moment it is written, so a `createFieldDefinition()` that refuses afterwards leaves a call made again that Component to use.
  - A `createCollection()` that does not finish is undone down to the commit it started on: the Components it wrote, the Collection and the Mapping filled from it go together. The same call made again starts the create over rather than refusing on one of them.
  - A `createFieldDefinition()` undoes a Component whose record did not land the same way. A failure of either undo is logged and leaves what the create wrote in place, so that Project wants a `git reset` by hand. A call made again before that uses the Components the website recorded, and throws `Conflict` on a Collection, or an unrecorded Component, it finds under the theme's slug.
  - `createdCollections()` answers which Collections the website created from its theme, so an app groups them under the website, and leaves out one deleted since.
  - Adding a required field of the theme to a Collection that already holds Entries throws `Conflict`, the way a field definition change does, naming every Entry needing the Value. Send that Value per Entry under `resolutions`.
  
  An Astro site reads all of it: the Values the way the Mapping fills them and the Entries its conditions let through. A site whose website leaves an Entry out never renders a page for it, and the build stops naming an Entry it takes that points at one it does not.
- cf8dc91: **A Release is refused while a website of the Project cannot take one of its Entries.** Every Destination is checked against what `draft` holds before a Release is tagged, and `prepare()` answers the same items before the editor starts one. A Destination this Core cannot read refuses the Release, and `prepare()` with it, as `PreconditionFailed` with the reason `unreadable_objects`.
  
  ```typescript
  const prepared = await core.releases.prepare({ projectId: project.id });
  prepared.destinationIssues; // each Entry a website cannot take, and why
  ```
  
  - `prepare()` returns a `ReleasePreparation`, which is the `ReleaseDiff` it answered before plus `destinationIssues`, empty while nothing stops the Release.
  - `create()` and `createPreview()` throw `Conflict` while anything is left, with every item on the `cause` in the shape `core.destinations.checkAll()` answers. Nothing is written first, so the call is retried once the Mapping covers the rest.
  - It holds from the moment a website is added. A field definition or a Collection a website needs that is deleted stops the next Release and is named.
  - A version of a theme waiting beside the one a website uses never stops a Release, and neither does a Contract no website follows.
  - A Project without a Destination releases as it did before, and its `destinationIssues` is an empty array.
  
  **What a Release changes names the websites of the Project and the Contracts it keeps**, beside the Collections, Components, Assets and Entries it named before.
  
  - `destinationChanges` reports a website added, gone or renamed, the version of its theme's Contract it uses, its Mapping, the version waiting beside it and what it created from its theme.
  - `contractChanges` reports a Contract the Project keeps, one it keeps no longer, its name and each copy of a version it gained.
  - A website or a Contract that is gone, and either of them renamed, is a major bump, because a site naming that website by name, or stating that Contract's old name in its own, can no longer build. Everything else either of them holds is a patch, while either of them added and a copy of a version the Project gained are a minor.
- 270188e: **A theme states what it needs as a Contract, exported from the Project it was built against rather than written by hand.** A Contract is a set of Collections and Components in Core's own schemas, plus a name and a version. There is no second way to define a field, so every field type, constraint and validation rule a Collection has, a Contract has too.
  
  ```bash
  elek export:contract --project <id> --name @acme/dealer-site --contract-version 1.0.0
  ```
  
  It writes `elek.contract.json` into the directory you name, which defaults to the current one, so it lands in the theme's own repository next to the code it describes. Run it again after the Project changed and the Contract follows, keeping the name the file already carries unless you pass a new one. The first run has no file to read it from and needs `--name`. `--contract-version` is required on every run, because a Project never rewrites the copy of a version it keeps, so a changed Contract is a new version. The option is `--contract-version`, because `--version` answers with the CLI's own version.
  
  - A field definition pointing at a Collection or Component the Project does not hold throws `BadRequest` naming it, rather than writing a Contract whose references lead nowhere.
  - A Contract carries the Collections and Components whole: their names, slugs and descriptions, each Collection's icon, whether it is a Single Entry and which field definition titles its Entries, and the labels, descriptions, default values and validation rules of their field definitions, in every language of the Project. No Entry, Asset or Value goes with it.
  - Read a Contract before it goes into a repository other people can see. A Collection named after one client, or a description written for the office, leaves the Project with it.
  - A Contract states no languages, so a theme takes every language the Project holds. Keep the theme's own words, such as a button's label, in a Collection of the Project rather than in its code, so an editor translates them like every other Value.
  
  **`elek import:contract` makes a new Project from a theme's `elek.contract.json`, under the Contract's own Collection and Component ids.** Field definition ids are what a Mapping binds to, so a theme's author changes the Contract in that Project and exports the next version with the ids every website already maps.
  
  ```bash
  elek import:contract --default-language en
  elek export:contract --project <id> --contract-version 1.1.0
  ```
  
  - `core.contracts.import({ contract, name, description, defaultLanguage })` does the same from code. The Project supports every language the Contract carries and `defaultLanguage`, and holds no Entry, Contract or Destination.
  - A duplicate id or slug, a reference the Contract does not hold and Components pointing at each other in a ring throw `BadRequest` before anything is written. A write that fails once the Project exists removes it again.
  
  **`core.contracts` reads a theme's Contract from its git address, at the newest version it tagged.** A theme releases a version by tagging it `v<version>` with an `elek.contract.json` carrying that same version. A pre-release is taken only when it is named.
  
  ```typescript
  const theme = await core.contracts.readFromTheme({
    url: 'https://github.com/acme/dealer-site.git',
  });
  ```
  
  Core lists the tags, then fetches the one commit into a scratch repository under `tmp/`, which it removes again. Nothing is checked out and no Project is touched. An address that tagged no version throws `PreconditionFailed` with the reason `theme_without_version`, one whose version holds no `elek.contract.json` throws `NotFound`, and a file that is no Contract, does not parse as JSON or carries another version than its tag throws `BadRequest`. An address nothing answers at throws `Internal` saying the theme could not be read there, with the git command that failed on the `cause`.
  
  **Core reads a theme's address with your own git access and never with `ELEK_IO_REMOTE_ACCESS_TOKEN`.** It is the one git call that gets no token of Core's, because the address is kept in the Project and a credential must not be. A public theme needs nothing, and a private one answers to your own SSH key or git credential helper, with prompts off so a theme you have no access to fails with `Unauthorized` rather than hanging. The message names your own access and sends you to whoever maintains the address.
  
  Three shapes of address are refused before git runs, each `BadRequest`, so `core.destinations.create()` never writes one into the Project:
  
  - A password under any scheme, and a user alone under http or https, as in `https://user:token@host/org/repo.git`. `ssh://git@host/org/repo.git` is accepted, because an SSH user is part of the address rather than a credential, as it is in `git@host:org/repo.git`.
  - A remote helper address such as `ext::sh -c ...`, which git runs as a command, and anything starting with `-`, which git reads as one of its own options.
  - A path on the machine that is not absolute, such as `./dealer-site.git`. Core lists the tags from one directory and fetches the commit from another, so a relative path would name two different repositories.
  
  **`core.destinations` adds a website to a Project from its theme's git address.** A Destination is one place a Project's content goes, named by its `kind`, and a website is the one kind there is. It is shown by its own name, such as `autohaus-ebersfelde.de`.
  
  ```typescript
  const website = await core.destinations.create({
    projectId: project.id,
    kind: 'website',
    name: 'autohaus-ebersfelde.de',
    url: 'https://github.com/acme/dealer-site.git',
  });
  ```
  
  - The Project keeps each Contract once per address, with a copy of every version a website uses, so it stays self-contained and offline. A second website on one theme shares that Contract, and removing one leaves it to the others.
  - The Mapping starts out filling every field of the Contract whose id one of the Project's own field definitions carries, which is what a Contract exported from that Project gives. Nothing is guessed.
  - The CLI does it too, and prints what the website cannot take yet. It exits non-zero while anything is left, and the website stays so you can map the rest. It writes and commits in the data directory, on the Project's `draft` branch, and a synchronize takes it to the remote.
  
  ```bash
  elek website:add --project <id> --name autohaus-ebersfelde.de --theme https://github.com/acme/dealer-site.git
  ```
  
  - `--theme-version` pins a version rather than taking the newest tagged one. It is not `--version`, which answers with the CLI's own version.
  - `read()`, `update()`, `delete()`, `list()` and `count()` complete the set, the calls and shapes `core.collections` has. An update replaces the Mapping, renames the website, or both, and never changes the version in use.
  - `read()` takes a `commitHash` to read a website as it was then, `history()` lists the commits that wrote it, and `isDestination()` says whether an object is one. A `destination.json` and a `contract.json` an older Core wrote both migrate, with every other file of a Project.
  - A name another Destination already carries throws `Conflict`, a `kind` Core does not know `BadRequest`, and every refusal happens before anything is written.
  - A `destination.json` says everything Core writes into it, so one that leaves a field out is refused when it is read rather than read with a default. A Mapping says how each field is filled and which Entries it takes, and leaves nothing to Core.
  
  **`check()` and `checkAll()` say what a website cannot take**, one Entry or every Entry of every mapped Collection, as an array that is empty when it fits.
  
  | `issue` | What is wrong |
  | --- | --- |
  | `collection_not_mapped` | No Collection of the Project fills a Collection the Contract names, or the Mapping fills it from a Collection the Project no longer holds |
  | `field_not_mapped` | No field definition fills a required field of the Contract, or the Mapping fills a field, required or not, from a field definition its Collection no longer holds |
  | `reference_not_mapped` | A mapped reference field points at a Collection of the Contract that nothing fills |
  | `missing_required` | The Entry holds no Value for a required field of the Contract |
  | `constraint_violation` | The Entry's Value does not satisfy the Contract's field definition |
  
  - The first three are about the Mapping and come back whatever the Entries hold, so `checkAll()` reports each once.
  - The last two name both sides, the Contract's field and the Project's own `collectionId`, `fieldDefinitionId` and `fieldSlug`, so an app can open the Entry at the field that raised it. They are spelled like the issues a field definition change raises, so an app words both the same way.
  - The Mapping is read against the Collections the Project holds now, so an entry of it naming a Collection or a field definition that is gone is reported rather than taken as mapped. That is what a Project changing under a Mapping leaves behind.
  - Values are read against the Contract's own field definitions, with every Entry reference moved onto the Contract's Collection ids through the Mapping first, so one pointing into a Collection of the Project that fills nothing is refused, whatever the Contract's field allows.
  - A reference lands in the Collection of the Contract whose conditions take the Entry it points at. One the website takes into no Collection the field allows, or into more than one, is refused.
  - A `dynamic` field is checked by the Components its items name, their count and whether one is there at all, never inside an item. A Value holding something other than Component items is refused, required or not.
  
  **A Project without a website is unchanged.** Neither file gets a migration step. A new Project adds an empty `contracts/` and `destinations/` folder beside `collections/` and `components/`. An older Project needs an empty `contracts/` and `destinations/` folder, each with a `.gitkeep`, committed on `draft`. See `docs/destinations.md`.
- d7a5104: **An Astro site reads a Project's Entries in the shape of its own Contract, and stops its build on everything that does not fit.** The site names the website that follows its theme and imports the `elek.contract.json` beside it, and from there its collections, schemas and types are the Contract's rather than one Project's.
  
  ```typescript
  // elek.config.ts
  import { defineElekConfig } from '@elek-io/core/astro';
  import contract from './elek.contract.json';
  
  export const config = defineElekConfig({
    projects: {
      website: {
        id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
        destination: 'autohaus-ebersfelde.de',
      },
    },
    contract,
  });
  ```
  
  - `destination` is the website's own name, the one the editor gave it, or its id. `elekCollections()` then derives one collection per Collection of the Contract, so a Contract with a `posts` Collection gives `websitePosts` however the Project's own Collection is named, and a page reads `post.data.title.en` under the Contract's own field slug.
  - A Collection is named under `collections` by the Contract's plural slug or its id, the same two as before.
  - Values stay keyed by the Project's languages, an Entry reference carries the `collectionId` of the Contract Collection it landed in, and a Single Entry of the Contract is read under `single`.
  - An optional field of the Contract nothing fills is empty, `null` in every language or an empty list, the same as a field the editor left empty. A required one stops the build instead. A Value the Contract does not ask for is left out.
  - `destination` and `contract` go together. Either one alone fails the config where you wrote it, because a site with one of them would read the Project's own Collections while its code expects the Contract's.
  
  **The build names every Collection, every required field and every Entry the Project does not fill, and why.** The Mapping comes first, in one error over the Collections the site derives, before an Entry is read:
  
  ```text
  Destination "autohaus-ebersfelde.de" of Project "website" does not fill the
  Contract "@acme/dealer-site" at version 1.1.0 while the website uses 1.0.0:
  - No Collection of the Project fills "pages"
  - No field of the Project fills the required field "author" of "posts"
  ```
  
  Then every Entry a Collection of the Contract refuses, named with its field and its language, such as `Entry "0b1f...", field "title" in "en": Too big: expected string to have <=10 characters`. A Single Entry of the Contract filled from a Collection holding several Entries is named there too, because which of them the site would read is arbitrary. Nothing of that collection is stored while it does not fit, so no page renders half a Collection. Astro loads its collections together and stops on the first one that fails, so the Entries of one Collection are named at a time. Every one of these but the Single Entry is an issue `core.destinations.check()` reports as well, so a build and the editor's check give each problem the same message, the build putting the Entry, the field and the language in front of a Value's. The count is the build's own, because the check reads one Entry at a time.
  
  **A pipeline of your own needs the site's repository and read access to the content remote, and nothing else.** The Contract comes from the site's own file and its name from the Project's own copy, never from the theme's git address, so no build needs access to the theme. The version in use is the Project's, and the build reads the Project against the site's own Contract rather than the order of versions, so a site behind or ahead of the version in use builds what its Contract names as long as the Mapping fills every Collection and required field of it, and otherwise stops naming what the Project does not fill yet. No elek.io Cloud takes part.
  
  A site that names no website is untouched and reads the Project's own Collections exactly as before. In `astro dev` the Mapping and the Collection it reads through join the content model, so changing either in the app asks for a restart of the dev server the way a field definition change does.
- 0935544: Core now says which part of closing the logger never finished, where it used to give up on that step and name nothing inside it.
  
  **`dispose()` answers `loggerStall` beside `stalledSteps`.** It is `null` when the logger closed, and otherwise carries `waitingFor`, the parts whose own end never came, and `errors`, the codes the transports raised. The `logger` step is the one step that leaves no `warn` record behind, because the stream such a record would go to is the stream that is ending, so until now a host reporting it could say no more than the word `logger`. A stuck log file now reads as `['file', 'logger']`: the transport that stopped coming back, and winston waiting on it.
  
  - The parts are `file` for the rotating log file, `console` for the console and `logger` for winston confirming both. `logClosePartNames` holds the words for them, like `disposeStepNames` does for a step.
  - `errors` carries an error's `code`, or its `name` where it has none, and never its message, which names the log file's own path. It is usually empty, because a transport that raises is unpiped from the logger and stops being something the close waits for.
  - The bound is unchanged. Each step of `dispose()` still gets 5,000ms, and the logger's close is given up on inside it rather than bounded twice.
  
  **`core.logger.close()` answers `LogCloseResult`, `{ isFinished, waitingFor, errors }`, instead of a boolean.** `isFinished` is the boolean it used to resolve, so a caller reading the old return value reads `isFinished` now. A condition on the result itself, `if (await core.logger.close())`, is where the compiler stays silent: it still type-checks and is now true whatever the close reached, so read it as `isFinished`. A close winston confirmed reports no part and no stalled `logger` step.
- 8df3f84: **Each website keeps the version of its theme's Contract it uses until the Mapping covers a newer one, so a theme update never stops a Release.** A theme releases a version by tagging it, and a newer one waits beside the version in use with a Mapping of its own.
  
  ```bash
  elek website:update --project <id> --name autohaus-ebersfelde.de
  ```
  
  One command brings the theme's newest tagged version to the website and switches to it. While anything the new version needs is unmapped or any Entry does not fit, it names each item, leaves the website on the version it uses and exits non-zero, so the site goes on building. Each run fills what the Project has gained into the waiting Mapping under an id the version in use does not hold, so a field definition carrying the id the new version's Contract names switches a run that was refused before. `--theme-version` switches to a version of your choice, and a website already on the version asked for is left alone. Another version while one waits is refused until `--replace-waiting` names the one that waits.
  
  **`core.destinations` follows a theme's versions in three calls**, which is what an app offers an editor:
  
  ```typescript
  const newer = await core.destinations.newerVersions({ projectId, id });
  const kept = await core.destinations.keepVersion({ projectId, id });
  kept.outcome; // 'waiting', or 'in-use' for the version the website uses
  
  const switched = await core.destinations.switchVersion({ projectId, id });
  switched.outcome; // 'switched', or 'kept' while switched.issues names what is left
  ```
  
  - `newerVersions()` lists the versions tagged at the website's theme that are newer than the one in use, newest first, read with your own git access. A pre-release is listed and is taken only when it is named. The new `isPreReleaseVersion(version)` says which one is a pre-release, so an app offering a version reads that the way Core does.
  - `keepVersion()` keeps a copy of that version's Contract in the Project and puts the version beside the one in use. Its Mapping starts out as the Mapping it replaces, every row as it is. A field the version in use holds keeps exactly the row it had, or none, and one it does not hold fills by matching id where the Project carries it.
  - A version newer than the one in use replaces the one that waits, a version older than that one included, keeping what was mapped for it, once `replacing` names the one that waits. Without it, `keepVersion()` throws `PreconditionFailed` naming it. A version older than the one in use throws `PreconditionFailed`, and one whose Contract carries another name than the version in use `BadRequest`, whether that name comes from the theme or from the copy the Project already keeps of that version.
  - `switchVersion()` switches only once nothing of the Project is left that the waiting version cannot take. Otherwise nothing is written and `issues` names each item, the way `checkAll()` does.
  - `check()` and `checkAll()` take `isWaitingVersion: true` for what the waiting version cannot take, and `update()` takes `waitingMapping` to replace its Mapping, so an editor maps the new version while the old one stays in use.
  - `core.contracts.versionsFromTheme({ url })` lists every version tagged at an address, without reading a Contract there.
  
  **Two websites on one theme each keep their own version.** Switching one leaves the other as it is. Finding and keeping a new version reads the theme's address, while switching, checking and building read the Contract copies the Project keeps, so a switch needs no access to the theme. A site's build reads the version its website uses and never one that waits, so a theme's new version changes nothing until the website switches to it.
  
  A website with nothing waiting carries `waiting: null` in its `destination.json`. See `docs/destinations.md`.
- f2bf1b4: **A version is a string `semver` reads and writes back unchanged**, so every version Core keeps can be compared and ordered, and two versions that compare equal are the same string. Build metadata is what that leaves out, such as `1.0.0+build.1`, which `semver` drops when it reads a version and ignores when it orders one. A `v` prefix and surrounding space are left out the same way.
  
  Core took such a version before and refuses it now, wherever it reads one:
  
  - The `coreVersion` every file carries, and the version of a Project.
  - The version of a Release and of a preview release.
  - The Contract of a theme, the version a website uses and the one waiting beside it.
  - The version a report carries and the host version a log line carries.
  - The content ref the local API and `elek provision` take, where it is a version rather than a channel.
  
  **A theme's tag names one of its versions exactly when it is `v` and such a version**, such as `v1.2.0` or `v2.0.0-beta.1`. `V1.2.0` and `v1.0.0+build.1` name none, so a theme whose only tags are those has tagged no version. See `docs/destinations.md`.
- 8478ee2: **Every `list()` says what it could not read, and nothing ships without it.** A list answered a file it could not read by leaving it out with a warning, so a site's build, an export and the check before a Release went on without it. Each list now answers it in `unreadable`, beside the page, by its id and the error reading it raised.
  
  ```typescript
  const { list, unreadable } = await core.entries.list({
    projectId,
    collectionId,
    limit: 0,
  });
  unreadable; // [{ id, type: 'Internal', message }] for an Entry whose file does not parse
  ```
  
  - `PaginatedList<T>` gains `unreadable: UnreadableObject[]`, empty when everything was read. An object literal typed as one needs the key. The local API and the generated API client answer it too.
  - The lists of Assets, Collections, Components, Entries and Projects name the unreadable objects of their page.
  - `core.projects.listOutdated()` answers in the same shape rather than an array, and names in `unreadable` every Project whose `project.json` it cannot read or migrate, so an app does not quietly leave one out of its upgrade offer. A Project a newer Core wrote stays out. The lists of Contracts and Destinations name every one, whichever page is asked for. `count()` does not change.
  - A site's build, `elek export`, `elek generate:types`, `elek generate:client` and `elek website:update` stop with `PreconditionFailed` while anything they list cannot be read. An export reads every Asset, Component, Collection and Entry before it writes, so one stopped this way writes nothing. So do adding a website, and keeping a version of a theme the Project holds no copy of, while a Contract the Project keeps cannot be read. The new reason `unreadable_objects` names it, and the `cause` holds each item.
  - `CoreErrorType` and `CoreErrorReason` are derived from the zod enums `coreErrorTypeSchema` and `coreErrorReasonSchema`, so a schema can describe an error.
- 05bb051: **Two of Core's own dependencies moved.**
  
  | Dependency                   | From    | To      |
  | ---------------------------- | ------- | ------- |
  | `@scalar/hono-api-reference` | 0.12.25 | 0.12.28 |
  | `hono`                       | 4.13.22 | 4.13.23 |
  
  Four packages they bring moved with them: `@scalar/client-side-rendering` 0.4.24 to 0.4.27, `@scalar/helpers` 0.20.0 to 0.21.0, `@scalar/schemas` 0.20.1 to 0.22.1 and `@scalar/types` 0.32.1 to 0.34.1.
  
  These moves add, remove or rename no export of any entry point and change no public type.
  
  What these moves change in the declaration files is a generated import alias and the order union members are printed in, which two builds of one source differ on anyway. Every peer range is as it was, zod's floor included, because `@scalar/types` still asks for `zod@^4.6.7`.
  
  **hono 4.13.23 closes the three advisories 0.29.0 was published without.** The local API took none of the three paths before the fix either:
  
  - [GHSA-656w-x92q-369m](https://github.com/honojs/hono/security/advisories/GHSA-656w-x92q-369m), the router treating `__proto__` as a method, needs a request whose method is a name of your choosing, which takes HTTP/2 or `hono/method-override`. The local API listens over HTTP/1.1 and imports no method override.
  - [GHSA-586x-c76g-h528](https://github.com/honojs/hono/security/advisories/GHSA-586x-c76g-h528), `except()` skipping a middleware, needs `hono/combine`, which the local API does not import.
  - [GHSA-mhwf-w6q6-q58w](https://github.com/honojs/hono/security/advisories/GHSA-mhwf-w6q6-q58w), `getPath()` dropping a path segment, needs a request with no usable `Host` header, which is a Bun behavior. The local API runs on Node.
  
  **The reference page `elek api:start` serves at `/` runs on a newer Scalar**, `@scalar/api-reference` 1.86.1 instead of 1.84.0. Core carries that package's browser bundle inside `dist/node`, so a release of Core is what updates it.
  
  - **The page asks for no font file and for no font host at all.** Scalar moved to the system font stack in 1.85.0, so `fonts.scalar.com` is gone from the bundle and the page renders in the interface and monospace typefaces of the machine it opens on, rather than falling back to them.
  - **The `withDefaultFonts: false` Core passed to keep those fonts off is gone**, because Scalar marks that switch deprecated and says it has no effect. That key leaving the inline configuration is the only change to the HTML the page is served as.
  - **The bundle is 4.73 MB instead of 4.68 MB.** Part of that growth is the AsyncAPI Protobuf parser Scalar replaced with pbkit, whose notice and Apache 2.0 license text now sit inside the file. The notice Core ships beside the bundle names that license, so the package declares both licenses the file carries.
  - The media type picker of a response, the server picker and the search behave differently in several places, and the OpenAPI document behind the page is unchanged.
  - The page still asks the machine Core runs on and no other host, and still lists the same content routes.
- cebd45b: **A Collection can be limited to one Entry, a Single Entry, which is where one-off content such as contact details or the logo belongs.** Pass `isSingleEntry: true` to `core.collections.create()`. Left out, the Collection holds a list. Every `collection.json` a Core before this release wrote needs `"isSingleEntry": false` added by hand, or reading it throws.
  
  ```typescript
  const contactDetails = await core.collections.create({
    projectId: project.id,
    isSingleEntry: true,
    icon: 'phone',
    name: {
      singular: { en: 'Contact details', de: 'Kontaktdaten' },
      plural: { en: 'Contact details', de: 'Kontaktdaten' },
    },
    slug: { singular: 'contact-details', plural: 'contact-details' },
    description: { en: 'How to reach us', de: 'Wie man uns erreicht' },
    fieldDefinitions: [/* as on any other Collection */],
  });
  ```
  
  - `core.entries.create()` throws `Conflict` for a second Entry, naming the Entry the Single Entry already holds, and writes nothing.
  - Whether a Collection is a Single Entry is decided when it is created. `core.collections.update()` throws `Conflict` for any other value than the one it was created with, and takes that value, so sending back a Collection you read changes nothing.
  - A Release diff says of an added or a deleted Collection whether it is a Single Entry, so an app need not read it from the one side that still holds it.
  - A Contract holds a Collection as it is, so whether it is a Single Entry travels with it into a theme's `elek.contract.json`.
  - `core.projects.synchronize()` refuses with `Conflict` before it pushes when the merged work of two editors leaves a Single Entry holding several Entries, naming the Collection and its Entries on the `cause`. It refuses the same way for two Collections or two Components under one slug and two websites under one name, naming both ids.
  - Before those checks it reads every Collection, Component, Asset, website and Contract, and the Entries of every Collection it can read, through the lists, and refuses with `Conflict` naming every file of those it cannot read, which a line by line merge of two files that each parse can make. It also refuses a unique Value two Entries hold, per Collection and language, a field whose `ofComponents` names a Component that is not there, Components pointing at each other in a ring, and a row of a website's Mapping, or of the Mapping of the version that waits, keyed by a Collection or a field the Contract does not hold.
  - A sync refused over a file Core cannot read is cleared in order, as `docs/git-and-sync.md` says: delete through Core or repair by hand each Entry, then each Asset and Collection, then each Component, and repair each website and Contract by hand. A readable Entry pointing at an Entry blocks its delete until that reference is removed, and deleting a Collection deletes its readable Entries too. A repair by hand is an exception to changing a Project only through Core. It is made while no app has the Project open, because a running Core keeps the files and slugs it read, and then committed. The next sync can name more, such as the Entries of a Collection repaired by hand, so the steps run again until it names none. `core.entries.delete()` of an Entry Core cannot read skips the other Entries Core cannot read, so two of them no longer block each other's delete.
  - A `unique_collision` issue carries `conflictingEntryIds`, every other holder of the Value, in place of `conflictingEntryId`, and every holder gets one, so no holder is kept for the editor. `UniqueValueConflict` on an Entry save carries `conflictingEntryIds` too, the Entries already holding the Value.
  - Resolving a slug two Collections or two Components share throws `Conflict` naming both ids, rather than answering the first, and so does a site or `elek website:update` naming a website two Destinations are named.
  
  **An Astro site reads a Single Entry as one item.** `elekCollections()` derives its collection like every other one, and `elekEntriesLoader` stores the one Entry under the id `single`, so no page needs the Entry's own id.
  
  ```typescript
  const contact = await getEntry('websiteContactDetails', 'single');
  const phone = contact?.data.phone.en ?? null;
  ```
  
  `getEntry` answers `undefined` while the Single Entry holds no Entry yet, so such a site builds and the page decides what an empty one shows. One holding several Entries, which another writer can leave, stops the build with `Conflict` naming the Collection and its Entries. A reference pointing into a Single Entry carries the referenced Entry's own id, which is no store id there, so read it with `single` too. How the rest of Core reads a Single Entry stays as it was: `core.entries.list()` answers it with a list of one, as it does for every other Collection, and so do the local API and the generated client that read through it.

### Patch Changes

- 4e70291: **`dispose()` waits up to 5,000ms for the log file to hold the last records Core wrote.** The log file used to count as closed as soon as it had taken them, while they were still being written, so a host reading it right after `dispose()` could miss the last lines, and a host exiting there could lose them. A file slower than that bound stalls the step, and `dispose()` resolves with `logger` in `stalledSteps` and `file` in `loggerStall.waitingFor`, so check `stalledSteps` before relying on the last records being there. `core.logger.close()` waits the same way, and answers `isFinished: false` when the file did not finish in time.

## 0.29.0

### Minor Changes

- 4cde53e: **Every Collection names the field definition whose Value titles its Entries**, in the new required `entryTitleFieldDefinitionId`. Until now every app guessed, usually by taking the first field that held text, so two apps could name the same Entry differently, and reordering a Collection's fields could rename every Entry in it.
  
  ```typescript
  const nameFieldDefinitionId = uuid();
  
  await core.collections.create({
    projectId: project.id,
    icon: 'package',
    name: {
      singular: { en: 'Product' },
      plural: { en: 'Products' },
    },
    slug: { singular: 'product', plural: 'products' },
    description: { en: 'The products we offer' },
    entryTitleFieldDefinitionId: nameFieldDefinitionId,
    fieldDefinitions: [
      { id: nameFieldDefinitionId, slug: 'name', fieldType: 'text' /* ... */ },
    ],
  });
  ```
  
  What it accepts:
  
  - One of that Collection's own field definitions, at the top level or inside a group. A group's own id is not one, and neither is a field definition of a Component, which is shared between Collections.
  - A one-line field type only: `text`, `email`, `url`, `ipv4`, `date`, `time`, `datetime`, `telephone`, `slug`, `select`. `entryTitleFieldTypeSchema` parses that list and `EntryTitleFieldType` is its type, so an app offers exactly those. `textarea` is not one of them.
  - `create` and `update` both require it, so a Collection needs at least one one-line field definition. Either call throws `BadRequest` and writes nothing when the id is missing or names something that cannot title an Entry.
  - An update that removes the named field definition, or changes it to a type that cannot title an Entry, is refused unless the same call names another one.
  
  **An older Project has to add the key to every `collection.json` by hand.** There is no migration, and nothing is loud until a Collection is read. `projects.read()` still opens the Project, `collections.count()` still counts the Collection, and `collections.list()` answers it in `total` while leaving it out of `list`, so it drops out of a list with no error. Its Entries still list and read. `collections.read()` throws `Internal`, as it does for any `collection.json` Core cannot parse, and `projects.upgrade()` refuses the whole Project with `BadRequest`. Pick a one-line field definition of that Collection and add its `id`:
  
  ```diff
     "icon": "home",
  +  "entryTitleFieldDefinitionId": "<the id of one of its one-line field definitions>",
     "fieldDefinitions": [
  ```
  
  A Collection with no one-line field definition at all, such as one holding only `markdown` and `asset` fields, has nothing to pick. Add a one-line field definition to its `fieldDefinitions` too and name that one. Its Entries hold no Value for it until each is updated, so there is nothing to read as their title yet.
  
  A read at a `commitHash` an older Core wrote keeps failing after the edit, because the Project's history still holds the file without the key.
  
  See `docs/fields.md`.
- 30ab591: **Three of Core's own dependencies moved:**
  
  | Dependency                   | From    | To      |
  | ---------------------------- | ------- | ------- |
  | `@hono/node-server`          | 2.1.6   | 2.1.11  |
  | `@scalar/hono-api-reference` | 0.12.18 | 0.12.25 |
  | `hono`                       | 4.13.17 | 4.13.22 |
  
  Six packages they bring moved with them: `@scalar/client-side-rendering` 0.4.17 to 0.4.24, `@scalar/helpers` 0.17.0 to 0.20.0, `@scalar/schemas` 0.16.1 to 0.20.1, `@scalar/types` 0.27.0 to 0.32.1, `@scalar/validation` 0.6.7 to 0.6.9 and `nanoid` 5.1.16 to 6.0.2.
  
  These moves add, remove or rename no export of any entry point and change no public type. Apart from the order members are printed in, which two builds of one source differ on anyway, they leave the declarations of all four entries as they were. Every peer range is as it was, zod's floor included, because `@scalar/types` still asks for `zod@^4.6.7`.
  
  **The reference page `elek api:start` serves at `/` runs on a newer Scalar**, `@scalar/api-reference` 1.84.0 instead of 1.77.0. Core carries that package's browser bundle inside `dist/node`, so a release of Core is what updates it.
  
  - The moves leave the HTML Core serves and the OpenAPI document behind it byte for byte as they were, and the page still lists the same 15 content routes.
  - The bundle is 4.68 MB instead of 4.93 MB, because Scalar highlights a code block in a description with its own highlighter rather than bundling highlight.js for it.
  - The version of the API description is shown as it is written, so Core's `0.1.0` reads `0.1.0` where it read `v0.1.0`.
  - Scalar redesigned the cards the request example and the example responses sit in, so the page's markup moved. Nothing else it displays did.
  
  **The fixes in the five hono and five node-server releases are in paths the local API does not take.** Its 15 content routes are all `GET`. Fourteen of them validate a path parameter or a query string, and the fifteenth takes no input at all. None of them reads a JSON or form body, the API calls neither `mount()` nor `serveStatic()`, and it asks for no WebSocket upgrade.
  
  One of them does reach it. From `@hono/node-server` 2.1.8 on, a response whose reader has disconnected is canceled rather than read to the end.
  
  The git Core develops and tests against moved too, to the one dugite 3.3.3 bundles, which is git 2.56.1 and Git LFS 3.8.1. The `dugite` peer range is unchanged, so the version a consumer installs still decides which git runs.
- 06994d0: **Core refuses every write and every synchronization while a Project is off its `draft` branch.** `draft` is where every change is committed, and a Project that sits on `main` used to take edits and commit them there. The next `synchronize()` then pushed those unreleased edits to the remote's `main`, the released branch, and the next Release was refused because `draft` lacked them. Only raw git got such a Project back.
  
  Off `draft`, each of these throws `PreconditionFailed` before anything is written, with the branch in its message:
  
  - Every content `create()`, `update()` and `delete()` of Collections, Components, Entries and Assets, and `projects.update()`.
  - `projects.synchronize()`, so no unreleased edit reaches the remote.
  - `projects.upgrade()`, which refuses at its start and then migrates every file on an `upgrade/core-*` branch of its own, as before. Only the upgrade's own writes reach that branch, so a write started beside a running upgrade is refused as well.
  - `releases.prepare()`, `releases.create()` and `releases.createPreview()`, which already refused there.
  
  **One new `CoreErrorReason`, `not_on_draft`**, carried by every one of those refusals, so an app maps that state to a sentence of its own rather than reading a message. Code that maps `CoreErrorReason` exhaustively has one more value to answer. A detached `HEAD`, which has no branch to name, says so instead.
  
  `projects.branches.switch()` is deliberately not guarded, because it is what gets a Project back to `draft`, and neither is `projects.delete()` or `setRemoteOriginUrl()`. `projects.create()` and `clone()` leave a Project on `draft` as they did, and a Project on `draft` edits, synchronizes, upgrades and releases exactly as before.
  
  See `docs/git-and-sync.md`.

## 0.28.0

### Minor Changes

- 9a30587: **Every listed Release says who made it and what it moved in the version.** Each item of `core.releases.list()` carries an `author` of `{ name, email }`, read from the commit its tag points at, and a `bump` of `major`, `minor` or `patch`, read off its version against the full Release before it. A preview carries the bump of the Release it targets, so `1.1.0-preview.3` after `1.0.0` is `minor`, and a Project's first Release is read against the version `core.projects.create()` writes. The `bump` is `null` instead only where a Release targets the version it is read against, after a full Release of the same version or for a first Release or preview at `0.0.1`, and Core makes neither. Every field the call answered before stays as it was, and it still reads the Project's git tags and nothing else, so listing costs the same whatever the Releases changed.
  
  **`core.releases.changes()` says what one Release changed**, in the `ReleaseDiff` shape `core.releases.prepare()` returns, so one piece of code renders a past Release and the next one. A Release compares against the full Release it built on, a Project's first Release against the commit `core.projects.create()` made, and a preview against the last full Release before it. `currentVersion` is that side's version, `nextVersion` the Release's own, and only the Release asked for is worked out. It reads local tags and local commits, so it holds on a clone and once a synchronization brought another computer's Release in. It throws `NotFound` for a tag that is no Release of the Project, and `PreconditionFailed` when the side it compares against is not in this copy, as a Release with no full Release before it is on a copy whose history is truncated.
  
  **A Release an older Core made reports what it really changed.** Every object file read at a Release is migrated in memory first, as any read from history is, and an object the Release's tree holds is reported as present even where its file fails this Core's schema. So none is read as added or deleted because its file's shape moved since, and a Release that only rewrote an Entry's shape is a patch rather than a major one. An Entry's change is then read from its file's content, while a Collection, a Component or an Asset reports its presence without which part of it changed.
  
  See `docs/releases.md`.
- d20668c: **Five of Core's own dependencies moved:**
  
  | Dependency                   | From    | To      |
  | ---------------------------- | ------- | ------- |
  | `@hono/node-server`          | 2.1.5   | 2.1.6   |
  | `@scalar/hono-api-reference` | 0.12.16 | 0.12.18 |
  | `@sindresorhus/slugify`      | 3.0.1   | 4.0.1   |
  | `hono`                       | 4.13.14 | 4.13.17 |
  | `semver`                     | 7.8.5   | 7.8.6   |
  
  They add, remove or rename no export of any entry point and change no public type. Two of them change behavior you can see.
  
  **An uppercase umlaut or ligature no longer splits the word it sits in.** `slug()` is the helper Core runs over an Asset's `name` on write, over the slug you give a Collection or a Component, and over a `slug` field's Value to check it is already canonical. A Project's name never goes through it. Transliterating `Ä` to `ae` used to read as a camel case boundary to the `decamelize` step, so a name in capitals broke apart where the umlaut was:
  
  | Name       | Before        | Now         |
  | ---------- | ------------- | ----------- |
  | `ÄPFEL`    | `ae-pfel`     | `aepfel`    |
  | `MÜNCHEN`  | `m-ue-nchen`  | `muenchen`  |
  | `ÜBER UNS` | `ue-ber-uns`  | `ueber-uns` |
  | `ÅNGSTRÖM` | `angstr-oe-m` | `angstroem` |
  | `Æon`      | `a-eon`       | `aeon`      |
  | `Þór`      | `t-hor`       | `thor`      |
  
  An umlaut followed by a lowercase letter was never affected, so `Über` and `Ärger im Büro` are unchanged, and a `slug` field with `decamelize` off never saw the split at all.
  
  **Three character classes that used to be dropped now transliterate.** A ligature, a titlecase digraph and a fullwidth letter: `ﬁsh` gave `sh` and gives `fish`, `ǅungla` gave `ungla` and gives `dzungla`, and a name written in fullwidth letters gave nothing at all, which a `slug` field rejects as empty.
  
  **Nothing stored stops validating.** A `slug` field accepts a value only when it equals its own slugified form, and every slug the old version produced is still canonical under the new one, measured on both versions over the characters this fix touches. An Asset's `name` is slugified on write, and re-slugifying a stored one gives the same value for the same reason. What changes is the slug a _new_ name gets, so a slug you generated from such a name before and one you generate now differ. Where a permalink has to stay as it is, keep the stored value rather than regenerating it.
  
  **The local API answers `400` to a request whose path holds a raw backslash.** `@hono/node-server` used to hand the path to the WHATWG URL parser, which reads `\` as `/`, so `GET /content\v1/projects` reached the router as `/content/v1/projects` and answered `200`. Such a request is now refused before routing, with an empty body, so that one status carries no JSON. A percent-encoded `%5C` and a backslash in the query string are read as before.
  
  **hono 4.13.16 carries five security fixes**, and none of them changes what the local API does. Four cover `mount()`, `validator('form')`, the `css` helper and `csrf()`, none of which Core uses. The fifth is the router skipping wildcard middleware for three kinds of path. Two of them need a route pattern Core declares nowhere, and on the third, a path carrying an encoded line terminator, the request id, the trailing slash trim, CORS and the request logger Core installs already ran before the fix.
  
  `@scalar/hono-api-reference` only moves its renderer. The page `elek api:start` serves at `/` comes out of this bump byte for byte unchanged, and so does the OpenAPI document behind it. `semver`'s release is a range parsing speedup.
  
  **The published declarations no longer end in a `sourceMappingURL` comment** for a map the package never shipped. That comes from the declaration generator in Core's build, and a tool that followed the comment stopped at a missing file before.
- c926e43: **An Entry's history names the Release that first included each change.** Every commit `core.entries.history()` returns carries a `release` of `{ tagId, version, datetime }`, or `null` while no Release holds that change, so an app can say which changes are published and in which Release. `tagId` and `version` address the same Release `core.releases.list()` returns, so the two join.
  
  **The Release is found by git's ancestry**, which is the oldest Release whose commit descends from the change. A Release commits `project.json` alone and tags that commit, so no commit of an Entry ever carries a Release tag, and a date cannot answer it: a change another working copy committed before a Release reaches this one only after it, and still belongs to the next Release. Core reads local tags and local history, so a Release made elsewhere counts once something fetched, such as `synchronize()`.
  
  A preview Release tags a snapshot of `draft` rather than released content, so it names no change. A Collection update that rewrote the Entry is one of its changes and names its Release like any other. Every commit keeps the fields it carried before, so nothing read from `history()` today changes, and the two git reads this adds run once per history rather than per change or per Release, though both grow with the Project.
  
  **`GitTag` carries the `commitHash` of the commit it points at**, which `core.git.tags.list()`, `core.git.tags.read()` and a commit's own `tag` answer as well.
  
  See `docs/releases.md`.
- 351818d: **A resolution for a Component field definition change lands in the Component item it answers for.** `core.components.update()` wrote it at the Entry's top level instead, reported success and committed. The item stayed without the Value it needed, so `core.projects.upgrade()` refused the Project from then on, and where the Component field shared its slug with one of the Entry's own fields, the Value somebody had written there was replaced with no error at all.
  
  **The `resolutions` of `core.components.update()` take the Component item's id as a key of its own**, between the Entry's id and the field's slug. Every issue such an update raises carries a `componentItemId`, which is the key to read it from:
  
  ```typescript
  // Before
  resolutions[issue.entryId][issue.fieldSlug] = correctedValue;
  
  // Now
  resolutions[issue.entryId][issue.componentItemId][issue.fieldSlug] =
    correctedValue;
  ```
  
  What that buys you:
  
  - Two items of the same Component in one Entry each take their own corrected Value, and an item you leave out keeps the update refused with its own issue.
  - An item nested inside another item's `dynamic` field is reached at any depth.
  - Every other Value of the Entry stays as it is, its own fields included.
  - An Entry id the Project does not hold, an item id the Entry does not hold, an item belonging to another Component and a field slug the new definitions do not declare each throw `BadRequest` before anything is written, naming ids and slugs only. Every key is checked, even when the Entry it names raised no issue of its own.
  
  **There is no compatibility path and no migration.** The former shape throws `BadRequest`, because its middle key is read as an item id now. Nothing repairs a Project an earlier version already wrote a top-level key into.
  
  `core.collections.update()` is unchanged and keeps its two keys, the Entry's id and the field's slug, because no Collection issue belongs to a Component item. See `docs/schema-changes.md`.
- 3d020ea: The local API's reference page at `GET /` loads nothing from another host and sends nothing to one, so it renders with every other host unreachable and talks only to the machine Core runs on.
  
  **Core serves the Scalar bundle itself**, from the new `GET /reference/scalar.js`. The page used to pull it from jsDelivr, which left it blank offline and told a CDN that somebody had opened it. The bundle comes from an exactly pinned `@scalar/api-reference` that the build copies into `dist/node/reference/`, with the notice of its MIT license beside it. Installing Core brings no package it did not bring before, and the package grows by those two files, about 4.9 MB, and nothing else.
  
  **The page requests no font from Scalar**, because Scalar's typefaces are only served from `fonts.scalar.com`. With them switched off it renders in Scalar's font stack, which falls through to the system's own typefaces unless the machine has Inter and JetBrains Mono installed.
  
  **Scalar's Developer Tools bar and its Ask AI agent are gone.** Opening Ask AI read Scalar's registry over `api.scalar.com` before a reader had typed anything, and the agent's chat runs on Scalar's own service rather than on the machine. The bar's own Share, Register and Generate SDK buttons each work through an account on Scalar, which a local API has nothing to do with. Scalar's request proxy is off too, so a test request is sent straight to the address it names rather than through Scalar.
  
  **The sidebar's Open API Client button is gone as well.** It opened `client.scalar.com` with the address of the reader's API in the query string, so clicking it told Scalar where a reader's API runs. The "Powered by Scalar" credit at the foot of the sidebar stays, and is the page's only link to scalar.com, which a reader has to click for anything to reach Scalar at all.
  
  **A test request reaches the API again.** The OpenAPI document's `port` server variable carried a number, which OpenAPI does not allow, so the reference left `{port}` in the server URL and Test Request threw `Failed to construct 'URL': Invalid URL` instead of sending. It is a string now. The request goes to `http://localhost:31310`, the port `elek api:start` defaults to, so open the reference at that address and on that port.
- 82b19ee: **A Collection's icon is the name of a Lucide icon**, rather than one of the two names Core listed. `core.collections.create()` and `core.collections.update()` take any name in Lucide's spelling of lowercase words joined by single dashes, at most 64 characters, so `newspaper`, `car` and `settings` all pass. A name that is empty, carries an uppercase letter, a space, an underscore, a leading, trailing or doubled dash, or passes the cap is refused with `BadRequest`, and nothing is written. Every Collection stored with `home` or `plus` reads back as it was, with no migration.
  
  **`SupportedIcon` is `string`** where it was `'home' | 'plus'`, and `supportedIconSchema` is a string schema rather than a `z.enum`. So a caller that read `supportedIconSchema.options` to offer a list of icons reads Lucide's own catalog instead: Core holds no list of Lucide's names and depends on no icon library. Core checks the spelling and the length rather than the name itself, so a name Lucide does not ship passes too. Draw a fallback icon for a name your app cannot resolve.
  
  See `docs/usage.md`.
- 870a326: **No message and no log line Core writes repeats the user or the password of an address.** A remote address can carry both, which git accepts and elek.io does not use as a way to authenticate, and so can the elek.io Cloud address a staging setup points at. Every place that named one now redacts it: cloning a Project that is already on the computer, provisioning a Project the remote does not hold, a Git LFS upload a remote would not take, a remote pointing at another git host than the one it belongs to, an elek.io Cloud that could not be reached, an `ELEK_IO_CLOUD_URL` or `ELEK_IO_CLOUD_GIT_URL` that is no http or https address, and the line the Astro integration writes before every provision. A `CoreError` message is what an error screen shows and what somebody pastes into a report, and the ones a service method throws reach Core's log file as well. The Astro line reaches a hosted build's log instead.
  
  - Where a message names an address it writes `https://[redacted]@host/org/repo.git`. The host and the path stay, so the line still says which remote it was about.
  - `clone()` leaves the address out instead. Its `Conflict` reads `Cannot clone Project "<id>": it already exists locally. Delete it before cloning it again.`, which no longer hands you back the URL you just passed in.
  - An address with a `scheme://` counts as carrying a credential with a user alone, with a token alone and percent encoded. A password holding an `@` goes whole, where it used to keep everything after the first one: `https://nils:p@ssw0rd@host/repo.git` was written as `https://[redacted]@ssw0rd@host/repo.git`. The SSH shorthand `git@host:org/repo` keeps its user, which is part of the address there rather than a credential.
  
  **`core.logger.mask()` masks a text with the rules a log tail runs over its records**, so an application that shows text Core wrote keeps no copy of them. It is the call for an error screen, a copied stack or a dialog. It needs no Project and no User, it reads the home directory of the running process, and it throws on no string.
  
  ```typescript
  core.logger.mask('Cloning https://nils:ghp_x@github.com/org/repo.git failed');
  // 'Cloning https://[redacted]@github.com/org/repo.git failed'
  ```
  
  - The home directory becomes `~`. On Windows in either case and either separator spelling, and everywhere percent encoded as a `file://` address spells it, which is the spelling a renderer loaded from a file puts in its own stack frames.
  - The user and the password of an address become `[redacted]`, an email address becomes `[email]` and a git signature on a command line becomes `[redacted]`.
  - Call it where Core runs, which in a desktop application is the main process rather than a renderer.
  
  **A log tail masks two more shapes**, both of them text git wrote rather than records Core authored: an email address a colon directly follows, as in `mara@autohaus-ebersfelde.de: Permission denied`, and the home directory percent encoded. The SSH shorthand stays, there the colon carries a path.
  
  What none of this masks is a shape it cannot see: a token on its own, a name somebody typed, or the content of an Entry. Those are kept out where a record is written, which has not changed. See `docs/usage.md`.
- eaa1775: **A refused synchronization names its cause.** `CoreError` carries a `reason` beside its `type`, from the closed `CoreErrorReason` list Core exports, so an app can tell its user the one thing to fix without reading git's output. A refused `core.projects.synchronize()` names `uncommitted_changes`, `remote_holds_something_else`, `remote_main_without_draft`, `remote_without_atomic_push`, `git_lfs_endpoint_unusable`, `textual_conflict`, `remote_advanced`, `read_only_mode`, `provisioned_copy`, `git_library_missing`, `cloud_unreachable`, `git_host_unreachable`, `remote_names_no_project` or `project_on_another_host`. Each value names the state Core refused for rather than the call, so read-only mode, a provisioned copy, a loader that failed and a refusal from elek.io Cloud or its git host name theirs wherever they are met, not only in a sync.
  
  **The reason holds no git output, no address and no credential**, so it crosses a process boundary as it is, which `cause` cannot: that one keeps git's own stdout and stderr, where a remote URL can carry a password. A sync that stops on dangling references raises `Conflict` and carries them instead, and a refusal elsewhere in Core that has no value leaves `reason` absent, so branch on the `type` as well.
  
  Every type, message and status code stays as it was, so nothing a consumer reads from a `CoreError` today changes. Core itself stopped telling its own refusals apart by their message's text. `synchronize()` reads `remote_advanced` to decide whether to push again.
  
  See `docs/error-handling.md` and `docs/git-and-sync.md`.

### Patch Changes

- d20668c: **`docs/api-clients.md` names the deprecation warning TypeScript 7.0 now prints.** `elek generate:types js` and `elek generate:client js` compile through the tsdown you install inside the `^0.23.0` peer range, and from tsdown 0.23.5 on that compiler says "The `tsgo` generator on TypeScript 7.0 is deprecated and will be removed in the next minor. Upgrade to TypeScript 7.1 or later."
  
  - Both commands still do their work, and the rest of the TypeScript 7 behavior the doc describes is unchanged, re-measured on tsdown 0.23.7.
  - The warning is tsdown's rather than Core's, so a newer TypeScript 7 is what answers it. Core's `typescript` peer range takes a released 7.1 and no prerelease of it, and every 7.1 published so far is a prerelease, so npm can refuse `typescript@7.1.0-beta` beside Core with `ERESOLVE`. TypeScript 7.0 and 6 both stay supported, so stay on either until 7.1 is released.
  - A project with `isolatedDeclarations` on sees no warning, because declarations are generated by Oxc there.

## 0.27.0

### Minor Changes

- aeb502b: **A tight list, a checklist and a footnote land where the markdown puts them.** Three placements were out of reach of the handler that was given them, because a parent in `@elek-io/core/astro` is handed its children already rendered. A tight item kept the `<p>` around its text, a task item's checkbox sat before that text instead of opening it, and a footnote's way back followed the note instead of ending its last paragraph. The `paragraph` default makes all three now, because its context names the list item or the note it sits in.
  
  **The markup changes for every site that uses the defaults**, which is the point of the fix:
  
  - An item of a tight list renders `<li>text</li>` rather than `<li><p>text</p></li>`. A list is loose when its own `spread` is true, when any item's is, or when an item that carries none holds more than one block, which is how `mdast-util-to-hast` decides it. Every item of a loose list keeps its `<p>`, and a quote in a tight item keeps the one around its own text.
  - A task item renders `<li><label><input type="checkbox" checked disabled> text</label></li>`. The box opens the item's text in a tight list and its first `<p>` in a loose one, and the `<label>` around box and text names it, so plain text is read once instead of once as the box's name and once as the text. A link, an image or a footnote marker in that text keeps its own name inside the box's name, so a screen reader reaches that part there as well.
  - A footnote's way back ends the note's last paragraph, as `<p>The note. <a href="#fnref-1" aria-label="Back to content">↩</a></p>`.
  
  There is no migration step, because what changed is the markup. Four things to check in your own site:
  
  - CSS that reached a list item's text through `li > p` selects the `li` itself for a tight list now. The box and its text share a line in both a tight and a loose item, so `li > p { display: inline }`, which the docs named for that, is no longer what puts them there.
  - An override of `listItem` keeps the checkbox of every item whose first block is a paragraph, where it used to drop every one. The box sits inside that paragraph's text rather than in the `<li>` your handler writes. For an item whose first block is no paragraph, or which holds none, the item itself still places the box, so your handler replaces the one that placed it and that box is yours to re-add.
  - An override of `paragraph` keeps every checkbox and every way back. The item and the note place them around their blocks then, which is where the defaults put them before, and Core cannot see a box or a link your own paragraph places, so one in there is a second one.
  - An override of `footnoteDefinition` owns the way back alone, so its wording is yours and no paragraph adds a second link. That is how a site in another language replaces "Back to content".
  
  Where no paragraph can take one of the three, the item and the note still place it. An item whose first block is not a paragraph carries its box before that block, named through `aria-label`, and a note whose last block is a list or a code block lets the way back follow its blocks.
  
  **New exports** `isInTightListItem`, `taskItemChecked` and `footnoteWayBackIdentifier`, which answer the three from a node's context the way `isTableHeaderCell` and `tableCellAlign` answer a table cell's two questions, so an override does not have to walk the tree.
  
  `list.spread` and `listItem.spread` leave the fields a default drops, which are three now: `code.lang`, `code.meta` and `footnoteDefinition.label`. See `docs/markdown-content.md`.
- 896b8c6: `dispose()` resolves within seconds even when one of its steps never finishes, and says which step that was.
  
  **Every step is bounded.** Stopping the local API, closing the credential relay's loopback listener and closing the logger each get 5,000ms. A step that has not finished by then is given up on, the remaining steps still run, and `dispose()` resolves. Before, a step that stopped coming back took the whole shutdown with it, and a host that awaits `dispose()` on quit or after a failed start waited forever.
  
  **The stalled step is named.** `dispose()` now answers `{ stalledSteps }`, which lists what it gave up on as `api`, `relay` or `logger`, and is empty when every step finished. The new `disposeStepNames` holds the words Core itself uses for each, so what you show a person reads like Core's own log record. Each stalled step also leaves a `warn` record naming it in the log file, except the logger, whose own stream has ended by the time Core knows. A stalled step is given up on rather than undone. `api` and `relay` stop accepting, which releases their port, and then wait for the connections still open. `api` first waits for a start still in progress, so one given up on there closes its listener only once that start finishes. A stalled `logger` means winston never confirmed its flush, so a record still in a transport's buffer never reaches the log file. Read a named step as something to report rather than to retry.
  
  **`core.logger.close()` answers whether it flushed**, `true` once winston's `finish` arrived and `false` once Core gave up waiting for it. It used to wait for that event without a bound, so a shutdown could stop there.
- 0eca7f1: **Three dependencies npm installs alongside Core moved:**
  
  | Dependency                   | From    | To      |
  | ---------------------------- | ------- | ------- |
  | `@scalar/hono-api-reference` | 0.12.13 | 0.12.16 |
  | `hono`                       | 4.13.13 | 4.13.14 |
  | `mime`                       | 4.1.1   | 4.1.2   |
  
  These moves add, remove or rename no export of any entry point and change no public type. The reference page `elek api:start` serves at `/` is byte-identical to the previous release's, and it lists the same 15 content routes. `mime`'s fix is to `getAllExtensions`, which Core never calls, and the `getType` and `getExtension` it does call answer identically.
  
  **`docs/api-clients.md` is more precise about compiling on TypeScript 7.** Adding Core's default output directory to your `tsconfig.json` takes the explicit glob `".elek.io/**/*"`, because TypeScript's directory globs skip names beginning with a dot, and a bare `".elek.io"` therefore leaves the generated file out. The doc also now names `isolatedDeclarations` as the one option that takes `generate:client js` away on TypeScript 7, whatever directory you write into.
- c18c4ca: **Zod `^4.6.7` is required.** The peer range rises from `^4.6.6`. `@scalar/types` 0.25.2 depends on `zod ^4.6.7`. Core reaches it through `@scalar/hono-api-reference`, which serves the local API's reference page, and Core's floor is the highest Zod floor in the tree. A floor below that lets `@scalar/types` resolve its own newer Zod next to yours.
  
  Two copies break the Astro integration at runtime and every schema Core hands you at type-check time, because Zod v4 brands a schema with its exact version. Installing Core with `zod@4.6.6` now stops at an `ERESOLVE` error naming the `^4.6.7` peer, and forcing it through gives exactly the two copies the peer exists to prevent.
  
  Raise your own Zod to 4.6.7 or later when you take this Core, then run your package manager's dedupe. `pnpm why zod`, `npm ls zod` or `yarn why zod` has to report exactly one version.

## 0.26.0

### Minor Changes

- 6938f41: **Component items in Astro name their Component.** A `dynamic` field arrived on `entry.data` as `{ id, componentId, values }`, so `componentId` was the only thing a page could dispatch on. That is a UUID: nothing you want in a template, and a different one after the content is re-created. Every item now carries `componentSlug`, the slug you named the Component, beside the id it already had:
  
  ```astro
  ---
  function unhandled(section: never): never {
    throw new Error(`Unhandled Component "${String(section)}"`);
  }
  ---
  {
    sections.map((section) => {
      switch (section.componentSlug) {
        case 'hero':
          return <Hero values={section.values} />;
        case 'quote':
          return <Quote values={section.values} />;
        default:
          return unhandled(section);
      }
    })
  }
  ```
  
  The item type is a union discriminated on `componentSlug`, so `values` narrows to the Component of its branch. With that `default` branch, `astro check` then reports a Component the field allows that the dispatch does not handle, and a Component it handles that was renamed. `astro build` writes the types without reading them, so run both. `@elek-io/core/docs/usage.md` shows the dispatch, one component per Component, and what an open `ofComponents` needs instead of an exhaustive one.
  
  `componentId` stays on every item and on every member of the union, so nothing that reads it has to change and it still addresses the Component through Core's own methods, the local API and `elek generate:types`.
  
  Nothing is migrated. The loaders derive what they store from the Project on every sync, so the key appears after the upgrade. Astro builds a collection's schema and types once, when it loads the content config, so restart a running dev server to pick them up.
  
  **Two slugs that derive one name fail the build**, naming both sides and the name they share. Two Components carrying one slug name the `dynamic` field with them, because that is what it discriminates its items on. One of the two was Zod's `Duplicate discriminator value` while an Entry was validated, the other was two declarations of one type name in the file you compile, and `hero-1` and `hero1` are enough to reach it. A `dynamic` field with an empty `ofComponents` in a Project that has no Components also emits a well formed item type now, `never`, where it emitted a type alias with no right hand side. A `dynamic` field that lists one Component twice allows it once now, so it derives one union member for that Component rather than two, in the Astro types and in `elek generate:types` alike.
  
  **The loaders raise `CoreError`** while they load content, the way the rest of Core does, rather than a plain `Error`. An item whose Component the Project cannot resolve names the Entry, the field and the Component, and nothing an editor typed.
- 043e54c: **Git against elek.io Cloud's git hosts with a session.** Core answers git's credential requests for elek.io Cloud's git hosts itself. The first time a session meets a Project, it asks `POST /management/v1/projects/{id}/git-token` when it holds no token for that git host, and `PUT /management/v1/projects/{id}/git-access` when it does. It keeps one token per host in memory. The person's credential store is never asked about a Cloud host, and every other host keeps the person's own helpers.
  
  - **New option `cloud.gitUrl`** and environment variable `ELEK_IO_CLOUD_GIT_URL`, with the same precedence as `cloud.url`. They name the git hosts' URL pattern. Unset, it is derived from `cloud.url`: `https://api.<zone>` gives `https://*.git.<zone>`. `core.options.cloud.gitUrl` holds the pattern in use, or `null` when `cloud.url` carries no `api.` label, and Core then installs no helper and logs a warning.
  - **A refused git token is asked for again once.** Core drops it and runs the command once more. A second refusal throws `Unauthorized`.
  - **Signed out**, a git command against a Cloud host throws `Unauthorized`, unless `ELEK_IO_REMOTE_ACCESS_TOKEN` is set, which then reaches Cloud's hosts too.
  - **A failed call to elek.io Cloud is the git command's error**: `NotFound` for a Project the session cannot see, `RateLimited` until `Retry-After` passes, and `PreconditionFailed` when elek.io Cloud or the git host is unreachable, so `provision()` keeps its offline fallback.
  - **One session per process.** Each `git-token` replaces the session's older tokens on that host, so two processes or two Cores sharing a session revoke each other's.
  - **Inside Electron**, Core's helper runs the app's binary with `ELECTRON_RUN_AS_NODE=1`, so keep Electron's `RunAsNode` fuse on.
  - Core listens on a random loopback port for its helper, opened by the first git command and closed by `dispose()`.
  
  **`ELEK_IO_REMOTE_ACCESS_TOKEN` goes through the same helper instead of askpass.** A refused token now fails a Git LFS transfer with `Unauthorized` instead of retrying it forever. The token no longer reaches git's environment, and it works inside Electron.
  
  **git never runs an askpass program.** Core sets `GIT_ASKPASS` empty for every git command, so a desktop's `SSH_ASKPASS` or a configured `core.askPass` no longer opens a dialog for a remote without a credential. The command throws `Unauthorized` instead.
  
  **New exports** `cloudGitTokenResponseSchema` and `cloudGitAccessResponseSchema`, the two answers above.
- 3f8f942: **A model change that would delete stored content is refused.** `collections.update()` and `components.update()` used to apply three changes that permanently drop content, without asking and without reporting it: removing a field definition, narrowing a `dynamic` field's `ofComponents` and narrowing an `entry` field's `ofCollections`. The values were dropped from every Entry and the change was committed. Both methods now throw `Conflict` before anything is written, and the Project is left byte for byte as it was. See `docs/schema-changes.md`.
  
  **If your script relied on the silent apply, it has to accept the loss.** Catch the `Conflict`, read the `content_loss` issues off `error.cause`, and send the same update again with `acceptedContentLoss`, a list of field definition ids:
  
  ```typescript
  import { CoreError, type EntryIssue } from '@elek-io/core';
  
  try {
    await core.collections.update({ ...collection, projectId, fieldDefinitions });
  } catch (error) {
    if (error instanceof CoreError && error.type === 'Conflict') {
      const issues = error.cause as EntryIssue[];
      await core.collections.update({
        ...collection,
        projectId,
        fieldDefinitions,
        acceptedContentLoss: issues
          .filter((issue) => issue.issue === 'content_loss')
          .map((issue) => issue.fieldDefinitionId),
      });
    }
  }
  ```
  
  - **An id you do not name still refuses**, so an acceptance written for one edit never carries a second one through. There is no default, no constructor option and no Project setting that turns the guard off, and sending the same update again unchanged refuses again.
  - **An update that drops no stored value is never refused.** A removed field no Entry holds a value for, a Collection with no Entries, a Component no Collection references, an empty allowlist, a widened or reordered one, a renamed slug and an added field all apply as before.
  - **New issue type `content_loss`**, reported in the same list and the same error as the issues you already resolve, so one call reports everything about one update. Each one carries the Collection, the Entry, the field definition's id and slug, the Component item where there is one, the language where the drop is per language, and a `currentValue` holding exactly what would go.
  - **New exported types** `EntryIssue`, `EntryIssueType`, `EntryIssueLocation`, `EntryTransformIssue`, `UniqueCollisionIssue`, `ContentLossIssue`, `ContentLossReason`, `ValueLoss`, `FieldRemovedLoss`, `ComponentsNarrowedLoss` and `CollectionsNarrowedLoss`. `EntryIssue` is a discriminated union now, so `issue.currentValue` needs a `switch` on `issue` first and a type added later stops an exhaustive consumer from compiling.
  - **Narrowing a Component's own `dynamic` or `entry` field** answered with a `constraint_violation` asking for a corrected Value, which no Value could satisfy. It answers with the same refusal as a Collection's now, and applies once accepted.
  - **`projects.upgrade()` accepts the content a migration Core ships deletes**, and nothing else, so a Project whose migration drops a field definition still upgrades. Each accepted loss is written to the log as ids and a count.
- 2b93c56: **Every dependency is up to date.** The dependencies Core ships inside its bundles moved like this:
  
  | Dependency                   | From    | To      |
  | ---------------------------- | ------- | ------- |
  | `@hono/node-server`          | 2.0.12  | 2.1.5   |
  | `@hono/zod-openapi`          | 1.5.1   | 1.6.3   |
  | `@scalar/hono-api-reference` | 0.11.11 | 0.12.13 |
  | `@sindresorhus/slugify`      | 3.0.0   | 3.0.1   |
  | `fs-extra`                   | 11.4.0  | 11.4.1  |
  | `hono`                       | 4.12.32 | 4.13.13 |
  | `mime`                       | 4.1.0   | 4.1.1   |
  | `p-queue`                    | 9.3.3   | 10.0.0  |
  | `uuid`                       | 14.0.1  | 14.0.3  |
  
  `semver`, `winston` and `winston-daily-rotate-file` stayed where they were. No export of any entry point was added, removed or renamed. The published declarations do carry `z.ZodTypeAny` where they used to carry `z.ZodType`. Zod 4.4.3 exported `ZodTypeAny` as a second name for `ZodType`, and Zod 4.6 declares it as a deprecated alias of its own, so the name Core's source already wrote now shows in the declarations. It resolves to your copy of Zod either way.
  
  **One behavior changed, in slugs.** slugify 3.0.1 fixed a contraction or a possessive followed by punctuation, so `Ada's, blog` now gives `adas-blog` where it used to give `ada-s-blog`. A slug already stored keeps its value, and only a slug derived after the update differs.
  
  **tsdown's peer range is `^0.23.0`**, up from `^0.22.3`, and it stays inside the minor the suite proves. It is the optional peer `elek generate:client` and `elek generate:types` need with `js` as the language, so install tsdown 0.23 or later alongside Core if you use either. `typescript` is unchanged at `^5.0.0 || ^6.0.0 || ^7.0.0`, which is what tsdown 0.23 declares.
  
  **Generating JavaScript prints no deprecation warning.** Core passed the compiler an option it had deprecated, which printed a warning a consumer could only read as something they had done.
- 2ac5e2e: **The documentation inside the package resolves by name.** `exports` maps `./docs/*`, so you reach the reference of the exact Core version you install without knowing where the package keeps its files. The subpath answered with `ERR_PACKAGE_PATH_NOT_EXPORTED` before.
  
  ```typescript
  const indexUrl = import.meta.resolve('@elek-io/core/docs/index.md');
  ```
  
  This is an addition to `exports` and nothing more. It adds no file to the package, and no other entry point changes.
- 1857d0d: **The documentation no longer covers elek.io Cloud.** The pages `docs/cloud-account.md`, `docs/cloud-git.md` and `docs/reporting.md` are gone from the package, and so is what the pages that stay said about the `cloud` options, the `ELEK_IO_CLOUD_*` variables and elek.io Cloud's git hosts. They described calls you cannot make, because elek.io Cloud is not released. The documentation comes back with elek.io Cloud.
  
  The same release makes every page of `docs/` resolvable by name, and these three are not among them. `@elek-io/core/docs/cloud-account.md`, `@elek-io/core/docs/cloud-git.md` and `@elek-io/core/docs/reporting.md` do not resolve. `core.logger.tail()` keeps its documentation: what `docs/reporting.md` said about it is in `docs/usage.md` from this release.
  
  Nothing is removed from the code. `core.cloud.account`, `core.cloud.reports`, the `cloud` options and the `ELEK_IO_CLOUD_*` variables are all still there and every type stays exported. Until the pages are back, Core's repository describes the options in `contributing/cloud.md` and the git side in `contributing/git-credentials.md`.
- b4e6c48: **dugite `^3.2.3` is required.** The peer range rises from `^3.0.0`. dugite 3.2.3 is the first release whose embedded Linux git links `libcurl.so.4`. Earlier releases link `libcurl-gnutls.so.4`, which Fedora, RHEL, openSUSE and NixOS do not ship, so every fetch, push and clone against an HTTP(S) remote failed there. Update dugite alongside Core.
  
  **A git that cannot load a shared library throws `PreconditionFailed`** naming the library, rather than `Internal` with the loader's message only in `error.cause`. This covers a missing library and a `libcurl.so.4` built for another TLS backend.
- 2613bda: **A rename that breaks a build releases as a major.** A Project that changes a Component's slug or a Collection's plural slug now gets a major Release where it got a patch before. A Project at 0.2.0 that changes a Component's slug now releases 1.0.0 where it released 0.2.1 before. `prepare()` reports each of these as a change of its own, and `create()` takes the bump from it:
  
  - **A Component's slug changed.** Its generated type names are built from the slug, the slug addresses it in the API, and in Astro every item of the Component carries it as `componentSlug`, which a page's dispatch switches on. `componentChanges` carries `slugChanged`.
  - **A Collection's plural slug changed.** Its generated type names, its generated client key and its Astro collection name are built from the plural slug, and the plural slug addresses it in the API. `collectionChanges` carries `slugChanged`. A changed singular slug stays a patch, because no generated name, key or path is built from it.
  - **A `dynamic` field's `ofComponents` changed.** The generated types restate the list, so narrowing it, widening it and replacing an empty list with an explicit one all change them. Narrowing also strips the Component items it no longer allows, and an update that would strip one is refused until you accept the loss. `fieldChanges` and `componentFieldChanges` carry `ofComponentsChanged`.
  
  Nothing else changes its bump, and no Project is migrated: one released before this version keeps the version it got.
  
  **Three new values.** `CollectionChangeType` and `ComponentChangeType` gain `slugChanged`, `FieldChangeType` gains `ofComponentsChanged`. An exhaustive `switch` or a map keyed by one of them stops compiling until it handles them.
  
  `@elek-io/core/docs/releases.md` now lists every change a diff can carry with the bump it contributes, and says what a major Release asks of a consumer. The `release` channel follows the newest Release whatever its bump, so pin an exact version to decide yourself when to move.
- 2b93c56: **Every string length Core bounds is counted in Unicode code points.** Zod counts that way from 4.5.0 on, and Core follows it instead of keeping a count of its own. A smiling face emoji counts as one where it used to count as two, and a flag counts as two where it used to count as four.
  
  What that lets through, and what it now refuses:
  
  - A report `message`, capped at 5000, takes 5000 emoji where it used to take 2500.
  - An account password of 12 to 128 now needs 12 emoji. Six used to be enough and are refused with `BadRequest`.
  - A User's `name`, capped at 256, takes the same way more astral characters.
  - A string Field's `min` and `max` and the `defaultValue` checked against them agree again, so a definition whose default is two emoji inside `min: 2, max: 2` is accepted where it used to be refused.
  
  Nothing stored changes, and no limit moved. A counter in your own interface has to count the same way, for example with `[...value].length`, or it disagrees with what Core accepts. elek.io Cloud holds limits of its own, so a value Core accepts can still be refused there.
- 917fea2: **A rendered table has column headers.** Core's renderers emitted every cell of a table as `<td>` in one flat `<table>`, so a screen reader announced no column headers and the table failed WCAG 1.3.1 Info and relationships at level A. Nothing could be done about it from the outside either: `table.align` reached the `table` handler, and the cell that had to apply it was given only its own node and its rendered children.
  
  **The output changes for every consumer who never touched a renderer**, which is the point of the fix. The defaults of `@elek-io/core/astro` now emit:
  
  - The first row's cells as `<th scope="col">` inside `<thead>`, and every row below as `<td>` inside `<tbody>`. Neither wrapper is emitted empty, so a table of one row is a header with no body and a table of no rows is an empty `<table>`.
  - A column's alignment as `style="text-align:left|center|right"` on every cell of that column, header and body alike. A column the markdown left unaligned gets no style at all, so its body cells keep the start edge of the reading direction. Its header cell is centered, because that is what a user agent does with a `<th>` of its own accord, and only your own CSS can change that.
  
  There is no migration step, because what changed is the markup. CSS that reached a table's header cells through `tr td` selects `thead th` now.
  
  **Every renderer is handed an `MdastNodeContext` as its last argument**, holding `index` and `ancestors` with the root first and the direct parent last. It is what a handler cannot read off its own node. A handler that does not need it declares fewer parameters, so every renderers object that compiles today keeps compiling.
  
  **New exports** `MdastNodeContext`, and `isTableHeaderCell` and `tableCellAlign`, which answer a table cell's two questions from its context so an override of `tableCell` does not have to reimplement the default. `MdAstTableAlign` and `mdAstTableAlignSchema` name a column's alignment, and `ParentHandler` and `LeafHandler` name the two handler shapes `MdastRenderersBase<T>` is built from.
  
  A table still has no `<caption>`, because mdast has no caption node for Core to render one from. A page that puts a wide table into a horizontally scrolling box has to name that region itself. See `docs/markdown-content.md`.
- 2b93c56: **Zod `^4.6.6` is required.** The peer range rises from `^4.3.6`. Astro raised its own Zod dependency to `^4.6.6` in 7.4.0, and Core's floor is the highest Zod floor in the tree, so anything below it lets another package pull a second physical Zod.
  
  Two copies break the Astro integration at runtime and every schema Core hands you at type-check time, because Zod v4 brands a schema with its exact version. The floor is the same for everyone, even though Astro itself is an optional peer.
  
  Raise your own Zod to 4.6.6 or later when you take this Core, then run your package manager's dedupe. `pnpm why zod`, `npm ls zod` or `yarn why zod` has to report exactly one version.

### Patch Changes

- 47ed119: **Astro's default renderers render every field their node carries.** Four defaults in `@elek-io/core/astro` dropped part of the node they were given, so a consumer who supplied only the three required handlers got markup the markdown does not say. Their output changes with no change to your code, so look at your CSS where you style these:
  
  - **`list`** writes `<ol start="5">` for a list authored as "5.". Nothing is written for a list that starts at 1 or carries no start, and a list starting at 0 keeps `start="0"`.
  - **`listItem`** renders `<input type="checkbox" disabled>` ahead of a task item's text, with `checked` on it only where the item is checked. The box is named through `aria-label` with the text of the item's own blocks, a list directly inside the item left out, so a screen reader meets more than a checked state and that list's items keep their names to themselves. An item carrying no text, or only whitespace, gets no name. An item whose `checked` is null renders as before. No class name is added, so such an item keeps its list marker beside the box, and `li > p { display: inline }` is the CSS that puts box and text on one line.
  - **`footnoteReference`** carries `id="fnref-<identifier>"`, which is what the way back below points at.
  - **`footnoteDefinition`** ends with `<a href="#fnref-<identifier>" aria-label="Back to content">↩</a>`.
  
  `docs/markdown-content.md` gained two sections: the five fields a default still drops and what to override for each, and where a default cannot reach, which names the placements the defaults leave as they are and what an override or CSS does about them.
- aa5180f: **`ELEK_IO_LOG_LEVEL` sets the level of Core's own logger and nothing else.** `docs/usage.md` said that setting it to `error` keeps Core out of an Astro build's output.
  
  The setting reaches `core.logger` alone. At `error` a build loses Core's own lines, and that list is open: the line each Core writes when it starts, the one the integration's writes when it is disposed, the line per slug index rebuild, every git command that changes the copy `elek()` fetches, and every warning Core raises. Core's log file then holds nothing about the build but what failed. The `[elek]`, `[elek-assets]` and `[elek-entries]` lines stay, because the integration and the loaders report through Astro's logger.
  
  The docs now say that, and point at `astro build --silent` for the lines the setting does not cover. That flag silences everything Astro's own logger writes, the loader lines included, and it does not reach Core's logger, so a build that prints nothing needs `--silent` and `ELEK_IO_LOG_LEVEL=error` together. Either way a failing build still prints the error that stopped it and still exits non-zero. No behavior changed.

## 0.25.1

### Patch Changes

- 31b644e: `core.projects.synchronize()` pushes a Project to a new, empty remote. It rebased onto `origin/draft` first, which an empty remote does not have, so it threw `Internal` before anything was pushed. `getChanges()` threw the same way.

  **The first push.** Against a remote without `draft`, `synchronize()` sends `main`, `draft` and the Project's Release and preview tags in one `git push --atomic`, after uploading the LFS objects of every ref. The remote takes every ref or none, so it never holds `draft` without `main`, unless it hides one of them with git's `receive.hideRefs`. Tags of Releases made before the Project had a remote reach it this way, and upgrade tags stay local. Afterwards `main` tracks `origin/main` and `draft` tracks `origin/draft`, and the next `synchronize()` integrates and pushes as before. A remote without atomic push support throws `PreconditionFailed` and receives no ref, though the LFS objects, which go first, may already be uploaded.

  **A remote holding something else is refused.** `synchronize()` throws `PreconditionFailed` and pushes nothing when the remote has refs but no `main` or `draft` that shares history with the Project. That includes a repository a git host created with a README, a license or a `.gitignore`. Core never merges unrelated histories and never force pushes, so connect a Project to an empty repository.

  **A remote holding the Project's `main` alone** gets the same first push, which creates `draft`. A git host's instructions for pushing an existing repository leave a remote in that state. When that `main` holds commits the local `main` lacks, `synchronize()` throws `PreconditionFailed` instead.

  **`getChanges()` before the first push** reports every commit of the current branch as `ahead` and none as `behind`. A guarded `delete()` therefore throws `Conflict` for the unpushed work rather than `Internal`. It asks the remote which branches it holds, so after `setRemoteOriginUrl()` points at a new empty remote, branches the old remote left in the remote-tracking refs no longer count as pushed.

  **Synchronize before the first Release on a new remote.** A Release there sends only its own tag, and a preview Release sends `draft` without `main`, so the earlier tags and `main` arrive only through the first push of `synchronize()`.

  **New on `core.git`.** `remotes.listOriginRefs()` lists the refs `origin` advertises, `mergeBase()` returns the best common ancestor of two commits or `null` for unrelated histories, and `push()` takes a `setUpstream` option.

## 0.25.0

### Minor Changes

- c899bbd: Core signs in to an elek.io account. `core.cloud.account` has `signUp()`, `signIn()`, `signOut()`, `read()`, `onTokenChange()` and `hasToken`, and every elek.io Cloud call that uses the session carries its token as a bearer token, reports included.

  **Signing in.** `signIn({ email, password })` answers `{ token, account }`, keeps the token in memory and sets a `cloud` User with the account's id, name and email. The User keeps its language and its local API settings. A wrong address or password throws `Unauthorized`, and an address that is not verified yet throws `Conflict`, so a sign in form can tell the two apart.

  **Signing up has two outcomes.** `signUp({ name, email, password })` answers `{ outcome: 'session', token, account }` and signs in the way `signIn()` does. Or it answers `{ outcome: 'verification' }` when the address has to be verified first, which carries no account, keeps no token and leaves the User as it was. A password has 12 to 128 characters.

  **The token stays in memory.** Core never writes it into `user.json`, a log file or `core.options`. A host persists it and hands it back through the new `cloud.token` option, and a script through the new `ELEK_IO_CLOUD_TOKEN` environment variable. The option wins over the variable. `onTokenChange(listener)` tells the host every token Core keeps and drops, so its stored copy stays current. Signing in and signing up never send the token Core holds, so a mistyped password keeps it.

  **Reading the account** answers the account of a live session and makes the User follow it, so a name or an address changed on the account reaches the next commit.

  **When a session ends.** A 401 to any elek.io Cloud call that sends the token forgets it and throws `Unauthorized`. `read()` answers `null` and forgets the token when the session is not live. Either way the User stays `cloud`, and the host asks the person to sign in again.

  **Signing out** sends the request, forgets the token and sets a `local` User that keeps the name and the email. When the request fails, Core still signs out on this machine, logs a warning and resolves.

  **The committer follows the User.** Commits, merges, rebases, pulls and tags carry the current User as author, committer and tagger. A commit made after the User changed kept the committer from when the Project was created or cloned before.

  **No identity in a Project's git config.** Core hands git the User through the environment of each command and no longer writes `user.name` and `user.email` into a Project's local git config. So `init` and `clone` need no User, and only a commit throws `Unauthorized` without one.

  **A Project is changed through Core only.** Git run by hand, another git client or an editor writing a Project's files is not supported. Reading the files with any tool is safe.

- c899bbd: The `production` branch is now `main`, the `work` branch is now `draft`, and the `production` channel is now `release`. The channels are `release`, `preview` and `draft`.

  **Why the new names.** Every git host points a new repository's default branch at `main`, and a plain `git clone` checks out the default branch, so released content is what the host and such a clone show. `draft` matches the channel that reads that branch, so you no longer translate between the `work` branch and the `draft` channel. `release` matches the word Desktop uses, Release, and the type of the tag the channel resolves to.

  **What Core does now.** `core.projects.create()` makes its first commit on `main`, then creates and switches to `draft`. `core.releases` diffs `draft` against the released `main` and promotes `draft` into it. Provisioning defaults to the `release` channel, and the `draft` channel follows the `draft` branch.

  **A clone lands on `draft`.** `core.projects.clone()` checks out a local `draft` tracking `origin/draft`, whatever the remote's default branch, so edits and `core.releases` work right after a clone. A Project remote holds both `main` and `draft`, so a remote without `draft` throws `PreconditionFailed` and leaves nothing behind.

  **A Release never leaves `main` and `draft` apart.** With a remote, a full Release pushes `main`, `draft` and its tag in one `git push --atomic`, and a preview Release pushes `draft` and its tag the same way. The remote takes every ref or none, so another working copy that synchronizes holds the released content on `draft`. A remote without `draft` gets it from the push. A remote that does not support atomic pushes throws `PreconditionFailed` and nothing is pushed, Core does not fall back to separate pushes. A rejected push unwinds the Release as before.

  **With a remote, a Release compares against the remote's `main`.** `core.releases.prepare()` reads the remote as last fetched and never fetches. `create()` and `createPreview()` fetch first, LFS objects included, and `create()` builds on the remote's `main`. A local `main` that is missing after a clone, or behind after another working copy released, no longer changes the bump. All three throw `PreconditionFailed` before changing anything when `draft` lacks commits of the remote's `draft`, which needs a `synchronize()` first, and when `draft` lacks commits of the remote's `main`, the local `main` holds commits the remote's lacks, or there is no `main` anywhere. Without a remote, Releases compare against the local `main` and push nothing, as before.

  **Nothing is migrated, and the old names are not accepted.** A channel or ref of `production` is refused like any unknown value. `ELEK_IO_CHANNEL=production` throws a `BadRequest`, and so does a `ref` of `production` in `core.projects.provision()`, `elek provision --ref` or `defineElekConfig()`. Replace them with `release`, and name the branches `main` and `draft` in code that names one, such as `core.projects.branches.switch()`. A Project created by an earlier Core is not supported.

### Patch Changes

- c899bbd: Three schemas Core used internally are now exported: `projectScopeSchema` and `collectionScopeSchema`, the ids a create or update call is scoped by, and `upgradeableFileSchema`, the Core version a file needs to be considered for an upgrade. Nothing about how Core behaves changes.

## 0.24.0

### Minor Changes

- b94ef55: The `file.cache` option is now `cache`, and it covers every cache Core keeps, not only parsed files.

  **One switch for everything Core keeps in memory.** `cache: false` also stops Core from keeping the index that resolves Collection and Component slugs. With only the file cache off, a Core reading files another application writes, as the Astro loaders do during `astro dev`, kept resolving a Collection under the slug it had before the Desktop app renamed it. Rename `file: { cache }` to `cache`.

  **An unknown option throws.** The constructor ignored keys it did not know, so a leftover `file.cache` would have been dropped without a word and caching turned back on. An option Core does not know, at any level, now throws a `BadRequest`.

  **The Astro loaders notice a renamed Collection.** Astro names a collection after a Collection's plural slug, so renaming it, or giving its slug to another Collection, needs a restart of `astro dev`. The Entries loader now says so and stops reloading, the way it does for a changed content model, instead of failing the reload or loading the other Collection.

  The log attribute `elek.options.file.cache` is now `elek.options.cache`.

- 89fa62d: Fixed seven bugs that each made a documented promise untrue.

  **Disposing twice no longer hangs.** `LogService.close()` ended winston's underlying stream, and an ended stream never emits `finish` again, so a second `close()` returned a promise that never resolved and took `ElekIoCore.dispose()` with it. The first call's promise is now kept and handed back to every later one, so a double dispose and two concurrent disposes both resolve.

  A write after `close()` is dropped rather than thrown along with it. It used to raise `ERR_STREAM_WRITE_AFTER_END`, which is what a host still holding `core.logger` saw, and what `dispose()` itself hit on its second run. The payload is still validated, so a malformed record fails whether or not teardown has run.

  **A dynamic field survives a schema change.** Neither the Collection cascade nor the Component cascade passed a `componentResolver`, so an updated `dynamic` field reached schema generation without one and the update failed as `Internal`. What `docs/schema-changes.md` promises for that field, re-validating the existing value and raising a `Conflict` when it no longer fits, could not happen at all. Both cascades now pre-load the Components their field definitions reach.

  **A Component can hold any Component.** `create` and `update` walked a dynamic field with an empty `ofComponents` as if it named every Component in the Project, its own id included, so updating such a Component reported it as its own cycle and a second one could not be created. An empty `ofComponents` declares no edge, because schema generation answers it with a permissive item schema and never recurses, so the cycle check skips it.

  **A deep markdown tree is rejected rather than fatal.** The nesting depth guard was a root-level `.refine`, which runs after zod has walked the whole tree. A tree deep enough to matter overflowed the stack during that walk, so `safeParse` threw `RangeError` instead of returning the issue. The guard now runs in front of the object schema.

  **`isProject` means Project.** The guard narrows to `Project` and validated against the file schema, so a `project.json` read straight off disk passed while carrying neither `remoteOriginUrl` nor `isProvisioned`. It validates against `projectSchema` now.

  **A slug resolves against the tree git left behind.** Collections and Components are looked up by slug through an in-memory index, and nothing dropped it when git changed the working tree. After `core.projects.synchronize()` pulled a renamed Collection, its old slug still resolved to it, and the slug another Collection now held could be taken a second time. The index is now dropped on every clone, pull, merge, rebase, switch and hard reset, together with the file cache.

  **A failed re-run in watch mode says so.** `elek export`, `elek generate:client` and `elek generate:types` discarded the promise of every watch triggered re-run, so a failure after the first run became an unhandled rejection. Each now prints the same message the binary prints and goes on watching.

- 8d82210: `core.api.start()` and `core.api.stop()` return promises that settle once the port is bound or released.

  **`start()` says when it fails.** A busy port surfaced as an uncaught server `error` event while `start()` returned normally, so a caller could not tell a failed start from a running one. `start()` now resolves once the API is listening and rejects with `Conflict` when something else holds the port.

  **A second `start()` no longer strands the first server.** It replaced the tracked server, so the first one kept answering and neither `stop()` nor `dispose()` could close it until the process ended. A start while the API is running or still starting now rejects with `PreconditionFailed`.

  **`stop()` and `dispose()` release the port before they resolve**, so restarting on the same port right away works. Code that called `start()` and then polled `isRunning()` can await `start()` instead.

- d34604e: Add the `log.hostVersion` option, so the records an application logs through Core can say which build of it wrote them.

  ```ts
  const core = new ElekIoCore({ log: { hostVersion: '0.3.4' } });

  core.logger.error({ source: 'desktop', message: 'Uncaught error: ...' });
  // resource: { 'service.name': 'desktop', 'service.version': '0.3.4', ... }
  ```

  `service.version` was previously set only on Core's own records, because Core cannot read the version of a host that logs through it. That left a gap: a record an application logged carried nothing but `service.name` and the platform, so a log file handed over on its own could not be matched to a build. A report carries the application's version in its body, but somebody who zips `<dataDir>/logs` and mails it sends no body.

  An application that declares nothing is unchanged. Those records stay unversioned rather than borrowing Core's version, which would read as a lie to whoever opens the file, and a declared version never reaches a record Core emitted.

  The value must be a semantic version. A value that is not one throws a `CoreError` at construction, because `logRecordSchema` validates `service.version` on the way back in and an unparseable one would make every record of that run invisible to `core.logger.tail()`.

- ded3c80: Make Core's log file worth reading: what a User did now lands at `info`, and every record follows the OpenTelemetry log data model.

  **`info` records what happened.** Creating, updating and deleting a file sat at `debug`, and so did every git command. An application that ships Core to end users runs it at `info`, so a log file from a real machine held errors and nothing anyone did. Those lines are `info` now, together with the git commands that change a repository or a remote: `commit`, `add`, `push`, `pull`, `fetch`, `clone`, `init`, `merge`, `rebase`, `reset`, `switch`, LFS transfers, `remote add`, `config --local` writes and creating or deleting a branch or tag. What stays at `debug` is how Core did it: cache hits and misses, `status`, `log`, `rev-parse`, `--version` and the other reads. Running at `debug` records what it always did, only better sorted.

  **Deleting something is recorded at all.** Ten places removed files and folders directly, so deleting an Entry, a Collection or a whole Project left no trace at any level. `JsonFileService` has a `delete` now and everything goes through it, which also fixes a bug: the file cache kept what was deleted, so reading a deleted Entry back handed out the deleted Entry instead of failing.

  **Every record follows the [OpenTelemetry log data model](https://opentelemetry.io/docs/specs/otel/logs/data-model/).** A line carries `severityNumber` next to `level`, a `resource` naming what emitted it (`service.name`, `service.version`, `os.type`, `host.arch`) and `attributes` with flat dotted [Semantic Convention](https://opentelemetry.io/docs/specs/semconv/) names: `error.type`, `code.function.name`, `file.path`, `http.request.method`, and the `elek.` namespace for what has no convention (`elek.project.id`, `elek.collection.id`, `elek.object.type`, `elek.method`). No `@opentelemetry/*` package comes with it. The shape is nearly free now and expensive to change once something parses it.

  That structure replaces string parsing on both ends. A service boundary logged `[BadRequest] (Asset.create) message` and callers picked it apart again, so the type and the method are attributes and the message is the message. A commit line carries the same ids the commit itself carries as trailers, so a log line and the commit it produced join without either being parsed. The record is also built key by key rather than from whatever winston left lying around, which keeps `process.argv`, `process.cwd` and the rest of winston's own uncaught exception block out of a file you may hand to someone else. The exception type, message and stack are kept, as `exception.*` attributes.

  The names themselves are declared rather than left to each call site. `logAttributeNames` is exported and lists every attribute Core writes, grouped by whether a Semantic Convention covers it, and `LogProps` accepts only those names for a `source: 'core'` record, so a misspelled or undeclared one fails the build instead of quietly writing a key nobody queries. `LogProps` is a discriminated union now, so a host logging through `core.logger` keeps a free `meta` exactly as before. A test checks what reached a log file, for the paths a type cannot see. No `@opentelemetry/*` package comes with any of this: the conventions package would cover 11 of the 36 attribute names, three of them from its unstable entry point, and the `@opentelemetry/api-logs` record type describes a different shape than a log file line.

  If you read Core's log files with your own tooling, the record shape changed and the old shape is not written any more. `LogProps` did not change, so calls into `core.logger` are unaffected, though `meta` should now use flat dotted keys.

- a35e7a3: Stop Core's log files carrying things they should not, and stop the logger feeding itself.

  Three fixes, all in what Core writes down. They matter now because a log file is about to become attachable to a bug report, and none of it was safe to send.

  **Upgrading a Project no longer logs what you wrote.** The upgrade path logged every entity file whole, before and after, at `info`. An Entry file carries every authored Value in every language, so anyone who had upgraded had their content sitting in a log file. It now records the versions it moved between, and for an Entry the number of Values and their field slugs. Git history already holds the real before and after at the exact commit, which is a better record than a log line ever was.

  **Project names are out of the log files too.** `elek provision` wrote the Project's name into Core's log; it writes the id now. A name buys a log reader nothing, since the id resolves to the object the moment the repository is on hand, and it is the one part of a line that reads as somebody's words. Build output from the Astro integration is unchanged and still names the Project it read, because that is your own terminal and never goes into a file.

  **Git commands no longer carry your name and email.** Core logs each command it runs, and three of them put your identity on the command line: the `--author` of every commit, and the two `git config --local user.*` writes. They are redacted now. Credentials embedded in a remote URL go the same way. Ids, paths and flags are untouched, since those are what make a log line worth reading.

  **A broken pipe cannot take the process with it any more.** Both log transports handled uncaught exceptions, including the console. So a console write that failed became a new uncaught exception, which was written to the console again. In an Astro build whose stdout had closed, that ran at 5450 records a second for thirteen minutes. Only the log file handles exceptions now, because the sink it writes to is not the one that failed.

  Alongside it, `log.hasProcessErrorHandlers` controls whether Core registers process-level `uncaughtException` and `unhandledRejection` handlers at all. It defaults to `true`, which is what Core has always done, so nothing changes unless you ask it to. `@elek-io/core/astro` now sets it to `false`, because inside a build the host owns the process.

  Two smaller things came with it. A git command taking 100ms or more was logged as a warning, which on Windows and Intel macOS meant every clone, merge and LFS transfer during entirely normal operation. Duration is recorded as a value now instead of deciding the severity. And `log`'s settings are individually optional, so pinning one no longer forces you to pin the other.

- 3878617: Add `core.logger.tail()`, which reads the last 24 hours of log files back as one blob you can hand to someone else.

  ```ts
  const tail = await core.logger.tail();
  // { encoding: 'gzip+base64', from, to, isTruncated: false, data: 'H4sIAAAA...' }
  ```

  It is on the logger rather than inside anything that sends it, because collecting diagnostics and sending them are two different things. A "save my diagnostics to a file" button needs the first and no network at all.

  **What comes back is safe to share.** Core decides what it writes down at the call site, so its own records are already clean. What the tail adds is the short list a call site never saw: the home directory prefix becomes `~`, key names on Sentry's default denylist are dropped out of the `meta` an application logs through `core.logger`, and a git signature, a credential in a URL or an address anywhere in the text is redacted. Nothing is silently removed. What came out says what it was, and a record that changed carries `redaction.masked.count` and `redaction.redacted.count`, the two the OpenTelemetry Collector's redaction processor stamps, so a reader can tell a deliberate gap from an empty one.

  **Ids, paths and timestamps stay exact.** They are not noise, they are the join: a tail plus the repository replays what happened, in order, with the commit for every step. Hashing or truncating an id would buy nothing and destroy that. Only the account name comes out of a path, and the structure below it is kept.

  **A run of identical records collapses into one and a count.** This is what makes a tail small enough to attach. A measured day was 78 MB, and two thirds of it was a single stack repeating up to 5450 times a second. Collapsed it came to 0.04 MB, and 4 KB gzipped, without losing anything a reader needs. `elek.log.repeat.count` and `elek.log.repeat.last_timestamp` say how many there were and how long it ran. An ordinary day is 1 to 25 KB, so `isTruncated` is expected to stay `false`.

  Records are read oldest first, streamed line by line and gunzipped on the way, so a very large file is never held in memory. Files a rotation never gzipped are read as they are, a half written last line is skipped rather than throwing, and a file that will not decompress gives up what it already read. A line is a record or it is nothing: `logRecordSchema` is the gate, so a log file written by a Core older than that shape is skipped rather than guessed at.

  `logTailSchema` describes what `tail()` returns and is exported, along with the `LogTail` type.

  Two limits worth knowing. winston has no per transport flush, so a tail collected immediately after a crash can be missing the last few lines, which are usually the interesting ones. `tail()` writes a marker and yields before reading to give the stream a chance to drain, but the gap is real. And a tail is personal data whatever it scrubs, because the ids in it resolve against the repository. Redaction lowers what it carries. It does not change what it is.

- 31ce4a8: Every public `migrate` method now throws a `CoreError` instead of a raw `ZodError` when a file on disk does not match what Core expects.

  ```ts
  try {
    core.entries.migrate(JSON.parse(content));
  } catch (error) {
    // Previously a ZodError, which no `instanceof CoreError` branch caught
    if (error instanceof CoreError && error.type === 'BadRequest') {
      // error.cause is the ZodError, so the issues are still there
    }
  }
  ```

  `docs/error-handling.md` promises that all services throw `CoreError` on failure, and this was the one place that did not hold. It matters more than the five methods suggest, because `migrate` sits on every read path: reading a malformed Entry, Asset, Collection, Component or Project raised an error a consumer catching `CoreError` never saw.

  The type is `BadRequest`, with the `ZodError` kept as `cause` so nothing is lost. A `VersionSkew` raised while applying migrations still passes through unchanged, since a file written by a newer Core is a different failure from a file Core cannot read at all.

  Anyone catching `ZodError` around a read or a `migrate` call has to catch `CoreError` instead.

- bfd111c: Reading something that is not there now fails with `NotFound`, the way `docs/error-handling.md` has always said it does. It used to fail with `Internal`, so the local API answered `500` for a missing Entry.

  ```ts
  try {
    await core.entries.read({ projectId, collectionId, id });
  } catch (error) {
    // Previously Internal / 500, carrying Node's raw ENOENT message
    if (error instanceof CoreError && error.type === 'NotFound') {
      // ...
    }
  }
  ```

  Node reports a missing file with an `ENOENT` code rather than a type, and nothing turned that into a `CoreError`, so it reached `CoreError.fromUnknown`, which types everything it does not recognise as `Internal`. `JsonFileService` now answers a missing file with `CoreError.notFound`, and every entity read goes through it.

  It affects reading a Project, Collection, Component, Entry or Asset by id, and listing or counting the contents of a parent that does not exist. Addressing a Collection or Component **by slug** already answered `NotFound`, so the two forms disagreed for the same condition and now agree.

  The same change closes a second gap. `entries.create` and `collections.create` read the Project's languages between the boundary's pre-parse and the validation that follows it, which sits outside every `try`, so creating in a Project that does not exist threw a raw `Error` that no `instanceof CoreError` branch caught. That read is one of the reads above, so it now raises a `CoreError` like everything else.

  Anyone branching on `statusCode` or `type` sees `404` and `NotFound` where they saw `500` and `Internal`. Nothing is added to `CoreErrorType`, so a `satisfies Record<CoreErrorType, true>` map still compiles.

- fff8f8c: Cap every field of a report, with the same limits elek.io Cloud enforces.

  elek.io Cloud (theoretically) takes a report from anybody, so it bounds every string it stores. Core now holds the report schemas to the same numbers, so a report that passes them is never refused by Cloud for its shape, and a form built on them can show every limit before anything is sent.

  | Field | Limit |
  | --- | --- |
  | `message` | 10 to 5000, no control characters except tabs and line breaks |
  | `user` | A User, whose `name` and `email` now carry limits of their own |
  | `desktop.version`, `core.version` | A semantic version of up to 64 |
  | `desktop.runtime.*` | Up to 64 digits, letters, `.`, `+` and `-` |
  | `core.platform`, `core.arch` | Up to 32 lowercase letters, digits and `_` |
  | `core.osRelease` | Up to 64 printable ASCII characters |
  | `logs.data` | Base64, up to 2 MB |

  A length counts UTF-16 code units, as `String.length` does, so an emoji counts as two. That is the unit a character counter has to use.

  **A report's `user` is a User and nothing looser.** Its `name` and `email` are held to the User's own limits, so one prefilled from `core.user.get()` always passes. Its `language` stays one of the languages Core supports rather than any language tag, because that is all a User can have.

  **What Core fills in is validated like the rest.** A `core` value or a log tail outside its limit is a `BadRequest` and nothing is sent, as a body over 2 MB already was. Node's values and the operating system's own limits leave the `core` block no room to fail.

- f8479d6: Add the schemas a report is made of, a `RateLimited` error type and a configurable elek.io Cloud URL.

  The service that sends a report comes next. These are the parts around it that other repositories need first: an application building a report form imports the schemas, and elek.io Cloud is built against the request they describe.

  **The schemas.** `createBugReportSchema` and `createFeedbackReportSchema` describe what an application collects, both extending `createReportBaseSchema`, and `createReportSchema` is the discriminated union of the two. A report is a message, who sent it and what they were running. A bug adds whether to attach logs, which is consent.

  They are exported from the browser entry, so a renderer that cannot touch the filesystem can still validate a form against the same schema Core will, and the cap is readable off the schema (`createBugReportSchema.shape.message.maxLength`) rather than copied into a character counter.

  Who sent it is the User, both kinds of them, or null when there is no User yet. It is prefilled from `user.get()` and meant to stay editable, so somebody can be reached at an address other than the one their commits are signed with, and so a report still has a way back on a broken first run, which is when the button matters most. All of it is self-declared and none of it is proof of anything: whether a sender is who they claim is what a session says once Cloud sign-in exists, never what a body says.

  What they were running is the one part Core cannot know, so elek.io Desktop hands over its own version and the Electron, Chrome and Node versions underneath it.

  `reportRequestSchema` is the whole body Core sends and `reportResponseSchema` is what comes back. The request extends the same base, so the cap a form enforces and the cap Cloud is promised are the same one, and adds the two things only Core knows: the Core version and machine it ran on, and the log tail when it was asked for.

  **`RateLimited`, a new `CoreError` type**, mapping to 429. Sending a report is the first thing Core does over the network that is not git, and being turned away for sending too much is not the same as a precondition failing. Anything switching exhaustively on `CoreErrorType` gains a case.

  **`cloud.url`, a new option**, defaulting to `https://api.elek.io` and overridable through `ELEK_IO_CLOUD_URL`. A hardcoded host would make an outbound call untestable at every layer, from Core's own suite to an application's end to end run. A trailing slash is dropped. A value that is not an http or https URL throws rather than falling back, because falling back would send to production on the strength of a typo.

- c4319c0: Add `core.cloud.reports.create()`, which sends a bug report or feedback to elek.io Cloud.

  ```ts
  const { id } = await core.cloud.reports.create({
    type: 'bug',
    message: 'Deleting a Collection spins forever after confirming the dialog.',
    user: await core.user.get(),
    desktop: {
      version: '0.5.0',
      runtime: { electron: '40.1.0', chrome: '142.0.0.0', node: '24.12.0' },
    },
    hasLogConsent: true,
  });
  ```

  This is the first thing Core does over the network that is not git. It sits under `core.cloud` rather than at the top level because elek.io Cloud is several APIs rather than one, so `core.cloud.reports` says which of them a call belongs to and leaves the others somewhere to land. Where it goes is the `cloud.url` option, so it is testable at every layer rather than a constant. No HTTP client came with it, only the `fetch` Node already has.

  **Core fills in exactly two things.** The Core version and the machine it is running on, and the log tail when a bug report consented to one. Everything else passes through from the caller, validated, and nothing else is added: `hasLogConsent` is consent to attaching a tail rather than part of the report, so it is answered by what `logs` holds and is never sent on.

  **Who sent it is not read for you.** Core does not call `user.get()`, because the address somebody can be reached at belongs in the form that collected the report and is meant to stay editable there. Whatever is passed is what is sent, including `null` for a machine that has no User yet, which is exactly when a report is worth having.

  **Feedback never carries logs.** There is nothing on it that could turn one on, so a tail is attached only to a bug report that asked for one. What a tail holds and what it does not is `core.logger.tail()`'s answer, unchanged by being sent somewhere.

  **There is no retry.** A retry after a timeout can duplicate a report elek.io Cloud already accepted, and Core cannot tell the difference from the outside. Core waits 15 seconds and hands the failure back, so sending again is a decision somebody makes rather than one Core makes for them. What comes back is typed: `BadRequest` for a rejected body, `Unauthorized` for a refused credential, `RateLimited` for too much sent from here recently, `PreconditionFailed` for a Cloud that could not be reached or did not answer, and `Internal` for a Cloud that failed or answered a created report with something that is not one. A 201 whose body does not parse throws rather than handing a caller something unvalidated.

  Two smaller decisions. Read-only mode does not block a report, because `isReadOnly` protects a Project and its remote and a report mutates nothing local, so being unable to write is a reason to send one. And a body over 2 MB is refused here instead of on the wire, since base64 inflates a gzipped tail by a third and the caller learns the same thing without the round trip.

  The whole feature is a privacy feature, so the report itself never reaches a log file. A failure is recorded at the service boundary with the error type, the method and the status code, and never with what somebody wrote. Cloud's own answer is deliberately not read into the error message either, because it can echo back what was sent.

  All of it is documented in `docs/reporting.md`, which also covers what a log tail contains and what it does not.

- e01192e: Fixed five safety bugs. Three concern what leaves a User's machine, one concerns what the local API is reachable from, and one breaks a generated file.

  **The local API binds loopback only.** `LocalApi.start()` passed no `hostname`, so `@hono/node-server` bound every interface and anything on the network could read every local Project through an API that called itself local. It now binds `127.0.0.1`, and the startup line names the address it actually bound instead of asserting `localhost`. There is deliberately no option to widen it.

  **A relative markdown link can no longer resolve to another origin.** `mdAstLinkUrlSchema` rejected `//evil.com` but accepted `/\evil.com`, and an embedded tab, LF or CR did the same thing, because `new URL()` normalises all four into a protocol-relative URL:

  ```ts
  new URL('/\\evil.com', 'https://example.com').href; // https://evil.com/
  ```

  The shape check stays, and `new URL()` is now the oracle behind it: a relative URL has to keep the origin it was resolved against. Pattern matching is what let the first one through, so the fix does not add the missing characters to the regex.

  This is the one change that can reject content that validated before. A stored Entry holding such a link in a `markdown` Value now fails to parse on read, so the Entry does not open rather than the link becoming inert. Editing the link in the source file is the remedy. The URLs affected are the ones that were resolving somewhere other than where they appeared to.

  **A failed git command no longer carries the User's identity.** `CoreError.internal` was built from the raw argument list and raw `stderr`. Git echoes an offending argument back, so a failed `commit --author=` or `config --local user.name` put a name and email into the message, `logBoundaryError` wrote it at `error`, and a report sent with `hasLogConsent` shipped it to elek.io Cloud. `push()` and `rebase()` had the same defect.

  The message now carries the redacted command and the exit code. What git printed moves to the error's `cause`, which is thrown but never logged:

  ```ts
  catch (error) {
    if (error instanceof CoreError) {
      error.message; // the redacted command and the exit code
      error.cause; // what git actually printed
    }
  }
  ```

  Anything that showed `error.message` verbatim to a user shows less than it did. The local API already serves `err.cause.stack`, so the diagnostic survives. Redacting `stderr` in place was rejected because git's output is localised, so matching on English phrasing is already broken on a German or Japanese machine.

  **A file that will not parse no longer quotes itself into a log.** V8 puts a window of the input into its own `JSON.parse` message, and for a short entity file that window is authored content. `CoreError` now names the path, and V8's text moves to `cause`. The type is unchanged.

  **A newline no longer breaks the generated types file.** `escapeForSingleQuotedString` escaped the quote and the backslash only, so a line break reached a single-quoted TypeScript literal verbatim and ended the line rather than the string. Three free-form inputs reach it: a textarea `defaultValue`, a string select's `option.value` and `ofAssetMimeTypes`.

  The log privacy sweep now drives failure paths as well as service calls, which is why the git leak survived the previous sweep. A git command that fails, a file that will not parse and a schema that rejects all run with a User-typed string in play.

- cc4e55b: Settled six questions the code and the docs disagreed on. Two of them change a public shape, which on a 0.x version arrives as a minor bump, so read the two headings below before upgrading.

  **`core.git.status()` returns a described status.** It used to return `{ filePath }[]`, read off field index 8 of every porcelain v2 line. That field is `undefined` for an untracked entry, the similarity score for a rename, and the first word only for a path holding a space, so the array was reliable for nothing but its length.

  ```ts
  const status = await core.git.status(projectPath);
  // { isClean: false, files: [{ path: 'a file.txt', status: 'modified', isStaged: false }] }
  ```

  Lines are read by their type prefix now and the path is taken as the rest of the line. `status` is one of `added`, `modified`, `deleted`, `renamed`, `untracked` and `unmerged`, and `isStaged` says whether the change is in the index. `projects.synchronize()` puts `files` into the `PreconditionFailed` it raises on a dirty tree, so a caller can finally say which files are in the way.

  Anyone reading `filePath` off the returned array has to move to `files[].path`, and a `status.length > 0` check becomes `!status.isClean`.

  **`slug.index.json` is not written any more.** The UUID-to-slug map is what resolves a slug and enforces slug uniqueness, and it lives in memory per Core instance. The file next to it was written on every mutation and never read back, not even by the rebuild, which scans the entity folders instead.

  The map is unchanged, so nothing about resolving or creating by slug behaves differently. `core.util.pathTo.collectionIndex` and `core.util.pathTo.componentIndex` are gone with the file, as is the exported `slugIndexFileSchema`. A Project written by an older Core keeps its leftover files, and the generated `.gitignore` still names them so they do not show up as changes. `docs/storage-layout.md` says why reading such a file back is not a free optimisation.

  **A failed release leaves nothing behind.** `releases.create()` and `releases.createPreview()` recovered by switching back to `work`, which for a preview undid nothing at all, because a preview never leaves `work`. A failed preview kept its version commit and possibly an unpushed tag, and a full release that failed after tagging kept the merge, the version commit and the tag.

  Both now unwind: the tag is deleted, every branch they moved is reset to the commit it was on, and the Project is left on `work`. A push failure unwinds too, so a release is never made-but-unpublished, and the same call can simply be retried. Recovery is best effort and warns about a step it could not complete.

  **`ProjectService` writes roll back.** `update` is wrapped in `withGitRollback`, which is what `contributing/error-handling-internals.md` already claimed of every entity write, so a failure between writing `project.json` and committing it no longer leaves the tree modified. `delete` rolls back its removal, with the guards left outside so a refused delete never touches the working tree.

  `create` cannot use the wrapper, because for most of its window there is no `HEAD` to reset to. It removes the folder it made instead of routing through `delete()`, which asked git about a folder that may not be a repository yet and replaced the error the caller has to see with its own.

  **An unmatched resolution slug is refused.** A `resolutions` entry naming a field the new definitions do not declare was written into the Entry with no validation at all. Both `collections.update()` and `components.update()` now check every resolution slug before anything is written and throw `BadRequest` naming the Entry and the slug, so a stale resolution fails the whole update rather than reaching one Entry.

  **`datetime(0)` is the epoch.** The guard was `!value`, so the one numeric value that is falsy came back as the current time. It reads `undefined` and the empty string as absent now, which keeps every internal caller identical, since they all stamp `created` and `updated` by calling it with no argument.

- ca03194: Fixed six small bugs, each of which made Core do something other than what its own documentation says.

  **A numeric bound of 0 is enforced.** `getNumberValueContentSchemaFromFieldDefinition` guarded its bounds with truthiness, so a `number` or `range` field declared from `0` to `100` enforced its ceiling and not its floor, and one declared from `-100` to `0` enforced its floor and not its ceiling. Those two field types are the only ones whose bounds can hold a `0`, because every string length is at least `1`.

  A Value outside such a bound is rejected now where it was accepted before, which is what the field definition asked for in the first place.

  **A tagged tip reports its tag.** `git log --format=%D` lists every decoration of a commit, so the tip of a branch carrying a tag reads `HEAD -> master, tag: <uuid>`. `refNameToTagName` stripped `tag: ` out of that whole string and then rejected what was left for not being a UUID, so `core.git.log()` answered `tag: null` on exactly the commit a Release had just tagged. It reads the tag out of the decoration list now.

  **Deleting a git tag is guarded.** `core.git.tags.delete()` carried neither the read-only guard nor the provisioned-copy guard that `create` has, so a read-only Core could throw a Release away and a provisioned copy could be mutated. Both now throw `PreconditionFailed`, as every other mutation on those two does.

  **A missing `componentResolver` throws a `CoreError`.** `getValueSchemaFromFieldDefinition` threw a plain `Error` for a `component` field passed without a resolver, so it escaped the promise that `CoreError` is the whole catch. It throws `Internal` now.

  **The Astro entry owns no process error handlers.** `docs/usage.md` says the Astro entry sets `log.hasProcessErrorHandlers` to `false` for you, because inside a build the host owns the process. `elek()` did not, so its short-lived Core registered `uncaughtException` and `unhandledRejection` for the duration of the `astro:config:setup` hook. The loaders' own Core always passed the option.

  **The CLI watcher ignores `.git` on Windows.** `elek generate:*` in watch mode filtered on a POSIX separator only, so on Windows every one of Core's own git writes retriggered the regeneration that caused them.

- 77c52e9: `core.entries.create()` and `core.entries.update()` reject a Value whose slug the Collection does not declare, instead of dropping it.

  Values were checked against an object keyed by field slug that stripped every key it did not name. A misspelled slug was accepted, the Entry was written without that Value and nothing was reported. A form opened before a field was renamed lost its edit the same way, since the rename had moved the stored Value to the new slug. Both now fail with a `BadRequest` naming the slug, in a Component item's values inside a dynamic field too.

  Reading is unchanged. `getEntrySchemaFromFieldDefinitions`, which generated API clients parse responses with, still strips a slug it does not know, so a client generated before a field was added keeps working.

- f8479d6: Give every User an account id, empty for one who has not signed in.

  `localUserSchema` now carries `id: null` where `cloudUserSchema` carries the account id, so both kinds of User have the key and reading `user.id` no longer means checking which kind you are holding first. Which kind and which account stay in step: a local User with an account id and a Cloud User without one are both shapes nothing can hold, because each kind narrows the id the same way it already narrows `userType`.

  **This invalidates an existing `user.json`.** A file written before this has no `id`, and `core.user.get()` answers `null` for a User it cannot read, so it will report that no User is set. Setting the User again writes a file that reads. Anything calling `core.user.set()` passes `id: null` for a local User now.

  The split between who somebody is and how their machine is set up moved with it. `userSettingsSchema` holds `localApi`, and the file on disk is a User plus their settings, so a User on its own is identity and says nothing about the machine it was set up on. That is what makes one safe to put in a bug report.

- fff8f8c: Cap a User's `name` at 256 characters and `email` at 254, and refuse a control character in a name.

  These are the limits elek.io Cloud holds an account and a report to, so a User Core accepts is never refused there. A length counts UTF-16 code units, as `String.length` does. `core.user.set()` throws `BadRequest` past either limit, and a `|` in a name stays refused as before.

  **A `user.json` that breaks a limit reads back as `null`.** `core.user.get()` already treats a file that no longer matches the schema as no User at all, so a name over 256 characters written by an older Core has to be set again.

  The git signature of a commit is not capped. History can hold commits nobody made through Core, and reading one must not fail on a name longer than a User may have.

### Patch Changes

- 442d24a: Fix `GET /openapi.json` on the local API, which answered 500 with a two byte body.

  The document is generated from every registered route's Zod schemas, and `@hono/zod-openapi` inlines a schema unless it carries an OpenAPI component name. Three of Core's schemas are recursive - `Value`, because a component Value holds items whose own values are Values, and the two mdast node unions - so the generator inlined them until the stack ran out and no document was produced at all. Each of the three is named now, which turns the nested occurrences into a `$ref` and ends the walk.

  With it, the Scalar reference UI at `GET /` renders the API rather than an empty page. Nothing about the endpoints, their requests or their responses changed, only whether the document describing them is served.

  The generated client (`elek generate:client`) is unaffected, since it is built from a Project's field definitions rather than from this document.

## 0.23.0

### Minor Changes

- 9a72a5e: The `astro` peer dependency floor moved from 6.0.0 to 6.1.3, making the range `^6.1.3 || ^7.0.0`. On Astro 6.0.0 through 6.1.2 only the first `astro build` of a site emits its image Assets. Every build after it fails with `LocalImageUsedWrongly` until `.astro` is deleted, because those versions do not rebuild their image imports from a restored content store and the Assets loader skips Assets that have not changed. Astro fixed it in 6.1.3. Consumers on `^6.0.0` who install today already resolve above the floor, only an exact pin below 6.1.3 has to move.
- 837fefe: The `astro` peer dependency range now includes Astro 7, so consumers on Astro 7 no longer get a peer warning. Astro 7 leaves the content layer untouched, so the loaders, the `elek()` integration and programmatic `sync` work unchanged, verified by running the full suite against it. Astro 7 requires the same `zod` range as Astro 6, so the `zod` floor does not move.
- a82448a: Image Assets are now native `astro:assets` images. An Asset in a format Astro's image pipeline understands arrives on `data.src` as a ready Astro image, so `<Image src={asset.data.src} />` optimizes, hashes and sizes it like any local image, in dev and in a build alike.

  Every other Asset, a PDF or a ZIP for example, is served as it is and carries its URL on `data.href`. Each Asset has exactly one of the two and `null` for the other, which is also how a consumer tells the kinds apart:

  ```astro
  {asset.data.src
    ? <Image src={asset.data.src} alt={asset.data.description} />
    : <a href={asset.data.href}>{asset.data.name}</a>}
  ```

  The two kinds are saved separately, because a single location cannot serve both: Astro only processes recognized image formats below `src/`, and only copies the public directory into a build. Images go to `src/elek/<alias>/images`, everything else to `public/elek/<alias>/assets`. `elekAssetsLoader` and the `assets` option of `elekCollections()` take `imageDir` and `publicDir` to move either. These replace the single required `outDir` of the previous release, which is gone: it named Astro's build output directory while meaning the opposite end of the pipeline, and there was nowhere to put the other kind. Both are derived artifacts, so `.gitignore` wants `src/elek/` and `public/elek/`.

- eaf795d: The new `elekCollections()` derives Astro content collections from the elek.io content model, so a site no longer writes a `defineCollection` block per Collection. It reads every Project the elek config declares and returns one collection per elek.io Collection plus one for the Project's Assets, keyed by the Project alias and the Collection's plural slug in PascalCase (`websitePosts`, `websiteAssets`). Keys are always alias-prefixed, also for a single Project, so declaring a second one never renames the first one's collections. Two Collections that would derive the same key throw naming both sides instead of one silently winning.

  ```ts
  // src/content.config.ts
  import { elekCollections } from '@elek-io/core/astro';
  import { config } from '../elek.config';

  export const collections = {
    ...(await elekCollections(config)),
  };
  ```

  That call derives everything and warns that it did, which is the shape to explore a Project with rather than the shape to ship. Naming what the site reads is a second argument away, see the entry on the `elekCollections()` selection.

  `elekAssetsLoader`'s directories are now optional, images defaulting to `src/elek/<alias>/images` so Astro can process the binaries. Keep that below `src/`: a directory inside `public/` works, but Astro then also copies the untouched original into the build next to the optimized one. Which Projects contribute Collections and Assets at all is the `elekCollections()` selection, and where the binaries of every other Asset go comes with the native `astro:assets` change, both in this same release.

  One behavior change for existing loader usage: a relative directory now resolves against the Astro project root rather than the current working directory. Both are the same in a normal `astro build`, they differ only when the build is started from another directory.

- 9662a7c: The Astro loaders now watch the Projects they read while `astro dev` runs, so editing content in the Desktop app updates the open page instead of needing a dev server restart. Each loader watches only what it reads: a Collection reloads when one of its own Entries changes, Assets reload on their own, and the Project's git history is not watched, so committing does not trigger a reload by itself. Reloads are debounced and never overlap, since saving one Entry writes several files.

  Content edits are live, model edits need a restart. Astro builds a collection's schema and its TypeScript types once, when it loads the content config, and offers no way to rebuild them while the server runs, so editing a field definition, a Component or a Project's supported languages means restarting `astro dev`. The loaders detect exactly that and stop instead of reloading Entries against a schema that no longer describes them, which would silently drop an added field and fail on a removed one. The build log names the Collection and says to restart. Adding or removing a whole Collection is not detected, since the set of collections is decided before any loader runs.

  The loaders' shared `ElekIoCore` now runs with its file cache off. Core only invalidates that cache for writes it performs itself, and an Astro site is a reader of files another application owns, so a cached Project served content one edit behind. Every file is read once per sync either way. Nothing about the build path changes.

- c2d58f7: An Astro site now declares the elek.io Projects it consumes once, in a config created with the new `defineElekConfig()`, and imports that config wherever it is needed. Every Project gets an alias the consumer chooses, and the loaders accept only the declared aliases, so referencing a Project the config does not know is a TypeScript error instead of a failing build. The config validates itself where it is written, so a malformed Project id or a mistyped key fails there rather than somewhere in the build. By convention it lives in `elek.config.ts`, but nothing discovers it automatically, the imports are what connect the files.

  Breaking on the loader surface. `elekAssets` is now `elekAssetsLoader` and `elekEntries` is now `elekEntriesLoader`, matching the `Loader` suffix the Astro ecosystem uses. Both take `{ config, project }` instead of a `projectId`, where `project` is the alias. `elek()` takes `{ config }` instead of its own `projects` array and provisions every declared Project that has a `remoteUrl`. A Project declared without one only ever comes from the local data directory, so the integration skips it, logs that it did and leaves it to the loaders, which is what lets one config mix a remote Project with a Project the Desktop app manages locally. A config in which no Project has a `remoteUrl` fails while `astro.config` is read, naming the aliases, because the integration would have nothing to provision.

  ```ts
  // elek.config.ts
  export const config = defineElekConfig({
    projects: {
      website: {
        id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
        remoteUrl: 'https://github.com/acme/content.git',
      },
    },
  });

  // astro.config.mjs
  export default defineConfig({ integrations: [elek({ config })] });

  // src/content.config.ts
  export const collections = {
    posts: defineCollection({
      loader: elekEntriesLoader({
        config,
        project: 'website',
        collectionIdOrSlug: 'posts',
      }),
    }),
  };
  ```

- 906a86e: The Astro content loaders no longer accept a `core` property. Their shared `ElekIoCore` instance is configured through the `ELEK_IO_*` environment variables of the build instead, so `ELEK_IO_DATA_DIR` reads from another data directory. This removes the footgun that only the first loader to run decided the options for every loader. The `elek()` integration keeps its own `core` option for the short-lived Core it provisions with.
- 659d5e7: The TypeScript types the Astro loaders generate now admit `null` for optional fields, matching the schema they are generated from. A language slot an editor left empty holds `null`, which the loader-supplied schema has always accepted, while the generated type declared a plain `string`. So `entry.data.slug.de` read as a string and was `null` at runtime, in exactly the case `elekSlugPaths()` exists for.

  An optional `string` field is now `Record<ProjectLanguage, string | null>` and an optional `number` field `Record<ProjectLanguage, number | null>`. The reverse applies to markdown: a **required** `markdown` field is now `Record<ProjectLanguage, MdAstRoot>` instead of always carrying `| null`. Nullability is unchanged for required string and number fields, `boolean` fields and `reference` fields, none of which is ever null. The shape of a `reference` field does change in this release, separately from nullability.

  Type-checking a site against the new types may surface real null cases that were previously hidden, in templates reading an optional field. Guard them, or mark the field required in the Collection:

  ```astro
  {post.data.subtitle.en && <p>{post.data.subtitle.en}</p>}
  ```

  The same rule applies to fields inside a Component.

- e0f8260: The new `elekSlugPaths()` routes Entries by a `slug` field instead of by their UUID. It takes a collection and the field to route by, and returns what `getStaticPaths` expects:

  ```astro
  ---
  // src/pages/[language]/[slug].astro
  export async function getStaticPaths() {
    const posts = await getCollection('websitePosts');
    return elekSlugPaths(posts, { slugField: 'slug' });
  }

  const { entry, language } = Astro.props;
  ---
  <h1>{entry.data.title[language]}</h1>
  ```

  Every language of the Collection gets its own path, so `/en/hello-world` and `/de/hallo-welt` reach the same Entry, and an Entry without a slug in a language simply gets no path there. Pass `language` to route a single one, and the params hold only the slug. A Collection may define several slug fields, which is why the field is named per call.

  Each path carries the language it was built for, typed as the Project's languages, so a page reads a translatable Value without naming them itself. Reaching for `Astro.params.language` instead does not type-check, since Astro types every route param as `string | undefined` while a Value is keyed by the languages. `slugField` and `language` are both checked against the Entry being routed, so a mistyped field name or a language the Project does not support is a TypeScript error rather than a failing build.

  Nothing about the store changes. Entries stay keyed by their UUID, so `getEntry()` and every reference between Entries keeps working as before, and a Collection without a slug field keeps routing by UUID.

- 8271c4a: The `elek` binary starts again. `generate:client` and `generate:types` imported tsdown at module top level, which bundled tsdown and rolldown into `dist/cli`. rolldown loads its parser through a platform specific native binding, and a native binding cannot be bundled, so every `elek` command failed at startup with `Cannot find native binding`. The import is now lazy and reached only when compiling to JavaScript, which also drops `dist/cli` from 6.0M to 1.6M.

  `tsdown` (`^0.22.3`) and `typescript` (`^5.0.0 || ^6.0.0 || ^7.0.0`) are now declared as optional peer dependencies. They are what keeps them out of the bundle, and they are only needed to run `generate:client` or `generate:types` with `js` as the language. Install both as dev dependencies of your project if you use it, otherwise nothing changes: every other command, and both generators with the default `ts` language, work without them. The `js` language now fails with a message naming both packages instead of a raw module resolution error.

- 5033c66: `elek generate:types` and `elek generate:client` now admit `null` for optional fields, matching the schema the types are generated from and the Astro loaders' generated types. A language slot an editor left empty holds `null`, which the Entry schema has always accepted for a field the Collection does not require, while the generated type declared a plain `string`.

  An optional `string` field is now `content: Record<ProjectLanguage, string | null>` and an optional `number` field `content: Record<ProjectLanguage, number | null>`. A **required** `markdown` field loses the `| null` it always carried and becomes `content: Record<ProjectLanguage, MdAstRoot>`. Nullability is unchanged for required string and number fields, `boolean` fields and `reference` fields, none of which is ever null. The shape of a `reference` field does change in this release, separately from nullability.

  Type-checking against regenerated types may surface real null cases that were previously hidden. Guard them, or mark the field required in the Collection.

- b5f117a: `elekCollections()` takes a second argument saying exactly what the site reads, so a Project with twenty Collections no longer syncs twenty to render two. An unread Collection costs a file read and a schema validation per Entry on every sync, and an unread Assets collection copies every binary of its Project into the site each time.

  ```typescript
  export const collections = {
    ...(await elekCollections(config, {
      collections: { website: ['pages'], shop: ['products'], blog: ['posts'] },
      assets: { website: { imageDir: './src/media' }, shop: true },
    })),
  };
  ```

  That derives `websitePages`, `shopProducts`, `blogPosts`, `websiteAssets` and `shopAssets`, and nothing else. One rule covers both keys: **a key you leave out contributes nothing, and so does an alias you leave out of a key.** So `{ collections: { website: ['pages'] } }` derives one collection and no Assets at all. Name Collections by their plural slug or their id, the same two a loader's `collectionIdOrSlug` takes. Under `assets`, `true` takes the default directories and an object sets `imageDir` and `publicDir`.

  `elekCollections(config)` with no second argument still derives everything, for finding your way around a Project before you know what it holds. It now warns that it did, naming the count, since it is not the shape to ship. `ELEK_IO_LOG_LEVEL=error` silences that for anyone who means it.

  Three mistakes now fail the build instead of passing quietly, because each would otherwise produce exactly what success produces and send you looking for a broken loader: a name matching no Collection of the Project it is listed under, a selection deriving nothing at all, and a derived Collection that can reference Assets from a Project whose Assets were left out. The last one is a content-model check, so it fires while the config is read rather than when a page renders a reference it cannot resolve.

  Because the options are now a complete list, `assets: false` is gone, as is the per-alias `false`. Leaving the key or the alias out says the same thing.

- 7a351f0: The new `ELEK_IO_LOG_LEVEL` environment variable sets the lowest level Core logs, so a build that embeds Core can quieten it from the outside. It accepts `error`, `warn`, `info` and `debug`, defaults to `info` and, like every other variable, loses to the matching constructor option. Anything else throws a `CoreError` naming the four, rather than leaving the logs as they were and looking like the variable did nothing.

  This is what an Astro site needs. Its loaders share one Core that takes no options, so until now nothing could stop Core from writing into the build output. `ELEK_IO_LOG_LEVEL=error astro build` now leaves only Astro's own log. The CLI reads it the same way. Both used to pass `info` explicitly, which would have won over the variable, so neither does any more.

- 0825ba8: Projects can now be provisioned from their remote for builds. `projects.provision()` ensures a read-only copy of a Project is present in the data directory at a chosen content state, cloning it from the remote in build mode when missing (shallow, single ref, only the LFS objects of the checked-out ref) and fetching plus hard-resetting it when already provisioned. The `ref` is either a channel that follows the newest content of its kind, `production` for the latest Release, `preview` for the latest preview Release and `draft` for the tip of the work branch, or an exact Release version for reproducible builds. The `ELEK_IO_CHANNEL` environment variable overrides configured refs deployment-wide and accepts channels only.

  `provision()` returns `{ project, source, warning }`, where `source` states where the content came from. A refresh keeps building when the remote cannot be reached: an exact version the copy already holds skips the network entirely (`local-pin`), and any other ref falls back to the copy in the data directory with a loud warning naming the requested ref and the version on disk (`local-fallback`). A missing copy, an authentication failure and a pin the copy does not hold stay hard failures, and so does every answer a reachable remote gives, like an unknown version or a Project that never published a Release.

  Two consumers ship with the engine. The CLI gains `elek provision --project <id> --url <url> [--ref <ref>]` for any pipeline. Astro sites need no pipeline step at all: the new `elek()` integration from `@elek-io/core/astro` takes the site's elek config and provisions every declared Project that has a `remoteUrl` before Astro's content sync runs, logging which content state the loaders read.

  Provisioned copies are read-only for everyone and disposable by design, the next provision run resets them to the remote. Every `Project` now carries a computed `isProvisioned` flag, and any operation that would mutate a provisioned copy throws a `CoreError` of type `PreconditionFailed`, with the git layer backstopping direct `commit`, `tags.create` and `push` calls. A working copy managed by another application like the Desktop app is never touched, so `astro dev` keeps reading live drafts while CI builds Released content. `projects.delete()` stays the escape hatch and removes a provisioned copy without an unpushed-changes check.

  Core itself can now run read-only through the new `isReadOnly` constructor option, used by `elek provision` and the Astro integration. A read-only Core requires no User and refuses every operation that would init, commit or push. Independent of that, reading content written by a newer Core than the one installed now fails with a typed `VersionSkew` error naming the version to update to, instead of proceeding on data it does not understand.

  Private remotes authenticate through the new `ELEK_IO_REMOTE_ACCESS_TOKEN` environment variable, with `ELEK_IO_REMOTE_ACCESS_TOKEN_USER` for providers that expect a specific username (default `x-access-token`). The token is handed to git per invocation through an askpass helper and never becomes part of a command line, a URL or the repository config, so it cannot leak into logs or caches. While set, it bypasses configured credential helpers and is authoritative. Terminal prompts are always disabled, so a missing or wrong credential fails with a typed `Unauthorized` error naming the fix instead of hanging the operation, for HTTPS token failures and SSH key failures alike. An unreachable host or a missing repository is deliberately not classified as an authentication failure, even though git reports all three through the same message on the SSH and local transports. SSH remotes keep authenticating through the ambient SSH setup, like keys loaded into ssh-agent.

  For consumers of the lower-level `core.git` API: `GitSwitchOptions.isNew` is renamed to `create` to mirror git's own `--create` flag, and `switch` additionally supports `forceCreate` with a `startPoint`, `detach` and `discardChanges`. `push` accepts specific `refs`, `fetch` accepts a `ref` and `depth`, and the new `lsRemote` lists the refs a remote advertises without cloning.

- 8e6c949: Generated types now describe what a `reference` field points at. Both generators emitted `Array<{ id: string; objectType: string }>` for every reference field, which said neither what kind of thing was on the other end nor how to reach it. The field definition has always known, so the type now says so too:

  ```typescript
  entry.data.cover.en; // Array<{ id: string; objectType: 'asset' }>
  entry.data.related.en; // Array<{ id: string; objectType: 'entry'; collectionId: string }>
  ```

  `collectionId` is the part that was missing. An Entry reference has always carried it at runtime, and it is what tells you which Collection the referenced Entry lives in when a field allows more than one. Following a reference is then a `getEntry` away, which the Astro section of `usage.md` now shows for both kinds.

  This applies to the Astro loaders and to `elek generate:types` alike. On the CLI side a reference field also gains the per-language narrowing every other field type already had, so it is `Omit<ReferencedValue, 'content'> & { content: Record<ProjectLanguage, ...> }` rather than a bare `ReferencedValue`. Type-checking against the new types can surface code that treated `objectType` as an open string, for example a branch for a kind the field cannot hold.

### Patch Changes

- bdfb287: The Astro documentation now shows code that compiles. `docs/` ships inside the package, so these examples are what a consumer starts from.

  The `mdastRender` examples had their renderers object in the frontmatter of an `.astro` file. That fence is TypeScript, not TSX, so a handler written as JSX there is a parse error. The renderers now sit inline at the `mdastRender` call in the template, in the per-page example, in the collected-footnotes example and in the reusable `MdastContent.astro` component alike.

  The slug routing example indexed a translatable Value with `Astro.params.language`, which Astro types as `string | undefined`, so the example did not type-check. It now names the languages the route was built for. A new "What an Entry looks like" section documents the generated `entry.data` shape, including which fields are nullable.

  The environment variable paragraph no longer implies the loaders' Core is fully configurable through `ELEK_IO_*`, and says plainly that the listed variables are the whole list.

  Every example Project id is a real UUID now, in the docs and in `defineElekConfig`'s own reference. The `abc-123-...` placeholder they used to carry is not a valid id, so copying an example out of the documentation failed on the spot. The docs also say where to read the id, and what `remoteUrl` points at.

- bdfb287: Rendered markdown now renders inside an Astro component, not only directly on a page. `mdastRender`'s built-in defaults were constructed with `jsx()` from `astro/jsx-runtime`, and Astro only unwraps such a value in the render pass it runs on a page's own result. One component deep it was written out as `[object Object]`, so the obvious way to reuse a site's rendering policy, a small `MdastContent.astro` wrapping the call, silently produced broken output.

  The defaults are built with `renderTemplate` and `addAttribute` instead, the same two functions Astro's compiler emits into every `.astro` file, so what `mdastRender` returns is an ordinary Astro template result that renders in a page, in a component and through a slot alike:

  ```astro
  ---
  // src/components/MdastContent.astro
  const { root } = Astro.props;
  ---
  {root !== null &&
    mdastRender(root, {
      html: (node) => /* ... */,
      assetReference: (node) => /* ... */,
      entryReference: (node, children) => /* ... */,
    })}
  ```

  The rendered HTML is unchanged, and consumer handlers written as JSX inside an `.astro` template were never affected. Overrides built with `jsx()` in a shared module keep the old constraint, since they still produce a vnode: write them in a template instead.

- 9dbb6b5: The documentation now says that Astro's `render()` does not apply to an elek.io Entry. Coming from a local markdown collection, `const { Content } = await render(entry)` is the obvious move, and on an Entry it is not an error and produces nothing at all: `<Content />` renders empty, `headings` is `[]` and `remarkPluginFrontmatter` is `{}`, with no warning to go on. The loaders leave Astro's rendered slot empty on purpose, because a finished HTML string cannot keep the `entryReference` and `assetReference` nodes a page needs the UUIDs from. Body content arrives on `entry.data` as an mdast tree and `mdastRender` turns it into markup. Written down in the Astro rendering section of `markdown-content.md`, next to the Entry shape in `usage.md` and in the limitations list of `features.md`.
- 934e664: Runtime dependencies updated to their latest patch and minor releases: `hono` 4.12.32, `@hono/node-server` 2.0.12, `@hono/zod-openapi` 1.5.1, `@scalar/hono-api-reference` 0.11.11, `fs-extra` 11.4.0, `p-queue` 9.3.3, `semver` 7.8.5 and `uuid` 14.0.1. No public API changed.

  The `zod` floor stays at `^4.3.6`. `@hono/zod-openapi`, `@scalar/*` and `astro` are the dependencies that pull `zod`, and none of them raised its requirement, so the single physical copy the peer range exists to guarantee is unaffected.

- 249b685: `elek generate:types <outDir> js` no longer fails when the data directory holds no Projects. There was no types file to compile, and the empty entry list reached the compiler, which rejected it with `No input files`. The compile step is now skipped when there is nothing to compile, so the command writes nothing and exits successfully, the same way it already did for the default `ts` language. Because the check runs before the compiler is loaded, this case also no longer asks for the optional `tsdown` and `typescript` peers.
- 5ea5594: Listing Assets or Entries no longer warns about the files Core writes itself. Reading a Project printed `Function "getFileReferences" is ignoring file ".gitkeep"` for the marker that keeps an empty Assets folder in git, and the same for the `collection.json` that sits where a Collection's Entries are. Both are part of the documented storage layout, so the warning was Core complaining about its own files. In an Astro site the loaders read a Project on every build and every dev start, which made this the loudest thing in the log. Any other file that does not parse is still warned about by name.
- 934e664: Upgrading a Project whose Project file carries no `coreVersion` now fails with an `UpgradeFailed` error naming the file, instead of an `Internal` error raised from inside semver. The upgrade path reads that file before any schema applies to it, because a Project written by an older Core may not satisfy the current one, and it now validates that the one field it has to compare is actually there.

## 0.22.0

### Minor Changes

- ef620e8: A Project's default language must now be one of its supported languages. `settings.language.default` was previously validated only against the universe of language codes Core knows, so a Project could declare `de` as its default while supporting `['en']`. Nothing then produced content in the default language, because translatable content is validated against the supported set. The rule is checked on create and update alike, so a Project also cannot drop a supported language while it is still the default. The issue is reported on `settings.language.default`.

  Existing Projects whose default sits outside their supported languages are rejected on the next update until the settings are corrected, either by adding the default to the supported languages or by choosing a default from among them.

- 730bc3b: Field definitions now validate that a non-null `defaultValue` respects the field's own bounds. For `text` and `textarea` the default's length must sit within `min`/`max`, and for `number` and `range` the default must sit within the numeric `min`/`max`. Previously an out-of-range default was accepted even though the same value would be rejected on write, letting a definition ship a default it could never store.

  The related "a unique field cannot carry a non-null `defaultValue`" rule now lives on the shared string field definition base instead of only the string union, so every string field type inherits it, current and future ones alike. The set of accepted definitions is unchanged, but a single field definition is now rejected on its own, so an editor validating one field against its per-type schema catches the invalid unique + default combination before the Collection is assembled.

- ef620e8: Validation issues on grouped field definitions now carry their nested path instead of a flattened index. Creating or updating a Collection previously flattened its `fieldDefinitions` before checking that every label and description covers each supported language, so an issue on a grouped definition was reported at its position in the flattened list. That index does not address a grouped definition, and past the first group it addresses nothing at all: a Collection holding one field plus a group of two produced an issue at `fieldDefinitions[2]` in a two element array, leaving a consumer with no input to attach the error to. Issues now use the real path, `fieldDefinitions[1].fieldDefinitions[1].label`. Components are unaffected, they hold a flat list of field definitions and cannot use groups.

  A group's own `label` and `description` are now checked too. They are admin metadata like a field definition's, but flattening dropped the group wrapper, so a partially translated group label passed validation. Both must now carry every language the Project supports. A `null` description stays allowed, a partially translated one does not. Collections created before this change that carry a partially translated group label are rejected on the next update until the missing translations are filled in.

  The new `flattenFieldDefinitionsWithPaths()` is exported alongside `flattenFieldDefinitions()` for consumers that walk a Collection's field definitions and need each one's position in the nested array.

### Patch Changes

- ad423de: Projects are now byte identical no matter which OS created them. The generated `.gitignore` and `.gitattributes` were joined with the platform newline, so Windows wrote them with CRLF and every other OS with LF. The same Project opened on a second OS was then rewritten line by line, and a team on mixed operating systems could conflict on every line of every file.

  Both files are now written with LF, and the generated `.gitattributes` starts with `* text=auto eol=lf` so a checkout stays LF even when the machine has `core.autocrlf` enabled, which is a per machine git setting Core does not control. The `lfs/**` rules follow it and keep their `-text` marker, so Asset binaries are still excluded from conversion.

  This applies to newly created Projects.

- 06815ca: Reading a file at a commit no longer fails on Windows when the data directory is deeply nested. Core read those blobs with `git show <commit>:<path>`, and git stats that argument against the working directory to tell revisions from filenames. The stat adds the 40 character commit hash on top of an already absolute path, which overflowed the 260 character limit on Windows and failed history diffs with `fatal: failed to stat: Filename too long`, even though every real file was well within the limit. Core now reads through `git cat-file blob`, which resolves the blob from the object database and never touches the working tree. The returned content is unchanged, including LFS pointers and binary Assets.

## 0.21.0

### Minor Changes

- 6f9ae1f: Make the data directory configurable

  Core previously stored everything under a hardcoded `~/elek.io`. The root is now configurable in two ways: pass `dataDir` to the `ElekIoCore` constructor, or set the `ELEK_IO_DATA_DIR` environment variable. The constructor option wins over the environment variable, which wins over the `~/elek.io` default. Relative paths are resolved against the current working directory. The CLI accepts a global `--data-dir` option and the Astro loaders accept `dataDir` through their existing `core` options. The resolved absolute path is exposed as `core.options.dataDir` and `core.util.pathTo` reflects it per instance.

  Nothing changes for existing setups. Without the option or the environment variable, Core keeps using `~/elek.io`. Reading the environment variable inside Core makes it possible to isolate a packaged app's data in end to end tests without redirecting `HOME`, which stalls Electron on Windows CI.

  Constructor validation errors are now thrown as `CoreError.badRequest` instead of a raw `ZodError`, matching how every service boundary reports invalid input. The original `ZodError` stays attached as the cause. Importing the CLI also no longer creates directories as a side effect, the CLI creates its Core instance on first use.

  `core.util` is narrowed to expose only `pathTo`. It previously leaked the whole internal util module, including `workingDirectory` and internal helpers, which no consumer uses.

## 0.20.0

### Minor Changes

- 8470556: **Breaking:** `zod` is now a peer dependency instead of a bundled runtime dependency.

  Core authors all of its schemas with zod v4, and zod v4 brands every schema with its exact version. When Core shipped its own copy of zod, a consumer that installed a different (even another 4.x) zod ended up with two physical copies, so a schema built with Core's zod was not assignable to anything typed against the consumer's zod. This broke downstream type-checking, for example feeding Core schemas into `@hookform/resolvers`' `zodResolver`.

  Declaring `zod` as a peer dependency means the consumer supplies the single shared copy, so Core and the consumer always brand-match.

  Migration: install a compatible zod alongside `@elek-io/core` and make sure it resolves to a single copy.

  ```bash
  npm install zod@^4.3.6
  ```

  You still install zod yourself. As a convenience, Core also re-exports `z`, so in your own code you can import it from `@elek-io/core` instead of from `zod` directly. It is the same `z` with `@hono/zod-openapi`'s `.openapi()` extension:

  ```ts
  import { z } from '@elek-io/core';

  const mySchema = z.object({ title: z.string() }).openapi('MySchema');
  ```

### Patch Changes

- 8470556: Narrow the optional `astro` peer dependency from `>=6.0.0` to `^6.0.0`.

  The `/astro` entry requires astro 6: it uses the `Loader.createSchema` method (added in astro 6.0.0) and astro 6's zod v4 Loader schema typing, both of which are absent in astro 5.x. The Content Layer `Loader` API changes across astro majors, so `>=6.0.0` would optimistically (and untested) allow a future astro 7. Capping at `^6.0.0` keeps the range to the verified major. No current consumer is affected, since the latest astro is 6.x.

- 8470556: Widen the `dugite` peer dependency from the exact `3.2.2` to `^3.0.0`.

  Core only uses dugite's functional `exec` API (with `IGitStringResult`, `parseError` and `GitError`), which has existed since dugite 3.0.0. Pinning the exact version forced every consumer onto one dugite release and risked a peer conflict. The wider range lets a consumer satisfy Core's peer with any dugite 3.x they already have, so they keep a single copy. This is not a breaking change. Consumers on dugite 3.2.2 are unaffected.

## 0.19.1

### Patch Changes

- b02e71a: Ship the consumer documentation inside the published package

  The package now includes its consumer documentation under `docs/`, available offline and matched to the installed version at `node_modules/@elek-io/core/docs/` with no network lookup. This lets developers and AI coding agents work from accurate, version-matched references. Start at `docs/index.md`, and see the README's "Using Core with AI agents" section for how to point an agent at them.

  Documentation is now split by audience. Consumer docs live in `docs/` and ship with the package. Contributor and design docs live in `contributing/` and are not published, so a few docs moved there (testing, language-scoped validation, migration and history flow, how to add a field type, error-handling internals, and the cross-CMS comparison).

- 76ab883: Fix Asset binary loss when replacing a file with one of the same extension

  Replacing an Asset's file through `update` with a `newFilePath` of the same extension deleted the binary it had just written, because the previous and new paths in `lfs/` were identical. The previous binary is now removed only when the extension actually changes. Listing and counting Assets also enumerate the JSON metadata in `assets/` instead of the `lfs/` binaries, so an Asset whose binary is missing or not yet fetched stays listed and recoverable rather than disappearing.

- 1ffe2d2: Update dependencies to their latest versions

  All runtime and development dependencies are updated to their latest published versions and pinned to exact versions. `@types/node` stays on the Node 24 LTS line (24.13.2) to match the supported runtime rather than moving to a non-LTS release. The `dugite` peer dependency moves to 3.2.2.

## 0.19.0

### Minor Changes

- 15676fa: Store Asset binaries with Git LFS so the repository no longer grows by the full file size on every version
- 5671f5c: Protect Assets and Entries from deletion while still referenced

  Deleting an Asset or Entry that is still referenced by another Entry's values now fails with a `Conflict` error instead of silently leaving dangling references, mirroring the existing Component delete protection. References are detected in flat `reference` fields, in `assetReference` / `entryReference` nodes inside `mdast` fields, and nested inside `dynamic` / component items. The error's `cause` carries the list of referring Entries, each annotated with the offending field and, for nested cases, the component path.

  As part of the same fix, write-time reference validation now also descends into `dynamic` / component items, so a broken reference stored inside a component block is caught on Entry create and update rather than slipping through.

- 5671f5c: Protect Collections from deletion while their Entries are still referenced

  Deleting a Collection that still has Entries referenced by another surviving Entry now fails with a `Conflict` error instead of silently leaving dangling references, mirroring the Asset, Entry and Component delete protection. Detection is a single on-demand scan over the Entries outside the Collection, matching any reference that points into it (every Entry reference carries its Collection id), across flat `reference` fields, `entryReference` nodes inside `mdast` fields, and references nested inside `dynamic` / component blocks. References between Entries that are all being deleted together, including an Entry that references only itself, do not block, since they vanish cleanly. The `Conflict` carries the same `ReferencingEntry` list as the single-entity guards, so consumers get one error contract across all deletes.

  A direct reference to a Collection as a whole is also detected and blocked as a defensive measure, even though no field type produces one. Only the current `work` tree is considered, not entities preserved in released (`production`) history.

- 2f5399b: Block synchronize from pushing dangling references, and never leave the repository mid-rebase

  `ProjectService.synchronize` now integrates the remote with a controlled rebase and validates the whole integrated `work` tree before pushing. If a rebase combined two individually valid changes (a delete on one side, a new reference to that target on the other) into a dangling reference, the sync stops with a `Conflict` listing the dangling references and does not push, so the shared remote never receives a dangling state. The integrated commits stay in the local tree to repair through Core's own delete or update, then sync again. This closes the one reference-integrity case the per-operation write and delete gates cannot catch, and holds because Projects are reconciled only through Core's `synchronize`, run locally.

  Detection is a new forward scan, `EntryService.findDanglingReferences`, reusing the same on-demand reference walker as delete protection across flat `reference` fields, `assetReference` / `entryReference` nodes inside `mdast` fields, references nested in `dynamic` / component blocks, and whole-collection references. A `Conflict` carries a plain `DanglingReference[]` cause, mirroring the delete guards' `ReferencingEntry[]`.

  The surrounding transaction is hardened too: a textual rebase conflict aborts cleanly and surfaces a descriptive `PreconditionFailed` instead of leaving the repository mid-rebase, a sync refuses to run against an uncommitted working tree, and the push is retried on a non-fast-forward rejection. Conflict and rejection states are classified with dugite's own `GitError` codes rather than bespoke output parsing. Only the current `work` tree is considered, not released (`production`) history.

## 0.18.1

### Patch Changes

- 372cef1: Upgraded to pnpm 11. Migrated build script approval from the removed `onlyBuiltDependencies` and `ignoredBuiltDependencies` fields to the new `allowBuilds` map, keeping dugite's build enabled and esbuild and sharp disabled.

## 0.18.0

### Minor Changes

- e63f583: Richer content modeling and a typed client workflow:
  - **Markdown fields** (`markdown` field type) store structured content (mdast) instead of raw strings, with per-field toggles for which features are allowed (headings, lists, tables, emphasis, links, images, and references to Assets/Entries). New framework-agnostic `mdastRender` and `extractText` helpers, plus an Astro renderer (`@elek-io/core/astro`), turn that content into your own markup.
  - **Components** are reusable, separately-defined sets of field definitions that you embed in Collections (or other Components) through `dynamic` fields, so a single field can hold an ordered list of mixed component blocks. Replaces the previous shared-value approach.
  - **Select fields** (`select` field type) let editors pick from predefined string or number options with translatable labels.
  - **Field definition groups** organise fields into named fieldsets for display in the UI without affecting stored data.
  - **Type generation**: a new `elek generate:types` CLI command emits project-scoped TypeScript types, and the generated API client now accesses Collections by slug and understands nested Component values.
  - **Language-scoped validation**: translatable content (names, labels, entry values) is validated against the Project's supported languages, and generated types narrow to `Record<ProjectLanguage, T>`.
  - **Automatic Entry migration**: changing a Collection's or Component's field definitions migrates existing Entries automatically where the change is unambiguous, and otherwise returns a list of issues for you to resolve and re-apply.
  - **Safer writes**: a failed operation now rolls back to a clean git working tree.

## 0.17.0

### Minor Changes

- 82c88f7: - Git commit messages now use human-readable subject lines with git trailers (Method:, Object-Type:, Object-Id:, Collection-Id:) instead of JSON.stringify
  - Git tag messages use a typed GitTagMessage discriminated union (release, preview, upgrade) serialized as git trailers (Type:, Version:, Core-Version:)
  - Removed releaseTypeSchema and releaseTagMessageSchema from releaseSchema.ts — tag message typing now lives in gitSchema.ts
  - Tightened Zod schemas: commit hash uses z.hash('sha1'), datetimes use z.iso.datetime(), migrateProjectSchema uses z.looseObject()
  - Fixed email truncation bug in GitTagService.list() caused by a redundant slice(0, -1)
  - Added pipe-character validation on gitSignatureSchema.name to prevent delimiter collision in parsed output
  - Changed parseTagTrailers to return null and log a warning for unrecognized tag types instead of throwing
- d2ea641: Separated git history from CRUD return values for improved performance. `history` and `fullHistory` are no longer included on `Project`, `Collection`, `Entry`, and `Asset` objects. Use the new `history()` method on each service instead (e.g. `core.projects.history({ id })`, `core.entries.history({ projectId, collectionId, id })`).
- cf284a4: - Access entry values by meaningful names: `entry.values.title` instead of `entry.values.find(v => v.fieldDefinitionId === '550e8400-...')`
  - Reference collections by slug in API routes: `/collections/blog-posts/entries` instead of `/collections/550e8400-.../entries` and the astro integration
- 4b88413: New `ReleaseService` that diffs the `work` branch against `production` to detect collection and field definition changes, computes the appropriate semver bump (major/minor/patch), and supports creating full releases and preview releases with git tags.
- 3bcda72: - Added a migration chain for outdated files (reading from git history and upgrading to the latest schema version)
  - Added documentation for the migration and history-reading flow in `docs/migration-and-history-flow.md`

## 0.16.2

### Patch Changes

- 7d76c26: Support Astro v6, dropped support for astro v5 since astro v5 zod v3 is not compatible with our zod v4 codebase

## 0.16.1

### Patch Changes

- 514a682: fix: do not bundle dugite CJS into Core

## 0.16.0

### Minor Changes

- 06fc63a: Added Astro loader & changed export CLI command

## 0.15.3

### Patch Changes

- 9046c56: fix: no partial project updates and creates

## 0.15.2

### Patch Changes

- dbdbd98: All tests are now run sequentially to ensure git working as expected. Also fixed rogue Project after test run not getting deleted.
- 2539cf9: Core can now export one or multiple projects in one or multiple JSON files
- 3bb661a: Refactored local API using Scalar and added CLI commands for generating an TS/JS API Client and exporting Projects to a JSON file. Switched from tsup to tsdown.

## 0.15.1

### Patch Changes

- 1f83621: Fix: OpenApi function usage on schemas
- 350388e: Fix: Refactor schema imports to use @hono/zod-openapi

## 0.15.0

### Minor Changes

- 418faa4: Refactored existing schema generation via fieldDefinition and added schema generation for create and update methods of the Entry service

## 0.14.4

### Patch Changes

- 17a51df: Upgraded to zod v4

## 0.14.3

### Patch Changes

- 401906f: Fix: same export for Node and Browser

## 0.14.2

### Patch Changes

- b0df691: Upgraded dependencies
- db8f71b: Git pull now tries to rebase first to reduce merge commits

## 0.14.1

### Patch Changes

- b28ba2d: Updated GitHub action runner

## 0.14.0

### Minor Changes

- 62bb27e: Made all API methods async to return Promisses for easier use in IPC. Git signature type now expects the email to actually be one instead of any string. Removed window object inside the Users config file.

## 0.13.0

### Minor Changes

- 1b1c0ce: Added local API endpoints for Projects, Assets, Collections and Entries. Also added custom logger middleware that uses our LogService. Removed the ability to directly resolve Entry reference Values - this needs to now be handled Client-side.

## 0.12.0

### Minor Changes

- 6e283f3: Added first local API routes to test inside elek.io Client

## 0.11.1

### Patch Changes

- 609cd30: fix: reading multiple Assets with the same ID but different commit hashes from history, do not overwrite each other anymore

## 0.11.0

### Minor Changes

- 9b3afaa: Git messages are now stringified JSON containing more information about the operation like the object type and ID. Git commits now contain the tag objects directly, instead of just the reference. Projects now have a "production" and a "work" branch. Returned Projects now contain remoteOriginUrl without the need of calling this method separately. Projects now have a protection against deletion if there is no remote yet or the local Project has changes not present on the remote yet. If Projets have to be deleted anyway, there now is a "force" option to do so. Changed Project upgrade to work with an additional upgrade branch and then squash merge it back into work branch. Removed old file based upgrade. Added git merge and branch delete method. Added support for most file types to be used as Assets. Added more tests and converted clone related tests from using a remote Github repository to a local one. Removed return for logging methods and added timestamp to CLI output.

## 0.10.0

### Minor Changes

- cc6a1a4: Removed unused options and added file cache option
- 2b3f3b5: Added history key to all objects (Project, Asset, Collection and Entry) and the `read` method of their services now support reading from history by providing a commit hash. Also added `save` method for Assets to let the user copy given file somewhere to his filesystem. This also works for Assets from history.
- 9b79cac: Changed the way the `upgrade` method for Projects work by migrating objects on disk directly. Reading from history also applies this migration step to comply with the current schema.

### Patch Changes

- 938c0a1: Added logging
- 17dbf20: Added matrix testing on all supported platforms and fixed EOL and path seperation issues with git commands in windows.
- 2605542: Removed usage of LFS and improved git command logging

## 0.9.1

### Patch Changes

- fa234b7: Removed displayId from user file

## 0.9.0

### Minor Changes

- a2a7b7a: Assets do not have a language anymore
- 5dec07b: The Users window position and size is saved between application launches

## 0.8.0

### Minor Changes

- a8db4a5: Value input types are now called Field types. Value definitions are now called Field definitions

## 0.7.0

### Minor Changes

- d5fc359: Switched to a different slug generating dependency and updated all dependencies
- 27e16e9: Using datetime instead of timestamp for created and updated fields as well as git log and git tags --list results

### Patch Changes

- 13b4626: Fixed import for browser environments and added ElekIoCore type export to it

## 0.6.0

### Minor Changes

- dd365e3: Now only exports ESM - electron and the browser should now be able to handle it and it resolves issues with dependencies while exporting CJS

## 0.5.4

### Patch Changes

- daf5f50: fix: EXPORT_TYPES_INVALID_FORMAT

## 0.5.3

### Patch Changes

- 03dd60a: Removed unused code

## 0.5.2

### Patch Changes

- 8114ca1: fix: properly export for node and browser environments

## 0.5.1

### Patch Changes

- 45d5de4: Optimized imports

## 0.5.0

### Minor Changes

- a923ef7: Separated entry points for node and browser. Simplified imports by providing exports via index.ts for errors and services

## 0.4.2

### Patch Changes

- b56c625: Added missing export of shared functions

## 0.4.1

### Patch Changes

- a0293cd: Added missing export of schema files

## 0.4.0

### Minor Changes

- 7c56031: Added git methods for working with branches, remotes, pull, fetch and push. The ProjectService can now determine changes between the local Project and it's remote origin and synchonize (pull & push) between them.
- 71efc35: Removed search, filter and sort
- 7c56031: Updated shared lib to 0.6.2 - moving from optional keys that could be undefined to nullable values and changing the structure of Entry Value references and their resolved counterparts

## 0.3.1

### Patch Changes

- a2be0a5: Updated shared lib to 5.0.1

## 0.3.0

### Minor Changes

- e691b5d: Updated shared lib to 0.5.0. Added Entry references and removed sharedValues for now.

## 0.2.1

### Patch Changes

- b0bd8c1: Updated shared lib to 0.4.7

## 0.2.0

### Minor Changes

- c517e48: Entries now have Values directly attached which is the default now. Additionally it's possible to use shared Values between n Entries, which are referenced by ID and language inside the Entry. Also Entries resolve shared Values now automatically
- 7a93e5c: Entries now have direct Values and referenced Values (Assets and shared Values) that are resolved when the Entry is requested

## 0.1.1

### Patch Changes

- db49cc6: Environment is now based on passed param instead of NODE_ENV
