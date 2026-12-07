// PoC verification for M-9358 (Bull.family, SDK bb0d7ae5 + Solana 18b6c125).
// Local only: stubbed fetch, 0 network, no wallet, no signing, no mainnet.
// Claim: deal() (EVM + Solana) never checks the server's idempotentReplay flag,
// so a retried template quote is signed and sent, creating a second set of
// agreements — while agree()/lock()/stream.create() now refuse the same replay.
// Run: node run-m9358.mjs  (exit 0 iff all PASS)
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Bull } from "./sdk.mjs";
import { BullSolana } from "./sdk-sol.mjs";

const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const SDK_SHA = sha("./sdk.mjs");
const SOL_SHA = sha("./sdk-sol.mjs");
console.log("sdk.mjs sha:", SDK_SHA);
console.log("sdk-sol.mjs sha:", SOL_SHA);

let pass = 0, fail = 0;
const check = (name, cond, detail = "") => {
  if (cond) { pass++; console.log("PASS", name); }
  else { fail++; console.log("FAIL", name, detail); }
};

// --- stub fetch: every quote endpoint answers with a REPLAYED stored quote ---
let captured = [];
const stubFetch = async (url, opts = {}) => {
  let body = null;
  try { body = opts.body ? JSON.parse(opts.body) : null; } catch { body = opts.body; }
  captured.push({ url: String(url), method: opts.method || "GET", body });
  return {
    ok: true, status: 200,
    json: async () => ({ idempotentReplay: true, steps: [], quoteExpiresAt: Math.floor(Date.now() / 1000) + 600 }),
  };
};
globalThis.fetch = stubFetch;

const EVM_ADDR = "0x1111111111111111111111111111111111111111";
const ARBITER = "0x2222222222222222222222222222222222222222";
const SOL_ADDR = "11111111111111111111111111111111";
const KEY = "retry-0001-abc";

const bull = new Bull({
  walletClient: { account: { address: EVM_ADDR } },
  publicClient: {},
  chain: "base",
});
const bullSol = new BullSolana({
  wallet: { address: SOL_ADDR },
  fetch: stubFetch,
  pins: { cluster: "mainnet-beta" },
});

const lastBody = (path) => {
  const hits = captured.filter((c) => !path || String(c.url).includes(path));
  return (hits[hits.length - 1] || {}).body || {};
};
const isReplayRefusal = (e) => /idempotentReplay|idempotencyKey|replay/i.test(String(e?.message || e || ""));

// sha assertions (live files)
check("sha sdk.mjs is bb0d7ae5", SDK_SHA.startsWith("bb0d7ae5"));
check("sha sdk-sol.mjs is 18b6c125", SOL_SHA.startsWith("18b6c125"));

// ---- H1 control: EVM agree() REFUSES the replayed quote ----
captured = [];
let e1 = null;
try {
  await bull.agree({ payee: ARBITER, asset: "usdc", amount: "25", conditions: [{ type: "attest", by: ARBITER }], idempotencyKey: KEY });
} catch (e) { e1 = e; }
check("H1 EVM agree() refuses replayed quote", !!e1 && /idempotencyKey/.test(String(e1.message || "")) && /Nothing was sent now/.test(String(e1.message || "")), e1 ? String(e1.message || e1).slice(0, 200) : "no throw");
check("H1b agree() sent no transaction (1 fetch only)", captured.length === 1, `fetches=${captured.length}`);

// ---- H2: EVM deal() does NOT refuse the same replayed quote ----
captured = [];
let e2 = null;
try {
  await bull.deal("arbiter_escrow", { payee: ARBITER, asset: "usdc", amount: "25", arbiter: ARBITER, terms: "Deliver the report", idempotencyKey: KEY });
} catch (e) { e2 = e; }
check("H2 EVM deal() throws (not a silent pass)", !!e2, "no throw");
check("H2b deal() error is NOT a replay refusal (it advanced past the quote)", !!e2 && !isReplayRefusal(e2), e2 ? String(e2.message || e2).slice(0, 200) : "no throw");

// ---- H3 control: Solana agree() REFUSES the replayed quote ----
captured = [];
let e3 = null;
try {
  await bullSol.agree({ payee: SOL_ADDR, asset: "usdc", amount: "1", idempotencyKey: KEY });
} catch (e) { e3 = e; }
check("H3 Solana agree() refuses replayed quote (code replayed_quote)", !!e3 && e3.code === "replayed_quote", e3 ? `${e3.code || ""} ${String(e3.message || e3).slice(0, 120)}` : "no throw");

// ---- H4: Solana deal() does NOT refuse the same replayed quote ----
captured = [];
let e4 = null;
try {
  await bullSol.deal("arbiter_escrow", { payee: SOL_ADDR, asset: "usdc", amount: "25", arbiter: SOL_ADDR, terms: "Deliver the report", idempotencyKey: KEY });
} catch (e) { e4 = e; }
check("H4 Solana deal() throws (not a silent pass)", !!e4, "no throw");
check("H4b deal() error is NOT a replay refusal (it advanced past the quote)", !!e4 && !isReplayRefusal(e4), e4 ? String(e4.message || e4).slice(0, 200) : "no throw");

// ---- H5: the key DOES reach the server for deal() (params spread) — the flag, not the key, is ignored ----
captured = [];
try {
  await bull.deal("arbiter_escrow", { payee: ARBITER, asset: "usdc", amount: "25", arbiter: ARBITER, terms: "Deliver the report", idempotencyKey: KEY });
} catch (e) {}
check("H5 EVM deal() forwards idempotencyKey to /api/v1/templates", lastBody("/api/v1/templates").idempotencyKey === KEY, JSON.stringify(lastBody("/api/v1/templates")));
captured = [];
try {
  await bullSol.deal("arbiter_escrow", { payee: SOL_ADDR, asset: "usdc", amount: "25", arbiter: SOL_ADDR, terms: "Deliver the report", idempotencyKey: KEY });
} catch (e) {}
check("H5b Solana deal() forwards idempotencyKey to /api/v1/templates", lastBody("/api/v1/templates").idempotencyKey === KEY, JSON.stringify(lastBody("/api/v1/templates")));

// ---- H6: deal() has no acceptReplay — the caller cannot opt into the guard that agree() has ----
captured = [];
let e6 = null;
try {
  await bull.deal("arbiter_escrow", { payee: ARBITER, asset: "usdc", amount: "25", arbiter: ARBITER, terms: "Deliver the report", idempotencyKey: KEY, acceptReplay: true });
} catch (e) { e6 = e; }
check("H6 deal() with acceptReplay:true still has no replay check (same downstream error, no refusal)", !!e6 && !isReplayRefusal(e6), e6 ? String(e6.message || e6).slice(0, 200) : "no throw");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
