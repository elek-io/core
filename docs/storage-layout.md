# Storage layout

elek.io Core stores everything as plain files on disk. This document describes where those files live and what a Project looks like as a directory tree. Read them with any tool, and change them only through Core, see [`git-and-sync.md`](./git-and-sync.md#change-a-project-only-through-core).

For the data model these files represent, see [`concepts.md`](./concepts.md).

## Root locations

Core works under a single data directory, `~/elek.io` by default. The root is configurable with the `dataDir` constructor option or the `ELEK_IO_DATA_DIR` environment variable, see [`usage.md`](./usage.md#options).

The `pathTo` helper (`src/util/node.ts`, exposed as `core.util.pathTo`) builds each path from the resolved root, apart from its `*In` members, which take a folder of their own: the `project.json` of a clone or a provisioned copy, the `elek.contract.json` of a theme's repository and the record of the Assets an Astro build copied. With the default root:

| Path | Resolves to | Holds |
| --- | --- | --- |
| `pathTo.projects` | `~/elek.io/projects` | All Projects, one folder each |
| `pathTo.project(id)` | `~/elek.io/projects/{projectId}` | A single Project (a git repository) |
| `pathTo.userFile` | `~/elek.io/user.json` | The current User set via `core.user.set()` |
| `pathTo.tmp` | `~/elek.io/tmp` | Scratch space (emptied on Core startup) |

The User file is global, not per-Project. There is one `user.json` per data directory.

## A Project on disk

Each Project is a self-contained git repository:

```text
~/elek.io/projects/{projectId}/
|-- .git/
|-- .gitignore
|-- project.json                      project metadata: name, description, version, settings
|-- assets/
|   |-- {assetId}.json                asset metadata (name, slug, description, extension, mimeType, size)
|-- collections/
|   |-- {collectionId}/
|   |   |-- collection.json           collection metadata: name, slug, icon, field definitions
|   |   |-- {entryId}.json            an Entry: its values keyed by field slug
|-- components/
|   |-- {componentId}/
|   |   |-- component.json            component metadata: name, slug, field definitions
|-- contracts/
|   |-- {contractId}/
|   |   |-- contract.json             a Contract: its name and the origin it comes from
|   |   |-- {version}.json            one copy of the Contract per version a Destination uses
|-- destinations/
|   |-- {destinationId}/
|   |   |-- destination.json          a Destination: name, type, Contract, version in use, Mapping, waiting version
|-- lfs/
|   |-- {assetId}.{extension}         the actual binary asset file
```

A few things worth calling out:

- **Entries live directly inside their Collection folder**, alongside `collection.json`, named `{entryId}.json`. Collections and Components each get their own UUID-named folder. Entries do not.
- **Assets are split across two folders.** The metadata JSON lives in `assets/{assetId}.json`. The binary itself lives in `lfs/{assetId}.{extension}`. See [`asset-management.md`](./asset-management.md).
- **A Contract's folder holds its own file and one copy per version.** `contract.json` names the Contract and where it comes from, and each `{version}.json` beside it carries the Contract as it was read at that version. See [`destinations.md`](./destinations.md#what-the-project-holds).
- Every Project folder is created with a `.gitkeep` so empty folders are tracked.

## Object files

Every object file shares a common envelope (`baseFileSchema` in `src/schema/fileSchema.ts`):

```typescript
{
  objectType: 'project' | 'collection' | 'component' | 'entry' | 'asset'
    | 'contract' | 'destination',
  id: string,            // UUID, readonly
  created: string,       // ISO datetime, readonly
  updated: string | null // ISO datetime, readonly
}
```

On top of that envelope:

- `project.json` adds `coreVersion`, `name`, `description`, `version` and `settings` (including the supported languages).
- `collection.json` adds the translatable `name` (singular / plural), `slug`, `icon`, `holdsOneEntry`, `fieldDefinitions` and `entryTitleFieldDefinitionId`.
- `component.json` adds `name`, `slug` and `fieldDefinitions`.
- An Entry file adds `values`, keyed by field-definition slug.
- An asset metadata file adds `name`, `slug`, `description`, `extension`, `mimeType` and `size`. Its `slug` is unique within the Project, and it names the file where the Asset leaves the Project, in a site's build and in a `separate` export. A `nested` export copies no binary and keeps each Asset's own `absolutePath`.
- `contract.json` adds `name` and the `origin` it comes from. A `{version}.json` beside it is no object file and carries the version, the commit and the Contract itself. That copy carries no Core version of its own, because it is a file of the Project and follows its `project.json`, while a published `elek.contract.json` carries the version of the Core that exported it.
- `destination.json` adds `name`, `destinationType`, the `contract` it follows with the version in use, the `mapping`, `waiting` for a newer version of the Contract with a Mapping of its own, and `createdFromTheme` for what it created from the theme. It names every one of them, so a file leaving one out is refused rather than read with a default.

`project.json` is the one file carrying a `coreVersion`, the exact version of the Core that created or last upgraded the Project:

- Every other file in a commit has the shape that commit's `project.json` names.
- That is the version the migration chain reads, when upgrading a Project and when reading a file at a commit.
- A Core opens a Project while the major and the minor match its own, see [`schema-changes.md`](./schema-changes.md).

## The slug index

One UUID-to-slug map per kind of object carries two things: resolving a Collection or Component slug to an id, and checking that a Collection's, Component's or Asset's slug is free.

Each map lives in memory, per Core instance, and is built by listing the Project's objects of that kind and reading each of their files the first time something needs it. A slug two objects share, which another writer can leave, resolves to neither and throws `Conflict` naming both ids, once a map built from the tree holding both answers the lookup.

How a write that claims a slug is answered, for a Collection, a Component and an Asset alike:

- While an object of that kind does not read, the write throws `PreconditionFailed` with the reason `unreadable_objects`, naming each one by id, because Core cannot keep free a slug it cannot read. Repair that object, or delete it through Core, and call again. Core needs no restart for either.
- An object of one kind never refuses a write of another, because a slug is unique per kind and each kind has its own map.
- A write that keeps an object under its own slug claims none, so it goes through while the repair waits. So does every read, list and delete.
- A slug another object of that kind holds throws `Conflict` naming every holder by id, with those ids on the `cause`. Neither message carries the slug, which is made from a name a User typed.
- A claim reads the map it has rather than listing the Project again, so a running Core sees an object another writer added at the next rebuild of that map. `core.projects.synchronize()` refuses a merged tree holding two objects under one slug.

Nothing on disk backs a map:

- A Core that has just started rebuilds the map on the first slug lookup or slug-uniqueness check of a Project.
- The map is dropped when the process ends, so it can never be stale across runs.
- The map is also dropped whenever git changes a working tree under a running Core, on a clone, `pull`, `merge`, `rebase`, `switch` or hard `reset`. A slug lookup right after `core.projects.synchronize()` sees the synchronized slugs.
- A Project written by an older Core may still carry `collections/slug.index.json` and `components/slug.index.json`. Nothing reads or writes them, and the generated `.gitignore` still names them so a leftover file does not show up as a change.

Writing the map back to disk would save that first scan. It is not done, because a file outlives the process and would have to be kept in step with every change to the tree, while the in-memory map is simply dropped.

Field-value uniqueness (`isUnique` and the `slug` field type) does not use this map at all. It is enforced by scanning a Collection's Entries on each write (see [`fields.md`](./fields.md#uniqueness)), which keeps it correct for Entries brought in by a pull or merge that never passed through Core's write path.

## What is and isn't committed

The generated `.gitignore` ignores all hidden files (`.*`) except `.gitignore`, `.gitattributes` and `.gitkeep` files, and also names the two `slug.index.json` paths an older Core may have left behind. Everything else - `project.json`, every `collection.json` / `component.json`, every Entry, asset metadata, and the binaries under `lfs/` - is committed.

## Line endings

Every file Core writes uses LF, on every operating system. Object files get it from `JSON.stringify`, and the generated `.gitignore` and `.gitattributes` are joined with LF rather than the platform newline.

That is not enough on its own. `core.autocrlf` is a per machine git setting Core does not control, and a Windows checkout with it enabled would convert files to CRLF anyway. So the generated `.gitattributes` pins the checkout instead:

- `* text=auto eol=lf` comes first and holds for every text file, whatever `core.autocrlf` says.
- The `lfs/**` rules follow it, so binaries keep their `-text` marker and stay out of conversion. The last matching pattern wins.

The result is that a Project is byte identical whichever OS created it. Without this, the same Project edited on Windows and on Linux would differ on every line of every file, and syncing the two would conflict everywhere.

## The `lfs` folder

Binary assets live under `lfs/` rather than next to their metadata, and are tracked with Git LFS. The `.gitattributes` generated at Project creation tracks `lfs/**`, so each binary is committed as a small pointer while the bytes live in the local LFS store (`.git/lfs/objects`).

The working-tree file stays the real binary, so reading an Asset returns its content directly. See [`git-and-sync.md`](./git-and-sync.md#git-lfs) for how this works across clone, push and pull.

## See also

- [`concepts.md`](./concepts.md) - what these files represent
- [`asset-management.md`](./asset-management.md) - the two-file Asset model in detail
- [`git-and-sync.md`](./git-and-sync.md) - the git repository each Project lives in
- [`destinations.md`](./destinations.md) - what the `contracts` and `destinations` folders hold
