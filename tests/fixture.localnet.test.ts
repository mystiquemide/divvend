// On-chain fixture read: mint.ts must read the fixture mints correctly
// before and after the scheduled multiplier activation.
// Runs only when the fixture state exists and FIXTURE_RPC is set
// (e.g. FIXTURE_RPC=http://localhost:8899 with solana-test-validator up).

import { describe, it, expect, beforeAll } from "vitest";
import { existsSync, readFileSync } from "node:fs";

const STATE = ".keys/devnet-fixture.json";
const FIXTURE_RPC = process.env.FIXTURE_RPC;
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : null;
const ready = !!(state?.dividendMint && FIXTURE_RPC);

describe.skipIf(!ready)("fixture mints on local validator", () => {
  beforeAll(() => {
    process.env.SOLANA_RPC_PRIMARY = FIXTURE_RPC;
  });

  it("dividend mint exposes the scheduled 1.0 -> 1.006 update", async () => {
    const { readMint } = await import("../lib/chain/mint");
    const info = await readMint(state.dividendMint);
    expect(info.oldMultiplier.toString()).toBe("1");
    expect(info.newMultiplier.toString()).toBe("1.006");
    expect(info.effectiveTs).toBe(state.dividendEffectiveTs);
    const now = Math.floor(Date.now() / 1000);
    // active multiplier is old before effectiveTs, new after
    expect(info.activeMultiplier.toString()).toBe(now >= info.effectiveTs ? "1.006" : "1");
    expect(info.activeSource).toBe(now >= info.effectiveTs ? "new" : "old");
    expect(info.paused).toBe(false);
  });

  it("split mint exposes the scheduled 1.0 -> 4.0 update", async () => {
    const { readMint } = await import("../lib/chain/mint");
    const info = await readMint(state.splitMint);
    expect(info.oldMultiplier.toString()).toBe("1");
    expect(info.newMultiplier.toString()).toBe("4");
    expect(info.effectiveTs).toBe(state.splitEffectiveTs);
  });
});
