import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { CONFIG } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = getDb();
  const page = parseInt(req.nextUrl.searchParams.get("page") || "1", 10);
  const search = req.nextUrl.searchParams.get("search") || "";
  const limit = CONFIG.pageSize;
  const offset = (page - 1) * limit;

  let coins;
  let total: number;

  // Only return coins that have pairs
  if (search) {
    const like = `%${search}%`;
    coins = db
      .prepare(
        `SELECT c.*, 
          (SELECT COUNT(*) FROM pairs WHERE coin_id = c.id) as pair_count
         FROM coins c
         WHERE (c.name LIKE ? OR c.symbol LIKE ?)
           AND EXISTS (SELECT 1 FROM pairs WHERE coin_id = c.id)
         ORDER BY c.rank ASC
         LIMIT ? OFFSET ?`,
      )
      .all(like, like, limit, offset);
    total = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM coins
           WHERE (name LIKE ? OR symbol LIKE ?)
             AND EXISTS (SELECT 1 FROM pairs WHERE coin_id = id)`,
        )
        .get(like, like) as { cnt: number }
    ).cnt;
  } else {
    coins = db
      .prepare(
        `SELECT c.*, 
          (SELECT COUNT(*) FROM pairs WHERE coin_id = c.id) as pair_count
         FROM coins c
         WHERE EXISTS (SELECT 1 FROM pairs WHERE coin_id = c.id)
         ORDER BY c.rank ASC
         LIMIT ? OFFSET ?`,
      )
      .all(limit, offset);
    total = (
      db
        .prepare("SELECT COUNT(*) as cnt FROM coins WHERE EXISTS (SELECT 1 FROM pairs WHERE coin_id = id)")
        .get() as { cnt: number }
    ).cnt;
  }

  return NextResponse.json({
    coins,
    page,
    pageSize: limit,
    total,
    totalPages: Math.ceil(total / limit),
  });
}
