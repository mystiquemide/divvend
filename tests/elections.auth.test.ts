import { describe, expect, it } from "vitest";
import { Keypair } from "@solana/web3.js";
import { createRequire } from "node:module";
import {
  buildMessage,
  issueNonce,
  verifyElectionSignature,
  ElectionAuthError,
} from "../lib/auth/election-message";

const nacl = createRequire(import.meta.url)("tweetnacl");
const KO_MINT = "XsaBXg8dU5cPM6ehmVctMkVqoiRG2ZjMo1cyBJ3AykQ";

function sign(kp: InstanceType<typeof Keypair>, message: string): string {
  const sig = nacl.sign.detached(Buffer.from(message, "utf8"), kp.secretKey);
  return Buffer.from(sig).toString("base64");
}

describe("election auth", () => {
  it("accepts a valid signature", async () => {
    const kp = Keypair.generate();
    const w = kp.publicKey.toBase58();
    const { nonce, message } = await issueNonce(w, KO_MINT, "CASH");
    await expect(
      verifyElectionSignature({
        wallet: w,
        mint: KO_MINT,
        mode: "CASH",
        nonce,
        signatureB64: sign(kp, message),
      }),
    ).resolves.toEqual({ ok: true });
  });

  it("rejects a signature from a different wallet", async () => {
    const kp = Keypair.generate();
    const other = Keypair.generate();
    const w = kp.publicKey.toBase58();
    const { nonce, message } = await issueNonce(w, KO_MINT, "CASH");
    await expect(
      verifyElectionSignature({
        wallet: w,
        mint: KO_MINT,
        mode: "CASH",
        nonce,
        signatureB64: sign(other, message), // wrong key signed it
      }),
    ).rejects.toBeInstanceOf(ElectionAuthError);
  });

  it("rejects nonce bound to a different wallet", async () => {
    const kp = Keypair.generate();
    const other = Keypair.generate();
    const { nonce, message } = await issueNonce(kp.publicKey.toBase58(), KO_MINT, "CASH");
    const w2 = other.publicKey.toBase58();
    const msg2 = buildMessage({ wallet: w2, mint: KO_MINT, mode: "CASH", nonce, ts: Number(nonce.split(".")[0]) });
    await expect(
      verifyElectionSignature({
        wallet: w2,
        mint: KO_MINT,
        mode: "CASH",
        nonce,
        signatureB64: sign(other, msg2 ?? message),
      }),
    ).rejects.toMatchObject({ code: "BAD_WALLET" });
  });

  it("rejects a reused nonce", async () => {
    const kp = Keypair.generate();
    const w = kp.publicKey.toBase58();
    const { nonce, message } = await issueNonce(w, KO_MINT, "CASH");
    const sig = sign(kp, message);
    const args = { wallet: w, mint: KO_MINT, mode: "CASH" as const, nonce, signatureB64: sig };
    await verifyElectionSignature(args);
    await expect(verifyElectionSignature(args)).rejects.toMatchObject({ code: "NONCE_USED" });
  });

  it("rejects an expired nonce", async () => {
    const kp = Keypair.generate();
    const w = kp.publicKey.toBase58();
    const stale = Math.floor(Date.now() / 1000) - 600; // 10 min ago
    const { nonce, message } = await issueNonce(w, KO_MINT, "CASH", stale);
    await expect(
      verifyElectionSignature({
        wallet: w,
        mint: KO_MINT,
        mode: "CASH",
        nonce,
        signatureB64: sign(kp, message),
      }),
    ).rejects.toMatchObject({ code: "NONCE_EXPIRED" });
  });

  it("rejects a tampered mode (sig was for CASH, POST claims DRIP)", async () => {
    const kp = Keypair.generate();
    const w = kp.publicKey.toBase58();
    const { nonce, message } = await issueNonce(w, KO_MINT, "CASH");
    await expect(
      verifyElectionSignature({
        wallet: w,
        mint: KO_MINT,
        mode: "DRIP",
        nonce,
        signatureB64: sign(kp, message), // message says CASH
      }),
    ).rejects.toMatchObject({ code: "BAD_SIGNATURE" });
  });
});
