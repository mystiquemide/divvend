CREATE TABLE "cashouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet" text NOT NULL,
	"mint" text NOT NULL,
	"event_id" uuid NOT NULL,
	"baseline_mult" numeric(30, 18) NOT NULL,
	"new_mult" numeric(30, 18) NOT NULL,
	"raw_before" numeric(30, 0) NOT NULL,
	"dividend_shares" numeric(30, 18) NOT NULL,
	"raw_to_sell" numeric(30, 0) NOT NULL,
	"quote_out_usdc" numeric(30, 0),
	"signature" text,
	"status" text DEFAULT 'quoted' NOT NULL,
	"shares_before" numeric(30, 18),
	"shares_after" numeric(30, 18),
	"usdc_received" numeric(30, 0),
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "election_nonces" (
	"nonce" text PRIMARY KEY NOT NULL,
	"wallet" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "elections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet" text NOT NULL,
	"mint" text NOT NULL,
	"mode" text NOT NULL,
	"baseline_raw" numeric(30, 0) NOT NULL,
	"baseline_mult" numeric(30, 18) NOT NULL,
	"baseline_slot" bigint NOT NULL,
	"baseline_ts" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mint" text NOT NULL,
	"prev_mult" numeric(30, 18) NOT NULL,
	"new_mult" numeric(30, 18) NOT NULL,
	"effective_ts" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"source" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "registry_mints" (
	"mint" text PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"underlying" text NOT NULL,
	"name" text NOT NULL,
	"decimals" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cashouts" ADD CONSTRAINT "cashouts_mint_registry_mints_mint_fk" FOREIGN KEY ("mint") REFERENCES "public"."registry_mints"("mint") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cashouts" ADD CONSTRAINT "cashouts_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "elections" ADD CONSTRAINT "elections_mint_registry_mints_mint_fk" FOREIGN KEY ("mint") REFERENCES "public"."registry_mints"("mint") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_mint_registry_mints_mint_fk" FOREIGN KEY ("mint") REFERENCES "public"."registry_mints"("mint") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cashouts_active_uniq" ON "cashouts" USING btree ("wallet","mint","event_id") WHERE status IN ('quoted','built','pending');--> statement-breakpoint
CREATE INDEX "cashouts_wallet_idx" ON "cashouts" USING btree ("wallet");--> statement-breakpoint
CREATE INDEX "election_nonces_wallet_idx" ON "election_nonces" USING btree ("wallet");--> statement-breakpoint
CREATE UNIQUE INDEX "elections_wallet_mint_uniq" ON "elections" USING btree ("wallet","mint");--> statement-breakpoint
CREATE UNIQUE INDEX "events_mint_effective_uniq" ON "events" USING btree ("mint","effective_ts");