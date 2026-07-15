import { NextRequest, NextResponse } from "next/server";
import { getOrderByExternalId, markOrderPaid } from "@/lib/bot/helpers";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { update_type, payload: invoiceId, status } = body;

    if (update_type !== "invoice_paid" && status !== "paid") {
      return NextResponse.json({ ok: true });
    }

    const order = await getOrderByExternalId(String(invoiceId ?? body.invoice_id));
    if (!order) return NextResponse.json({ ok: true });
    if (order.status === "paid") return NextResponse.json({ ok: true });

    await markOrderPaid(order.id);

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("CryptoBot webhook error:", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
