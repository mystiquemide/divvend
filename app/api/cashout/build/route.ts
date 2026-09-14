// POST /api/cashout/build { cashoutId }
// Recomputes the delta from live chain state (STALE_QUOTE if it moved),
// builds the Jupiter swap, and refuses to hand it back unless the simulated
// spend is <= rawToSell and the output is USDC.

import { buildCashout, CashoutGuardError } from "@/lib/engine/cashout";
import { CashoutError } from "@/lib/engine/jupiter";
import { okJson, errJson } from "@/lib/api/helpers";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: { cashoutId?: string };
  try {
    body = await req.json();
  } catch {
    return errJson("BAD_BODY", "invalid JSON body");
  }
  if (!body.cashoutId) return errJson("BAD_BODY", "cashoutId required");

  try {
    const result = await buildCashout(body.cashoutId);
    return okJson(result);
  } catch (e) {
    if (e instanceof CashoutGuardError) {
      const status = e.code === "NOT_FOUND" ? 404 : e.code === "CONFLICT" ? 409 : 400;
      return errJson(e.code, e.message, status);
    }
    if (e instanceof CashoutError) return errJson(e.code, e.message, 502);
    return errJson("BUILD_FAILED", (e as Error).message, 500);
  }
}
