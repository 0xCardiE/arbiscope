import { getDb } from "./db";
import { fetchMarkets, fetchCoinDetail, searchCoin, type CoinMarket } from "./coingecko";
import { findAllPairs, getBlockNumber, getClient, readPrices, readPricesAndLiquidity, type PairInfo, type StoredPair } from "./chains";
import { getCoinsInRange, type CoinEntry } from "./coinlist";
import { CONFIG, CHAINS } from "./config";
import type { Address } from "viem";

const ERC20_DECIMALS_ABI = [
  { type: "function" as const, name: "decimals", inputs: [], outputs: [{ type: "uint8" }], stateMutability: "view" as const },
] as const;

const SUPPORTED_PLATFORMS: Record<string, string> = {
  ethereum: "ethereum",
  "arbitrum-one": "arbitrum",
  base: "base",
};

export type SyncEvent = {
  phase: "markets" | "scanning" | "cleanup" | "done";
  current: number;
  total: number;
  coinId?: string;
  coinName?: string;
  pairsFound?: number;
  message: string;
};

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function resolveCoingeckoId(name: string): Promise<string | null> {
  try {
    const results = await searchCoin(name);
    if (results.length === 0) return null;
    const exact = results.find(
      (r) => r.name.toLowerCase() === name.toLowerCase(),
    );
    return exact?.id || results[0].id;
  } catch {
    return null;
  }
}

async function resolveDecimals(pair: PairInfo, chainId: string): Promise<{ dec0: number; dec1: number }> {
  const client = getClient(chainId);
  const [dec0, dec1] = await Promise.all([
    client.readContract({ address: pair.token0 as Address, abi: ERC20_DECIMALS_ABI, functionName: "decimals" }).then(Number).catch(() => 18),
    client.readContract({ address: pair.token1 as Address, abi: ERC20_DECIMALS_ABI, functionName: "decimals" }).then(Number).catch(() => 18),
  ]);
  return { dec0, dec1 };
}

/**
 * Full sync: fetch markets from CoinGecko, resolve IDs, fetch contract addresses,
 * scan on-chain pairs. CoinGecko is ONLY used here for discovery.
 */
