---
'@elek-io/core': minor
---

**`core.logger.saveTail()` writes the log tail as a plain text file at the path your application hands it**, so a person can attach the file to a report and read what they send. No network is involved, and no gunzip step either.

```typescript
await core.logger.saveTail({ filePath: '/home/you/Desktop/elek-io-log.txt' });
```

- The file opens with a comment header saying what it is, which window it covers and what Core dropped or could not read, then carries the records below it, one JSON object per line. The oldest records the ceiling dropped, the lines no record came out of and the log files whose read stopped early are each stated either way.
- It holds what `core.logger.tail()` holds, because both collect the window through one reader: the same marker, the same 24 hours, the same collapsing of repeated records, the same size ceiling and the same scrubbers. A saved file is the same personal data, so ask for consent before you write one.
- For `filePath`, a relative path resolves against the working directory of the process, the parent folder has to exist, and a file already there is replaced.
- It throws `CoreError` of type `BadRequest` for props it refuses, and of type `Internal` for a folder that is missing, one that Core cannot write to, or a `filePath` that is a folder, naming the reason and the path. A log file of Core's own that it cannot read throws nothing, and the header counts it. A log directory it cannot read throws nothing either, and the file holds the header alone, with both counts at 0. Unlike the calls that write a record, it refuses props with a `CoreError` rather than with a `ZodError`.
- Core opens no Project to write it, so it works in read-only mode and on a provisioned copy. A `filePath` inside a Project is written like any other one, so your application checks where it sends the file.
- `saveLogTailSchema` and `SaveLogTailProps` are exported on the node entry and the browser entry.
