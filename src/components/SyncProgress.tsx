"use client";

import { useState, useRef, useCallback } from "react";

type SyncEvent = {
  phase: "markets" | "scanning" | "cleanup" | "done";
  current: number;
  total: number;
  coinId?: string;
  coinName?: string;
  pairsFound?: number;
  message: string;
};

type Props = {
  onComplete: () => void;
};

export function SyncProgress({ onComplete }: Props) {
  const [running, setRunning] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [events, setEvents] = useState<SyncEvent[]>([]);
  const [latest, setLatest] = useState<SyncEvent | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  const startSync = useCallback(async () => {
    if (!confirm("This will re-scan all 500 coins against CoinGecko and on-chain DEXes. Takes ~10 minutes. Continue?")) return;
    setRunning(true);
    setExpanded(true);
    setEvents([]);
    setLatest(null);

    try {
      const res = await fetch("/api/sync", { method: "POST" });
      const reader = res.body?.getReader();
      if (!reader) return;

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const payload = line.slice(6);
          if (payload === "[DONE]") continue;

          try {
            const event: SyncEvent = JSON.parse(payload);
            setLatest(event);
            setEvents((prev) => {
              const next = [...prev, event];
              return next.length > 200 ? next.slice(-200) : next;
            });
            requestAnimationFrame(() => {
              logRef.current?.scrollTo(0, logRef.current.scrollHeight);
            });
          } catch {
            // ignore parse errors
          }
        }
      }
    } catch (e) {
      setLatest({
        phase: "done",
        current: 0,
        total: 0,
        message: `Connection error: ${String(e)}`,
      });
    }

    setRunning(false);
    onComplete();
  }, [onComplete]);

  const pct = latest && latest.total > 0 ? Math.round((latest.current / latest.total) * 100) : 0;
  const isDone = latest?.phase === "done";

  if (!running && !expanded) return null;

  return (
    <div className="mb-4">
      {running && latest && (
        <div className="flex items-center gap-3 mb-2">
          <span className="text-xs text-[var(--accent)] font-medium whitespace-nowrap">Syncing...</span>
          <div className="flex-1 h-2 rounded-full bg-[var(--border)] overflow-hidden">
            <div
              className="h-full bg-[var(--accent)] transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="text-xs text-[var(--text-muted)] whitespace-nowrap">
            {latest.current}/{latest.total} ({pct}%)
          </span>
        </div>
      )}

      {isDone && !running && (
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs text-[var(--green)]">{latest?.message}</span>
          <button
            onClick={() => { setExpanded(false); setEvents([]); setLatest(null); }}
            className="text-xs text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            Dismiss
          </button>
        </div>
      )}

      <div
        ref={logRef}
        className="h-48 overflow-y-auto scrollbar-thin rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-3 text-xs font-mono"
      >
        {events.map((e, i) => (
          <div key={i} className="leading-relaxed">
            <span
              className={
                e.pairsFound && e.pairsFound > 0
                  ? "text-[var(--green)]"
                  : e.pairsFound === 0 && e.phase === "scanning"
                    ? "text-[var(--text-muted)]"
                    : e.phase === "done"
                      ? "text-[var(--accent)] font-semibold"
                      : "text-[var(--text)]"
              }
            >
              {e.message}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SyncButton({ onStart }: { onStart: () => void }) {
  return (
    <button
      onClick={onStart}
      className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
    >
      Re-sync Coins
    </button>
  );
}
