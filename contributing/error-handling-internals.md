# Error handling internals

How Core implements error handling and validation internally. For the consumer-facing `CoreError` reference and how to catch errors in application code, see [`../docs/error-handling.md`](../docs/error-handling.md).

## Core patterns

### `validated()` - schema validation and boundary logging

Every public service method that validates input uses `this.validated()` (`src/service/AbstractService.ts`). It validates with Zod, runs the body, and logs errors at the service boundary:

```typescript
public async create(props: CreateAssetProps): Promise<Asset> {
  return this.validated('create', createAssetSchema, props, async (validatedProps) => {
    // ... sequential async logic ...
  });
}
```

On failure, errors are logged once and re-thrown. Non-`CoreError` exceptions are wrapped as `CoreError.internal`, so anything arriving here that has not already decided what it is becomes an `Internal`.

That is why a failure mode belongs at the site that knows it. Node reports a missing file with an `ENOENT` code and no type, and until `JsonFileService` turned that into a `CoreError.notFound`, a missing Entry arrived here as an unknown and answered 500.

The log record carries the type, the method and the status code as the `error.type`, `code.function.name` and `elek.error.status_code` attributes, rather than packing them into the message string. Its message is the error's, except for a validation failure, which is logged as the shape of its issues. See [`logging.md`](./logging.md).

| Method | Parses | Then |
| --- | --- | --- |
| `validated()` | the input, against its schema | runs the body through `guarded()` |
| `guarded()` | nothing, for a public method that takes no input like `core.cloud.account.signOut()` | runs the body, logs a failure once and normalizes it |

### `mutating()` - the envelope a write goes through

A method that changes a Project, its content or its remote uses `this.mutating()` rather than `validated()`. It is `validated()` with one thing in front: `assertNotReadOnly()`, called before the input is parsed, because a write is refused in read-only mode whatever its input says.

Three guards sit around it, each raising a logged `CoreError.preconditionFailed`:

- `assertNotReadOnly(context)` refuses every write while `isReadOnly` is set. `mutating()` calls it, and a method that has to read before it can validate calls it directly at its entry point, so nothing touches disk first.
- `assertNotProvisioned(context, projectId)` refuses a write to a provisioned copy, which the next provision run would overwrite. It needs the Project id, so it is called at the point that id is first known, not at the entry point. Deleting a Project is exempt, it is the escape hatch that removes a copy.
- `assertOnDraft(context, projectId)` refuses a write while the Project's working tree is off `draft`. It reads the branch through git, and a folder with no `.git` in it has none to read, so a Project that is not on disk and half of one an interrupted copy or delete left behind are both left to the read that follows, which raises `NotFound`.

The branch guard runs right after the provisioned one, so a provisioned copy, which sits detached on a Release tag, still names its own cause. Deleting a Project, `setRemoteOriginUrl` and `branches.switch` are exempt, the last one because it is what gets a Project back to `draft`.

So a write can refuse before it validates, and the order is deliberate: read-only, then the id parse, then provisioned, then the branch, then the real validation.

`projects.upgrade()` refuses off `draft` too, then commits the migrated files on an `upgrade/core-*` branch of its own. It migrates most of them through the same public update methods a consumer writes through, so `AbstractEntityService.upgradingOn()` wraps those writes:

- It allows the upgrade branch beside `draft`, which is the one state `assertOnDraft` lets past.
- The allowance lives in an `AsyncLocalStorage`, so it reaches the upgrade's own calls and nothing else. A write a consumer starts beside a running upgrade reads no store and keeps its refusal, rather than committing onto a branch a failed upgrade deletes.

`project.json`, a `contract.json` and a `destination.json` are written directly instead, because no public update method of theirs takes a whole file. Those three writes reach no guard at all, so the upgrade's own refusal off `draft` is what holds them to its branch.

### The two-stage parse

Some schemas cannot exist until Core has read from disk. An Entry is validated against a schema built from its Collection's field definitions and its Project's languages, and reaching those needs the ids, which are inside the unvalidated props.

`parseOrThrow()` covers that gap. It parses a small schema at the boundary, raising the same logged `CoreError.badRequest` a full validation would, so the ids are trustworthy before they are used to build the strict schema:

```typescript
this.assertNotReadOnly('create');
const { projectId, collectionId } = this.parseOrThrow(
  'create',
  collectionScopeSchema,
  props,
  createEntrySchema
);
await this.assertNotProvisioned('create', projectId);
await this.assertOnDraft('create', projectId);
// ... read the Project's languages and the Collection, build the schema ...
return this.mutating(
  'create',
  schemaFromFieldDefinitions,
  props,
  async (validatedProps) => {
    // ... the write ...
  }
);
```

The fourth argument is the call's whole props schema, `createEntrySchema` here, and it is what the refusal comes from when the pre-parse fails:

- The scope schemas of `src/schema/baseSchema.ts` hold the ids alone and are not strict, so a refusal from one named a bad `projectId` and stopped, while the props it was handed also carried a key the call does not know.
- The whole schema is strict and names both in one error, which is what [`../docs/error-handling.md`](../docs/error-handling.md) promises for a refusal of the props.
- Where the whole schema takes what the pre-parse refused, the pre-parse's own refusal stands, because the call cannot go on without the id.

