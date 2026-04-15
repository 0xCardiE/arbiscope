import Database from "better-sqlite3";
import path from "path";

const DB_PATH = path.join(process.cwd(), "arbiscope.db");

let _db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!_db) {
    _db = new Database(DB_PATH);
    _db.pragma("journal_mode = WAL");
    _db.pragma("foreign_keys = ON");
    migrate(_db);
  }
  return _db;
}

function migrate(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS coins (
      id TEXT PRIMARY KEY,
      symbol TEXT NOT NULL,
      name TEXT NOT NULL,
      coingecko_id TEXT,
      mcap REAL DEFAULT 0,
      rank INTEGER DEFAULT 0,
      updated_at INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS pairs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      coin_id TEXT NOT NULL REFERENCES coins(id),
      chain TEXT NOT NULL,
      dex TEXT NOT NULL,
      pair_address TEXT NOT NULL,
      token0 TEXT NOT NULL,
      token1 TEXT NOT NULL,
      token0_symbol TEXT,
      token1_symbol TEXT,
      fee_tier INTEGER DEFAULT 0,
      dec0 INTEGER DEFAULT 18,
      dec1 INTEGER DEFAULT 18,
      updated_at INTEGER DEFAULT 0,
      UNIQUE(chain, pair_address)
    );

    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pair_id INTEGER NOT NULL REFERENCES pairs(id),
      price REAL NOT NULL,
      liquidity_usd REAL DEFAULT 0,
      volume_24h REAL DEFAULT 0,
      block_number INTEGER DEFAULT 0,
      timestamp INTEGER NOT NULL
    );

    -- Tracks coins we already scanned (including those with no pairs)
    CREATE TABLE IF NOT EXISTS scan_log (
      coingecko_id TEXT PRIMARY KEY,
      pairs_found INTEGER DEFAULT 0,
      scanned_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_snapshots_pair_ts ON snapshots(pair_id, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_pairs_coin ON pairs(coin_id);
    CREATE INDEX IF NOT EXISTS idx_coins_rank ON coins(rank);
  `);

  // Add dec0/dec1 columns if they don't exist (migration for existing DBs)
  const cols = db.prepare("PRAGMA table_info(pairs)").all() as { name: string }[];
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has("dec0")) {
    db.exec("ALTER TABLE pairs ADD COLUMN dec0 INTEGER DEFAULT 18");
  }
  if (!colNames.has("dec1")) {
    db.exec("ALTER TABLE pairs ADD COLUMN dec1 INTEGER DEFAULT 18");
  }
}
