# Logging

Core logs with winston through [`LogService`](../src/service/LogService.ts), to the console and to daily rotated files under `pathTo.logs`, kept 30 days.

A log file is read by the person whose machine wrote it, and it can be handed to someone else when they ask for help. Both of those make what goes into it a decision rather than an accident. Two invariants follow, and every new log call has to satisfy both.

## What a log file may contain

**Core's log files never contain what a User typed.**

Allowed, and wanted:

- ids, and the file paths Core builds from them, which is what makes a line resolvable against the repository
- what happened, when, and in what order
- counts, lengths, languages, versions, durations
- **a field slug**, which names a position in the content model rather than an object
- error types, messages and stacks Core itself raised

Never:

- the content of an Entry, an Asset or any other authored value
- **a name, or the slug made from one**: of a Project, Collection, Component, Entry, Asset, Contract or Destination. Anything a User typed that identifies one object, not only what they wrote into a field
- a User's name or email, including inside a git command line
- **a path the User chose**, such as the file an Asset was created from, which carries the name they gave it
- a credential: the remote access token, the elek.io Cloud token or a git token elek.io Cloud minted, which travel in memory, by argument or through Core's credential relay and never inside a file Core writes. A git host's name may appear, as `server.address`

**Names go even though they are not content.** They buy a reader nothing: every line already carries the id, and an id resolves to the object, its name included, the moment the repository is on hand. A name is the one part of a line that reads as somebody's words, and it is the part that survives being read by someone the User never expected to read it. So it goes, and the ids stay.

**A slug is a name**, and that it looks mechanical is not the test. It is `slug()` of a string a User typed, so it goes for the reason the name does. What separates the two kinds is what the string names:

- An **entity slug** names one object, which has an id. The id is already on the line and resolves to the slug, so the slug buys a reader nothing.
- A **field slug** names a position in the content model. It is the same string for every Entry in the Collection, and it is what a record says instead of the values: `elek.entry.value.slugs` is the shape, the values would be the payload.

**A path splits the same way.** `projects/<uuid>/collections/<uuid>/<uuid>.json` is ids and separators, so it is the line's join against the repository. `/home/nils/Pictures/Urlaub in Italien 2024.png`, handed to `assets.create`, is a name a person gave a file. Core builds the first and the User picked the second.

Two things are allowed that look like they should not be:

- **The absolute data directory**, because it is the reader's own machine. Anything that ships a log file elsewhere is responsible for scrubbing the home directory prefix out of it.
- **Stacks from uncaught exceptions**, which winston writes through its own handler. Core did not author that text and cannot type it, so it is the one record whose contents are not decidable at the call site.

### Core's log files, not everything Core prints

The invariant is about the files under `pathTo.logs`. It does not cover output Core writes through a **host's** logger, which is a different surface: terminal output during that developer's own build, on their own machine, never written to a file.

Two places do that on purpose and keep their names:

