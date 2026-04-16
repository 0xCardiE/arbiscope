export type PairPrice = {
  pairId: number;
  chain: string;
  dex: string;
  pairAddress: string;
  token0Symbol: string;
  token1Symbol: string;
  feeTier: number;
  price: number;
  liquidityUsd: number;
};

export type ArbProfitBreakdown = {
  inputUsd: number;
  tokensReceived: number;
  usdOut: number;
  netProfit: number;
  buyFeePct: number;
  sellFeePct: number;
  totalFeeCost: number;
  buyPriceImpactPct: number;
  sellPriceImpactPct: number;
  effectiveBuyPrice: number;
  effectiveSellPrice: number;
};

export type OnChainVerification = {
  inputUsd: number;
  coinReceived: number;
  outputUsd: number;
  netProfit: number;
  gasCostUsd: number;
  netAfterGas: number;
  executable: boolean;
};

export type ArbitrageOpportunity = {
  coinId: string;
  coinSymbol: string;
  coinName: string;
  buyPair: PairPrice;
  sellPair: PairPrice;
  spreadPct: number;
  estimatedProfit: number;
  swapAmount: number;
  breakdown: ArbProfitBreakdown;
  optimalTradeSize: number;
  optimalProfit: number;
  profitable: boolean;
  verified?: OnChainVerification;
  verifiedStatus: "real" | "phantom" | "unverified";
};

/**
 * Constant-product AMM profit model for a single arbitrage trade.
 *
 * For a pool with TVL = L, reserves are ~L/2 on each side.
 * Buy: spend S USD → get tokens. Fee taken from input.
 *   effectiveInput = S × (1 - feeBuy)
 *   tokens = effectiveInput / (P_buy × (1 + 2×effectiveInput / L_buy))
 * Sell: sell tokens → get USD. Fee taken from input (tokens).
 *   effectiveTokens = tokens × (1 - feeSell)
 *   usdOut = effectiveTokens × P_sell / (1 + 2×effectiveTokens×P_sell / L_sell)
 * Profit = usdOut - S
 */
export function estimateArbProfit(
  buyPrice: number,
  buyLiquidity: number,
  buyFeeTier: number,
  sellPrice: number,
  sellLiquidity: number,
  sellFeeTier: number,
  inputUsd: number,
): ArbProfitBreakdown {
  const buyFeePct = buyFeeTier / 1_000_000;
  const sellFeePct = sellFeeTier / 1_000_000;

  const effectiveInput = inputUsd * (1 - buyFeePct);

  // Guard: if liquidity is tiny, cap price impact denominator
  const buyReserveUsd = Math.max(buyLiquidity / 2, 1);
  const tokensReceived =
    effectiveInput / (buyPrice * (1 + effectiveInput / buyReserveUsd));

  const effectiveBuyPrice = effectiveInput > 0
    ? inputUsd / tokensReceived
    : buyPrice;
  const buyPriceImpactPct = ((effectiveBuyPrice / buyPrice) - 1) * 100;

  const effectiveTokens = tokensReceived * (1 - sellFeePct);

  const sellReserveUsd = Math.max(sellLiquidity / 2, 1);
  const tokenValueAtSpot = effectiveTokens * sellPrice;
  const usdOut =
    tokenValueAtSpot / (1 + tokenValueAtSpot / sellReserveUsd);

  const effectiveSellPrice = effectiveTokens > 0
    ? usdOut / effectiveTokens
    : sellPrice;
  const sellPriceImpactPct = (1 - effectiveSellPrice / sellPrice) * 100;

  const totalFeeCost = inputUsd * buyFeePct + usdOut * (sellFeePct / (1 - sellFeePct));

  return {
    inputUsd,
    tokensReceived,
    usdOut,
    netProfit: usdOut - inputUsd,
    buyFeePct: buyFeePct * 100,
    sellFeePct: sellFeePct * 100,
    totalFeeCost,
    buyPriceImpactPct,
    sellPriceImpactPct,
    effectiveBuyPrice,
    effectiveSellPrice,
  };
}

