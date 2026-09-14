// Integration: quoteCashout against the local-validator fixture.
// Seeds registry/election/event rows for the fixture mints, then runs the
// real guard chain + Jupiter call. Expected outcomes are deterministic from
// the fixture's real effectiveTs: inside +-15min -> ACTIVATION_WINDOW;
// outside -> NO_ROUTE (Jupiter cannot route a localnet mint).
// The split mint refuses as NOT_CASHABLE through the full stack.
// Runs only when FIXTURE_RPC and the fixture state exist.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";

const STATE = ".keys/devnet-fixture.json";
const FIXTURE_RPC = process.env.FIXTURE_RPC;
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : null;
const ready = !!(state?.dividendMint && FIXTURE_RPC && process.env.DATABASE_URL);

describe.skipIf(!ready)("quoteCashout on local fixture", () => {
  let dbMod: typeof import("../lib/db/client");
  let schema: typeof import("../lib/db/schema");
  let cashoutMod: typeof import("../lib/engine/cashout");

  beforeAll(async () => {
    process.env.SOLANA_RPC_PRIMARY = FIXTURE_RPC;
    dbMod = await import("../lib/db/client");
    schema = await import("../lib/db/schema");
    cashoutMod = await import("../lib/engine/cashout");
    const db = dbMod.db();
    await db.insert(schema.registryMints).values([
      { mint: state.dividendMint, symbol: "DIVT", underlying: "DIV", name: "Divvend Dividend Test", decimals: 8 },
      { mint: state.splitMint, symbol: "SPLT", underlying: "SPL", name: "Divvend Split Test", decimals: 8 },
    ]).onConflictDoNothing();
    await db.insert(schema.events).values([
      {
        mint: state.dividendMint,
        prevMult: "1",
        newMult: "1.006",
        effectiveTs: new Date(state.dividendEffectiveTs * 1000),
        reason: "Dividend",
        source: "onchain",
      },
      {
        mint: state.splitMint,
        prevMult: "1",
        newMult: "4",
        effectiveTs: new Date(state.splitEffectiveTs * 1000),
        reason: "Split",
        source: "onchain",
      },
    ]).onConflictDoNothing();
    await db.insert(schema.elections).values([
      {
        wallet: state.payer, mint: state.dividendMint, mode: "CASH",
        baselineRaw: "10000000000", baselineMult: "1", baselineSlot: 1n, baselineTs: new Date(),
      },
      {
        wallet: state.payer, mint: state.splitMint, mode: "CASH",
        baselineRaw: "10000000000", baselineMult: "1", baselineSlot: 1n, baselineTs: new Date(),
      },
    ]).onConflictDoNothing();
  });

  afterAll(async () => {
    const db = dbMod.db();
    await db.delete(schema.cashouts).where(eq(schema.cashouts.wallet, state.payer));
    await db.delete(schema.elections).where(eq(schema.elections.wallet, state.payer));
    await db.delete(schema.events).where(eq(schema.events.mint, state.dividendMint));
    await db.delete(schema.events).where(eq(schema.events.mint, state.splitMint));
    await db.delete(schema.registryMints).where(eq(schema.registryMints.mint, state.dividendMint));
    await db.delete(schema.registryMints).where(eq(schema.registryMints.mint, state.splitMint));
  });

  it("dividend mint: passes every guard, then ACTIVATION_WINDOW or NO_ROUTE", async () => {
    const now = Math.floor(Date.now() / 1000);
    const inWindow = Math.abs(now - state.dividendEffectiveTs) <= 900;
    try {
      await cashoutMod.quoteCashout(state.payer, state.dividendMint);
      throw new Error("quote should not succeed for a localnet mint");
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (inWindow) {
        expect(code).toBe("ACTIVATION_WINDOW");
      } else {
        expect(code).toBe("NO_ROUTE");
      }
    }
  });

  it("split mint refuses as NOT_CASHABLE through the full stack", async () => {
    try {
      await cashoutMod.quoteCashout(state.payer, state.splitMint);
      throw new Error("split should never quote");
    } catch (e) {
      expect((e as { code?: string }).code).toBe("NOT_CASHABLE");
      expect((e as Error).message).toContain("Split");
    }
  });
});