export async function* fullSync(): AsyncGenerator<SyncEvent> {
  const db = getDb();
  const coinList = getCoinsInRange(CONFIG.maxMcapRank);

  yield { phase: "markets", current: 0, total: 3, message: "Fetching market data from CoinGecko..." };

  const allMarkets: CoinMarket[] = [];
  for (let page = 1; page <= 3; page++) {
    try {
      const markets = await fetchMarkets(page, 250);
      allMarkets.push(...markets);
    } catch (e) {
      console.error(`Failed to fetch markets page ${page}:`, e);
    }
    yield { phase: "markets", current: page, total: 3, message: `Fetched market page ${page}/3 (${allMarkets.length} coins)` };
    if (page < 3) await sleep(1200);
  }

  const marketMap = new Map<string, CoinMarket>();
  for (const m of allMarkets) {
    marketMap.set(m.name.toLowerCase(), m);
    marketMap.set(m.symbol.toLowerCase(), m);
  }

  type ResolvedCoin = { entry: CoinEntry; market: CoinMarket; cgId: string };
  const resolved: ResolvedCoin[] = [];
  for (const coin of coinList) {
    let market = marketMap.get(coin.name.toLowerCase());
    if (!market) {
      const cgId = await resolveCoingeckoId(coin.name);
      if (cgId) market = allMarkets.find((m) => m.id === cgId);
    }
    if (market) {
      resolved.push({ entry: coin, market, cgId: market.id });
    }
  }

  const existingPairCounts = new Map<string, number>();
  const rows = db
    .prepare("SELECT coin_id, COUNT(*) as cnt FROM pairs GROUP BY coin_id")
    .all() as { coin_id: string; cnt: number }[];
  for (const r of rows) {
    existingPairCounts.set(r.coin_id, r.cnt);
  }

  const RESCAN_AFTER_MS = 24 * 60 * 60 * 1000;
  const recentlyScanned = new Map<string, { pairs_found: number; scanned_at: number }>();
  const scanRows = db
    .prepare("SELECT coingecko_id, pairs_found, scanned_at FROM scan_log")
    .all() as { coingecko_id: string; pairs_found: number; scanned_at: number }[];
  for (const r of scanRows) {
    recentlyScanned.set(r.coingecko_id, { pairs_found: r.pairs_found, scanned_at: r.scanned_at });
  }

  const upsertScanLog = db.prepare(`
    INSERT INTO scan_log (coingecko_id, pairs_found, scanned_at)
    VALUES (?, ?, ?)
    ON CONFLICT(coingecko_id) DO UPDATE SET
      pairs_found = excluded.pairs_found,
      scanned_at = excluded.scanned_at
  `);

  const upsertCoin = db.prepare(`
    INSERT INTO coins (id, symbol, name, coingecko_id, mcap, rank, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      symbol = excluded.symbol,
      mcap = excluded.mcap,
      rank = excluded.rank,
      coingecko_id = excluded.coingecko_id,
      updated_at = excluded.updated_at
  `);

  const upsertPair = db.prepare(`
    INSERT INTO pairs (coin_id, chain, dex, pair_address, token0, token1, token0_symbol, token1_symbol, fee_tier, dec0, dec1, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(chain, pair_address) DO UPDATE SET
      dex = excluded.dex,
      token0_symbol = excluded.token0_symbol,
      token1_symbol = excluded.token1_symbol,
      fee_tier = excluded.fee_tier,
      dec0 = excluded.dec0,
      dec1 = excluded.dec1,
      updated_at = excluded.updated_at
  `);

  const total = resolved.length;
  let keptCount = 0;
  let skippedCount = 0;
  let updatedCount = 0;

  for (let i = 0; i < resolved.length; i++) {
    const { entry, market, cgId } = resolved[i];
    const existingPairs = existingPairCounts.get(cgId) || 0;

    if (existingPairs > 0) {
      upsertCoin.run(cgId, market.symbol, market.name, cgId, market.market_cap || 0, entry.rank, Date.now());

      const pairsToFix = db
        .prepare("SELECT id, chain, token0, token1 FROM pairs WHERE coin_id = ?")
        .all(cgId) as { id: number; chain: string; token0: string; token1: string }[];
      let decimalsFixed = 0;
      for (const p of pairsToFix) {
        try {
          const client = getClient(p.chain);
          const [d0, d1] = await Promise.all([
            client.readContract({ address: p.token0 as Address, abi: ERC20_DECIMALS_ABI, functionName: "decimals" }).then(Number).catch(() => null),
            client.readContract({ address: p.token1 as Address, abi: ERC20_DECIMALS_ABI, functionName: "decimals" }).then(Number).catch(() => null),
          ]);
          if (d0 != null && d1 != null) {
            db.prepare("UPDATE pairs SET dec0 = ?, dec1 = ? WHERE id = ?").run(d0, d1, p.id);
            decimalsFixed++;
          }
        } catch { /* skip pair on RPC failure */ }
      }

      updatedCount++;
      yield {
        phase: "scanning",
        current: i + 1,
        total,
        coinId: cgId,
        coinName: market.name,
        pairsFound: existingPairs,
        message: `[${i + 1}/${total}] ${market.name}: ${existingPairs} pairs known, updated${decimalsFixed > 0 ? ` (${decimalsFixed} decimals refreshed)` : ""}`,
      };
      continue;
    }

    const prevScan = recentlyScanned.get(cgId);
    if (prevScan && prevScan.pairs_found === 0 && (Date.now() - prevScan.scanned_at) < RESCAN_AFTER_MS) {
      skippedCount++;
      yield {
        phase: "scanning",
        current: i + 1,
        total,
        coinId: cgId,
        coinName: market.name,
        pairsFound: 0,
        message: `[${i + 1}/${total}] ${market.name}: no pairs (checked recently), skipped`,
      };
      continue;
    }

    yield {
      phase: "scanning",
      current: i + 1,
      total,
      coinId: cgId,
      coinName: market.name,
      message: `[${i + 1}/${total}] Scanning ${market.name} (${market.symbol.toUpperCase()})...`,
    };

    const contractsByChain: { chainId: string; address: Address }[] = [];
    try {
      const detail = await fetchCoinDetail(cgId);
      for (const [platform, info] of Object.entries(detail.detail_platforms || {})) {
        if (!info.contract_address) continue;
        const chainId = SUPPORTED_PLATFORMS[platform];
        if (!chainId) continue;
        contractsByChain.push({ chainId, address: info.contract_address as Address });
      }
    } catch {
      // Can't get contract info — skip
    }

    if (contractsByChain.length === 0) {
      skippedCount++;
      upsertScanLog.run(cgId, 0, Date.now());
      yield {
        phase: "scanning",
        current: i + 1,
        total,
        coinId: cgId,
        coinName: market.name,
        pairsFound: 0,
        message: `[${i + 1}/${total}] ${market.name}: no contracts on supported chains, skipped`,
      };
      await sleep(300);
      continue;
    }

    const allPairs: PairInfo[] = [];
    for (const { chainId, address } of contractsByChain) {
      try {
        const pairs = await findAllPairs(address, [chainId]);
        allPairs.push(...pairs);
      } catch (e) {
        console.error(`Failed to find pairs for ${cgId} on ${chainId}:`, e);
      }
    }

    if (allPairs.length === 0) {
      skippedCount++;
      upsertScanLog.run(cgId, 0, Date.now());
      yield {
        phase: "scanning",
        current: i + 1,
        total,
        coinId: cgId,
        coinName: market.name,
        pairsFound: 0,
        message: `[${i + 1}/${total}] ${market.name}: no DEX pairs found, skipped`,
      };
      await sleep(300);
      continue;
    }

    upsertCoin.run(cgId, market.symbol, market.name, cgId, market.market_cap || 0, entry.rank, Date.now());

    for (const p of allPairs) {
      const { dec0, dec1 } = await resolveDecimals(p, p.chain);
      upsertPair.run(cgId, p.chain, p.dex, p.pairAddress, p.token0, p.token1, p.token0Symbol, p.token1Symbol, p.feeTier, dec0, dec1, Date.now());
    }

    keptCount++;
    upsertScanLog.run(cgId, allPairs.length, Date.now());
    yield {
      phase: "scanning",
      current: i + 1,
      total,
      coinId: cgId,
      coinName: market.name,
      pairsFound: allPairs.length,
      message: `[${i + 1}/${total}] ${market.name}: ${allPairs.length} pairs found ✓`,
    };

    await sleep(500);
  }

  yield { phase: "cleanup", current: 0, total: 0, message: "Cleaning up coins with no pairs..." };

  const orphanCoins = db
    .prepare("SELECT id FROM coins WHERE id NOT IN (SELECT DISTINCT coin_id FROM pairs)")
    .all() as { id: string }[];

  if (orphanCoins.length > 0) {
    const deleteCoin = db.prepare("DELETE FROM coins WHERE id = ?");
    for (const c of orphanCoins) {
      deleteCoin.run(c.id);
    }
  }

  const finalCoinCount = (db.prepare("SELECT COUNT(*) as cnt FROM coins").get() as { cnt: number }).cnt;
  const finalPairCount = (db.prepare("SELECT COUNT(*) as cnt FROM pairs").get() as { cnt: number }).cnt;

  yield {
    phase: "done",
    current: total,
    total,
    message: `Done. ${finalCoinCount} coins, ${finalPairCount} pairs. Updated: ${updatedCount}, new: ${keptCount}, skipped: ${skippedCount}, cleaned: ${orphanCoins.length}.`,
  };
}