/**
 * Binary search for the trade size that maximizes net profit.
 * Returns { optimalSize, maxProfit }.
 */
export function findOptimalTradeSize(
  buyPrice: number,
  buyLiquidity: number,
  buyFeeTier: number,
  sellPrice: number,
  sellLiquidity: number,
  sellFeeTier: number,
): { optimalSize: number; maxProfit: number } {
  const maxTrade = Math.min(buyLiquidity, sellLiquidity) * 0.5;
  if (maxTrade <= 0) return { optimalSize: 0, maxProfit: 0 };

  const profitAt = (s: number) =>
    estimateArbProfit(buyPrice, buyLiquidity, buyFeeTier, sellPrice, sellLiquidity, sellFeeTier, s).netProfit;

  // Quick check: if even $1 isn't profitable, bail
  if (profitAt(1) <= 0) return { optimalSize: 0, maxProfit: 0 };

  // Golden-section search for the maximum
  const phi = (1 + Math.sqrt(5)) / 2;
  const resphi = 2 - phi;
  let a = 1;
  let b = maxTrade;
  let x1 = a + resphi * (b - a);
  let x2 = b - resphi * (b - a);
  let f1 = profitAt(x1);
  let f2 = profitAt(x2);

  for (let iter = 0; iter < 80; iter++) {
    if (f1 < f2) {
      a = x1;
      x1 = x2;
      f1 = f2;
      x2 = b - resphi * (b - a);
      f2 = profitAt(x2);
    } else {
      b = x2;
      x2 = x1;
      f2 = f1;
      x1 = a + resphi * (b - a);
      f1 = profitAt(x1);
    }
    if (b - a < 0.01) break;
  }

  const optimalSize = (a + b) / 2;
  const maxProfit = profitAt(optimalSize);

  return {
    optimalSize: maxProfit > 0 ? optimalSize : 0,
    maxProfit: Math.max(maxProfit, 0),
  };
}

export function findArbitrageOpportunities(
  coinId: string,
  coinSymbol: string,
  coinName: string,
  pairs: PairPrice[],
  swapAmount: number,
  maxSlippagePct: number,
): ArbitrageOpportunity[] {
  const validPairs = pairs.filter((p) => p.price > 0.000001);
  if (validPairs.length < 2) return [];

  const sorted = [...validPairs].sort((a, b) => a.price - b.price);
  const median = sorted[Math.floor(sorted.length / 2)].price;
  const filtered = validPairs.filter(
    (p) => p.price >= median * 0.5 && p.price <= median * 2,
  );
  if (filtered.length < 2) return [];

  const opportunities: ArbitrageOpportunity[] = [];

  for (let i = 0; i < filtered.length; i++) {
    for (let j = i + 1; j < filtered.length; j++) {
      const a = filtered[i];
      const b = filtered[j];

      if (a.price <= 0 || b.price <= 0) continue;

      const [low, high] = a.price < b.price ? [a, b] : [b, a];
      const spreadPct = ((high.price - low.price) / low.price) * 100;

      if (spreadPct <= maxSlippagePct) continue;

      const breakdown = estimateArbProfit(
        low.price, low.liquidityUsd, low.feeTier,
        high.price, high.liquidityUsd, high.feeTier,
        swapAmount,
      );

      const { optimalSize, maxProfit } = findOptimalTradeSize(
        low.price, low.liquidityUsd, low.feeTier,
        high.price, high.liquidityUsd, high.feeTier,
      );

      opportunities.push({
        coinId,
        coinSymbol,
        coinName,
        buyPair: low,
        sellPair: high,
        spreadPct,
        estimatedProfit: breakdown.netProfit,
        swapAmount,
        breakdown,
        optimalTradeSize: optimalSize,
        optimalProfit: maxProfit,
        profitable: maxProfit > 0,
        verifiedStatus: "unverified",
      });
    }
  }

  return opportunities.sort((a, b) => b.optimalProfit - a.optimalProfit);
}
