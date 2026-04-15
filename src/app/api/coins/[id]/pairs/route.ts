import { NextRequest, NextResponse } from "next/server";
import { syncPairsForCoin } from "@/lib/sync";

export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  try {
    const pairs = await syncPairsForCoin(id);
    return NextResponse.json({
      success: true,
      pairsFound: pairs.length,
      pairs,
    });
  } catch (e) {
    return NextResponse.json(
      { error: String(e) },
      { status: 500 },
    );
  }
}
