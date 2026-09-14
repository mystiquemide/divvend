// Devnet fixture: real Scaled-UI Token-2022 mints we control.
//   pnpm fixture:create   -> two mints (Dividend 1.0->1.006, Split 1.0->4.0),
//                            mints 100 units each to the fixture wallet,
//                            schedules the multiplier updates.
//   pnpm fixture:status   -> print current scaledUi state for both mints.
// State persists in .keys/devnet-fixture.json (gitignored).

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createSolanaRpc,
  createKeyPairSignerFromBytes,
  generateKeyPairSigner,
  address,
  lamports,
  pipe,
  createTransactionMessage,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions,
  signTransactionMessageWithSigners,
  getBase64EncodedWireTransaction,
  type KeyPairSigner,
} from "@solana/kit";
import { getCreateAccountInstruction } from "@solana-program/system";
import {
  TOKEN_2022_PROGRAM_ADDRESS,
  getInitializeMintInstruction,
  getMintSize,
  getInitializeScaledUiAmountMintInstruction,
  getUpdateMultiplierScaledUiMintInstruction,
  getCreateAssociatedTokenInstructionAsync,
  getMintToInstruction,
  fetchMint,
  findAssociatedTokenPda,
} from "@solana-program/token-2022";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const KEYS = join(ROOT, ".keys");
const STATE = join(KEYS, "devnet-fixture.json");
const RPC_URL = process.env.DEVNET_RPC ?? "https://api.devnet.solana.com";
const DECIMALS = 8;
const SUPPLY_RAW = 100n * 10n ** BigInt(DECIMALS); // 100 units

const rpc = createSolanaRpc(RPC_URL);

async function loadOrCreateSigner(): Promise<KeyPairSigner> {
  mkdirSync(KEYS, { recursive: true });
  if (existsSync(STATE)) {
    const s = JSON.parse(readFileSync(STATE, "utf8"));
    if (s.payerSecret?.length === 64) {
      return createKeyPairSignerFromBytes(new Uint8Array(s.payerSecret));
    }
  }
  const { Keypair } = await import("@solana/web3.js");
  const kp = Keypair.generate();
  const signer = await createKeyPairSignerFromBytes(kp.secretKey);
  writeFileSync(STATE, JSON.stringify({ payerSecret: Array.from(kp.secretKey), payer: signer.address }, null, 2));
  return signer;
}

async function airdrop(pubkey: string) {
  const bal = (await rpc.getBalance(address(pubkey)).send()).value;
  if (bal >= lamports(500_000_000n)) return;
  for (let i = 0; i < 12; i++) {
    try {
      await rpc.requestAirdrop(address(pubkey), lamports(1_000_000_000n)).send();
      return;
    } catch (e) {
      console.log(`airdrop attempt ${i + 1} failed: ${(e as Error).message.slice(0, 80)}`);
      await new Promise((r) => setTimeout(r, 15_000));
    }
  }
  throw new Error("devnet airdrop exhausted retries");
}

async function send(payer: KeyPairSigner, ixs: unknown[]) {
  const { value: bh } = await rpc.getLatestBlockhash().send();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions(ixs as never[], m),
  );
  const tx = await signTransactionMessageWithSigners(msg);
  const b64 = getBase64EncodedWireTransaction(tx);
  const sig = await rpc.sendTransaction(b64 as never, { encoding: "base64" }).send();
  // wait for confirmation
  for (let i = 0; i < 20; i++) {
    const st = await rpc.getSignatureStatuses([sig as never]).send();
    const s = st.value[0];
    if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") return sig;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return sig;
}

async function createScaledMint(
  payer: KeyPairSigner,
  multiplier: number,
): Promise<{ mint: KeyPairSigner }> {
  const mint = await generateKeyPairSigner();
  const space = BigInt(
    getMintSize([
      {
        __kind: "ScaledUiAmountConfig",
        authority: payer.address,
        multiplier,
        newMultiplier: multiplier,
        newMultiplierEffectiveTimestamp: 0n,
      },
    ]),
  );
  const rent = (await rpc.getMinimumBalanceForRentExemption(space).send()) as bigint;
  await send(payer, [
    getCreateAccountInstruction({
      payer,
      newAccount: mint,
      lamports: lamports(rent),
      space,
      programAddress: TOKEN_2022_PROGRAM_ADDRESS,
    }),
    // ScaledUiAmount initializes on the uninitialized mint (extension alloc happens at mint init).
    getInitializeScaledUiAmountMintInstruction({
      mint: mint.address,
      authority: payer.address,
      multiplier,
    }),
    getInitializeMintInstruction({
      mint: mint.address,
      decimals: DECIMALS,
      mintAuthority: payer.address,
    }),
  ]);
  return { mint };
}

