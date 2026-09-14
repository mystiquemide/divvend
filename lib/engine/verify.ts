// Post-confirmation verification. Re-reads balances from chain, computes
// before/after, asserts the invariant: sharesAfter >= sharesBaseline with
// residual under one raw unit (floor undersells, holder keeps the dust).
// Nothing here trusts the DB.

import Decimal from "decimal.js";
import { rpcCall, isRpcErr, rpcBatch } from "../chain/rpc";
import { parseMintAccount } from "../chain/mint";
import { USDC_MINT } from "../constants";

Decimal.set({ precision: 40 });

export interface VerifyInput {
  wallet: string;
  mint: string;
  tokenAccount: string;
  usdcAccount?: string | null;
  rawBefore: bigint;
  baselineMult: Decimal.Value;
  usdcBefore?: bigint | null;
  signature: string;
}

export interface VerifyResult {
  confirmed: boolean;
  confirmationStatus: string | null;
  txError: string | null;
  rawAfter: bigint | null;
  activeMultiplier: string | null;
  sharesBaseline: string;
  sharesAfter: string | null;
  residualShares: string | null;
  usdcDelta: string | null;
  invariantOk: boolean;
  explorer: { tx: string; mint: string };
}

const EXPLORER = "https://solscan.io";

export async function confirmSignature(
  signature: string,
  maxTries = 12,
  delayMs = 2500,
): Promise<{ confirmed: boolean; status: string | null; error: string | null }> {
  for (let i = 0; i < maxTries; i++) {
    const res = await rpcCall<{
      value: Array<{ confirmationStatus?: string; err?: unknown } | null>;
    }>("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]);
    const s = res?.value?.[0];
    if (s) {
      if (s.err) return { confirmed: false, status: s.confirmationStatus ?? null, error: JSON.stringify(s.err) };
      if (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized") {
        return { confirmed: true, status: s.confirmationStatus, error: null };
      }
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return { confirmed: false, status: null, error: null };
}

interface ParsedTokenAccountResult {
  value?: {
    data?: { parsed?: { info?: { tokenAmount?: { amount?: string } } } };
  } | null;
}

function tokenAmountOf(accountResult: unknown): bigint | null {
  if (isRpcErr(accountResult)) return null;
  const r = accountResult as ParsedTokenAccountResult;
  const amt = r?.value?.data?.parsed?.info?.tokenAmount?.amount;
  return amt != null ? BigInt(amt) : null;
}

export async function verifyCashout(input: VerifyInput): Promise<VerifyResult> {
  const conf = await confirmSignature(input.signature, 8, 2000);
  const sharesBaseline = new Decimal(input.rawBefore.toString()).times(input.baselineMult);

  const base: Omit<VerifyResult, "confirmed" | "confirmationStatus" | "txError"> = {
    rawAfter: null,
    activeMultiplier: null,
    sharesBaseline: sharesBaseline.toString(),
    sharesAfter: null,
    residualShares: null,
    usdcDelta: null,
    invariantOk: false,
    explorer: {
      tx: `${EXPLORER}/tx/${input.signature}`,
      mint: `${EXPLORER}/token/${input.mint}`,
    },
  };

  if (!conf.confirmed) {
    return { confirmed: false, confirmationStatus: conf.status, txError: conf.error, ...base };
  }

  const [taRes, mintRes, usdcRes] = await rpcBatch([
    { method: "getAccountInfo", params: [input.tokenAccount, { encoding: "jsonParsed" }] },
    { method: "getAccountInfo", params: [input.mint, { encoding: "jsonParsed" }] },
    ...(input.usdcAccount
      ? [{ method: "getAccountInfo", params: [input.usdcAccount, { encoding: "jsonParsed" }] }]
      : []),
  ]);

  const rawAfter = tokenAmountOf(taRes);
  let active: Decimal | null = null;
  if (!isRpcErr(mintRes) && (mintRes as { value?: unknown })?.value) {
    const mi = parseMintAccount(
      input.mint,
      (mintRes as { value: never }).value,
      Math.floor(Date.now() / 1000),
    );
    active = mi.activeMultiplier;
  }

  let usdcDelta: Decimal | null = null;
  if (input.usdcAccount && input.usdcBefore != null) {
    const usdcAfter = tokenAmountOf(usdcRes);
    if (usdcAfter != null) usdcDelta = new Decimal(usdcAfter.toString()).minus(input.usdcBefore.toString());
  }

  let sharesAfter: Decimal | null = null;
  let residual: Decimal | null = null;
  let invariantOk = false;
  if (rawAfter != null && active != null) {
    sharesAfter = new Decimal(rawAfter.toString()).times(active);
    residual = sharesAfter.minus(sharesBaseline);
    // Never below baseline; dust below one raw unit of shares.
    invariantOk = sharesAfter.gte(sharesBaseline) && residual.lt(active);
  }

  return {
    confirmed: true,
    confirmationStatus: conf.status,
    txError: null,
    rawAfter,
    activeMultiplier: active?.toString() ?? null,
    sharesBaseline: sharesBaseline.toString(),
    sharesAfter: sharesAfter?.toString() ?? null,
    residualShares: residual?.toString() ?? null,
    usdcDelta: usdcDelta?.toString() ?? null,
    invariantOk,
    explorer: base.explorer,
  };
}