`assertNotReadOnly` runs twice on this path, once directly and once inside `mutating()`. That is intended rather than redundant, the direct call is what stops a read-only Core from reading a Collection it is never allowed to write to.

**Nothing wraps the reads between the two stages.** They run after `parseOrThrow` and before `mutating()`, so they sit outside every `try` and whatever they throw reaches the caller as it is. That is how `entries.create` against a Project that does not exist used to throw a raw `Error`.

The promise in [`../docs/error-handling.md`](../docs/error-handling.md) holds today because those reads go through `JsonFileService`, which raises a `CoreError` for a missing file, and `CollectionService.read`, which has its own boundary. It is not structural, so a read added here that raises something else escapes the same way. `errorContract.test.ts` is what notices.

### `withGitRollback` - transactional Git operations

Every entity create, update and delete is wrapped in `withGitRollback` (`src/service/AbstractEntityService.ts`). On failure it:

1. Removes newly created files (from `cleanupPaths`)
2. Runs `git reset --hard HEAD` to restore the working tree
3. Clears every cache that mirrors the working tree, through `CacheService`
4. Re-throws the **original** error (rollback failures are logged but swallowed)

```typescript
return this.withGitRollback(
  projectPath,
  async () => {
    await this.jsonFileService.create(file, filePath, schema);
    await this.gitService.add(projectPath, [filePath]);
    await this.gitService.commit(projectPath, message);
    return this.toAsset(assetFile);
  },
  [filePath] // cleaned up on failure
);
```

Two things about the reset decide what may go inside the wrapper:

- **It is repository wide.** `git reset --hard HEAD` restores the whole working tree rather than the paths the operation touched, so it also discards an uncommitted change made outside the call. Core's own writes always commit, so losing something means a caller edited a Project folder by hand while a write was in flight.
- **It resets to `HEAD`, not to where the call started.** A body that commits twice keeps the first commit, because `HEAD` has already moved. An operation that has to be all-or-nothing therefore makes exactly one commit, which is why the cascades collect `filesToGitAdd` and stage them together.

An operation that cannot make one commit resets to the commit it started on instead, which is what `DestinationService.undoneOnFailure` does for creating from a theme. That create writes a Component, its record on the Destination, the Collection and the Mapping through three services, each committing its own file.

- **What it wraps is all or nothing.** `createCollection()` wraps its whole create, so a failure anywhere in it leaves no Collection and no Component for the next call to refuse on. `createFieldDefinition()` wraps one step at a time, because a refused create keeps the Components it wrote and recorded, which is what the `resolutions` round trip retries with.
- **The reset's own failure is logged and swallowed**, the way `ReleaseService.unwind` handles its steps, so the caller is told what made the step fail rather than what failed while undoing it.
- **It reaches further back than `HEAD`**, and is repository wide the same way, so a commit another call landed during the step would go with it.

Two `ProjectService` methods cannot use it:

- `create` runs `ensureDir`, then `git init`, then the first commit, so for most of its window there is no `HEAD` to reach. It removes the folder it made instead.
- `delete` wraps only the removal. Its guards run first, so a refused delete never resets a working tree it was not allowed to touch in the first place.

### `collectResults` - a list answers what it could not read

Every `list()` reads its ids through `collectResults` (`src/service/AbstractEntityService.ts`), which answers what read beside what did not, rather than failing the list:

```typescript
const { list, unreadable } = await this.collectResults(ids, (id) =>
  this.read({ projectId: props.projectId, id })
);
```

- **Nothing unreadable is dropped.** Dropping one with a warning let a site's build, an export and the Release check go on without an object the Project holds, so the person never learned it was missing.
- **Answering is the default, refusing is the caller's.** Desktop and the local API show a broken object beside the ones that read, so the list itself never throws.
- **A caller that would ship or check content without it refuses.** A site's build, `elek export`, both generators, `elek website:update`, keeping a Contract, the Release check and the content a Release would carry call `refuseUnreadable()` from `src/util/unreadable.ts`, which throws `PreconditionFailed` with the reason `unreadable_objects`.
- **A write that claims a slug refuses the same way.** A write that claims a Collection, Component or Asset slug and a create from a theme call `refuseUnreadable()` as well.
- **The log carries ids and error types only.** An item's `message` is the error's own, and a validation message can hold the Value it rejected, see [`logging.md`](./logging.md).

### API error handling

The API uses Hono's `onError` handler (`src/api/lib/util.ts`) to catch thrown `CoreError` instances and map them to HTTP responses. The `statusCode` embedded in each `CoreError` maps directly to the HTTP status:

```typescript
// Route handlers are simple:
const data = await c.var.projectService.read({ id });
return c.json(data, 200);
// Thrown CoreErrors automatically produce { error: { type, message, statusCode } }
```

## Intentional design decisions

### The slug index has no failure path

