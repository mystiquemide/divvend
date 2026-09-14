import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { getPositions, priceUsd } from "../lib/chain/positions";

const DEMO_WALLET = "BQTUMF8gdB8dyfBy95CkxJ3b6m9Se7r6hxZUKRsSeAjC";
const KO_MINT = "XsaBXg8dU5cPM6ehmVctMkVqoiRG2ZjMo1cyBJ3AykQ";
const STRC_MINT = "Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH";

describe("positions (live mainnet)", () => {
  it("demo wallet returns KOx and STRCx matching Phantom values", async () => {
    const positions = await getPositions(DEMO_WALLET);
    const ko = positions.find((p) => p.mint === KO_MINT);
    const strc = positions.find((p) => p.mint === STRC_MINT);
    expect(ko).toBeTruthy();
    expect(strc).toBeTruthy();
    // Phantom-displayed values recorded 14 Sep 17:04 UTC
    expect(ko!.raw).toBe("4887505");
    // chain/wallet display truncates to token decimals
    expect(new Decimal(ko!.displayedShares).div(1e8).toFixed(8, Decimal.ROUND_DOWN)).toBe("0.04977101");
    expect(strc!.raw).toBe("4564483");
    expect(new Decimal(strc!.displayedShares).div(1e8).toFixed(8, Decimal.ROUND_DOWN)).toBe("0.04933717");
    expect(ko!.symbol).toBe("KOx");
    expect(strc!.symbol).toBe("STRCx");
  });

  it("returns a USDC price for KOx", async () => {
    const p = await priceUsd(KO_MINT, 8);
    expect(p).not.toBeNull();
    expect(p!.gt(50)).toBe(true); // KO trades ~$80; generous band
    expect(p!.lt(120)).toBe(true);
  });
});
