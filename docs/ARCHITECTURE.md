# Divvend Architecture

Version 1.0, 14 September 2026.

## 1. System context

Divvend is a non-custodial web app. The holder's tokens never leave their wallet. Divvend reads on-chain state, stores the holder's election and baseline, builds a Jupiter swap for exactly the dividend fraction, and hands it to the wallet to sign.

```
Holder wallet (Phantom / Solflare)
      |  connect, sign
      v
Divvend web app (Next.js)  ---->  Divvend API (Next.js route handlers)
                                        |            |             |
                                        v            v             v
                               Solana RPC       xStocks API    Jupiter Swap API
                               (Helius,         (registry,     (quote, swap tx)
                                public fallback) multipliers,
                                                 history)
                                        |
                                        v
                                   Postgres (elections, events, cashouts)
```

External systems and what we trust them for:

| System | Used for | Trust level |
|---|---|---|
| Solana RPC | Token accounts, mint `scaledUiAmountConfig`, tx confirmation | Source of truth for balances and the active multiplier |
| xStocks public API | Official mint registry, event `reason` (Dividend / Split), history | Trusted for classification and metadata, never for balances |
| Jupiter Swap API | Exact-in quote and unsigned swap transaction | Trusted to build the tx; we decode and bound-check the input amount before offering it for signature |
| Postgres | Elections, baselines, cashout records | Our own state, reproducible from chain plus history if lost |

## 2. Containers

### 2.1 Web app (Next.js 16, App Router, TypeScript)

Pages: `/` (landing plus visitor lookup), `/app` (connected holder view), `/proof/[signature]` (judge proof page for one cashout). Client components own wallet connection and signing. Everything else is fetched from the API.

### 2.2 API (Next.js route handlers, same deployment)

Stateless handlers over three modules: `chain` (RPC reads), `registry` (xStocks), `engine` (delta math and Jupiter). Postgres via Drizzle.

### 2.3 Database (Postgres, Neon free tier)

Four tables plus a nonce table. See section 5.

### 2.4 Snapshot poller (scripts, not a service)

`scripts/snapshot.ts` runs every 5 minutes from cron during the build week. It records mint `scaledUiAmountConfig` for KOx, STRCx, MRKx and the demo and comparison wallets' token balances into `evidence/snapshots/<iso>.json`. This captures the exact activation moment and the pre and post states for the founder story and README. No keeper, no notifications, no auto-execution ship in this hackathon.

## 3. Components (engine)

| Component | Responsibility | Owner |
|---|---|---|
| `chain/mint.ts` | Read mint, parse `scaledUiAmountConfig`, return `{ oldMultiplier, newMultiplier, effectiveTs, activeMultiplier }` where active = new if `now >= effectiveTs` else old | Backend |
| `chain/positions.ts` | List Token-2022 accounts for a wallet, join to registry, compute displayed shares = raw × active | Backend |
| `registry/xstocks.ts` | Fetch and cache official mints, symbols, underlying, history, reasons. Match by mint address only | Backend |
| `engine/delta.ts` | Given baseline and active multiplier and raw, compute `dividendShares`, `rawToSell`, classify event | Backend |
| `engine/jupiter.ts` | Quote exact-in, fetch swap tx, decode, assert input amount <= rawToSell and output mint = USDC | Backend |
| `engine/verify.ts` | After confirmation: read balances, assert displayed shares == baseline shares within 1e-8, record USDC delta | Backend |
| `engine/guards.ts` | Activation window (±15 min of effective ts), `pausableConfig.paused`, post-activation balance change (any tx on the token account after effective ts), single active cashout per (wallet, mint, event) | Backend |
| `auth/election-message.ts` | Build and verify the signed election message: `divvend:election:<wallet>:<mint>:<mode>:<nonce>:<ts>`, ed25519 verify with `tweetnacl`, nonce single-use, ts within 5 minutes | Backend |
| `scripts/evidence.ts` | Generate README evidence and before/after tables from `cashouts` rows and `evidence/snapshots/*.json` | DevOps |
| `db/*` | Drizzle schema and queries | Backend |
| `app/*` | Wallet adapter, pages, proof panel | Frontend |

## 4. Tech stack

