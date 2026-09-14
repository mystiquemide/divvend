import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { computeDelta, per100Usd } from "../lib/engine/delta";

describe("computeDelta", () => {
  it("real KOx June event: sells the new fraction only", () => {
    // baseline 1.013779482672994 -> active 1.0183317967386898, demo wallet raw.
    const d = computeDelta({
      raw: 4887505n,
      baselineMult: "1.013779482672994",
      activeMult: "1.0183317967386898",
      reason: "Dividend",
    });
    expect(d.cashable).toBe(true);
    expect(d.rawToSell).toBeGreaterThan(0n);
    // Invariant: holder never loses shares; residual dust < one raw unit.
    expect(d.sharesAfter.gte(d.sharesBefore)).toBe(true);
    expect(d.residualShares.lt(new Decimal("1.0183317967386898"))).toBe(true);
    expect(d.residualShares.gte(0)).toBe(true);
  });

  it("a ~0.45% September-size bump stays cashable", () => {
    const d = computeDelta({
      raw: 4887505n,
      baselineMult: "1.0183317967386898",
      activeMult: "1.0228", // plausible Sept KO dividend scale
      reason: "Dividend",
    });
    expect(d.cashable).toBe(true);
    expect(d.rawToSell).toBeGreaterThan(0n);
  });

  it("blocks NFLXx-style split even if the reason said Dividend", () => {
    const d = computeDelta({
      raw: 100_000_000n,
      baselineMult: "1",
      activeMult: "10",
      reason: "Dividend", // mislabelled on purpose: jump guard must still block
    });
    expect(d.cashable).toBe(false);
    expect(d.blockedReason).toBe("JUMP_TOO_LARGE");
  });

  it("blocks a real Split by reason", () => {
    const d = computeDelta({
      raw: 100_000_000n,
      baselineMult: "1",
      activeMult: "10",
      reason: "Split",
    });
    expect(d.cashable).toBe(false);
    expect(d.blockedReason).toBe("NOT_DIVIDEND");
  });

  it("blocks a 6% 'Dividend' (above the 5% guard)", () => {
    const d = computeDelta({
      raw: 100_000_000n,
      baselineMult: "1",
      activeMult: "1.06",
      reason: "Dividend",
    });
    expect(d.cashable).toBe(false);
    expect(d.blockedReason).toBe("JUMP_TOO_LARGE");
  });

  it("blocks when the delta rounds to zero", () => {
    const d = computeDelta({
      raw: 10n,
      baselineMult: "1",
      activeMult: "1.0000001",
      reason: "Dividend",
    });
    expect(d.cashable).toBe(false);
    expect(d.blockedReason).toBe("NOTHING_TO_CASH");
  });

  it("invariant holds over 1000 random cases", () => {
    let seed = 42;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let i = 0; i < 1000; i++) {
      const raw = BigInt(Math.floor(rnd() * 1e9) + 1);
      const base = new Decimal(1).plus(rnd() * 0.2); // 1.0 - 1.2
      const bump = base.times(rnd() * 0.049); // under 5%
      const active = base.plus(bump);
      const d = computeDelta({ raw, baselineMult: base, activeMult: active, reason: "Dividend" });
      if (d.rawToSell <= 0n) continue;
      // (raw - rawToSell) * active >= raw * baseline, residual < active
      expect(d.sharesAfter.gte(d.sharesBefore)).toBe(true);
      expect(d.residualShares.lt(active)).toBe(true);
      // and rawToSell is never more than the exact fractional amount
      const exact = new Decimal(raw.toString()).times(active.minus(base)).div(active);
      expect(new Decimal(d.rawToSell.toString()).lte(exact)).toBe(true);
      expect(new Decimal(d.rawToSell.toString()).gt(exact.minus(1))).toBe(true);
    }
  });
});

describe("per100Usd", () => {
  it("matches the demo-script scale ($37.10 per 100 for KOx June)", () => {
    // 100 * (1.0183317967386898 - 1.013779482672994) * ~$81.4 KO price
    const v = per100Usd("1.013779482672994", "1.0183317967386898", "81.4");
    expect(v.gt(36)).toBe(true);
    expect(v.lt(38)).toBe(true);
  });
});
