// GET /api/registry -> { mints }
// Registry rows enriched with a live mint read. If the table is empty the
// watched symbols are resolved first, which populates it.

import { db } from "@/lib/db/client";
import { registryMints } from "@/lib/db/schema";
import { readMint } from "@/lib/chain/mint";
import { resolveMint } from "@/lib/registry/xstocks";
import { WATCHED_MINTS } from "@/lib/constants";
import { okJson, errJson } from "@/lib/api/helpers";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    let rows = await db().select().from(registryMints);
    if (!rows.length) {
      for (const symbol of Object.values(WATCHED_MINTS)) {
        await resolveMint(symbol).catch(() => null);
      }
      rows = await db().select().from(registryMints);
    }
    const mints = await Promise.all(
      rows.map(async (r) => {
        const live = await readMint(r.mint).catch(() => null);
        return {
          mint: r.mint,
          symbol: r.symbol,
          underlying: r.underlying,
          name: r.name,
          decimals: r.decimals,
          activeMultiplier: live?.activeMultiplier.toString() ?? null,
          newMultiplier: live?.newMultiplier.toString() ?? null,
          effectiveTs: live?.effectiveTs ?? 0,
          paused: live?.paused ?? null,
        };
      }),
    );
    return okJson({ mints });
  } catch (e) {
    return errJson("REGISTRY_FAILED", (e as Error).message, 500);
  }
}
