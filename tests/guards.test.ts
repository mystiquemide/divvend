import { describe, expect, it } from "vitest";
import { runGuards, fetchPostActivationTxCount } from "../lib/engine/guards";

const NOW = 1_800_000_000;
const EFF = NOW - 3600; // activated an hour ago

const base = {
  electionMode: "CASH" as const,
  reason: "Dividend" as const,
  jumpBps: "45",
  rawToSell: 21847n,
  effectiveTs: EFF,
  paused: false,
  postActivationTxCount: 0,
  hasActiveCashout: false,
  now: NOW,
};

describe("runGuards ordered chain", () => {
  it("passes a clean dividend context", () => {
    expect(runGuards(base)).toEqual({ ok: true });
  });

  it("DRIP election -> NOT_CASHABLE", () => {
    const r = runGuards({ ...base, electionMode: "DRIP" });
    expect(r).toMatchObject({ ok: false, code: "NOT_CASHABLE" });
  });

  it("Split reason -> NOT_CASHABLE", () => {
    const r = runGuards({ ...base, reason: "Split" });
    expect(r).toMatchObject({ ok: false, code: "NOT_CASHABLE" });
  });

  it("6% jump -> NOT_CASHABLE", () => {
    const r = runGuards({ ...base, jumpBps: "600" });
    expect(r).toMatchObject({ ok: false, code: "NOT_CASHABLE" });
  });

  it("zero sellable -> NOTHING_TO_CASH", () => {
    const r = runGuards({ ...base, rawToSell: 0n });
    expect(r).toMatchObject({ ok: false, code: "NOTHING_TO_CASH" });
  });

  it("inside activation window -> ACTIVATION_WINDOW", () => {
    const r = runGuards({ ...base, effectiveTs: NOW - 300 });
    expect(r).toMatchObject({ ok: false, code: "ACTIVATION_WINDOW" });
  });

  it("paused mint -> MINT_PAUSED", () => {
    const r = runGuards({ ...base, paused: true });
    expect(r).toMatchObject({ ok: false, code: "MINT_PAUSED" });
  });

  it("one signature after effectiveTs -> REBASELINE_REQUIRED", () => {
    const r = runGuards({ ...base, postActivationTxCount: 1 });
    expect(r).toMatchObject({ ok: false, code: "REBASELINE_REQUIRED" });
  });

  it("existing active cashout -> CONFLICT", () => {
    const r = runGuards({ ...base, hasActiveCashout: true });
    expect(r).toMatchObject({ ok: false, code: "CONFLICT" });
  });

  it("first failure wins: paused + conflict reports MINT_PAUSED", () => {
    const r = runGuards({ ...base, paused: true, hasActiveCashout: true });
    expect(r).toMatchObject({ ok: false, code: "MINT_PAUSED" });
  });
});

describe("fetchPostActivationTxCount (live)", () => {
  it("demo KOx token account count is a number >= 0", async () => {
    const n = await fetchPostActivationTxCount(
      "4QmroMMsmUCZvHMpeXv26UeXSQSPN8taW5skkJote4nY",
      1781481300, // June activation; purchases landed after it
    );
    expect(n).toBeGreaterThanOrEqual(0);
  });
});
