"use client";

import { useState, useEffect, useCallback, Fragment } from "react";

type PairInfo = {
  chain: string;
  dex: string;
  pairAddress: string;
  token0Symbol: string;
  token1Symbol: string;
  feeTier: number;
  price: number;
  liquidityUsd: number;
};

type Breakdown = {
  inputUsd: number;
  tokensReceived: number;
  usdOut: number;
  netProfit: number;
  buyFeePct: number;
  sellFeePct: number;
  totalFeeCost: number;
  buyPriceImpactPct: number;
  sellPriceImpactPct: number;
  effectiveBuyPrice: number;
  effectiveSellPrice: number;
};

type Opportunity = {
  coinId: string;
  coinSymbol: string;
  coinName: string;
  buyPair: PairInfo;
  sellPair: PairInfo;
  spreadPct: number;
  estimatedProfit: number;
  swapAmount: number;
  breakdown: Breakdown;
  optimalTradeSize: number;
  optimalProfit: number;
  profitable: boolean;
};

export function ArbitragePanel({ onSelectCoin }: { onSelectCoin: (id: string) => void }) {
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/arbitrage?min_spread=0.1");
      const data = await res.json();
      setOpportunities(data.opportunities || []);
    } catch (e) {
      console.error(e);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return <div className="animate-pulse text-[var(--text-muted)] text-sm py-4">Loading opportunities...</div>;
  }

  if (opportunities.length === 0) {
    return (
      <div className="text-center py-8 text-[var(--text-muted)] text-sm">
        No arbitrage opportunities found. Sync coins and scan pairs first.
      </div>
    );
  }

  return (
    <div className="space-y-0 overflow-x-auto scrollbar-thin rounded-lg border border-[var(--border)]">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-[var(--bg-card)] text-[var(--text-muted)] text-xs uppercase tracking-wider">
            <th className="text-left px-4 py-3">Coin</th>
            <th className="text-left px-4 py-3">Buy At</th>
            <th className="text-right px-4 py-3">Buy Price</th>
            <th className="text-left px-4 py-3">Sell At</th>
            <th className="text-right px-4 py-3">Sell Price</th>
            <th className="text-right px-4 py-3">Spread</th>
            <th className="text-right px-4 py-3">Optimal Size</th>
            <th className="text-right px-4 py-3">Net Profit</th>
          </tr>
        </thead>
        <tbody>
          {opportunities.map((opp, i) => (
            <Fragment key={`${opp.coinId}-${opp.buyPair.pairAddress}-${opp.sellPair.pairAddress}`}>
              <tr
                className={`border-t border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors ${
                  !opp.profitable ? "opacity-50" : ""
                }`}
                onClick={() => setExpanded(expanded === i ? null : i)}
              >
                <td className="px-4 py-2.5">
                  <span className="font-medium">{opp.coinName}</span>
                  <span className="ml-2 text-[var(--accent)] text-xs uppercase">{opp.coinSymbol}</span>
                </td>
                <td className="px-4 py-2.5 text-xs">
                  <span className="text-[var(--green)]">{opp.buyPair.chain}</span>
                  <span className="text-[var(--text-muted)] ml-1">{opp.buyPair.dex.replace("_", " ")}</span>
                  <span className="text-[var(--text-muted)] ml-1">({(opp.buyPair.feeTier / 10000).toFixed(2)}%)</span>
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-[var(--green)]">
                  ${formatPrice(opp.buyPair.price)}
                </td>
                <td className="px-4 py-2.5 text-xs">
                  <span className="text-[var(--red)]">{opp.sellPair.chain}</span>
                  <span className="text-[var(--text-muted)] ml-1">{opp.sellPair.dex.replace("_", " ")}</span>
                  <span className="text-[var(--text-muted)] ml-1">({(opp.sellPair.feeTier / 10000).toFixed(2)}%)</span>
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-[var(--red)]">
                  ${formatPrice(opp.sellPair.price)}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <span
                    className={`font-bold ${
                      opp.spreadPct > 2
                        ? "text-[var(--green)]"
                        : opp.spreadPct > 1
                          ? "text-[var(--yellow)]"
                          : "text-[var(--text)]"
                    }`}
                  >
                    {opp.spreadPct.toFixed(3)}%
                  </span>
                </td>
                <td className="px-4 py-2.5 text-right font-mono">
                  {opp.profitable ? `$${opp.optimalTradeSize.toFixed(0)}` : "—"}
                </td>
                <td className={`px-4 py-2.5 text-right font-bold ${
                  opp.optimalProfit > 0 ? "text-[var(--green)]" : "text-[var(--red)]"
                }`}>
                  {opp.optimalProfit > 0
                    ? `+$${opp.optimalProfit.toFixed(2)}`
                    : "Not profitable"}
                </td>
              </tr>
              {expanded === i && (
                <tr className="border-t border-[var(--border)]/50">
                  <td colSpan={8} className="px-4 py-4 bg-[var(--bg-card)]">
                    <ProfitBreakdown opp={opp} onSelectCoin={onSelectCoin} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProfitBreakdown({ opp, onSelectCoin }: { opp: Opportunity; onSelectCoin: (id: string) => void }) {
  const b = opp.breakdown;
  const totalFees = b.buyFeePct + b.sellFeePct;
  const totalImpact = b.buyPriceImpactPct + b.sellPriceImpactPct;

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
      <div className="space-y-2">
        <h4 className="text-[var(--text-muted)] uppercase tracking-wider font-semibold mb-2">
          At ${opp.swapAmount} input
        </h4>
        <Row label="Gross spread" value={`${opp.spreadPct.toFixed(4)}%`} />
        <Row label="Combined fees" value={`-${totalFees.toFixed(2)}%`} muted />
        <Row label="Buy impact (slippage)" value={`-${b.buyPriceImpactPct.toFixed(4)}%`} muted />
        <Row label="Sell impact (slippage)" value={`-${b.sellPriceImpactPct.toFixed(4)}%`} muted />
        <div className="border-t border-[var(--border)] pt-1">
          <Row
            label="Net profit"
            value={`${b.netProfit >= 0 ? "+" : ""}$${b.netProfit.toFixed(4)}`}
            highlight={b.netProfit > 0 ? "green" : "red"}
          />
        </div>
      </div>

      <div className="space-y-2">
        <h4 className="text-[var(--text-muted)] uppercase tracking-wider font-semibold mb-2">
          Optimal trade
        </h4>
        {opp.profitable ? (
          <>
            <Row label="Optimal input" value={`$${opp.optimalTradeSize.toFixed(2)}`} />
            <Row label="Max net profit" value={`+$${opp.optimalProfit.toFixed(4)}`} highlight="green" />
            <Row label="Return on input" value={`${((opp.optimalProfit / opp.optimalTradeSize) * 100).toFixed(4)}%`} />
            <Row label="Buy pool depth" value={`$${opp.buyPair.liquidityUsd.toLocaleString()}`} muted />
            <Row label="Sell pool depth" value={`$${opp.sellPair.liquidityUsd.toLocaleString()}`} muted />
          </>
        ) : (
          <div className="text-[var(--red)]">
            Fees ({totalFees.toFixed(2)}%) + price impact ({totalImpact.toFixed(4)}%) exceed the {opp.spreadPct.toFixed(3)}% spread.
            No trade size is profitable.
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h4 className="text-[var(--text-muted)] uppercase tracking-wider font-semibold mb-2">
          Effective prices
        </h4>
        <Row label="Spot buy" value={`$${formatPrice(opp.buyPair.price)}`} />
        <Row label="Effective buy" value={`$${formatPrice(b.effectiveBuyPrice)}`} muted />
        <Row label="Spot sell" value={`$${formatPrice(opp.sellPair.price)}`} />
        <Row label="Effective sell" value={`$${formatPrice(b.effectiveSellPrice)}`} muted />
        <div className="pt-2">
          <button
            onClick={(e) => { e.stopPropagation(); onSelectCoin(opp.coinId); }}
            className="text-[var(--accent)] hover:underline text-xs"
          >
            View all pairs →
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, muted, highlight }: {
  label: string;
  value: string;
  muted?: boolean;
  highlight?: "green" | "red";
}) {
  const cls = highlight === "green"
    ? "text-[var(--green)] font-bold"
    : highlight === "red"
      ? "text-[var(--red)] font-bold"
      : muted
        ? "text-[var(--text-muted)]"
        : "";
  return (
    <div className="flex justify-between">
      <span className="text-[var(--text-muted)]">{label}</span>
      <span className={cls}>{value}</span>
    </div>
  );
}

function formatPrice(n: number): string {
  if (n >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (n >= 1) return n.toFixed(4);
  if (n >= 0.01) return n.toFixed(6);
  return n.toExponential(3);
}
