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

type Verified = {
  inputUsd: number;
  coinReceived: number;
  outputUsd: number;
  netProfit: number;
  gasCostUsd: number;
  netAfterGas: number;
  executable: boolean;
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
  verified?: Verified;
  verifiedStatus: "real" | "phantom" | "unverified";
};

type Stats = {
  count: number;
  verified: number;
  real: number;
  phantom: number;
};

export function ArbitragePanel({ onSelectCoin }: { onSelectCoin: (id: string) => void }) {
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [stats, setStats] = useState<Stats>({ count: 0, verified: 0, real: 0, phantom: 0 });
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [showPhantom, setShowPhantom] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/arbitrage?min_spread=0.1");
      const data = await res.json();
      setOpportunities(data.opportunities || []);
      setStats({ count: data.count, verified: data.verified, real: data.real, phantom: data.phantom });
    } catch (e) {
      console.error(e);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return <div className="animate-pulse text-[var(--text-muted)] text-sm py-4">Scanning &amp; verifying opportunities on-chain...</div>;
  }

  if (opportunities.length === 0) {
    return (
      <div className="text-center py-8 text-[var(--text-muted)] text-sm">
        No arbitrage opportunities found. Sync coins and scan pairs first.
      </div>
    );
  }

  const filtered = showPhantom ? opportunities : opportunities.filter((o) => o.verifiedStatus !== "phantom");

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-4 text-xs">
        <span className="text-[var(--text-muted)]">
          {stats.count} spreads found · {stats.verified} verified on-chain ·{" "}
          <span className="text-[var(--green)]">{stats.real} real</span> ·{" "}
          <span className="text-[var(--red)]">{stats.phantom} phantom</span>
        </span>
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={showPhantom}
            onChange={(e) => setShowPhantom(e.target.checked)}
            className="accent-[var(--accent)]"
          />
          <span className="text-[var(--text-muted)]">Show phantoms</span>
        </label>
      </div>

      <div className="overflow-x-auto scrollbar-thin rounded-lg border border-[var(--border)]">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-[var(--bg-card)] text-[var(--text-muted)] text-xs uppercase tracking-wider">
              <th className="text-left px-4 py-3">Status</th>
              <th className="text-left px-4 py-3">Coin</th>
              <th className="text-left px-4 py-3">Buy At</th>
              <th className="text-right px-4 py-3">Buy Price</th>
              <th className="text-left px-4 py-3">Sell At</th>
              <th className="text-right px-4 py-3">Sell Price</th>
              <th className="text-right px-4 py-3">Spread</th>
              <th className="text-right px-4 py-3">Verified Profit</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((opp, i) => (
              <Fragment key={`${opp.coinId}-${opp.buyPair.pairAddress}-${opp.sellPair.pairAddress}`}>
                <tr
                  className={`border-t border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors ${
                    opp.verifiedStatus === "phantom" ? "opacity-35" : ""
                  }`}
                  onClick={() => setExpanded(expanded === i ? null : i)}
                >
                  <td className="px-4 py-2.5">
                    <StatusBadge status={opp.verifiedStatus} />
                  </td>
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
                  <td className="px-4 py-2.5 text-right font-bold">
                    <ProfitCell opp={opp} />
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
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  if (status === "real") {
    return <span className="inline-block px-2 py-0.5 rounded text-xs font-semibold bg-green-900/40 text-[var(--green)]">REAL</span>;
  }
  if (status === "phantom") {
    return <span className="inline-block px-2 py-0.5 rounded text-xs font-semibold bg-red-900/30 text-[var(--red)]">PHANTOM</span>;
  }
  return <span className="inline-block px-2 py-0.5 rounded text-xs font-semibold bg-gray-700/40 text-[var(--text-muted)]">?</span>;
}

function ProfitCell({ opp }: { opp: Opportunity }) {
  if (opp.verified) {
    if (!opp.verified.executable) {
      return <span className="text-[var(--red)]">No liquidity</span>;
    }
    const net = opp.verified.netAfterGas;
    return (
      <span className={net > 0 ? "text-[var(--green)]" : "text-[var(--red)]"}>
        {net > 0 ? "+" : ""}${net.toFixed(2)}
        <span className="text-[var(--text-muted)] font-normal text-xs ml-1">
          (after gas)
        </span>
      </span>
    );
  }
  if (opp.optimalProfit > 0) {
    return (
      <span className="text-[var(--text-muted)]">
        ~${opp.optimalProfit.toFixed(2)}
        <span className="font-normal text-xs ml-1">(model est.)</span>
      </span>
    );
  }
  return <span className="text-[var(--red)]">Not profitable</span>;
}

function ProfitBreakdown({ opp, onSelectCoin }: { opp: Opportunity; onSelectCoin: (id: string) => void }) {
  const b = opp.breakdown;
  const totalFees = b.buyFeePct + b.sellFeePct;
  const totalImpact = b.buyPriceImpactPct + b.sellPriceImpactPct;
  const v = opp.verified;

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
      {v ? (
        <div className="space-y-2">
          <h4 className="text-[var(--text-muted)] uppercase tracking-wider font-semibold mb-2">
            On-chain quote (Quoter V2)
          </h4>
          <Row label="Input" value={`$${v.inputUsd.toFixed(2)}`} />
          <Row label="Coins received" value={v.coinReceived.toFixed(4)} />
          <Row label="Output" value={`$${v.outputUsd.toFixed(4)}`} />
          <Row label="Gross profit" value={`${v.netProfit >= 0 ? "+" : ""}$${v.netProfit.toFixed(4)}`} highlight={v.netProfit > 0 ? "green" : "red"} />
          <Row label="Gas (2 swaps)" value={`-$${v.gasCostUsd.toFixed(4)}`} muted />
          <div className="border-t border-[var(--border)] pt-1">
            <Row label="Net after gas" value={`${v.netAfterGas >= 0 ? "+" : ""}$${v.netAfterGas.toFixed(4)}`} highlight={v.netAfterGas > 0 ? "green" : "red"} />
          </div>
          {!v.executable && (
            <div className="text-[var(--red)] mt-2">
              Pool returned near-zero output — concentrated liquidity has no depth at current tick.
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <h4 className="text-[var(--text-muted)] uppercase tracking-wider font-semibold mb-2">
            Model estimate (at ${opp.swapAmount} input)
          </h4>
          <Row label="Gross spread" value={`${opp.spreadPct.toFixed(4)}%`} />
          <Row label="Combined fees" value={`-${totalFees.toFixed(2)}%`} muted />
          <Row label="Buy impact" value={`-${b.buyPriceImpactPct.toFixed(4)}%`} muted />
          <Row label="Sell impact" value={`-${b.sellPriceImpactPct.toFixed(4)}%`} muted />
          <div className="border-t border-[var(--border)] pt-1">
            <Row label="Net profit" value={`${b.netProfit >= 0 ? "+" : ""}$${b.netProfit.toFixed(4)}`} highlight={b.netProfit > 0 ? "green" : "red"} />
          </div>
          <div className="text-[var(--text-muted)] mt-2 italic">
            Not verified on-chain (V2 pool or cross-chain)
          </div>
        </div>
      )}

      <div className="space-y-2">
        <h4 className="text-[var(--text-muted)] uppercase tracking-wider font-semibold mb-2">
          Optimal trade (model)
        </h4>
        {opp.optimalTradeSize > 0 ? (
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
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h4 className="text-[var(--text-muted)] uppercase tracking-wider font-semibold mb-2">
          Spot prices
        </h4>
        <Row label="Buy pool" value={`$${formatPrice(opp.buyPair.price)}`} />
        <Row label="Sell pool" value={`$${formatPrice(opp.sellPair.price)}`} />
        <Row label="Effective buy" value={`$${formatPrice(b.effectiveBuyPrice)}`} muted />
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
