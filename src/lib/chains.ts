import { createPublicClient, http, type PublicClient, type Address, parseAbi, formatUnits } from "viem";
import { mainnet, arbitrum, base } from "viem/chains";
import { CHAINS, type ChainConfig } from "./config";

const viemChains = { ethereum: mainnet, arbitrum, base } as const;

const clients = new Map<string, PublicClient>();

export function getClient(chainId: string): PublicClient {
  let client = clients.get(chainId);
  if (!client) {
    const cfg = CHAINS.find((c) => c.id === chainId);
    if (!cfg) throw new Error(`Unknown chain: ${chainId}`);
    const viemChain = viemChains[chainId as keyof typeof viemChains];
    client = createPublicClient({
      chain: viemChain,
      transport: http(cfg.rpcUrl, { batch: true, retryCount: 2 }),
    }) as PublicClient;
    clients.set(chainId, client);
  }
  return client;
}

// ── ABIs ────────────────────────────────────────────────────────────────────

const UNISWAP_V2_FACTORY_ABI = parseAbi([
  "function getPair(address tokenA, address tokenB) view returns (address pair)",
]);

const UNISWAP_V3_FACTORY_ABI = parseAbi([
  "function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)",
]);

const UNISWAP_V2_PAIR_ABI = parseAbi([
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
]);

const UNISWAP_V3_POOL_ABI = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() view returns (uint128)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
]);

const ERC20_ABI = parseAbi([
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function balanceOf(address) view returns (uint256)",
]);

const V3_FEE_TIERS = [500, 3000, 10000] as const;

// ── Types ───────────────────────────────────────────────────────────────────

export type PairInfo = {
  chain: string;
  dex: string;
  pairAddress: string;
  token0: string;
  token1: string;
  token0Symbol: string;
  token1Symbol: string;
  feeTier: number;
  price: number;
  liquidityUsd: number;
};

// Stored pair from DB — what we know without any RPC calls
export type StoredPair = {
  id: number;
  coin_id: string;
  chain: string;
  dex: string;
  pair_address: string;
  token0: string;
  token1: string;
  token0_symbol: string;
  token1_symbol: string;
  fee_tier: number;
  dec0: number;
  dec1: number;
};

// ── Helpers ─────────────────────────────────────────────────────────────────

async function getTokenDecimals(client: PublicClient, token: Address): Promise<number> {
  try {
    const d = await client.readContract({ address: token, abi: ERC20_ABI, functionName: "decimals" });
    return Number(d);
  } catch {
    return 18;
  }
}

async function getTokenSymbol(client: PublicClient, token: Address): Promise<string> {
  try {
    return await client.readContract({ address: token, abi: ERC20_ABI, functionName: "symbol" }) as string;
  } catch {
    return "???";
  }
}

function sqrtPriceX96ToPrice(sqrtPriceX96: bigint, dec0: number, dec1: number): number {
  const PRECISION = 10n ** 18n;
  const Q96 = 1n << 96n;
  const scaledRatio = (sqrtPriceX96 * sqrtPriceX96 * PRECISION) / (Q96 * Q96);

  const decDiff = dec0 - dec1;
  if (decDiff >= 0) {
    return Number(scaledRatio * BigInt(10 ** decDiff)) / Number(PRECISION);
  } else {
    return Number(scaledRatio) / (Number(PRECISION) * 10 ** (-decDiff));
  }
}

// ── ETH price cache (shared across all polls within a process) ──────────────

const ethPriceCache = new Map<string, { price: number; fetchedAt: number }>();
const ETH_PRICE_TTL_MS = 60_000; // 1 minute

