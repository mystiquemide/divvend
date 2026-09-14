// Divvend snapshot poller.
// Reads Scaled UI + pausable config for watched xStocks mints and token
// balances for the demo + comparison wallets, writes evidence/snapshots/<iso>.json.
// Records the first timestamp at which each mint's active multiplier changed
// into evidence/flips.json. Run every 5 min via cron.
// Only non-indexed RPC calls (getAccountInfo/getBalance/getSlot) so it works
// on free public endpoints.

import { readFileSync, writeFileSync, readdirSync, mkdirSync, renameSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PublicKey } = require("@solana/web3.js");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SNAP_DIR = join(ROOT, "evidence", "snapshots");
const FLIPS_FILE = join(ROOT, "evidence", "flips.json");

const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const TOKEN_2022 = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const TOKEN_CLASSIC = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const DEFAULT_MINTS: Record<string, string> = {
  XsaBXg8dU5cPM6ehmVctMkVqoiRG2ZjMo1cyBJ3AykQ: "KOx",
  Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH: "STRCx",
  XsnQnU7AdbRZYe2akqqpibDdXjkieGFfSkbkjX1Sd1X: "MRKx",
};

const PUBLIC_ENDPOINTS = [
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
  "https://solana.api.onfinality.io/public",
];

function endpoints(): string[] {
  const list: string[] = [];
  const primary = process.env.SOLANA_RPC_PRIMARY;
  if (primary && !primary.includes("YOUR_HELIUS_KEY")) list.push(primary);
  if (process.env.SOLANA_RPC_FALLBACK) list.push(process.env.SOLANA_RPC_FALLBACK);
  for (const e of PUBLIC_ENDPOINTS) if (!list.includes(e)) list.push(e);
  return list;
}

type RpcReq = { method: string; params?: unknown[] };

async function rpcBatch(reqs: RpcReq[]): Promise<unknown[]> {
  const payload = reqs.map((r, i) => ({ jsonrpc: "2.0", id: i + 1, ...r }));
  let lastErr: unknown = new Error("no endpoints");
  for (const ep of endpoints()) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(ep, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(20_000),
        });
        const json = (await res.json()) as Array<{ id: number; result?: unknown; error?: { message: string } }>;
        if (!Array.isArray(json)) throw new Error("non-batch response");
        const byId = new Map(json.map((r) => [r.id, r]));
        const out = reqs.map((_, i) => {
          const r = byId.get(i + 1);
          if (!r) return { __error: "missing" };
          if (r.error) return { __error: r.error.message };
          return r.result;
        });
        const errs = out.filter((o) => (o as { __error?: string }).__error);
        if (errs.length === out.length) throw new Error(`all ${out.length} failed: ${(errs[0] as { __error: string }).__error}`);
        return out;
      } catch (e) {
        lastErr = e;
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }
  throw lastErr;
}

function ext(mintInfo: any, name: string): any {
  const exts = mintInfo?.data?.parsed?.info?.extensions;
  if (!Array.isArray(exts)) return undefined;
  return exts.find((e: any) => e.extension === name)?.state;
}

function activeMultiplier(scaled: any, nowSec: number): { active: number | null; which: "old" | "new" | "none" } {
  if (!scaled) return { active: null, which: "none" };
  const oldM = Number(scaled.multiplier);
  const newM = Number(scaled.newMultiplier ?? scaled.multiplier);
  const eff = Number(scaled.newMultiplierEffectiveTimestamp ?? 0);
  if (eff > 0 && nowSec >= eff) return { active: newM, which: "new" };
  return { active: oldM, which: "old" };
}

function ata(owner: string, mint: string, tokenProgram: typeof PublicKey.prototype): string {
  return PublicKey.findProgramAddressSync(
    [new PublicKey(owner).toBuffer(), tokenProgram.toBuffer(), new PublicKey(mint).toBuffer()],
    ATA_PROGRAM,
  )[0].toBase58();
}

function tokenBal(accountResult: any): { tokenAccount?: string; raw?: string; ui?: string; decimals?: number } {
  const info = accountResult?.value?.data?.parsed?.info;
  const ta = info?.tokenAmount;
  if (!ta) return {};
  return { raw: ta.amount, ui: ta.uiAmountString, decimals: ta.decimals };
}

function latestSnapshot(): string | null {
  if (!existsSync(SNAP_DIR)) return null;
  const files = readdirSync(SNAP_DIR).filter((f) => f.endsWith(".json")).sort();
  return files.length ? join(SNAP_DIR, files[files.length - 1]) : null;
}

