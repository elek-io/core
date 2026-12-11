---
'@elek-io/core': minor
---

**A Release names every object Core could not compare with the last Release, and goes out as a major while there are any.** A diff compared a file one side holds in a shape this Core cannot read by its content alone and added no bump for it, so a change inside such an object reached a site as a patch. Those objects are now named in `unreadable`, and that makes the Release a major.

```typescript
const prepared = await core.releases.prepare({ projectId: project.id });
prepared.unreadable; // [{ objectType: 'collection', id, type: 'BadRequest', message }]
prepared.bump; // 'major' while it has items
```

- `ReleaseDiff` gains `unreadable: UnreadableProjectObject[]`, empty when every object read. An object literal typed as one needs the key. `prepare()` and `changes()` both answer it, so a past Release says what it could not compare too.
- `UnreadableProjectObject` is new: the `id`, `type`, `reason` and `message` every list answers an unreadable object with, the `objectType` beside them, and the `collectionId` of an Entry or the `version` of a Contract copy. A synchronization refused over files Core cannot read carries the same shape on its `cause`.
- `prepare()`, `create()` and `createPreview()` throw `PreconditionFailed` with the reason `unreadable_objects` while the content to release holds an object this Core cannot read, naming each one and what to do with it. A Release may carry no object the Core that cuts it could not read, not even one the last Release carries with the same bytes. `unreadable` leaves that one out, because no later Release can repair the file the last one carries, so the major names a change inside an object alone.
- An object whose file holds a newer `coreVersion` than this Core, such as one a newer Core created, is one of those objects, with `VersionSkew` as its `type`. Nothing in it is broken, so the refusal names the dependency update for it rather than a repair. A Project that holds such a file releases nothing until the `@elek-io/core` dependency is at least the version the item names, or the object is gone. The read of the working copy still answers such a file, so a site's build takes it.
- No Entry is ever in `unreadable`. An Entry's whole file says whether it changed, so a Release that only rewrote its shape is a `modified` Entry as before.
- A file git cannot hand over, which a damaged object store leaves behind, is one Core cannot read rather than an object added on the one side and deleted on the other. A Release no longer drops such an object.