`AbstractSlugIndexedEntityService` keeps its UUID-to-slug map in memory and writes nothing, so a mutation cannot fail on it. It used to mirror the map into `slug.index.json` and swallow a failed write, which was correct handling of a write that bought nothing, because nothing ever read the file back.

The rebuild still answers rather than fails, through `collectResults`, so a file it cannot read holds up no lookup and no list. What `assertSlugIsFree` throws is the check's own decision on that answer, not a failure of the index: the map cannot carry the slug of a file nobody can read, so a write that would claim one is refused instead.

See [`../docs/storage-layout.md`](../docs/storage-layout.md) for why reading it back is not a free optimisation.

### `UserService.get()` returns `null` for any error

A missing user file is the normal state for a fresh installation. Callers expect `User | null`, treating "no user" as a normal condition. `GitService.commit()` checks for `null` and throws `CoreError.unauthorized(...)`.

### A failed provision names the phase it failed in, not git's stderr

`provision()` refuses a build whose refresh cannot reach the remote (`docs/provisioning.md#building-offline`), rather than building the copy on disk, which holds whatever the last reachable remote decided. Deciding what counts as "cannot reach the remote" from git's stderr would be guesswork:

- dugite's network patterns are incomplete, `HostDown` only matches some clone shapes.
- Its `SSHPermissionDenied` regex is git's generic `Could not read from remote repository.` line, which an unreachable host, a missing repository and a rejected key all print.

So the split is structural instead:

- `provisionFetch` holds everything that talks to the remote, `ls-remote` and the fetches, and touches nothing else.
- `provisionRefresh` moves the working tree afterwards.

So only a failure of the first becomes `rejectUnreachableRemote`'s refusal, which names a pin as the way to build offline where the ref resolves through tags, and says there is none for `draft`, which is fetched on every run:

- A failure of the second stops with its own error, because the copy may be half updated and no message about the network would describe it. That is also why a branch the remote does not advertise is reported by the working-tree phase, even though `ls-remote` is what discovered it.
- Answers from a reachable remote stay hard as they always were. "No Release published", an unknown version, a wrong Project and `VersionSkew` are content states, not outages.
- An `Unauthorized` error passes through unchanged, because a rejected or expired token is a configuration problem and a message about the network would send whoever reads it after the wrong thing. `classifyAuthError` carries the weight of that decision, so it only reports an SSH failure as authentication when git's output names a permission problem.
- No `CoreErrorReason` was added for the unreachable remote. git prints one line for an unreachable host, a missing repository and a rejected key alike, so a value named after the network would be a guess, and the refusal carries git's failure as its `cause` instead.

### A refusal carries a value, not a message to match

`CoreError` carries a `reason` from the closed `CoreErrorReason` list beside its `type`, filled by the refusals [`../docs/git-and-sync.md`](../docs/git-and-sync.md#a-refused-sync-names-its-cause) lists and by the read-only and provisioned-copy guards wherever they raise.

It is a field of its own rather than `Error.cause`, which was the first pick and was rejected:

- `cause` already carries git's stdout and stderr, which echo the command line and can hold a remote URL with a credential, so a host such as Desktop drops it at its process boundary rather than forwarding it, while the local API answers with its stack because nothing there leaves the computer.
- A host that forwards the cause to a window would then have to tell structured data from git's text, and a refusal would arrive with nothing to branch on.

Each value names the state Core refused for rather than the call that was refused, which is why `read_only_mode` and `provisioned_copy` are set in `assertNotReadOnly` and `assertNotProvisioned` and in the git-layer backstops alike.

`not_on_draft` comes from one `notOnDraftError`, which `assertOnDraft` throws for an edit, a sync or an upgrade, and the `diff` behind every Release call throws for a Release. The states below the service layer carry theirs the same way:

- `classifyLoadError`, for a loader that failed.
- `CloudClient.request`, for a Cloud that did not answer.
- The `git-token` and `git-access` refusals, for a git host Cloud could not reach.
- `GitCredentialRelay` and `CloudGitAccess`, for a remote naming no Project and for a Project on another host.

A refusal with no value leaves `reason` absent, so a caller still branches on the `type`.

That is also what keeps `synchronize()`'s own promise: every `PreconditionFailed` it can raise carries a value, the ones a git command throws out of `GitService.run` included, and a new refusal below the service layer has to pick one or break that promise.

`synchronize()` reads the `reason` as well, to tell its own retryable non-fast-forward rejection from any other refusal. It matched the first words of the message before, which a reworded message would have broken without a test noticing, the same reason a failed provision above is scoped by phase.

### Stack traces in API error responses

Error responses include `error.cause.stack` because the local API is used by developers integrating elek.io content into their own apps. The API is never exposed to the internet, and stack traces aid debugging during integration development.

## See also

- [`../docs/error-handling.md`](../docs/error-handling.md) - the `CoreError` types a consumer catches
- [`git-credentials.md`](./git-credentials.md) - why `classifyAuthError` only reports SSH as authentication on a permission signal
- [`logging.md`](./logging.md) - what a boundary may write into a log file when it records a failure
- [`../docs/provisioning.md`](../docs/provisioning.md) - what a failed provision does from the consumer's side
