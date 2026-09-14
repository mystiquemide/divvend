// Shared API helpers: JSON shapes, pubkey validation, ATA derivation.
// Errors are always { error, code } — the UI renders the code.

import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM, ATA_PROGRAM } from "../constants";

export function okJson(data: unknown) {
  return NextResponse.json(data);
}

export function errJson(code: string, error: string, status = 400) {
  return NextResponse.json({ error, code }, { status });
}

export function isPubkey(s: unknown): s is string {
  if (typeof s !== "string" || s.length < 32 || s.length > 44) return false;
  try {
    new PublicKey(s);
    return true;
  } catch {
    return false;
  }
}

export function ataFor(wallet: string, mint: string): string {
  return PublicKey.findProgramAddressSync(
    [
      new PublicKey(wallet).toBuffer(),
      new PublicKey(TOKEN_2022_PROGRAM).toBuffer(),
      new PublicKey(mint).toBuffer(),
    ],
    new PublicKey(ATA_PROGRAM),
  )[0].toBase58();
}