| Layer | Choice | Reason |
|---|---|---|
| Framework | Next.js 16, TypeScript, App Router | Team stack, one deployment for UI and API |
| Solana reads | `@solana/web3.js` 1.x with `jsonParsed` RPC | `getParsedAccountInfo` returns `scaledUiAmountConfig` already decoded; verified 14 Sep. Avoids mixing kit and legacy types with wallet adapter |
| Solana signing | `@solana/wallet-adapter-react`, Phantom and Solflare adapters, `VersionedTransaction` | Jupiter returns a base64 v0 transaction; wallet adapter signs it directly |
| Token-2022 | `@solana-program/token-2022` only in tests and the devnet fixture script (create test mint, update multiplier) | Lets us reproduce Dividend and Split cases deterministically on devnet |
| Swap | Jupiter Swap API `https://lite-api.jup.ag/swap/v1/quote` and `/swap` | Verified: dust-size KOx and STRCx route through AMMs; swap tx returned for demo wallet |
| Data | xStocks public API `https://api.xstocks.fi/api/v2/public` | Registry, multipliers, history, reasons. `network=Solana` (case sensitive) |
| DB | Postgres (Neon) + Drizzle | Works on Vercel, typed schema, trivial migrations |
| Decimal math | `BigInt` for raw amounts, `decimal.js` for multipliers | On-chain multiplier is f64; we never multiply in JS floats when producing a raw amount |
| RPC | Helius primary, `api.mainnet-beta.solana.com` fallback | Rate limits on public RPC during demo |
| Styling | Tailwind v4, Lucide icons | Team default |
| Tests | Vitest | Fast, TS native |
| Deploy | Vercel (web + API), Neon (DB) | Deploy needs explicit approval |

## 5. Data models

```
registry_mints
  mint            text PK        -- Solana mint address
  symbol          text           -- KOx
  underlying      text           -- KO
  name            text
  decimals        int
  updated_at      timestamptz

elections
  id              uuid PK
  wallet          text
  mint            text FK registry_mints
  mode            text           -- 'CASH' | 'DRIP'
  baseline_raw    numeric(30,0)  -- raw token amount at election
  baseline_mult   numeric(30,18) -- active multiplier at election
  baseline_slot   bigint
  baseline_ts     timestamptz
  created_at      timestamptz
  UNIQUE (wallet, mint)

events
  id              uuid PK
  mint            text FK
  prev_mult       numeric(30,18)
  new_mult        numeric(30,18)
  effective_ts    timestamptz
  reason          text           -- 'Dividend' | 'Split' | 'ReverseSplit' | 'Administrative' | 'Unknown'
  source          text           -- 'xstocks_api' | 'onchain'
  UNIQUE (mint, effective_ts)

election_nonces
  nonce           text PK
  wallet          text
  expires_at      timestamptz
  used_at         timestamptz

cashouts
  id              uuid PK
  wallet          text
  mint            text FK
  event_id        uuid FK events
  baseline_mult   numeric(30,18)
  new_mult        numeric(30,18)
  raw_before      numeric(30,0)
  dividend_shares numeric(30,18)
  raw_to_sell     numeric(30,0)
  quote_out_usdc  numeric(30,0)  -- USDC base units
  signature       text
  status          text           -- 'quoted' | 'built' | 'pending' | 'confirmed' | 'failed'
  shares_before   numeric(30,18)
  shares_after    numeric(30,18)
  usdc_received   numeric(30,0)
  error           text
  created_at      timestamptz
  confirmed_at    timestamptz
  UNIQUE partial (wallet, mint, event_id) WHERE status IN ('quoted','built','pending')
```

