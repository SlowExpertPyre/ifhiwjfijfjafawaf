import { NextResponse } from "next/server";
import { db } from "@/db";
import { sql } from "drizzle-orm";

export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return NextResponse.json({ ok: true, status: "healthy", timestamp: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, status: "db_error" }, { status: 500 });
  }
}
