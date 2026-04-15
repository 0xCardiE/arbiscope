import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = getDb();

  const coinCount = (db.prepare("SELECT COUNT(*) as cnt FROM coins").get() as { cnt: number }).cnt;
  const pairCount = (db.prepare("SELECT COUNT(*) as cnt FROM pairs").get() as { cnt: number }).cnt;
  const snapshotCount = (db.prepare("SELECT COUNT(*) as cnt FROM snapshots").get() as { cnt: number }).cnt;
  const lastSnapshot = db
    .prepare("SELECT MAX(timestamp) as ts FROM snapshots")
    .get() as { ts: number | null };

  const pairsPerChain = db
    .prepare("SELECT chain, COUNT(*) as cnt FROM pairs GROUP BY chain")
    .all() as { chain: string; cnt: number }[];

  // Only return coins that have at least one pair
  const coinsWithPrices = db
    .prepare(
      `SELECT c.id, c.symbol, c.name, c.rank, c.mcap,
        GROUP_CONCAT(DISTINCT p.chain) as chains,
        COUNT(DISTINCT p.id) as pair_count,
        (SELECT s.price FROM snapshots s JOIN pairs p2 ON p2.id = s.pair_id 
         WHERE p2.coin_id = c.id ORDER BY s.timestamp DESC LIMIT 1) as latest_price
       FROM coins c
       JOIN pairs p ON p.coin_id = c.id
       GROUP BY c.id
       ORDER BY c.rank ASC`,
    )
    .all();

  return NextResponse.json({
    stats: {
      coins: coinCount,
      pairs: pairCount,
      snapshots: snapshotCount,
      lastSnapshotAt: lastSnapshot.ts,
      pairsPerChain,
    },
    coins: coinsWithPrices,
  });
}
