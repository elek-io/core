---
'@elek-io/core': minor
---

**A patch of Core changes the shape of no file it stores, and Core's own suite now holds that rule.** `docs/schema-changes.md` states it, and no check held it before this release. Core carries a committed copy of the shape of every file it stores, and the suite compares each shape with that copy on every change. A difference passes only where a minor or a major release carries it. The `elek.contract.json` a theme holds is in the comparison too.

- `core.util.pathTo` carries three more members, each taking a root of its own in place of the data directory: `projectFileIn(folder)`, the `project.json` of a clone or a provisioned copy, `themeContractFileIn(folder)`, the `elek.contract.json` in a theme's repository, and `copiedAssetsFileIn(astroRoot, alias)`, the record of the Assets one build copied.
- The three sit on `core.util.pathTo` alone, and no entry point exports them as names of their own.
- Every path Core builds is the path it built before, and beside those three members this change alters no call, no type and no stored file.
