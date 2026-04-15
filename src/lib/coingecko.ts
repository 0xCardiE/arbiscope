const API_KEY = process.env.COINGECKO_API_KEY || "";
const API_BASE = API_KEY.startsWith("CG-")
  ? "https://pro-api.coingecko.com/api/v3"
  : "https://api.coingecko.com/api/v3";

async function cgFetch<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(`${API_BASE}${path}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  if (API_KEY) {
    headers["x-cg-pro-api-key"] = API_KEY;
  }
  const res = await fetch(url.toString(), { headers, next: { revalidate: 0 } });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`CoinGecko ${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

export type CoinMarket = {
  id: string;
  symbol: string;
  name: string;
  market_cap_rank: number | null;
  market_cap: number;
  current_price: number;
  total_volume: number;
};

export async function fetchMarkets(page: number, perPage = 250): Promise<CoinMarket[]> {
  return cgFetch<CoinMarket[]>("/coins/markets", {
    vs_currency: "usd",
    order: "market_cap_desc",
    per_page: String(perPage),
    page: String(page),
    sparkline: "false",
  });
}

export type CoinTicker = {
  base: string;
  target: string;
  market: { identifier: string; name: string };
  last: number;
  volume: number;
  converted_last: { usd: number };
  converted_volume: { usd: number };
  trade_url: string | null;
  target_coin_id?: string;
  coin_id?: string;
};

export async function fetchTickers(coinId: string): Promise<CoinTicker[]> {
  type TickerResponse = { tickers: CoinTicker[] };
  const data = await cgFetch<TickerResponse>(`/coins/${coinId}/tickers`, {
    include_exchange_logo: "false",
    depth: "true",
  });
  return data.tickers;
}

export type CoinDetail = {
  id: string;
  symbol: string;
  name: string;
  platforms: Record<string, string>;
  detail_platforms: Record<string, { decimal_place: number; contract_address: string }>;
  market_cap_rank: number | null;
  market_data: {
    current_price: { usd: number };
    market_cap: { usd: number };
  };
};

export async function fetchCoinDetail(coinId: string): Promise<CoinDetail> {
  return cgFetch<CoinDetail>(`/coins/${coinId}`, {
    localization: "false",
    tickers: "false",
    market_data: "true",
    community_data: "false",
    developer_data: "false",
    sparkline: "false",
  });
}

export async function searchCoin(query: string): Promise<{ id: string; symbol: string; name: string }[]> {
  type SearchResult = { coins: { id: string; symbol: string; name: string }[] };
  const data = await cgFetch<SearchResult>("/search", { query });
  return data.coins;
}
