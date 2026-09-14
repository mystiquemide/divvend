// GET  /api/elections?wallet=<pubkey> -> { elections }
// POST /api/elections { wallet, mint, mode, nonce, signature }
//   verifies the signed nonce message, then records the baseline from a live
//   chain read (raw balance, active multiplier, slot) at that moment.

import { eq, and } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { elections } from "@/lib/db/schema";
import { readMint } from "@/lib/chain/mint";
import { rpcCall, isRpcErr, rpcBatch } from "@/lib/chain/rpc";
import { resolveSymbol, resolveMint } from "@/lib/registry/xstocks";
import {
  verifyElectionSignature,
  ElectionAuthError,
} from "@/lib/auth/election-message";
import { okJson, errJson, isPubkey, ataFor } from "@/lib/api/helpers";

export const dynamic = "force-dynamic";

function rowJson(r: typeof elections.$inferSelect) {
  return { ...r, baselineSlot: r.baselineSlot.toString() };
}

export async function GET(req: Request) {
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  if (!isPubkey(wallet)) return errJson("BAD_WALLET", "missing or invalid wallet param");
  try {
    const rows = await db().select().from(elections).where(eq(elections.wallet, wallet));
    return okJson({ elections: rows.map(rowJson) });
  } catch (e) {
    return errJson("DB_DOWN", (e as Error).message, 500);
  }
}

interface TokenAccountParsed {
  value?: {
    data?: { parsed?: { info?: { tokenAmount?: { amount?: string } } } };
  } | null;
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return errJson("BAD_BODY", "invalid JSON body");
  }
  const { wallet, mint, mode, nonce, signature } = body as {
    wallet?: string; mint?: string; mode?: string; nonce?: string; signature?: string;
  };
  if (!isPubkey(wallet)) return errJson("BAD_WALLET", "invalid wallet");
  if (!isPubkey(mint)) return errJson("BAD_MINT", "invalid mint");
  if (mode !== "CASH" && mode !== "DRIP") return errJson("BAD_MODE", "mode must be CASH or DRIP");
  if (typeof nonce !== "string" || typeof signature !== "string") {
    return errJson("BAD_BODY", "nonce and signature are required");
  }

  try {
    await verifyElectionSignature({ wallet, mint, mode, nonce, signatureB64: signature });
  } catch (e) {
    if (e instanceof ElectionAuthError) return errJson(e.code, e.message, 401);
    throw e;
  }

  try {
    // Registry FK: the mint must be a known xStock.
    const symbol = await resolveSymbol(mint);
    if (!symbol) return errJson("NOT_XSTOCK", "mint is not in the xStocks registry");
    await resolveMint(symbol); // upserts registry_mints

    // Baseline from a live chain read: ATA raw, active multiplier, slot.
    const tokenAccount = ataFor(wallet, mint);
    const [taRes, slotRes] = await rpcBatch([
      { method: "getAccountInfo", params: [tokenAccount, { encoding: "jsonParsed" }] },
      { method: "getSlot", params: [] },
    ]);
    const mintInfo = await readMint(mint);

    let raw = 0n;
    if (!isRpcErr(taRes)) {
      const amt = (taRes as TokenAccountParsed)?.value?.data?.parsed?.info?.tokenAmount?.amount;
      if (amt) raw = BigInt(amt);
    }
    const slot = isRpcErr(slotRes) ? 0n : BigInt((slotRes as number | string).toString());

    const [row] = await db()
      .insert(elections)
      .values({
        wallet,
        mint,
        mode,
        baselineRaw: raw.toString(),
        baselineMult: mintInfo.activeMultiplier.toString(),
        baselineSlot: slot,
        baselineTs: new Date(),
      })
      .onConflictDoUpdate({
        target: [elections.wallet, elections.mint],
        set: {
          mode,
          baselineRaw: raw.toString(),
          baselineMult: mintInfo.activeMultiplier.toString(),
          baselineSlot: slot,
          baselineTs: new Date(),
        },
      })
      .returning();
    return okJson({ election: rowJson(row) });
  } catch (e) {
    return errJson("ELECTION_FAILED", (e as Error).message, 500);
  }
}
