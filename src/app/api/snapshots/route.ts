import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = getDb();
  const pairId = req.nextUrl.searchParams.get("pair_id");
  const coinId = req.nextUrl.searchParams.get("coin_id");
  const limit = parseInt(req.nextUrl.searchParams.get("limit") || "100", 10);

  if (pairId) {
    const snapshots = db
      .prepare(
        `SELECT s.*, p.chain, p.dex, p.token0_symbol, p.token1_symbol
         FROM snapshots s
         JOIN pairs p ON p.id = s.pair_id
         WHERE s.pair_id = ?
         ORDER BY s.timestamp DESC
         LIMIT ?`,
      )
      .all(parseInt(pairId, 10), limit);
    return NextResponse.json({ snapshots });
  }

  if (coinId) {
    const snapshots = db
      .prepare(
        `SELECT s.*, p.chain, p.dex, p.pair_address, p.token0_symbol, p.token1_symbol, p.fee_tier
         FROM snapshots s
         JOIN pairs p ON p.id = s.pair_id
         WHERE p.coin_id = ?
         ORDER BY s.timestamp DESC
         LIMIT ?`,
      )
      .all(coinId, limit);
    return NextResponse.json({ snapshots });
  }

  return NextResponse.json({ error: "Provide pair_id or coin_id" }, { status: 400 });
}
