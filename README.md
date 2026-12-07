# Bull B-81 PoC — deal() ignores the idempotentReplay flag

Bug: in the 7 Dec 2026 release (SDK EVM `bb0d7ae5`, Solana `18b6c125`) the new
`noReplay()` guard is applied in `lock()`, `agree()` and `stream.create()` —
but never in `deal()`. A retry of `deal()` with the same `idempotencyKey`
after a lost reply re-sends the steps and funds a second set of agreements.

- EVM `deal()` — `sdk.mjs:1291`: fetches the quote via `POST /api/v1/templates`
  and proceeds to preflight/send with no `noReplay(q, ...)` call.
- Solana `#deal` — `sdk-sol.mjs:2163`: same, no `noReplay` call.
- Compare: `agree()` calls `noReplay(q, acceptReplay, "agreement")`
  (EVM `sdk.mjs:1175`, Solana `sdk-sol.mjs:2075`).

## Run (Node, no network, no wallet, no signing)

```
node run-m9358.mjs
```

Stubbed fetch, 0 network. Asserts the live file SHAs (`bb0d7ae5` / `18b6c125`)
and proves: `agree()` refuses a replayed quote, `deal()` with the same
replayed quote does not refuse and advances past the quote (both SDKs);
`deal()` forwards `idempotencyKey` to `/api/v1/templates`, so the server
can flag the replay — the SDK just never checks it.

Expected result: `12 passed, 0 failed` (see `poc-result.txt`).
