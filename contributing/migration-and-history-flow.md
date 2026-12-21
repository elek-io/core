# Migration and history reading flow

This document describes how Projects are upgraded to a new Core version and how objects are read from git history.

## Migration chain

Every service (Asset, Collection, Component, Contract, Destination, Entry, Project) has a `migrate()` method that transforms a potentially outdated JSON file into the current schema. The migration follows three stages:

1. **Loose parse** - validate with `migrateXSchema`, which asks for the file's id alone
2. **Apply migration chain** - walk through registered `Migration` steps from the Core version of the Project's own `project.json`
3. **Strict parse** - validate the result with the current `xFileSchema`

`project.json` is the only file carrying a Core version, so every `migrate()` but the Project's takes the version to migrate from as its first argument. Who reads which version is in [Which Core opens a Project](../docs/schema-changes.md#which-core-opens-a-project).

### `applyMigrations(data, migrations, fromVersion)`

The shared helper in `src/service/migrations/applyMigrations.ts` drives the chain:

```text
Input data (structuredClone'd to prevent mutation)
  |
  v
Is fromVersion of a newer major or minor than this Core? --yes--> throw VersionSkew
  |
  no
  v
Find migration where migration.from === fromVersion
  |
  +--> Found: run migration, take migration.to as the version, loop back
  |
  +--> Not found: return the data (backward-compatible gap)
```

- Migrations are exact version matches (`from: '1.0.0'`), not semver ranges
- Each `Migration.run()` is a pure function - it must not mutate input and writes no `coreVersion`, which no file but `project.json` carries
- If no migration exists for an older version gap, the data is assumed backward-compatible
- Data a Core of a newer major or minor wrote throws a `CoreError` of type `VersionSkew` naming both versions. It is never silently down-stamped. The patch is ignored, because a patch never changes the shape of a stored file

### Migration files

Each service has its own migration array under `src/service/migrations/`:

| File                       | Service            |
| -------------------------- | ------------------ |
| `assetMigrations.ts`       | AssetService       |
| `collectionMigrations.ts`  | CollectionService  |
| `componentMigrations.ts`   | ComponentService   |
| `contractMigrations.ts`    | ContractService    |
| `destinationMigrations.ts` | DestinationService |
| `entryMigrations.ts`       | EntryService       |
| `projectMigrations.ts`     | ProjectService     |

A Contract's `<version>.json` copies are no object files, so `contractMigrations.ts` is about `contract.json` alone. The Collections and Components a copy holds are the theme's rather than the Project's.

To add a migration, append a `Migration` object to the relevant array:

```typescript
// Example: src/service/migrations/projectMigrations.ts
export const projectMigrations: Migration[] = [
  {
    from: '1.0.0',
    to: '1.1.0',
    run: (data) => {
      // Transform data from 1.0.0 shape to 1.1.0 shape
      const { oldField, ...rest } = data;
      return { ...rest, newField: oldField };
    },
  },
];
```

## Project upgrade flow

`ProjectService.upgrade()` brings a Project to the installed Core's major and minor. What it does for the person running it is in [Upgrading a Project to this Core](../docs/schema-changes.md#upgrading-a-project-to-this-core).

```text
upgrade({ id, force? })
  |
  v
Refuse a provisioned copy and a Project off 'draft', then run every step
with the upgrade's own calls allowed on this Project and its branch
  |
  v
Read project.json loosely and compare its major and minor:
  - of a newer one? --> UpgradeFailed (the dependency needs the update)
  - the installed one and !force? --> UpgradeFailed (nothing to upgrade to)
  |
  v
Read every object file: unsafeRead -> migrate() from the Project's version
-> strict parse, with every copy of a Contract version read as it is
  |
  +--> One of them does not read? --> Conflict naming each, nothing changed
  |
  v
With a remote: list its refs, fetch, and read its own project.json
  |
  +--> Of a newer major or minor? --> VersionSkew, nothing integrated
  |
  +--> Rebase onto origin/draft, then read every object file again, because
  |    what came in is migrated from the version the remote's project.json
  |    carries
  |
  +--> One of them does not read? --> Conflict naming each, with draft reset
  |    to the commit the upgrade found it on, so nothing changed
  |
  +--> The integrated project.json holds the installed major and minor? -->
  |    The teammate's upgrade that came in is the upgrade, so nothing of its
  |    own is written and it goes on with the check below
  |
  v
Create upgrade branch: upgrade/core-{from}-to-{to}
  |
  +-- Write every file a migration changes, each the way a consumer writes
  |   it, so a Collection it changed cascades into its Entries. A file no
  |   migration changed is left alone, so a teammate's edit of it meets no
  |   conflict at the next sync
  |
  +-- Write project.json with the installed version
  |
  v
Switch back to 'draft', squash-merge the upgrade branch into it, commit with
method: 'upgrade', tag it and delete the branch
  |
  v
With a remote: check the result the way a sync does, then push
  |
  +--> A rule of the sync breaks? --> Conflict, and the tree keeps the
  |    upgrade without pushing it, as a sync keeps its own
  |
  v
Done (logged with the version it came from and the file count it wrote)
```

