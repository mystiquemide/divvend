// GET /api/elections/nonce?wallet=<pk>&mint=<pk>&mode=CASH|DRIP
// Issues the exact message the wallet signs. Nonce is single-use, 5min ttl.

import { issueNonce } from "@/lib/auth/election-message";
import { okJson, errJson, isPubkey } from "@/lib/api/helpers";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const wallet = q.get("wallet") ?? "";
  const mint = q.get("mint") ?? "";
  const mode = q.get("mode") ?? "";
  if (!isPubkey(wallet)) return errJson("BAD_WALLET", "missing or invalid wallet param");
  if (!isPubkey(mint)) return errJson("BAD_MINT", "missing or invalid mint param");
  if (mode !== "CASH" && mode !== "DRIP") return errJson("BAD_MODE", "mode must be CASH or DRIP");

  try {
    const { nonce, message, expiresAt } = await issueNonce(wallet, mint, mode);
    return okJson({ nonce, message, expiresAt });
  } catch (e) {
    return errJson("DB_DOWN", (e as Error).message, 500);
  }
}
