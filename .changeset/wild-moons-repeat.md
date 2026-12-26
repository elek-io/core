---
'@elek-io/core': minor
---

**A Collection that holds one Entry carries `holdsOneEntry`, not `isSingleEntry`.** The key says how many Entries the Collection holds rather than naming a kind of Collection, because elek.io gives a Collection that holds one Entry no name of its own. Every message about one says that it holds one Entry, in place of Single Entry.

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
- **The hand step.** In every `collections/{collectionId}/collection.json` of the Project, and in each Collection of every Contract copy under `contracts/{contractId}/{version}.json`, rename the key `isSingleEntry` to `holdsOneEntry`. The default per language of a `text`, `textarea` or `markdown` field in this release asks for its own hand step in the same `collection.json` files and Contract copies, and in every `component.json`. The Destination type, the author and the description a Contract states in this release ask for their own hand step in the same Contract copies, in every `contract.json` and in every `destination.json`. Make every edit in one pass and commit once, then upgrade the Project with `core.projects.upgrade()`. For a theme, make every edit of a Collection or a Component in the Project you export its Contract from, rather than in its `elek.contract.json`. If you do not have that Project, make one with `elek import:contract` before you install this Core. After the upgrade, export the Contract again with `elek export:contract --destination-type website`, commit it and tag that version again.
- `Collection`, `CreateCollectionProps`, `UpdateCollectionProps`, the Collections of a `Contract`, the `CollectionChange` of a Release and the `Collection` schema of `GET /openapi.json` all carry `holdsOneEntry`. `elek generate:types` and `elek generate:client` read every Collection of the Project, so both stop until the key is renamed.
