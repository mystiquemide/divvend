// Ordered guard chain for the cash-out path (ADR-9). Every refusal has a
// code the UI renders — each refusal is visible proof the app cannot oversell.

import Decimal from "decimal.js";
import { ACTIVATION_WINDOW_SECONDS } from "../constants";
import type { EventKind } from "./delta";
import { rpcCall } from "../chain/rpc";

export type GuardCode =
  | "NOT_CASHABLE"
  | "NOTHING_TO_CASH"
  | "ACTIVATION_WINDOW"
  | "MINT_PAUSED"
  | "REBASELINE_REQUIRED"
  | "CONFLICT";

export interface GuardContext {
  electionMode: "CASH" | "DRIP" | null;
  reason: EventKind;
  jumpBps: Decimal.Value;
  rawToSell: bigint;
  effectiveTs: number; // unix seconds
  paused: boolean;
  postActivationTxCount: number;
  hasActiveCashout: boolean;
  now?: number; // injectable for tests
}

export type GuardResult = { ok: true } | { ok: false; code: GuardCode; detail: string };

const fail = (code: GuardCode, detail: string): GuardResult => ({ ok: false, code, detail });

export function runGuards(ctx: GuardContext): GuardResult {
  const now = ctx.now ?? Math.floor(Date.now() / 1000);

  if (ctx.electionMode !== "CASH") {
    return fail("NOT_CASHABLE", ctx.electionMode === "DRIP" ? "election is DRIP" : "no election");
  }
  if (ctx.reason !== "Dividend") {
    return fail("NOT_CASHABLE", `event is ${ctx.reason}, not a dividend`);
  }
  if (new Decimal(ctx.jumpBps).gte(500)) {
    return fail("NOT_CASHABLE", `jump ${ctx.jumpBps}bps exceeds 500bps guard`);
  }
  if (ctx.rawToSell <= 0n) {
    return fail("NOTHING_TO_CASH", "dividend delta rounds to zero raw units");
  }
  if (Math.abs(now - ctx.effectiveTs) <= ACTIVATION_WINDOW_SECONDS) {
    return fail(
      "ACTIVATION_WINDOW",
      `inside +/-15min of activation ${ctx.effectiveTs} (now ${now})`,
    );
  }
  if (ctx.paused) {
    return fail("MINT_PAUSED", "mint is paused");
  }
  if (ctx.postActivationTxCount > 0) {
    return fail(
      "REBASELINE_REQUIRED",
      `${ctx.postActivationTxCount} token-account transaction(s) after activation`,
    );
  }
  if (ctx.hasActiveCashout) {
    return fail("CONFLICT", "an active cashout already exists for this wallet/mint/event");
  }
  return { ok: true };
}

// Counts signatures on the token account whose blockTime is after the event
// effective timestamp — a top-up or transfer post-activation invalidates the
// recorded baseline.
export async function fetchPostActivationTxCount(
  tokenAccount: string,
  effectiveTs: number,
): Promise<number> {
  const sigs = await rpcCall<Array<{ blockTime: number | null }>>("getSignaturesForAddress", [
    tokenAccount,
    { limit: 100 },
  ]);
  if (!Array.isArray(sigs)) return 0;
  let count = 0;
  for (const s of sigs) {
    if (s.blockTime != null && s.blockTime > effectiveTs) count++;
    else break; // newest-first ordering
  }
  return count;
}
