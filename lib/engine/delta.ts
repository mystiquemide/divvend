// Dividend delta math. BigInt for raw amounts, decimal.js for multipliers.
// Never multiply raw amounts in JS numbers.

import Decimal from "decimal.js";
import { MAX_DIVIDEND_JUMP_BPS } from "../constants";

Decimal.set({ precision: 40 });

export type EventKind = "Dividend" | "Split" | "ReverseSplit" | "Administrative" | "Unknown";

export interface DeltaInput {
  raw: bigint; // current raw token amount
  baselineMult: Decimal.Value; // multiplier at election time
  activeMult: Decimal.Value; // current active multiplier
  reason: EventKind;
}

export interface Delta {
  dividendShares: Decimal; // shares created by the event
  rawToSell: bigint; // floor(raw * (active - baseline) / active)
  sharesBefore: Decimal; // raw * baseline
  sharesAfter: Decimal; // (raw - rawToSell) * active — >= sharesBefore, dust < 1 raw unit
  residualShares: Decimal; // sharesAfter - sharesBefore
  cashable: boolean;
  blockedReason: "NOT_DIVIDEND" | "JUMP_TOO_LARGE" | "NOTHING_TO_CASH" | null;
  jumpBps: Decimal;
}

export function computeDelta(input: DeltaInput): Delta {
  const raw = new Decimal(input.raw.toString());
  const base = new Decimal(input.baselineMult);
  const active = new Decimal(input.activeMult);

  const diff = active.minus(base);
  const jumpBps = base.isZero() ? new Decimal(0) : diff.div(base).times(10_000);

  const dividendShares = raw.times(diff);
  // floor(raw * diff / active). Decimal floor, then BigInt.
  const sellDec = raw.times(diff).div(active).floor();
  const rawToSell = BigInt(sellDec.toFixed(0));

  const sharesBefore = raw.times(base);
  const sharesAfter = raw.minus(sellDec).times(active);
  const residualShares = sharesAfter.minus(sharesBefore);

  let cashable = true;
  let blockedReason: Delta["blockedReason"] = null;
  if (input.reason !== "Dividend") {
    cashable = false;
    blockedReason = "NOT_DIVIDEND";
  } else if (jumpBps.gte(MAX_DIVIDEND_JUMP_BPS)) {
    cashable = false;
    blockedReason = "JUMP_TOO_LARGE";
  } else if (rawToSell <= 0n) {
    cashable = false;
    blockedReason = "NOTHING_TO_CASH";
  }

  return {
    dividendShares,
    rawToSell,
    sharesBefore,
    sharesAfter,
    residualShares,
    cashable,
    blockedReason,
    jumpBps,
  };
}

// per100 = 100 * (active - baseline) * priceUsd — the scale line.
export function per100Usd(
  baselineMult: Decimal.Value,
  activeMult: Decimal.Value,
  priceUsd: Decimal.Value,
): Decimal {
  return new Decimal(100).times(new Decimal(activeMult).minus(baselineMult)).times(priceUsd);
}
