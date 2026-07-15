import { db } from "@/db";
import { sql } from "drizzle-orm";
import {
  users,
  referralBalances,
  orders,
  managedBots,
  supportTickets,
  products,
} from "@/db/schema";
import { desc, eq, ne } from "drizzle-orm";

export const dynamic = "force-dynamic";

async function getStats() {
  try {
    const [userCount] = await db.select({ count: sql<number>`count(*)::int` }).from(users);
    const [botCount] = await db.select({ count: sql<number>`count(*)::int` }).from(managedBots).where(eq(managedBots.isActive, true));
    const [orderCount] = await db.select({ count: sql<number>`count(*)::int`, revenue: sql<string>`coalesce(sum(amount),0)::text` }).from(orders).where(eq(orders.status, "paid"));
    const [ticketCount] = await db.select({ count: sql<number>`count(*)::int` }).from(supportTickets).where(ne(supportTickets.status, "closed"));
    const topRefs = await db.select().from(referralBalances).orderBy(desc(referralBalances.totalRefPurchases)).limit(5);
    const productList = await db.select().from(products).where(eq(products.isActive, true)).limit(5);
    return { userCount: userCount.count, botCount: botCount.count, orderCount: orderCount.count, revenue: orderCount.revenue, ticketCount: ticketCount.count, topRefs, productList };
  } catch {
    return { userCount: 0, botCount: 0, orderCount: 0, revenue: "0", ticketCount: 0, topRefs: [], productList: [] };
  }
}

export default async function HomePage() {
  const stats = await getStats();

  function formatMoney(val: string | number | null | undefined) {
    const n = parseFloat(String(val ?? "0"));
    return n.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₽";
  }

  const mainBotUsername = process.env.TELEGRAM_BOT_USERNAME ?? "";

  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 text-white p-6">
      <div className="max-w-5xl mx-auto">
        {/* Header */}
        <div className="text-center mb-10">
          <div className="text-5xl mb-4">🤖</div>
          <h1 className="text-4xl font-bold text-blue-300 mb-2">Telegram Bot System</h1>
          <p className="text-slate-400 text-lg">Магазин · Рефералы · Поддержка · Мультибот</p>
          {mainBotUsername && (
            <a
              href={`https://t.me/${mainBotUsername}`}
              className="inline-block mt-4 px-6 py-3 bg-blue-600 hover:bg-blue-500 rounded-full font-semibold transition-colors"
              target="_blank"
              rel="noreferrer"
            >
              🚀 Открыть основного бота
            </a>
          )}
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          {[
            { label: "Пользователей", value: stats.userCount, icon: "👥" },
            { label: "Активных ботов", value: stats.botCount, icon: "🤖" },
            { label: "Оплаченных заказов", value: stats.orderCount, icon: "✅" },
            { label: "Открытых тикетов", value: stats.ticketCount, icon: "🆘" },
          ].map((s) => (
            <div key={s.label} className="bg-white/5 border border-white/10 rounded-2xl p-4 text-center backdrop-blur-sm">
              <div className="text-3xl mb-1">{s.icon}</div>
              <div className="text-2xl font-bold text-blue-300">{s.value}</div>
              <div className="text-xs text-slate-400 mt-1">{s.label}</div>
            </div>
          ))}
        </div>

        {/* Revenue */}
        <div className="bg-gradient-to-r from-green-900/40 to-emerald-900/40 border border-green-500/20 rounded-2xl p-6 mb-8 text-center">
          <div className="text-4xl mb-2">💰</div>
          <div className="text-3xl font-bold text-green-400">{formatMoney(stats.revenue)}</div>
          <div className="text-slate-400 mt-1">Общая выручка (оплаченные заказы)</div>
        </div>

        <div className="grid md:grid-cols-2 gap-6 mb-8">
          {/* Top Refs */}
          <div className="bg-white/5 border border-white/10 rounded-2xl p-6 backdrop-blur-sm">
            <h2 className="text-xl font-bold text-yellow-300 mb-4">🏆 Топ рефералов</h2>
            {stats.topRefs.length === 0 ? (
              <p className="text-slate-500">Пока нет данных</p>
            ) : (
              <div className="space-y-3">
                {stats.topRefs.map((r, i) => {
                  const medals = ["🥇", "🥈", "🥉", "4️⃣", "5️⃣"];
                  const name = r.username ? `@${r.username}` : r.firstName ?? "Неизвестный";
                  return (
                    <div key={r.id} className="flex items-center justify-between">
                      <span className="text-sm">
                        {medals[i]} {name}
                      </span>
                      <span className="text-green-400 font-semibold text-sm">
                        {formatMoney(r.totalRefPurchases)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Products */}
          <div className="bg-white/5 border border-white/10 rounded-2xl p-6 backdrop-blur-sm">
            <h2 className="text-xl font-bold text-purple-300 mb-4">📦 Товары в продаже</h2>
            {stats.productList.length === 0 ? (
              <p className="text-slate-500">Товаров пока нет</p>
            ) : (
              <div className="space-y-3">
                {stats.productList.map((p) => (
                  <div key={p.id} className="flex items-center justify-between">
                    <span className="text-sm text-slate-300">{p.name}</span>
                    <span className="text-blue-400 font-semibold text-sm">
                      {formatMoney(p.price)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Features */}
        <div className="bg-white/5 border border-white/10 rounded-2xl p-6 backdrop-blur-sm">
          <h2 className="text-xl font-bold text-blue-300 mb-4">⚡ Функции системы</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
            {[
              "🛒 Магазин товаров",
              "🔗 Реферальная программа",
              "🤖 Создание ботов-копий",
              "💳 СБП оплата (Platega)",
              "🏦 Карты РФ (Platega)",
              "🪙 USDT (CryptoBot)",
              "₿ Крипта (Platega)",
              "💳 Карты EU/US (Stripe)",
              "🌋 Lava эквайринг",
              "⭐ Telegram Stars",
              "🆘 Система тикетов",
              "👑 Многоуровневые роли",
              "📢 Обязательная подписка",
              "🏷 Купоны и скидки",
              "📊 Статистика и рейтинг",
              "💸 Вывод в USDT",
              "🌍 Единый профиль",
              "📄 Пользовательское соглашение",
            ].map((f) => (
              <div key={f} className="bg-white/5 rounded-lg p-2 text-slate-300">
                {f}
              </div>
            ))}
          </div>
        </div>

        <div className="text-center mt-8 text-slate-500 text-sm">
          <p>Система запущена · Polling активен · База данных подключена</p>
        </div>
      </div>
    </main>
  );
}
