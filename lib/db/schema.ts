import {
  pgTable, text, integer, bigint, numeric, timestamp, uuid,
  uniqueIndex, index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const registryMints = pgTable("registry_mints", {
  mint: text("mint").primaryKey(),
  symbol: text("symbol").notNull(),
  underlying: text("underlying").notNull(),
  name: text("name").notNull(),
  decimals: integer("decimals").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const elections = pgTable(
  "elections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    wallet: text("wallet").notNull(),
    mint: text("mint").notNull().references(() => registryMints.mint),
    mode: text("mode", { enum: ["CASH", "DRIP"] }).notNull(),
    baselineRaw: numeric("baseline_raw", { precision: 30, scale: 0 }).notNull(),
    baselineMult: numeric("baseline_mult", { precision: 30, scale: 18 }).notNull(),
    baselineSlot: bigint("baseline_slot", { mode: "bigint" }).notNull(),
    baselineTs: timestamp("baseline_ts", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("elections_wallet_mint_uniq").on(t.wallet, t.mint)],
);

export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mint: text("mint").notNull().references(() => registryMints.mint),
    prevMult: numeric("prev_mult", { precision: 30, scale: 18 }).notNull(),
    newMult: numeric("new_mult", { precision: 30, scale: 18 }).notNull(),
    effectiveTs: timestamp("effective_ts", { withTimezone: true }).notNull(),
    reason: text("reason", {
      enum: ["Dividend", "Split", "ReverseSplit", "Administrative", "Unknown"],
    }).notNull(),
    source: text("source", { enum: ["xstocks_api", "onchain"] }).notNull(),
  },
  (t) => [uniqueIndex("events_mint_effective_uniq").on(t.mint, t.effectiveTs)],
);

export const electionNonces = pgTable(
  "election_nonces",
  {
    nonce: text("nonce").primaryKey(),
    wallet: text("wallet").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (t) => [index("election_nonces_wallet_idx").on(t.wallet)],
);

export const cashouts = pgTable(
  "cashouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    wallet: text("wallet").notNull(),
    mint: text("mint").notNull().references(() => registryMints.mint),
    eventId: uuid("event_id").notNull().references(() => events.id),
    baselineMult: numeric("baseline_mult", { precision: 30, scale: 18 }).notNull(),
    newMult: numeric("new_mult", { precision: 30, scale: 18 }).notNull(),
    rawBefore: numeric("raw_before", { precision: 30, scale: 0 }).notNull(),
    dividendShares: numeric("dividend_shares", { precision: 30, scale: 18 }).notNull(),
    rawToSell: numeric("raw_to_sell", { precision: 30, scale: 0 }).notNull(),
    quoteOutUsdc: numeric("quote_out_usdc", { precision: 30, scale: 0 }),
    signature: text("signature"),
    status: text("status", {
      enum: ["quoted", "built", "pending", "confirmed", "failed", "confirmed_mismatch"],
    }).notNull().default("quoted"),
    sharesBefore: numeric("shares_before", { precision: 30, scale: 18 }),
    sharesAfter: numeric("shares_after", { precision: 30, scale: 18 }),
    usdcReceived: numeric("usdc_received", { precision: 30, scale: 0 }),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  },
  (t) => [
    // One active cashout per (wallet, mint, event): the double-build guard.
    uniqueIndex("cashouts_active_uniq")
      .on(t.wallet, t.mint, t.eventId)
      .where(sql`status IN ('quoted','built','pending')`),
    index("cashouts_wallet_idx").on(t.wallet),
  ],
);
