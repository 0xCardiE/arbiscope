import fs from "fs";
import path from "path";

export type CoinEntry = {
  rank: number;
  name: string;
};

let _cached: CoinEntry[] | null = null;

export function loadInvestibleCoins(): CoinEntry[] {
  if (_cached) return _cached;

  const filePath = path.join(process.cwd(), "investible-coins.md");
  const content = fs.readFileSync(filePath, "utf-8");
  const lines = content.split("\n");
  const coins: CoinEntry[] = [];

  for (const line of lines) {
    const match = line.match(/^(\d+)\.\s+(.+)$/);
    if (match) {
      coins.push({ rank: parseInt(match[1], 10), name: match[2].trim() });
    }
  }

  _cached = coins;
  return coins;
}

export function getCoinsInRange(maxRank: number): CoinEntry[] {
  return loadInvestibleCoins().filter((c) => c.rank <= maxRank);
}
