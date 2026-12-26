# Destinations

Where a Project's content goes, and what the place it goes to needs. A Destination is one such place, a website first. A Contract states what it needs, and a Mapping says which Project content fills it. This page covers exporting a Contract from a Project and importing it back, adding a website from its theme's git address, and asking what the website cannot take.

## Terms

| Term | What it is | Where it lives |
| --- | --- | --- |
| theme | The code a developer writes, which states a Contract | Its own git repository |
| Contract | What a theme needs, as Collections and Components | `elek.contract.json` in the theme, copied into the Project |
| website | The type of Destination an editor adds, shown by its own name | The Project |
| Destination | One place content goes: its name, type, Contract, version in use, Mapping and the newer version waiting for it | The Project |
| Mapping | Which Project Collection fills which Collection of the Contract, which of its Entries the website takes, and how each field is filled | Inside the Destination |

One theme runs many websites, and one Project keeps each Contract once however many Destinations follow it.

## A Contract

A Contract is a set of Collections and Components in Core's own schemas, plus a name, a version, the type of Destination it is for, who made the theme and what it is for. There is no second way to define a field, so every field type, constraint and validation rule a Collection has, a Contract has too.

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

- `coreVersion` at its top is the exact version of the Core that exported the Contract, and the one version a published Contract carries.
  - Wherever Core reads a published Contract, a theme's `elek.contract.json` and the one you pass to `import()` included, one a newer major or minor exported is refused with `VersionSkew`.
  - One that names no version at all is refused with the step that writes one.
  - The copy a Project keeps of a version a website uses carries no version of its own. It follows the Project's `project.json`.