export async function getEthPriceUsd(chainId: string): Promise<number> {
  const cached = ethPriceCache.get(chainId);
  if (cached && Date.now() - cached.fetchedAt < ETH_PRICE_TTL_MS) {
    return cached.price;
  }

  const chainCfg = CHAINS.find((c) => c.id === chainId);
  if (!chainCfg?.factoryV3) return 0;
  const client = getClient(chainId);

  try {
    const poolAddr = await client.readContract({
      address: chainCfg.factoryV3 as Address,
      abi: UNISWAP_V3_FACTORY_ABI,
      functionName: "getPool",
      args: [chainCfg.wethAddress as Address, chainCfg.usdcAddress as Address, 500],
    });
    if (poolAddr === "0x0000000000000000000000000000000000000000") return 0;

    const [slot0Data, token0Addr] = await Promise.all([
      client.readContract({ address: poolAddr, abi: UNISWAP_V3_POOL_ABI, functionName: "slot0" }),
      client.readContract({ address: poolAddr, abi: UNISWAP_V3_POOL_ABI, functionName: "token0" }),
    ]);
    const sqrtPriceX96 = (slot0Data as unknown as [bigint])[0];
    if (sqrtPriceX96 === 0n) return 0;

    const wethIsToken0 = (token0Addr as string).toLowerCase() === chainCfg.wethAddress.toLowerCase();
    const dec0 = wethIsToken0 ? 18 : 6;
    const dec1 = wethIsToken0 ? 6 : 18;
    const t0InT1 = sqrtPriceX96ToPrice(sqrtPriceX96, dec0, dec1);
    const ethPrice = wethIsToken0 ? t0InT1 : 1 / t0InT1;

    console.log(`[chains] ETH price on ${chainId}: $${ethPrice.toFixed(2)}`);
    ethPriceCache.set(chainId, { price: ethPrice, fetchedAt: Date.now() });
    return ethPrice;
  } catch (e) {
    console.error(`[chains] Failed to get ETH price on ${chainId}:`, e);
    return cached?.price ?? 0;
  }
}

// ── Fast price read: direct RPC reads on known pairs (no discovery) ─────────

export type PriceResult = {
  pairId: number;
  price: number;
  liquidityUsd: number;
};

/**
 * Read price from a known V2 pair. 1 RPC call (getReserves, batched).
 */
async function readV2Price(
  client: PublicClient,
  pairAddress: Address,
  coinAddress: string,
  dec0: number,
  dec1: number,
  token0: string,
): Promise<{ price: number; quoteReserve: number } | null> {
  try {
    const reserves = await client.readContract({
      address: pairAddress,
      abi: UNISWAP_V2_PAIR_ABI,
      functionName: "getReserves",
    });
    const [reserve0, reserve1] = reserves as [bigint, bigint, number];
    const r0 = Number(formatUnits(reserve0, dec0));
    const r1 = Number(formatUnits(reserve1, dec1));
    if (r0 === 0 || r1 === 0) return null;

    const coinIsToken0 = token0.toLowerCase() === coinAddress.toLowerCase();
    const price = coinIsToken0 ? r1 / r0 : r0 / r1;
    const quoteReserve = coinIsToken0 ? r1 : r0;
    return { price, quoteReserve };
  } catch {
    return null;
  }
}

/**
 * Read price from a known V3 pool. 1 RPC call (slot0, batched).
 */
async function readV3Price(
  client: PublicClient,
  poolAddress: Address,
  coinAddress: string,
  dec0: number,
  dec1: number,
  token0: string,
): Promise<{ price: number } | null> {
  try {
    const [slot0Data, inRangeLiquidity] = await Promise.all([
      client.readContract({
        address: poolAddress,
        abi: UNISWAP_V3_POOL_ABI,
        functionName: "slot0",
      }),
      client.readContract({
        address: poolAddress,
        abi: UNISWAP_V3_POOL_ABI,
        functionName: "liquidity",
      }),
    ]);
    const sqrtPriceX96 = (slot0Data as unknown as [bigint])[0];
    if (sqrtPriceX96 === 0n) return null;
    if ((inRangeLiquidity as bigint) === 0n) return null;

    const coinIsToken0 = token0.toLowerCase() === coinAddress.toLowerCase();
    const token0PriceInToken1 = sqrtPriceX96ToPrice(sqrtPriceX96, dec0, dec1);
    const price = coinIsToken0 ? token0PriceInToken1 : 1 / token0PriceInToken1;
    return { price };
  } catch {
    return null;
  }
}

