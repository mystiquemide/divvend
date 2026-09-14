// GET /api/positions?wallet=<pubkey>
// Live positions joined to the wallet's elections and the latest event per
// mint. pending is the computed delta once a multiplier is active above the
// elected baseline.

import Decimal from "decimal.js";
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { elections, events } from "@/lib/db/schema";
import { getPositions } from "@/lib/chain/positions";
import { computeDelta } from "@/lib/engine/delta";
import { okJson, errJson, isPubkey } from "@/lib/api/helpers";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  if (!isPubkey(wallet)) return errJson("BAD_WALLET", "missing or invalid wallet param");

  try {
    const [positions, electRows] = await Promise.all([
      getPositions(wallet),
      db().select().from(elections).where(eq(elections.wallet, wallet)),
    ]);
    const electByMint = new Map(electRows.map((e) => [e.mint, e]));

    const out = await Promise.all(
      positions.map(async (p) => {
        const el = electByMint.get(p.mint);
        const election = el
          ? { mode: el.mode, baselineMult: el.baselineMult, baselineRaw: el.baselineRaw }
          : null;

        let pending = null;
        if (el) {
          const evRows = await db()
            .select()
            .from(events)
            .where(eq(events.mint, p.mint))
            .orderBy(desc(events.effectiveTs))
            .limit(1);
          const ev = evRows[0];
          const active = new Decimal(p.activeMultiplier);
          const baseline = new Decimal(el.baselineMult);
          if (active.gt(baseline)) {
            const d = computeDelta({
              raw: BigInt(p.raw),
              baselineMult: baseline,
              activeMult: active,
              reason: ev?.reason ?? "Unknown",
            });
            pending = {
              dividendShares: d.dividendShares.toString(),
              rawToSell: d.rawToSell.toString(),
              reason: ev?.reason ?? "Unknown",
              effectiveTs: ev ? Math.floor(ev.effectiveTs.getTime() / 1000) : p.effectiveTs,
              cashable: d.cashable,
              blockedReason: d.blockedReason,
            };
          }
        }
        return { ...p, election, pending };
      }),
    );
    return okJson({ positions: out });
  } catch (e) {
    return errJson("POSITIONS_FAILED", (e as Error).message, 500);
  }
}
