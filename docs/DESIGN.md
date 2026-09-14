# Divvend Design

Version 1.1, 14 September 2026. Revised after the win-plan review: the first draft was a competent dark dashboard, and half the Stocklana field is a competent dark dashboard. This version is built around one metaphor so a single screenshot is recognisable.

## Metaphor

The brokerage statement your tokenized stock never sent you.

Divvend is not a dashboard. Every screen is a statement: an account header, a period, and ruled ledger rows. A dividend is a ledger row. A cash-out is a ledger row with a Solscan signature on it. A refusal (split, window, paused) is a ledger row in amber that explains itself. There are no charts because there is nothing to chart.

## Brand

- Wordmark "divvend", lowercase, Geist Sans medium. No logo mark for the hackathon.
- Tagline: "Your dividends, in cash."
- Judge sentence, shown once on the landing page and once at the top of every proof page: "Multiplier moved. USDC arrived. Share count unchanged."
- Voice: statement language. Short labels, exact numbers, no exclamation marks, no adjectives.

## Visual system

- Paper-dark. Background `#0C0D0F`, statement surface `#131417`, ledger rule `#2A2C31` (warm grey, 1px), header rule `#3A3D44` (1px, heavier).
- Text primary `#ECEDEF`, secondary `#9A9DA5`, muted `#5E626B`.
- Cash credit `#2FBF71`. Refusal `#D9A441`. Error `#E5484D`. No blue anywhere. No gradients, no glow, no shadows, no rounded cards. 4px radius on buttons only.
- Type: Geist Mono for the entire ledger body, all numbers, addresses, signatures, multipliers, timestamps. Geist Sans only for the statement header, the one sentence allowed per screen, and button labels. Numbers right-aligned on the decimal point (tabular figures, fixed 8 decimals for shares, 6 for USDC, 18 shown as 8 for multipliers with full value on hover).
- Icons: Lucide only, 16px, muted. `Coins` cash, `RefreshCw` DRIP, `Split` split, `ShieldCheck` invariant holds, `ShieldAlert` invariant failed, `Clock` window, `Pause` paused, `ExternalLink` explorer.
- Spacing: 8px grid, ledger row height 40px, statement max width 920px, generous left margin like a printed statement.

## Screens

### Landing `/`
- Statement header: "Tokenized stocks pay dividends. Your wallet never sees them."
- One sentence: "On Solana a dividend is a multiplier change on the mint. No transaction. No cash."
- Live strip as three ledger rows, read from chain: KOx, STRCx, MRKx with current multiplier, last event date and reason, next scheduled if pending.
- Solana line: "On Ethereum the gas would eat this dividend. Here it costs $0.0005 to receive it."
- Judge sentence with three check icons.
- Two actions: Connect wallet (filled), View a real cash-out (link to the proof page of the KOx event).
- Footer: "xStocks are not available to US persons." and the tax line.

### Holder statement `/app`
- Header block: account (wallet, mono, truncated with copy), network (Mainnet), USDC balance, period (current ex-date cycle).
- One statement per xStock held, stacked. Each statement:
  - Title row: symbol, issuer name, displayed shares (large mono), USD value. Right side: "per 100 shares" line for the current or next dividend.
  - Detail row (muted): raw tokens, active multiplier, next multiplier and effective time if pending, countdown.
  - Election row: a stamp control. DRIP is the default, drawn as an outlined stamp. Pressing CASH asks the wallet to sign the election message, then prints a ledger row: "Baseline recorded  0.04977101 sh  ×1.01833  14 Sep 17:04 UTC".
  - Status row, one of: `Waiting for next dividend`, `Pending activation in 3h 12m`, `Dividend available  0.00029 sh  $0.027  (per 100 sh: $37.10)`, `Split detected, not cashable`, `Activation window, try after 00:45 UTC`, `Mint paused by issuer`, `Re-baseline required`, `No route at this size`.
  - Cash out: the only filled button on the page, enabled only in `Dividend available` with a CASH stamp.
- Fixed example statement at the bottom, labelled "Example": NFLXx, multiplier 10.0, reason Split, status `Split detected, not cashable`, cash out disabled. Shown whether or not the wallet holds it.

### Cash-out dialog
- Ledger style, four rows: Sell exactly `0.00025 KOx`; Minimum received `0.02251 USDC`; Price impact `0.00%`; Network fee `< $0.01`.
- Decoded line from the server's bound check: "Transaction sells 25000 raw KOx to USDC. Verified."
- Invariant preview: "Your share count after: 0.04977101 (unchanged)".
- Tax line, small: "A cash-out is a sale. Reinvested dividends may already be taxable where you live. Divvend does not give tax advice."
- Sign in wallet. States: Pending (signature shown, "Confirming on Solana"), Confirmed (green ledger row appears, link to proof page), Failed ("Cash-out failed. Nothing was sold. Your position is unchanged." plus the RPC error), Rejected ("You cancelled. Nothing changed.").

### Proof page `/proof/[id]`
- Judge sentence at the top.
- Four statement blocks, each with an explorer link on the row itself:
  1. Event. Mint, old multiplier, new multiplier, effective time, reason. Link to mint on Solscan.
  2. Sale. Raw sold, USDC received, signature, slot, time. Link to transaction.
  3. Invariant. Shares before, shares after, difference. If difference is 0.00000000, green `ShieldCheck` and "Share count unchanged". If not, red `ShieldAlert`, the exact difference, and the sentence "Rounded down by design, never up" when the residual is below one raw unit × multiplier, or "Invariant failed" otherwise. Never hidden.
  4. Comparison. Two wallets that held the same mint through the event: a public large holder (primary) and our DRIP wallet (secondary). For each: shares before, shares after, transactions in the window (0), USDC change (0). Links to both.
- Footer: "per 100 shares this dividend was $37.10" and the survey sentence.

## Motion
- None, except: the confirmed ledger row slides in (200ms) and the USDC total counts up once (400ms). Nothing else animates.

## Empty, loading and edge states
- No xStocks: a blank statement with "No tokenized stocks found. Divvend reads xStocks on Solana mainnet."
- Loading: ruled lines with no numbers. No spinners anywhere except the pending signature state.
- Wrong network: blocking notice in the header block, actions disabled.
- RPC down: read-only banner, actions disabled.
- Pending multiplier: countdown in the detail row, no action.

## Copy rules
- "shares" to the user; "raw tokens" only in the detail row.
- Never: yield, APY, earn, revolutionary, seamless, first ever, leverage.
- Always: dividend, cash, reinvested, multiplier, share count.
- Survey sentence: "As of 14 Sep 2026 we found no live Solana product that pays tokenized-stock dividends in cash."

## The screenshot
The proof page invariant block for the real KOx event: "Share count unchanged  0.04977101 → 0.04977101" in green, with the Coca-Cola dividend credit row and its Solscan signature directly above it. That image is the thumbnail, the X post, and the README hero.
