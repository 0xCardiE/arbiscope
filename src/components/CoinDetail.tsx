"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { estimateArbProfit, findOptimalTradeSize } from "@/lib/arbitrage";

type Pair = {
  id: number;
  chain: string;
  dex: string;
  pair_address: string;
  token0_symbol: string;
  token1_symbol: string;
  fee_tier: number;
  latest_price: number | null;
  latest_liquidity: number | null;
  latest_snapshot_at: number | null;
};

type CoinData = {
  id: string;
  symbol: string;
  name: string;
  rank: number;
  mcap: number;
};

type Snapshot = {
  id: number;
  pair_id: number;
  price: number;
  liquidity_usd: number;
  block_number: number;
  timestamp: number;
  chain: string;
  dex: string;
  token0_symbol: string;
  token1_symbol: string;
  fee_tier: number;
  pair_address: string;
};

const CHAIN_EXPLORERS: Record<string, string> = {
  ethereum: "https://etherscan.io",
  arbitrum: "https://arbiscan.io",
  base: "https://basescan.org",
};

const CHAIN_DEXSCREENER: Record<string, string> = {
  ethereum: "ethereum",
  arbitrum: "arbitrum",
  base: "base",
};

const UNISWAP_CHAIN_IDS: Record<string, number> = {
  ethereum: 1,
  arbitrum: 42161,
  base: 8453,
};

