// GET /api/events?mint=<pubkey> -> { events }
// Reads the events table; syncs from the xStocks API when the mint resolves.

import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { events } from "@/lib/db/schema";
import { resolveSymbol, syncEvents } from "@/lib/registry/xstocks";
import { okJson, errJson, isPubkey } from "@/lib/api/helpers";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const mint = new URL(req.url).searchParams.get("mint") ?? "";
  if (!isPubkey(mint)) return errJson("BAD_MINT", "missing or invalid mint param");

  try {
    const symbol = await resolveSymbol(mint).catch(() => null);
    if (symbol) await syncEvents(symbol).catch(() => null);
    const rows = await db()
      .select()
      .from(events)
      .where(eq(events.mint, mint))
      .orderBy(desc(events.effectiveTs));
    return okJson({ events: rows, symbol });
  } catch (e) {
    return errJson("EVENTS_FAILED", (e as Error).message, 500);
  }
}
