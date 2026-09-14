// POST /api/cashout/confirm { cashoutId, signature }
// Polls confirmation, re-reads balances from chain, asserts the invariant,
// and rebases the election. A confirmed-but-wrong outcome is stored as
// confirmed_mismatch and shown, never hidden.

import { confirmCashout, CashoutGuardError } from "@/lib/engine/cashout";
import { okJson, errJson } from "@/lib/api/helpers";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: { cashoutId?: string; signature?: string };
  try {
    body = await req.json();
  } catch {
    return errJson("BAD_BODY", "invalid JSON body");
  }
  if (!body.cashoutId || typeof body.signature !== "string") {
    return errJson("BAD_BODY", "cashoutId and signature required");
  }

  try {
    const result = await confirmCashout(body.cashoutId, body.signature);
    return okJson(result);
  } catch (e) {
    if (e instanceof CashoutGuardError) {
      const status = e.code === "NOT_FOUND" ? 404 : 400;
      return errJson(e.code, e.message, status);
    }
    return errJson("CONFIRM_FAILED", (e as Error).message, 500);
  }
}
