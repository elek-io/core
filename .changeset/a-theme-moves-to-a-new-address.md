---
'@elek-io/core': minor
---

**A theme that moved keeps every website on it.** `core.contracts.update({ projectId, id, origin })` changes the git address a Project keeps for a theme, and `elek website:move --project <id> --name <website> --theme <address>` does it in one command. Every website on that theme follows, each keeping its Mapping, the version it uses and the version that waits.

```bash
elek website:move --project <id> --name autohaus-ebersfelde.de --theme https://git.pagelkau.example/dealer-site.git
```

- Core reads the new address with your own git access and checks there every version the Project keeps a copy of. A version it does not tag, carries another Contract at, or tags without a Contract of that version, is refused with `BadRequest` naming every such version, and an address another Contract of the Project comes from with `Conflict` naming every Contract that comes from it.
- The address the theme came from stays in the Project's history, in the commits written before the move. The command names every other website of the Project that moved with it.
- See [`destinations.md`](https://github.com/elek-io/core/blob/main/docs/destinations.md#moving-a-theme-to-another-address).