async function main() {
  const watched = (process.env.WATCHED_MINTS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const mints = watched.length ? watched : Object.keys(DEFAULT_MINTS);

  const wallets = [
    ["demo", process.env.NEXT_PUBLIC_DEMO_WALLET],
    ["comparison_public", process.env.NEXT_PUBLIC_COMPARISON_PUBLIC_WALLET],
    ["comparison_ours", process.env.NEXT_PUBLIC_COMPARISON_OURS_WALLET],
  ].filter(([, a]) => !!a) as [string, string][];

  // Plain (non-indexed) calls only: slot, mint accounts, SOL balances, ATAs.
  const reqs: RpcReq[] = [{ method: "getSlot" }];
  for (const m of mints) reqs.push({ method: "getAccountInfo", params: [m, { encoding: "jsonParsed" }] });
  const walletPlan: { label: string; addr: string; atas: { mint: string; ata: string }[] }[] = [];
  for (const [label, addr] of wallets) {
    const atas = [
      ...mints.map((m) => ({ mint: m, ata: ata(addr, m, TOKEN_2022) })),
      { mint: USDC_MINT, ata: ata(addr, USDC_MINT, TOKEN_CLASSIC) },
    ];
    walletPlan.push({ label, addr, atas });
    reqs.push({ method: "getBalance", params: [addr] });
    for (const a of atas) reqs.push({ method: "getAccountInfo", params: [a.ata, { encoding: "jsonParsed" }] });
  }

  const results = await rpcBatch(reqs);
  const nowSec = Math.floor(Date.now() / 1000);
  const iso = new Date().toISOString();

  const slot = results[0] as number | { __error: string };
  const mintOut: Record<string, unknown> = {};
  let idx = 1;
  for (const m of mints) {
    const r = results[idx++] as any;
    if (r?.__error || !r?.value) {
      mintOut[m] = { symbol: DEFAULT_MINTS[m] ?? null, error: r?.__error ?? "no value" };
      continue;
    }
    const scaled = ext(r.value, "scaledUiAmountConfig");
    const pausable = ext(r.value, "pausableConfig");
    const meta = ext(r.value, "tokenMetadata");
    const { active, which } = activeMultiplier(scaled, nowSec);
    mintOut[m] = {
      symbol: meta?.symbol ?? DEFAULT_MINTS[m] ?? null,
      multiplier: scaled?.multiplier ?? null,
      newMultiplier: scaled?.newMultiplier ?? null,
      newMultiplierEffectiveTimestamp: scaled?.newMultiplierEffectiveTimestamp ?? null,
      effectiveIso: scaled?.newMultiplierEffectiveTimestamp
        ? new Date(Number(scaled.newMultiplierEffectiveTimestamp) * 1000).toISOString()
        : null,
      active,
      activeSource: which,
      paused: pausable?.paused ?? null,
    };
  }

  const walletOut: Record<string, unknown> = {};
  for (const w of walletPlan) {
    const lamports = results[idx++] as any;
    const tokens: Record<string, unknown> = {};
    for (const a of w.atas) {
      const r = results[idx++] as any;
      const bal = tokenBal(r);
      tokens[a.mint] = { tokenAccount: a.ata, ...(r?.__error ? { error: r.__error } : bal), held: !!bal.raw };
    }
    walletOut[w.label] = {
      address: w.addr,
      sol: lamports?.value != null ? lamports.value / 1e9 : null,
      solError: lamports?.__error,
      tokens,
    };
  }

  mkdirSync(SNAP_DIR, { recursive: true });
  const prevPath = latestSnapshot();
  const prev = prevPath ? (JSON.parse(readFileSync(prevPath, "utf8")) as any) : null;
  const flips: Record<string, any> = existsSync(FLIPS_FILE)
    ? JSON.parse(readFileSync(FLIPS_FILE, "utf8"))
    : {};
  const changes: Record<string, any> = {};
  for (const m of mints) {
    const cur = (mintOut as any)[m];
    const prevActive = prev?.mints?.[m]?.active ?? null;
    if (cur.active != null && prevActive != null && cur.active !== prevActive) {
      changes[(cur.symbol as string) ?? m] = { from: prevActive, to: cur.active, firstSeenTs: iso };
      if (!flips[m] || flips[m].newActive !== cur.active) {
        flips[m] = {
          symbol: cur.symbol ?? null,
          firstActiveChangeTs: iso,
          previousActive: prevActive,
          newActive: cur.active,
          oldMultiplier: cur.multiplier,
          newMultiplier: cur.newMultiplier,
          effectiveTs: cur.newMultiplierEffectiveTimestamp,
        };
      }
    }
  }

  const snap = {
    ts: iso,
    slot: typeof slot === "number" ? slot : null,
    mints: mintOut,
    wallets: walletOut,
    activeChangedThisRun: changes,
  };

  const fname = join(SNAP_DIR, iso.replace(/:/g, "-") + ".json");
  const tmp = fname + ".tmp";
  writeFileSync(tmp, JSON.stringify(snap, null, 2));
  renameSync(tmp, fname);
  if (Object.keys(flips).length) writeFileSync(FLIPS_FILE, JSON.stringify(flips, null, 2));
  console.log(`[snapshot] ${iso} slot=${snap.slot} mints=${mints.length} wallets=${wallets.length} flips=${Object.keys(changes).length} -> ${fname}`);
}

main().catch((e) => {
  console.error("[snapshot] failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
