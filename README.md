# Divvend

Divvend pays tokenized stock holders their dividends in USDC.

xStocks (Backed) deliver dividends through the Token-2022 Scaled UI Amount extension: when a dividend lands, the mint's multiplier bumps and every holder's displayed balance rises — no transaction, no claim, no income event. Holders can't receive that value as cash. Divvend detects the multiplier change, sells only the new fraction of the position via Jupiter, and returns the share count to its pre-dividend level.

The invariant, on every cash-out: the multiplier moved, USDC arrived, and the share count is unchanged.

## Status

Built for the Stocklana hackathon (Solana Foundation). Live documentation and evidence land before the submission deadline, 18 Sep 2026.

## Stack

Next.js 16, TypeScript, Tailwind v4, Solana mainnet (Token-2022), Jupiter Swap API, Drizzle + Postgres, Vitest.

## Development

```bash
pnpm install
pnpm dev
pnpm test
pnpm snapshot   # one-shot evidence snapshot of watched mints + wallets
```

Copy `.env.example` to `.env` and fill values. Public keys only — no private keys are ever required for reads; cash-out transactions are signed by the user's wallet.

## License

MIT
