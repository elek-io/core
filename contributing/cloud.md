# elek.io Cloud calls

How Core talks to elek.io Cloud, how it holds a session, and what every call has to keep. `docs/` covers none of it, because elek.io Cloud is not released, so this doc is also where the `cloud` options and their environment variables are written down until the consumer pages return.

## The decision

Every call goes through [`CloudClient`](../src/util/cloud.ts). It owns the base URL, the bearer token, the timeout and the mapping of a refusal onto a `CoreError`. A service only says what it sends and which refusal it reads differently from the shared mapping.

| Rejected | Why |
| --- | --- |
| Each service calling `fetch` itself | The report did, and the token, the 401 rule and the mapping would be copied into every new call |
| An HTTP client library | The global `fetch` covers one JSON request with a timeout, and a library brings retries Core has to turn off |
| Retrying a call | A retry after a timeout can duplicate a report or an account, or spend a rate limit on a password guess, and Core cannot tell from the outside whether the first one landed. The one exception is below, a `409` that says nothing landed |

## The options

Three options configure the calls, each overriding the environment variable next to it. They are validated in [`coreSchema`](../src/schema/coreSchema.ts), and `cloud.token` is the only one `core.options` leaves out.

| Option | Variable | Holds |
| --- | --- | --- |
| `cloud.url` | `ELEK_IO_CLOUD_URL` | The base URL of every call, `https://api.elek.io` by default, without a trailing slash |
| `cloud.token` | `ELEK_IO_CLOUD_TOKEN` | The bearer token of a session, kept in memory only |
| `cloud.gitUrl` | `ELEK_IO_CLOUD_GIT_URL` | The git hosts' URL pattern, derived from `cloud.url` when unset, see [`git-credentials.md`](./git-credentials.md#the-pattern-comes-from-cloudurl) |

## Invariants

- **An answer's body never reaches a message.** A body can echo what was sent, and a `CoreError` message is written to a log file at the service boundary. A refusal's `code` is read only to pick a type, through a `CloudRefusal`.
- **The token lives in memory and nowhere else.** It arrives through `cloud.token`, `ELEK_IO_CLOUD_TOKEN` or a sign in. It is not part of `core.options`, which a host may log or hand around, and which could not forget it.
- **A 401 forgets the token it was sent with.** Whatever the call that sent it, a 401 means the session is gone, so the calls after it carry none instead of being refused again. A 403 keeps the token, because it refuses one call rather than the session.
- **A token is validated before it is kept.** `fetch` throws on a header value it cannot carry and quotes that value in its error, so `cloudTokenSchema` stops one at the door.
- **The User is set before the token is kept.** A User that cannot be written then leaves no token behind that the caller never received.

## The session

[`AccountService`](../src/service/AccountService.ts) signs in, and the decisions below are what the code alone does not say.

- **The host persists the token.** Core never writes a credential into a file it writes. `user.json` was rejected because it sits in every backup of the data directory, and an OS keychain because it needs a native dependency per platform while Desktop already has Electron's `safeStorage`.
- **A dead session leaves the User `cloud`.** Setting a `local` User on a 401 was rejected. Commits would change author halfway through the work, and signing in again sets the same User anyway.
- **Signing out never depends on the network.** Keeping the token and throwing was rejected, because nobody could sign out offline. Throwing after signing out locally was rejected too, because a host that deletes its stored copy after the `await` would keep it.
- **Signing in and up are anonymous.** They start a session rather than use one, so they send no token, and their 401 is a wrong password rather than a dead session. Sending the token, and forgetting it on any 401, was the first version, and a mistyped password dropped a live session with it.
- **Core tells the host when the token changes.** The host persists the token, and Core is the only party that sees it die, so `onTokenChange()` is how the two stay in step. It is a method rather than a `cloud` option, because a function does not fit an option set that is validated and exposed as `core.options`. A failing listener is logged and never fails the call that changed the token.
- **A live session read updates the User.** The User follows the account wherever Core learns it, so a name changed on the account reaches the next commit. `read()` writes only when something differs, since a host calls it at every start.