/**
 * Read liquidity for a V3 pool: actual token balances in the contract.
 * 2 RPC calls (balanceOf x2, batched).
 */
async function readV3Liquidity(
  client: PublicClient,
  poolAddress: Address,
  token0Addr: Address,
  token1Addr: Address,
  dec0: number,
  dec1: number,
  quoteAddr: string,
): Promise<number> {
  try {
    const [bal0Raw, bal1Raw] = await Promise.all([
      client.readContract({ address: token0Addr, abi: ERC20_ABI, functionName: "balanceOf", args: [poolAddress] }),
      client.readContract({ address: token1Addr, abi: ERC20_ABI, functionName: "balanceOf", args: [poolAddress] }),
    ]);
    const bal0 = Number(formatUnits(bal0Raw as bigint, dec0));
    const bal1 = Number(formatUnits(bal1Raw as bigint, dec1));
    const quoteIsToken0 = token0Addr.toLowerCase() === quoteAddr.toLowerCase();
    const quoteBal = quoteIsToken0 ? bal0 : bal1;
    return quoteBal * 2;
  } catch {
    return 0;
  }
}

/**
 * Determine which token in a pair is the quote token for a given chain.
 */
function getQuoteAddress(pair: StoredPair): { quoteAddr: string; isWethQuote: boolean; isStableQuote: boolean } | null {
  const chainCfg = CHAINS.find((c) => c.id === pair.chain);
  if (!chainCfg) return null;

  const weth = chainCfg.wethAddress.toLowerCase();
  const usdc = chainCfg.usdcAddress.toLowerCase();
  const usdt = chainCfg.usdtAddress.toLowerCase();

  const t0 = pair.token0.toLowerCase();
  const t1 = pair.token1.toLowerCase();

  for (const addr of [t0, t1]) {
    if (addr === usdc || addr === usdt) return { quoteAddr: addr, isWethQuote: false, isStableQuote: true };
  }
  for (const addr of [t0, t1]) {
    if (addr === weth) return { quoteAddr: addr, isWethQuote: true, isStableQuote: false };
  }
  return null;
}

/**
 * Fast poll: read only price for all pairs. Minimal RPC calls.
 * Uses batched multicall — one getReserves per V2, one slot0 per V3.
 */
export async function readPrices(
  pairs: StoredPair[],
): Promise<PriceResult[]> {
  const results: PriceResult[] = [];
  const byChain = new Map<string, StoredPair[]>();
  for (const p of pairs) {
    const arr = byChain.get(p.chain) || [];
    arr.push(p);
    byChain.set(p.chain, arr);
  }

  for (const [chainId, chainPairs] of byChain) {
    const client = getClient(chainId);
    const quoteInfo = getQuoteAddress(chainPairs[0]);
    const needsEthConversion = quoteInfo?.isWethQuote ?? false;
    let ethPrice = 1;
    if (needsEthConversion) {
      ethPrice = await getEthPriceUsd(chainId);
      if (ethPrice <= 0) ethPrice = 1;
    }

    // Pre-fetch ETH price once for this chain if any WETH pairs exist
    const wethChainPairs = chainPairs.filter((p) => {
      const q = getQuoteAddress(p);
      return q?.isWethQuote;
    });
    if (wethChainPairs.length > 0 && ethPrice === 1) {
      const ep = await getEthPriceUsd(chainId);
      if (ep > 0) ethPrice = ep;
    }

    const pricePromises = chainPairs.map(async (pair) => {
      const coinAddr = getCoinAddress(pair);
      if (!coinAddr) return;

      const qi = getQuoteAddress(pair);
      let priceInQuote: number | null = null;
      let quoteReserve = 0;

      if (pair.dex === "uniswap_v2") {
        const r = await readV2Price(
          client, pair.pair_address as Address, coinAddr, pair.dec0, pair.dec1, pair.token0,
        );
        if (r) {
          priceInQuote = r.price;
          quoteReserve = r.quoteReserve;
        }
      } else {
        const r = await readV3Price(
          client, pair.pair_address as Address, coinAddr, pair.dec0, pair.dec1, pair.token0,
        );
        if (r) priceInQuote = r.price;
      }

      if (priceInQuote == null) return;

      let priceUsd = priceInQuote;
      let liquidityUsd = pair.dex === "uniswap_v2" ? quoteReserve * 2 : 0;

      if (qi?.isWethQuote && ethPrice > 1) {
        priceUsd = priceInQuote * ethPrice;
        liquidityUsd = liquidityUsd * ethPrice;
      }

      results.push({ pairId: pair.id, price: priceUsd, liquidityUsd });
    });

    await Promise.all(pricePromises);
  }

  return results;
}