export async function syncPairsForCoin(coinId: string): Promise<PairInfo[]> {
  const db = getDb();
  const coin = db.prepare("SELECT * FROM coins WHERE id = ?").get(coinId) as {
    id: string;
    coingecko_id: string;
  } | undefined;
  if (!coin) return [];

  let detail;
  try {
    detail = await fetchCoinDetail(coin.coingecko_id || coin.id);
  } catch {
    return [];
  }

  const allPairs: PairInfo[] = [];

  const platformEntries = Object.entries(detail.detail_platforms || {});
  for (const [platform, info] of platformEntries) {
    if (!info.contract_address) continue;
    const address = info.contract_address as Address;
    const chainId = SUPPORTED_PLATFORMS[platform];
    if (!chainId) continue;

    try {
      const pairs = await findAllPairs(address, [chainId]);
      allPairs.push(...pairs);
    } catch (e) {
      console.error(`Failed to find pairs for ${coinId} on ${chainId}:`, e);
    }
  }

  const upsertPair = db.prepare(`
    INSERT INTO pairs (coin_id, chain, dex, pair_address, token0, token1, token0_symbol, token1_symbol, fee_tier, dec0, dec1, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(chain, pair_address) DO UPDATE SET
      dex = excluded.dex,
      token0_symbol = excluded.token0_symbol,
      token1_symbol = excluded.token1_symbol,
      fee_tier = excluded.fee_tier,
      dec0 = excluded.dec0,
      dec1 = excluded.dec1,
      updated_at = excluded.updated_at
  `);

  for (const p of allPairs) {
    const { dec0, dec1 } = await resolveDecimals(p, p.chain);
    upsertPair.run(coinId, p.chain, p.dex, p.pairAddress, p.token0, p.token1, p.token0Symbol, p.token1Symbol, p.feeTier, dec0, dec1, Date.now());
  }

  return allPairs;
}

