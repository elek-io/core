---
'@elek-io/core': minor
---

**An Asset keeps the name it was given and carries a slug of its own beside it.** `core.assets.create()` and `core.assets.update()` take a required `slug` and store `name` as it was typed, trimmed at its ends. A Core before this release ran `name` through its slugifier, so `"My Logo"` was stored as `"my-logo"`, and `"写真"` became an empty name that failed the file's own schema.

```typescript
const asset = await core.assets.create({
  projectId: project.id,
  filePath: Path.resolve('./logo.png'),
  name: 'My Logo',
  slug: 'my-logo',
  description: 'The company logo',
});
```

What the slug is and what it does:

- 1 to 128 chars, lowercase with hyphens, no reserved values, and unique within the Project. Core never derives one from the name, so suggest one in your own interface as you do for a Collection or a Component.
- `create()`, and an `update()` that changes it, throw `Conflict` naming every Asset that holds it by id, with those ids on the `cause`. Neither message carries the slug, which is made from what a User typed.
- It names the Asset's file where the Asset leaves the Project: `<slug>.<extension>` in a site `elekAssetsLoader` builds and in a `separate` export. Inside the Project the binary keeps `lfs/<id>.<extension>`.
- A changed slug moves the address of the file a site serves at the next build, as a renamed Entry slug moves its page, and counts as a `metadataChanged` patch in a Release's diff.
- `core.projects.synchronize()` refuses a merged tree holding two Assets under one slug, with `Conflict` carrying `{ objectType: 'asset', ids }`, as it does for two Collections or two Components.

**An older Project has to add the key to every `assets/<id>.json` by hand.** There is no migration. The older Core had slugified the name, so copy `name` into `slug`:

```diff
   "name": "my-logo",
+  "slug": "my-logo",
   "description": "The company logo",
```

Two Assets that were left under one name need two different slugs, because a slug is unique within the Project. A name that is a reserved slug, such as `settings`, or longer than 128 chars is no slug either, so pick another one for that Asset.

Until the key is there the Asset is one Core cannot read: `assets.list()` answers it in `unreadable` and leaves it out of `list`, `assets.read()` throws `Internal`, and `projects.upgrade()` refuses the whole Project with `BadRequest`. A sync and a site build refuse as they do for any file Core cannot read, see `docs/git-and-sync.md`.

**A write that claims a slug is refused meanwhile**, with `PreconditionFailed` and the reason `unreadable_objects`, naming each Asset that does not read. That is `assets.create()` and an `assets.update()` that changes the slug, because Core cannot keep a slug free that it cannot read. An `update()` that keeps the Asset under its own slug still goes through, so the Project stays editable while the repair waits.

A running Core sees the repaired file at once, because it keeps no content of a file that did not read. Commit the edit, through `core.git` for one, because a sync refuses uncommitted changes. A read at a `commitHash` an older Core wrote keeps failing afterward, because the Project's history still holds the file without the key.

See `docs/asset-management.md`.
