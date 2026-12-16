# Releases against a remote

Why a clone lands on `draft`, which `main` a Release compares against, why it pushes atomically, what the first `synchronize()` sends to a new remote, how a change finds its own Release, and where the Destination check runs. The consumer side is in [`../docs/releases.md`](../docs/releases.md#what-a-release-compares-against) and [`../docs/git-and-sync.md`](../docs/git-and-sync.md#the-first-push).

Read it before changing `clone()` or `synchronize()` in [`ProjectService`](../src/service/ProjectService.ts), or the remote checks, the push or `withFirstRelease()` in [`ReleaseService`](../src/service/ReleaseService.ts) and [`GitService`](../src/service/GitService.ts).

## The rule

A remote that holds a Project holds both `main` and `draft`, and a Release never leaves them apart. `create()` makes both branches. The first push sends them together. Every Release pushes `main`, `draft` and its tag together, and every preview Release pushes `draft` and its tag.

A remote holding `draft` alone is the one exception Core accepts, left by a preview Release made on an empty remote or by a hand push. `synchronize()` integrates and pushes `draft` there as usual and creates no `main`, so the remote stays that way until a Release pushes `main`, `draft` and its tag together. From then on the rule holds.

Pushing `main` and the tag alone was rejected. The remote's `main` then holds released content its `draft` lacks, other editors do not see it after synchronizing, and their next Release refuses or miscounts.

## Where a clone lands

A git host points `HEAD` at `main`, so a plain clone lands on the released branch and every edit would commit there. `clone()` asks the remote with `git ls-remote` first, then clones with `--branch draft`.

Clone then switch was the alternative, and it was rejected:

- It checks out the LFS binaries of `main` only to replace them with those of `draft`.
- It leaves a local `main` that is stale as soon as another working copy releases.
- It depends on what the remote's `HEAD` names, which can be a branch that does not exist, leaving nothing checked out.

The `ls-remote` round trip buys a typed refusal. A remote without `draft` is not a valid Project remote, and `git clone --branch draft` would fail on it with an untyped git error. Branching a local `draft` off `main` was rejected with the rule above: such a remote only arises outside it.

## The released side

`releasedSide()` picks the commit a Release compares against: `origin/main` when it exists, the local `main` otherwise. The diff reads that commit, and `create()` builds on that same commit rather than on whatever the branch name resolves to later.

Inferring the released side from a failed read was rejected, because a missing local `main` then diffs against nothing and gives a wrong bump with no error. Every `main` holds the commit `create()` made, so a missing `main` anywhere is refused, and a failed read of the released project file throws.

`prepare()` does not fetch. It is documented as read-only, a UI calls it to preview, and Core is offline first. `create()` and `createPreview()` fetch before they compute, since they push anyway, so the version they write is computed against the remote as of the call. Both read the same remote-tracking refs through the same checks, so they agree once nothing new arrived in between.

## The atomic push

`git push --atomic` lands every ref or none. Measured with dugite's git 2.53.0 against local bare remotes, and with git 2.54.0 against Forgejo 15.0.10:

- A remote `update` hook declining `draft` left `main` and the tag unpushed.
- A `draft` behind the remote's made git refuse the whole push before sending.
- A remote with `receive.advertiseAtomic` off made git refuse before sending, `fatal: the receiving end does not support --atomic push`. `push()` turns that into `PreconditionFailed`.
- A ref refused by `receive.hideRefs` is the one exception measured. git rejects it outside the transaction, so the other refs still land.

Falling back to separate pushes on a host without atomic support was rejected. It is the partial publish the rule forbids, and a failed Release unwinds locally but cannot take back refs that already landed.

Rebasing inside a Release was rejected too. `draft` behind `origin/draft` is refused up front with advice to synchronize, so what `prepare()` showed is what gets released and a rebase conflict never surfaces halfway through a Release.

## The first push

A remote without `draft` gets the first push from `synchronize()`: `main`, `draft` and every Release and preview tag in one `git push --atomic --set-upstream`. Upgrade tags stay local, as they do for a Release. A git host makes the first branch pushed to an empty repository its default branch. Measured on one host with git 2.54.0:

| First push | Default branch afterwards |
| --- | --- |
| `draft` alone, with `main` later | `draft`, for good |
| `main` and `draft` in one push, in either order, or `main` first | `main` |
| `draft` alone, with the default preset to `main` | `draft` |

Rejected alternatives:

- Pushing the current branch alone, as every later `synchronize()` does. That is the first row, and it leaves a remote that holds `draft` without `main`.
- Separate pushes on a host without atomic pushes, for the reason a Release rejects them. A first push that lands `main` without `draft` breaks the rule. `push()` throws `PreconditionFailed` instead.
- Leaving the tags to the next Release. A Project released before it had a remote holds its Release and preview tags only locally, and nothing else ever pushes an earlier tag.

### Telling remotes apart

`synchronize()` and `getChanges()` ask the remote with `git ls-remote` before they fetch. The remote-tracking refs cannot answer that. A fetch never prunes them, so a Project pointed at a new URL still shows the old remote's branches, and a remote holding only tags leaves no trace in them at all.

A branch of the remote holds this Project when it shares a merge base with the local `draft`. Every Project descends from the commit `create()` made, so any other history is unrelated, a README a git host committed included.

Such a remote is refused with advice to create an empty repository. Rebasing onto it would merge two unrelated histories into one tree, and force pushing would destroy what the remote held.

### A remote with `main` but no `draft`

Core never makes one. Following a git host's instructions for an existing repository does, because they push `main` alone. `synchronize()` treats it as a first push not yet finished and sends the same refs, which creates `draft` and fast-forwards `main` or leaves it as it is.

That needs the local `main` to contain the remote's. It is checked up front, so a `main` pushed from elsewhere is refused with a typed error rather than retried five times as a non-fast-forward.

Refusing the remote was the alternative, and it was rejected. `clone()` refuses such a remote, and the only other call that repairs it is a Release, which needs a change to release. Pushing `draft` alone was rejected too, because it leaves earlier Release tags stranded on a working copy whose `main` is ahead of the remote's.

## The Release of a change

A Release commits `project.json` alone and tags that commit, so no commit of an Entry, an Asset or a Collection ever carries a Release tag. `GitService.withFirstRelease()` answers which Release first included a commit from git's ancestry: the oldest release tag whose commit descends from it.

Two decisions sit in that sentence:

- Ancestry rather than the dates of the two commits, because the two disagree exactly where it matters. A working copy that commits a change and synchronizes after another one released lands that change on top of the Release it is older than, and it belongs to the next Release. `GitCommit` carries no parents, so a consumer cannot tell the two apart itself.
- Full Releases alone name a change. A preview tag sits on `draft` and promotes nothing into `main`, so a change only a preview holds is unreleased, which is what `core.releases.create()` makes it.

Three git reads per history, none of them per commit or per Release:

| Read | Answers |
| --- | --- |
| `log -- <file>` | the commits of that file, as before |
| `tag --list` | every Release tag with its version and the commit it points at, which is why `GitTag` carries `commitHash` |
| `rev-list --all --parents --topo-order` | the whole local graph in one walk |

One read per decorated commit joins them on an upgraded Project. An upgrade rewrites every Entry file and tags the commit it squashes into `draft`, so the Entry's log carries a decorated commit, and `log` resolves each decoration through `tags.read`, which runs `tag --list` once more.

`firstReleaseByCommit()` in [`../src/util/git.ts`](../src/util/git.ts) then marks from each release commit, oldest first in the walk's reverse order, and stops at a commit an earlier Release already marked. Every commit is visited once, so the pass is linear in the walk.

Neither added read runs per change or per Release, and both grow with the Project all the same. `tag --list` reads every tag of it, and `rev-list --all` walks its whole local graph. Measured on Linux, on Projects built in the shape Core makes, as the range the medians of two runs of seven fell in:

| Project | The Entry's commits | `log` alone | `history` | `tag --list` alone | `rev-list` alone |
| --- | --- | --- | --- | --- | --- |
| 212 changes, 30 Releases | 121 | 15ms | 27ms | 5ms | 6ms |
| 842 changes, 120 Releases | 481 | 16 to 17ms | 33 to 34ms | 7 to 8ms | 7ms |
| 3503 changes, 500 Releases | 2001 | 44 to 49ms | 84 to 85ms | 16 to 17ms | 12 to 13ms |

The last two columns are the git commands timed on their own, which is why they fall short of the difference between the two columns before them. All of it is what those Projects cost on that machine, not a bound Core holds.

Rejected alternatives:

- `git tag --contains <commit>` or `git describe --contains` per commit. One git process per commit of the Entry, and `describe` picks the nearest tag by its own weighting rather than the oldest by ancestry.
- One `log` per Release range. One git process per Release, which is the cost that grows fastest on a Project that releases often.
- Sorting the release tags by date and taking the first after the change. It needs no walk and answers wrongly for a change a synchronization carried over a Release, which is the case the Entry's history is read for.
- Carrying `tagId` alone and letting the caller join it against `core.releases.list()`. It saves the `tag --list` read, whose cost grows with the Project's Releases, and every consumer that wants to show a version pays it again.

## What a Release changed

`ReleaseService.changes()` compares the Release's commit with the commit of the full Release it was built on, and `changesBetween()` is the same pass `prepare()` runs between `draft` and the released `main`.

### Which side a Release is compared with

The side is picked by version: the newest full Release whose version is below the one the asked tag targets, and the root commit for each Release or preview with no full Release below it.

`baselineVersions()` in [`../src/util/release.ts`](../src/util/release.ts) holds that rule for both callers, so the bump `list()` reads off the tags and the side `changes()` compares with can never disagree. It answers a whole list in one walk over the Releases in version order, rather than searching the list again for each of them.

Rejected alternatives:

- Ancestry, through `merge-base --is-ancestor`. Measured on a shallow clone that fetched its tags with `--depth 1`, which is what `provision()` makes: the earlier Release's commit is there with its whole tree, and `--is-ancestor` against the later one answers false, because the commits between them are not. Ancestry would read every Release of a provisioned copy as a first Release.
- The order `GitTagService.list` returns, which is the tagged commit's author date. The tags of one Project can share a second, and a date is not the order the Releases were built in.
- `releasedSide()`, the side `prepare()` compares with. It resolves `origin/main` or the local `main`, which is the newest Release rather than the one before the asked tag, and a clone has no local `main` at all.

### A side that is not in the copy

A shallow repository answers `rev-list --max-parents=0` with its own shallow boundary, and holds another Release's commit without the history to it. So `changes()` refuses two shapes:

- A root commit that is a boundary rather than the Project's creation. `GitService.rootCommit()` tells the two apart with `cat-file commit`, because every revision command applies the graft and reports a boundary as parentless, while the boundary's own object still names the parents it was fetched without.
- A commit whose object is missing, which `rev-parse <hash>^{commit}` is what tells apart, a bare `rev-parse <hash>` answering any hash.

Refusing only a root that equals the Release's own commit would have covered the one depth `provision()` fetches and no other. Two deep, the root git answers is the commit below the Release, whose tree is there and whose history is not, and a diff against it reports less than the Release changed.

A provisioned copy is the copy Core itself makes of a truncated history. Its tags all arrive with their trees, so every Release with a full Release below it reads, and each one with none is refused. A copy `core.git.clone` fetched at another depth answers the same. Measured by provisioning the `release` and `preview` channels and an exact version of a Project of three Releases and a preview.

### An object whose file this Core cannot read

The readers at a ref take presence from the tree and the parsed file only to classify what moved inside an object. A file an older Core wrote runs through its migration chain first, as any read from history does, and one that still fails its schema keeps its content alone. `fileAtRef()` keeps the error of either failure, and one of a file git cannot hand over, which keeps no content either.

Dropping such a file, which is what the readers did before, made the object read as absent at that ref:

- A Release made by an older Core reported every Entry it held as added, and the Release after it as deleted. The bump of a Release made against such a ref was major for content that never moved.
- A file git cannot hand over, which a damaged object store leaves behind, read as added on the one side and as deleted on the other, for the same reason.

What is then reported of such an object:

- An Entry, whose only change inside itself is that its Values moved. An unreadable side has no Values to read, so the whole file is compared there instead, which counts a Release that rewrote such a file's shape alone as `modified`. Reporting no change was rejected: the Values of an unreadable file may well have moved, and an approximation beats a wrong answer.
- A Collection, a Component, an Asset, a Destination or a Contract, whose change types each name a part of the file an unreadable one cannot answer, so its presence alone is reported. Inventing a change type was rejected: `metadataChanged` on an Asset whose binary moved is a wrong answer where no answer is an honest one.
- A `project.json` at either ref this Core cannot read throws rather than being named, because the Release's own version is in it.

### What a diff could not compare

`changesBetween()` collects every object one of the two sides cannot read beside the changes, in `unreadable`, and `diff()` gives `bump: 'major'` while it has items. Reporting the changes alone was rejected: a Release carried a change inside such an object as a patch, and that patch reached a site's build as a harmless one.

The rules the collection follows, and what each rejects:

- An object the two sides hold the same bytes of is left out of `unreadable`. Nothing moved inside it, and the last Release carries the file already. Naming it was rejected: a Release's files never change, so every later Release of that Project would be a major for good.
- No Entry is named. Its whole file answers whether it changed, and after a format change every Entry of the Project would otherwise be named.
- An object of the newer side refuses a Release, with `refuseUnreadable()`, Entries included, whatever the released side holds. A Release may carry no object the Core that cuts it could not read, because nothing says what such a file holds or whether it moved.
- Leaving it to a site's build was rejected. The read of the working copy does not migrate, so `collections.list()` and `entries.list()` answer a file whose shape moved and the build takes it, while the read at a ref refuses it.
- A file a newer Core wrote is no case of this any more. Only `project.json` carries a Core version, and a Project of another major or minor is refused before a Release reads anything, see [`../docs/schema-changes.md`](../docs/schema-changes.md#which-core-opens-a-project).
- Exempting an object the last Release carries in the same bytes from that refusal was rejected. A Project whose file shape moved under it releases silently then, and the Release carries an object this Core never read. Only the objects of the released side make a Release a major.
- A Release takes no bump from its caller. Choosing one needs to know what changed, which is exactly what nobody can read here, and `VersionSkew` already stops a build on an older Core, see [`../docs/provisioning.md`](../docs/provisioning.md).

## The check against every Destination

`diff()` runs it beside the change diff, so all three operations read one answer and `prepare()` is the preview of the other two. It reads the working copy through `DestinationService.checkAll()`, and `diff()` runs on `draft` alone, which is the side the change diff reads by its commit.

- Per Destination rather than per Entry of the Project, because `checkAll()` reads the Mapping once and every Entry of the Collections it fills. A Project without a Destination costs one look at the folder.
- A refusal is a `Conflict` carrying the issues on its `cause`, the way a field definition change carries its `EntryIssue[]`, so one shape of `cause` answers both.
- In `create()` and `createPreview()` it sits after the no-changes refusal, so the two keep that order: nothing to release first, then what a Destination cannot take.
- The version a Destination uses is checked, never one waiting beside it. A waiting version reaches no site, and `switchVersion()` is what reads it.

Checking only a Destination whose Mapping once covered everything was rejected. Deleting a mapped field then makes a Destination incomplete again, and the Release that breaks the live site is exactly the one that goes through.

## Invariants

- With a remote, `origin/draft` is an ancestor of `draft`, or does not exist. Otherwise the atomic push is rejected, after the local Release was already made and has to unwind.
- With a remote, the local `main` is an ancestor of `origin/main`. `create()` force-creates `main` at the released commit, which only fast-forwards because of this check. Without it the force would drop local commits.
- With a remote, the released commit is an ancestor of `draft`. The diff compares two trees, not the merge `create()` makes, so a `draft` missing a Release made elsewhere would report that Release's content as removed. A Release made by hand or by a Core that pushed `main` alone can still cause this, so the check stays.
- Without a remote none of these checks run. A local Release merges `main` back into `draft`, which keeps them by construction.
- `synchronize()` never pushes to a remote whose `main` or `draft` shares no history with the local `draft`. Without that check a rebase onto an unrelated `draft` that shares no file with the Project succeeds, and the push publishes the two histories as one.

Merging the remote's `main` into `draft` inside `create()` was rejected. `prepare()` cannot do that and stay read-only, so the two would report different diffs for the same state.

## See also

- [`../docs/releases.md`](../docs/releases.md) - what a Release compares against and pushes, as a consumer sees it
- [`../docs/git-and-sync.md`](../docs/git-and-sync.md#cloning-an-existing-project) - what a clone refuses
- [`naming.md`](./naming.md#branches-and-channels) - why the branches are `main` and `draft`
- [`logging.md`](./logging.md) - why `merge-base` logs at `debug`
