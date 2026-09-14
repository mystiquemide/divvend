// POST /api/cashout/quote { wallet, mint }
// Runs the guard chain, computes the delta, takes a real Jupiter quote, and
// opens a cashouts row. First guard failure returns its code; nothing opens.

import { quoteCashout, CashoutGuardError } from "@/lib/engine/cashout";
import { CashoutError } from "@/lib/engine/jupiter";
import { okJson, errJson, isPubkey } from "@/lib/api/helpers";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: { wallet?: string; mint?: string };
  try {
    body = await req.json();
  } catch {
    return errJson("BAD_BODY", "invalid JSON body");
  }
  if (!isPubkey(body.wallet)) return errJson("BAD_WALLET", "invalid wallet");
  if (!isPubkey(body.mint)) return errJson("BAD_MINT", "invalid mint");

  try {
    const result = await quoteCashout(body.wallet, body.mint);
    return okJson(result);
  } catch (e) {
    if (e instanceof CashoutGuardError) {
      const status = e.code === "CONFLICT" ? 409 : 400;
      return errJson(e.code, e.message, status);
    }
    if (e instanceof CashoutError) return errJson(e.code, e.message, 502);
    return errJson("QUOTE_FAILED", (e as Error).message, 500);
  }
}
