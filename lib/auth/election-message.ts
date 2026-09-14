// Election auth (ADR-8): a signed message per election change.
// Format: divvend:election:<wallet>:<mint>:<mode>:<nonce>:<ts>
// Nonce = "<issuedTs>.<rand>" — self-contained timestamp, single-use, 5min ttl.
// ed25519 verify via node crypto (no dep).

import crypto from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db/client";
import { electionNonces } from "../db/schema";
import { ELECTION_NONCE_TTL_SECONDS } from "../constants";

export class ElectionAuthError extends Error {
  constructor(
    public readonly code: "BAD_NONCE" | "NONCE_EXPIRED" | "NONCE_USED" | "BAD_SIGNATURE" | "BAD_WALLET",
    message: string,
  ) {
    super(message);
  }
}

export interface ElectionFields {
  wallet: string;
  mint: string;
  mode: "CASH" | "DRIP";
  nonce: string;
  ts: number;
}

export function buildMessage(f: ElectionFields): string {
  return `divvend:election:${f.wallet}:${f.mint}:${f.mode}:${f.nonce}:${f.ts}`;
}

export async function issueNonce(
  wallet: string,
  mint: string,
  mode: "CASH" | "DRIP",
  now = Math.floor(Date.now() / 1000),
): Promise<{ nonce: string; message: string; expiresAt: Date }> {
  const nonce = `${now}.${crypto.randomBytes(16).toString("hex")}`;
  const expiresAt = new Date((now + ELECTION_NONCE_TTL_SECONDS) * 1000);
  await db().insert(electionNonces).values({ nonce, wallet, expiresAt });
  return { nonce, message: buildMessage({ wallet, mint, mode, nonce, ts: now }), expiresAt };
}

function verifyEd25519(message: string, signature: Buffer, wallet: string): boolean {
  try {
    const pub = new PublicKey(wallet).toBytes();
    // ed25519 SPKI wrapper: 302a300506032b6570 0321 00 + 32-byte key
    const der = Buffer.concat([
      Buffer.from("302a300506032b6570032100", "hex"),
      Buffer.from(pub),
    ]);
    const key = crypto.createPublicKey({ key: der, format: "der", type: "spki" });
    return crypto.verify(null, Buffer.from(message, "utf8"), key, signature);
  } catch {
    return false;
  }
}

// Verifies signature + nonce, marks the nonce used. Single-use is enforced by
// the row update: only the first verifier transitions used_at NULL -> now.
export async function verifyElectionSignature(input: {
  wallet: string;
  mint: string;
  mode: "CASH" | "DRIP";
  nonce: string;
  signatureB64: string;
}): Promise<{ ok: true }> {
  const now = Math.floor(Date.now() / 1000);
  const [tsStr] = input.nonce.split(".");
  const ts = Number(tsStr);
  if (!ts || !Number.isFinite(ts)) throw new ElectionAuthError("BAD_NONCE", "malformed nonce");
  if (now - ts > ELECTION_NONCE_TTL_SECONDS || ts > now + 60) {
    throw new ElectionAuthError("NONCE_EXPIRED", "nonce outside ttl");
  }

  const rows = await db()
    .select()
    .from(electionNonces)
    .where(eq(electionNonces.nonce, input.nonce))
    .limit(1);
  const row = rows[0];
  if (!row) throw new ElectionAuthError("BAD_NONCE", "unknown nonce");
  if (row.wallet !== input.wallet) throw new ElectionAuthError("BAD_WALLET", "nonce bound to another wallet");
  if (row.usedAt) throw new ElectionAuthError("NONCE_USED", "nonce already used");
  if (row.expiresAt.getTime() < Date.now()) {
    throw new ElectionAuthError("NONCE_EXPIRED", "nonce expired");
  }

  const message = buildMessage({ wallet: input.wallet, mint: input.mint, mode: input.mode, nonce: input.nonce, ts });
  let sig: Buffer;
  try {
    sig = Buffer.from(input.signatureB64, "base64");
    if (sig.length !== 64) throw new Error("bad len");
  } catch {
    throw new ElectionAuthError("BAD_SIGNATURE", "malformed signature");
  }
  if (!verifyEd25519(message, sig, input.wallet)) {
    throw new ElectionAuthError("BAD_SIGNATURE", "signature does not verify");
  }

  const updated = await db()
    .update(electionNonces)
    .set({ usedAt: new Date() })
    .where(and(eq(electionNonces.nonce, input.nonce), isNull(electionNonces.usedAt)))
    .returning();
  if (!updated.length) {
    throw new ElectionAuthError("NONCE_USED", "nonce already used");
  }
  return { ok: true };
}