/**
 * Full poll: read price + liquidity (balanceOf for V3). Used every ~10 min.
 */
export async function readPricesAndLiquidity(
  pairs: StoredPair[],
): Promise<PriceResult[]> {
  const results: PriceResult[] = [];
  const byChain = new Map<string, StoredPair[]>();
  for (const p of pairs) {
    const arr = byChain.get(p.chain) || [];
    arr.push(p);
    byChain.set(p.chain, arr);
  }

  for (const [chainId, chainPairs] of byChain) {
    const client = getClient(chainId);
    const ethPrice = await getEthPriceUsd(chainId);

    const pricePromises = chainPairs.map(async (pair) => {
      const coinAddr = getCoinAddress(pair);
      if (!coinAddr) return;

      const qi = getQuoteAddress(pair);
      let priceInQuote: number | null = null;
      let liquidityUsd = 0;

      if (pair.dex === "uniswap_v2") {
        const r = await readV2Price(
          client, pair.pair_address as Address, coinAddr, pair.dec0, pair.dec1, pair.token0,
        );
        if (r) {
          priceInQuote = r.price;
          liquidityUsd = r.quoteReserve * 2;
        }
      } else {
        const r = await readV3Price(
          client, pair.pair_address as Address, coinAddr, pair.dec0, pair.dec1, pair.token0,
        );
        if (r) priceInQuote = r.price;

        const liq = await readV3Liquidity(
          client, pair.pair_address as Address,
          pair.token0 as Address, pair.token1 as Address,
          pair.dec0, pair.dec1,
          qi?.quoteAddr ?? pair.token1.toLowerCase(),
        );
        liquidityUsd = liq;
      }

      if (priceInQuote == null) return;

      if (qi?.isWethQuote && ethPrice > 0) {
        priceInQuote *= ethPrice;
        liquidityUsd *= ethPrice;
      }

      results.push({ pairId: pair.id, price: priceInQuote, liquidityUsd });
    });

    await Promise.all(pricePromises);
  }

  return results;
}

/**
 * Extract the coin's contract address from a pair (the non-quote side).
 */
function getCoinAddress(pair: StoredPair): string | null {
  const chainCfg = CHAINS.find((c) => c.id === pair.chain);
  if (!chainCfg) return null;
  const quotes = new Set([
    chainCfg.wethAddress.toLowerCase(),
    chainCfg.usdcAddress.toLowerCase(),
    chainCfg.usdtAddress.toLowerCase(),
  ]);
  const t0 = pair.token0.toLowerCase();
  const t1 = pair.token1.toLowerCase();
  if (!quotes.has(t0)) return t0;
  if (!quotes.has(t1)) return t1;
  return null;
}

// ── Pair discovery (used only during initial sync) ──────────────────────────

