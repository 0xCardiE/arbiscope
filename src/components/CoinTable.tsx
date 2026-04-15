"use client";

import { useState } from "react";

type Coin = {
  id: string;
  symbol: string;
  name: string;
  rank: number;
  mcap: number;
  pair_count: number;
  chains: string | null;
  latest_price: number | null;
};

type Props = {
  coins: Coin[];
  onSelectCoin: (id: string) => void;
};

export function CoinTable({ coins, onSelectCoin }: Props) {
  const [search, setSearch] = useState("");

  const filtered = search
    ? coins.filter(
        (c) =>
          c.name.toLowerCase().includes(search.toLowerCase()) ||
          c.symbol.toLowerCase().includes(search.toLowerCase()),
      )
    : coins;

  return (
    <div>
      <div className="mb-4">
        <input
          type="text"
          placeholder="Search coins..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full max-w-md px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text)] placeholder:text-[var(--text-muted)] text-sm focus:outline-none focus:border-[var(--accent)]"
        />
      </div>

      <div className="overflow-x-auto scrollbar-thin rounded-lg border border-[var(--border)]">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-[var(--bg-card)] text-[var(--text-muted)] text-xs uppercase tracking-wider">
              <th className="text-left px-4 py-3 w-16">#</th>
              <th className="text-left px-4 py-3">Name</th>
              <th className="text-left px-4 py-3">Symbol</th>
              <th className="text-right px-4 py-3">Market Cap</th>
              <th className="text-right px-4 py-3">Price</th>
              <th className="text-center px-4 py-3">Pairs</th>
              <th className="text-left px-4 py-3">Chains</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((coin) => (
              <tr
                key={coin.id}
                className="border-t border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                onClick={() => onSelectCoin(coin.id)}
              >
                <td className="px-4 py-2.5 text-[var(--text-muted)]">{coin.rank}</td>
                <td className="px-4 py-2.5 font-medium">{coin.name}</td>
                <td className="px-4 py-2.5 text-[var(--accent)] uppercase">{coin.symbol}</td>
                <td className="px-4 py-2.5 text-right">{formatMcap(coin.mcap)}</td>
                <td className="px-4 py-2.5 text-right">
                  {coin.latest_price != null ? `$${formatPrice(coin.latest_price)}` : "—"}
                </td>
                <td className="px-4 py-2.5 text-center">
                  <span className="inline-block min-w-[2rem] text-center rounded px-1.5 py-0.5 text-xs font-medium bg-[var(--green)]/10 text-[var(--green)]">
                    {coin.pair_count}
                  </span>
                </td>
                <td className="px-4 py-2.5">
                  {coin.chains ? (
                    <div className="flex gap-1">
                      {coin.chains.split(",").map((c) => (
                        <span
                          key={c}
                          className="px-1.5 py-0.5 rounded text-xs bg-[var(--accent)]/10 text-[var(--accent)]"
                        >
                          {c}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[var(--text-muted)]">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-2 text-xs text-[var(--text-muted)]">
        Showing {filtered.length} coins — all with active DEX pairs
      </div>
    </div>
  );
}

function formatMcap(n: number): string {
  if (!n) return "—";
  if (n >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  return `$${n.toLocaleString()}`;
}

function formatPrice(n: number): string {
  if (n >= 1) return n.toFixed(2);
  if (n >= 0.01) return n.toFixed(4);
  if (n >= 0.0001) return n.toFixed(6);
  return n.toExponential(3);
}
