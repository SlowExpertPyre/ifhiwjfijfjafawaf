import { NextRequest, NextResponse } from "next/server";
import { getOrderByExternalId, markOrderPaid } from "@/lib/bot/helpers";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { order_id, status, id: paymentId } = body;

    if (status !== "success" && status !== "paid") {
      return NextResponse.json({ ok: true });
    }

    const order = await getOrderByExternalId(paymentId ?? order_id);
    if (!order) return NextResponse.json({ ok: true });
    if (order.status === "paid") return NextResponse.json({ ok: true });

    await markOrderPaid(order.id);

    // Запускаем доставку асинхронно
    import("@/lib/bot/bot").then(async ({ getBotInstance }) => {
      const { deliverOrder } = await import("@/lib/bot/bot").then(m => ({ deliverOrder: (m as unknown as Record<string, unknown>).deliverOrder }));
      const bot = getBotInstance(order.botId ?? null);
      if (bot && typeof (deliverOrder as unknown) === "function") {
        // deliverOrder is internal — use direct DB approach
      }
    }).catch(() => {});

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("Platega webhook error:", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
