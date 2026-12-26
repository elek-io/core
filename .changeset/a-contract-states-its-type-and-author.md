---
'@elek-io/core': minor
---

**A Contract states which type of Destination its theme is, who made the theme and what it is for.** `core.contracts.export()` takes a `destinationType`, an `author` with an email address, a link or both, and a `description` of one text per language. A website takes the type its theme's Contract states, so `core.destinations.create()` names none.

```typescript
const contract = await core.contracts.export({
  projectId: project.id,
  name: '@acme/dealer-site',
  version: '1.0.0',
  destinationType: 'website',
  author: {
    name: 'Agentur Pagelkau',
    email: 'hallo@pagelkau.example',
    url: 'https://pagelkau.example',
  },
  description: { en: 'A site for car dealers', de: 'Eine Haendlerseite' },
});
```

- Every one of the three keys is required. `destinationType` names a type and takes no `null`, while `author` and `description` take one, which says the theme states none. An `author` or a `description` left out of `export()` is written as `null`, and Core takes neither from a `package.json`.
- Core refuses an `email` that is no email address, a `url` that is no `http` or `https` address, and an author with neither of the two. Both are the theme's own claim and nothing about them is verified.
- `description` carries any set of languages, one included, as a Collection's and a Component's description do, with at most 512 characters per language. `{}` is refused, because `null` already says the theme states none. An import adds no language to a Project for it, because it is what the theme says about itself rather than content.
- The copy a Project keeps carries all three, so an app shows the type, the author and the description of a website without reading its theme again.
- The author, the description and the link are content the theme's author wrote, so none of them reaches a log file.
- `elek export:contract` takes `--destination-type`, `--author-name`, `--author-email`, `--author-url`, and `--description` with `--description-language`. A rerun keeps each value the file states, as it keeps `--name`, and a run with a text and a language sets that one language and keeps the others. The first run needs `--destination-type`. No option clears an author or a description: write `null` into the file, which a rerun keeps.
- The docs ask a theme's author for the address of the company rather than of a person, because every client Project keeps the Contract in its Git history.
- See [`destinations.md`](https://github.com/elek-io/core/blob/main/docs/destinations.md#a-contract).

**Breaking: every key that says which member of a closed set an object is reads `type` or `<noun>Type`, and never `kind`.**

- `destinationKindSchema` and `DestinationKind` are `destinationTypeSchema` and `DestinationType`. An application that imports either name imports the new one.
- A Destination's `kind` is `destinationType`, and the `kind` of a Contract's `origin` is `type`, as in `origin: { type: 'git', url }`. An application that reads `destination.kind` or `origin.kind` reads the new key.
- The reference issues of an Entry write branch on `issue` rather than on `kind`, as every other issue of Core does, and `refKind` is `refType`. An application that reads the `cause` when `core.entries.create()` or `core.entries.update()` refuses a reference reads the new keys.
- `DanglingReference.targetKind` is `targetType`. An application that reads the `cause` when a synchronization refuses a dangling reference reads the new key.
- `core.destinations.create()` takes no `kind` at all, because the Contract states the type.
- `core.contracts.update()` takes `origin: { type: 'git', url }`.

**Breaking: a Contract or a Contract copy written before these three keys does not read, and there is no migration.**

- A theme's `elek.contract.json` that states no `destinationType` is refused with `BadRequest`, so `core.contracts.readFromTheme()`, `core.contracts.import()`, adding a website from that theme, moving its address and a site's `defineElekConfig()` all stop.
- A `contracts/{contractId}/{version}.json` copy or a `destinations/{destinationId}/destination.json` written before them does not read either, so `core.projects.upgrade()` refuses with `Conflict`, naming each such Contract and Destination by id and changing nothing.
- **The hand step.** In every `contracts/{contractId}/{version}.json` of the Project, add `"destinationType": "website"` to the Contract inside the copy, with `"author": null` and `"description": null` for the ones the theme states none of. In every `destinations/{destinationId}/destination.json`, rename `"kind"` to `"destinationType"`, and in every `contracts/{contractId}/contract.json` rename the `"kind"` of `"origin"` to `"type"`. A Project that a Core older than 0.32.0 wrote also needs the hand steps Core 0.32.0 names for `holdsOneEntry` and for the default per language, in its `collection.json` and `component.json` files and in the same copies. Make every edit in one pass and commit once, then upgrade the Project with `core.projects.upgrade()`.
- **For a theme**, add `"destinationType": "website"`, `"author": null` and `"description": null` by hand to the `elek.contract.json` of every version it tagged, at the commit its tag names, because each copy a Project keeps carries `null` for both. Commit each file and tag its version again. Push each tag to the theme's address with `git push --force <address> v<version>`, because Core reads the tag there and an ordinary push refuses to replace a tag the address already holds. Adding a website reads the version it takes, and moving a theme to another address compares each version a Project keeps a copy of against that copy. Do not export a version again for this. `elek export:contract` writes the Collections and Components the Project holds now, which can differ from those of the copy, and a move then refuses that version. A version that a Core older than 0.32.0 exported also needs `"coreVersion": "0.32.0"` at its top and the hand steps Core 0.32.0 names, in the same file. State an author and a description in the next version you export.
