---
'@elek-io/core': minor
---

**A build reads the content its ref names, or refuses.** Provisioning no longer reads another application's working copy for a Release, and no longer falls back onto the copy in the data directory when it cannot reach the remote, so a deploy cannot publish unreleased or older content without anyone noticing.

- A copy no provisioning marker names, such as the one elek.io Desktop keeps, is read as it is for `ref: 'draft'` only. Every other ref throws `PreconditionFailed` naming the Project, the ref and the ways out: `ELEK_IO_CHANNEL=draft` for the drafts, or `ref: 'draft'` while that variable names no other channel, or another `ELEK_IO_DATA_DIR` for the ref that was asked for.
- A fetch that fails on an existing copy throws `PreconditionFailed` with git's failure as its `cause`, instead of building that copy behind a warning. For `release`, `preview` and a version the message names pinning the exact version the copy already holds as the way to build without the network. For `draft` it says there is none, because provisioning fetches the drafts on every run.
- `Unauthorized` still passes through unchanged, and an exact version the copy already holds still skips the remote entirely.
- A failure after the fetch, such as a checkout that cannot move the copy onto the ref, stops with its own error rather than reading the copy as it stands.
- Every Astro loader refuses a copy no provisioning marker names while `ELEK_IO_CHANNEL` asks for `release` or `preview`, for a Project declared without a `remoteUrl` as well. An unset variable and `draft` read the copy as it is, so `astro dev` still shows the live drafts of a Project the loaders read on their own. Where `elek()` provisions the Project, those drafts need `ELEK_IO_CHANNEL=draft` or `ref: 'draft'`, because the default `release` refuses that copy.
- A Project declared with a `ref` and no `remoteUrl` fails the config where it is declared, naming the alias. Only `elek()` reads the ref, and it provisions from the remote.

**Breaking:** `ProvisionSource` loses `local-fallback` and `ProvisionResult` loses `warning`, which nothing can set any more.

```typescript
const { project, source } = await core.projects.provision({
  id: '<project-id>',
  url: 'https://github.com/acme/website-content.git',
});
```

An application that read `warning` to show the fallback drops that branch, and one that matched `'local-fallback'` catches the `PreconditionFailed` instead.
