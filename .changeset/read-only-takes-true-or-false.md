---
'@elek-io/core': minor
---

**`ELEK_IO_READ_ONLY` takes `true` and `false`, and refuses anything else.** A value Core does not know used to count as false, so `TRUE`, `1` or `yes` left Core writing where it was meant to only read. Such a value now stops the constructor with a `CoreError` of type `BadRequest`, naming both values it takes and the one it got. An empty or whitespace-only value still counts as unset, and the `isReadOnly` option still wins over the variable.

**One refusal names every unusable `ELEK_IO_` value.** The constructor used to throw at the first one it read, so an environment with two mistakes in it took two runs to find them both.
