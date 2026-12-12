# Releases

A Release promotes the current `draft` branch into `main` as a tagged, versioned snapshot. Core computes the semantic-version bump for you by diffing the two branches, so the version number reflects what actually changed. Releases are managed through `core.releases`.

With a remote, a Release publishes `main`, `draft` and its tag together, so the remote's `draft` always holds what its `main` released.

For the branch model these build on, see [`git-and-sync.md`](./git-and-sync.md).

## The three operations that make a Release

| Method | What it does | Touches `main`? |
| --- | --- | --- |
| `prepare()` | Read-only. Diffs `draft` against the released `main` and returns the computed bump, the per-object changes and what stops the Release. | No |
| `create()` | Fetches `origin` if set, promotes `draft` into the released `main`, bumps the version, tags it, merges back into `draft` and pushes `main`, `draft` and the tag in one atomic push. | Yes |
| `createPreview()` | Fetches `origin` if set, tags a pre-release snapshot on `draft` (for example `1.1.0-preview.3`) without promoting, pushes `draft` and the tag in one atomic push. | No |

All three take `{ projectId }`. `prepare()` returns a `ReleasePreparation`, which is a `ReleaseDiff` plus the `destinationIssues` that stop the Release. `create()` and `createPreview()` return a `ReleaseResult` (`{ version, diff }`).

