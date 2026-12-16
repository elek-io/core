---
'@elek-io/core': minor
---

**A Core opens a Project only with its own major and minor.** An older Core used to read a Project a newer one saved and drop at the next save everything it did not know, committing that. Now `project.json` carries the one Core version a Project has. While its major and minor do not match the installed Core, whichever patch is newer, Core refuses to read, save or delete anything in that Project, apart from the calls below and the upgrade itself.

- `VersionSkew` carries the reason `older_core_version` or `newer_core_version`, so an app says either "upgrade this Project" or "update elek.io".
- `core.projects.list()` answers such a Project in `unreadable` with that reason, its `name` and its `remoteOriginUrl`, so an app names the Project and can delete it. `core.projects.listOutdated()` answers every Project of an older major or minor.
- `core.projects.delete()` keeps its own guards and removes a Project that does not open, and `core.projects.getChanges()`, which those guards ask, reads git alone. `core.projects.branches.switch({ branch: 'draft' })` runs on a Project of an older major or minor too, with no options at all, because it commits nothing and discards nothing and `draft` is the branch an upgrade needs.
- `core.projects.clone()` keeps a Project of an older major or minor and refuses one of a newer, leaving nothing on this computer. `core.projects.synchronize()` reads the remote's own `project.json` before it integrates anything, so a sync no longer pushes back less than a teammate shared.
- A read-only Core and a provisioned copy read a Project of an older major or minor too, because neither writes into it.

**An upgrade reads every file first and writes almost nothing.** `core.projects.upgrade()` reads every file of the Project with the installed schemas and changes nothing while one does not read. With a remote it takes in what teammates shared before it writes, refusing a remote a newer Core wrote, and then writes `project.json` and the files a migration changes and no other file, so a teammate's edit of any other file meets no conflict. A teammate's upgrade that comes in this way is the upgrade, so it writes nothing of its own. It shares the result in the same step, and a rule of the sync that breaks keeps the upgraded Project without sharing it and says so.

**Breaking: only `project.json` carries a Core version.** Every other file and every object Core answers loses `coreVersion`, which no reader could keep right. A read of a file at a commit migrates from the version that commit's `project.json` names.

```typescript
const { list, unreadable } = await core.projects.list({ limit: 0 });

for (const project of unreadable) {
  // "a newer elek.io saved this" or "this Project needs an upgrade"
  console.log(project.name, project.reason, project.remoteOriginUrl);
}
```

An application that read `coreVersion` off an Asset, a Collection, a Component, an Entry, a Contract or a Destination reads it off the Project instead. `core.entries.migrate()`, and the same method of the Asset, Collection, Component, Contract and Destination services, takes that version as its first argument, and `core.references.readEntryFileMigrating()` takes the Project's id before the file path.

**Breaking: a Contract carries one Core version at its top.** `core.contracts.export()` writes the version of the Core that exported it into `elek.contract.json`, and the Collections and Components inside a Contract carry none. Wherever Core reads a published Contract, it refuses one a newer major or minor exported, and one that names no version at all, as every Contract exported before this release does, with the step that writes one: export it again with `elek export:contract`, commit it and tag that version again. The copy a Project keeps carries no version and follows the Project's own `project.json`.