Onchain vs offchain split: balances, multipliers, swap outcome are onchain and always re-read, never trusted from the DB. Elections and baselines are offchain (the holder's intent). Baseline is reproducible: raw from the token account history, multiplier from xStocks history at the election timestamp.

## 6. Core math

```
active     = now >= effectiveTs ? newMultiplier : oldMultiplier
dividendShares = raw × (active − baselineMult)              -- shares created by the event
rawToSell      = floor( raw × (active − baselineMult) / active )
sharesAfter    = (raw − rawToSell) × active                  -- must equal raw × baselineMult within 1e-8
```

All in `decimal.js` with 30 significant digits, `raw` as BigInt converted once. Floor on `rawToSell` guarantees we never sell more than the dividend; the proof page labels any residual as "rounded down by design, never up". Cashable only when `reason == 'Dividend'` and `(active − baselineMult) / baselineMult < 0.05`. Anything else is displayed and blocked.

Scale line: `per100 = 100 × (active − baselineMult) × priceUsd`, shown next to every dividend amount.

Guard order in the quote path: election is CASH → event is Dividend under 5% → not inside activation window → mint not paused → no token-account transactions after effective ts → no other active cashout for this (wallet, mint, event) → route exists. First failure returns its code; nothing is built.

## 7. API contracts

All JSON. Errors: `{ error: string, code: string }` with 4xx/5xx.

```
GET  /api/registry
  -> { mints: RegistryMint[] }

GET  /api/positions?wallet=<pubkey>
  -> { positions: [{ mint, symbol, raw, decimals, oldMultiplier, newMultiplier, effectiveTs,
                     activeMultiplier, displayedShares, priceUsd, valueUsd,
                     election: { mode, baselineMult, baselineRaw } | null,
                     pending: { dividendShares, rawToSell, reason, cashable, blockedReason } | null }] }

GET  /api/elections?wallet=<pubkey>
  -> { elections: Election[] }

GET  /api/elections/nonce?wallet=<pubkey>
  -> { nonce, message }                               -- message to sign, nonce single-use, 5 minute ttl

POST /api/elections
  body { wallet, mint, mode, nonce, signature }       -- ed25519 signature over the nonce message by wallet
  -> { election }                                     -- 401 on missing/invalid signature or reused nonce
  -- records baseline from a live chain read at that moment

POST /api/cashout/quote
  body { wallet, mint }
  -> { cashoutId, rawToSell, dividendShares, per100Usd, quote: { outAmount, otherAmountThreshold, priceImpactPct, route[] } }
  -- error codes: NOT_CASHABLE, NOTHING_TO_CASH, ACTIVATION_WINDOW, MINT_PAUSED, REBASELINE_REQUIRED, CONFLICT, NO_ROUTE

POST /api/cashout/build
  body { cashoutId }
  -> { swapTransaction (base64), lastValidBlockHeight, checks: { inputMint, inputAmount, outputMint } }
  -- server decodes the tx and refuses to return it if inputAmount > rawToSell or outputMint != USDC

POST /api/cashout/confirm
  body { cashoutId, signature }
  -> { status, sharesBefore, sharesAfter, usdcReceived, explorer: { mint, tx } }
  -- polls confirmation, re-reads balances, asserts invariant, updates election baseline to new multiplier

GET  /api/events?mint=<mint>
  -> { events: Event[] }

GET  /api/comparison?mint=<mint>&eventId=<id>
  -> { wallets: [{ address, label: 'public' | 'ours', sharesBefore, sharesAfter, txCountInWindow, usdcDelta }] }
  -- primary is a public large holder configured in env, secondary is our DRIP wallet

GET  /api/statement?wallet=<pubkey>                    -- P1, only with slack
  -> { rows: [{ mint, symbol, effectiveTs, prevMult, newMult, reason, sharesGained, cashEquivalentUsd }] }
```

## 8. Wallet and transaction flow

1. Connect (wallet adapter, mainnet only; other cluster shows a blocking notice).
2. `GET /api/positions`.
3. Holder toggles CASH: client fetches a nonce message, wallet `signMessage`s it, `POST /api/elections` verifies the signature and stores baseline from the live chain read at that moment.
4. After activation, positions show `pending.cashable = true`.
5. Cash out: `POST /api/cashout/quote` then `/build`. Client deserialises the `VersionedTransaction`, shows input amount, output, fee note, and asks the wallet to sign and send.
6. Client posts the signature to `/confirm`. Server polls `getSignatureStatuses`, then reads balances and asserts the invariant.
7. Proof page renders from the `cashouts` row plus live re-read.

Failure paths:
- Wallet rejects or tx fails: cashout `status = failed`, election unchanged, UI states it plainly.
- Jupiter route missing (RFQ-only or no pool): quote returns `code = NO_ROUTE`, UI shows "no route at this size", no tx.
- Multiplier flips between quote and build: build recomputes; if `rawToSell` changed, it returns `code = STALE_QUOTE` and the client re-quotes.
- RPC failure: fallback endpoint; if both fail, read-only banner.
- Invariant check fails after confirmation (shares after != baseline): status `confirmed_mismatch`, shown in red on the proof page. Never hidden.
- Two tabs build at once: DB unique partial index on `cashouts (wallet, mint, event_id) where status in ('quoted','built','pending')`; the loser gets `CONFLICT`.
- Quote inside the activation window or on a paused mint: `ACTIVATION_WINDOW` / `MINT_PAUSED`, UI shows the time the window ends.
- Token account changed after activation: `REBASELINE_REQUIRED`, UI offers to re-baseline (which forfeits the un-cashed delta, stated plainly).

## 9. RPC and indexing

Primary Helius, fallback public. No event indexing in P0: positions are read live per request. `events` table is filled by the xStocks history endpoint on demand and by the snapshot poller when it observes a new effective timestamp. Multiplier pending state is read directly from the mint account.

## 10. Folder structure

```
divvend/
  app/
    layout.tsx
    page.tsx                    -- landing + visitor lookup
    app/page.tsx                -- holder view
    proof/[id]/page.tsx         -- judge proof page
    api/
      registry/route.ts
      positions/route.ts
      elections/route.ts
      cashout/quote/route.ts
      cashout/build/route.ts
      cashout/confirm/route.ts
      events/route.ts
      comparison/route.ts
      elections/nonce/route.ts
      statement/route.ts        -- P1 only
  components/
    wallet-provider.tsx         -- "use client"
    position-card.tsx
    election-toggle.tsx
    cashout-dialog.tsx
    proof-panel.tsx
    drip-comparison.tsx
  lib/
    chain/rpc.ts                -- connection with fallback
    chain/mint.ts               -- scaledUiAmountConfig read + active multiplier
    chain/positions.ts
    registry/xstocks.ts
    engine/delta.ts
    engine/jupiter.ts
    engine/verify.ts
    engine/guards.ts
    auth/election-message.ts
    db/schema.ts
    db/client.ts
    db/queries.ts
    constants.ts                -- USDC mint, program ids, thresholds
  scripts/
    devnet-fixture.ts           -- create Scaled UI test mint, mint to wallet, update multiplier (Dividend, Split)
    snapshot.ts                 -- cron every 5 min: mints + wallets to evidence/snapshots/
    evidence.ts                 -- generate README tables from cashouts + snapshots
  tests/
    delta.test.ts
    mint.test.ts
    jupiter.bound.test.ts
    guards.test.ts
    elections.auth.test.ts
    cashout.race.test.ts
    cashout.stale.test.ts
    registry.test.ts
    devnet.e2e.test.ts
  evidence/
    snapshots/                  -- committed, they are the founder story's timestamps
    signatures.md               -- generated
  docs/
  .env.example
  README.md
```

## 11. ADRs

### ADR-1: Non-custodial, holder-signed cash-out
Context: competitors plan vaults. Options: vault program, delegate keeper, holder signs. Decision: holder signs in P0. Consequences: no program to audit, no custody risk, one more click; auto-execution deferred to P2 with a capped delegate.

### ADR-2: web3.js 1.x with jsonParsed instead of @solana/kit
Context: kit is newer; wallet adapter and Jupiter both speak legacy `VersionedTransaction`. Decision: web3.js 1.x everywhere in the app; token-2022 program client only in tests and fixtures. Consequences: one type system, verified parse path, slightly older API.

### ADR-3: Baseline stored offchain, invariant verified onchain
Context: election intent has no onchain home without a program. Decision: Postgres row per (wallet, mint) with baseline; every cash-out re-reads chain and asserts the invariant after confirmation. Consequences: DB loss is recoverable from history; proof never depends on the DB.

### ADR-4: Server decodes and bound-checks the Jupiter transaction
Context: the app must never offer a transaction that sells more than the dividend. Decision: `/build` decodes the swap, reads the exact-in amount and output mint, refuses otherwise. Consequences: small extra latency, hard guarantee shown in the UI.

### ADR-5: Splits are never cashable
Context: a split raises the multiplier without creating value. Decision: classify by xStocks `reason`, block anything not `Dividend`, block any `Dividend` over 5%. Consequences: a mislabelled event is blocked rather than sold.

### ADR-6: USDC only
Decision: single payout asset. Consequences: one route to verify, simpler proof, multi-asset is a later feature.

### ADR-7: Mainnet demo on real events, devnet fixture for negative tests
Context: KO and STRC dividends land during the build. Decision: mainnet for positive proof with the demo wallet; devnet Scaled UI mint for Split and failure tests. Consequences: judges see real money; edge cases are still tested deterministically.

### ADR-8: Elections require a wallet signature
Context: an unauthenticated POST lets anyone flip anyone's election and baseline. Decision: nonce message signed with the wallet, verified server-side, nonce single-use. Consequences: one extra wallet prompt when toggling; closes the most visible API hole.

### ADR-9: Guards run before any quote
Context: xStocks recommends pausing ±15 minutes around activation; mints are pausable; top-ups after activation inflate the delta; two tabs can double-build. Decision: ordered guard chain returning specific codes, unique partial index for the active cashout. Consequences: more refusal states in the UI, each one a visible proof that the app cannot oversell.

### ADR-10: Nothing ships that is not on the 3-minute demo path
Context: 98 hours, one builder. Decision: notifications, auto-execution, visitor statement (unless slack), multi-asset, multi-issuer are cut. Consequences: smaller product, every screen is demoable.

## 12. Conventions for the build team

- Never multiply raw amounts in JS numbers. BigInt for raw, decimal.js for multipliers.
- Every RPC read that feeds a transaction is re-done at build time, not cached.
- `"use client"` on every component using wallet adapter, state, or effects.
- Route handlers return typed responses from `lib/types.ts`.
- No TODO in committed code. No mock data in the app. Fixtures live in `scripts/` and `tests/`.
- Test against mainnet reads and devnet writes before writing any UI.
