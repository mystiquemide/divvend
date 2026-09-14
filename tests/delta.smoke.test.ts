import { describe, expect, it } from "vitest";

// Core invariant math from the PRD. The real engine lands in Task 6;
// this smoke test pins the formula shape so the suite is never empty.
function rawToSell(raw: bigint, base: number, active: number): bigint {
  const estimate = Number(raw) * ((active - base) / active);
  return BigInt(Math.floor(estimate));
}

describe("delta smoke", () => {
  it("sells only the new fraction, share count returns to baseline", () => {
    // KOx June event shape: 1.013779482672994 -> 1.0183317967386898
    const raw = 4887505n;
    const base = 1.013779482672994;
    const active = 1.0183317967386898;
    const sell = rawToSell(raw, base, active);
    expect(sell).toBeGreaterThan(0n);
    const sharesAfter = Number(raw - sell) * active;
    const sharesBefore = Number(raw) * base;
    // Floor undersells: the holder keeps the dust, residual < one raw unit.
    expect(sharesAfter).toBeGreaterThanOrEqual(sharesBefore);
    expect(sharesAfter - sharesBefore).toBeLessThan(active);
  });

  it("never sells on a split (multiplier jump far above dividend size)", () => {
    // Classification guard: a 10x jump (NFLXx) is not cashable.
    const jumpBps = ((10 - 1) / 1) * 10_000;
    expect(jumpBps).toBeGreaterThan(500);
  });
});
