export const CONFIG = {
  minSwapAmount: 100,
  maxSlippagePct: 0.5,
  pollIntervalMs: 12_000,
  pageSize: 300,
  maxMcapRank: 500,
  minLiquidityUsd: 1_000,
};

export type ChainConfig = {
  id: string;
  name: string;
  chainId: number;
  rpcUrl: string;
  factoryV2?: string;
  factoryV3?: string;
  quoterV2?: string;
  wethAddress: string;
  usdcAddress: string;
  usdtAddress: string;
  blockExplorer?: string;
  gasSwapUsd: number;
};

export const CHAINS: ChainConfig[] = [
  {
    id: "ethereum",
    name: "Ethereum",
    chainId: 1,
    rpcUrl: process.env.PRIVATE_RPC_MAINNET?.replace(/"/g, "").trim() || "https://eth.llamarpc.com",
    factoryV2: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
    factoryV3: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
    quoterV2: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
    wethAddress: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    usdcAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    usdtAddress: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
    blockExplorer: "https://etherscan.io",
    gasSwapUsd: 0.10,
  },
  {
    id: "arbitrum",
    name: "Arbitrum",
    chainId: 42161,
    rpcUrl: process.env.PRIVATE_RPC_ARBITRUM?.replace(/"/g, "").trim() || "https://arb1.arbitrum.io/rpc",
    factoryV2: "0xf1D7CC64Fb4452F05c498126312eBE29f30Fbcf9",
    factoryV3: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
    quoterV2: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
    wethAddress: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    usdcAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    usdtAddress: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",
    blockExplorer: "https://arbiscan.io",
    gasSwapUsd: 0.01,
  },
  {
    id: "base",
    name: "Base",
    chainId: 8453,
    rpcUrl: process.env.PRIVATE_RPC_BASE?.replace(/"/g, "").trim() || "https://mainnet.base.org",
    factoryV2: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
    factoryV3: "0x33128a8fC17869897dcE68Ed026d694621f6FDfD",
    quoterV2: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
    wethAddress: "0x4200000000000000000000000000000000000006",
    usdcAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    usdtAddress: "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2",
    blockExplorer: "https://basescan.org",
    gasSwapUsd: 0.005,
  },
];

export function getChain(id: string): ChainConfig | undefined {
  return CHAINS.find((c) => c.id === id);
}
