# Reference integrity internals

How Core stops a reference from pointing at content that is gone. For the consumer facing model, the `Conflict` contract and what a blocked delete answers with, see [`../docs/references.md`](../docs/references.md).

## The three gates

[`ReferenceService`](../src/service/ReferenceService.ts) owns all three, so the entity services depend on one place through their constructor rather than each carrying its own walk.

| Gate | Direction | Runs on | Method |
| --- | --- | --- | --- |
| Delete protection | reverse, per target | delete | `findEntriesReferencing` |
| Write validation | forward, per Entry | create and update | `validateValueReferences` |
| Sync integrity | forward, whole tree | synchronize | `findDanglingReferences` |

## A rule that holds for one write holds after a sync

Git merges files one by one, so a rule Core checks when one object is written cannot see another editor's write. So the rule is checked again on the merged state, after the rebase and before the push, and a sync that would break it refuses with `Conflict` naming what breaks it. The editor resolves it on their machine, where the integrated commits stay.

| Rule a write keeps | Checked again on sync by |
| --- | --- |
| Every file parses against its schema | `ProjectService.readMerged`, through the lists |
| A reference points at something that is there | `findDanglingReferences` |
| A Collection that holds one Entry holds no second one | `ProjectService.assertWriteRulesHold` |
| A unique Value has one holder per Collection and language | `ProjectService.assertWriteRulesHold`, through `detectUniqueValueCollisions` |
| A field's `ofComponents` names Components that are there | `ProjectService.assertWriteRulesHold` |
| No Components point at each other in a ring | `ProjectService.assertWriteRulesHold`, through `componentRingOf` |
| A Mapping row is keyed by a Collection and a field its Contract holds | `ProjectService.assertWriteRulesHold`, through `rowsNotOfContract` |
| A Collection's plural slug, a Component's slug, an Asset's slug and a Destination's name are unique | `ProjectService.assertWriteRulesHold` |

The files are read once, through the lists, and every rule after the first checks what they read. A rule added to a write gets its row here and its check on sync in the same change. A lookup by slug or name that meets two objects refuses with `Conflict` too, rather than picking one, because a sync is not the only way two can meet.

## No persisted reverse index

Detection scans the live working tree on every delete rather than reading a stored index.

An index would go stale the moment a pull or a rebase brings in Entries that never passed through a create or update call, and those are exactly the Entries the sync gate exists for. The cost is one read per existing Entry per delete, which scales poorly for a very large Project and is recorded as a limitation in [`../docs/features.md`](../docs/features.md).

Entry files an older Core wrote are read through `readEntryFileMigrating`, so a file brought in by a pull is upgraded through the migration chain instead of throwing.

## Deleting an Entry Core cannot read

A sync refuses while a file does not read, and an update reads the file it replaces, so a delete is the way through Core to clear an Entry Core cannot read. The delete gate reads every other Entry, so two such Entries would each block the other's delete.

So `findEntriesReferencing` skips every Entry it cannot read when the target is an Entry Core cannot read either. It still reads every Entry it can, so a readable Entry pointing at the target blocks as before.

| Rejected | Why |
| --- | --- |
| Skipping an Entry it cannot read on every delete | A delete of content Core reads would pass a reference nobody saw, and commit it. Only a sync names it, once the Entry holding it reads again |
| Keeping the gate and naming a repair by hand as the only way out | Two Entries Core cannot read would leave no way out through Core, which is how a Project is changed |

- The target counts as unreadable when the read `EntryService.read` makes fails, the one that puts it in a list's `unreadable`, so every Entry a sync names qualifies. A missing target does not.
- A skipped Entry still holds its references. Once it reads again, `findDanglingReferences` names each that points at a deleted Entry, so the sync still guards the push.
- An Asset or a Collection target never skips, so deleting one fails while an Entry it does not delete cannot be read.

## Two walkers, three gates

Direction and walker are separate axes. The table above gives the direction, and it does not decide the walker:

- `validateValueReferences` walks the value tree driven by `fieldDefinitions`, because it also enforces rules the other two have no use for, `ofAssetMimeTypes` and descent through the `ComponentResolver`.
- `findEntriesReferencing` and `findDanglingReferences` walk the same tree value-only, through `collectReferencesInValue`, to extract reference ids. They already share the mdast carrier `collectMdAstRefs`.

So the value-only walker serves a reverse gate and a forward one. Asking which Entries point at a doomed target and asking which of a reference's targets are gone both need the ids and nothing else, which is what makes the field definitions dispensable there.

It serves a third reader outside the gates, which is why it lives in [`valueReferences.ts`](../src/util/valueReferences.ts) rather than inside the service. The Assets loader of the Astro entry asks it which Assets the Entries a site reads reference, to copy those and no others.

- So a reference field, a Component item and a markdown node count for a build exactly as they count for the gates.
- The references themselves are not the same set. All three gates read the Values of Entry files, while a site on its own Contract reads the Values its Mapping fills.
- A Mapping fills a markdown field from a fixed Value as well, and no gate reads a Destination, so such an `assetReference` is one only a build counts.

`findEntriesReferencing` reports the first match per referring Entry, because one link is enough to block a delete. `findDanglingReferences` reports every one, because each broken reference is a separate thing to repair.

## Why the forward gate reads files directly

`validateValueReferences` calls `jsonFileService.read` rather than `assetService.read` or `entryService.read`:

- `AbstractService.validated` logs every `CoreError` before re-throwing. Ten references with one missing would emit a misleading `[NotFound] (Entry.read)` line at the service boundary for an expected validator outcome.
- The input UUIDs were already validated by the outer create or update schema, so a second Zod run has nothing left to catch.
- It avoids nesting `validated()` inside `validated()`.

The path-keyed cache on `JsonFileService` absorbs the duplicate read case, so one Asset referenced ten times is one disk hit plus nine cache reads.

## Invariants

- A self-reference never blocks. For an Entry target that Entry is skipped, for a Collection target every Entry inside it is, because the whole doomed set is going away and references between its Entries vanish cleanly.
- A field `defaultValue` is not a reference. It becomes one once it is stamped into an Entry, not before.
- The forward gate runs after the per-field Zod schema accepted the structural shape, as the first step inside the create and update callbacks. Tree shape and `ofCollections` are the schema's job and are not re-checked.

## See also

- [`../docs/references.md`](../docs/references.md) - the consumer facing model and the `Conflict` contract
- [`error-handling-internals.md`](./error-handling-internals.md) - how `validated()` logs and wraps a `CoreError`
- [`migration-and-history-flow.md`](./migration-and-history-flow.md) - the migration chain `readEntryFileMigrating` runs
- [`markdown-internals.md`](./markdown-internals.md) - the mdast carrier both walkers share
