---
'@elek-io/core': minor
---

Core now says which part of closing the logger never finished, where it used to give up on that step and name nothing inside it.

**`dispose()` answers `loggerStall` beside `stalledSteps`.** It is `null` when the logger closed, and otherwise carries `waitingFor`, the parts whose own end never came, and `errors`, the codes the transports raised. The `logger` step is the one step that leaves no `warn` record behind, because the stream such a record would go to is the stream that is ending, so until now a host reporting it could say no more than the word `logger`. A stuck log file now reads as `['file', 'logger']`: the transport that stopped coming back, and winston waiting on it.

- The parts are `file` for the rotating log file, `console` for the console and `logger` for winston confirming both. `logClosePartNames` holds the words for them, like `disposeStepNames` does for a step.
- `errors` carries an error's `code`, or its `name` where it has none, and never its message, which names the log file's own path. It is usually empty, because a transport that raises is unpiped from the logger and stops being something the close waits for.
- The bound is unchanged. Each step of `dispose()` still gets 5,000ms, and the logger's close is given up on inside it rather than bounded twice.

**`core.logger.close()` answers `LogCloseResult`, `{ isFinished, waitingFor, errors }`, instead of a boolean.** `isFinished` is the boolean it used to resolve, so a caller reading the old return value reads `isFinished` now. A condition on the result itself, `if (await core.logger.close())`, is where the compiler stays silent: it still type-checks and is now true whatever the close reached, so read it as `isFinished`. A close winston confirmed reports no part and no stalled `logger` step.