export async function findV2Pairs(
  chainCfg: ChainConfig,
  tokenAddress: Address,
): Promise<PairInfo[]> {
  if (!chainCfg.factoryV2) return [];
  const client = getClient(chainCfg.id);
  const quoteTokens = [chainCfg.wethAddress, chainCfg.usdcAddress, chainCfg.usdtAddress] as Address[];
  const results: PairInfo[] = [];

  for (const quote of quoteTokens) {
    if (tokenAddress.toLowerCase() === quote.toLowerCase()) continue;
    try {
      const pairAddr = await client.readContract({
        address: chainCfg.factoryV2 as Address,
        abi: UNISWAP_V2_FACTORY_ABI,
        functionName: "getPair",
        args: [tokenAddress, quote],
      });
      if (pairAddr === "0x0000000000000000000000000000000000000000") continue;

      const [reserves, token0Addr] = await Promise.all([
        client.readContract({ address: pairAddr, abi: UNISWAP_V2_PAIR_ABI, functionName: "getReserves" }),
        client.readContract({ address: pairAddr, abi: UNISWAP_V2_PAIR_ABI, functionName: "token0" }),
      ]);

      const [reserve0, reserve1] = reserves as [bigint, bigint, number];
      const isToken0 = tokenAddress.toLowerCase() === (token0Addr as string).toLowerCase();
      const token1Addr = isToken0 ? quote : tokenAddress;

      const [decToken0, decToken1, symToken0, symToken1] = await Promise.all([
        getTokenDecimals(client, token0Addr as Address),
        getTokenDecimals(client, token1Addr),
        getTokenSymbol(client, token0Addr as Address),
        getTokenSymbol(client, token1Addr),
      ]);

      const r0 = Number(formatUnits(reserve0, decToken0));
      const r1 = Number(formatUnits(reserve1, decToken1));
      if (r0 === 0 || r1 === 0) continue;

      const price = isToken0 ? r1 / r0 : r0 / r1;
      const quoteReserve = isToken0 ? r1 : r0;

      results.push({
        chain: chainCfg.id,
        dex: "uniswap_v2",
        pairAddress: pairAddr,
        token0: isToken0 ? tokenAddress : quote,
        token1: isToken0 ? quote : tokenAddress,
        token0Symbol: symToken0,
        token1Symbol: symToken1,
        feeTier: 3000,
        price,
        liquidityUsd: quoteReserve * 2,
      });
    } catch {
      continue;
    }
  }
  return results;
}

export async function findV3Pairs(
  chainCfg: ChainConfig,
  tokenAddress: Address,
): Promise<PairInfo[]> {
  if (!chainCfg.factoryV3) return [];
  const client = getClient(chainCfg.id);
  const quoteTokens = [chainCfg.wethAddress, chainCfg.usdcAddress, chainCfg.usdtAddress] as Address[];
  const results: PairInfo[] = [];

  for (const quote of quoteTokens) {
    if (tokenAddress.toLowerCase() === quote.toLowerCase()) continue;
    for (const fee of V3_FEE_TIERS) {
      try {
        const poolAddr = await client.readContract({
          address: chainCfg.factoryV3 as Address,
          abi: UNISWAP_V3_FACTORY_ABI,
          functionName: "getPool",
          args: [tokenAddress, quote, fee],
        });
        if (poolAddr === "0x0000000000000000000000000000000000000000") continue;

        const [slot0Data, token0Addr, inRangeLiquidity] = await Promise.all([
          client.readContract({ address: poolAddr, abi: UNISWAP_V3_POOL_ABI, functionName: "slot0" }),
          client.readContract({ address: poolAddr, abi: UNISWAP_V3_POOL_ABI, functionName: "token0" }),
          client.readContract({ address: poolAddr, abi: UNISWAP_V3_POOL_ABI, functionName: "liquidity" }),
        ]);
        const sqrtPriceX96 = (slot0Data as unknown as [bigint])[0];
        if (sqrtPriceX96 === 0n) continue;
        if ((inRangeLiquidity as bigint) === 0n) continue;

        const isToken0 = tokenAddress.toLowerCase() === (token0Addr as string).toLowerCase();
        const token1Addr = isToken0 ? quote : tokenAddress;

        const [dec0, dec1, sym0, sym1] = await Promise.all([
          getTokenDecimals(client, token0Addr as Address),
          getTokenDecimals(client, token1Addr),
          getTokenSymbol(client, token0Addr as Address),
          getTokenSymbol(client, token1Addr),
        ]);

        const token0PriceInToken1 = sqrtPriceX96ToPrice(sqrtPriceX96, dec0, dec1);
        const price = isToken0 ? token0PriceInToken1 : 1 / token0PriceInToken1;

        // Liquidity from actual pool balances
        const [bal0Raw, bal1Raw] = await Promise.all([
          client.readContract({ address: token0Addr as Address, abi: ERC20_ABI, functionName: "balanceOf", args: [poolAddr] }),
          client.readContract({ address: token1Addr, abi: ERC20_ABI, functionName: "balanceOf", args: [poolAddr] }),
        ]);
        const bal0 = Number(formatUnits(bal0Raw as bigint, dec0));
        const bal1 = Number(formatUnits(bal1Raw as bigint, dec1));
        const quoteBal = isToken0 ? bal1 : bal0;

        results.push({
          chain: chainCfg.id,
          dex: "uniswap_v3",
          pairAddress: poolAddr,
          token0: (token0Addr as string),
          token1: token1Addr,
          token0Symbol: sym0,
          token1Symbol: sym1,
          feeTier: fee,
          price,
          liquidityUsd: quoteBal * 2,
        });
      } catch {
        continue;
      }
    }
  }
  return results;
}

