// Jupiter swap: exact-in quote -> swap tx -> server-side bound check.
// ADR-4: we never hand the wallet a tx that sells more than rawToSell.
// The tx is deserialized and simulated; the input delta must be <= the cap
// and the output mint must be USDC, or the tx is refused before signing.

import { Buffer } from "node:buffer";
import { VersionedTransaction, PublicKey } from "@solana/web3.js";
import { JUPITER_API_BASE, USDC_MINT } from "../constants";
import { rpcCall } from "../chain/rpc";

export class CashoutError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface JupQuote {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  priceImpactPct?: string;
  routePlan?: Array<{ swapInfo?: { label?: string; ammKey?: string } }>;
  [k: string]: unknown;
}

export async function getQuote(
  inputMint: string,
  amountRaw: bigint,
  slippageBps = 100,
): Promise<JupQuote> {
  const url =
    `${JUPITER_API_BASE}/quote?inputMint=${inputMint}&outputMint=${USDC_MINT}` +
    `&amount=${amountRaw.toString()}&slippageBps=${slippageBps}&restrictIntermediateTokens=true`;
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new CashoutError("JUPITER_DOWN", `quote fetch failed: ${(e as Error).message}`);
  }
  const json = (await res.json()) as JupQuote & { error?: string };
  if (!res.ok || json.error || !json.inAmount) {
    throw new CashoutError("NO_ROUTE", `no route for ${amountRaw} ${inputMint}: ${json.error ?? res.status}`);
  }
  if (BigInt(json.inAmount) !== amountRaw) {
    throw new CashoutError("QUOTE_MISMATCH", `quote inAmount ${json.inAmount} != requested ${amountRaw}`);
  }
  return json;
}

export async function buildSwapTx(
  quoteResponse: JupQuote,
  userPublicKey: string,
): Promise<{ swapTransaction: string; lastValidBlockHeight: number }> {
  const res = await fetch(`${JUPITER_API_BASE}/swap`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      quoteResponse,
      userPublicKey,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: "auto",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json()) as {
    swapTransaction?: string;
    lastValidBlockHeight?: number;
    error?: string;
  };
  if (!res.ok || !json.swapTransaction) {
    throw new CashoutError("JUPITER_BUILD_FAILED", `swap build failed: ${json.error ?? res.status}`);
  }
  return { swapTransaction: json.swapTransaction, lastValidBlockHeight: json.lastValidBlockHeight ?? 0 };
}

export interface SwapBounds {
  inputAmount: bigint;
  outputMint: string;
  outAmount: bigint;
}

// Simulate the unsigned tx and check real token deltas against the cap.
async function simulateDeltas(
  tx: VersionedTransaction,
  owner: string,
): Promise<Array<{ mint: string; owner: string; pre: bigint; post: bigint }>> {
  const sim = await rpcCall<{
    value: {
      err: unknown;
      preTokenBalances?: Array<{ accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } }>;
      postTokenBalances?: Array<{ accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } }>;
      logs?: string[] | null;
    };
  }>("simulateTransaction", [
    Buffer.from(tx.serialize()).toString("base64"),
    { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true },
  ]);
  if (sim?.value?.err) {
    throw new CashoutError("SIMULATION_FAILED", `simulation failed: ${JSON.stringify(sim.value.err)}`);
  }
  const byIdx = new Map<number, { mint: string; pre: bigint; post: bigint }>();
  for (const b of sim.value.preTokenBalances ?? []) {
    byIdx.set(b.accountIndex, { mint: b.mint, pre: BigInt(b.uiTokenAmount.amount), post: 0n });
  }
  for (const b of sim.value.postTokenBalances ?? []) {
    const cur = byIdx.get(b.accountIndex) ?? { mint: b.mint, pre: 0n, post: 0n };
    cur.post = BigInt(b.uiTokenAmount.amount);
    byIdx.set(b.accountIndex, cur);
  }
  return [...byIdx.values()].map((v) => ({ ...v, owner }));
}

export async function verifySwapTx(
  swapTransactionB64: string,
  opts: { userPublicKey: string; inputMint: string; maxInputRaw: bigint },
): Promise<SwapBounds> {
  const tx = VersionedTransaction.deserialize(Buffer.from(swapTransactionB64, "base64"));
  const hasJupiter = tx.message.staticAccountKeys.some(
    (k) => k.toBase58() === "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
  );
  if (!hasJupiter) throw new CashoutError("BAD_TX", "transaction does not invoke the Jupiter program");

  const deltas = await simulateDeltas(tx, opts.userPublicKey);
  const spent = deltas.find((d) => d.mint === opts.inputMint && d.pre > d.post);
  const gained = deltas.find((d) => d.mint === USDC_MINT && d.post > d.pre);
  if (!spent) throw new CashoutError("BAD_TX", "transaction does not spend the input mint");
  if (!gained) throw new CashoutError("BAD_TX", "transaction does not output USDC");

  const inputAmount = spent.pre - spent.post;
  const outAmount = gained.post - gained.pre;
  if (inputAmount > opts.maxInputRaw) {
    throw new CashoutError(
      "BOUND_VIOLATION",
      `tx spends ${inputAmount} > cap ${opts.maxInputRaw}`,
    );
  }
  return { inputAmount, outputMint: USDC_MINT, outAmount };
}
