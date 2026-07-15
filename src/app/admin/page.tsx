"use client";

import { useEffect, useState } from "react";

interface Stats {
  users: number;
  links: number;
  purchases: number;
  activeBots: number;
  paidOrders: number;
  ordersRevenue: string;
  totalRevenue: string;
  totalCommissions: string;
  totalPaidOut: string;
  pendingWithdrawals: number;
  openTickets: number;
}

export default function AdminPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/admin/stats")
      .then((r) => r.json())
      .then((d) => { setStats(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  function fmt(val: string | number | undefined | null) {
    const n = parseFloat(String(val ?? "0"));
    return n.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₽";
  }

  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-white p-6">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-3xl font-bold text-blue-300 mb-8">🔧 Панель администратора</h1>

        {loading ? (
          <div className="text-center text-slate-400 py-20">Загрузка...</div>
        ) : !stats ? (
          <div className="text-center text-red-400 py-20">Ошибка загрузки данных</div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            {[
              { label: "Пользователей", value: stats.users, icon: "👥", type: "count" },
              { label: "Реф. ссылок", value: stats.links, icon: "🔗", type: "count" },
              { label: "Покупок", value: stats.purchases, icon: "🛒", type: "count" },
              { label: "Активных ботов", value: stats.activeBots, icon: "🤖", type: "count" },
              { label: "Оплаченных заказов", value: stats.paidOrders, icon: "✅", type: "count" },
              { label: "Открытых тикетов", value: stats.openTickets, icon: "🆘", type: "count" },
              { label: "Ожид. выводов", value: stats.pendingWithdrawals, icon: "⏳", type: "count" },
              { label: "Выручка (заказы)", value: fmt(stats.ordersRevenue), icon: "💰", type: "money" },
              { label: "Общая выручка", value: fmt(stats.totalRevenue), icon: "💵", type: "money" },
              { label: "Комиссий начислено", value: fmt(stats.totalCommissions), icon: "💎", type: "money" },
              { label: "Выплачено", value: fmt(stats.totalPaidOut), icon: "📤", type: "money" },
            ].map((s) => (
              <div key={s.label} className="bg-white/5 border border-white/10 rounded-2xl p-4 backdrop-blur-sm">
                <div className="text-2xl mb-1">{s.icon}</div>
                <div className={`text-xl font-bold ${s.type === "money" ? "text-green-400" : "text-blue-300"}`}>
                  {s.value}
                </div>
                <div className="text-xs text-slate-400 mt-1">{s.label}</div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-8 bg-white/5 border border-white/10 rounded-2xl p-6">
          <h2 className="text-xl font-bold text-yellow-300 mb-4">📋 Команды управления (в боте)</h2>
          <div className="grid md:grid-cols-2 gap-4 text-sm text-slate-300">
            <div>
              <div className="font-semibold text-white mb-2">Товары</div>
              <div className="space-y-1">
                <div><code className="text-blue-400">/admin_products</code> — список товаров</div>
                <div><code className="text-blue-400">/admin_add_product</code> — добавить товар</div>
                <div><code className="text-blue-400">/admin_toggle_product &lt;id&gt;</code> — скрыть/показать</div>
              </div>
            </div>
            <div>
              <div className="font-semibold text-white mb-2">Купоны</div>
              <div className="space-y-1">
                <div><code className="text-blue-400">/admin_coupons</code> — список купонов</div>
                <div><code className="text-blue-400">/admin_add_coupon</code> — создать купон</div>
              </div>
            </div>
            <div>
              <div className="font-semibold text-white mb-2">Финансы</div>
              <div className="space-y-1">
                <div><code className="text-blue-400">/admin_withdrawals</code> — заявки на вывод</div>
                <div><code className="text-blue-400">/admin_pay_withdrawal &lt;id&gt;</code> — выплатить</div>
                <div><code className="text-blue-400">/admin_reject_withdrawal &lt;id&gt;</code> — отклонить</div>
              </div>
            </div>
            <div>
              <div className="font-semibold text-white mb-2">Поддержка</div>
              <div className="space-y-1">
                <div><code className="text-blue-400">/tickets</code> — список тикетов</div>
                <div><code className="text-blue-400">/reply &lt;id&gt; &lt;текст&gt;</code> — ответить</div>
                <div><code className="text-blue-400">/close &lt;id&gt;</code> — закрыть тикет</div>
              </div>
            </div>
            <div>
              <div className="font-semibold text-white mb-2">Команда</div>
              <div className="space-y-1">
                <div><code className="text-blue-400">/addadmin &lt;id&gt; [support|co_admin]</code></div>
                <div><code className="text-blue-400">/deladmin &lt;id&gt;</code> — удалить</div>
                <div><code className="text-blue-400">/admins</code> — список команды</div>
              </div>
            </div>
            <div>
              <div className="font-semibold text-white mb-2">Каналы и настройки</div>
              <div className="space-y-1">
                <div><code className="text-blue-400">/addchannel @ch</code> — обязательная подписка</div>
                <div><code className="text-blue-400">/delchannel @ch</code> — удалить</div>
                <div><code className="text-blue-400">/setwelcome</code> — изменить приветствие</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
