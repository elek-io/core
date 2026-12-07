# Migration and history reading flow

This document describes how Projects are upgraded to a new Core version and how objects are read from git history.

## Migration chain

Every service (Asset, Collection, Component, Contract, Destination, Entry, Project) has a `migrate()` method that transforms a potentially outdated JSON file into the current schema. The migration follows three stages:

1. **Loose parse** - validate with `migrateXSchema` (relaxed schema that accepts any `coreVersion`)
2. **Apply migration chain** - walk through registered `Migration` steps from the file's `coreVersion` to the target version
3. **Strict parse** - validate the result with the current `xFileSchema`

### `applyMigrations(data, migrations, targetVersion)`

The shared helper in `src/service/migrations/applyMigrations.ts` drives the chain:

```
Input data (structuredClone'd to prevent mutation)
  |
  v
Is data.coreVersion === targetVersion? --yes--> return data
  |
  no
  v
Is data.coreVersion newer than targetVersion (semver)? --yes--> throw VersionSkew
  |
  no
  v
Find migration where migration.from === data.coreVersion
  |
  +--> Found: run migration, stamp coreVersion = migration.to, loop back
  |
  +--> Not found: stamp coreVersion = targetVersion, return (backward-compatible gap)
```

- Migrations are exact version matches (`from: '1.0.0'`), not semver ranges
- Each `Migration.run()` is a pure function - it must not mutate input or set `coreVersion`
- `applyMigrations` stamps `coreVersion` after each step
- If no migration exists for an older version gap, the data is assumed backward-compatible
- Data written by a Core newer than the installed one throws a `CoreError` of type `VersionSkew` naming both versions. It is never silently down-stamped. The comparison uses semver, so build metadata is ignored and a stable version counts as newer than its own pre-releases.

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

A Contract's `<version>.json` copies are no object files and carry no `coreVersion`, so `contractMigrations.ts` is about `contract.json` alone. The Collections and Components a copy holds are the theme's rather than the Project's.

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

`ProjectService.upgrade()` orchestrates upgrading an entire Project and all its objects to the current Core version.

```
upgrade({ id, force? })
  |
  v
Switch to 'draft' branch (if not already on it)
  |
  v
Read project.json (unsafe read, no strict validation)
  |
  v
Version checks:
  - Project coreVersion > Core version? --> Error (client needs update)
  - Project coreVersion === Core version and !force? --> Error (already up to date)
  |
  v
List all Asset, Component, Collection, Contract and Destination references
  (a Project written before the contracts and destinations folders existed has
  neither, which lists as none)
  |
  v
Create upgrade branch: upgrade/core-{from}-to-{to}
  |
  v
  +-- Upgrade all Assets (sequential)
  |     For each: unsafeRead -> service.migrate() -> service.update()
  |
  +-- Upgrade all Components (sequential)
  |     For each: unsafeRead -> service.migrate() -> service.update()
  |
  +-- Upgrade all Collections (sequential)
  |     For each: unsafeRead -> service.migrate() -> service.update()
  |
  +-- Upgrade all Entries (sequential per Collection)
  |     For each: unsafeRead -> service.migrate() -> service.update()
  |
  +-- Upgrade all Contracts, then all Destinations (sequential)
  |     For each: unsafeRead -> migrateContractFile() or
  |     migrateDestinationFile() -> write the file and commit
  |     Neither service takes a whole file through update(), so the migrated
  |     file is written the way the Project file below is. The upgrade calls
  |     the two functions rather than the services, which Core builds after
  |     the Project service, because an import creates its Project with it
  |
  v
Migrate the Project file itself
  |
  v
Switch back to 'draft' branch
  |
  v
Squash-merge upgrade branch into 'draft'
  |
  v
Commit with method: 'upgrade'
  |
  v
Create git tag with upgrade metadata
  |
  v
Delete upgrade branch
  |
  v
Done (logged with previous + migrated state)
```

### Rollback on failure

If any step inside the `try` block fails:

1. Switch back to the `draft` branch
2. Force-delete the upgrade branch
3. Re-throw the error

The `draft` branch remains unchanged since all upgrade work happened on the temporary upgrade branch.

## Reading from Git history

When `read()` is called with a `commitHash`, the service retrieves the file content at that specific commit and runs it through the migration chain. This ensures historical data is always returned in the current schema shape.

### Project history read

```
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

```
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

### Deferred: migrate-on-read for normal reads

Normal (non-history) reads parse strictly and do not migrate. A read-only Core (CI provisioning) can therefore fail on an older Project whose file shape changed, because the upgrade flow is unavailable there.

The intended fix is generalizing the `readEntryFileMigrating` pattern (`src/service/ReferenceService.ts`) to the normal read paths of the entity services, gated on read-only mode:

1. Read strictly first.
2. On a `ZodError`, fall back to an unsafe read plus an in-memory `migrate()`, never writing.

This is deliberately deferred until the first real migration lands. Every migration array is empty, so the fallback could never produce a different outcome than the strict read and would be untestable dead code. Whoever ships the first migration should implement it in the same change.

## See also

- [`releases.md`](../docs/releases.md) - the related `upgrade` tag and versioned snapshots
- [`schema-changes.md`](../docs/schema-changes.md) - a separate mechanism: editing field definitions cascades into existing content
- [`storage-layout.md`](../docs/storage-layout.md) - the `coreVersion` stamp on each file that drives migrations
- [`git-and-sync.md`](../docs/git-and-sync.md) - the branches and history reads this builds on
- [`error-handling.md`](../docs/error-handling.md) - `UpgradeFailed` and the other error types
