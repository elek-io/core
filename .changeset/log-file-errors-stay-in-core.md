---
'@elek-io/core': minor
---

**An error of Core's own log file no longer ends your application, and Core says what it was.** A rotation, an archive or a removal of a log file that failed used to exit the process with code 1 about 10ms later, silently under the default `log.hasProcessErrorHandlers`, so whatever was not saved was lost. A `logs` directory Core cannot write in ended every start the same way. Core now survives all of them, with the process error handlers on and off, and every other call keeps working.

- Core writes each failure on its own console as an `error` record naming the part and the code: `Error on the log file: ENOSPC. elek.io Core goes on, and only its diagnostics are incomplete.` A command line tool and a build show that line and go on, with nothing to subscribe to. It carries the code rather than the message, which names the log file's own path.
- `core.logger.fileErrors()` answers each distinct code the log file raised since Core started, or the error's name where it has none, for an application that tells a person its diagnostics are incomplete. It is empty while nothing failed.
- `core.logger.debug()`, `info()`, `warn()` and `error()` never throw for a log file that failed. A payload that is not valid still throws, as before.
- `core.logger.tail()` answers the records it could read. A log directory it cannot read holds no log file it can tail, so that answer carries no record rather than the `fs` error of the read, whose message names the directory.
- A console that cannot be written is the mirror of it. Your application keeps running and the log file holds an `Error on the console: EPIPE` record, because the sink that failed is not the one it writes to. That covers a pipe whose reader went away, which raises on the stream Node hands the console rather than on Core's logger.
- An uncaught error of your own application still ends it with the process error handlers on, which is what they are for. Only the log file handles them, and a log file that failed is no sink for one, so Core hands them back the moment it fails. Your own handling then takes the uncaught error, or Node's default prints its stack and ends your application.
- Core does not repair the log file. An error of a transport takes it out of the logger, so later records reach the console alone and the log file keeps the records that reached it, which can stop short of the last ones written. An error of the log file's own stream leaves the transport in place, so the next rotation writes the file again once the cause has cleared.
