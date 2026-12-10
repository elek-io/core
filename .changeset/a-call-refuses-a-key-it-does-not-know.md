---
'@elek-io/core': minor
---

**A call refuses a key it does not know, naming it, rather than dropping it.** A call's props are a closed set now, on every surface but the two named below, so a misspelled key fails with `BadRequest` instead of making Core do something else than you asked. `read({ commitHsh })` used to answer the Entry as it is now, and `check({ isWaitingVerison: true })` used to check the version in use. One refusal names every key the call does not know, beside everything else that is wrong with the props, and the `ZodError` on the `cause` carries them in `keys`.

**What to change in your code.** A call that passes a whole object it read is refused, because a Project, an Asset, a Collection, a Component and an Entry each carry `objectType`, `coreVersion`, `created` and `updated`, which no call takes. Pass the keys the call names:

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

Reading a file is not a call, so this changes nothing about a Project an older Core wrote: it still reads and still upgrades. Two surfaces parse no props and still take a key they do not know: `core.git`, its options objects included, and `core.references.findEntriesReferencing()`. `docs/error-handling.md` says what each one does with such a key.
