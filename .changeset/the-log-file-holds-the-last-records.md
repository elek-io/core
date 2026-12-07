---
'@elek-io/core': patch
---

**`dispose()` resolves once the log file holds the last records Core wrote.** The log file used to count as closed as soon as it had taken them, while they were still being written, so a host reading it right after `dispose()` could miss the last lines, and a host exiting there could lose them. `core.logger.close()` waits the same way.
