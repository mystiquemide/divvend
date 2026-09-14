import { describe, expect, it } from "vitest";
import { VersionedTransaction } from "@solana/web3.js";
import { Buffer } from "node:buffer";
import { buildSwapTx, getQuote, verifySwapTx, CashoutError } from "../lib/engine/jupiter";

const DEMO_WALLET = "BQTUMF8gdB8dyfBy95CkxJ3b6m9Se7r6hxZUKRsSeAjC";
const KO_MINT = "XsaBXg8dU5cPM6ehmVctMkVqoiRG2ZjMo1cyBJ3AykQ";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("jupiter quote + bound check", () => {
  it("quotes 25000 raw KOx and the tx simulates within cap", async () => {
    const q = await getQuote(KO_MINT, 25000n);
    expect(q.inAmount).toBe("25000");
    expect(q.outputMint).toBe(USDC_MINT);

    const { swapTransaction } = await buildSwapTx(q, DEMO_WALLET);
    const tx = VersionedTransaction.deserialize(Buffer.from(swapTransaction, "base64"));
    expect(tx.version).toBe(0);

    const bounds = await verifySwapTx(swapTransaction, {
      userPublicKey: DEMO_WALLET,
      inputMint: KO_MINT,
      maxInputRaw: 25000n,
    });
    expect(bounds.inputAmount).toBe(25000n);
    expect(bounds.outputMint).toBe(USDC_MINT);
    expect(bounds.outAmount).toBeGreaterThan(0n);
  });

  it("fake mint returns NO_ROUTE", async () => {
    const fake = "So11111111111111111111111111111111111111112".replace("So1", "Fa1"); // garbage
    await expect(getQuote("FAKEmintXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX", 25000n)).rejects.toMatchObject({
      code: "NO_ROUTE",
    });
    await expect(getQuote(fake, 25000n)).rejects.toBeInstanceOf(CashoutError);
  });

  it("tx spending above the cap is refused", async () => {
    const q = await getQuote(KO_MINT, 50000n); // bigger quote
    const { swapTransaction } = await buildSwapTx(q, DEMO_WALLET);
    await expect(
      verifySwapTx(swapTransaction, {
        userPublicKey: DEMO_WALLET,
        inputMint: KO_MINT,
        maxInputRaw: 25000n, // but we claim the cap is smaller
      }),
    ).rejects.toMatchObject({ code: "BOUND_VIOLATION" });
  });
});
