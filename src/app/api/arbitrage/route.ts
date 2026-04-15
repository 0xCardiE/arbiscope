import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { findArbitrageOpportunities, type PairPrice } from "@/lib/arbitrage";
import { CONFIG } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = getDb();
  const minSpread = parseFloat(req.nextUrl.searchParams.get("min_spread") || "0.5");
  const swapAmount = parseFloat(
    req.nextUrl.searchParams.get("swap_amount") || String(CONFIG.minSwapAmount),
  );

  const coins = db
    .prepare(
      `SELECT DISTINCT c.id, c.symbol, c.name FROM coins c
       JOIN pairs p ON p.coin_id = c.id
       ORDER BY c.rank ASC`,
    )
    .all() as { id: string; symbol: string; name: string }[];

  const allOpportunities = [];

  for (const coin of coins) {
    const latestPrices = db
      .prepare(
        `SELECT p.id as pairId, p.chain, p.dex, p.pair_address as pairAddress,
                p.token0_symbol as token0Symbol, p.token1_symbol as token1Symbol, p.fee_tier as feeTier,
                s.price, s.liquidity_usd as liquidityUsd
         FROM pairs p
         JOIN snapshots s ON s.pair_id = p.id
         WHERE p.coin_id = ?
           AND s.id = (SELECT s2.id FROM snapshots s2 WHERE s2.pair_id = p.id ORDER BY s2.timestamp DESC LIMIT 1)`,
      )
      .all(coin.id) as PairPrice[];

    const opps = findArbitrageOpportunities(
      coin.id,
      coin.symbol,
      coin.name,
      latestPrices,
      swapAmount,
      minSpread,
    );
    allOpportunities.push(...opps);
  }

  allOpportunities.sort((a, b) => b.spreadPct - a.spreadPct);

  return NextResponse.json({
    opportunities: allOpportunities,
    count: allOpportunities.length,
    config: { minSpread, swapAmount },
  });
}
