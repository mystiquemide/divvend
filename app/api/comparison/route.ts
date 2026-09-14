// GET /api/comparison?mint=<pk>&eventId=<id>
// The DRIP-side proof: the public holder and our untouched wallet, same mint,
// same event. sharesBefore/After use the event's official multipliers; the
// tx count after activation is what makes the public wallet silent proof.

import Decimal from "decimal.js";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { cashouts, events } from "@/lib/db/schema";
import { rpcCall, rpcBatch, isRpcErr } from "@/lib/chain/rpc";
import { fetchPostActivationTxCount } from "@/lib/engine/guards";
import { okJson, errJson, isPubkey, ataFor } from "@/lib/api/helpers";

export const dynamic = "force-dynamic";

interface TokenAccountParsed {
  value?: {
    data?: { parsed?: { info?: { tokenAmount?: { amount?: string } } } };
  } | null;
}

async function rawOf(tokenAccount: string): Promise<bigint | null> {
  const res = await rpcCall<TokenAccountParsed>("getAccountInfo", [
    tokenAccount,
    { encoding: "jsonParsed" },
  ]);
  const amt = res?.value?.data?.parsed?.info?.tokenAmount?.amount;
  return amt != null ? BigInt(amt) : null;
}

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const mint = q.get("mint") ?? "";
  const eventId = q.get("eventId") ?? "";
  if (!isPubkey(mint)) return errJson("BAD_MINT", "missing or invalid mint param");
  if (!eventId) return errJson("BAD_EVENT", "missing eventId param");

  try {
    const evRows = await db().select().from(events).where(eq(events.id, eventId)).limit(1);
    const ev = evRows[0];
    if (!ev || ev.mint !== mint) return errJson("BAD_EVENT", "event not found for mint", 404);
    const effectiveTs = Math.floor(ev.effectiveTs.getTime() / 1000);
    const prev = new Decimal(ev.prevMult);
    const next = new Decimal(ev.newMult);

    const candidates: Array<{ address: string; label: "public" | "ours" }> = [];
    const pub = process.env.NEXT_PUBLIC_COMPARISON_PUBLIC_WALLET;
    const ours = process.env.NEXT_PUBLIC_COMPARISON_OURS_WALLET;
    if (isPubkey(pub)) candidates.push({ address: pub, label: "public" });
    if (isPubkey(ours)) candidates.push({ address: ours, label: "ours" });

    const wallets = await Promise.all(
      candidates.map(async (c) => {
        const tokenAccount = ataFor(c.address, mint);
        const [rawNow, txCount, coRows] = await Promise.all([
          rawOf(tokenAccount).catch(() => null),
          fetchPostActivationTxCount(tokenAccount, effectiveTs).catch(() => 0),
          db()
            .select()
            .from(cashouts)
            .where(and(eq(cashouts.wallet, c.address), eq(cashouts.mint, mint), eq(cashouts.eventId, eventId)))
            .limit(1)
            .catch(() => []),
        ]);
        const co = coRows[0];
        // If this wallet cashed out, its baseline raw is the recorded pre-sell
        // amount, not the current balance.
        const rawBefore = co ? new Decimal(co.rawBefore) : new Decimal((rawNow ?? 0n).toString());
        const rawAfter = new Decimal((rawNow ?? 0n).toString());
        return {
          address: c.address,
          label: c.label,
          tokenAccount,
          sharesBefore: rawBefore.times(prev).toString(),
          sharesAfter: rawAfter.times(next).toString(),
          txCountInWindow: txCount,
          usdcDelta: co?.usdcReceived ?? null,
          cashedOut: !!co,
        };
      }),
    );
    return okJson({ wallets, event: ev });
  } catch (e) {
    return errJson("COMPARISON_FAILED", (e as Error).message, 500);
  }
}
