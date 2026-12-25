---
'@elek-io/core': patch
---

**Every path to a file Core stores is built in one place, and the suite refuses one built anywhere else**, naming the file and the line. So a stored file a contributor adds reaches the check that holds a patch to the shape of every stored file, whatever its schema is named, which is the case `elek.contract.json` is.

- `createPathTo` returns `projectFileIn`, `themeContractFileIn` and `copiedAssetsFileIn`, three builders that take a root of their own, because a clone of a Project, a theme repository and an Astro site each sit outside the data directory.
- The suite reads every `.json` path `createPathTo` builds, rather than the members whose name ends in `File`, so a member named any other way is judged too. A path that holds no stored file is named beside the list, which the record of the Assets a build copied is.

No exported name and no behavior change, and every path Core builds is the path it built before. The bundled declarations carry the three builders, which no entry point exports.
