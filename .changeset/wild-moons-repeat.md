---
'@elek-io/core': minor
---

**A Collection that holds one Entry carries `holdsOneEntry`, not `isSingleEntry`.** Core names the option after the words an app shows for it, so the Collection one-off content such as contact details or the logo lives in reads the same in Core, in an app and in a theme's Contract. Core gives such a Collection no name of its own any more, so every message about one says that it holds one Entry.

```typescript
const contactDetails = await core.collections.create({
  projectId: project.id,
  holdsOneEntry: true,
  // every other key unchanged
});
```

**Breaking:** nothing reads `isSingleEntry` any more, neither on a call nor in a file, and there is no migration.

- A `collection.json` carrying `isSingleEntry` does not read. `core.collections.read()` throws `Internal` naming `holdsOneEntry`, the key the file misses, and `core.collections.list()` answers the Collection in `unreadable` rather than in `list`. Nothing reads it as a Collection holding a list.
- A theme's `elek.contract.json` carrying `isSingleEntry` is refused with `BadRequest`, naming the file and the key, so `core.contracts.readFromTheme()` and adding a website from that theme both stop.
- **The hand step.** In every `collections/{collectionId}/collection.json` of the Project, and in each Collection of every Contract copy under `contracts/{contractId}/{version}.json`, rename the key `isSingleEntry` to `holdsOneEntry`, then commit. A theme renames it in its `elek.contract.json` and tags the version again.
- `Collection`, `CreateCollectionProps`, `UpdateCollectionProps`, the Collections of a `Contract`, the `CollectionChange` of a Release and the `Collection` schema of `GET /openapi.json` all carry `holdsOneEntry`. A generated API client has to be generated again.
