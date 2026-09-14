import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { activeMultiplier, parseMintAccount, readMint } from "../lib/chain/mint";

// Recorded on-chain KOx state, 14 Sep 2026 (June event still posted).
const KO_MINT = "XsaBXg8dU5cPM6ehmVctMkVqoiRG2ZjMo1cyBJ3AykQ";
const STRC_MINT = "Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH";

const koFixture = {
  data: {
    parsed: {
      info: {
        decimals: 8,
        extensions: [
          {
            extension: "scaledUiAmountConfig",
            state: {
              authority: "S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS",
              multiplier: "1.013779482672994",
              newMultiplier: "1.0183317967386898",
              newMultiplierEffectiveTimestamp: 1781481300, // 2026-06-14T23:55Z
            },
          },
          { extension: "pausableConfig", state: { paused: false } },
          { extension: "tokenMetadata", state: { symbol: "KOx", name: "Coca-Cola xStock" } },
        ],
      },
    },
  },
};

describe("activeMultiplier", () => {
  it("returns new once effectiveTs has passed", () => {
    const { active, source } = activeMultiplier(
      "1.013779482672994",
      "1.0183317967386898",
      1781481300,
      1781481301,
    );
    expect(source).toBe("new");
    expect(active.toString()).toBe("1.0183317967386898");
  });

  it("returns old while effectiveTs is in the future", () => {
    const { active, source } = activeMultiplier(
      "1.013779482672994",
      "1.0183317967386898",
      1781481300,
      1781481299,
    );
    expect(source).toBe("old");
    expect(active.toString()).toBe("1.013779482672994");
  });

  it("treats effectiveTs = 0 as never scheduled", () => {
    const { active, source } = activeMultiplier("1.5", "1.5", 0, 9999999999);
    expect(source).toBe("old");
    expect(active.toString()).toBe("1.5");
  });
});

describe("parseMintAccount", () => {
  it("parses the recorded KOx fixture, active = new", () => {
    const now = 1781481400;
    const m = parseMintAccount(KO_MINT, koFixture as never, now);
    expect(m.symbol).toBe("KOx");
    expect(m.decimals).toBe(8);
    expect(m.activeSource).toBe("new");
    expect(m.activeMultiplier.toString()).toBe("1.0183317967386898");
    expect(m.paused).toBe(false);
  });

  it("reports old before activation", () => {
    const m = parseMintAccount(KO_MINT, koFixture as never, 1781481299);
    expect(m.activeSource).toBe("old");
  });
});

describe("readMint (live mainnet)", () => {
  it("returns KOx and STRCx with sane fields", async () => {
    const ko = await readMint(KO_MINT);
    const strc = await readMint(STRC_MINT);
    expect(ko.symbol).toBe("KOx");
    expect(strc.symbol).toBe("STRCx");
    expect(ko.decimals).toBe(8);
    expect(ko.activeMultiplier.gt(new Decimal(1))).toBe(true);
    expect(strc.activeMultiplier.gt(new Decimal(1))).toBe(true);
    expect(typeof ko.paused).toBe("boolean");
  }, 60_000);
});
