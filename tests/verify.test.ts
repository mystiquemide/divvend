import { describe, expect, it } from "vitest";
import { verifyCashout, confirmSignature } from "../lib/engine/verify";
import { rpcCall } from "../lib/chain/rpc";

const KO_MINT = "XsaBXg8dU5cPM6ehmVctMkVqoiRG2ZjMo1cyBJ3AykQ";
const KO_TA = "4QmroMMsmUCZvHMpeXv26UeXSQSPN8taW5skkJote4nY";
const DEMO = "BQTUMF8gdB8dyfBy95CkxJ3b6m9Se7r6hxZUKRsSeAjC";

describe("verifyCashout", () => {
  it("reads deltas for a real confirmed tx on the demo wallet", async () => {
    const sigs = await rpcCall<Array<{ signature: string }>>("getSignaturesForAddress", [
      KO_TA,
      { limit: 1 },
    ]);
    const sig = sigs[0].signature;
    const res = await verifyCashout({
      wallet: DEMO,
      mint: KO_MINT,
      tokenAccount: KO_TA,
      rawBefore: 4887505n,
      baselineMult: "1.013779482672994",
      signature: sig,
    });
    expect(res.confirmed).toBe(true);
    expect(res.rawAfter).toBe(4887505n);
    expect(res.activeMultiplier).toBeTruthy();
    expect(res.sharesAfter).toBeTruthy();
    expect(res.explorer.tx).toContain(sig);
    // This tx was the purchase, not a cash-out — invariant may be false; the
    // field must exist and be a boolean.
    expect(typeof res.invariantOk).toBe("boolean");
  });

  it("returns confirmed=false for a nonsense signature", async () => {
    const res = await confirmSignature(
      "1111111111111111111111111111111111111111111111111111111111111111",
      2,
      500,
    );
    expect(res.confirmed).toBe(false);
  });
});
