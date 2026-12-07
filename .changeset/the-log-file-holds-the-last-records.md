---
'@elek-io/core': patch
---

**`dispose()` waits up to 5,000ms for the log file to hold the last records Core wrote.** The log file used to count as closed as soon as it had taken them, while they were still being written, so a host reading it right after `dispose()` could miss the last lines, and a host exiting there could lose them. A file slower than that bound stalls the step, and `dispose()` resolves with `logger` in `stalledSteps` and `file` in `loggerStall.waitingFor`, so check `stalledSteps` before relying on the last records being there. `core.logger.close()` waits the same way, and answers `isFinished: false` when the file did not finish in time.