## The codes

elek.io Cloud mails a code to confirm an address and another to set a new password, and each is typed into the app rather than clicked as a link. `verifyEmail()`, `requestPasswordReset()` and `resetPassword()` are the three calls, and these are the decisions in them.

- **`verifyEmail()` starts a session.** elek.io Cloud answers one, so nobody is asked for their password a second time, and the answer goes through the same `begin()` signing in does.
- **`resetPassword()` starts none, because elek.io Cloud answers none.** It mirrors the one call rather than signing in afterwards, so a caller that wants a session calls `signIn()` with the address and the new password it already holds. Signing in inside the call was rejected: a failure would then have two meanings, the password is not saved or it is saved and the sign in failed.
- **`requestPasswordReset()` resolves whether or not an account holds the address.** elek.io Cloud answers the same either way, so a call that threw for an unknown address would be an enumeration oracle Core built itself.
- **The code is a `string`, not a number.** It has leading zeros, and `accountCodeSchema` does not hold it to the 6 digits elek.io Cloud sends, see the schema.

### Why the refusals map as they do

- **An unverified address is `Conflict`, not `PreconditionFailed`.** `PreconditionFailed` is what an unreachable Cloud throws, so a sign in form switching on it would ask for the code from the mail while offline. The credentials are valid and the account's state refuses them, which is what `Conflict` means elsewhere.
- **A code that is not the one sent is `Unauthorized` with a `reason`.** A code is a credential, so a wrong one is the same type a wrong password is, and `code_wrong`, `code_expired` and `code_used_up` are what tell an app whether to ask for the code again or to send a new one.
- **`signUp()` reads no refusal at all.** elek.io Cloud answers `200` with `token: null` for a free address and for one an account already holds, so the `422` the old mapping read is unreachable and reading it would be code nothing can run.
- **The `verification` outcome is the only one elek.io Cloud answers**, because it requires a confirmed address. It carries no account, because the `user` beside a taken address is made up, and handing it back would hand a caller an id that belongs to nobody. The `session` outcome stays for an elek.io Cloud that does not require one.

## The git calls

[`CloudGitAccess`](../src/util/cloudGit.ts) asks for git tokens through the same seam, `POST /management/v1/projects/{id}/git-token` and `PUT /management/v1/projects/{id}/git-access`, each with a `{}` body so an API that wants JSON gets it. Why it asks when it does is in [`git-credentials.md`](./git-credentials.md#core-answers-by-host-and-path).

| Answer | Type | Why |
| --- | --- | --- |
| `404 project_not_found` | `NotFound` | Nothing was granted, and the Project is not one this session can see |
| `409 git_access_changed` | asked once more, then `Conflict` | elek.io Cloud says access changed while it granted it and nothing landed, so asking again cannot duplicate anything |
| `429` | `RateLimited` | Core asks nothing more for git until `Retry-After` passes, read by `CloudClient.notBefore` and capped at an hour so a long running host is never locked out |
| `502`, `504` | `PreconditionFailed` | elek.io Cloud could not reach the git host, an outage like an unreachable Cloud, so `provision()` keeps its offline fallback |

Every other refusal takes the shared mapping. The owner chose the backoff over asking on every git command, because Desktop fetches every three minutes for every Project and would otherwise spend the limit again each round.

`CloudClient.tokenGeneration` changes with the token. Whatever Core learned under one session, git tokens and grants and a backoff alike, is dropped when the generation moves, because the old session's tokens went with it.

## See also

- [`git-credentials.md`](./git-credentials.md) - the helper the git calls answer, and every decision behind it
- [`naming.md`](./naming.md#the-account) - why the account calls carry the names they do
- [`logging.md`](./logging.md) - why neither a body nor a credential may reach a log file
- [`error-handling-internals.md`](./error-handling-internals.md) - the boundary that logs a `CoreError` message
