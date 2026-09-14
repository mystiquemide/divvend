import { describe, expect, it } from "vitest";
import { fetchHistory, resolveMint, resolveSymbol } from "../lib/registry/xstocks";

describe("xstocks registry", () => {
  it("resolves KOx, STRCx, MRKx, NFLXx to Solana mints", async () => {
    const ko = await resolveMint("KOx");
    const strc = await resolveMint("STRCx");
    const mrk = await resolveMint("MRKx");
    const nflx = await resolveMint("NFLXx");
    expect(ko).toBe("XsaBXg8dU5cPM6ehmVctMkVqoiRG2ZjMo1cyBJ3AykQ");
    expect(strc).toBe("Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH");
    expect(mrk).toBe("XsnQnU7AdbRZYe2akqqpibDdXjkieGFfSkbkjX1Sd1X");
    expect(nflx).toBeTruthy();
    expect(nflx).not.toBe(ko);
  });

  it("NFLXx history shows a Split 1 -> 10", async () => {
    const h = await fetchHistory("NFLXx");
    const split = h.find((e) => e.reason === "Split");
    expect(split).toBeTruthy();
    expect(split!.previousMultiplier.toString()).toBe("1");
    expect(split!.multiplier.toString()).toBe("10");
  });

  it("KOx history is all Dividends", async () => {
    const h = await fetchHistory("KOx");
    expect(h.length).toBeGreaterThanOrEqual(4);
    expect(h.every((e) => e.reason === "Dividend")).toBe(true);
  });

  it("unknown mint resolves to null", async () => {
    const sym = await resolveSymbol("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    expect(sym).toBeNull();
  });
});
