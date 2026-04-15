"use client";

type Stats = {
  coins: number;
  pairs: number;
  snapshots: number;
  lastSnapshotAt: number | null;
  pairsPerChain: { chain: string; cnt: number }[];
};

export function StatsBar({ stats }: { stats: Stats | null }) {
  if (!stats) return null;

  const lastSnapshot = stats.lastSnapshotAt
    ? new Date(stats.lastSnapshotAt).toLocaleTimeString()
    : "Never";

  return (
    <div className="flex flex-wrap gap-4 mb-6 text-sm">
      <StatBox label="Coins" value={stats.coins} />
      <StatBox label="Pairs" value={stats.pairs} />
      <StatBox label="Snapshots" value={stats.snapshots} />
      <StatBox label="Last Poll" value={lastSnapshot} />
      {stats.pairsPerChain.map((c) => (
        <StatBox key={c.chain} label={c.chain} value={c.cnt} />
      ))}
    </div>
  );
}

function StatBox({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="px-4 py-2 rounded-lg border border-[var(--border)] bg-[var(--bg-card)]">
      <div className="text-[var(--text-muted)] text-xs uppercase tracking-wider">{label}</div>
      <div className="text-lg font-semibold">{value}</div>
    </div>
  );
}
