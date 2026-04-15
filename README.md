# ArbiScope

Local-first crypto arbitrage scanner. Pulls coins from CoinGecko, discovers Uniswap V2/V3 pairs across Ethereum, Arbitrum, and Base, polls on-chain prices, and surfaces price discrepancies between pools for the same token.

![Dashboard — coin list with stats](docs/dashboard-coins.png)

## What it does

1. **Syncs coins** from a curated watchlist (top ~500 by market cap) via the CoinGecko API.
2. **Discovers DEX pairs** for each coin — finds Uniswap V2 and V3 pools paired against WETH, USDC, or USDT on every supported chain.
3. **Polls prices** by reading `slot0` (V3) or `getReserves` (V2) directly from the chain via RPC — no third-party price feeds.
4. **Stores snapshots** in a local SQLite database so you can see how prices and liquidity move over time.
5. **Detects arbitrage spreads** between pairs of the same coin, modeling fees, price impact, and optimal trade size using a constant-product AMM approximation.
6. **Displays everything** in a dashboard: coin table, per-coin pair breakdown, historical snapshots, and an arbitrage panel showing all opportunities ranked by estimated net profit.

![Arbitrage panel — detected spreads](docs/arbitrage-panel.png)

## The reality of DEX arbitrage spreads

After investigating dozens of "profitable" spreads the scanner finds, a clear pattern emerges:

**Most large spreads come from dead or near-dead pools.** Specifically:

- **Zero in-range liquidity** — A Uniswap V3 pool can report a price via `slot0` and even hold token balances, but if `liquidity()` returns zero it means all LP positions are out of range. The price is a stale ghost from the last trade. You cannot swap through the pool. The Quoter contract will revert. We now filter these out during discovery and polling.

- **Non-zero but near-zero depth** — A pool can be technically alive (`liquidity() > 0`) but have so little concentrated liquidity at the current tick that selling into it returns essentially nothing. The Quoter succeeds but gives you $0.0000 back for your tokens. These pools show a "price" that diverges from the market, creating the illusion of a huge spread, but there is nowhere to sell into because the liquidity is too thin to fill even a $1 trade.

- **Router bypass required** — Even when a thin pool does have executable liquidity, the Uniswap UI won't let you hit it. The Auto Router aggregates across all pools and routes your trade through the deepest liquidity, giving you the market price. To exploit a specific thin pool you'd need to call the pool contract directly via `exactInputSingle` on the SwapRouter, which is what MEV bots do.

**Bottom line:** the scanner is useful for monitoring price dynamics and spotting structural inefficiencies, but a spread in the dashboard does not mean free money. Always verify with the on-chain Quoter before treating any opportunity as real.

![Per-coin arb analysis with pair breakdown](docs/coin-detail-arb.png)

![Profit breakdown — fees, impact, optimal size](docs/arb-breakdown.png)

## Setup

```bash
npm install
cp .env.example .env   # add your API keys and RPC endpoints
npm run dev             # starts on http://localhost:3000
```

### Environment variables

| Variable | Description |
|---|---|
| `COINGECKO_API_KEY` | CoinGecko API key (free tier works) |
| `ETHERSCAN_API_KEY` | Etherscan API key (optional, for block explorer links) |
| `PRIVATE_RPC_MAINNET` | Ethereum mainnet RPC endpoint |
| `PRIVATE_RPC_ARBITRUM` | Arbitrum RPC endpoint |
| `PRIVATE_RPC_BASE` | Base RPC endpoint |

## Usage

1. Open the dashboard and click **Sync** to pull coins and discover pairs. This does RPC calls to find V2/V3 pools on all chains.
2. **Polling** starts automatically — reads prices every ~12 seconds from the chain.
3. Switch to the **Arbitrage** tab to see detected spreads ranked by estimated profit.
4. Click any opportunity to expand the profit breakdown: gross spread, fees, price impact (slippage), optimal trade size, and net profit estimate.
5. Click **View all pairs** to see every pool for that coin, with price history and DEX scanner links.

## Verifying opportunities with the Quoter

The dashboard model uses a constant-product AMM approximation. To check whether a spread is actually executable, use the on-chain quote script:

```bash
npx tsx --env-file=.env scripts/arb-quote.ts <buy_pool_address> <sell_pool_address> [amounts...]
```

This calls the Uniswap V3 Quoter V2 contract directly on-chain to simulate the exact swap. It will tell you:

- Whether both pools are alive (non-zero in-range liquidity)
- The real token output for each input amount
- Net profit after fees and gas
- ROI percentage

Example:

```bash
npx tsx --env-file=.env scripts/arb-quote.ts \
  0xAE614a7a56cB79c04Df2aeBA6f5dAB80A39CA78E \
  0xb66776014d002479aCE38EC16e604e465851A33B \
  1 5 10 25 50 100
```

If the sell side returns $0 or the quote reverts, the opportunity is a phantom.

## Project structure

```
src/
├── app/
│   ├── page.tsx                  # Main dashboard (tabs: coins, arbitrage)
│   └── api/
│       ├── sync/route.ts         # Coin sync + pair discovery
│       ├── poll/route.ts         # Price polling (fast + full)
│       ├── coins/route.ts        # Coin list API
│       ├── coins/[id]/           # Single coin + pairs
│       ├── arbitrage/route.ts    # Arbitrage opportunity detection
│       ├── snapshots/route.ts    # Historical price snapshots
│       └── overview/route.ts     # Dashboard stats
├── components/
│   ├── CoinTable.tsx             # Sortable coin list
│   ├── CoinDetail.tsx            # Per-coin pair breakdown + history
│   ├── ArbitragePanel.tsx        # Arbitrage opportunities table
│   ├── PollControl.tsx           # Start/stop polling
│   ├── SyncProgress.tsx          # Sync progress indicator
│   └── StatsBar.tsx              # Overview stats
├── lib/
│   ├── config.ts                 # Chain configs, constants
│   ├── db.ts                     # SQLite database (better-sqlite3)
│   ├── chains.ts                 # On-chain reads: prices, liquidity, pair discovery
│   ├── arbitrage.ts              # Profit model, optimal trade sizing
│   ├── coingecko.ts              # CoinGecko API client
│   ├── coinlist.ts               # Watchlist parser
│   └── sync.ts                   # Sync orchestration
scripts/
└── arb-quote.ts                  # On-chain Quoter tool for verifying opportunities
```

## Tech stack

- **Next.js 16** with App Router
- **viem** for on-chain reads (no wallet needed — read-only)
- **better-sqlite3** for local storage
- **Tailwind CSS** for styling
- **TypeScript** throughout
