"use client";

import { useState, useEffect, useRef, useCallback } from "react";

type Props = {
  onPollComplete: () => void;
};

const FAST_INTERVAL_MS = 12_000;
const FULL_INTERVAL_MS = 10 * 60_000;

export function PollControl({ onPollComplete }: Props) {
  const [polling, setPolling] = useState(false);
  const [autoPolling, setAutoPolling] = useState(false);
  const [lastResult, setLastResult] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);
  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const fullIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const countdownRef = useRef<NodeJS.Timeout | null>(null);
  const pollCountRef = useRef(0);

  const poll = useCallback(async (mode: "fast" | "full" = "fast") => {
    setPolling(true);
    try {
      const res = await fetch("/api/poll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      const modeLabel = mode === "full" ? "full" : "price";
      setLastResult(
        `${modeLabel}: ${data.coinsPolled} coins, ${data.snapshots} snaps @ ${new Date(data.timestamp).toLocaleTimeString()}`,
      );
      onPollComplete();
    } catch (e) {
      setLastResult(`Error: ${String(e)}`);
    }
    setPolling(false);
  }, [onPollComplete]);

  useEffect(() => {
    if (autoPolling) {
      // First poll is always full (to get liquidity)
      poll("full");
      pollCountRef.current = 0;
      setCountdown(FAST_INTERVAL_MS / 1000);

      intervalRef.current = setInterval(() => {
        pollCountRef.current++;
        poll("fast");
        setCountdown(FAST_INTERVAL_MS / 1000);
      }, FAST_INTERVAL_MS);

      // Full poll every 10 min
      fullIntervalRef.current = setInterval(() => {
        poll("full");
      }, FULL_INTERVAL_MS);

      countdownRef.current = setInterval(() => {
        setCountdown((c) => Math.max(0, c - 1));
      }, 1000);
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      if (fullIntervalRef.current) clearInterval(fullIntervalRef.current);
      if (countdownRef.current) clearInterval(countdownRef.current);
    };
  }, [autoPolling, poll]);

  return (
    <div className="flex items-center gap-4 text-sm">
      <button
        onClick={() => poll("fast")}
        disabled={polling}
        className="px-3 py-1.5 rounded-lg border border-[var(--border)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors disabled:opacity-40 text-sm"
      >
        {polling ? "Polling..." : "Price Poll"}
      </button>

      <button
        onClick={() => poll("full")}
        disabled={polling}
        className="px-3 py-1.5 rounded-lg border border-[var(--border)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors disabled:opacity-40 text-sm"
      >
        {polling ? "Polling..." : "Full Poll"}
      </button>

      <label className="flex items-center gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={autoPolling}
          onChange={(e) => setAutoPolling(e.target.checked)}
          className="rounded"
        />
        <span className="text-[var(--text-muted)]">
          Auto-poll{autoPolling && countdown > 0 ? ` — next in ${countdown}s` : ""}
        </span>
      </label>

      {lastResult && <span className="text-[var(--text-muted)] text-xs">{lastResult}</span>}
    </div>
  );
}