export function CoinDetail({ coinId, onBack }: { coinId: string; onBack: () => void }) {
  const [coin, setCoin] = useState<CoinData | null>(null);
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [detailRes, snapRes] = await Promise.all([
        fetch(`/api/coins/${coinId}`),
        fetch(`/api/snapshots?coin_id=${coinId}&limit=200`),
      ]);
      const detail = await detailRes.json();
      const snapData = await snapRes.json();
      setCoin(detail.coin);
      setPairs(detail.pairs);
      setSnapshots(snapData.snapshots || []);
    } catch (e) {
      console.error(e);
    }
    setLoading(false);
  }, [coinId]);

  useEffect(() => {
    load();
  }, [load]);

  const { activePairs, hiddenCount } = useMemo(() => {
    const MIN_LIQ = 1_000; // matches CONFIG.minLiquidityUsd
    const active: Pair[] = [];
    const hidden: { pair: Pair; reason: string }[] = [];

    for (const p of pairs) {
      if (p.latest_price == null || p.latest_price <= 0) {
        hidden.push({
          pair: p,
          reason: p.latest_price == null
            ? "No snapshots yet — pool may have zero liquidity or RPC call failed"
            : "Price is 0 — pool likely has no active liquidity",
        });
      } else if (p.latest_liquidity == null || p.latest_liquidity <= 0) {
        hidden.push({
          pair: p,
          reason: "No liquidity data — pool may be empty or not yet fully polled",
        });
      } else if (p.latest_liquidity < MIN_LIQ) {
        hidden.push({
          pair: p,
          reason: `Liquidity too low: $${p.latest_liquidity.toFixed(0)} (min: $${MIN_LIQ})`,
        });
      } else {
        active.push(p);
      }
    }

    if (hidden.length > 0 && coin) {
      console.log(
        `[ArbiScope] ${coin.symbol}: ${hidden.length} pair(s) hidden.`,
        hidden.map((h) => ({
          id: h.pair.id,
          chain: h.pair.chain,
          dex: h.pair.dex,
          pair: `${h.pair.token0_symbol}/${h.pair.token1_symbol}`,
          address: h.pair.pair_address,
          price: h.pair.latest_price,
          liquidity: h.pair.latest_liquidity,
          reason: h.reason,
        })),
      );
    }
    return { activePairs: active, hiddenCount: hidden.length };
  }, [pairs, coin]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-pulse text-[var(--text-muted)]">Loading...</div>
      </div>
    );
  }

  if (!coin) {
    return (
      <div className="text-center py-20 text-[var(--text-muted)]">
        Coin not found.{" "}
        <button onClick={onBack} className="text-[var(--accent)] underline">
          Go back
        </button>
      </div>
    );
  }

  const pricesByPair = new Map<number, Snapshot[]>();
  for (const s of snapshots) {
    const arr = pricesByPair.get(s.pair_id) || [];
    arr.push(s);
    pricesByPair.set(s.pair_id, arr);
  }

  const prices = activePairs.map((p) => p.latest_price!);

  const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
  const maxPrice = prices.length > 0 ? Math.max(...prices) : 0;
  const spreadPct = minPrice > 0 ? ((maxPrice - minPrice) / minPrice) * 100 : 0;

  return (
    <div>
      <button
        onClick={onBack}
        className="mb-4 text-sm text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
      >
        ← Back to list
      </button>

      <div className="flex items-baseline gap-4 mb-6">
        <h2 className="text-2xl font-bold">{coin.name}</h2>
        <span className="text-[var(--accent)] uppercase text-lg">{coin.symbol}</span>
        <span className="text-[var(--text-muted)] text-sm">Rank #{coin.rank}</span>
        {coin.mcap > 0 && (
          <span className="text-[var(--text-muted)] text-sm">MCap: ${(coin.mcap / 1e6).toFixed(1)}M</span>
        )}
      </div>

      {prices.length >= 2 && (
        <div
          className={`mb-6 p-4 rounded-lg border ${
            spreadPct > 1
              ? "border-[var(--green)]/30 bg-[var(--green)]/5"
              : "border-[var(--border)] bg-[var(--bg-card)]"
          }`}
        >
          <div className="text-sm text-[var(--text-muted)] mb-1">Cross-pair spread</div>
          <div className={`text-2xl font-bold ${spreadPct > 1 ? "text-[var(--green)]" : "text-[var(--text)]"}`}>
            {spreadPct.toFixed(3)}%
          </div>
          <div className="text-xs text-[var(--text-muted)] mt-1">
            Low: ${formatPrice(minPrice)} — High: ${formatPrice(maxPrice)}
          </div>
        </div>
      )}

      {activePairs.length >= 2 && (
        <ArbAnalysis pairs={activePairs} />
      )}

      <h3 className="text-lg font-semibold mb-3">
        Pairs ({activePairs.length})
        {hiddenCount > 0 && (
          <span className="text-sm font-normal text-[var(--text-muted)] ml-2">
            ({hiddenCount} hidden — low liq / no data, see console)
          </span>
        )}
      </h3>

      {activePairs.length === 0 ? (
        <p className="text-[var(--text-muted)] text-sm">
          {pairs.length > 0
            ? `${pairs.length} pair(s) found but none have price data yet. Run a poll to fetch snapshots.`
            : 'No pairs found. Use "Scan" to discover pairs.'}
        </p>
      ) : (
        <div className="overflow-x-auto scrollbar-thin rounded-lg border border-[var(--border)]">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-[var(--bg-card)] text-[var(--text-muted)] text-xs uppercase tracking-wider">
                <th className="text-left px-4 py-3">Chain</th>
                <th className="text-left px-4 py-3">DEX</th>
                <th className="text-left px-4 py-3">Pair</th>
                <th className="text-right px-4 py-3">Fee</th>
                <th className="text-right px-4 py-3">Price</th>
                <th className="text-right px-4 py-3">Liquidity</th>
                <th className="text-right px-4 py-3">Last Update</th>
                <th className="text-center px-4 py-3">History</th>
                <th className="text-center px-4 py-3">Links</th>
              </tr>
            </thead>
            <tbody>
              {activePairs.map((pair) => {
                const history = pricesByPair.get(pair.id) || [];
                const isMin = pair.latest_price === minPrice && prices.length >= 2;
                const isMax = pair.latest_price === maxPrice && prices.length >= 2;

                const explorerBase = CHAIN_EXPLORERS[pair.chain];
                const dexScreenerChain = CHAIN_DEXSCREENER[pair.chain];
                const uniChainId = UNISWAP_CHAIN_IDS[pair.chain];

                const etherscanUrl = explorerBase
                  ? `${explorerBase}/address/${pair.pair_address}`
                  : null;
                const dexScreenerUrl = dexScreenerChain
                  ? `https://dexscreener.com/${dexScreenerChain}/${pair.pair_address}`
                  : null;
                const uniswapUrl = uniChainId
                  ? `https://app.uniswap.org/explore/pools/${pair.chain === "ethereum" ? "ethereum" : pair.chain === "arbitrum" ? "arbitrum" : "base"}/${pair.pair_address}`
                  : null;

                return (
                  <tr
                    key={pair.id}
                    className="border-t border-[var(--border)] hover:bg-[var(--bg-hover)] transition-colors"
                  >
                    <td className="px-4 py-2.5">
                      <span className="px-1.5 py-0.5 rounded text-xs bg-[var(--accent)]/10 text-[var(--accent)]">
                        {pair.chain}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">{pair.dex.replace("_", " ")}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">
                      {pair.token0_symbol}/{pair.token1_symbol}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[var(--text-muted)]">
                      {(pair.fee_tier / 10000).toFixed(2)}%
                    </td>
                    <td className="px-4 py-2.5 text-right font-medium">
                      <span
                        className={
                          isMin
                            ? "text-[var(--green)]"
                            : isMax
                              ? "text-[var(--red)]"
                              : ""
                        }
                      >
                        ${formatPrice(pair.latest_price!)}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right text-[var(--text-muted)]">
                      {pair.latest_liquidity
                        ? `$${pair.latest_liquidity.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
                        : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[var(--text-muted)] text-xs">
                      {pair.latest_snapshot_at
                        ? new Date(pair.latest_snapshot_at).toLocaleTimeString()
                        : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-center text-[var(--text-muted)] text-xs">
                      {history.length > 0 ? `${history.length} snaps` : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        {uniswapUrl && (
                          <a
                            href={uniswapUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="View on Uniswap"
                            className="text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors text-xs"
                          >
                            UNI
                          </a>
                        )}
                        {dexScreenerUrl && (
                          <a
                            href={dexScreenerUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="View on DexScreener"
                            className="text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors text-xs"
                          >
                            DEX
                          </a>
                        )}
                        {etherscanUrl && (
                          <a
                            href={etherscanUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="View on block explorer"
                            className="text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors text-xs"
                          >
                            SCAN
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

type ArbCombo = {
  buyPair: Pair;
  sellPair: Pair;
  spreadPct: number;
  totalFeePct: number;
  netSpreadPct: number;
  optimalSize: number;
  optimalProfit: number;
  profitable: boolean;
  buyImpactPct: number;
  sellImpactPct: number;
};

function ArbAnalysis({ pairs }: { pairs: Pair[] }) {
  const combos = useMemo(() => {
    const results: ArbCombo[] = [];

    for (let i = 0; i < pairs.length; i++) {
      for (let j = i + 1; j < pairs.length; j++) {
        const a = pairs[i];
        const b = pairs[j];
        if (!a.latest_price || !b.latest_price) continue;

        const [low, high] = a.latest_price < b.latest_price ? [a, b] : [b, a];
        const spreadPct = ((high.latest_price! - low.latest_price!) / low.latest_price!) * 100;

        const buyFee = low.fee_tier / 10000;
        const sellFee = high.fee_tier / 10000;
        const totalFeePct = buyFee + sellFee;
        const netSpreadPct = spreadPct - totalFeePct;

        const { optimalSize, maxProfit } = findOptimalTradeSize(
          low.latest_price!,
          low.latest_liquidity || 0,
          low.fee_tier,
          high.latest_price!,
          high.latest_liquidity || 0,
          high.fee_tier,
        );

        const breakdown = estimateArbProfit(
          low.latest_price!,
          low.latest_liquidity || 0,
          low.fee_tier,
          high.latest_price!,
          high.latest_liquidity || 0,
          high.fee_tier,
          optimalSize > 0 ? optimalSize : 100,
        );

        results.push({
          buyPair: low,
          sellPair: high,
          spreadPct,
          totalFeePct,
          netSpreadPct,
          optimalSize,
          optimalProfit: maxProfit,
          profitable: maxProfit > 0,
          buyImpactPct: breakdown.buyPriceImpactPct,
          sellImpactPct: breakdown.sellPriceImpactPct,
        });
      }
    }

    return results.sort((a, b) => b.optimalProfit - a.optimalProfit);
  }, [pairs]);

  if (combos.length === 0) return null;

  return (
    <div className="mb-6">
      <h3 className="text-lg font-semibold mb-3">Arb Analysis</h3>
      <div className="overflow-x-auto scrollbar-thin rounded-lg border border-[var(--border)]">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-[var(--bg-card)] text-[var(--text-muted)] text-xs uppercase tracking-wider">
              <th className="text-left px-3 py-2.5">Buy</th>
              <th className="text-left px-3 py-2.5">Sell</th>
              <th className="text-right px-3 py-2.5">Spread</th>
              <th className="text-right px-3 py-2.5">Fees</th>
              <th className="text-right px-3 py-2.5">After Fees</th>
              <th className="text-right px-3 py-2.5">Buy Impact</th>
              <th className="text-right px-3 py-2.5">Sell Impact</th>
              <th className="text-right px-3 py-2.5">Optimal Size</th>
              <th className="text-right px-3 py-2.5">Net Profit</th>
              <th className="text-left px-3 py-2.5">Verdict</th>
            </tr>
          </thead>
          <tbody>
            {combos.map((c, i) => {
              const pairName = (p: Pair) =>
                `${p.token0_symbol}/${p.token1_symbol}`;
              const pairMeta = (p: Pair) =>
                `${p.chain} ${(p.fee_tier / 10000).toFixed(2)}%`;

              return (
                <tr
                  key={i}
                  className={`border-t border-[var(--border)] transition-colors ${
                    c.profitable ? "hover:bg-[var(--bg-hover)]" : "opacity-60"
                  }`}
                >
                  <td className="px-3 py-2 text-xs">
                    <span className="text-[var(--green)] font-medium">{pairName(c.buyPair)}</span>
                    <div className="text-[var(--text-muted)]">{pairMeta(c.buyPair)}</div>
                    <div className="text-[var(--text-muted)] font-mono">${formatPrice(c.buyPair.latest_price!)}</div>
                  </td>
                  <td className="px-3 py-2 text-xs">
                    <span className="text-[var(--red)] font-medium">{pairName(c.sellPair)}</span>
                    <div className="text-[var(--text-muted)]">{pairMeta(c.sellPair)}</div>
                    <div className="text-[var(--text-muted)] font-mono">${formatPrice(c.sellPair.latest_price!)}</div>
                  </td>
                  <td className="px-3 py-2 text-right font-mono">
                    {c.spreadPct.toFixed(3)}%
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-[var(--text-muted)]">
                    -{c.totalFeePct.toFixed(2)}%
                  </td>
                  <td className={`px-3 py-2 text-right font-mono font-bold ${
                    c.netSpreadPct > 0 ? "text-[var(--green)]" : "text-[var(--red)]"
                  }`}>
                    {c.netSpreadPct >= 0 ? "+" : ""}{c.netSpreadPct.toFixed(3)}%
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-[var(--text-muted)]">
                    -{c.buyImpactPct.toFixed(3)}%
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-[var(--text-muted)]">
                    -{c.sellImpactPct.toFixed(3)}%
                  </td>
                  <td className="px-3 py-2 text-right font-mono">
                    {c.profitable ? `$${c.optimalSize.toFixed(0)}` : "—"}
                  </td>
                  <td className={`px-3 py-2 text-right font-mono font-bold ${
                    c.optimalProfit > 0 ? "text-[var(--green)]" : "text-[var(--red)]"
                  }`}>
                    {c.optimalProfit > 0
                      ? `+$${c.optimalProfit.toFixed(2)}`
                      : `-$${Math.abs(c.optimalProfit).toFixed(2)}`}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {c.profitable ? (
                      <span className="text-[var(--green)] font-semibold">Profitable</span>
                    ) : c.netSpreadPct <= 0 ? (
                      <span className="text-[var(--red)]">Fees exceed spread</span>
                    ) : (
                      <span className="text-[var(--yellow)]">Impact eats profit</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-2 text-xs text-[var(--text-muted)]">
        Spread = raw price difference. Fees = combined swap fees on both pools. Impact = price slippage from constant-product AMM model based on pool TVL. Optimal size = trade amount that maximizes profit.
      </div>
    </div>
  );
}

function formatPrice(n: number): string {
  if (n >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (n >= 1) return n.toFixed(4);
  if (n >= 0.01) return n.toFixed(6);
  if (n >= 0.0001) return n.toFixed(8);
  return n.toExponential(4);
}
