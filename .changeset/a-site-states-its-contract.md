---
'@elek-io/core': minor
---

**A theme states what it needs as a Contract, exported from the Project it was built against rather than written by hand.** A Contract is a set of Collections and Components in Core's own schemas, plus a name and a version. There is no second way to define a field, so every field type, constraint and validation rule a Collection has, a Contract has too.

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