export async function findAllPairs(
  tokenAddress: Address,
  chainIds?: string[],
): Promise<PairInfo[]> {
  const chains = chainIds
    ? CHAINS.filter((c) => chainIds.includes(c.id))
    : CHAINS;

  const allResults = await Promise.all(
    chains.flatMap((cfg) => [findV2Pairs(cfg, tokenAddress), findV3Pairs(cfg, tokenAddress)]),
  );

  const flat = allResults.flat();

  // Convert WETH-denominated prices AND liquidity to USD
  for (const chain of chains) {
    const wethAddr = chain.wethAddress.toLowerCase();
    const wethPairs = flat.filter(
      (p) =>
        p.chain === chain.id &&
        (p.token0.toLowerCase() === wethAddr || p.token1.toLowerCase() === wethAddr),
    );
    if (wethPairs.length > 0) {
      const ethPrice = await getEthPriceUsd(chain.id);
      if (ethPrice > 0) {
        for (const p of wethPairs) {
          p.price *= ethPrice;
          p.liquidityUsd *= ethPrice;
          if (p.token0.toLowerCase() === wethAddr) p.token0Symbol = `${p.token0Symbol}→USD`;
          if (p.token1.toLowerCase() === wethAddr) p.token1Symbol = `${p.token1Symbol}→USD`;
        }
      }
    }
  }

  return flat;
}

export async function getBlockNumber(chainId: string): Promise<bigint> {
  const client = getClient(chainId);
  return client.getBlockNumber();
}

// ── Quoter V2: on-chain swap simulation ─────────────────────────────────────

const QUOTER_ABI = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) external returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

export type QuoterResult = {
  amountOut: bigint;
  gasEstimate: number;
};

/**
 * Call Uniswap V3 Quoter V2 to get a real executable quote for a swap.
 * Returns null if the quote reverts (pool dead / no liquidity at tick).
 */
export async function quoteV3Swap(
  chainId: string,
  tokenIn: Address,
  tokenOut: Address,
  fee: number,
  amountIn: bigint,
): Promise<QuoterResult | null> {
  const cfg = CHAINS.find((c) => c.id === chainId);
  if (!cfg?.quoterV2) return null;

  const client = getClient(chainId);
  try {
    const result = await client.simulateContract({
      address: cfg.quoterV2 as Address,
      abi: QUOTER_ABI,
      functionName: "quoteExactInputSingle",
      args: [{ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n }],
    });
    const [amountOut, , , gasEstimate] = result.result;
    return { amountOut, gasEstimate: Number(gasEstimate) };
  } catch {
    return null;
  }
}

