---
'@elek-io/core': minor
---

**A version is a string `semver` reads and writes back unchanged**, so every version Core keeps can be compared and ordered, and two versions that compare equal are the same string. Build metadata is what that leaves out, such as `1.0.0+build.1`, which `semver` drops when it reads a version and ignores when it orders one. A `v` prefix and surrounding space are left out the same way.

Core took such a version before and refuses it now, wherever it reads one:

- The `coreVersion` every file carries, and the version of a Project.
- The version of a Release and of a preview release.
- The Contract of a theme, the version a website uses and the one waiting beside it.
- The version a report carries and the host version a log line carries.
- The content ref the local API and `elek provision` take, where it is a version rather than a channel.

**A theme's tag names one of its versions exactly when it is `v` and such a version**, such as `v1.2.0` or `v2.0.0-beta.1`. `V1.2.0` and `v1.0.0+build.1` name none, so a theme whose only tags are those has tagged no version. See `docs/destinations.md`.
