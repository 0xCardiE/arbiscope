import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const db = getDb();

  const coin = db.prepare("SELECT * FROM coins WHERE id = ?").get(id);
  if (!coin) {
    return NextResponse.json({ error: "Coin not found" }, { status: 404 });
  }

  const pairs = db
    .prepare(
      `SELECT p.*, 
        (SELECT s.price FROM snapshots s WHERE s.pair_id = p.id ORDER BY s.timestamp DESC LIMIT 1) as latest_price,
        COALESCE(
          (SELECT s.liquidity_usd FROM snapshots s WHERE s.pair_id = p.id AND s.liquidity_usd > 0 ORDER BY s.timestamp DESC LIMIT 1),
          (SELECT s.liquidity_usd FROM snapshots s WHERE s.pair_id = p.id ORDER BY s.timestamp DESC LIMIT 1)
        ) as latest_liquidity,
        (SELECT s.timestamp FROM snapshots s WHERE s.pair_id = p.id ORDER BY s.timestamp DESC LIMIT 1) as latest_snapshot_at
       FROM pairs p
       WHERE p.coin_id = ?
       ORDER BY p.chain, p.dex`,
    )
    .all(id);

  return NextResponse.json({ coin, pairs });
}
