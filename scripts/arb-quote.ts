/**
 * On-chain arbitrage quote tool.
 * 
 * Reads real pool state and gets executable quotes from the Uniswap V3 
 * Quoter V2 contract, bypassing the Auto Router.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/arb-quote.ts <buy_pool> <sell_pool> [amounts...]
 *
 * Examples:
 *   npx tsx --env-file=.env scripts/arb-quote.ts 0xAE614a7a...78E 0xb66776...33B
 *   npx tsx --env-file=.env scripts/arb-quote.ts 0xAE614a7a...78E 0xb66776...33B 5 10 50 100
 *
 * The script auto-detects tokens, decimals, and quote direction.
 * Both pools must share a common token (the one being arbed).
 */

import { createPublicClient, http, parseAbi, formatUnits, type Address } from "viem";
import { mainnet, arbitrum, base } from "viem/chains";

// ── Config ──────────────────────────────────────────────────────────────────

const CHAIN_CONFIGS: Record<string, { chain: typeof mainnet; rpcEnv: string; fallback: string; quoter: Address; ethUsdcPool: Address }> = {
  ethereum: {
    chain: mainnet,
    rpcEnv: "PRIVATE_RPC_MAINNET",
    fallback: "https://eth.llamarpc.com",
    quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
    ethUsdcPool: "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640",
  },
  arbitrum: {
    chain: arbitrum,
    rpcEnv: "PRIVATE_RPC_ARBITRUM",
    fallback: "https://arb1.arbitrum.io/rpc",
    quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
    ethUsdcPool: "0xC6962004f452bE9203591991D15f6b388e09E8D0",
  },
  base: {
    chain: base,
    rpcEnv: "PRIVATE_RPC_BASE",
    fallback: "https://mainnet.base.org",
    quoter: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
    ethUsdcPool: "0xd0b53D9277642d899DF5C87A3966A349A798F224",
  },
};

const STABLES = new Set([
  "0xdac17f958d2ee523a2206206994597c13d831ec7", // USDT
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", // USDC
  "0x6b175474e89094c44da98b954eedeac495271d0f", // DAI
  "0xaf88d065e77c8cc2239327c5edb3a432268e5831", // USDC (Arb)
  "0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9", // USDT (Arb)
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", // USDC (Base)
]);

const WETH_ADDRS = new Set([
  "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", // ETH mainnet
  "0x82af49447d8a07e3bd95bd0d56f35241523fbab1", // Arbitrum
  "0x4200000000000000000000000000000000000006", // Base
]);

// ── ABIs ────────────────────────────────────────────────────────────────────

const POOL_ABI = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() view returns (uint128)",
]);

const ERC20_ABI = parseAbi([
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function balanceOf(address) view returns (uint256)",
]);

const QUOTER_ABI = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) external returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

// ── Types ───────────────────────────────────────────────────────────────────

type PoolInfo = {
  address: Address;
  token0: Address;
  token1: Address;
  sym0: string;
  sym1: string;
  dec0: number;
  dec1: number;
  fee: number;
  tick: number;
  liquidity: bigint;
  bal0: string;
  bal1: string;
  bal0Num: number;
  bal1Num: number;
};

// ── Helpers ─────────────────────────────────────────────────────────────────

function isStable(addr: string): boolean {
  return STABLES.has(addr.toLowerCase());
}

function isWeth(addr: string): boolean {
  return WETH_ADDRS.has(addr.toLowerCase());
}

