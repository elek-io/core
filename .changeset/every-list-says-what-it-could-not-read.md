---
'@elek-io/core': minor
---

**Every `list()` says what it could not read, and nothing ships without it.** A list answered a file it could not read by leaving it out with a warning, so a site's build, an export and the check before a Release went on without it. Each list now answers it in `unreadable`, beside the page, by its id and the error reading it raised.

```typescript
const { list, unreadable } = await core.entries.list({
  projectId,
  collectionId,
  limit: 0,
});
unreadable; // [{ id, type: 'Internal', message }] for an Entry whose file does not parse
```

- `PaginatedList<T>` gains `unreadable: UnreadableObject[]`, empty when everything was read. An object literal typed as one needs the key. The local API and the generated API client answer it too.
- The lists of Assets, Collections, Components, Entries and Projects name the unreadable objects of their page.
- `core.projects.listOutdated()` answers in the same shape rather than an array, and names in `unreadable` every Project whose `project.json` it cannot read or migrate, so an app does not quietly leave one out of its upgrade offer. A Project a newer Core wrote stays out. The lists of Contracts and Destinations name every one, whichever page is asked for. `count()` does not change.
- A site's build, `elek export`, `elek generate:types`, `elek generate:client` and `elek website:update` stop with `PreconditionFailed` while anything they list cannot be read. An export reads every Asset, Component, Collection and Entry before it writes, so one stopped this way writes nothing. So do adding a website, and keeping a version of a theme the Project holds no copy of, while a Contract the Project keeps cannot be read. The new reason `unreadable_objects` names it, and the `cause` holds each item.
- `CoreErrorType` and `CoreErrorReason` are derived from the zod enums `coreErrorTypeSchema` and `coreErrorReasonSchema`, so a schema can describe an error.
