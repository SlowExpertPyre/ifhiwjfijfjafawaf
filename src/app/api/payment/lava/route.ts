import { NextRequest, NextResponse } from "next/server";
import { getOrderByExternalId, markOrderPaid } from "@/lib/bot/helpers";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { order_id, status } = body;

    if (status !== "success" && status !== "paid") {
      return NextResponse.json({ ok: true });
    }

    const order = await getOrderByExternalId(String(order_id));
    if (!order) return NextResponse.json({ ok: true });
    if (order.status === "paid") return NextResponse.json({ ok: true });

    await markOrderPaid(order.id);

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("Lava webhook error:", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