function isQuoteToken(addr: string): boolean {
  return isStable(addr) || isWeth(addr);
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

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.log("Usage: npx tsx --env-file=.env scripts/arb-quote.ts <buy_pool> <sell_pool> [amounts...]");
    console.log("  buy_pool:  address of the pool to buy from (cheaper price)");
    console.log("  sell_pool: address of the pool to sell into (higher price)");
    console.log("  amounts:   USD amounts to test (default: 1 5 10 25 50 100 200 500)");
    process.exit(1);
  }

  const buyPoolAddr = args[0] as Address;
  const sellPoolAddr = args[1] as Address;
  const testAmounts = args.length > 2 ? args.slice(2).map(Number) : [1, 5, 10, 25, 50, 100, 200, 500];

  // Default to ethereum; could be extended with a --chain flag
  const chainId = "ethereum";
  const cfg = CHAIN_CONFIGS[chainId];
  const rpcUrl = process.env[cfg.rpcEnv]?.replace(/"/g, "").trim() || cfg.fallback;

  const client = createPublicClient({
    chain: cfg.chain,
    transport: http(rpcUrl, { retryCount: 2, batch: true }),
  });

  // ── Read pool state ───────────────────────────────────────────────────

  async function readPool(addr: Address): Promise<PoolInfo> {
    const [token0, token1, fee, slot0, liq] = await Promise.all([
      client.readContract({ address: addr, abi: POOL_ABI, functionName: "token0" }),
      client.readContract({ address: addr, abi: POOL_ABI, functionName: "token1" }),
      client.readContract({ address: addr, abi: POOL_ABI, functionName: "fee" }),
      client.readContract({ address: addr, abi: POOL_ABI, functionName: "slot0" }),
      client.readContract({ address: addr, abi: POOL_ABI, functionName: "liquidity" }),
    ]);
    const [sym0, sym1, dec0, dec1, bal0Raw, bal1Raw] = await Promise.all([
      client.readContract({ address: token0, abi: ERC20_ABI, functionName: "symbol" }),
      client.readContract({ address: token1, abi: ERC20_ABI, functionName: "symbol" }),
      client.readContract({ address: token0, abi: ERC20_ABI, functionName: "decimals" }),
      client.readContract({ address: token1, abi: ERC20_ABI, functionName: "decimals" }),
      client.readContract({ address: token0, abi: ERC20_ABI, functionName: "balanceOf", args: [addr] }),
      client.readContract({ address: token1, abi: ERC20_ABI, functionName: "balanceOf", args: [addr] }),
    ]);
    const d0 = Number(dec0), d1 = Number(dec1);
    const b0 = formatUnits(bal0Raw, d0), b1 = formatUnits(bal1Raw, d1);
    return {
      address: addr, token0, token1, sym0, sym1,
      dec0: d0, dec1: d1, fee: Number(fee),
      tick: Number((slot0 as unknown as [bigint, number])[1]),
      liquidity: liq as bigint,
      bal0: b0, bal1: b1,
      bal0Num: Number(b0), bal1Num: Number(b1),
    };
  }

  async function getEthPrice(): Promise<number> {
    const slot0 = await client.readContract({
      address: cfg.ethUsdcPool,
      abi: POOL_ABI,
      functionName: "slot0",
    });
    const token0 = await client.readContract({
      address: cfg.ethUsdcPool,
      abi: POOL_ABI,
      functionName: "token0",
    });
    const sqrtPriceX96 = (slot0 as unknown as [bigint])[0];
    const t0IsStable = isStable(token0 as string);
    const dec0 = t0IsStable ? 6 : 18;
    const dec1 = t0IsStable ? 18 : 6;
    const ratio = sqrtPriceX96ToPrice(sqrtPriceX96, dec0, dec1);
    return t0IsStable ? 1 / ratio : ratio;
  }

  async function quote(tokenIn: Address, tokenOut: Address, fee: number, amountIn: bigint) {
    try {
      const result = await client.simulateContract({
        address: cfg.quoter,
        abi: QUOTER_ABI,
        functionName: "quoteExactInputSingle",
        args: [{ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n }],
      });
      return result.result;
    } catch {
      return null;
    }
  }

  // ── Read both pools ───────────────────────────────────────────────────

  console.log("Reading pool state...\n");
  const [buyPool, sellPool, ethPrice] = await Promise.all([
    readPool(buyPoolAddr),
    readPool(sellPoolAddr),
    getEthPrice(),
  ]);

  console.log(`ETH price: $${ethPrice.toFixed(2)}\n`);

  function printPool(label: string, p: PoolInfo) {
    const alive = p.liquidity > 0n;
    console.log(`${label}: ${p.sym0}/${p.sym1} (fee ${p.fee / 10000}%)`);
    console.log(`  Address:    ${p.address}`);
    console.log(`  Balances:   ${Number(p.bal0).toLocaleString()} ${p.sym0} / ${Number(p.bal1).toLocaleString()} ${p.sym1}`);
    console.log(`  Tick:       ${p.tick}`);
    console.log(`  In-range:   ${p.liquidity.toString()}  ${alive ? "ALIVE" : "DEAD — NO LIQUIDITY"}`);

    const price = sqrtPriceToSpotPrice(p);
    if (price) console.log(`  Spot price: ${price.label}`);
    console.log();
  }

  function sqrtPriceToSpotPrice(p: PoolInfo) {
    // Figure out which token is the "coin" vs the "quote"
    const t0q = isQuoteToken(p.token0);
    const t1q = isQuoteToken(p.token1);
    if (!t0q && !t1q) return null;
    // token0 priced in token1
    // We want: coin priced in USD
    // If token0 is the coin → price = token0InToken1 converted to USD
    // If token1 is the coin → price = 1/token0InToken1 converted to USD
    return null; // we'll use quoter for accurate prices
  }

  printPool("BUY POOL (cheaper)", buyPool);
  printPool("SELL POOL (higher)", sellPool);

  if (buyPool.liquidity === 0n) {
    console.log("BUY POOL HAS ZERO IN-RANGE LIQUIDITY — cannot execute. Aborting.");
    process.exit(1);
  }
  if (sellPool.liquidity === 0n) {
    console.log("SELL POOL HAS ZERO IN-RANGE LIQUIDITY — cannot execute. Aborting.");
    process.exit(1);
  }

  // ── Find common token (the coin being arbed) ─────────────────────────

  const buyTokens = new Set([buyPool.token0.toLowerCase(), buyPool.token1.toLowerCase()]);
  const sellTokens = new Set([sellPool.token0.toLowerCase(), sellPool.token1.toLowerCase()]);
  const common = [...buyTokens].filter((t) => sellTokens.has(t));

  if (common.length === 0) {
    console.log("ERROR: Pools don't share a common token. Cannot arb between them.");
    process.exit(1);
  }

  // The coin is the common token that is NOT a quote token
  let coinAddr = common.find((t) => !isQuoteToken(t));
  if (!coinAddr) coinAddr = common[0]; // both are quote tokens, pick one

  const buyQuoteAddr = buyPool.token0.toLowerCase() === coinAddr ? buyPool.token1 : buyPool.token0;
  const sellQuoteAddr = sellPool.token0.toLowerCase() === coinAddr ? sellPool.token1 : sellPool.token0;

  const coinSym = buyPool.token0.toLowerCase() === coinAddr ? buyPool.sym0 : buyPool.sym1;
  const coinDec = buyPool.token0.toLowerCase() === coinAddr ? buyPool.dec0 : buyPool.dec1;
  const buyQuoteSym = buyPool.token0.toLowerCase() === coinAddr ? buyPool.sym1 : buyPool.sym0;
  const buyQuoteDec = buyPool.token0.toLowerCase() === coinAddr ? buyPool.dec1 : buyPool.dec0;
  const sellQuoteSym = sellPool.token0.toLowerCase() === coinAddr ? sellPool.sym1 : sellPool.sym0;
  const sellQuoteDec = sellPool.token0.toLowerCase() === coinAddr ? sellPool.dec1 : sellPool.dec0;

  const buyQuoteIsWeth = isWeth(buyQuoteAddr);
  const sellQuoteIsWeth = isWeth(sellQuoteAddr);

  console.log(`Coin: ${coinSym} (${coinAddr.slice(0, 10)}...)`);
  console.log(`Buy path:  ${buyQuoteSym} → ${coinSym} (pool fee ${buyPool.fee / 10000}%)`);
  console.log(`Sell path: ${coinSym} → ${sellQuoteSym} (pool fee ${sellPool.fee / 10000}%)`);
  console.log();

  // ── Arb simulation ────────────────────────────────────────────────────

  const header = [
    "Input".padStart(8),
    `${coinSym} received`.padStart(14),
    "Output".padStart(12),
    "Profit".padStart(10),
    "Gas".padStart(8),
    "Net".padStart(10),
    "ROI".padStart(8),
  ].join("  ");

  console.log("=== ARB SIMULATION ===\n");
  console.log(header);
  console.log("─".repeat(header.length));

  for (const usd of testAmounts) {
    // Step 1: Buy coin — convert USD input to the buy pool's quote token
    const buyInputRaw = buyQuoteIsWeth
      ? BigInt(Math.floor((usd / ethPrice) * 10 ** buyQuoteDec))
      : BigInt(Math.floor(usd * 10 ** buyQuoteDec));

    const buyResult = await quote(
      buyQuoteAddr as Address,
      coinAddr as Address,
      buyPool.fee,
      buyInputRaw,
    );

    if (!buyResult) {
      console.log(`${("$" + usd).padStart(8)}  BUY QUOTE FAILED`);
      continue;
    }

    const coinReceived = buyResult[0];
    const coinReceivedNum = Number(formatUnits(coinReceived, coinDec));
    const buyGas = Number(buyResult[3]);

    // Step 2: Sell coin on the other pool
    const sellResult = await quote(
      coinAddr as Address,
      sellQuoteAddr as Address,
      sellPool.fee,
      coinReceived,
    );

    if (!sellResult) {
      console.log(`${("$" + usd).padStart(8)}  ${coinReceivedNum.toFixed(2).padStart(14)}  SELL QUOTE FAILED`);
      continue;
    }

    const outputRaw = sellResult[0];
    const outputNum = Number(formatUnits(outputRaw, sellQuoteDec));
    const sellGas = Number(sellResult[3]);

    const outputUsd = sellQuoteIsWeth ? outputNum * ethPrice : outputNum;
    const profit = outputUsd - usd;

    // Gas cost at current ~0.1 gwei (update if needed)
    const gasGwei = 0.15; // slightly above current, conservative
    const totalGasUnits = buyGas + sellGas;
    const gasCostEth = totalGasUnits * gasGwei * 1e-9;
    const gasCostUsd = gasCostEth * ethPrice;

    const net = profit - gasCostUsd;
    const roi = (net / usd) * 100;

    console.log([
      ("$" + usd).padStart(8),
      coinReceivedNum.toFixed(2).padStart(14),
      ("$" + outputUsd.toFixed(4)).padStart(12),
      ((profit >= 0 ? "+" : "") + "$" + profit.toFixed(4)).padStart(10),
      ("$" + gasCostUsd.toFixed(4)).padStart(8),
      ((net >= 0 ? "+" : "") + "$" + net.toFixed(4)).padStart(10),
      (roi.toFixed(2) + "%").padStart(8),
    ].join("  "));
  }

  console.log();
  console.log(`Gas estimate based on ${0.15} gwei. Adjust if network conditions differ.`);
}

main().catch(console.error);
