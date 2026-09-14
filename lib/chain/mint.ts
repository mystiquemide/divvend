// Token-2022 mint reads: scaledUiAmountConfig + pausableConfig.
// Field trap (verified 14 Sep): `multiplier` is the OLD value. `newMultiplier`
// takes force once `newMultiplierEffectiveTimestamp` has passed. The chain
// never rewrites the old field — always branch on the timestamp.

import Decimal from "decimal.js";
import { rpcCall } from "./rpc";

Decimal.set({ precision: 40 });

export interface MintInfo {
  mint: string;
  symbol: string | null;
  name: string | null;
  decimals: number;
  oldMultiplier: Decimal;
  newMultiplier: Decimal;
  effectiveTs: number; // unix seconds; 0 when none scheduled
  activeMultiplier: Decimal; // old or new depending on now vs effectiveTs
  activeSource: "old" | "new";
  paused: boolean;
}

export function activeMultiplier(
  oldMultiplier: Decimal.Value,
  newMultiplier: Decimal.Value,
  effectiveTs: number,
  nowSec: number,
): { active: Decimal; source: "old" | "new" } {
  const oldM = new Decimal(oldMultiplier);
  const newM = new Decimal(newMultiplier ?? oldMultiplier);
  if (effectiveTs > 0 && nowSec >= effectiveTs) return { active: newM, source: "new" };
  return { active: oldM, source: "old" };
}

interface ParsedAccount {
  value: {
    data: {
      parsed: {
        info: {
          decimals: number;
          extensions?: Array<{ extension: string; state?: Record<string, unknown> }>;
        };
      };
    };
  } | null;
}

function extState(info: ParsedAccount["value"], name: string): Record<string, unknown> | undefined {
  const exts = info?.data?.parsed?.info?.extensions;
  if (!Array.isArray(exts)) return undefined;
  return exts.find((e) => e.extension === name)?.state;
}

export function parseMintAccount(mint: string, account: ParsedAccount["value"], nowSec: number): MintInfo {
  if (!account) throw new Error(`mint account ${mint} not found`);
  const info = account.data?.parsed?.info;
  const scaled = extState(account, "scaledUiAmountConfig") as
    | { multiplier?: string; newMultiplier?: string; newMultiplierEffectiveTimestamp?: number }
    | undefined;
  const pausable = extState(account, "pausableConfig") as { paused?: boolean } | undefined;
  const meta = extState(account, "tokenMetadata") as
    | { symbol?: string; name?: string }
    | undefined;

  const oldM = new Decimal(scaled?.multiplier ?? "1");
  const newM = new Decimal(scaled?.newMultiplier ?? scaled?.multiplier ?? "1");
  const effectiveTs = Number(scaled?.newMultiplierEffectiveTimestamp ?? 0);
  const { active, source } = activeMultiplier(oldM, newM, effectiveTs, nowSec);

  return {
    mint,
    symbol: meta?.symbol ?? null,
    name: meta?.name ?? null,
    decimals: info?.decimals ?? 0,
    oldMultiplier: oldM,
    newMultiplier: newM,
    effectiveTs,
    activeMultiplier: active,
    activeSource: source,
    paused: pausable?.paused ?? false,
  };
}

export async function readMint(mint: string, nowSec = Math.floor(Date.now() / 1000)): Promise<MintInfo> {
  const account = await rpcCall<ParsedAccount>("getAccountInfo", [
    mint,
    { encoding: "jsonParsed" },
  ]);
  return parseMintAccount(mint, account?.value ?? null, nowSec);
}
