# Git and synchronization

Every elek.io Project is a git repository, and Core drives git directly for every change. This document covers the branch model, how commits are authored, and how to synchronize a Project with a remote.

For the data model, see [`concepts.md`](./concepts.md). For how history is read, see [`usage.md`](./usage.md#reading-from-history).

## Change a Project only through Core

A Project is a git repository you can read with any tool, but change only through Core. Git run by hand in a Project, another git client, or an editor writing its files is not supported, and Core does not guard against it. Repairing a file Core cannot read is an exception, see [A file Core cannot read](#a-file-core-cannot-read). What goes wrong otherwise:

- A commit Core did not make carries none of Core's trailers, so `history()` and the log of `core.git` skip it.
- Core checks references, unique fields and the field definitions on its own writes only, so a file changed by hand can hold content Core refuses or skips when it reads it.
- An upgrade migrates files from the shapes an earlier Core wrote, and knows no other.
- Core writes no identity into the Project's git config, so a commit made by hand is signed with whatever identity the machine has.

Reading is safe: a log, a diff, a backup, or a copy of the folder.

One state Core does guard against is the wrong branch. A working tree left off `draft`, by a `git switch` run by hand or by `branches.switch()`, has every edit, every Release and every `synchronize()` refused until it is back, see [The branch model](#the-branch-model).

## The git backend

Core runs git through [dugite](https://github.com/desktop/dugite) (the git bindings used by GitHub Desktop), declared as a peer dependency. All git commands for a Project are serialized through an internal queue, so two operations never overlap on the same repository.

Two levels of API are available:

- **`core.projects`** - the high-level interface (`clone`, `synchronize`, `getChanges`, `setRemoteOriginUrl`, `branches.*`, `delete`, `history`). Use this in normal application code.
- **`core.git`** - the lower-level `GitService` (`add`, `commit`, `status`, `branches.*`, `remotes.*`, `tags.*`, `getFileContentAtCommit`, ...). An escape hatch for advanced use.

## The branch model

A Project uses exactly two branches, defined by `projectBranchSchema` (`src/schema/projectSchema.ts`):

- **`main`** - the stable, released state of the content.
- **`draft`** - where all editing happens.

When `core.projects.create()` runs, it initializes the repository with `main` as the initial branch, makes the first commit there, then creates and switches to `draft`. After creation you are on `draft`, and every subsequent content change is committed there.

`draft` is promoted into `main` through **Releases** (tagged snapshots managed by `core.releases`). Day-to-day create / update / delete operations never touch `main` directly.

**Every edit, every Release and every sync needs `draft`.** Off it, each call below throws `PreconditionFailed` with the reason `not_on_draft` and writes nothing. The message names the branch the Project is on, or says it is on none, which is what a detached `HEAD` is:

- Every content create, update and delete, and `projects.update()`.
- `projects.synchronize()`, so unreleased edits never reach the remote's `main`.
- `releases.prepare()`, `releases.create()` and `releases.createPreview()`, which already compared `draft` against `main`.

`branches.switch()` itself, `projects.delete()` and `projects.setRemoteOriginUrl()` still run off `draft`.

So switching to `main` is for reading released content, and `branches.switch({ branch: 'draft' })` is what makes a Project writable again. The one exception is Core itself: `projects.upgrade()` refuses off `draft` too, then migrates every file on an `upgrade/core-*` branch of its own, which only its own writes reach, and a Release commits the version on `main`.

Set `main` as the default branch of the repository at your git host, so the host and a plain `git clone` show released content. `core.projects.clone()` checks out `draft` either way, see [Cloning an existing Project](#cloning-an-existing-project).

```typescript
const { local, remote } = await core.projects.branches.list({
  id: project.id,
});
// local  -> ['draft', 'main']
// remote -> ['origin/draft', 'origin/main'], empty without an origin

const branch = await core.projects.branches.current({ id: project.id });
// branch -> 'draft'

await core.projects.branches.switch({ id: project.id, branch: 'main' });
```

## Commits and the User signature

Every create, update and delete commits to git, and git needs an author. Core takes the author and the committer from the configured User (see [`usage.md`](./usage.md#setting-the-user-required-before-writing)). Committing with no User set throws a `CoreError` of type `Unauthorized`.

Core reads the User each time it writes a commit or a tag, for a merge, a rebase and a pull as well. So once `core.user.set()` changes the User, the next commit carries the new name and email as author and committer, and the next tag as tagger. A rebase keeps each commit's author and makes the User its committer.

The User reaches git through the environment of each command, never through the repository's git config. So `init` and `clone` need no User, and only a commit does. On `init` and `clone` Core writes two settings it relies on into the local git config:

- `push.autoSetupRemote = true` - new branches get an upstream automatically on first push.
- `pull.rebase = true` - `pull` rebases local commits rather than creating merge commits.

Commit messages are structured: a human-readable subject line followed by git trailers that record what changed.

```text
Create project 550e8400-e29b-41d4-a716-446655440000

Method: create
Object-Type: project
Object-Id: 550e8400-e29b-41d4-a716-446655440000
```

For Entry commits a `Collection-Id` trailer is added. These trailers are what `history()` and the tag readers parse back out.

## Connecting a remote

A freshly created Project is local-only. Point it at a remote with `setRemoteOriginUrl` - it adds the `origin` remote if absent, or updates the URL if it already exists. The remote can be any git provider (GitHub, GitLab, Bitbucket, a bare repo on disk).

```typescript
await core.projects.setRemoteOriginUrl({
  id: project.id,
  url: 'https://github.com/acme/website-content.git',
});
await core.projects.synchronize({ id: project.id });
```

Connect a Project to an empty repository. Create it at your git host without a README, a license or a `.gitignore`, because each of them gives the repository a history of its own, and Core refuses a remote holding anything but the Project.

### The first push

The first `synchronize()` against a remote without `draft` sends `main`, `draft` and the Project's Release and preview tags in one `git push --atomic`:

- The remote takes every ref or none, so it never holds `draft` without `main`. The exception is a ref the remote hides with git's `receive.hideRefs`, which git refuses on its own while the other refs land.
- The tags include every Release made before the Project had a remote. Upgrade tags stay local, as they do for a Release.
- The LFS objects of every pushed ref are uploaded first, so a clone of the remote gets every Asset.
- Afterwards the local `main` tracks `origin/main` and `draft` tracks `origin/draft`, and every later `synchronize()` integrates and pushes as usual.

A remote that does not support atomic pushes throws `PreconditionFailed` and receives no ref, as it does for a Release. The LFS objects go first, so they may already be uploaded. After the first push, check that the repository's default branch at your git host is `main`, see [The branch model](#the-branch-model).

### Which remotes synchronize() accepts

A branch on the remote holds this Project when it shares history with the local `draft`. Core never merges unrelated histories and never force pushes, so a refused remote stays as it was.

| The remote holds | `synchronize()` |
| --- | --- |
| no refs at all | makes the first push |
| this Project's `main` and `draft` | integrates and pushes `draft` |
| this Project's `draft` alone | integrates and pushes `draft`, the next Release adds `main` |
| this Project's `main` alone | makes the first push, when the local `main` contains the remote's |
| anything else, such as a README a git host created | throws `PreconditionFailed` and pushes nothing |

A remote's `main` holding commits the local `main` lacks, with no `draft` beside it, throws `PreconditionFailed` as well. Synchronize the working copy that pushed that `main` instead.

### Reading an address with your own git access

Core reads a theme's git address with your own git access and nothing else, because that address is kept in the Project and a credential must never be. It is the one git call that gets no token of Core's.

| What answers for it | A Project's remote | A theme's address |
| --- | --- | --- |
| `ELEK_IO_REMOTE_ACCESS_TOKEN` | yes, through Core's credential helper | no, Core installs no helper for it |
| elek.io Cloud's git tokens | yes, for Cloud's git hosts | no |
| Your own credential helpers and SSH keys | only without a token set | yes |

So a public theme needs nothing, and a private one answers to your own SSH key or git credential helper. Prompts stay off, so an address you have no access to fails with `Unauthorized` naming your own access rather than hanging.

These shapes of address are refused before git runs, each with `BadRequest`, and so is an address that holds a control character, such as a newline:

| Refused | Why |
| --- | --- |
| A password under any scheme, and a user alone under http or https, as in `https://user:token@host/org/repo.git` | A credential in the address would be committed into the Project |
| `ext::sh -c ...`, and anything starting with `-` | git runs a remote helper address as a command, and reads a leading dash as its own option |
| A path on the machine that is not absolute, such as `./dealer-site.git` or `dealer-site.git` | Core lists the tags from one directory and fetches the commit from another, so a relative path would name two different repositories, and the Project keeps the address |

`ssh://git@host/org/repo.git` is accepted, because an SSH user is part of the address rather than a credential, as it is in the shorthand `git@host:org/repo.git`.

Everything a Project's remote accepts is accepted otherwise, an absolute local path included, which only works on the machine holding it. An address Core could read but that states no version of itself is refused too. Only the refusals below carry a `reason`, so an app tells each from the rest without reading the message:

| What stopped it | `reason` | What gets past it |
| --- | --- | --- |
| The address carries a credential | `address_carries_credential` | give the address without it, and let your own git access answer for it |
| The address has tagged no version | `theme_without_version` | tag a version there as `v<version>` |

Moving a theme to another address reads the new one the same way, see [moving a theme to another address](./destinations.md#moving-a-theme-to-another-address).

See [`destinations.md`](./destinations.md#reading-a-themes-contract) for what is read and [`error-handling.md`](./error-handling.md) for the full error model.

### Which part of an address is a credential

`addressCredential()` answers which part of one address Core calls a credential, which is the part its own refusal goes by. A field that masks a credential hides exactly that part rather than deriving a rule of its own.

```typescript
import { addressCredential } from '@elek-io/core';

addressCredential('https://anna:ghp_secret@github.com/acme/dealer-site.git');
// { value: 'anna:ghp_secret', start: 8 }
addressCredential('ssh://git@github.com/acme/dealer-site.git'); // null
```

- Under `http` and `https` the whole user information is the credential, because that is where git takes a token. Under every other scheme the password alone is, since a lone user is the login name there.
- `start` is where the value begins in the address, counted in UTF-16 code units as `String.length` counts them, so `address.slice(start, start + value.length)` is the credential itself.
- A part that is there and holds nothing, such as the user of `https://@github.com/acme/dealer-site.git`, is a credential too, with an empty `value`. A mask that would show as nothing can skip it.
- A refusal of an unsafe address never repeats the address, because a credential can hold a character that masking a text does not find, such as a space.
- The SSH shorthand `git@github.com:acme/dealer-site.git` carries no scheme, so it carries no credential either.

It reads an address and nothing else, so it needs no Project and runs in a browser as well.

## Inspecting changes against the remote

`getChanges()` requires an `origin` (throws `PreconditionFailed` if none is set). It fetches, then returns the commits the local branch is `behind` and `ahead` of its remote counterpart.

```typescript
const { ahead, behind } = await core.projects.getChanges({ id: project.id });
// ahead  -> local commits not yet pushed
// behind -> remote commits not yet pulled
```

Before the first push the remote has no branch of that name, so every commit of the local branch is in `ahead` and `behind` is empty.

## Synchronizing

`synchronize()` integrates `origin` into `draft`, then pushes it, and is refused while the Project sits on another branch. The `main` branch and the Release tags are published by `core.releases` instead, always together with `draft`, see [Tags](#tags).

```typescript
await core.projects.synchronize({ id: project.id });
```

One call, five steps, and nothing reaches the remote until the last:

1. **Refuse a Project off `draft`, and a dirty working tree**, both with `PreconditionFailed`. A rebase against uncommitted changes fails and could cost you work, so commit or discard first.
2. **Check the remote** and fetch, refusing a remote that holds anything but this Project, and one whose own `project.json` a Core of a newer major or minor wrote. A remote without `draft` skips step 3 and gets [the first push](#the-first-push) in step 5.
3. **Rebase** onto `origin/draft` rather than pulling, then top up the LFS objects of every ref so switching branches works offline.
4. **Scan the integrated tree** for what each write keeps out on its own but two merged writes can bring in, throwing `Conflict` if it finds any. The integrated commits stay local, so you can repair them through Core's own update or delete and synchronize again, except a file Core cannot read, see [below the steps](#a-file-core-cannot-read).
   - A file Core cannot read, which a line by line merge can make of two files that each parse, carried as an `UnreadableProjectObject` each: what a list answers an unreadable object with, its `objectType` beside it, and the `collectionId` of an Entry or the `version` of a Contract copy. It is checked first, so every other check reads only files that parse.
   - A dangling reference, carried on the `cause` as one `DanglingReference` each.
   - Several Entries in a Collection that holds one, carried as `{ collectionId, entryIds }` each.
   - A unique Value two Entries hold, per Collection and language, carried as `{ collectionId, fieldDefinitionId, fieldSlug, language, value, entryIds }` each. The message names the ids, never the Value.
   - A field whose `ofComponents` names a Component that is not there, carried as `{ objectType, id, fieldDefinitionId, componentId }` each.
   - Components pointing at each other in a ring, carried as the ids of each ring, the first repeated at its end.
   - A row of a website's Mapping, or of the Mapping of the version that waits, keyed by a Collection or a field the Contract at that version does not hold, carried as `{ destinationId, version, contractCollectionId, contractFieldDefinitionId }` each.
   - Two Collections, two Components or two Assets under one slug, or two Destinations under one name, carried as `{ objectType, ids }` each. The message names the ids, never the slug or the name.
5. **Push**, uploading the LFS objects first, see [Git LFS](#git-lfs).

A remote that advanced between the fetch and the push rejects the push as non-fast-forward. Core answers that by re-integrating and trying again, up to five attempts before the `PreconditionFailed` reaches you.

Every refusal, which is every `PreconditionFailed` and every `VersionSkew` a sync raises, names its cause in `error.reason`, so an app can say the one thing to fix, see [A refused sync names its cause](#a-refused-sync-names-its-cause).

There is no pre-check for an `origin`. Without one the underlying git command fails and surfaces as `Internal` carrying git's own message.

### A file Core cannot read

Core's update reads the file it replaces, so it refuses a file Core cannot read. Clear a sync refused over one in this order:

1. Delete each Entry Core cannot read through Core, or repair it by hand. A readable Entry pointing at one blocks its delete until that reference is removed.
2. Delete each Asset and Collection Core cannot read through Core, or repair it by hand. Deleting a Collection deletes its Entries too, the readable ones included, so repair it to keep them.
3. Delete each Component Core cannot read through Core, or repair it by hand.
4. Repair each website and Contract Core cannot read by hand.
5. Synchronize again. While it still names a file Core cannot read, run these steps again, because a Collection repaired by hand brings in the Entries the sync could not read under it before.

A repair by hand is an exception to [changing a Project only through Core](#change-a-project-only-through-core):

- A running Core sees a repair of a file it cannot read at once. It keeps no content of a file that did not read.
- Make an edit of a file Core reads while no app has the Project open. A running Core keeps the files and slugs it read.
- Commit it, through `core.git` for one, because a sync refuses uncommitted changes.

Deleting an Entry Core cannot read skips the other Entries Core cannot read when it looks for references. Once a skipped one reads again, the sync names each reference it holds to a deleted Entry.

## Cloning an existing Project

`clone()` pulls a Project down from a URL into a temporary location, reads its `project.json`, and moves it into place. If a Project with the same id already exists locally, it throws `Conflict`. Cloning creates a working copy for editing. To consume content in a build instead, see [Provisioning a copy for builds](#provisioning-a-copy-for-builds).

```typescript
const project = await core.projects.clone({
  url: 'https://github.com/acme/website-content.git',
});
```

The clone lands on a local `draft` tracking `origin/draft`, whatever the remote's default branch is, so edits commit there and `core.releases` works right away. There is no local `main` until a Release creates one from the remote's.

A Project remote holds both `main` and `draft`, because `create()` makes both and every Release pushes them together. Core asks the remote for its branches before cloning, and a remote without `draft` throws `PreconditionFailed` and leaves no files behind.

What the Core version of the downloaded `project.json` decides, see [`schema-changes.md`](./schema-changes.md#which-core-opens-a-project):

| The version it names | What the download does |
| --- | --- |
| An older major or minor | Keeps the Project, which then shows with its upgrade |
| A newer major or minor | Throws `VersionSkew` and leaves nothing on this computer |

After cloning, Core fetches the whole LFS history into the local store and materializes the working-tree binaries, so all Assets (including older versions) are available offline. See [Git LFS](#git-lfs).

## Provisioning a copy for builds

`provision()` ensures a provisioned copy of a Project is present in the data directory at a given content state, provisioning it from the remote when needed. It is the engine behind CI builds and is meant to run on a read-only Core, which clones and fetches without a User being set.

A local copy of a Project is one of two kinds. A **working copy** is created by `clone()` or `create()`, is managed by an application like the Desktop app, and is where editing happens. A **provisioned copy** is created by `provision()`, consumes content, and is disposable: every provision run hard-resets it to match the remote.

```typescript
const { project, source } = await core.projects.provision({
  id: '<project-id>',
  url: 'https://github.com/acme/website-content.git',
  // A channel ('release' | 'preview' | 'draft') or an exact
  // Release version - default 'release'
  ref: 'release',
});
```

The channels resolve against the tags the remote advertises: `release` checks out the newest Release tag, `preview` the newest preview Release tag (both by semver, with a detached HEAD), and `draft` follows the `draft` branch. An exact version checks out that Release's tag.

Three cases, decided by a provisioning marker file inside the Project directory:

- **Missing**: the Project is cloned in build mode - shallow, single ref, LFS objects of the checked-out ref only - and the marker is written.
- **Present with the marker**: the copy is fetched and hard-reset to the ref, so a reachable remote decides what it holds.
- **Present without the marker**: a working copy managed by another application (for example the Desktop app). `draft` reads it as it is (`local-managed`), every other ref throws `PreconditionFailed`, because such a copy holds drafts rather than a Release.

An unknown version throws `NotFound` listing the available versions. Provisioning the `release` or `preview` channel of a Project that never published a Release or preview throws `PreconditionFailed` naming the fix.

The returned `source` states where the content came from, and a pin or the drafts of a managed copy build without the network:

- An exact version the copy already holds skips the network (`local-pin`).
- `draft` of a copy without the marker is read as it is, so it is never fetched either (`local-managed`).
- A failed fetch throws `PreconditionFailed` with git's failure as its `cause`, rather than building the copy on disk, which holds other content than the ref names. For `draft` it names no pin as the way out, because provisioning fetches the drafts on every run.
- A failure after the fetch, a missing copy and an authentication failure stay hard failures of their own.

See [Building offline](./provisioning.md#building-offline).

A build reading the copy stops on an object of it that Core cannot read, rather than building without it:

| What stopped it | `reason` | What gets past it |
| --- | --- | --- |
| An object the build lists cannot be read | `unreadable_objects` | repair or remove each object the `cause` names, then build again |

**Provisioned copies are read-only for everyone.** Every `Project` carries a computed `isProvisioned` boolean, so applications like the Desktop app can recognize and label a provisioned copy. Without this guard, edits would be silently destroyed by the next provision run.

- Any operation that would mutate one, content create, update or delete, synchronizing, setting a remote, switching branches, releasing, upgrading, throws a `CoreError` of type `PreconditionFailed`, also on a writable Core.
- The git layer backstops callers that bypass the services. A direct `git.commit`, `git.tags.create` or `git.push` against a provisioned copy throws the same error.
- The escape hatch is `projects.delete()`, which removes a provisioned copy without any unpushed-changes check, because it is disposable by definition. After that the Project can be cloned as a working copy.

Private remotes authenticate through the `ELEK_IO_REMOTE_ACCESS_TOKEN` environment variable, see [`usage.md`](./usage.md#environment-variables). The token is passed to git per invocation and never written into a URL or the repository config.

It applies to HTTP(S) remotes only. SSH remotes authenticate through the ambient SSH setup instead, for example keys loaded into ssh-agent, and an SSH failure raises an `Unauthorized` error naming the SSH setup rather than the token.

## Git LFS

Asset binaries are tracked with [Git LFS](https://git-lfs.com). It is always on - there is no per-Project toggle. git-lfs ships with dugite, so there is no extra dependency to install.

**What gets configured.** At `create()` Core writes a `.gitattributes` that tracks `lfs/**`, then runs `git lfs install --local`:

- The clean filter turns every binary added under `lfs/` into a small pointer, and that pointer is committed to git history.
- The actual bytes go to the local LFS store (`.git/lfs/objects`).
- The working-tree file stays the real binary, so reading an Asset returns its content directly.

**Offline-first guarantee.** For full clones, Core keeps every LFS object for the whole history present locally, so reading any Asset (current or historical) never needs the network. A build-mode clone made by `provision()` intentionally opts out and only fetches the objects of the checked-out ref:

- Locally created Projects already have their objects (the clean filter writes them on commit).
- On `clone()`, Core runs `git lfs fetch --all` then `git lfs checkout` to pull every object across all refs and materialize the working tree.
- On `synchronize()`, Core runs `git lfs fetch --all` after the pull to complete any newly pulled history.
- `core.releases.create()` and `createPreview()` do the same after the fetch they start with, see [`releases.md`](./releases.md#what-a-release-compares-against).

**Pushing.** `push()` (used by `synchronize()`) uploads the LFS objects in an explicit `git lfs push` step first, then pushes the refs.

If the remote does not support Git LFS, has it disabled, or its LFS endpoint is unreachable, the upload fails and Core throws a `CoreError` of type `PreconditionFailed` naming the remote.

Core tells that apart from a plain network or auth outage by probing the remote with `git ls-remote`. If git transport works but the LFS upload does not, it is an LFS endpoint problem, so choose a Git provider with LFS enabled.

## Deleting safely

`delete()` removes the entire Project folder, including its history - so by default it guards against losing unsynchronized work:

- No `origin` and `force !== true` → throws `PreconditionFailed` (the Project exists only locally).
- Has `origin`, `force !== true`, and local commits are ahead of the remote → throws `Conflict` (unpushed changes). Before the first push every commit is ahead.
- `force: true` skips both checks and deletes unconditionally.

```typescript
await core.projects.delete({ id: project.id }); // guarded
await core.projects.delete({ id: project.id, force: true }); // unconditional
```

## Tags

Releases, preview releases and Core upgrades are recorded as annotated git tags via `GitTagService` (`core.git.tags`). The tag message encodes its kind through trailers:

- `Type: release` / `Type: preview` with a `Version:` trailer
- `Type: upgrade` with a `Core-Version:` trailer

This is how `core.releases` and the Project upgrade flow mark points in history.

A tag is named with a fresh UUID rather than with its version, so the version lives in the `Version:` trailer and nowhere else. Two Releases can never collide on a name, and a tag is addressed by that UUID in `read()` and `delete()`.

The trailers are the whole contract, which decides what Core can see:

- `list()`, `count()` and `read()` drop any tag whose `Type:` trailer is missing or is not one of the three.
- A `v1.2.3` tag pushed by hand, and any lightweight tag, is therefore invisible to Core. `count()` counts Core's own tags rather than the repository's.
- Tags come back newest first, sorted by the author date of the commit they point at rather than by when the tag was written, and `list()` returns all of them in one page.

When a remote `origin` is set, `core.releases` pushes at creation time, in one atomic push: a full Release pushes `main`, `draft` and its tag, a preview Release pushes `draft` and its tag. Upgrade tags are not pushed. See [`releases.md`](./releases.md#the-atomic-push).

Tags made before the Project had a remote reach it with [the first push](#the-first-push).

## Errors during git operations

| Error type | When |
| --- | --- |
| `Unauthorized` (401) | A commit is attempted with no User set, or the remote rejects the credentials. Cloning needs no User. |
| `PreconditionFailed` (412) | `clone()` meets a remote without a `draft` branch, `getChanges()` or a guarded `delete()` runs without a remote `origin`, a write, a sync or a Release is attempted while the Project is off `draft`, a write is attempted on a read-only Core or against a provisioned copy, a push is rejected as non-fast-forward, `synchronize()` meets a dirty working tree, a rebase conflict or a remote holding anything but the Project, or a push fails because the remote does not support Git LFS or, for a Release or a first push, atomic pushes. Also when `provision()` cannot reach the remote of an existing copy, or meets a copy another application manages and was asked for anything but `draft`. Also when git cannot load a shared library it needs, see [`usage.md`](./usage.md#installing-and-instantiating), and when elek.io Cloud or its git host cannot answer for a Project's credential. A refused `synchronize()` names its cause, see below. |
| `Conflict` (409) | `clone()` targets an already-present Project, a guarded `delete()` has unpushed commits, `create()` or `update()` takes a slug another object holds, or `synchronize()` would integrate dangling references, several Entries in a Collection that holds one, or a slug or a website's name two objects share. |
| `BadRequest` (400) | A `core.git.push()` combines the `all` and `refs` options, which are mutually exclusive. |
| `Internal` (500) | The underlying git command exits non-zero (no upstream, merge conflict, network, ...). |

The read-only and provisioned-copy pair is the one to expect first, because it guards `init`, `commit` and `push` alike, at the git layer as well as in the services.

See [`error-handling.md`](./error-handling.md) for the full error model.

### A refused sync names its cause

A `synchronize()` refused for one of these states names it in `reason`, so an app branches on a value rather than on git's output. Every one of them is a `PreconditionFailed`, except the two Core versions, which are a `VersionSkew`:

| What stopped it | `reason` | What gets past it |
| --- | --- | --- |
| Changes that are not committed | `uncommitted_changes` | commit or discard them |
| The Git repository holds something else | `remote_holds_something_else` | connect the Project to an empty repository |
| The remote's `main` holds commits the local `main` lacks, with no `draft` | `remote_main_without_draft` | synchronize the working copy that pushed that `main` |
| The remote takes no atomic push | `remote_without_atomic_push` | use a Git provider that supports one |
| The remote will not take the Assets over Git LFS | `git_lfs_endpoint_unusable` | use a Git provider with Git LFS enabled |
| A rebase stopped on a textual conflict | `textual_conflict` | resolve the local changes and synchronize again |
| The remote kept moving, through five attempts | `remote_advanced` | synchronize again |
| Core runs read-only | `read_only_mode` | run a writable Core |
| The Project is a provisioned copy | `provisioned_copy` | delete it and clone the Project to work on it |
| The Project sits off its `draft` branch | `not_on_draft` | switch it back to `draft` |
| Git cannot load a shared library it needs | `git_library_missing` | install the library, see [`usage.md`](./usage.md#installing-and-instantiating) |
| elek.io Cloud could not be reached | `cloud_unreachable` | check the connection and synchronize again |
| elek.io Cloud could not reach its git host | `git_host_unreachable` | synchronize again later |
| The remote on Cloud's git host names no Project | `remote_names_no_project` | set the remote's path to `projects/<id>.git` |
| Cloud keeps the Project on another git host | `project_on_another_host` | set the remote to the address the message names |
| An older Core wrote the Project | `older_core_version` | upgrade the Project, see [`schema-changes.md`](./schema-changes.md) |
| A newer Core wrote the Project, here or on the remote | `newer_core_version` | update the `@elek-io/core` dependency |

Each value names the state rather than the call, so the ones git and elek.io Cloud raise reach every other call that runs git or asks Cloud for a credential, and read-only mode and a provisioned copy reach every other refused write.

What step 4 finds raises `Conflict` instead, carrying each item rather than a `reason`. A sync that fails for anything but a refusal leaves `reason` absent, so an app answers it by its type:

- `Unauthorized`, for a credential the remote or elek.io Cloud rejected.
- `RateLimited`, when Cloud asks to call again later.
- `Internal`, for a git command that exited non-zero, a Project with no `origin` included.

## See also

- [`usage.md`](./usage.md) - setting the User, creating and reading content
- [`releases.md`](./releases.md) - promoting `draft` into `main` as tagged, versioned snapshots
- [`concepts.md`](./concepts.md) - Projects, Releases and the rest of the data model
- [`error-handling.md`](./error-handling.md) - `CoreError` types and patterns
- [`destinations.md`](./destinations.md) - Contracts, websites and the git address a theme is read from