Two more read what was released: [`list()`](#reading-releases) and [`changes()`](#what-one-release-changed).

## What a Release compares against

The released state is a `main` branch, and which one depends on the remote:

| The Project has | Released state | `prepare()` | `create()` and `createPreview()` |
| --- | --- | --- | --- |
| no `origin` | the local `main` | reads it | read it, nothing is fetched |
| an `origin` with a `main` | the remote's `main` | reads it as last fetched | fetch first, LFS objects included, then read it |
| an `origin` without a `main` | the local `main` | reads it | fetch first, then read it |

The remote's `main` is read through `origin/main`, so a local `main` that is missing after a clone, or behind after another working copy released, changes nothing. `create()` moves the local `main` to the released commit before merging, and creates it when it is missing.

`prepare()` never fetches, so it stays read-only and works offline. A Release made from another working copy shows up once something fetched, such as `synchronize()`, `getChanges()` or `core.projects.branches.list()`. `create()` fetches anyway, so the version it writes is computed against the remote as of the call.

All three throw `PreconditionFailed` rather than guess when:

- `draft` lacks commits of the remote's `draft`. The push would be rejected, and a Release never rebases, so what `prepare()` showed is what gets released. Synchronize first.
- there is no `main` branch, locally or on the remote,
- the local `main` holds commits the remote's `main` lacks, so either could be the released state,
- `draft` lacks commits of the remote's `main`, which the diff would count as removed content. That happens after a Release reached the remote's `main` without its `draft`, for example one pushed by hand. Synchronize first, and if the remote's `draft` lacks them too, synchronize the working copy that released them.

`prepare()` checks against the remote as last fetched and `create()` against the remote just fetched, so a `prepare()` after any fetch refuses exactly where `create()` would.

A Project's first Release compares against the commit `core.projects.create()` made on `main`, so everything added since counts.

## The check before a Release

Before a Release is tagged, Core refuses what it cannot read in the content to release and checks every Destination of the Project against what `draft` holds, the way [`checkAll()`](./destinations.md#asking-what-a-website-cannot-take) answers it, so a Project releases only what its websites can take.

An object the Release would carry that this Core cannot read refuses the Release, because a Release may carry no object the Core that cuts it could not read:

- `prepare()`, `create()` and `createPreview()` throw `PreconditionFailed` with the reason `unreadable_objects`. Every such object is on the `cause` with its `objectType`, its id and why, and the message names each id. Repair or remove each broken one, then call again.
- An object whose file names a newer `coreVersion` than this Core is one of them, with `VersionSkew` as its `type`. Nothing in it is broken, so the message names the dependency update instead of a repair. Update the `@elek-io/core` dependency to at least the version the item's `message` names, see [`provisioning.md`](./provisioning.md#troubleshooting). Until then that Project releases nothing.
- The check reads the Collections, Components, Assets, Entries, websites and Contracts of the two commits. The copies of a Contract's versions are compared by their file names alone, so one of those this Core cannot read refuses no Release.
- An object the last Release holds with the same bytes is one of them too, because this Release carries it again. Only `unreadable`, the list behind the major, leaves it out, since no later Release can repair a file that one carries, see [A Release an older Core made](#a-release-an-older-core-made).

Then every Destination of the Project is checked, and this is what it answers:

- A Destination whose `destination.json` this Core cannot read on `draft` refuses the Release in the check above, as an object to release with `objectType: 'destination'`. One that this Core cannot read only in the working copy refuses here, with the same type and reason, each such Destination on the `cause` by its id and why, and the message names each id.

- `prepare()` returns what the check found as `destinationIssues`, so an app names each Entry and each unmapped field before the editor starts the Release.
- `create()` and `createPreview()` run the same check and throw `Conflict` while anything is left. Every item is on the error's `cause`, in the shape `checkAll()` answers, and the message names each website by its id, with the counts.
- The check runs before anything is written, so a refused Release leaves the Project as it was. Map the rest, or remove the website, and call it again.
- It holds from the moment a website is added. A Collection of the theme that nothing fills stops a Release the same way a Mapping pointing at a deleted field definition does.
- The version a website uses is checked, never a version waiting beside it, so a theme's new version never stops a Release. A Contract the Project keeps that no website follows is not checked either.
- A Project without a Destination is checked for nothing and releases as it did before Destinations existed. Its `destinationIssues` is an empty array.

A preview Release is checked the same way, because a preview build reads the Mapping a Release does.

## prepare(): the diff and the bump

`prepare()` must be run while the Project is on the `draft` branch (otherwise it throws `PreconditionFailed` with the reason `not_on_draft`, as `create()` and `createPreview()` do). It is read-only: it changes nothing, it just reports what a release would do.

It diffs `draft` against the released `main` across the Project file, Collections and Components with their field definitions, Assets and Entries, and returns a `ReleaseDiff`:

```typescript
const diff = await core.releases.prepare({ projectId: project.id });
// {
//   project,             // the current draft ProjectFile
//   bump,                // 'major' | 'minor' | 'patch' | null  (null = no changes)
//   currentVersion,      // e.g. '1.0.0'
//   nextVersion,         // e.g. '1.1.0', or null if nothing changed
//   projectChanges, collectionChanges, fieldChanges,
//   componentChanges, componentFieldChanges, assetChanges, entryChanges,
//   destinationChanges, contractChanges,
//   unreadable,          // every object it could not compare, empty when none
//   destinationIssues,  // what stops the Release, empty when nothing does
// }
```

### How the bump is decided

Each change is classified as `major`, `minor` or `patch`, and the highest classification across all changes wins. The classification follows the contract a **consumer of the generated client and types** depends on: anything that can break that contract is major, anything that only adds to it is minor, and cosmetic or content-only edits are patch.

| Bump | Meaning | Examples |
| --- | --- | --- |
| **major** | Breaks an existing consumer's assumptions | A Collection, Component, Entry or Asset deleted. A field definition deleted or renamed. A Collection's plural slug or a Component's slug renamed. A field's `valueType` or `fieldType` changed. The default language changed. |
| **minor** | Adds something without breaking | A Collection, Component, Entry or Asset added. A field definition added. A supported language added. |
| **patch** | Cosmetic or content-only | A field's `label`, `description` or `defaultValue` changed. An Entry's values modified. The Project's name changed. |

If `draft` has commits ahead of `main` but the diff finds no classified change, the bump defaults to `patch`. If there are no changes at all, `bump` and `nextVersion` are `null`. [Every change a diff can carry](#every-change-a-diff-can-carry) lists the rest.

While `unreadable` has items, the bump is `major` whatever the changes say:

- Core could not read an object the last Release holds, so it cannot say what changed inside it, and a change nobody saw never goes out as a patch.
- Each item names the object by its `objectType` and its id, with the `type` and `message` of the error reading it raised, and its `reason` where that error carries one.
- No Entry is ever among them, and neither is an object the released state holds with the same bytes, see [A Release an older Core made](#a-release-an-older-core-made).

### Every change a diff can carry

Every change `prepare()` can report is below, with the bump it contributes. The names are the `*ChangeTypeSchema` enums of `src/schema/releaseSchema.ts`.

| Array | `changeType` | Bump | What changed |
| --- | --- | --- | --- |
| `projectChanges` | `defaultLanguageChanged` | major | The Project's default language |
| `projectChanges` | `supportedLanguageRemoved` | major | The Project supports one language less, so the generated `ProjectLanguage` drops it and with it every key of a translatable value |
| `projectChanges` | `supportedLanguageAdded` | minor | The Project supports one language more, which the generated `ProjectLanguage` gains |
| `projectChanges` | `nameChanged` | patch | The Project's name |
| `projectChanges` | `descriptionChanged` | patch | The Project's description |
| `collectionChanges` | `deleted` | major | The Collection is gone, with every Entry it held |
| `collectionChanges` | `slugChanged` | major | The Collection's plural slug, which its generated type names, its generated client key and its Astro collection name are built from, and which addresses it in the API. A changed singular slug is not reported, because no generated name, key or path is built from it |
| `collectionChanges` | `added` | minor | A Collection the released state does not hold |
| `componentChanges` | `deleted` | major | The Component is gone |
| `componentChanges` | `slugChanged` | major | The Component's slug, which its generated type names are built from, which addresses it in the API, and which every item of it carries as `componentSlug` in Astro |
| `componentChanges` | `added` | minor | A Component the released state does not hold |
| `fieldChanges` and `componentFieldChanges` | `deleted` | major | The field definition is gone, with its value in every Entry |
| `fieldChanges` and `componentFieldChanges` | `slugChanged` | major | The field definition's slug, which is the key its value arrives under |
| `fieldChanges` and `componentFieldChanges` | `valueTypeChanged` | major | The field definition's `valueType` |
| `fieldChanges` and `componentFieldChanges` | `fieldTypeChanged` | major | The field definition's `fieldType` |
| `fieldChanges` and `componentFieldChanges` | `minMaxTightened` | major | `min` rose, `max` fell, or either gained a bound where there was none, on a `text`, `textarea`, `number`, `range`, `asset` or `entry` field |
| `fieldChanges` and `componentFieldChanges` | `isRequiredToNotRequired` | major | A field definition that was required is optional |
| `fieldChanges` and `componentFieldChanges` | `isUniqueToNotUnique` | major | A field definition that was unique may repeat a value |
| `fieldChanges` and `componentFieldChanges` | `ofCollectionsChanged` | major | An `entry` field's `ofCollections`. A narrowed list strips the Entry references it no longer allows, and an update that would strip one is refused until the loss is accepted, see [`schema-changes.md`](./schema-changes.md#accepting-content-loss) |
| `fieldChanges` and `componentFieldChanges` | `ofComponentsChanged` | major | A `dynamic` field's `ofComponents`. The generated types restate the list, so narrowing it, widening it and replacing an empty list, which allows every Component, with an explicit one are each reported. The lists are compared sorted, so reordering alone is not. A narrowed list also strips the Component items it no longer allows, and an update that would strip one is refused until the loss is accepted |
| `fieldChanges` and `componentFieldChanges` | `slugFormatChanged` | major | A `slug` field's `separator`, `lowercase` or `decamelize`, which re-canonicalizes every value it holds |
| `fieldChanges` and `componentFieldChanges` | `added` | minor | A field definition the released state does not hold |
| `fieldChanges` and `componentFieldChanges` | `isNotRequiredToRequired` | minor | A field definition that was optional is required |
| `fieldChanges` and `componentFieldChanges` | `isNotUniqueToUnique` | minor | A field definition that could repeat a value is unique |
| `fieldChanges` and `componentFieldChanges` | `labelChanged` | patch | The field definition's `label` |
| `fieldChanges` and `componentFieldChanges` | `descriptionChanged` | patch | The field definition's `description` |
| `fieldChanges` and `componentFieldChanges` | `defaultValueChanged` | patch | The field definition's `defaultValue`, where both versions carry one |
| `fieldChanges` and `componentFieldChanges` | `inputWidthChanged` | patch | The field definition's `inputWidth` |
| `fieldChanges` and `componentFieldChanges` | `isDisabledChanged` | patch | The field definition's `isDisabled` |
| `fieldChanges` and `componentFieldChanges` | `minMaxLoosened` | patch | `min` fell, `max` rose, or either lost its bound, on the same field types as `minMaxTightened` |
| `fieldChanges` and `componentFieldChanges` | `ofFieldDefinitionsChanged` | patch | A `slug` field's `ofFieldDefinitions`, a generation hint that never rewrites a stored value |
| `assetChanges` | `deleted` | major | The Asset is gone |
| `assetChanges` | `added` | minor | An Asset the released state does not hold |
| `assetChanges` | `binaryChanged` | patch | The Asset's `extension`, `mimeType` or `size` |
| `assetChanges` | `metadataChanged` | patch | The Asset's `name`, `slug` or `description` |
| `entryChanges` | `deleted` | major | The Entry is gone |
| `entryChanges` | `added` | minor | An Entry the released state does not hold |
| `entryChanges` | `modified` | patch | The Entry's Values. Where either side is a file this Core cannot read, its whole file, see [A Release an older Core made](#a-release-an-older-core-made) |
| `destinationChanges` | `deleted` | major | The website is gone, and a site that names it in its `elek.config.ts` can no longer build at all |
| `destinationChanges` | `added` | minor | A website the released state does not hold |
| `destinationChanges` | `nameChanged` | major | The website's own name, which a site may name it by in its `elek.config.ts`, so a site naming it that way can no longer build at all. One naming it by its id is unaffected |
| `destinationChanges` | `versionChanged` | patch | The version of its theme's Contract the website uses, which the change carries as `version`. A site on another version still builds while the Mapping fills every Collection and required field its own Contract names |
| `destinationChanges` | `mappingChanged` | patch | Its Mapping: which Collection fills which Collection of the Contract, which Entries it takes, or how a field is filled |
| `destinationChanges` | `waitingVersionChanged` | patch | The version waiting beside the one in use, or its Mapping. A waiting version reaches no site |
| `destinationChanges` | `createdFromThemeChanged` | patch | What the website records as created from its theme, which the created Collection or Component is reported beside |
| `contractChanges` | `deleted` | major | The Project keeps that Contract no longer, so no website can follow it |
| `contractChanges` | `added` | minor | A Contract the released state does not keep |
| `contractChanges` | `versionAdded` | minor | A copy of another version of a Contract the Project already keeps, which the change carries as `version` |
| `contractChanges` | `nameChanged` | major | The name the kept Contract goes by, which a site's build checks its own Contract's name against, so every site whose Contract states the old name can no longer build at all |

Every row compares the released state against the current `draft`, never the commits in between, so a rename and its undo inside one `draft` is no change at all. A Collection or Component added since the last Release is reported as `added` alone, whatever its slug did afterwards.

A Component's field definition can be neither unique nor a `slug` field, so the four rows that need one of those reach `fieldChanges` alone.

A website and a Contract are read by a site's build rather than by a consumer of the generated client and types, so what either holds about itself is a patch. The rows that are not:

- A website that is gone, and a Contract the Project keeps no longer, are major, because a build naming either has nothing left to read.
- A renamed website is major for a site that names it by that name, and one naming it by its id builds on. A renamed Contract is major for every site, because each states its Contract's name in its own.
- A website added, a Contract added and a copy of a version the Project gained are minor, like every other addition.

## What a major Release asks of a consumer

A major Release says something your build depends on changed, either a name or a shape it is written against, or content it reads. The warning you get is the version number, and a build that provisions the `release` channel logs the version it landed on and carries on, so read it as a warning rather than a gate:

- Provisioning the `release` channel, the default, lands on the newest Release whatever its bump, so the next build takes a major one like any other.
- Pin the exact version you have, in the integration config or through `--ref` on `elek provision`, to decide yourself when to move. See [`provisioning.md`](./provisioning.md#channels-and-pinned-versions).
- Run `elek generate:types` and `elek generate:client` against the new Release and fix what stops compiling.
- `elekCollections()` names each Astro collection after the alias you chose for the Project in `defineElekConfig()` and the Collection's plural slug, so a renamed Collection renames the name `getCollection()` takes. The alias is not the Project's name, so renaming the Project changes no collection name, see [`usage.md`](./usage.md#astro-integration).
- A deleted Entry or Asset and a changed default language are major as well, and none of the three changes a generated type or a generated client, so nothing stops compiling. A page built from a deleted Entry is no longer generated at all, so compare the pages the build emitted rather than only what it compiled.
- A website that is gone, a Contract the Project keeps no longer, and either of them renamed, are major too. A site that names a website the Project no longer holds stops with `NotFound` rather than failing to compile, and one whose Contract the Project keeps under another name stops with `BadRequest`, see [`destinations.md`](./destinations.md#what-a-sites-build-reads).
- A Release whose `unreadable` has items is a major as well, and nothing in it may have moved. Core could not read an object the last Release holds, so nothing says whether it changed. The list names each one.

`prepare()` reports every change behind the bump before the Release is published. It runs on the `draft` branch, so whoever cuts the Release reads it rather than you. A Collection or Component change carries the id of what changed, so the name is yours to look up, see [`usage.md`](./usage.md#reading-from-history). A field change carries its `fieldSlug` as well.

An `added` or `deleted` Collection carries `isSingleEntry`, so an app says whether it is a Single Entry without reading the one side that still holds it. It is absent on a `slugChanged`, whose Collection both sides hold, and on a Collection whose file this Core cannot read.

## create(): cutting a release

`create()` fetches `origin` if set, computes what `prepare()` would, refuses to proceed if there is nothing to release (`PreconditionFailed`) and refuses a Release a website cannot take (`Conflict`), see [the check before a Release](#the-check-before-a-release). Otherwise it:

1. switches to `main`, first moving it to the remote's `main` when that is the released state,
2. merges `draft` into `main`,
3. writes the `nextVersion` into `project.json` and commits it (commit method `release`),
4. creates an annotated git tag carrying `Type: release` and `Version: <nextVersion>`,
5. switches back to `draft` and merges `main` back in (so both branches share the version commit),
6. pushes `main`, `draft` and the new tag to `origin` in one atomic push, if a remote is set.

A Release is the publish moment: the push makes the released content available to consumers that read from the remote, such as CI builds. A Project without a remote releases locally, nothing is pushed.

```typescript
const result = await core.releases.create({ projectId: project.id });
// result.version -> '1.1.0'
// result.diff    -> the ReleaseDiff that was released
```

After a full release, the Project's `version` field is identical on `draft` and `main`.

## createPreview(): pre-release snapshots

`createPreview()` also fetches `origin` if set, computes what `prepare()` would, requires changes and runs [the check before a Release](#the-check-before-a-release), but it never touches `main`. It computes a pre-release version by counting the existing `preview` tags for the same target version since the last full release, then:

1. writes the preview version (for example `1.1.0-preview.3`) into `project.json` on `draft` and commits it,
2. creates an annotated tag carrying `Type: preview` and `Version: <previewVersion>`,
3. pushes `draft` and the tag to `origin` in one atomic push, if a remote is set.

Previews are snapshots of the current `draft` state for testing or sharing. Only `create()` promotes content into `main`.

## The atomic push

With a remote, a Release publishes its refs in one `git push --atomic`. The remote takes every ref or none, so a rejected ref leaves it as it was, and the Release unwinds like any failed one. The exception is a ref the remote hides with git's `receive.hideRefs`, which git refuses on its own while the other refs land.

| Case | What Core does |
| --- | --- |
| The remote's `draft` advanced since the fetch | The push is rejected as non-fast-forward, `PreconditionFailed`. Synchronize and release again. |
| The remote declines one ref, for example in a hook | No ref lands, `Internal` carrying git's output. |
| The remote has no `draft` | The push creates it. |
| The remote does not support atomic pushes | git refuses before sending anything, `PreconditionFailed`. |

Core does not fall back to separate pushes on a remote without atomic pushes, because a push that lands `main` without `draft` breaks the rule a Release keeps. Releasing to such a remote needs a git host that supports them.

Connected to a new, empty remote, a Project synchronizes before its first Release there. The first push of `synchronize()` sends `main`, `draft` and the tags of every earlier Release, see [`git-and-sync.md`](./git-and-sync.md#the-first-push). A Release sends only its own tag, and a preview Release sends `draft` without `main`.

## When a release fails partway

A release is a transaction you retry, not a state you resume. There is no public call that finishes a half-made release, so both `create()` and `createPreview()` undo what they already did before the error reaches you:

- a tag they created is deleted,
- every branch they moved is reset to the commit it was on,
- a local `main` that `create()` made for the Release is deleted again,
- the Project is left checked out on `draft`.

A failed push unwinds too, so a release is never left made-but-unpublished. Retry the same call once the remote is reachable and it produces the release the failed attempt would have.

The push is atomic, so a rejected one landed nothing. What recovery cannot reach is a push the remote applied while its answer was lost, for example to a dropped connection. `core.releases.list()` reads local tags, so compare against the remote when a push failed on the network.

Recovery itself is best effort: a step that fails is logged at `warn` and the error you get is still the one that caused the failure, never one raised while undoing it. If those warnings appear, the Project needs a manual `git reset`.

## Reading releases

`core.releases.list()` returns the Releases and preview Releases of a Project, newest first. Each item carries the `version`, its `type` (`release` or `preview`), the `datetime`, the `author` who made it, the `bump` it carried, and the `tagId` addressing it in git.

```typescript
const { list, total } = await core.releases.list({ projectId: project.id });
// list[0] -> {
//   version: '1.1.0',
//   type: 'release',
//   datetime: '...',
//   tagId: '...',
//   author: { name: 'Ada Lovelace', email: 'ada@example.com' },
//   bump: 'minor',
// }
```

Two of those read off the git tag rather than out of the Project:

- `author` is who ran the Release, taken from the commit its tag points at.
- `bump` is what this Release moved in the version against the full Release before it, and for a Project's first Release against the version `core.projects.create()` writes. A preview carries the bump of the Release it targets, so `1.1.0-preview.3` after `1.0.0` is `minor`.
  - It is `null` only where a Release targets the version it is read against: after a full Release of the same version, or for a first Release or preview at `0.0.1`. Core makes neither, because every Release and preview it makes targets a later version than the one it is read against.

The call reads the Project's git tags and nothing else, so listing costs the same whatever the Releases changed. What one of them changed is [`changes()`](#what-one-release-changed).

Underneath, Releases, previews and Core upgrades are git tags, read through `core.git.tags`:

```typescript
const { list } = await core.git.tags.list({
  path: core.util.pathTo.project(project.id),
});
```

Each `GitTag` carries an `id`, an `author`, a `datetime`, the `commitHash` it points at, and a discriminated `message`:

- `{ type: 'release', version }`
- `{ type: 'preview', version }`
- `{ type: 'upgrade', coreVersion }` (created by the Project upgrade flow, not by `core.releases`)

`core.git.tags` also exposes `read({ ... })` and `count({ ... })`.

## The Release a change was first included in

Every commit an Entry's history returns names the first Release that included it, so an app can say which changes are published and in which Release:

```typescript
const history = await core.entries.history({
  projectId: project.id,
  collectionId: collection.id,
  id: entry.id,
});
// history[0].release -> null, no Release holds that change yet
// history[1].release -> { tagId: '...', version: '1.1.0', datetime: '...' }
```

A Release commits `project.json` alone and tags that commit, so the Release of a change is not on the change's own commit. Core answers it from git's ancestry:

- The Release named is the oldest one whose commit descends from the change. Sorting by date would answer differently, because a change another working copy made before a Release reaches this one only after it, and still belongs to the next Release.
- `release` is null while no Release holds the change, which is every change made since the last one.
- A preview Release tags a snapshot of `draft` rather than released content, so it never names a change. Full Releases alone do.
- `tagId` and `version` address the same Release `core.releases.list()` returns, so the two join.
- Core reads local tags and local history. A Release another working copy made counts once something fetched, such as `synchronize()`.
- A Collection update that rewrote the Entry is one of its changes and names a Release like any other, see [`schema-changes.md`](./schema-changes.md).

## What one Release changed

`core.releases.changes()` reports what one Release or preview Release changed, in the `ReleaseDiff` shape, which is what `prepare()` answers without the `destinationIssues` beside it, so one piece of code renders a past Release and the next one:

```typescript
const { list } = await core.releases.list({ projectId: project.id });
// list is newest first, and empty before the Project's first Release or preview
const changes = await core.releases.changes({
  projectId: project.id,
  tagId: list[0].tagId,
});
// changes.currentVersion -> '1.0.0', the version it was built on
// changes.nextVersion    -> '1.1.0', its own version
// changes.bump           -> 'minor', the bump list() gives for it
// changes.project        -> the Project as that Release holds it
// changes.entryChanges   -> every Entry it added, deleted or modified
```

| The Release asked for | Compares against |
| --- | --- |
| a Release | the full Release it built on |
| a preview Release | the last full Release before it |
| either, with no full Release before it | the commit `core.projects.create()` made |

The Release it was built on is the newest full Release whose version is below the version it targets, so a preview and the Release it targets answer the same side. Only the Release asked for is worked out, and only the two commits it compares are read.

The call reads local tags and local commits, so it holds on a clone and on a working copy a synchronization brought another computer's Release into. It throws:

- `NotFound` for a tag that is no Release of the Project.
- `PreconditionFailed` when the side it compares against is not in this copy. A copy whose history is truncated, as a provisioned copy's is, holds each Release tag without the history between them, so a Release or preview Release with no full Release before it cannot be read there. Clone the Project to read it.

### A Release an older Core made

A Release keeps the file shapes the Core that made it wrote. They are migrated in memory before they are read, as in any read from history, and an object whose file this Core cannot read even then is still reported from the Release's own tree:

- An object the tree holds is present, so none is reported as added or deleted because its file's shape moved since. Nor is one whose file git cannot hand over there at all, which a damaged object store leaves behind.
- `unreadable` names every object the diff could not compare, each by its `objectType` and its id. `prepare()` names those the last Release holds, and `changes()` those of either side it compared.
- An object both sides hold with the same bytes is none of them. Its file says itself that nothing moved inside it, so such a Release is no major either. A Release of a Project that still holds that object is refused all the same, see [The check before a Release](#the-check-before-a-release).
- An Entry carries one change inside itself, that its Values moved. Where both sides are readable, its Values are compared. Where either side is not, its whole file is, so a Release that only rewrote such a file's shape is reported as `modified` too. No Entry is ever in `unreadable`.
- For a Collection, a Component, an Asset, a website or a Contract, which part changed cannot be read, so such a Release reports that the object is there and no change inside it.

## Versioning

The Project's `version` field follows [Semantic Versioning](https://semver.org/) and is the value a release writes. `main` holds the released version. `draft` tracks it after a full release and carries pre-release versions (`-preview.N`) in between.

## See also

- [`git-and-sync.md`](./git-and-sync.md) - the `main` / `draft` branch model and tags
- [`schema-changes.md`](./schema-changes.md) - how the field-definition changes a release reports actually transform content
- [`destinations.md`](./destinations.md#asking-what-a-website-cannot-take) - what a website cannot take, which every Release is checked against
- [`concepts.md`](./concepts.md) - Releases in the overall data model
