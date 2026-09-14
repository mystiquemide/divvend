// Cash-out orchestration: quote -> build -> confirm.
// Every chain read happens at call time (ADR: never trust cached state).
// The DB enforces one active cashout per (wallet, mint, event).

import Decimal from "decimal.js";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/client";
import { cashouts, elections, events } from "../db/schema";
import { readMint } from "../chain/mint";
import { rpcCall } from "../chain/rpc";
import { computeDelta } from "./delta";
import { runGuards, fetchPostActivationTxCount, type GuardCode } from "./guards";
import { getQuote, buildSwapTx, verifySwapTx, CashoutError } from "./jupiter";
import { verifyCashout, confirmSignature } from "./verify";
import { per100Usd } from "./delta";
import { priceUsd } from "../chain/positions";
import { ataFor } from "../api/helpers";
import { USDC_MINT, TOKEN_PROGRAM } from "../constants";
import { PublicKey } from "@solana/web3.js";

export class CashoutGuardError extends Error {
  constructor(
    public readonly code: GuardCode | string,
    message: string,
  ) {
    super(message);
  }
}

interface TokenAccountParsed {
  value?: {
    data?: { parsed?: { info?: { tokenAmount?: { amount?: string } } } };
  } | null;
}

async function rawBalance(tokenAccount: string): Promise<bigint> {
  const res = await rpcCall<TokenAccountParsed>("getAccountInfo", [
    tokenAccount,
    { encoding: "jsonParsed" },
  ]);
  const amt = res?.value?.data?.parsed?.info?.tokenAmount?.amount;
  return amt != null ? BigInt(amt) : 0n;
}

// The latest event for the mint (the one whose newMult is active now, or the
// nearest past one). The event supplies reason + official effectiveTs.
async function latestEvent(mint: string) {
  const rows = await db()
    .select()
    .from(events)
    .where(eq(events.mint, mint))
    .orderBy(desc(events.effectiveTs))
    .limit(1);
  return rows[0] ?? null;
}