### Rollback on failure

If any step inside the `try` block fails:

1. Switch back to the `draft` branch
2. Force-delete the upgrade branch
3. Re-throw the error

Every write of the upgrade happens on the temporary upgrade branch, so that rollback leaves `draft` on its own last commit. With a remote, a failure after the rebase resets `draft` to the commit the upgrade found it on, so what the remote brought in is undone with it. That is what lets a refusal say that nothing was changed.

A refusal before the rebase writes nothing at all. One after the squash merge keeps the upgrade, which is what makes a broken rule of the sync something the editor fixes in the Project rather than something that undoes the upgrade.

## Reading from Git history

When `read()` is called with a `commitHash`, the service retrieves the file content at that specific commit and runs it through the migration chain. This ensures historical data is always returned in the current schema shape.

### Project history read

```text
read({ id, commitHash })
  |
  v
gitService.getFileContentAtCommit(projectPath, projectFilePath, commitHash)
  |
  v
JSON.parse(content)
  |
  v
this.migrate(parsedJson)
  |  Internally: loose parse -> applyMigrations -> strict parse
  |
  v
toProject(projectFile)  -- resolves remoteOriginUrl
  |
  v
Return Project
```

### Asset history read

Same pattern, with an additional step to retrieve the binary asset file:

```text
read({ projectId, id, commitHash })
  |
  v
Get asset JSON at commit -> JSON.parse -> migrate()
  |
  v
Get binary asset content at commit
  -> if it is an LFS pointer, resolve it to the real bytes from the local store
  -> write to temp path
  |
  v
toAsset(projectId, assetFile, commitHash)  -- uses temp path
  |
  v
Return Asset
```

Because Assets are tracked with Git LFS, the content at a commit is a pointer rather than the binary. Core resolves it to the real bytes from the local LFS store, which is always complete (see [`git-and-sync.md`](../docs/git-and-sync.md#git-lfs)), so historical reads work offline.

### Collection, Component, Entry and Destination history reads

Follow the same `getFileContentAtCommit -> JSON.parse -> migrate() -> toX()` pattern without additional file handling.

### Why migrate on history reads?

A file stored at commit `abc123` may have been written by Core v1.0.0 with a different schema shape. By running `migrate()`, the historical data is transformed through the migration chain to match the current schema, allowing callers to use a single consistent type regardless of when the data was written.

The version it is migrated from is the one the `project.json` of that same commit names, which `AbstractEntityService.readProjectVersionAtCommit` reads, because no other file carries a version of its own. The Project's own file keeps the version that commit holds, so a read of an earlier state never answers a version the Project did not have then.

### Deferred: migrate-on-read for normal reads

Normal (non-history) reads parse strictly and do not migrate. A read-only Core (CI provisioning) can therefore fail on an older Project whose file shape changed, because the upgrade flow is unavailable there. The guard lets it read such a Project, which is what makes that failure reachable at all.

The intended fix is generalizing the `readEntryFileMigrating` pattern (`src/service/ReferenceService.ts`) to the normal read paths of the entity services, gated on read-only mode:

1. Read strictly first.
2. On a shape mismatch, which arrives as a `CoreError` carrying the `ZodError` on its cause, fall back to an unsafe read plus an in-memory `migrate()`, never writing.

This is deliberately deferred until the first real migration lands. Every migration array is empty, so the fallback could never produce a different outcome than the strict read and would be untestable dead code. Whoever ships the first migration should implement it in the same change.

## See also

- [`releases.md`](../docs/releases.md) - the related `upgrade` tag and versioned snapshots
- [`schema-changes.md`](../docs/schema-changes.md) - a separate mechanism: editing field definitions cascades into existing content
- [`storage-layout.md`](../docs/storage-layout.md) - the `coreVersion` in `project.json` that drives migrations
- [`git-and-sync.md`](../docs/git-and-sync.md) - the branches and history reads this builds on
- [`error-handling.md`](../docs/error-handling.md) - `UpgradeFailed` and the other error types