/**
 * Re-fetch on-chain decimals for every pair in the DB.
 * Fixes pairs that were created before dec0/dec1 columns existed (defaulted to 18).
 */
export async function refreshAllDecimals(): Promise<number> {
  const db = getDb();
  const pairs = db
    .prepare("SELECT id, chain, token0, token1, dec0, dec1 FROM pairs")
    .all() as { id: number; chain: string; token0: string; token1: string; dec0: number; dec1: number }[];

  const updateStmt = db.prepare("UPDATE pairs SET dec0 = ?, dec1 = ? WHERE id = ?");
  let fixed = 0;

  const byChain = new Map<string, typeof pairs>();
  for (const p of pairs) {
    const arr = byChain.get(p.chain) || [];
    arr.push(p);
    byChain.set(p.chain, arr);
  }

  for (const [chainId, chainPairs] of byChain) {
    const client = getClient(chainId);
    const batchSize = 20;
    for (let i = 0; i < chainPairs.length; i += batchSize) {
      const batch = chainPairs.slice(i, i + batchSize);
      const results = await Promise.allSettled(
        batch.map(async (p) => {
          const [d0, d1] = await Promise.all([
            client.readContract({ address: p.token0 as Address, abi: ERC20_DECIMALS_ABI, functionName: "decimals" }).then(Number),
            client.readContract({ address: p.token1 as Address, abi: ERC20_DECIMALS_ABI, functionName: "decimals" }).then(Number),
          ]);
          return { id: p.id, d0, d1, oldD0: p.dec0, oldD1: p.dec1 };
        }),
      );
      for (const r of results) {
        if (r.status === "fulfilled" && (r.value.d0 !== r.value.oldD0 || r.value.d1 !== r.value.oldD1)) {
          updateStmt.run(r.value.d0, r.value.d1, r.value.id);
          fixed++;
        }
      }
    }
  }

  if (fixed > 0) {
    console.log(`[sync] Refreshed decimals for ${fixed} pairs`);
  }
  return fixed;
}

/**
 * Fast price snapshot: reads only price via direct RPC (slot0/getReserves).
 * Carries forward the last known liquidity value so it doesn't get overwritten with 0.
 */
export async function takePriceSnapshot(coinId: string): Promise<number> {
  const db = getDb();

  const pairs = db
    .prepare("SELECT * FROM pairs WHERE coin_id = ?")
    .all(coinId) as StoredPair[];

  if (pairs.length === 0) return 0;

  const results = await readPrices(pairs);

  // Look up last known liquidity for each pair so fast polls don't overwrite with 0
  const getLastLiq = db.prepare(
    "SELECT liquidity_usd FROM snapshots WHERE pair_id = ? AND liquidity_usd > 0 ORDER BY timestamp DESC LIMIT 1",
  );

  const insertSnap = db.prepare(`
    INSERT INTO snapshots (pair_id, price, liquidity_usd, volume_24h, block_number, timestamp)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const now = Date.now();
  for (const r of results) {
    let liq = r.liquidityUsd;
    if (liq <= 0) {
      const lastLiq = getLastLiq.get(r.pairId) as { liquidity_usd: number } | undefined;
      if (lastLiq) liq = lastLiq.liquidity_usd;
    }
    const pair = pairs.find((p) => p.id === r.pairId);
    const blockNum = pair ? await getBlockNumber(pair.chain) : 0n;
    insertSnap.run(r.pairId, r.price, liq, 0, Number(blockNum), now);
  }

  return results.length;
}

/**
 * Full snapshot with liquidity: reads price + token balances.
 * Use every ~10 minutes.
 */
export async function takeFullSnapshot(coinId: string): Promise<number> {
  const db = getDb();

  const pairs = db
    .prepare("SELECT * FROM pairs WHERE coin_id = ?")
    .all(coinId) as StoredPair[];

  if (pairs.length === 0) return 0;

  const results = await readPricesAndLiquidity(pairs);

  const insertSnap = db.prepare(`
    INSERT INTO snapshots (pair_id, price, liquidity_usd, volume_24h, block_number, timestamp)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const now = Date.now();
  for (const r of results) {
    const pair = pairs.find((p) => p.id === r.pairId);
    const blockNum = pair ? await getBlockNumber(pair.chain) : 0n;
    insertSnap.run(r.pairId, r.price, r.liquidityUsd, 0, Number(blockNum), now);
  }

  return results.length;
}
