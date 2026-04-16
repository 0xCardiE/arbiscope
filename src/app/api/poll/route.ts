import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { takePriceSnapshot, takeFullSnapshot, refreshAllDecimals } from "@/lib/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const mode: "fast" | "full" = body.mode === "full" ? "full" : "fast";

  const db = getDb();

  const coinsWithPairs = db
    .prepare(
      `SELECT DISTINCT c.id FROM coins c
       JOIN pairs p ON p.coin_id = c.id
       ORDER BY c.rank ASC`,
    )
    .all() as { id: string }[];

  if (mode === "full") {
    try {
      await refreshAllDecimals();
    } catch (e) {
      console.error("[poll] Failed to refresh decimals:", e);
    }
  }

  let totalSnapshots = 0;
  const errors: string[] = [];

  const snapshotFn = mode === "full" ? takeFullSnapshot : takePriceSnapshot;

  for (const coin of coinsWithPairs) {
    try {
      const count = await snapshotFn(coin.id);
      totalSnapshots += count;
    } catch (e) {
      errors.push(`${coin.id}: ${String(e)}`);
    }
  }

  return NextResponse.json({
    success: true,
    mode,
    coinsPolled: coinsWithPairs.length,
    snapshots: totalSnapshots,
    errors: errors.length > 0 ? errors : undefined,
    timestamp: Date.now(),
  });
}
