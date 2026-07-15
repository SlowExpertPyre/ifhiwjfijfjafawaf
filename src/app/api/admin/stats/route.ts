import { NextResponse } from "next/server";
import { getTotalStats } from "@/lib/bot/helpers";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const stats = await getTotalStats();
    return NextResponse.json(stats);
  } catch (e) {
    console.error("Admin stats error:", e);
    return NextResponse.json({ error: "Failed to get stats" }, { status: 500 });
  }
}
