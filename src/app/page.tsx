"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { StatsBar } from "@/components/StatsBar";
import { CoinTable } from "@/components/CoinTable";
import { CoinDetail } from "@/components/CoinDetail";
import { ArbitragePanel } from "@/components/ArbitragePanel";
import { PollControl } from "@/components/PollControl";
import { SyncProgress, SyncButton } from "@/components/SyncProgress";

type Stats = {
  coins: number;
  pairs: number;
  snapshots: number;
  lastSnapshotAt: number | null;
  pairsPerChain: { chain: string; cnt: number }[];
};

type Tab = "coins" | "arbitrage";

export default function Home() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [coins, setCoins] = useState<any[]>([]);
  const [selectedCoin, setSelectedCoin] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("coins");
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const syncRef = useRef<{ start: () => void }>(null);
  const [syncRunning, setSyncRunning] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const res = await fetch("/api/overview");
      const data = await res.json();
      setStats(data.stats);
      setCoins(data.coins);
    } catch (e) {
      console.error("Failed to load overview:", e);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, refreshKey]);

  const hasData = stats && stats.coins > 0;

  return (
    <main className="max-w-[1600px] mx-auto px-6 py-8">
      <header className="mb-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              Arbi<span className="text-[var(--accent)]">Scope</span>
            </h1>
            <p className="text-[var(--text-muted)] text-sm mt-1">
              Multi-chain DEX pair scanner &amp; arbitrage monitor
            </p>
          </div>
          {hasData && !syncRunning && (
            <SyncButton onStart={() => setSyncRunning(true)} />
          )}
        </div>
      </header>

      {syncRunning && (
        <SyncProgress
          onComplete={() => {
            setRefreshKey((k) => k + 1);
          }}
        />
      )}

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <div className="animate-pulse text-[var(--text-muted)]">Loading...</div>
        </div>
      ) : !hasData && !syncRunning ? (
        <div className="text-center py-16 text-[var(--text-muted)]">
          <p className="text-lg mb-3">No coins synced yet</p>
          <p className="text-sm mb-6">
            Run a full sync to fetch coins from CoinGecko, discover DEX pairs on-chain,
            and keep only the tradeable ones. This takes about 10 minutes.
          </p>
          <button
            onClick={() => setSyncRunning(true)}
            className="px-5 py-2.5 rounded-lg bg-[var(--accent)] text-white text-sm font-medium hover:opacity-90 transition-opacity"
          >
            Run Full Sync
          </button>
        </div>
      ) : hasData ? (
        <>
          <StatsBar stats={stats} />

          <div className="mb-6 flex items-center justify-between">
            <div className="flex gap-1 border border-[var(--border)] rounded-lg p-0.5">
              {(["coins", "arbitrage"] as Tab[]).map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    setTab(t);
                    setSelectedCoin(null);
                  }}
                  className={`px-4 py-1.5 rounded-md text-sm transition-colors ${
                    tab === t
                      ? "bg-[var(--accent)] text-white"
                      : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  }`}
                >
                  {t === "coins" ? "Coins" : "Arbitrage"}
                </button>
              ))}
            </div>

            <PollControl onPollComplete={() => setRefreshKey((k) => k + 1)} />
          </div>

          {tab === "coins" && !selectedCoin && (
            <CoinTable coins={coins} onSelectCoin={setSelectedCoin} />
          )}

          {tab === "coins" && selectedCoin && (
            <CoinDetail coinId={selectedCoin} onBack={() => setSelectedCoin(null)} />
          )}

          {tab === "arbitrage" && (
            <ArbitragePanel
              onSelectCoin={(id) => {
                setTab("coins");
                setSelectedCoin(id);
              }}
            />
          )}
        </>
      ) : null}
    </main>
  );
}
