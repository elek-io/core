---
'@elek-io/core': minor
---

**One page leads from an empty Astro project to a site that builds.** `docs/getting-started.md` is a new page of the documentation, listed under "Start here", and a published subpath like every other one. It is the path a developer who has never used elek.io follows: the Astro project, the Project and its content in elek.io Desktop, the three files that connect the two, the site on their own machine, the first Release, and the build in a pipeline that reads the content with a token that can only read.

- Each step says what you see once it worked, and the page warns of what stops a build before you reach it, such as a Project that has no Release yet.
- Every detail stays in the reference pages the steps link, so the page itself is the sequence rather than another copy of `usage.md`, `provisioning.md`, `git-and-sync.md` and `releases.md`.
- elek.io Desktop pushes a Project over SSH and a pipeline reads it over HTTPS, so the page names both addresses of one repository and says where the read token belongs: in the pipeline's secret store, never in an address, a file or the build output.
- A reader on Windows finds every command and path of the page in their own shell.

The id of a Project is the name of its folder in the data directory, which is what `docs/usage.md` and `docs/provisioning.md` now say. Both named elek.io Desktop as the place that shows it, which it does not.

The suite builds the site from the page's own code blocks, so a change to the page that breaks the path fails the build rather than the reader.
