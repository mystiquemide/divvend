export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";

export const JUPITER_API_BASE =
  process.env.JUPITER_API_BASE ?? "https://lite-api.jup.ag/swap/v1";
export const XSTOCKS_API_BASE =
  process.env.XSTOCKS_API_BASE ?? "https://api.xstocks.fi/api/v2/public";

export const ACTIVATION_WINDOW_SECONDS = Number(
  process.env.ACTIVATION_WINDOW_SECONDS ?? 900,
);
export const MAX_DIVIDEND_JUMP_BPS = Number(
  process.env.MAX_DIVIDEND_JUMP_BPS ?? 500,
);
export const ELECTION_NONCE_TTL_SECONDS = Number(
  process.env.ELECTION_NONCE_TTL_SECONDS ?? 300,
);

// Default watched mints (also the Phase A evidence set).
export const WATCHED_MINTS: Record<string, string> = {
  XsaBXg8dU5cPM6ehmVctMkVqoiRG2ZjMo1cyBJ3AykQ: "KOx",
  Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH: "STRCx",
  XsnQnU7AdbRZYe2akqqpibDdXjkieGFfSkbkjX1Sd1X: "MRKx",
};
