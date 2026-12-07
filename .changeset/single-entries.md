---
'@elek-io/core': minor
---

**A Collection can be limited to one Entry, a Single Entry, which is where one-off content such as contact details or the logo belongs.** Pass `isSingleEntry: true` to `core.collections.create()`. Left out, the Collection holds a list. Every `collection.json` a Core before this release wrote needs `"isSingleEntry": false` added by hand, or reading it throws.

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
