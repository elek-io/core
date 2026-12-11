---
'@elek-io/core': minor
---

**A Collection or Component slug claim is refused while Core cannot read an object of that kind.** `core.collections.create()`, `core.components.create()` and an `update()` that changes the slug throw `PreconditionFailed` with the reason `unreadable_objects`, naming each Collection, or each Component, the Project holds and Core cannot read. A slug can only be kept free against the objects Core reads, so a write before this release could take the slug a file nobody can read carries. `core.assets.create()` and `core.assets.update()` already refused that way.

```typescript
const refused = await core.collections
  .create({
    projectId: project.id,
    icon: 'home',
    name: { singular: { en: 'Car' }, plural: { en: 'Cars' } },
    slug: { singular: 'car', plural: 'cars' },
    description: { en: 'Our cars' },
    entryTitleFieldDefinitionId: titleId,
    fieldDefinitions: [titleFieldDefinition],
  })
  .catch((error: unknown) => error);
// PreconditionFailed, reason 'unreadable_objects'. Its cause holds each
// Collection the way collections.list() answers it in unreadable
```

- A write that keeps an object under its own slug claims none, so it goes through while the repair waits, and so does every read, list and delete. The Project stays open to repair.
- An object of one kind never refuses a write of the other kind, because a slug is unique per kind and each kind has a map of its own.
- Once the file reads again the next claim goes through, without restarting Core.

**A taken slug names every object that holds it.** `Conflict` names every Collection, Component or Asset that holds the slug, by id, with those ids on the `cause`. For a Collection and a Component it named the first holder only and carried no `cause`. More than one holder comes from a writer outside Core, such as a merge. No message carries the slug, which is made from a name a User typed.

**A create from a theme refuses the same way, before it writes anything.** `core.destinations.createCollection()` claims a Collection slug, and the slug of every Component the theme's fields need it to write, so one refusal names the Collections of the Project that do not read and, where it writes a Component, the Components too. `core.destinations.createFieldDefinition()` claims only the slug of a Component it writes, so it names the Components.

**A running Core sees an object another writer added at its next slug index rebuild**, rather than at its next slug claim, because a claim reads the map it has. `core.projects.synchronize()` refuses a merged tree holding two objects under one slug.

See `docs/storage-layout.md` and `docs/destinations.md`.