- `destinationType` is the type of Destination a theme on this Contract is, which is `website`. Core guesses none.
  - A published Contract that states no type is refused with the edit that writes it, and with every other issue of its own schema, wherever Core reads one to take it: `readFromTheme()`, adding a website, `import()` and a site's own `defineElekConfig()`.
  - A move names the version instead, because it reads at the new address every version the Project keeps a copy of, to compare each one with its copy, see [moving a theme to another address](#moving-a-theme-to-another-address).
- `author` is who made the theme, as the theme itself states it and with nothing verified: a `name`, and an `email`, a `url` or both. `null` stands for the contact it leaves out, and `author: null` says the theme states nobody.
  - Core refuses an `email` that is no email address and a `url` that is no `http` or `https` address. Neither is checked beyond its shape, because both are what the theme claims about itself.
  - Give the address of the company rather than of a person. Every client Project keeps the Contract in its Git history.
- `description` is what the theme is for, one text per language, in whatever set of languages the theme writes, and `null` says it states none. Each language names a text of 1 to 512 characters, and `{}` is refused, because `null` already says the theme states none.
  - An import adds no language to a Project for it, see [changing a theme's Contract](#changing-a-themes-contract).
- `author` and `description` left out of `export()` are written as `null`. Core takes neither from a `package.json`.
- `collections` and `components` hold `collection.json` and `component.json` files as they are, their ids included. Field definition ids are the identity a Mapping binds to.
- So a Contract carries every Collection's and Component's name, slug and description, each Collection's icon, whether it holds one Entry and which field definition titles its Entries, and the labels, descriptions and validation rules of their field definitions, in every language of the Project. No Entry, Asset or Value goes with it.
- It carries each field definition's default too. A `text`, `textarea` or `markdown` default holds one Value per language, and a language the theme leaves out stays empty, see [a theme's own words](#a-themes-own-words).
- Read it before it goes into a repository other people can see. A Collection named after one client, or a description written for the office, leaves the Project with it.
- `name` is a package-like name of lowercase words, optionally scoped as `@scope/name`.
- Every Collection and Component a field definition points at is included. A field definition naming one the Project does not hold throws `BadRequest` naming it, rather than writing a Contract whose references lead nowhere.

`export()` writes nothing. Write it to the theme's repository as `elek.contract.json` with `elek export:contract`, which states the same keys as options:

```bash
elek export:contract --project <id> --contract-version 1.0.0 \
  --name @acme/dealer-site --destination-type website \
  --author-name "Agentur Pagelkau" --author-email hallo@pagelkau.example \
  --description "A site for car dealers" --description-language en
```

A rerun keeps every one of them, so a later version repeats `--contract-version` alone, see [the CLI](./usage.md#the-cli).

## Changing a theme's Contract

Field definition ids are what a Mapping binds to, so a theme's next version keeps the ids of the one before. Recreating a Collection by hand gives every field a new id and fills nothing. A theme's author changes the Contract in a Project made from it instead, in the theme's repository:

```bash
elek import:contract --default-language en
# change the Collections and Components of the Project it printed
elek export:contract --project <id> --contract-version 1.1.0
```

1. `elek import:contract` makes a new Project from the `elek.contract.json` in the directory, under the Contract's own Collection and Component ids, and prints its id.
2. Change its Collections and Components, in elek.io Desktop or through Core.
3. `elek export:contract` writes the next version over the file, keeping its name, its Destination type, its author and its description. Tag it to release it, see [reading a theme's Contract](#reading-a-themes-contract).

`core.contracts.import({ contract, name, description, defaultLanguage })` does the same from code and answers the new Project.

- The Project supports every language the Collections and Components of the Contract carry in their names, descriptions and labels, and `defaultLanguage`. A label missing one of them stays as it was exported. The Contract's own `description` adds no language, because it is what the theme says about itself.
- Each Component and then each Collection is committed as a `create` on `draft`. The Project holds no Entry, no Contract and no Destination.
- Import is the only call that writes a Collection or a Component under an id it is given. `collections.create()` and `components.create()` always pick a new one.
- `elek import:contract` names the Project after the Contract, and describes it by the Contract's name and version, unless `--name` and `--description` say otherwise.

| What is wrong | What it throws |
| --- | --- |
| The file does not parse as JSON, or is no Contract | `BadRequest` |
| Two Collections or two Components under one id or one slug | `BadRequest` |
| A field definition points at a Collection or Component the Contract does not hold | `BadRequest` |
| Components point at each other in a ring | `BadRequest` |
| Core is read-only | `PreconditionFailed` |
| No User is set | `Unauthorized` |

Each of these leaves nothing behind. A refusal of the Contract's Collections and Components names them by id, never by a name or a slug. A write that fails once the Project exists removes it again.

## A theme's own words

A Contract states no languages, so a theme takes every language the Project holds. Its build and a website's check read every Value in each of them.

Keep the words of the theme itself, such as a button's label or a footer's heading, in a Collection of the Project rather than in the theme's code:

- Create the Collection so that it holds one Entry, which carries every word of that part of the site, see [`usage.md`](./usage.md#creating-a-collection).
- Write each word as the field definition's `defaultValue`, one per language. `createFieldDefinition()` writes it into the Entries the Collection already holds, and an app creating an Entry reads `defaultValueOf()` for the Value to start it with.
- An editor changes and translates them like every other Value, in every language the Project holds.
- The Collection goes into the Contract with the others, so a website on the theme fills it like any other Collection of the Contract.

```typescript
import { uuid } from '@elek-io/core';

// One field definition of the theme's "Navigation" Collection, as it goes
// into the `fieldDefinitions` the Collection is created with
const contactLabel = {
  id: uuid(),
  slug: 'contact-label',
  valueType: 'string',
  fieldType: 'text',
  label: { en: 'Contact label', de: 'Beschriftung Kontakt' },
  description: null,
  isRequired: true,
  isDisabled: false,
  isUnique: false,
  inputWidth: '12',
  min: null,
  max: null,
  defaultValue: { en: 'Contact', de: 'Kontakt' },
};
```

- Give every language a word. A language a default leaves out stays empty, Core fills in no translation of its own, and a required field empty in one language stops the Release naming the field and the language.
- A word that must never be empty belongs on a required field. One a site can do without belongs on an optional one.
- The full shape of a default per language is in [`fields.md`](./fields.md#default-values-per-language).

## Reading a theme's Contract

A theme releases a version by tagging it `v<version>`, such as `v1.2.0`, with an `elek.contract.json` carrying that same version.

```typescript
const theme = await core.contracts.readFromTheme({
  url: 'https://github.com/acme/dealer-site.git',
});
theme.version; // the newest version tagged there
theme.commit; // the commit the Contract was read from
```

- A tag names a version exactly when it is `v` and a version Core takes, such as `v1.2.0`. `V1.2.0`, `v1.0.0+build.1` and `release-1.2.0` name none, so a theme whose only tags are those has tagged no version.
- Without a `version` it takes the newest tagged one. A pre-release such as `v2.0.0-beta.1` is taken only when it is named.
- Core lists the tags, then fetches the one commit into a scratch repository under `tmp/`. Nothing is checked out and no Project is touched.
- `core.contracts.versionsFromTheme({ url })` lists every version tagged there, newest first, pre-releases included, without reading a Contract.
- It reads the address with your own git access, never with `ELEK_IO_REMOTE_ACCESS_TOKEN`, see [reading an address with your own git access](./git-and-sync.md#reading-an-address-with-your-own-git-access).

| What is wrong | What it throws |
| --- | --- |
| The address carries a credential, such as a password or a token | `BadRequest`, reason `address_carries_credential` |
| git would read the address as one of its own options, or run it as a command, as it does an `ext::` one | `BadRequest` |
| The address is a path on this machine and not an absolute one | `BadRequest` |
| The address needs authentication you do not have | `Unauthorized` |
| The address cannot be read at all, because nothing is there or this machine cannot reach it | `Internal`, with the git command that failed on the `cause` |
| The address tagged no version | `PreconditionFailed`, reason `theme_without_version` |
| The version is not tagged there, or holds no `elek.contract.json` | `NotFound` |
| The `elek.contract.json` states no Destination type | `BadRequest`, naming the edit that writes one |
| The `elek.contract.json` is no Contract, does not parse as JSON, or carries another version than its tag | `BadRequest` |

## Adding a website

```typescript
const website = await core.destinations.create({
  projectId: project.id,
  name: 'autohaus-ebersfelde.de',
  url: 'https://github.com/acme/dealer-site.git',
});
```

The CLI does the same in one command, which also prints what the website cannot take yet:

```bash
elek website:add --project <id> --name autohaus-ebersfelde.de --theme https://github.com/acme/dealer-site.git
```

Either way it reads the theme, keeps the Contract in the Project and writes the website, on the Project's `draft` branch, and a Project off it is refused like every other write, see [the branch model](./git-and-sync.md#the-branch-model). That is a commit for the Contract, where the Project does not keep it yet, and one for the website. Synchronize the Project to take it to its remote.

A Contract the Project keeps that Core cannot read refuses the website with `PreconditionFailed`, reason `unreadable_objects`, because it may be the one of this theme.

A second website on the same address shares the Contract the Project already keeps rather than a copy of its own, and removing one leaves that Contract to the others.

- The Mapping starts out filling every field of the Contract whose id one of the Project's own field definitions carries, which is what a Contract exported from this Project gives. Nothing is guessed.
- A name another Destination of the Project already carries throws `Conflict`.
- `core.destinations.update()` replaces the Mapping, renames the website, or both. No version in use changes there. Whatever the Mapping leaves unfilled is saved, so an editor maps in steps.
  - It refuses a Mapping filling a Collection the Contract does not hold, or a field the Contract's Collection does not hold, with one `BadRequest` naming every such row of `mapping` and of `waitingMapping`.
  - Each row is on the `cause` as `{ destinationId, version, contractCollectionId, contractFieldDefinitionId }`, the last left out for a Collection.
- `core.destinations.delete()` removes the website and leaves every Contract as it is.

A Project with no website behaves exactly as one did before Destinations existed.

## The calls every service of Core has

`core.destinations` reads, writes and pages exactly as `core.collections` does, and every call that answers with a Destination answers with the same record:

```typescript
const website = await core.destinations.read({ projectId, id });
const page = await core.destinations.list({ projectId, limit: 15 });
const total = await core.destinations.count({ projectId });
const commits = await core.destinations.history({ projectId, id });
const before = await core.destinations.read({
  projectId,
  id,
  commitHash: commits.at(-1)?.hash,
});
```

- `create()` names no type of Destination. The Destination takes the `destinationType` its theme's Contract states, and `website` is the one type there is. A Contract stating no type, or one Core does not know, throws `BadRequest` and writes nothing.
- The copy the Project keeps carries the Contract's `destinationType`, `author` and `description`, so an app shows who made the theme and what it is for without reading the theme again.
- `read()` takes a `commitHash` to read the Destination as it was at that commit, and `history()` lists the commits that wrote its own `destination.json`, newest first, rather than the Project's own history.
- `core.destinations.isDestination(object)` says whether an object is one.
- `core.destinations.migrate(fromVersion, file)` runs a `destination.json` through the migrations from the Core version its Project names, and `core.contracts.migrate(fromVersion, file)` does the same for a `contract.json`.
  - Neither chain holds a migration, so a file written in a shape a breaking change replaced is refused with `BadRequest`. The release that replaced it names the hand edit, see [schema evolution](./features.md#schema-evolution).
- Upgrading a Project reads both with every other object file, and writes one only where a migration changes it, see [schema evolution](./features.md#schema-evolution).
- A `destination.json` says everything Core writes into it, so one that leaves a field out is refused when it is read rather than read with a default. A Mapping says how each field is filled and which Entries it takes, and leaves nothing to Core.

## What a Mapping can do

A Mapping fills each field of the Contract in one of four ways, named by `fill`. Every Mapping names it, the one in a `destination.json` included.

| `fill` | Fills the field from |
| --- | --- |
| `field` | one field definition of the Project, `fieldDefinitionId` |
| `fixed` | `value`, a Value typed into the Mapping |
| `combined` | the `fieldDefinitionIds` joined by `separator` |
| `options` | one field definition whose options are matched onto the Contract's |

```typescript
await core.destinations.update({
  projectId: project.id,
  id: website.id,
  mapping: {
    collections: {
      [contractCarsId]: {
        from: { collectionId: vehicles.id, where: [] },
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

The four ways in detail:

- A fixed `value` is a Value of the kind the field takes, in every language of the Project, and the field's own rules are read against it. A reference and Component items cannot be fixed, because their ids belong to one Project.
- `combined` joins the Values of two field definitions or more into one text per language, leaving out the ones holding nothing there. Its sources are the fields whose Value is text or a number, whatever kind of field that is, and the field it fills takes text. A row one of whose field definitions is gone fills nothing and is reported as `field_not_mapped`, rather than joining what is left.
- `options` matches each option of a `select` field onto an option of the Contract's own field, once in the Mapping rather than per Entry. An option without a match fills nothing, and two rows starting from the same option are refused with `BadRequest` naming it. A stored `destination.json` holding them is not read either.
- `separator` is what goes between the joined Values, and every `combined` fill names it, the one in a `destination.json` included.

## Which Entries a website takes

Each Collection of the Mapping names the conditions an Entry has to meet under `from.where`, and takes every Entry of it where that list is empty.

```typescript
const from = {
  collectionId: vehicles.id,
  where: [{ fieldDefinitionId: status.id, equals: ['for-sale', 'reserved'] }],
};
```

- A condition is met by an Entry whose Value for that field definition is one of the ones it lists, in any language of the Project. An Entry holding none of them raises nothing in a check and reaches no site.
- It reads a field whose Value is text, a number or a toggle, whatever kind of field that is, a `select` among them. One on a field whose Value is of another kind, or on a field definition the Collection does not hold, takes no Entry at all and is reported.
- An Entry the website takes that points at one it leaves out is reported as `reference_not_taken`, because a page of it would link to something the website does not hold.
- Where two Collections of the Contract read one Collection of the Project and only one of them carries a condition, the website takes every Entry of it, because the other one takes them all.

## Asking what a website cannot take

```typescript
const issues = await core.destinations.checkAll({
  projectId: project.id,
  id: website.id,
});
```

`check()` takes one Entry by its `collectionId` and `entryId`, and `checkAll()` reads every Entry of every mapped Collection. Both answer with an array, empty when the website can take what it was asked about.

| `issue` | What is wrong |
| --- | --- |
| `collection_not_mapped` | No Collection of the Project fills a Collection the Contract names, or the Mapping fills it from a Collection the Project no longer holds |
| `field_not_mapped` | No field definition fills a required field of the Contract, or the Mapping fills a field, required or not, from a field definition its Collection no longer holds |
| `reference_not_mapped` | A mapped reference field points at a Collection of the Contract that nothing fills |
| `does_not_fit` | What fills a field cannot: a Value of another kind, a fixed Value the field refuses, fields joined into a field taking no text, a condition on a Value there is nothing to compare, or a Collection of the Contract that holds one Entry filled from a Collection holding a list |
| `option_not_matched` | An option of the Project's field becomes no option of the Contract's, because nothing matches it, the match names an option one of the two does not hold, or the two fields are filled onto each other without matching |
| `missing_required` | The Entry holds no Value for a required field of the Contract |
| `constraint_violation` | The Entry's Value does not satisfy the Contract's field definition |
| `reference_not_taken` | The Entry points at one the website does not take |

- The first five are about the Mapping and come back whatever the Entries hold, so `checkAll()` reports each once, and `checkMapping()` reports them without reading an Entry at all.
- The last three name both sides: the Contract's field and the Project's own `collectionId`, `fieldDefinitionId` and `fieldSlug`, so an app can open the Entry at the field that raised it. One about a single language names it in `language`, a reference the website does not take included.
- The Mapping is read against the Collections the Project holds now. An entry of it naming a Collection or field definition that is gone fills nothing, so it is reported rather than taken as mapped, which is what a Project changing under a Mapping leaves behind.
- A field the Mapping fills in a way that cannot work is reported once as `does_not_fit` and left out of every Entry's check, so one wrong row of a Mapping is one issue rather than one per Entry.
- Values are read the way the Mapping fills them and against the Contract's own field definitions. An Entry reference is moved onto the Contract's Collection ids through the Mapping first, and one pointing into a Collection of the Project that fills nothing is refused, whatever the Contract's field allows.
- A reference lands in the Collection of the Contract whose conditions take the Entry it points at, where one Collection of the Project fills several. One the website takes into no Collection the field allows, or into more than one, is refused as `constraint_violation`, rather than landing in whichever the Mapping lists first.
- An Entry the website does not take raises nothing of its own, and neither does an optional field of the Contract nothing fills.
- A `dynamic` field is checked by the Components its items name, their count and whether one is there at all, never inside an item, because no Mapping maps a Component's own fields yet. A Value holding something other than Component items is refused, required or not.

The issues are spelled like the ones a field definition change raises, so an app words both the same way, see [`schema-changes.md`](./schema-changes.md#the-issues-an-update-reports).

Every Release of the Project asks the same question of every website it holds, and is refused while anything is left, see [the check before a Release](./releases.md#the-check-before-a-release).

## Checking a Mapping before it is saved, and the Values it fills

An app that lets an editor map a website checks the Mapping it is building before any of it is saved, and shows the Value each field takes from one of the editor's own Entries under that same Mapping.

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
  mapping: edited,
});
```

- `checkMapping()` answers what the Mapping given leaves the Contract without, the first five issues of the table above, and reads no Entry. It saves nothing, and throws `BadRequest` for a Mapping filling a Collection the Contract does not hold, or a field the Contract's Collection does not hold, with every such row on the `cause` the way `update()` carries them.
- `values()` answers one Entry's Values keyed by the field slugs of one Collection of the Contract, which is the shape a site reads. Every way of filling a field is applied, whether or not the website takes that Entry.
- A `mapping` is read in place of the one the website has saved, for the Values and for which Entries the website takes, and nothing of it is saved. Without one the saved Mapping is read. It is refused the same way `checkMapping()` refuses one, so a row the Contract does not hold throws `BadRequest`.
- A field of the Contract nothing fills is empty there rather than absent, so the shape is the Contract's whatever the Mapping holds.
- Both take `isWaitingVersion: true` for the version that waits beside the one in use.

## Creating a Collection or a field from the theme

A theme needs a Collection or a field the Project has nothing for, and the editor creates it from the theme rather than building it by hand. The Mapping fills itself with what was created.

```typescript
const updated = await core.destinations.createCollection({
  projectId: project.id,
  id: website.id,
  contractCollectionId: contractCarsId,
});
updated.mapping; // fills the Collection of the Contract with what was created
await core.destinations.createFieldDefinition({
  projectId: project.id,
  id: website.id,
  contractCollectionId: contractCarsId,
  contractFieldDefinitionId: contractVinId,
});
```

- `createCollection()` writes the Collection the theme states, with the Components its `dynamic` fields need, and fills the Mapping with every field of it. `createFieldDefinition()` adds one field of the theme to the Collection of the Project filling its Collection, and fills that one row of the Mapping.
- Every id is the Project's own, and the names, slugs, labels, descriptions, default values and rules are the theme's, the field definition titling the created Collection's Entries included. A field a create writes that points at another Collection of the Contract points at the Collection of the Project filling it then, and one pointing at its own Collection at the created one.
- No Collection, Component or field definition the Project already holds is replaced. A Collection under the theme's plural slug, a Component under the theme's slug and a field definition under the theme's slug each throw `Conflict` naming it, and so does a Collection or field of the Contract something already fills.
- What a create does write to the Project is the Collection or the field definition it creates, that one on the Collection of the Project filling its Collection of the Contract, and the Value `resolutions` carries into each of that Collection's Entries.
- A Collection of the Contract the theme's fields point at that nothing fills throws `PreconditionFailed`, so fill or create that one first. A Component this website created from its theme before is used again rather than created twice, and one of a Contract whose Components point at each other throws `BadRequest`.
- A create refuses before it writes anything while an object of a kind it claims a slug for does not read, with `PreconditionFailed` and the reason `unreadable_objects` naming each one. Repair each of those objects, or delete each through Core, then call again. While the Project holds a slug the create claims already, the create throws the `Conflict` above instead.
- `createCollection()` claims a Collection slug, and the slug of every Component the theme's fields need it to write, so one refusal names the Collections of the Project that do not read and, where it writes a Component, the Components too. `createFieldDefinition()` claims only the slug of a Component it writes, so it names the Components.
- A Component written for a create points at the Collection created with it where the theme points it there, and it is recorded as this website's the moment it is written. So a `createFieldDefinition()` that refuses afterwards, such as one asking for `resolutions`, leaves a call made again that Component to use rather than one to rename.
- A `createCollection()` that does not finish is undone down to the commit it started on: the Components it wrote, the Collection and the Mapping filled from it go together. The same call made again starts the create over rather than meeting one of them under the theme's slug and refusing.
- A `createFieldDefinition()` undoes a Component whose record did not land the same way. A failure of either undo is logged and leaves what the create wrote in place, so that Project wants a `git reset` by hand. A call made again before that uses the Components the website recorded, and throws `Conflict` on a Collection, or an unrecorded Component, it finds under the theme's slug.
- The labels and descriptions of the theme have to cover the Project's languages, because a Collection of the Project carries them in all of them. A theme that leaves one of them out throws `BadRequest` naming the label.
- Adding a required field of the theme to a Collection that already holds Entries throws `Conflict`, the way a field definition change does, and its `cause` names every Entry needing the Value. Send that Value per Entry under `resolutions`, keyed by Entry id and then by the field's own slug, see [`schema-changes.md`](./schema-changes.md#the-resolution-workflow).
- `core.destinations.createdCollections()` answers which Collections this website created from its theme, in the order they were created, so an app groups them under the website. A Collection deleted since is left out.
- Both take `isWaitingVersion: true` to create for the version that waits, against the Contract copy of that version.

## Following a theme's new version

A theme releases a version by tagging it, and each website keeps the version it uses until its Mapping covers a newer one, so a theme update never stops a Release.

```typescript
const newer = await core.destinations.newerVersions({
  projectId: project.id,
  id: website.id,
});
const kept = await core.destinations.keepVersion({
  projectId: project.id,
  id: website.id,
});
kept.outcome; // 'waiting', or 'in-use' for the version the website uses
```

- `newerVersions()` lists the versions tagged at the theme that are newer than the one in use, newest first, read with your own git access. A pre-release is listed and is taken only when it is named. `isPreReleaseVersion(version)` says which of them is one, so an app offering a version reads that the way Core does.
- `keepVersion()` takes the newest version tagged there unless it is given one, keeps a copy of its Contract in the Project and puts that version beside the one in use, with a Mapping of its own. The website goes on using the version it uses.
- The Mapping of the waiting version starts out as the Mapping it replaces, the one in use or the one of the version that waits, every row as it is. It is read against the copy of that version the Project keeps, which a theme moving a tag afterwards does not change.
- A field or a Collection the version in use holds keeps exactly the row it had there, or none. One the version in use does not hold, and which no row fills, is filled by matching id where the Project carries a field definition or a Collection under it.
- A row whose field definition is gone, and which Entries it takes, a condition on a field definition the Collection no longer holds included, carry over as they are. The check names each, so switching to the version waits for the editor to replace them. A row for a Collection or a field the new version does not hold fills nothing of it and is left out.
- Keeping another version while one waits replaces the one that waits, and what the editor mapped for a field only that one had is gone with it. So `keepVersion()` refuses with `PreconditionFailed` naming the version that waits unless `replacing` names it exactly, and refuses a `replacing` while nothing waits. That holds for a version older than the one that waits too.
- Keeping the version that already waits again needs no `replacing`. It keeps every row, fills by matching id what the Project has gained since under an id the version in use does not hold, and writes nothing while it fills the same.
- The version the website already uses is answered with the outcome `in-use` and writes nothing.
- `check()` and `checkAll()` take `isWaitingVersion: true` for what the waiting version cannot take, and `update()` takes `waitingMapping` to replace its Mapping. Each of the three throws `PreconditionFailed` while no version waits.

```typescript
const switched = await core.destinations.switchVersion({
  projectId: project.id,
  id: website.id,
});
switched.outcome; // 'switched', or 'kept' while switched.issues names what is left
```

`switchVersion()` switches the website once nothing of the Project is left that the waiting version cannot take. Otherwise the website keeps the version it uses, and `issues` names each item the way `checkAll()` does. Nothing waits after a switch. The Contract copy of the version left behind stays in the Project, and so does the copy of a waiting version that another one replaced.

| What is wrong | What it throws |
| --- | --- |
| The version named is older than the one the website uses | `PreconditionFailed` |
| The Contract at that version carries another name than the version the website uses, at the theme or in the copy the Project keeps of it | `BadRequest` |
| No version waits, for a switch, a waiting Mapping or a check of one | `PreconditionFailed` |
| Another version waits and `replacing` does not name it, or `replacing` is given while none waits | `PreconditionFailed` |
| The version is one the Project keeps no copy of, while a Contract the Project keeps cannot be read | `PreconditionFailed`, reason `unreadable_objects` |

Each of these is refused before anything is written, so the Project stays as it was and the website keeps the version it uses.

`keepVersion()` reads which copies the Project keeps before it writes, and a call running at the same time can save a copy of that version in between, through another website's `create()`. Another name in such a copy is not refused, and the waiting Mapping is read against what the theme answers rather than that copy. A caller that writes to one Project in parallel serializes those calls itself.

The CLI does both steps in one command. While anything is left it prints each item, leaves the website on the version it uses and exits non-zero. A website of the Project that Core cannot read refuses it before anything is kept, and so does another version while one waits, until `--replace-waiting` names the one that waits:

```bash
elek website:update --project <id> --name autohaus-ebersfelde.de
elek website:update --project <id> --name autohaus-ebersfelde.de --replace-waiting 1.1.0
```

## Moving a theme to another address

A theme that moves, from a folder on your machine to a Git host or from one host to another, keeps every website of the Project on it. Only the address the Project keeps changes.

```typescript
const moved = await core.contracts.update({
  projectId: project.id,
  id: website.contract.id,
  origin: { type: 'git', url: 'https://git.pagelkau.example/dealer-site.git' },
});
moved.origin.url; // the address the Project reads the theme at from now on
```

```bash
elek website:move --project <id> --name autohaus-ebersfelde.de --theme https://git.pagelkau.example/dealer-site.git
```

- A Project keeps one Contract per address, so every website on that Contract moves together. Each keeps its Mapping, the version it uses and the version that waits, and the Project keeps every copy it held.
- The CLI command takes the website by its own name or its id, and names every other website of the Project that moved with it. It refuses while a website of the Project cannot be read, because the one named may be that website.
- Only the address changes, beside the `updated` stamp every write carries. The name stays the one the Contract carries, because a name follows the theme rather than its address.
- Core reads the new address the way it reads every theme's address, with your own git access, and it checks there every version the Project keeps a copy of.
- It compares the Contract rather than the commit, because a theme can tag a version it released again at a new commit.
- A version whose `elek.contract.json` is no Contract this Core reads, a Contract that states no Destination type included, counts as one the address holds no Contract of, so the refusal names the version rather than the key. One that a newer major or minor of Core exported is refused with `VersionSkew` instead.
- The address the theme came from stays in the Project's history, in the commits written before the move. A move takes it out of what the Project reads, never out of what it has already committed.
- The move is committed on `draft`, so a teammate reads the new address after a pull. Synchronize the Project to take it to its remote.

| What is wrong | What it throws |
| --- | --- |
| The new address carries a credential | `BadRequest`, reason `address_carries_credential` |
| The new address is a relative path, or git would read it as one of its own options or run it as a command | `BadRequest` |
| The new address cannot be read at all, or needs access you do not have | `Internal`, or `Unauthorized` |
| The new address does not tag a version the Project keeps a copy of, carries another Contract at one of them, or tags one of them without a Contract of that version | `BadRequest`, naming every such version |
| A version there carries a Contract a newer major or minor of Core exported | `VersionSkew` |
| Another Contract the Project keeps already comes from the new address | `Conflict`, naming every Contract that does |
| A Contract the Project keeps cannot be read | `PreconditionFailed`, reason `unreadable_objects` |
| The Project keeps no Contract under that id | `NotFound` |

Each of these is refused before anything is written, so the Project keeps the address it had. The address the Contract already comes from is answered as it is, with nothing written.

## What the Project holds

```text
{projectId}/
|-- contracts/
|   |-- {contractId}/
|   |   |-- contract.json             the name and the origin it comes from
|   |   |-- {version}.json            one copy per version a Destination uses
|-- destinations/
|   |-- {destinationId}/
|   |   |-- destination.json          name, type, Contract, version in use, Mapping, waiting version
```

- `contract.json` names where the Contract comes from, `{ "type": "git", "url": "..." }` for a theme's address. `core.contracts.update()` changes it for a theme that moved, see [moving a theme to another address](#moving-a-theme-to-another-address).
- A `{version}.json` copy carries the Contract as it was read, its `destinationType`, `author` and `description` included, and the commit of its origin it came from, so the Project stays self-contained and offline.
- A copy is never rewritten. A version already kept is the one a Destination keeps using.
- A Destination holds a copy's version under `contract.version` for the one it uses, and under `waiting.version` with a Mapping of its own for a newer one that waits.
- It holds what it created from its theme under `createdFromTheme`, so an app groups those Collections under the website and a second create uses the Components the first one made.
- No credential of any kind goes into the Project. An address carrying one is refused.

## What a site's build reads

A site built with Core's Astro integration reads a Project's Entries through its website's Mapping, in the shape of its own Contract, and stops the build on everything that does not fit.

- The site names its website in `elek.config.ts` and imports its own `elek.contract.json` beside it.
- Its collections, schemas and types come from that Contract, so the theme's code never names one Project's Collections or fields.
- The Contract's name is read from the Project's own copy and never from the theme's address, so a build needs no access to the theme.
- A site's build reads the Project against the Contract the site imports, never against the order of versions. A site behind or ahead of the version the website uses builds as long as the Mapping fills every Collection and required field of that Contract, and otherwise stops naming what is left unfilled.
- It reads the Values the way the Mapping fills them, and the Entries the Mapping's conditions let through. An Entry the website does not take reaches no page, and one that is taken while pointing at it stops the build.
- A build reads the version the website uses, never one that waits beside it, so a theme's new version changes nothing until the website switches to it.

See [the Astro integration](./usage.md#building-on-the-sites-own-contract) for the config, what a failing build prints and what a pipeline of your own needs.

## See also

- [`concepts.md`](./concepts.md) - Collections, Components and Entries, which a Contract is made of
- [`fields.md`](./fields.md) - the field types a Contract's field definitions carry
- [`git-and-sync.md`](./git-and-sync.md#reading-an-address-with-your-own-git-access) - the git access reading a theme's address takes
- [`usage.md`](./usage.md#the-cli) - `elek export:contract`
- [`usage.md`](./usage.md#building-on-the-sites-own-contract) - the Astro site that builds on its Contract
- [`releases.md`](./releases.md#the-check-before-a-release) - the check every Release of the Project passes
- [`error-handling.md`](./error-handling.md) - `CoreError`, its types and its reasons
