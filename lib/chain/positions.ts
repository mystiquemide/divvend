// Wallet positions: Token-2022 accounts joined to the registry and the live
// mint state. displayedShares = raw * activeMultiplier. Price via a 1-unit
// Jupiter quote to USDC — the per-100 scale line uses it.

import Decimal from "decimal.js";
import { rpcCall } from "./rpc";
import { readMint } from "./mint";
import { resolveSymbol } from "../registry/xstocks";
import { getQuote } from "../engine/jupiter";
import { TOKEN_2022_PROGRAM } from "../constants";

Decimal.set({ precision: 40 });

export interface Position {
  mint: string;
  symbol: string | null;
  tokenAccount: string;
  raw: string;
  decimals: number;
  oldMultiplier: string;
  newMultiplier: string;
  effectiveTs: number;
  activeMultiplier: string;
  activeSource: "old" | "new";
  paused: boolean;
  displayedShares: string;
  priceUsd: string | null;
  valueUsd: string | null;
}

interface TokenAccountsResult {
  value: Array<{
    pubkey: string;
    account: {
      data: {
        parsed: {
          info: {
            mint: string;
            tokenAmount: { amount: string; decimals: number; uiAmountString: string };
          };
        };
      };
    };
  }>;
}

export async function listTokenAccounts(
  wallet: string,
): Promise<Array<{ tokenAccount: string; mint: string; raw: bigint; decimals: number }>> {
  const res = await rpcCall<TokenAccountsResult>("getTokenAccountsByOwner", [
    wallet,
    { programId: TOKEN_2022_PROGRAM },
    { encoding: "jsonParsed" },
  ]);
  const out: Array<{ tokenAccount: string; mint: string; raw: bigint; decimals: number }> = [];
  for (const acc of res?.value ?? []) {
    const info = acc.account?.data?.parsed?.info;
    const ta = info?.tokenAmount;
    if (!info?.mint || !ta) continue;
    const raw = BigInt(ta.amount);
    if (raw === 0n) continue;
    out.push({ tokenAccount: acc.pubkey, mint: info.mint, raw, decimals: ta.decimals });
  }
  return out;
}

const priceCache = new Map<string, { price: Decimal; ts: number }>();

// USDC price of ONE whole token (10^decimals raw) via Jupiter. null if no route.
export async function priceUsd(mint: string, decimals: number): Promise<Decimal | null> {
  const hit = priceCache.get(mint);
  if (hit && Date.now() - hit.ts < 60_000) return hit.price;
  try {
    const unit = 10n ** BigInt(decimals);
    const q = await getQuote(mint, unit);
    const price = new Decimal(q.outAmount).div(1e6);
    priceCache.set(mint, { price, ts: Date.now() });
    return price;
  } catch {
    return null;
  }
}

export async function getPositions(wallet: string): Promise<Position[]> {
  const accounts = await listTokenAccounts(wallet);
  const out: Position[] = [];
  for (const a of accounts) {
    const [mintInfo, symbol] = await Promise.all([
      readMint(a.mint).catch(() => null),
      resolveSymbol(a.mint),
    ]);
    if (!mintInfo) continue;
    const m = mintInfo;
    const displayedShares = new Decimal(a.raw.toString()).times(m.activeMultiplier);
    const price = await priceUsd(a.mint, a.decimals);
    const valueUsd = price
      ? displayedShares.div(new Decimal(10).pow(a.decimals)).times(price)
      : null;
    out.push({
      mint: a.mint,
      symbol: symbol ?? m.symbol,
      tokenAccount: a.tokenAccount,
      raw: a.raw.toString(),
      decimals: a.decimals,
      oldMultiplier: m.oldMultiplier.toString(),
      newMultiplier: m.newMultiplier.toString(),
      effectiveTs: m.effectiveTs,
      activeMultiplier: m.activeMultiplier.toString(),
      activeSource: m.activeSource,
      paused: m.paused,
      displayedShares: displayedShares.toString(),
      priceUsd: price?.toString() ?? null,
      valueUsd: valueUsd?.toString() ?? null,
    });
  }
  return out;
}