async function hasActiveCashout(wallet: string, mint: string, eventId: string) {
  const rows = await db()
    .select({ id: cashouts.id })
    .from(cashouts)
    .where(
      and(
        eq(cashouts.wallet, wallet),
        eq(cashouts.mint, mint),
        eq(cashouts.eventId, eventId),
        inArray(cashouts.status, ["quoted", "built", "pending"]),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export interface QuoteResult {
  cashoutId: string;
  rawToSell: string;
  dividendShares: string;
  per100Usd: string | null;
  quote: {
    outAmount: string;
    otherAmountThreshold: string;
    priceImpactPct?: string;
    route: Array<{ label?: string }>;
  };
}

export async function quoteCashout(wallet: string, mint: string): Promise<QuoteResult> {
  const tokenAccount = ataFor(wallet, mint);
  const [electionRows, mintInfo, ev, raw] = await Promise.all([
    db().select().from(elections).where(and(eq(elections.wallet, wallet), eq(elections.mint, mint))).limit(1),
    readMint(mint),
    latestEvent(mint),
    rawBalance(tokenAccount).catch(() => 0n),
  ]);
  const election = electionRows[0] ?? null;
  if (!ev) throw new CashoutGuardError("NOT_CASHABLE", "no multiplier event recorded for this mint");

  const baselineMult = election?.baselineMult ?? "0";
  const effectiveTs = Math.floor(ev.effectiveTs.getTime() / 1000);
  const delta = computeDelta({
    raw,
    baselineMult,
    activeMult: mintInfo.activeMultiplier,
    reason: ev.reason,
  });
  const postTx = election
    ? await fetchPostActivationTxCount(tokenAccount, effectiveTs).catch(() => 0)
    : 0;

  const guard = runGuards({
    electionMode: election?.mode ?? null,
    reason: ev.reason,
    jumpBps: delta.jumpBps,
    rawToSell: delta.rawToSell,
    effectiveTs,
    paused: mintInfo.paused,
    postActivationTxCount: postTx,
    hasActiveCashout: await hasActiveCashout(wallet, mint, ev.id),
  });
  if (!guard.ok) throw new CashoutGuardError(guard.code, guard.detail);

  const quote = await getQuote(mint, delta.rawToSell); // throws NO_ROUTE
  const price = await priceUsd(mint, mintInfo.decimals).catch(() => null);

  let row: typeof cashouts.$inferSelect;
  try {
    [row] = await db()
      .insert(cashouts)
      .values({
        wallet,
        mint,
        eventId: ev.id,
        baselineMult,
        newMult: mintInfo.activeMultiplier.toString(),
        rawBefore: raw.toString(),
        dividendShares: delta.dividendShares.toString(),
        rawToSell: delta.rawToSell.toString(),
        quoteOutUsdc: quote.outAmount,
        status: "quoted",
      })
      .returning();
  } catch (e) {
    if ((e as Error).message.includes("cashouts_active_uniq")) {
      throw new CashoutGuardError("CONFLICT", "an active cashout already exists");
    }
    throw e;
  }

  return {
    cashoutId: row.id,
    rawToSell: delta.rawToSell.toString(),
    dividendShares: delta.dividendShares.toString(),
    per100Usd: price ? per100Usd(baselineMult, mintInfo.activeMultiplier, price).toString() : null,
    quote: {
      outAmount: quote.outAmount,
      otherAmountThreshold: quote.otherAmountThreshold,
      priceImpactPct: quote.priceImpactPct,
      route: (quote.routePlan ?? []).map((r) => ({ label: r.swapInfo?.label })),
    },
  };
}

export interface BuildResult {
  swapTransaction: string;
  lastValidBlockHeight: number;
  checks: { inputMint: string; inputAmount: string; outputMint: string; outAmount: string };
}

export async function buildCashout(cashoutId: string): Promise<BuildResult> {
  const rows = await db().select().from(cashouts).where(eq(cashouts.id, cashoutId)).limit(1);
  const row = rows[0];
  if (!row) throw new CashoutGuardError("NOT_FOUND", "unknown cashoutId");
  if (row.status !== "quoted" && row.status !== "built") {
    throw new CashoutGuardError("BAD_STATE", `cashout is ${row.status}, not buildable`);
  }

  // Recompute from live chain state; a flip or balance change since the
  // quote invalidates it.
  const tokenAccount = ataFor(row.wallet, row.mint);
  const [mintInfo, raw] = await Promise.all([readMint(row.mint), rawBalance(tokenAccount)]);
  const evRows = await db().select().from(events).where(eq(events.id, row.eventId)).limit(1);
  const ev = evRows[0];
  if (!ev) throw new CashoutGuardError("NOT_CASHABLE", "event missing");

  const delta = computeDelta({
    raw,
    baselineMult: row.baselineMult,
    activeMult: mintInfo.activeMultiplier,
    reason: ev.reason,
  });
  if (delta.rawToSell.toString() !== row.rawToSell) {
    await db().update(cashouts).set({ status: "failed", error: "STALE_QUOTE" }).where(eq(cashouts.id, cashoutId));
    throw new CashoutGuardError("STALE_QUOTE", "delta changed since quote; re-quote");
  }

  const quote = await getQuote(row.mint, delta.rawToSell);
  const { swapTransaction, lastValidBlockHeight } = await buildSwapTx(quote, row.wallet);

  // Server-side bound check on the actual unsigned tx (ADR-4).
  const bounds = await verifySwapTx(swapTransaction, {
    userPublicKey: row.wallet,
    inputMint: row.mint,
    maxInputRaw: delta.rawToSell,
  });

  await db()
    .update(cashouts)
    .set({ status: "built", quoteOutUsdc: bounds.outAmount.toString() })
    .where(eq(cashouts.id, cashoutId));

  return {
    swapTransaction,
    lastValidBlockHeight,
    checks: {
      inputMint: row.mint,
      inputAmount: bounds.inputAmount.toString(),
      outputMint: bounds.outputMint,
      outAmount: bounds.outAmount.toString(),
    },
  };
}

export interface ConfirmResult {
  status: string;
  sharesBefore: string;
  sharesAfter: string | null;
  usdcReceived: string | null;
  invariantOk: boolean;
  explorer: { tx: string; mint: string };
}

// USDC uses the classic token program, not Token-2022.
function usdcAta(wallet: string): string {
  return PublicKey.findProgramAddressSync(
    [new PublicKey(wallet).toBuffer(), new PublicKey(TOKEN_PROGRAM).toBuffer(), new PublicKey(USDC_MINT).toBuffer()],
    new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
  )[0].toBase58();
}

// USDC delta for the wallet from the confirmed tx's own token-balance meta —
// no stored pre-state needed.
async function usdcDeltaFromTx(signature: string, wallet: string): Promise<string | null> {
  try {
    const tx = await rpcCall<{
      meta?: {
        preTokenBalances?: Array<{ owner?: string; mint: string; uiTokenAmount: { amount: string } }>;
        postTokenBalances?: Array<{ owner?: string; mint: string; uiTokenAmount: { amount: string } }>;
      };
    }>("getTransaction", [
      signature,
      { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 },
    ]);
    const meta = tx?.meta;
    if (!meta) return null;
    const sum = (list: typeof meta.preTokenBalances) =>
      (list ?? [])
        .filter((b) => b.mint === USDC_MINT && (!b.owner || b.owner === wallet))
        .reduce((a, b) => a + BigInt(b.uiTokenAmount.amount), 0n);
    const delta = sum(meta.postTokenBalances) - sum(meta.preTokenBalances);
    return delta.toString();
  } catch {
    return null;
  }
}

export async function confirmCashout(cashoutId: string, signature: string): Promise<ConfirmResult> {
  const rows = await db().select().from(cashouts).where(eq(cashouts.id, cashoutId)).limit(1);
  const row = rows[0];
  if (!row) throw new CashoutGuardError("NOT_FOUND", "unknown cashoutId");
  if (row.status !== "built" && row.status !== "pending") {
    throw new CashoutGuardError("BAD_STATE", `cashout is ${row.status}, not confirmable`);
  }

  await db().update(cashouts).set({ status: "pending", signature }).where(eq(cashouts.id, cashoutId));

  const conf = await confirmSignature(signature, 8, 2000);
  if (!conf.confirmed) {
    const status = conf.error ? "failed" : "pending";
    await db()
      .update(cashouts)
      .set({ status, error: conf.error ?? "not confirmed yet" })
      .where(eq(cashouts.id, cashoutId));
    return {
      status,
      sharesBefore: "0",
      sharesAfter: null,
      usdcReceived: null,
      invariantOk: false,
      explorer: { tx: `https://solscan.io/tx/${signature}`, mint: `https://solscan.io/token/${row.mint}` },
    };
  }

  const tokenAccount = ataFor(row.wallet, row.mint);
  const usdcAccount = usdcAta(row.wallet);
  const result = await verifyCashout({
    wallet: row.wallet,
    mint: row.mint,
    tokenAccount,
    usdcAccount,
    rawBefore: BigInt(row.rawBefore),
    baselineMult: row.baselineMult,
    usdcBefore: null,
    signature,
  });
  const usdcDelta = await usdcDeltaFromTx(signature, row.wallet);

  const status = result.invariantOk ? "confirmed" : "confirmed_mismatch";
  await db()
    .update(cashouts)
    .set({
      status,
      sharesBefore: result.sharesBaseline,
      sharesAfter: result.sharesAfter,
      usdcReceived: usdcDelta,
      confirmedAt: new Date(),
      error: result.invariantOk ? null : "invariant failed",
    })
    .where(eq(cashouts.id, cashoutId));

  // Rebase the election: new baseline is the post-sell raw at the active
  // multiplier, so the next dividend measures from here.
  if (result.invariantOk && result.rawAfter != null && result.activeMultiplier) {
    await db()
      .update(elections)
      .set({
        baselineRaw: result.rawAfter.toString(),
        baselineMult: result.activeMultiplier,
        baselineTs: new Date(),
      })
      .where(and(eq(elections.wallet, row.wallet), eq(elections.mint, row.mint)));
  }

  return {
    status,
    sharesBefore: result.sharesBaseline,
    sharesAfter: result.sharesAfter,
    usdcReceived: usdcDelta,
    invariantOk: result.invariantOk,
    explorer: result.explorer,
  };
}
