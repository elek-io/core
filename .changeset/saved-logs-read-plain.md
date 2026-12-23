---
'@elek-io/core': minor
---

**`core.logger.saveTail()` writes the log tail as a plain text file where your application's User picked**, so they can attach it to a report and read what they send. No network is involved, and no gunzip step either.

```typescript
await core.logger.saveTail({ filePath: '/home/you/Desktop/elek-io-log.txt' });
```

- The file opens with three comment lines saying what it is, which window it covers and whether the oldest records went, then carries the records below them, one JSON object per line.
- It holds what `core.logger.tail()` holds, because both collect the window through one reader: the same marker, the same 24 hours, the same collapsing of repeated records, the same size ceiling and the same scrubbers. A saved file is the same personal data, so ask for consent before you write one.
- `filePath` has the contract of `core.assets.save()`. A relative path resolves against the working directory of the process, the parent folder has to exist, and a file already there is replaced.
- It throws `CoreError` of type `BadRequest` for props it refuses, and of type `Internal` for a folder that is missing or that Core cannot write to, naming the reason and the path. Unlike the calls that write a record, it refuses props with a `CoreError` rather than with a `ZodError`.
- It writes nothing inside a Project, so it works in read-only mode and on a provisioned copy.
- `saveLogTailSchema` and `SaveLogTailProps` are exported on the node entry and the browser entry.
