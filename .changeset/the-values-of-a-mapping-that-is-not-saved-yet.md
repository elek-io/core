---
'@elek-io/core': minor
---

**The Values of a Mapping an editor has not saved yet.** `core.destinations.values()` takes a `mapping` and reads it in place of the one the website has saved, for the Values and for which Entries the website takes. Nothing of it is saved, so an app shows a real Value from the Project's own Entries while the editor is still picking fields.

```typescript
const values = await core.destinations.values({
  projectId: project.id,
  id: website.id,
  contractCollectionId: contractCarsId,
  entryId: entry.id,
  mapping: edited,
});
```

- Without a `mapping` the saved one is read, as before. A `mapping` keyed by a Collection or field the Contract does not hold throws `BadRequest`, the way `checkMapping()` refuses one.
- `addressCredential()` answers which part of a git address Core calls a credential, from both entry points. It is the part Core's own refusal goes by, so a field masking a credential hides exactly that one.
- An address Core refuses because it carries a credential now carries the reason `address_carries_credential`, which tells it from an address that holds no theme Core can read. No refusal of an unsafe address repeats the address.
- Core's browser entry now exports the types of what a website cannot take, of a kept theme version and of a Release's preparation, which an app in a renderer branches on.
- See [`destinations.md`](https://github.com/elek-io/core/blob/main/docs/destinations.md#checking-a-mapping-before-it-is-saved-and-the-values-it-fills) and [`git-and-sync.md`](https://github.com/elek-io/core/blob/main/docs/git-and-sync.md#which-part-of-an-address-is-a-credential).
