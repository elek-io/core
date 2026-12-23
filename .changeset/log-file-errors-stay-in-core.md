---
'@elek-io/core': minor
---

**An error of Core's own log file no longer ends your application, and Core says what it was.** A rotation, an archive or a removal of a log file that failed used to exit the process with code 1 about 10ms later, silently under the default `log.hasProcessErrorHandlers`, so whatever was not saved was lost. A `logs` directory the User cannot write ended every start the same way. Core now survives all of them, with the process error handlers on and off, and every other call keeps working.

- Core writes each failure on its own console as an `error` record naming the part and the code, such as `Error on the log file: ENOSPC`. A command line tool and a build show that line and go on, with nothing to subscribe to. It carries the code rather than the message, which names the log file's own path.
- `core.logger.fileErrors()` answers each distinct code the log file raised since Core started, for an application that tells a person its diagnostics are incomplete. It is empty while nothing failed.
- `core.logger.debug()`, `info()`, `warn()` and `error()` never throw for a log file that failed. A payload that is not valid still throws, as before.
- A console that cannot be written is the mirror of it. Your application keeps running and the log file holds an `Error on the console: EPIPE` record, because the sink that failed is not the one it writes to.
- An uncaught error of your own application still ends it with the process error handlers on, which is what they are for.
- Core does not repair the log file. Records written after the failure reach the console alone, and the log file keeps the records that reached it, which can stop short of the last ones written.
