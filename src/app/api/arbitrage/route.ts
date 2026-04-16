import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { findArbitrageOpportunities, type ArbitrageOpportunity } from "@/lib/arbitrage";
import { verifyArbOnChain } from "@/lib/chains";
import { CONFIG, CHAINS } from "@/lib/config";

export const dynamic = "force-dynamic";

type PairRow = {
  pairId: number;
  chain: string;
  dex: string;
  pairAddress: string;
  token0: string;
  token1: string;
  token0Symbol: string;
  token1Symbol: string;
  feeTier: number;
  dec0: number;
  dec1: number;
  price: number;
  liquidityUsd: number;
};

export async function GET(req: NextRequest) {
  const db = getDb();
  const minSpread = parseFloat(req.nextUrl.searchParams.get("min_spread") || "0.5");
  const swapAmount = parseFloat(
    req.nextUrl.searchParams.get("swap_amount") || String(CONFIG.minSwapAmount),
  );
  const skipVerify = req.nextUrl.searchParams.get("skip_verify") === "1";

  const coins = db
    .prepare(
      `SELECT DISTINCT c.id, c.symbol, c.name FROM coins c
       JOIN pairs p ON p.coin_id = c.id
       ORDER BY c.rank ASC`,
    )
    .all() as { id: string; symbol: string; name: string }[];

  const allCandidates: { opp: ArbitrageOpportunity; buyRow: PairRow; sellRow: PairRow }[] = [];

  for (const coin of coins) {
    const rows = db
      .prepare(
        `SELECT p.id as pairId, p.chain, p.dex, p.pair_address as pairAddress,
                p.token0, p.token1,
                p.token0_symbol as token0Symbol, p.token1_symbol as token1Symbol,
                p.fee_tier as feeTier, p.dec0, p.dec1,
                s.price, s.liquidity_usd as liquidityUsd
         FROM pairs p
         JOIN snapshots s ON s.pair_id = p.id
         WHERE p.coin_id = ?
           AND s.id = (SELECT s2.id FROM snapshots s2 WHERE s2.pair_id = p.id ORDER BY s2.timestamp DESC LIMIT 1)`,
      )
      .all(coin.id) as PairRow[];

    const pairPrices = rows.map((r) => ({
      pairId: r.pairId, chain: r.chain, dex: r.dex, pairAddress: r.pairAddress,
      token0Symbol: r.token0Symbol, token1Symbol: r.token1Symbol,
      feeTier: r.feeTier, price: r.price, liquidityUsd: r.liquidityUsd,
    }));

    const opps = findArbitrageOpportunities(coin.id, coin.symbol, coin.name, pairPrices, swapAmount, minSpread);

    for (const opp of opps) {
      const buyRow = rows.find((r) => r.pairAddress === opp.buyPair.pairAddress)!;
      const sellRow = rows.find((r) => r.pairAddress === opp.sellPair.pairAddress)!;
      if (buyRow && sellRow) {
        allCandidates.push({ opp, buyRow, sellRow });
      }
    }
  }

  // Verify on-chain if not skipped
  if (!skipVerify && allCandidates.length > 0) {
    const VERIFY_BATCH = 40;
    const toVerify = allCandidates
      .sort((a, b) => b.opp.spreadPct - a.opp.spreadPct)
      .slice(0, VERIFY_BATCH);

    await Promise.all(
      toVerify.map(async ({ opp, buyRow, sellRow }) => {
        // Can't verify cross-chain or non-V3 pools
        if (buyRow.chain !== sellRow.chain || buyRow.dex !== "uniswap_v3" || sellRow.dex !== "uniswap_v3") {
          opp.verifiedStatus = "unverified";
          return;
        }

        const coinAddr = findCoinAddress(buyRow);
        if (!coinAddr) {
          opp.verifiedStatus = "unverified";
          return;
        }

        const testInputs = [opp.optimalTradeSize || swapAmount, swapAmount, 10];
        for (const input of testInputs) {
          if (input <= 0) continue;
          const result = await verifyArbOnChain(buyRow, sellRow, coinAddr, input);
          if (result) {
            opp.verified = result;
            opp.verifiedStatus = result.executable && result.netAfterGas > 0 ? "real" : "phantom";
            opp.profitable = opp.verifiedStatus === "real";
            return;
          }
        }
        // Quoter reverted for all test inputs — pool is dead
        opp.verifiedStatus = "phantom";
        opp.profitable = false;
      }),
    );

    // Mark any not in the verify batch as unverified
    for (const { opp } of allCandidates.slice(VERIFY_BATCH)) {
      opp.verifiedStatus = "unverified";
    }
  }

  const opportunities = allCandidates.map(({ opp }) => opp);
  opportunities.sort((a, b) => {
    const statusOrder = { real: 0, unverified: 1, phantom: 2 };
    const sa = statusOrder[a.verifiedStatus];
    const sb = statusOrder[b.verifiedStatus];
    if (sa !== sb) return sa - sb;
    return b.spreadPct - a.spreadPct;
  });

  return NextResponse.json({
    opportunities,
    count: opportunities.length,
    verified: opportunities.filter((o) => o.verifiedStatus !== "unverified").length,
    real: opportunities.filter((o) => o.verifiedStatus === "real").length,
    phantom: opportunities.filter((o) => o.verifiedStatus === "phantom").length,
    config: { minSpread, swapAmount },
  });
}

function findCoinAddress(row: PairRow): string | null {
  const chainCfg = CHAINS.find((c) => c.id === row.chain);
  if (!chainCfg) return null;
  const quotes = new Set([
    chainCfg.wethAddress.toLowerCase(),
    chainCfg.usdcAddress.toLowerCase(),
    chainCfg.usdtAddress.toLowerCase(),
  ]);
  if (!quotes.has(row.token0.toLowerCase())) return row.token0;
  if (!quotes.has(row.token1.toLowerCase())) return row.token1;
  return null;
}