async function mintToWallet(payer: KeyPairSigner, mint: string, owner: string, amount: bigint) {
  const [ata] = await findAssociatedTokenPda({
    owner: address(owner),
    mint: address(mint),
    tokenProgram: TOKEN_2022_PROGRAM_ADDRESS,
  });
  const createAta = await getCreateAssociatedTokenInstructionAsync({
    payer,
    owner: address(owner),
    mint: address(mint),
    tokenProgram: TOKEN_2022_PROGRAM_ADDRESS,
  });
  await send(payer, [
    createAta,
    getMintToInstruction({
      mint: address(mint),
      token: ata,
      mintAuthority: payer,
      amount,
    }),
  ]);
  return ata;
}

async function scheduleUpdate(payer: KeyPairSigner, mint: string, newMult: number, effectiveTs: number) {
  return send(payer, [
    getUpdateMultiplierScaledUiMintInstruction({
      mint: address(mint),
      authority: payer,
      multiplier: newMult,
      effectiveTimestamp: BigInt(effectiveTs),
    }),
  ]);
}

async function readScaled(mint: string) {
  const m = await fetchMint(rpc, address(mint));
  const exts: any[] = (m.data.extensions as any)?.__option === "Some"
    ? (m.data.extensions as any).value
    : [];
  const ext = exts.find((e: any) => e.__kind === "ScaledUiAmountConfig") as any;
  return {
    multiplier: ext?.multiplier,
    newMultiplier: ext?.newMultiplier,
    newMultiplierEffectiveTimestamp: ext?.newMultiplierEffectiveTimestamp?.toString(),
  };
}

async function main() {
  const cmd = process.argv[2] ?? "create";
  if (cmd === "status") {
    const s = JSON.parse(readFileSync(STATE, "utf8"));
    for (const k of ["dividendMint", "splitMint"]) {
      if (!s[k]) continue;
      console.log(k, s[k], await readScaled(s[k]));
    }
    return;
  }

  const payer = await loadOrCreateSigner();
  console.log("payer/wallet:", payer.address);
  await airdrop(payer.address);
  console.log("funded");

  const now = Math.floor(Date.now() / 1000);
  const dividendEffective = now + 180; // +3 min
  const splitEffective = now + 180;

  const { mint: dividendMint } = await createScaledMint(payer, 1.0);
  console.log("dividendMint:", dividendMint.address);
  const { mint: splitMint } = await createScaledMint(payer, 1.0);
  console.log("splitMint:", splitMint.address);

  const divAta = await mintToWallet(payer, dividendMint.address, payer.address, SUPPLY_RAW);
  console.log("dividend ATA:", divAta.toString());
  const splitAta = await mintToWallet(payer, splitMint.address, payer.address, SUPPLY_RAW);
  console.log("split ATA:", splitAta.toString());

  const sig1 = await scheduleUpdate(payer, dividendMint.address, 1.006, dividendEffective);
  console.log("dividend update sig:", sig1);
  const sig2 = await scheduleUpdate(payer, splitMint.address, 4.0, splitEffective);
  console.log("split update sig:", sig2);

  const s = JSON.parse(readFileSync(STATE, "utf8"));
  Object.assign(s, {
    payer: payer.address,
    dividendMint: dividendMint.address,
    splitMint: splitMint.address,
    dividendAta: divAta.toString(),
    splitAta: splitAta.toString(),
    dividendEffectiveTs: dividendEffective,
    splitEffectiveTs: splitEffective,
    createdAt: new Date().toISOString(),
  });
  writeFileSync(STATE, JSON.stringify(s, null, 2));
  console.log("state saved:", STATE);
}

main().catch((e) => {
  console.error("fixture failed:", e);
  process.exit(1);
});
