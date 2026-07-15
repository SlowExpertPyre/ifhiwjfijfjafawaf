import { getPublicProfile } from "@/lib/bot/helpers";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

function formatMoney(val: string | number | null | undefined) {
  const n = parseFloat(String(val ?? "0"));
  return n.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₽";
}

const MEDALS = ["🥇", "🥈", "🥉", "4️⃣", "5️⃣"];

export default async function ProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const telegramId = parseInt(id);
  if (isNaN(telegramId)) notFound();

  const profile = await getPublicProfile(telegramId).catch(() => null);
  if (!profile) notFound();

  const commissionLevel = Math.floor(profile.commissionPercent / 10);
  const colors = ["bg-gray-500", "bg-blue-500", "bg-green-500", "bg-yellow-500", "bg-orange-500", "bg-red-500", "bg-purple-500"];
  const levelColor = colors[Math.min(commissionLevel, colors.length - 1)];

  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 text-white p-6 flex items-center justify-center">
      <div className="w-full max-w-md">
        <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-3xl p-8 shadow-2xl">
          {/* Avatar area */}
          <div className="text-center mb-6">
            <div className="w-20 h-20 bg-gradient-to-br from-blue-500 to-purple-600 rounded-full flex items-center justify-center text-3xl mx-auto mb-3">
              👤
            </div>
            <h1 className="text-2xl font-bold">
              {profile.username ? `@${profile.username}` : profile.firstName ?? "Пользователь"}
            </h1>
            {profile.username && profile.firstName && (
              <p className="text-slate-400 text-sm mt-1">{profile.firstName}</p>
            )}
            <p className="text-slate-500 text-xs mt-1">
              В системе с {new Date(profile.joinedAt).toLocaleDateString("ru-RU")}
            </p>
          </div>

          {/* Commission badge */}
          <div className={`${levelColor} rounded-2xl p-3 text-center mb-6`}>
            <span className="text-sm font-semibold">💹 Комиссия {profile.commissionPercent}% · Место #{profile.rank}</span>
          </div>

          {/* Stats */}
          <div className="grid grid-cols-2 gap-3 mb-6">
            <div className="bg-white/5 rounded-xl p-3 text-center">
              <div className="text-xl font-bold text-blue-400">{profile.referredCount}</div>
              <div className="text-xs text-slate-400">Рефералов</div>
            </div>
            <div className="bg-white/5 rounded-xl p-3 text-center">
              <div className="text-xl font-bold text-green-400">{profile.clickCount}</div>
              <div className="text-xs text-slate-400">Кликов</div>
            </div>
            <div className="bg-white/5 rounded-xl p-3 text-center">
              <div className="text-xl font-bold text-purple-400">{profile.refPurchasesCount}</div>
              <div className="text-xs text-slate-400">Покупок реф.</div>
            </div>
            <div className="bg-white/5 rounded-xl p-3 text-center">
              <div className="text-xl font-bold text-yellow-400">{profile.uniqueBuyers}</div>
              <div className="text-xs text-slate-400">Уник. покупателей</div>
            </div>
          </div>

          {/* Revenue */}
          <div className="bg-gradient-to-r from-green-900/50 to-emerald-900/50 border border-green-500/20 rounded-2xl p-4 text-center mb-4">
            <div className="text-2xl font-bold text-green-400">{formatMoney(profile.refRevenue)}</div>
            <div className="text-xs text-slate-400">Оборот рефералов</div>
          </div>

          {/* Breakdown */}
          <div className="text-xs text-slate-400 text-center">
            По ссылке: {profile.breakdown.linkRefs} · Через ботов: {profile.breakdown.botRefs}
          </div>
        </div>
      </div>
    </main>
  );
}