- [`astro/loaders.ts`](../src/astro/loaders.ts), every line of which takes the `context.logger` Astro hands a loader, [`logReadingProject`](../src/astro/core.ts) included. Its `Reading Project "Website" version 1.4.0 (Release tag)` line is documented consumer behavior in [`usage.md`](../docs/usage.md#provisioning-in-ci-with-elek).
- [`index.astro.ts`](../src/index.astro.ts), which uses the `logger` Astro hands to `astro:config:setup`.

A build that will not say which Project it read is worse at its job, and none of that output leaves the machine.

The same surface is why the Assets loader may name each file it made public by its address on the site:

- An address below the public directory is public by construction, so naming it in the developer's own build output tells them nothing the site does not already tell the world.
- It never reaches a log file. An Asset's file is named by its slug, which a User typed, and the site already shows that slug to the world in the address.

`ELEK_IO_LOG_LEVEL` configures `core.logger`, so it reaches none of those lines. [`usage.md`](../docs/usage.md#astro-integration) states that to a consumer and [`astro-entry.md`](./astro-entry.md) holds why they stay on Astro's logger, so moving one of them is a documentation change as much as a code change.

So the test for a call site is not "does it mention a name" but **"does it go through `core.logger`"**.

### Enforced at the call site, not at the sink

An error tracker guesses at the objects it is handed, because it does not own the code that produced them. Core writes every one of its own log calls, so the safe set is decidable rather than guessable, and a matcher that has to be right every time is not the mechanism.

Pattern matching is a backstop for records Core did not author, which is a short list: elek.io Desktop's `meta` arriving over IPC, and winston's uncaught exception records. Those are scrubbed when a log file is [handed over](#handing-a-log-file-over), not when it is written.

Practically: **log the shape, never the payload.** For a migration bug, "12 Values, languages `en` and `de`, changed `title` and `body`" is more diagnostic than the bodies and gives nothing away. Where the content already exists somewhere better, point at it instead of copying it. Git history holds every entity file at the exact commit, which is a stronger record than a log line can be.

### Redacting a command line

Core hands git the User's identity through the environment of each command, see [`git-identity.md`](./git-identity.md), so no command line Core builds carries one. A command line is still the first place an identity would land if that changed.

[`redactGitArgs`](../src/util/git.ts) is the backstop. It takes the `--author` of a commit, the values of `config user.name` and `user.email`, and credentials embedded in a remote URL out of a git command before it reaches a log record or an error message. Ids, paths and flags pass through untouched. Anything that builds a string from git arguments has to go through it.

### One helper decides what a log hides in an address

A remote address can carry a user and a password, which git accepts and [`git-credentials.md`](./git-credentials.md) rejects as a way to authenticate. The elek.io Cloud address an option or `ELEK_IO_CLOUD_URL` configures can carry them too.

[`redactUrlCredentials`](../src/util/git.ts) is the one place that decides what a log hides, for [`redactGitArgs`](#redacting-a-command-line), for the masker a tail runs and for every message naming either address, so none of them can disagree.

- It takes the userinfo of a `scheme://` address up to the **last** `@` of its authority. Everything before that one is the credential or part of one whichever `@` the client reads as the delimiter, so a password holding an `@` goes whole rather than in half, and a host name holds none for this to swallow.
- It stops at `?` and `#`, so an `@` in a query string is not mistaken for one.
- The SSH shorthand `git@host:org/repo` has no scheme, so its user stays. There the user is part of the address.
- It finds the `://` first and reads the scheme backwards from it. Matching the scheme first retries from every position of the text, which is quadratic on the long strings a masker is handed, a stack or a whole log line.
- The host and the path stay, which is what makes the line worth reading. Where a message has nothing to add beyond the address the caller just passed, it leaves the address out instead, per the call site rule below.

It is not [`addressCredential`](../src/util/gitAddress.ts), which decides which part of an address Core refuses it for and a host masks on a form. The two readings are kept apart on purpose:

|  | `redactUrlCredentials` | `addressCredential` |
| --- | --- | --- |
| Hides | the whole user information of every `scheme://` address in a text | the secret part of one address |
| So `ssh://anna@host` | loses `anna`, which a log has no use for | carries no credential, because there `anna` is the login name |
| Reads | a text of any length, a stack or a whole log line | one address |

### An error message has two audiences

A `CoreError` message is written for whoever made the call, and [`AbstractService`](../src/service/AbstractService.ts) logs it at the service boundary. So one string is read by a User in a dialog and by whoever the log file is handed to, under different rules.

The rule at a throw site is that **the message may not repeat the caller's own string back**. It rarely needs to: a slug clash names the id of the entity holding the slug, which the caller does not know, rather than the slug, which they just sent.

Zod is the exception, because an issue message is authored by whichever refinement raised it and a slug field answers with the canonical form of the Value it rejected. Those cannot be checked one at a time, so a Zod failure is logged as its shape, the path and code of each issue and nothing either said. The thrown error keeps the full message, and two strings reach one that way:

- the message a refinement authored, which can hold the Value it rejected
- the name of a key a props schema refuses, which the caller just sent, where the file holds only the path of the object it sat in and the code, such as `Validation failed at <root> (unrecognized_keys)`

### Text Core did not author goes on the cause

Two things a `CoreError` is built from are written by something other than Core, and neither can be checked at the throw site.

- **What git printed.** git echoes the offending argument back, so a failed `commit --author=` puts the User's name and email on its own stderr. **git's output is localized**, so the same failure reads `fatal: --author '...' is not ...` on one machine and `Schwerwiegend: --author '...' ist nicht ...` on another.
- **What `JSON.parse` quoted.** V8 puts a window of about sixteen characters of the input into its own message, and for an entity file that window is authored content.

Both go on the error's `cause`, which is thrown and never logged. The message keeps what a reader can act on and Core can vouch for: the redacted command and the exit code, or the path of the file that would not parse.

Two alternatives were rejected:

- **Redacting the text.** Any pattern that matches git's English phrasing is already wrong on a German or Japanese machine, and the same holds for a V8 message under a different engine. A redaction that has to be right every time is not the mechanism, per [enforcing at the call site](#enforced-at-the-call-site-not-at-the-sink).
- **Stripping it at the boundary, the way a Zod failure is stripped.** `boundaryMessage` guards `logBoundaryError` and nothing else. Eleven `warn` and `error` calls interpolate a raw `error.message`, so a message that is only safe at one sink is not safe.

The cost is that git's own words no longer reach a caller through `error.message`. `error.cause` carries them, and the local API already serves `err.cause.stack`, so the diagnostic is still there for whoever debugs it.

### The API logs a route, never a URL

A request URL is not Core's to write down. Its path carries whatever the caller put in a `{collectionIdOrSlug}` segment, and its query string carries anything at all, since nothing strips a parameter a route did not declare. A local API is reachable by any process on the machine, so neither is bounded by what Core itself would log.

[`requestResponseLogger`](../src/api/middleware/requestResponseLogger.ts) writes the matched route pattern as `http.route` instead, which is a constant from the route table. What a reader resolves the request by are the ids, so they are written alongside it:

- a path parameter, when it parses as a UUID. `c.req.param` hands back the raw segment whether or not the route's schema accepted it, so the check is what keeps a rejected request from logging what was rejected.
- the Collection or Component id a route resolved, which the handler leaves in `c.var` for the response record. The logger runs before the slug is resolved and may not write it, so this is how a slug lookup stays resolvable.
- `elek.request.lookup`, saying whether the caller addressed the object by `slug` or by `id`. Without it every request reads as an id lookup and a reader debugging a slug is misled.

The slug that did not resolve is still in the `NotFound` the caller gets back. The log file is the copy that goes to someone else, and that one does not need it.

## The record shape

A log file is one JSON object per line, following the [OpenTelemetry Logs Data Model](https://opentelemetry.io/docs/specs/otel/logs/data-model/) with [Semantic Convention](https://opentelemetry.io/docs/specs/semconv/) attribute names.

No `@opentelemetry/*` package is involved. The shape is nearly free and expensive to change later, and the SDK is a dependency Core does not need until there is a collector to send to.

```json
{
  "timestamp": "2026-08-21T14:02:11.000Z",
  "level": "info",
  "severityNumber": 9,
  "message": "Created file \"~/elek.io/projects/<uuid>/collections/<uuid>/<uuid>.json\"",
  "resource": {
    "service.name": "core",
    "service.version": "0.24.0",
    "os.type": "linux",
    "host.arch": "amd64"
  },
  "attributes": { "file.path": "..." }
}
```

| Key | OpenTelemetry | Note |
| --- | --- | --- |
| `timestamp` | `Timestamp` | ISO 8601 UTC |
| `level` | `SeverityText` | winston's own field name |
| `severityNumber` | `SeverityNumber` | see the level table below, 0 for a level Core does not know |
| `message` | `Body` | winston's own field name |
| `resource` | `Resource` | what emitted the record |
| `attributes` | `Attributes` | flat dotted keys, omitted when there are none |
| absent | `TraceId`, `SpanId`, `TraceFlags` | reserved in [`logSchema.ts`](../src/schema/logSchema.ts), unset until an OpenTelemetry SDK fills them |

**`level` and `message` keep their winston names, everything Core owns takes the OpenTelemetry one.** Those two are what a winston to OTel bridge maps to `SeverityText` and `Body` already, so renaming them would be work with no reader. `source` and `meta` were Core's own inventions, so they became `resource['service.name']` and `attributes`.

Two of the Resource keys need care:

- `service.name` is the `source` of the call, which is how a record elek.io Desktop logged through Core stays distinguishable.
- `os.type` and `host.arch` carry the Semantic Convention value rather than the Node one, so `win32` is written as `windows` and `x64` as `amd64`. A Semantic Convention name has to carry a Semantic Convention value, otherwise the name is a lie to whatever reads it later.

`service.version` is Core's own version on Core's own records. Core cannot read the version of a host that logs through it, so a host declares one through `log.hostVersion` and Core writes it on that host's records only.

A host that declares nothing leaves those records unversioned rather than borrowing Core's, which would read as a lie in exactly the way above. The option is validated as semver at construction, because `logRecordSchema` validates `service.version` on the way back in, and an unparseable one would make every record of that run invisible to `tail()`.

That matters for a log file handed over on its own. A report carries the host's version in its body, but somebody who zips `<dataDir>/logs` and mails it sends no body, and without this the file says only which platform it came from.

### Attributes are flat and dotted

OpenTelemetry Attributes may nest, and Semantic Conventions do not: `http.request.method`, `code.function.name`, `file.path`. Core follows the convention, uses a Semantic Convention name where one exists and the `elek.` namespace for the rest.

The reason is not only convention. `meta: { previous: <whole EntryFile> }` is legal OTel and still unsendable, whereas `elek.entry.value.count` and `elek.entry.value.slugs` are both the conventional shape and the shape that gives nothing away. Flattening an attribute and writing down what a payload was are the same edit.

The names that carry weight:

| Attribute | What it replaced |
| --- | --- |
| `error.type`, `code.function.name` | the `[BadRequest] (Asset.create)` prefix `AbstractService` packed into a message |
| `exception.type`, `exception.message`, `exception.stacktrace` | winston's own uncaught exception fields |
| `elek.project.id`, `elek.collection.id`, `elek.object.type`, `elek.object.id`, `elek.method` | ids that were only readable by parsing a message string |
| `http.route` | `url.full` on the API request logger, which carried a slug segment and any query string a caller sent |
| `file.path`, `file.name`, `file.directory` | the same, for the file a line is about |

The commit line carries the same ids the commit itself carries as trailers (`Method`, `Object-Type`, `Object-Id`, `Collection-Id`), so a log line and the commit it produced join without either being parsed.

### The vocabulary is declared

An attribute key would otherwise be a free string. `'file.paht'`, a camelCase relapse or a nested object all write themselves into a log file and are found by nobody, because the line still parses and the query for it just comes back empty. The record shape cannot drift, a vocabulary can.

So every name Core writes is listed in [`logAttributeNames`](../src/schema/logSchema.ts), grouped by where it comes from, and **`LogProps` accepts only those names for a `source: 'core'` record**:

- A name nobody declared fails `tsc`, at the call site, before it ever reaches a file.
- Adding one means adding it to the list, which is the point. The list is short, it sits next to the schema, and picking a group forces the question of whether a convention already exists for it.

`LogProps` is a discriminated union on `source`, so a host logging through `core.logger` keeps a free `meta`. Core cannot type what arrives over IPC, and the sink scrubs it instead.

`logSchema` is the runtime guard and keeps that `meta` free too, because a logger that throws over a misspelled attribute name is worse than a wrong key in a file. The type only ever narrows what the schema already accepts. Its own three keys are closed though, and a key beside them is refused with Zod's error rather than a `CoreError`.

Two paths a type cannot see, both closed the same way:

- An object built into a variable and logged later loses TypeScript's excess property check, so [`requestResponseLogger`](../src/api/middleware/requestResponseLogger.ts) annotates its record `LogProps` at the declaration.
- Attributes handed through another type are checked against that type, so `GitService`'s per command `attributes` option is `LogAttributes` rather than a free record.

[`logSweep.test.ts`](../src/service/logSweep.test.ts) is the backstop underneath both: it fails on any key that reached a log file and is not on the list.

### The record is an allowlist

[`toLogRecord`](../src/service/LogService.ts) builds the record key by key. Nothing reaches a log file because it happened to be sitting on winston's info object.

That matters most for the records Core did not author. winston's uncaught exception record carries `process.cwd`, `process.execPath`, `process.argv`, an `os` block and a parsed stack trace, none of which Core wrote and two of which are the account name and an arbitrary command line.

What is kept is the exception type, its message and its stack, as `exception.*` attributes, with the stack taken out of the message so the message stays one line.

## What each level means

Taken from the [OpenTelemetry log data model](https://opentelemetry.io/docs/specs/otel/logs/data-model/), so the rule is objective rather than a matter of taste.

| Level | OpenTelemetry | `SeverityNumber` | In Core |
| --- | --- | --- | --- |
| `debug` | "A debugging event" | 5 | How something happened. Reads, cache decisions, internal steps |
| `info` | "An informational event. Indicates that an event happened" | 9 | **What happened.** Every mutation of a file, a Project or a remote |
| `warn` | "Not an error but is likely more important than an informational event" | 13 | Something anomalous that Core recovered from |
| `error` | "Something went wrong" | 17 | A `CoreError` at a service boundary, or a failure Core could not recover from |

**`info` is the load bearing line.** A packaged elek.io Desktop runs Core at `info`, so `info` is the whole of what a real User's machine records. The test for a call site is one question: _if this line is missing, can someone reconstruct what the User did?_

Creating, updating or deleting a file is that line. A cache hit is not.

### Every file mutation is logged in one place

[`JsonFileService`](../src/service/JsonFileService.ts) has `create`, `read`, `update` and `delete`, and each of the three that write logs at `info`. Nothing reaches past it to `Fs.remove`, which is how deleting an Entry, a Collection or a whole Project used to leave no trace at any level while the commit that followed sat at `debug`.

`delete` takes a file or a folder and also drops what it removed from the file cache, including everything below a folder. The cache is keyed by path, so a file read before it was deleted would otherwise still be handed out.

The one exception is the rollback cleanup in [`AbstractEntityService`](../src/service/AbstractEntityService.ts), which logs on failure and undoes a mutation that never completed. A successful rollback is not something the User did.

### git commands split by what they do

One rule, applied to the verb: a command that changes a repository, a remote or the git configuration is `info`, a command that only asks it something is `debug`.

- The record of what happened, at `info`: `commit`, `add`, `push`, `pull`, `fetch`, `clone`, `init`, `merge`, `rebase`, `reset`, `switch`, `lfs` transfers, `remote add`, `config --local` writes, and creating or deleting a branch or tag.
- How it happened, at `debug`: `status`, `log`, `rev-parse`, `merge-base`, `ls-remote`, `cat-file`, `branch --list`, `remote get-url`, `config --get`, `--version` and `--exec-path`.

[`isMutatingGitCommand`](../src/util/git.ts) decides it, and **a command it does not know counts as a mutation**. A command added later and never classified then shows up as a noisy line rather than as a line that should have been there and is not.

**Duration is never an input to the level.** It is a value on the record. A rule that logged any git command taking 100ms or more as a warning meant every clone, merge and LFS transfer on Windows and Intel macOS during entirely normal operation, per the platform latencies in [`testing.md`](./testing.md). A slow operation is not an anomaly, it is a slow operation on a slow machine.

## Process error handlers

`handleExceptions` on a transport is what makes winston call `process.on('uncaughtException')`, so it is how a library ends up owning its host's error handling. `log.hasProcessErrorHandlers` controls it. It defaults to `true`, which is what Core has always done, and the Astro entry sets it to `false` because inside a build the host owns the process.

**Only the rotating file may handle exceptions and rejections, never the console.** winston writes an uncaught exception to every transport that declares them. A console write that fails is itself a new uncaught exception, which winston writes to the console again, and the cycle runs as fast as the event loop allows.

It is not hypothetical: an Astro build whose stdout pipe had closed produced 20789 records in 13 minutes, peaking at 5450 a second. The file transport cannot join that cycle, because the sink it writes to is not the one that failed. [`createTransports`](../src/service/LogService.ts) is exported so this policy can be asserted directly, and `LogService.test.ts` does.

## Closing the logger

`close()` answers which part of the close never ended rather than a bare false, because `dispose()`'s `logger` step is the one step no record of its own can name: the stream such a record would go to is the stream that is ending. A cleanup that stalled there could say no more than `logger`, which is all the `macos-15` run of 2026-11-02 left behind.

The parts are the two transports and winston itself, because those are the three ends a close waits on:

| Part | Its end comes when |
| --- | --- |
| `file` | the rotating file transport ended its own stream, which does not wait for the log file's handle |
| `console` | the logger's pipe to it ended, which does not wait for the other transports |
| `logger` | winston confirmed the close, which it only does once every transport still piped to it has ended |

Three rules hold:

- **The report carries a code, never a message.** A rotation error's message names the log file, a log directory sits under the home directory by default, and `dispose()` hands a stall to a host unscrubbed. [`logClosePartNames`](../src/util/log.ts) is what turns a part into the words a person reads, and the record of a failure reads a part by those same words.
  - [`core.logger.fileErrors()`](../src/service/LogService.ts) carries those same codes for the log file alone, a name where an error has no code included, at any time rather than at a close.
- **An error takes its transport out of the logger.** Node unpipes a transport that emits `error`, and `winston-transport` calls the transport's `close` on that unpipe, which is what makes the rotating file emit `finish`. So a close that reports an error is a close that finished, unless something else stalled it, and `errors` is reported either way rather than only on a stall.
  - winston 3.19.0 adds the transport back before it re-emits, and the `finish` that close causes unpipes it a second time. So the log file is out of the logger either way, and no record reaches it after an error of its transport.
  - A record that meets the re-added transport raises `ERR_STREAM_WRITE_AFTER_END` on the stream the close ended, which is why the listener records a label rather than swallowing one.
  - An error of the write stream takes no transport out, so the transport stays piped and the next rotation opens a new `fs` stream. Records reach the log file again from there, once the cause has cleared.
  - A report carries `errors` for every error a transport raises, because Core survives each of them. It carries no error of the log file's own write stream, and `fileErrors()` carries those instead.
- **A part that ended is never reported.** Each part's own `finish` is recorded as it arrives, the transports from the moment the logger is built and winston from the close itself, so a part whose end came while Core ran is no part a stall names. A close winston confirmed reports no part at all, so a named part reads as a cause rather than as a list of everything involved.

## An error of the log file

**Core survives every error of its own log file, and says what it was.** An unheard error of a log file ends the host about 10ms later, silently under the default `log.hasProcessErrorHandlers`, which costs whoever uses it whatever they have not saved. A log file is a diagnostic, so nothing about it may end the application it writes for.

Core hears each of the four places one is raised, because no one event carries them all:

| What raises it | Where Core hears it | What it is |
| --- | --- | --- |
| The transport, from its archive and removal branches | the `error` event of Core's own winston logger, which winston re-emits every transport's error on | a gzip that cannot read or write, and a removal past `maxFiles` that cannot unlink |
| The rotating file's own write stream | the `error` event of `rotatingFile.logStream` | a log file that cannot be opened or written at all, and the ended stream a failed rotation leaves |
| The rotating file's `log`, by throwing | the wrapper `createRotatingFile` puts around it, which answers the write callback with the error | a rotation whose `mkDirForFile` throws, which no event carries at all |
| The stream the console transport writes to | the `error` event of `process.stdout`, which Node maps `console._stdout` onto | a pipe whose reader went away, which raises on neither the transport nor the logger |

`winston-daily-rotate-file` never passes the second one on to its transport, and [`file-stream-rotator`](https://github.com/rogerc/file-stream-rotator) bubbles what the `fs` stream raised onto that stream and no further. So a `logs` directory Core cannot write in reaches no listener of the logger at all.

Four rules hold:

- **The label only, on the console, for every host.** Core writes each failure as an `error` record naming the part and the label, which the CLI's user and a build's output read with no subscription. The message of an `fs` error names the log file's own path, and this record reaches a console rather than only the file written for the machine it is on.
  - The log file's own line says what follows it, `Error on the log file: ENOTDIR. elek.io Core goes on, and only its diagnostics are incomplete.`, because a person reading a build's output has no other way to tell whether what they ran is still good.
- **One record per distinct label.** The record is written through the logger, so a log file that failed raises again on the record naming it. The second label is the last one, which bounds a real failure to two lines rather than to a cycle.
- **The rotating file answers its write callback, whatever it raised.** winston answers none for a transport that throws out of `log`, which leaves that transport writing, every later record in its queue and the close giving up on it after its bound. The wrapper answers it with the error instead, which sends it the way every other error of a transport goes.
  - The console transport carries no wrapper, so a throw out of its own `log` stalls it that way.
- **Core does not repair the log file.** It neither reopens it, moves it nor writes it elsewhere, and a log file it cannot open leaves it logging through the console alone. The application decides what to tell a person: Core finds and names the failure, an application words it.
  - An error of a transport takes that transport out of the logger, so later records reach the console alone. An error of the write stream leaves it in, so the next rotation writes the file again once the cause has cleared.
  - **Core hands the process handlers back the moment the log file fails.** winston writes an uncaught exception to no transport that declares none, so keeping its handler leaves a broken application running with the error written nowhere. Node's own default ends it and prints the stack, which is what a host without Core gets.

## Handing a log file over

[`core.logger.tail()`](../src/service/LogService.ts) reads the last 24 hours of log files back as one gzipped blob, which is what a report attaches when a User consented to it. `saveTail()` writes the same window as a plain text file, which is what a "save my diagnostics" button needs with no network. Both are public rather than inside the reporting service.

The window comes back in order, oldest record first, because [replay is the point](#what-a-log-file-may-contain): a tail plus the repository says what the User did, in order, with the commit for every step. Ids, paths and timestamps stay exact for the same reason. Only the account name comes out of a path.

### The sink scrubs what the call site could not decide

Core's own records are already safe, since [that is decided where they are written](#enforced-at-the-call-site-not-at-the-sink). What the sink adds is the short list of things a call site never saw:

| What | Why it is here rather than at the write site |
| --- | --- |
| The home directory prefix, replaced by `~` | The absolute path is allowed in a file on the reader's own machine, not in a copy of it |
| Key names on Sentry's default denylist | The `meta` a host hands `core.logger` arrives over IPC with a shape Core cannot type |
| A git signature on a command line | The backstop under [`redactGitArgs`](#redacting-a-command-line) |
| A credential in a URL, an address anywhere | Uncaught exception text is the one record Core did not author at all |

The denylist runs over every record rather than only a host's. A Core attribute whose name matches one of these would be a leak rather than a false positive, and `logTail.test.ts` asserts that no name in `logAttributeNames` matches, so it cannot quietly start dropping something Core meant to write.

Three rules the scrubbers follow:

- **Redact, do not remove.** An absence reads as "this did not happen" and the reader draws the wrong conclusion, so what came out says what it was: `[redacted]`, `[email]`, `~`.
  - A record that was changed carries `redaction.masked.count` and `redaction.redacted.count`, the two the OpenTelemetry Collector's redaction processor stamps, so a reader can tell a deliberate gap from an empty one.
- **Never hash, rotate or truncate an id.** Hashing buys correlation without the value, which is the right trade for a name and the wrong one here. The ids are the join against the repository, and that join is what makes a tail worth reading at all.
- **A tail is personal data whatever the scrubbers do.** Data attributable to a person "by the use of additional information" is pseudonymised under GDPR Article 4(5), and pseudonymised data is still personal data. Scrubbing lowers what a report carries, it does not move it out of the category. Retention is the control, not redaction.

### The masker is public, so an application keeps no copy of it

`core.logger.mask()` runs the masker over any string, for an application showing text Core wrote: an error screen, a copied stack, a dialog. The alternative was each application writing these rules again, and a second copy of a rule about a secret is a second place for it to be wrong.

Three shapes the rules carry because of that reader, each a stack frame or a line of git output rather than a log record:

- **The home directory percent encoded**, inside a `file://` address. A renderer loaded with `loadFile` puts its own frames there, and a per user install sits under the home folder, so a space or an umlaut in the account name arrives as `%20` or `%C3%B6`. Matched in that spelling too, next to the two separator spellings.
- **An address a colon follows**, which is how git reports a refusal: `mara@autohaus-ebersfelde.de: Permission denied`. The SSH shorthand is the same shape with a path on the colon, `git@github.com:org/repo`, and stays.
- **No Project and no User**, and it throws on no string. It is reached off `core.logger` rather than a service, so an application can mask before it has either.

It masks a shape, never a meaning. A token on its own, a name a User typed and the content of an Entry pass through it untouched, which is why the call site rule above is still where a leak is decided.

### The saved file says in words what the blob answers in fields

`tail()` answers `from`, `to` and `isTruncated` beside the records. A file has no fields, and whoever opens it reads the window from nowhere else, so `saveTail()` writes a comment header above the records, which is [redact, do not remove](#the-sink-scrubs-what-the-call-site-could-not-decide) applied to the window.

It states each gap either way, because an absent line would read as nothing lost:

- The oldest records the ceiling dropped.
- The lines no record came out of.
- The log files whose read stopped before their end.

Two shapes were measured against `jq` and against a reader gating on `logRecordSchema`, which is what Core's own does:

| Shape | What it costs |
| --- | --- |
| A first JSON line holding the three | `jq` reads the whole file, and the person it is written for reads three key names rather than a sentence |
| Comment lines | `jq` wants `grep -v '^#'` ahead of it, and a gating reader skips them as it skips any line that is not a record |

The file is plain text because a person reads what they attach, so the sentence won over the key names. Nothing in Core or in an application on it reads the file back, and a header record of its own was rejected: no line of this file may claim to be something a log file held.

**One collector, two callers.** `collectTail()` holds the marker, the window, the collapse and the ceiling. `tail()` gzips what it returns and `saveTail()` writes it, so a scrubber can never be missing from one of them.

### Collapsing what repeated is the algorithm

A measured day was 78 MB, and 67% of it was one `uncaughtException: write EPIPE` stack repeating at up to 5450 records a second. Collapsing a run of identical records into the first of them plus `elek.log.repeat.count` and `elek.log.repeat.last_timestamp` took that day to 0.04 MB without dropping anything a reader needs, and 4 KB once gzipped. An ordinary day is 1 to 25 KB.

That is why there is no trim loop. `TAIL_MAX_BYTES` is a safety valve rather than a working limit, the oldest records go first when it bites, and `isTruncated` says so. It is also why the collapse happens during the read: 78 MB read into memory to collapse it afterwards defeats the point, so each file is streamed line by line and gunzipped on the way.

### Reading the directory

- **Key off the extension, never off the date.** The transport only gzips on a rotation event while the process is running, so closing the app and reopening it the next day leaves yesterday's file plain forever.
- **A file is named after a local date, a record is stamped in UTC.** The file names decide only which of the 30 kept files are worth opening, padded by a day either side. The record's own timestamp is what decides whether it is in the window.
- **The `.*-audit.json` dotfile is not a log file.** It is the transport's own rotation state.
- **Scrub after `JSON.parse`, never against the raw text.** On Windows a path is backslashed and JSON escapes it as `\\`, so a scrub over raw text would have to understand the escaping and a scrub over parsed strings does not.
  - The home directory is matched case insensitively on Windows, where `C:\Users\Nils` and `C:\users\nils` both occur, in both separator spellings, and percent encoded as a `file://` address spells it.

### A line is a record or it is nothing

`logRecordSchema` is the gate. A line that does not parse as one is skipped, which covers the half written last line, a file that is not a log file, and anything an older Core wrote in a shape this one no longer knows.

**Nothing carries an older shape forward.** Core and the applications on it are alpha, so a reader that speaks two record shapes would be dead code the day it was written. When that stops being true, the thing to reach for is a version on the record, not a parser that guesses.

This is also why `logRecordSchema` must not be tightened past what a record actually is. It is the read contract, and it has to keep accepting the free `meta` a host logs through `core.logger` as `attributes`.

### The last lines can be missing

winston hands a record to a write stream and there is no per transport flush, so a tail collected right after a crash can stop short of the lines it was collected for.

`tail()` writes a `Collecting a log tail` marker and yields a macrotask before reading, which gives the stream a chance to drain and says in the file where the tail ended. That is a hedge, not a fix, and the residual gap is documented as a limitation rather than engineered around.

## Decisions worth not relitigating

**No second tier on the record.** A `local` field, written to the file but always dropped from anything shared, was designed and rejected:

- It would have let the upgrade path keep logging whole entity bodies locally, but the bodies are already in git history at the exact commit, which is the better record.
- A field whose only job is to hold things too sensitive to share is a place for such things to accumulate.

Revisit only if a concrete debugging need appears that git history cannot answer.

**Names, again.** elek.io Desktop's consent copy tells a User that a report may carry "the names of your Projects, Collections and files". Core keeps them out anyway, so it promises less than it is asked for, which is the safe direction. Do not add names back to match the copy.

**No `@opentelemetry/*` package, for now.** Checked against the real packages, not assumed:

- `@opentelemetry/semantic-conventions` would verify only the Semantic Convention names, and `file.path`, `file.name` and `file.directory` only from `/incubating`. It can never cover the `elek.` names, which are most of the vocabulary, and the Resource keys are already pinned by `logResourceSchema` as a closed object.
  - It is a dependency with no runtime cost and a monthly release cadence, for a minority of the vocabulary. `logAttributeNames` and its test cover all of it instead.
  - The Semantic Convention names, attributes and Resource keys alike, were verified by hand against semconv 1.43.0, and `os.type` and `host.arch` carry exactly the values that enumeration defines.
- `@opentelemetry/api-logs` does not describe this record. Its `LogRecord` has `timestamp?: TimeInput` in epoch nanoseconds, a `body`, a `severityText` and no per record Resource, so adopting it as the type would force the file format in the direction this document rejected.
  - It is also a `0.x` package that pulls `@opentelemetry/api` at runtime, for four numbers that already have a test.

Revisit when there is a collector to send to, which brings the SDK as a set and the conventions with it.

**The winston bridge maps the info object, not this record.** `@opentelemetry/winston-transport` is a second transport that reads winston's own `{ message, level, ...rest }` and turns everything left over into attributes. It never sees the file record, so the two are independent.

It also means a drop in would emit `attributes: { source: 'core', meta: { ... } }`, nested and wrong. Core's log calls put their attributes under `meta`, which is one level too deep for it. Making it the configuration step it should be needs a format that lifts `meta` onto the info object first. Worth knowing before anything is built on the assumption that it is free.

## Testing the invariants

Plant a string nothing else in the suite produces, exercise the path, and assert it never reaches `pathTo.logs`:

- [`logPrivacy.test.ts`](../src/service/logPrivacy.test.ts) does this for names.
- [`ProjectService.upgradeLogging.test.ts`](../src/service/ProjectService.upgradeLogging.test.ts) does it for authored Entry content.
- [`GitService.redaction.test.ts`](../src/service/GitService.redaction.test.ts) does it for the git signature.
- [`remoteCredentials.test.ts`](../src/service/remoteCredentials.test.ts) does it for a token in a remote address, against a git host over HTTP, which is the one way an address Core really clones from can carry one. The elek.io Cloud address is in there too, which `fetch` refuses outright, so the reachability message is the one that is handed it.

[`logSweep.test.ts`](../src/service/logSweep.test.ts) is the broad one. It runs create, update, delete, release, upgrade and synchronize with a sentinel in every place a User types one, the git identity included, then checks the log files for all of them at once. The attribute vocabulary check rides along, since both questions want the same setup.

**It drives the failure paths, not only the service calls.** A success path says nothing about the eleven `warn` and `error` calls that interpolate a raw `error.message` past `boundaryMessage`. That is how a fix on the Zod path left the git one open. So the sweep also runs, each with a sentinel in what it is handed:

- a git command that fails, failed by a `pre-commit` hook, which works on every platform and prints text of its own the way git echoes an argument back
- a file that will not parse
- a schema that rejects

The other half is what a log file has to contain rather than what it must not:

- [`logLevels.test.ts`](../src/service/logLevels.test.ts) runs a Core at `info`, the level a packaged elek.io Desktop runs at, and reads its log file back. Every file mutation and the commit are in it, no cache decision and no git command that only asked something is.
- [`LogService.record.test.ts`](../src/service/LogService.record.test.ts) covers the record shape, including that a field winston left on the info object does not reach the file.
- [`logTail.test.ts`](../src/service/logTail.test.ts) covers the third question, which is what may leave the machine once a log file is handed to someone else.
- [`LogService.test.ts`](../src/service/LogService.test.ts) runs an application of Core in a process of its own for each step of a rotation that fails, for a log file Core cannot open, for a logs directory it cannot make and for one it cannot write in, for a rotation that throws out of `log` and for a console whose reader went away, with the process error handlers on and off.
  - Only a process of its own answers it. What ends a host is `process.exit(1)` inside winston's exception handler, or an unhandled `error` event, and either ends a test worker just as silently.
  - Each case plants a real `fs` failure rather than emitting an error, and the host imports Core's source through a resolve hook it writes out itself, so no build stands between the test and the code.
  - A mode on a directory decides nothing about reading or writing a file on Windows, so the cases a mode plants are skipped there. The case that plants a file instead runs everywhere, and it is the one macOS answers with the rotator's own throw rather than on a stream.
  - Each host whose log file fails writes a record at every level once its failure is planted, because an application writes through all four and a Project operation writes a `debug` record for each git command that only asks the repository something.
- [`editsWhileTheLogFileFails.test.ts`](../src/service/editsWhileTheLogFileFails.test.ts) runs the Project calls that work goes through, creating, reading, renaming and reading again, on a Core whose log file cannot be opened and on a Core whose log file works, and reads the same answer off both.

A sentinel test is a scanner, and a scanner cannot prove absence. As a test that is the right trade: a false negative costs a missed case rather than a User's data, and it catches call sites added later, which is the failure mode review does not.

**Check that a new one can fail.** These tests pass whether or not the path they cover leaks, if the path is never reached. Log the sentinel deliberately once, watch the test go red, then take it out again.

## See also

- [`../docs/usage.md`](../docs/usage.md#log-files) - where log files land, and what a consumer finds in one
- [`astro-entry.md`](./astro-entry.md) - why a loader's lines stay on Astro's logger
- [`error-handling-internals.md`](./error-handling-internals.md) - the boundary that logs a validation failure
- [`testing.md`](./testing.md) - how the suite the sentinel tests belong to runs
