// Fixture math: the devnet mints are created with fixed multiplier
// schedules (1.0 -> 1.006 dividend, 1.0 -> 4.0 split). These tests pin
// the delta engine's classification of exactly those shapes, and the
// fixture state file schema that `fixture:status` reads.

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { computeDelta } from "../lib/engine/delta";

const RAW = 100n * 10n ** 6n; // fixture mints 100 units at 6 decimals

describe("devnet fixture params", () => {
  it("1.0 -> 1.006 classifies as a cashable dividend (~60bps)", () => {
    const d = computeDelta({
      raw: RAW,
      baselineMult: "1.0",
      activeMult: "1.006",
      reason: "Dividend",
    });
    expect(d.cashable).toBe(true);
    expect(d.rawToSell).toBeGreaterThan(0n);
    expect(d.sharesAfter.gte(d.sharesBefore)).toBe(true);
    expect(d.residualShares.lt(1.006)).toBe(true);
  });

  it("1.0 -> 4.0 refuses as JUMP_TOO_LARGE even when labelled Dividend", () => {
    const d = computeDelta({
      raw: RAW,
      baselineMult: "1.0",
      activeMult: "4.0",
      reason: "Dividend",
    });
    expect(d.cashable).toBe(false);
    expect(d.blockedReason).toBe("JUMP_TOO_LARGE");
  });

  it("1.0 -> 4.0 labelled Split refuses as NOT_DIVIDEND", () => {
    const d = computeDelta({
      raw: RAW,
      baselineMult: "1.0",
      activeMult: "4.0",
      reason: "Split",
    });
    expect(d.cashable).toBe(false);
    expect(d.blockedReason).toBe("NOT_DIVIDEND");
  });

  it("fixture state file, when present, carries mint + schedule fields", () => {
    const p = ".keys/devnet-fixture.json";
    if (!existsSync(p)) return; // pre-create: nothing to check yet
    const s = JSON.parse(readFileSync(p, "utf8"));
    expect(typeof s.payer).toBe("string");
    if (s.dividendMint) {
      expect(typeof s.dividendMint).toBe("string");
      expect(typeof s.splitMint).toBe("string");
      expect(typeof s.dividendAta).toBe("string");
      expect(typeof s.splitAta).toBe("string");
      expect(s.dividendEffectiveTs).toBeGreaterThan(0);
      expect(s.splitEffectiveTs).toBeGreaterThan(0);
    }
  });
});
