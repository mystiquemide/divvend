// xStocks public API registry. Trusted for classification and metadata,
// never for balances. network=Solana is case sensitive.

import Decimal from "decimal.js";
import { eq } from "drizzle-orm";
import { XSTOCKS_API_BASE } from "../constants";
import { db } from "../db/client";
import { registryMints, events } from "../db/schema";

export type EventReason = "Dividend" | "Split" | "ReverseSplit" | "Administrative" | "Unknown";

export interface XStockAsset {
  symbol: string;
  name: string;
  underlyingSymbol: string;
  mint: string; // Solana deployment address
}

export interface MultiplierEvent {
  reason: EventReason;
  multiplier: Decimal;
  previousMultiplier: Decimal;
  activationTs: number; // unix seconds
}

export interface PendingMultiplier {
  currentMultiplier: Decimal;
  newMultiplier: Decimal | null;
  activationTs: number;
  reason: EventReason | null;
}

const mintCache = new Map<string, string | null>(); // symbol -> mint

async function get(path: string): Promise<unknown> {
  const res = await fetch(`${XSTOCKS_API_BASE}${path}`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`xstocks ${path}: HTTP ${res.status}`);
  return res.json();
}

function solanaAddress(asset: any): string | null {
  const deps = asset?.deployments;
  if (!Array.isArray(deps)) return null;
  const sol = deps.find((d: any) => d?.network === "Solana");
  return sol?.address ?? null;
}

export function mapReason(r: unknown): EventReason {
  switch (r) {
    case "Dividend": return "Dividend";
    case "Split": return "Split";
    case "ReverseSplit": case "Reverse Split": return "ReverseSplit";
    case "Administrative": return "Administrative";
    default: return "Unknown";
  }
}

export async function fetchAsset(symbol: string): Promise<XStockAsset | null> {
  const a = (await get(`/assets/${encodeURIComponent(symbol)}`)) as any;
  if (!a || a.error) return null;
  const mint = solanaAddress(a);
  if (!mint) return null;
  return {
    symbol: a.symbol,
    name: a.name,
    underlyingSymbol: a.underlyingSymbol ?? a.underlying?.symbol ?? a.symbol,
    mint,
  };
}

export async function resolveMint(symbol: string): Promise<string | null> {
  if (mintCache.has(symbol)) return mintCache.get(symbol)!;
  const asset = await fetchAsset(symbol);
  const mint = asset?.mint ?? null;
  mintCache.set(symbol, mint);
  if (asset && mint) {
    try {
      await db()
        .insert(registryMints)
        .values({ mint, symbol: asset.symbol, underlying: asset.underlyingSymbol, name: asset.name, decimals: 8 })
        .onConflictDoUpdate({
          target: registryMints.mint,
          set: { symbol: asset.symbol, underlying: asset.underlyingSymbol, name: asset.name, updatedAt: new Date() },
        });
    } catch {
      // DB down must not break reads; registry is reproducible.
    }
  }
  return mint;
}

// mint -> symbol. Reads registry_mints first; otherwise scans the assets list
// once (bounded) and caches every Solana mint it finds.
export async function resolveSymbol(mint: string): Promise<string | null> {
  try {
    const rows = await db().select().from(registryMints).where(eq(registryMints.mint, mint)).limit(1);
    if (rows[0]) return rows[0].symbol;
  } catch { /* DB optional */ }

  for (const [sym, m] of mintCache) if (m === mint) return sym;

  for (let page = 0; page < 3; page++) {
    const list = (await get(`/assets?network=Solana&page=${page}`)) as any;
    const nodes: any[] = list?.nodes ?? [];
    for (const n of nodes) {
      const m = solanaAddress(n);
      if (m) mintCache.set(n.symbol, m);
      if (m === mint) return n.symbol;
    }
    if (!list?.page?.hasNextPage) break;
  }
  return null;
}

export async function fetchHistory(symbol: string): Promise<MultiplierEvent[]> {
  const d = (await get(`/assets/${encodeURIComponent(symbol)}/multiplier/history?network=Solana`)) as any;
  const nodes: any[] = d?.nodes ?? [];
  return nodes.map((n) => ({
    reason: mapReason(n.reason),
    multiplier: new Decimal(n.multiplier),
    previousMultiplier: new Decimal(n.previousMultiplier),
    activationTs: Math.floor(new Date(n.activationDateTime).getTime() / 1000),
  }));
}

export async function fetchPending(symbol: string): Promise<PendingMultiplier | null> {
  const d = (await get(`/assets/${encodeURIComponent(symbol)}/multiplier?network=Solana`)) as any;
  if (!d || d.error) return null;
  const newM = Number(d.newMultiplier);
  return {
    currentMultiplier: new Decimal(d.currentMultiplier),
    newMultiplier: newM > 0 ? new Decimal(d.newMultiplier) : null,
    activationTs: Number(d.activationDateTime) || 0,
    reason: d.reason ? mapReason(d.reason) : null,
  };
}

// Upsert history into events. Returns the event rows for the mint.
export async function syncEvents(symbol: string): Promise<MultiplierEvent[]> {
  const mint = await resolveMint(symbol);
  const history = await fetchHistory(symbol);
  if (!mint) return history;
  try {
    for (const ev of history) {
      await db()
        .insert(events)
        .values({
          mint,
          prevMult: ev.previousMultiplier.toString(),
          newMult: ev.multiplier.toString(),
          effectiveTs: new Date(ev.activationTs * 1000),
          reason: ev.reason,
          source: "xstocks_api",
        })
        .onConflictDoNothing();
    }
  } catch { /* DB optional */ }
  return history;
}