/**
 * Verify an arbitrage opportunity on-chain.
 *
 * Given a buy pair and sell pair for the same coin:
 * 1. Quote: inputUsd worth of quoteToken → coin on the buy pool
 * 2. Quote: those coins → quoteToken on the sell pool
 * 3. Return the real USD out and net profit
 *
 * Returns null if either leg reverts.
 */
export type ArbVerification = {
  inputUsd: number;
  coinReceived: number;
  outputUsd: number;
  netProfit: number;
  gasCostUsd: number;
  netAfterGas: number;
  executable: boolean;
};

export async function verifyArbOnChain(
  buyPair: { chain: string; pairAddress: string; token0: string; token1: string; dec0: number; dec1: number; feeTier: number; dex: string },
  sellPair: { chain: string; pairAddress: string; token0: string; token1: string; dec0: number; dec1: number; feeTier: number; dex: string },
  coinAddress: string,
  inputUsd: number,
): Promise<ArbVerification | null> {
  // Only works for V3 pools (V2 doesn't have a quoter)
  if (buyPair.dex !== "uniswap_v3" || sellPair.dex !== "uniswap_v3") return null;
  // Only same-chain for now
  if (buyPair.chain !== sellPair.chain) return null;

  const chainId = buyPair.chain;
  const cfg = CHAINS.find((c) => c.id === chainId);
  if (!cfg) return null;

  const coinLower = coinAddress.toLowerCase();

  // Figure out the quote token for each pair
  const buyQuoteAddr = buyPair.token0.toLowerCase() === coinLower ? buyPair.token1 : buyPair.token0;
  const sellQuoteAddr = sellPair.token0.toLowerCase() === coinLower ? sellPair.token1 : sellPair.token0;
  const buyQuoteDec = buyPair.token0.toLowerCase() === coinLower ? buyPair.dec1 : buyPair.dec0;
  const coinDecBuy = buyPair.token0.toLowerCase() === coinLower ? buyPair.dec0 : buyPair.dec1;
  const sellQuoteDec = sellPair.token0.toLowerCase() === coinLower ? sellPair.dec1 : sellPair.dec0;

  const buyQuoteIsWeth = buyQuoteAddr.toLowerCase() === cfg.wethAddress.toLowerCase();
  const sellQuoteIsWeth = sellQuoteAddr.toLowerCase() === cfg.wethAddress.toLowerCase();

  let ethPrice = 1;
  if (buyQuoteIsWeth || sellQuoteIsWeth) {
    ethPrice = await getEthPriceUsd(chainId);
    if (ethPrice <= 0) return null;
  }

  // Convert USD input to the buy pair's quote token amount
  const inputInQuote = buyQuoteIsWeth ? inputUsd / ethPrice : inputUsd;
  const inputRaw = BigInt(Math.floor(inputInQuote * 10 ** buyQuoteDec));
  if (inputRaw <= 0n) return null;

  // Leg 1: buy coin
  const buyResult = await quoteV3Swap(
    chainId,
    buyQuoteAddr as Address,
    coinAddress as Address,
    buyPair.feeTier,
    inputRaw,
  );
  if (!buyResult || buyResult.amountOut === 0n) return null;

  const coinReceived = Number(formatUnits(buyResult.amountOut, coinDecBuy));

  // Leg 2: sell coin
  const sellResult = await quoteV3Swap(
    chainId,
    coinAddress as Address,
    sellQuoteAddr as Address,
    sellPair.feeTier,
    buyResult.amountOut,
  );
  if (!sellResult) return null;

  const outputInQuote = Number(formatUnits(sellResult.amountOut, sellQuoteDec));
  const outputUsd = sellQuoteIsWeth ? outputInQuote * ethPrice : outputInQuote;

  const netProfit = outputUsd - inputUsd;
  const gasCostUsd = cfg.gasSwapUsd * 2;
  const netAfterGas = netProfit - gasCostUsd;

  return {
    inputUsd,
    coinReceived,
    outputUsd,
    netProfit,
    gasCostUsd,
    netAfterGas,
    executable: outputUsd > 0.001,
  };
}
