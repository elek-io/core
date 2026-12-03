---
'@elek-io/core': minor
---

**An address is confirmed and a password is reset with a code from the email**, through three new calls on `core.cloud.account`. elek.io Cloud mails a 6 digit code and serves no page a link could land on, so an app asks for the code and never opens a browser.

```typescript
// Creating an account mails a code to the address, and answers no session.
const result = await core.cloud.account.signUp({
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  password: 'correct-horse-battery-staple',
});
// result.outcome is 'verification'

// The code confirms the address and signs in, so nobody types the password twice.
const session = await core.cloud.account.verifyEmail({
  email: 'ada@example.com',
  code: '042173',
});
```

A forgotten password takes two calls, because elek.io Cloud answers no session for the second one:

```typescript
await core.cloud.account.requestPasswordReset({ email: 'ada@example.com' });

await core.cloud.account.resetPassword({
  email: 'ada@example.com',
  code: '042173',
  password: 'a-different-correct-horse-battery',
});
// Sign in with the address and the new password the app already holds.
await core.cloud.account.signIn({
  email: 'ada@example.com',
  password: 'a-different-correct-horse-battery',
});
```

What each call does:

- `verifyEmail({ email, code })` answers a `CloudSession`, keeps its token and sets the `cloud` User, exactly as `signIn()` does.
- `requestPasswordReset({ email })` resolves whether or not an account holds the address, because elek.io Cloud answers the same either way. It is no way to find out whether an address has an account.
- `resetPassword({ email, code, password })` sets the password and ends the account's other sessions. It starts none, so a session needs the `signIn()` above. The new password is held to the same 12 to 128 characters a sign up takes.
- A code is a `string`, 1 to 32 characters, because it has leading zeros. `accountCodeSchema` does not hold it to 6 digits, so a code that is not a code is refused by elek.io Cloud as a wrong code rather than by Core as the wrong shape.

**`CoreErrorReason` gains three values, so an app tells a wrong code from one that has to be sent again.** Each rides an `Unauthorized`, because a code is a credential:

| `reason` | What happened | What the person does |
| --- | --- | --- |
| `code_wrong` | the code is not the one that was sent | type it again |
| `code_expired` | the code is too old | ask for a new one |
| `code_used_up` | the code was tried too often | ask for a new one |

**`signUp()` no longer throws `Conflict` for an address an account already holds.** elek.io Cloud answers the same `200` with no session for a free address and for a taken one, and mails the owner of a taken one, so nothing in the answer says which happened and nothing can be mapped to `Conflict`. An app that caught it has nothing to catch: every sign up that elek.io Cloud accepts now ends in `outcome: 'verification'`, and the person types the code they received or, for an address they already have an account for, reads the email that tells them so.

See `docs/error-handling.md` for the whole reason list.
