import { Telegraf, Context, Markup } from "telegraf";
import {
  getOrCreateUser,
  getUserByTelegramId,
  getReferralLink,
  getEarningsByTelegramId,
  getAllUsers,
  recordPurchase,
  logAction,
  formatMoney,
  displayName,
  incrementLinkClick,
  getActiveProducts,
  getProductById,
  createProduct,
  createOrder,
  getRecentOrders,
  getUserState,
  setUserState,
  clearUserState,
  calcStarsByUsername,
  calcAmountWithCommission,
  validateCoupon,
  useCoupon,
  createCoupon,
  deactivateCoupon,
  calcDiscount,
  rubToUsdt,
  getBotSetting,
  setBotSetting,
  getTotalStats,
  getReferralBalance,
  ensureReferralBalanceRow,
  calcDynamicCommissionPercent,
  createWithdrawalRequest,
  getPendingWithdrawals,
  processWithdrawal,
  getTopByRefPurchases,
  getUserLeaderboardRank,
  getPublicProfile,
  getPurchaseRate,
  getReferralBreakdown,
  isAdminInDb,
  addAdminToDb,
  removeAdminFromDb,
  getAdminList,
  createManagedBot,
  getManagedBotById,
  getManagedBotsByOwner,
  getAllManagedBots,
  setManagedBotWelcome,
  setManagedBotRequiredChannels,
  setManagedBotCouponDiscount,
  createSupportTicket,
  getOpenTicketForUser,
  getTicketById,
  claimTicket,
  closeTicket,
  setTicketNotifiedMessages,
  addSupportMessage,
  getTicketMessages,
  getRequiredChannels,
  addRequiredChannel,
  removeRequiredChannel,
  deactivateProduct,
  activateProduct,
  getAllProductsAdmin,
  getAllCoupons,
  getOpenTickets,
  markOrderPaid,
  getOrderById,
} from "./helpers";

// ─── Конфигурация из .env ──────────────────────────────────────────────────────
const ADMIN_ENV_IDS = (process.env.ADMIN_TELEGRAM_IDS ?? "")
  .split(",")
  .map((s) => parseInt(s.trim()))
  .filter((n) => !isNaN(n) && n > 0);
const OWNER_ID = parseInt(process.env.OWNER_TELEGRAM_ID ?? "0");
const FULL_ADMIN_IDS = Array.from(new Set([OWNER_ID, ...ADMIN_ENV_IDS].filter((n) => n > 0)));
const STARS_RECIPIENT_USERNAME = process.env.STARS_RECIPIENT_USERNAME ?? "";
const FRAGMENT_RATE = parseFloat(process.env.FRAGMENT_RATE_RUB ?? "1.12");
const GIFT_STARS_AMOUNT = parseInt(process.env.GIFT_STARS_AMOUNT ?? "1400");
const CRYPTOBOT_TOKEN = process.env.CRYPTOBOT_TOKEN ?? "";
const WEBHOOK_BASE_URL = process.env.WEBHOOK_BASE_URL ?? "";
const MEDALS = ["🥇", "🥈", "🥉", "4️⃣", "5️⃣"];

// ─── Пользовательское соглашение ──────────────────────────────────────────────
const TERMS_OF_SERVICE = `📄 <b>Пользовательское соглашение</b>

Используя данного бота, вы соглашаетесь со следующими условиями:

1. Все покупки являются окончательными и не подлежат возврату, если иное не предусмотрено администрацией.
2. Реферальные вознаграждения начисляются за покупки ваших прямых рефералов (1 уровень).
3. Запрещено использование нескольких аккаунтов для накрутки реферальной статистики.
4. Администрация вправе заблокировать аккаунт при нарушении правил без предупреждения.
5. Минимальная сумма вывода: 100 ₽. Срок обработки: до 48 часов.
6. Данный бот не оказывает финансовых услуг и не является банком.
7. Вся ответственность за соблюдение применимого законодательства лежит на пользователе.

Соглашение актуально с момента первого использования бота.`;

// ─── Утилиты ──────────────────────────────────────────────────────────────────
export function isOwner(telegramId: number): boolean {
  return FULL_ADMIN_IDS.includes(telegramId);
}

export async function isAdminOrOwner(telegramId: number): Promise<boolean> {
  return isOwner(telegramId) || (await isAdminInDb(telegramId));
}

// ─── Реестр запущенных ботов ──────────────────────────────────────────────────
export const botRegistry = new Map<number, Telegraf<Context>>();

export function registerBotInstance(botId: number | null, bot: Telegraf<Context>) {
  botRegistry.set(botId ?? 0, bot);
}

export function getBotInstance(botId: number | null): Telegraf<Context> | undefined {
  return botRegistry.get(botId ?? 0);
}

// ─── Отправка через конкретный бот ───────────────────────────────────────────
async function sendViaBot(
  botId: number | null,
  chatId: number,
  text: string,
  extra?: Parameters<Telegraf<Context>["telegram"]["sendMessage"]>[2]
): Promise<boolean> {
  // Ответ пользователю всегда через ГЛАВНОГО бота (или тот бот, в котором он написал — на выбор)
  const inst = getBotInstance(null) ?? getBotInstance(botId);
  if (!inst) return false;
  try {
    await inst.telegram.sendMessage(chatId, text, extra);
    return true;
  } catch {
    return false;
  }
}

// Ответить пользователю через бот, в котором он открыл тикет
async function sendViaTicketBot(
  ticketBotId: number | null,
  chatId: number,
  text: string,
  extra?: Parameters<Telegraf<Context>["telegram"]["sendMessage"]>[2]
): Promise<boolean> {
  // Сначала пробуем через главного бота, потом через бот тикета
  const mainBot = getBotInstance(null);
  if (mainBot) {
    try {
      await mainBot.telegram.sendMessage(chatId, text, extra);
      return true;
    } catch {
      // fallback
    }
  }
  const ticketBot = getBotInstance(ticketBotId);
  if (ticketBot) {
    try {
      await ticketBot.telegram.sendMessage(chatId, text, extra);
      return true;
    } catch {
      // недоступен
    }
  }
  return false;
}

// ─── Курс USD→RUB ─────────────────────────────────────────────────────────────
async function getLiveUsdRate(): Promise<number> {
  const envRate = parseFloat(process.env.USD_TO_RUB_RATE ?? "0");
  if (envRate > 0) return getPurchaseRate(envRate);
  try {
    const res = await fetch("https://www.cbr-xml-daily.ru/daily_json.js", { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const data = await res.json();
      const rate = data?.Valute?.USD?.Value;
      if (typeof rate === "number" && rate > 0) return getPurchaseRate(rate);
    }
  } catch {
    // fallback
  }
  return 83;
}

async function getOfficialUsdRate(): Promise<number> {
  try {
    const res = await fetch("https://www.cbr-xml-daily.ru/daily_json.js", { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const data = await res.json();
      const rate = data?.Valute?.USD?.Value;
      if (typeof rate === "number" && rate > 0) return Math.round(rate);
    }
  } catch {
    // fallback
  }
  return 85;
}

// ─── CryptoBot ─────────────────────────────────────────────────────────────────
async function createCryptoBotInvoice(
  amountUsdt: number,
  description: string,
  payload: string
): Promise<{ invoiceUrl: string; invoiceId: string } | null> {
  if (!CRYPTOBOT_TOKEN) return null;
  try {
    const res = await fetch("https://pay.crypt.bot/api/createInvoice", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Crypto-Pay-API-Token": CRYPTOBOT_TOKEN },
      body: JSON.stringify({
        asset: "USDT",
        amount: amountUsdt.toFixed(2),
        description,
        payload,
        paid_btn_name: "callback",
        paid_btn_url: `${WEBHOOK_BASE_URL}/api/payment/cryptobot`,
      }),
    });
    const data = await res.json();
    const inv = data.result;
    return { invoiceUrl: inv.pay_url, invoiceId: String(inv.invoice_id) };
  } catch (e) {
    console.error("CryptoBot error:", e);
    return null;
  }
}

// ─── Platega (СБП + Банковская карта) ──────────────────────────────────────────
async function createPlategaInvoice(
  amount: number,
  orderId: string,
  description: string,
  paymentMethod: "sbp" | "card",
  botUsername: string
): Promise<{ paymentUrl: string; paymentId: string } | null> {
  const PLATEGA_MERCHANT_ID = process.env.PLATEGA_MERCHANT_ID ?? "";
  const PLATEGA_SECRET_KEY = process.env.PLATEGA_SECRET_KEY ?? "";
  if (!PLATEGA_MERCHANT_ID || !PLATEGA_SECRET_KEY) return null;
  try {
    const { v4: uuidv4 } = await import("uuid");
    const txId = uuidv4();
    const methodId = paymentMethod === "sbp" ? 2 : 1;
    const body = {
      id: txId,
      merchant_id: PLATEGA_MERCHANT_ID,
      payment_method: methodId,
      payment_details: { amount, currency: "RUB" },
      description,
      return_url: `https://t.me/${botUsername}`,
      failed_url: `https://t.me/${botUsername}`,
      webhook_url: `${WEBHOOK_BASE_URL}/api/payment/platega`,
      order_id: orderId,
    };
    const crypto = await import("crypto");
    const sign = crypto.createHmac("sha256", PLATEGA_SECRET_KEY).update(JSON.stringify(body)).digest("hex");
    const res = await fetch("https://api.platega.io/v1/transaction/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Merchant-ID": PLATEGA_MERCHANT_ID, "X-Signature": sign },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return { paymentUrl: data.redirect ?? data.payment_url ?? data.url ?? "", paymentId: txId };
  } catch (e) {
    console.error("Platega error:", e);
    return null;
  }
}

// ─── Международный эквайринг (Stripe) ──────────────────────────────────────────
async function createStripeInvoice(
  amountRub: number,
  orderId: string,
  description: string,
  botUsername: string
): Promise<{ paymentUrl: string; paymentId: string } | null> {
  const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY ?? "";
  if (!STRIPE_SECRET_KEY) return null;
  try {
    // Конвертируем RUB -> USD (приблизительно)
    const usdRate = await getOfficialUsdRate();
    const amountUsd = Math.round((amountRub / usdRate) * 100); // cents
    const params = new URLSearchParams({
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][product_data][name]": description,
      "line_items[0][price_data][unit_amount]": amountUsd.toString(),
      "line_items[0][quantity]": "1",
      mode: "payment",
      success_url: `https://t.me/${botUsername}`,
      cancel_url: `https://t.me/${botUsername}`,
      "metadata[order_id]": orderId,
    });

    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });
    const data = await res.json();
    if (data.url) {
      return { paymentUrl: data.url, paymentId: data.id };
    }
    return null;
  } catch (e) {
    console.error("Stripe error:", e);
    return null;
  }
}

// ─── Lava (российский эквайринг) ───────────────────────────────────────────────
async function createLavaInvoice(
  amount: number,
  orderId: string,
  description: string,
  botUsername: string
): Promise<{ paymentUrl: string; paymentId: string } | null> {
  const LAVA_SECRET_KEY = process.env.LAVA_SECRET_KEY ?? "";
  const LAVA_SHOP_ID = process.env.LAVA_SHOP_ID ?? "";
  if (!LAVA_SECRET_KEY || !LAVA_SHOP_ID) return null;
  try {
    const body = {
      sum: amount,
      orderId,
      shopId: LAVA_SHOP_ID,
      hookUrl: `${WEBHOOK_BASE_URL}/api/payment/lava`,
      successUrl: `https://t.me/${botUsername}`,
      failUrl: `https://t.me/${botUsername}`,
      expire: 30,
      comment: description,
      currency: "RUB",
    };
    const crypto = await import("crypto");
    const bodyStr = JSON.stringify(body);
    const sign = crypto.createHmac("sha256", LAVA_SECRET_KEY).update(bodyStr).digest("hex");

    const res = await fetch("https://api.lava.ru/business/invoice/create", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": LAVA_SECRET_KEY,
        Signature: sign,
      },
      body: bodyStr,
    });
    const data = await res.json();
    if (data?.data?.url) {
      return { paymentUrl: data.data.url, paymentId: data.data.id };
    }
    return null;
  } catch (e) {
    console.error("Lava error:", e);
    return null;
  }
}

// ─── Крипта через Platega (дополнительный метод) ───────────────────────────────
async function createPlategaCryptoInvoice(
  amountRub: number,
  orderId: string,
  description: string,
  botUsername: string
): Promise<{ paymentUrl: string; paymentId: string } | null> {
  const PLATEGA_MERCHANT_ID = process.env.PLATEGA_MERCHANT_ID ?? "";
  const PLATEGA_SECRET_KEY = process.env.PLATEGA_SECRET_KEY ?? "";
  if (!PLATEGA_MERCHANT_ID || !PLATEGA_SECRET_KEY) return null;
  try {
    const { v4: uuidv4 } = await import("uuid");
    const txId = uuidv4();
    const usdRate = await getOfficialUsdRate();
    const amountUsdt = +(amountRub / usdRate).toFixed(2);
    const body = {
      id: txId,
      merchant_id: PLATEGA_MERCHANT_ID,
      payment_method: 6, // crypto через Platega
      payment_details: { amount: amountUsdt, currency: "USDT" },
      description,
      return_url: `https://t.me/${botUsername}`,
      failed_url: `https://t.me/${botUsername}`,
      webhook_url: `${WEBHOOK_BASE_URL}/api/payment/platega`,
      order_id: orderId,
    };
    const crypto = await import("crypto");
    const sign = crypto.createHmac("sha256", PLATEGA_SECRET_KEY).update(JSON.stringify(body)).digest("hex");
    const res = await fetch("https://api.platega.io/v1/transaction/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Merchant-ID": PLATEGA_MERCHANT_ID, "X-Signature": sign },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return { paymentUrl: data.redirect ?? data.payment_url ?? data.url ?? "", paymentId: txId };
  } catch (e) {
    console.error("Platega Crypto error:", e);
    return null;
  }
}

// ─── Проверка подписки на каналы ─────────────────────────────────────────────
async function checkChannelSubscription(
  bot: Telegraf<Context>,
  userId: number,
  channels: string[]
): Promise<{ subscribed: boolean; missing: string[] }> {
  const missing: string[] = [];
  for (const ch of channels) {
    try {
      const member = await bot.telegram.getChatMember(ch, userId);
      const status = member.status;
      if (status === "left" || status === "kicked") {
        missing.push(ch);
      }
    } catch {
      // Если бот не админ канала — просто пропускаем (считаем ок)
    }
  }
  return { subscribed: missing.length === 0, missing };
}

export interface BotInstanceConfig {
  token: string;
  botId: number | null; // null = главный бот
  botUsername: string;
}

// ─── Доставка заказа ──────────────────────────────────────────────────────────
async function deliverOrder(
  bot: Telegraf<Context>,
  orderId: number,
  buyerTelegramId: number,
  botId: number | null,
  botUsername: string
) {
  const order = await getOrderById(orderId);
  if (!order) return;
  const product = await getProductById(order.productId);
  if (!product) return;

  let deliveredLink: string | undefined;

  if (product.productType === "invite_link" && product.channelId) {
    try {
      const link = await bot.telegram.createChatInviteLink(product.channelId, {
        member_limit: 1,
        expire_date: Math.floor(Date.now() / 1000) + 86400 * 7, // 7 дней
      });
      deliveredLink = link.invite_link;
    } catch (e) {
      console.error("Ошибка создания инвайт-ссылки:", e);
      deliveredLink = undefined;
    }
  } else if (product.productType === "digital") {
    deliveredLink = product.digitalContent ?? undefined;
  }

  await markOrderPaid(orderId, deliveredLink);

  // Уведомить покупателя через главного бота
  const { commission } = await recordPurchase(buyerTelegramId, parseFloat(order.amount.toString()), `Заказ #${orderId}: ${product.name}`);

  const buyer = await getUserByTelegramId(buyerTelegramId);
  const referrerId = buyer?.referredBy;

  let msg = `✅ <b>Оплата подтверждена!</b>\n\n📦 Товар: ${product.name}\n💰 Сумма: ${formatMoney(order.amount)}\n`;

  if (deliveredLink) {
    if (product.productType === "invite_link") {
      msg += `\n🔗 <b>Ваша персональная ссылка-приглашение:</b>\n${deliveredLink}\n\n⚠️ Ссылка одноразовая — для вас!`;
    } else {
      msg += `\n📄 <b>Ваш контент:</b>\n${deliveredLink}`;
    }
  }

  // Отправляем через главного бота
  const mainBot = getBotInstance(null);
  if (mainBot) {
    try {
      await mainBot.telegram.sendMessage(buyerTelegramId, msg, { parse_mode: "HTML" });
    } catch {
      // fallback на бот тикета
    }
  }

  // Уведомить реферера если есть
  if (referrerId && commission > 0) {
    const refName = displayName(buyer?.username, buyer?.firstName);
    try {
      const notifyBot = getBotInstance(null) ?? getBotInstance(botId);
      if (notifyBot) {
        await notifyBot.telegram.sendMessage(
          referrerId,
          `💰 Ваш реферал ${refName} совершил покупку!\n\n📦 Товар: ${product.name}\n💵 Сумма: ${formatMoney(order.amount)}\n🎁 Ваша комиссия: ${formatMoney(commission)} зачислена на баланс.`,
          { parse_mode: "HTML" }
        );
      }
    } catch {
      // недоступен
    }
  }

  // Уведомить владельцев
  for (const adminId of FULL_ADMIN_IDS) {
    try {
      const notifyBot = getBotInstance(null) ?? getBotInstance(botId);
      if (notifyBot) {
        await notifyBot.telegram.sendMessage(
          adminId,
          `🛒 <b>Новый заказ выполнен #${orderId}</b>\n\n👤 Покупатель: ${displayName(buyer?.username, buyer?.firstName)} (${buyerTelegramId})\n📦 ${product.name}\n💰 ${formatMoney(order.amount)}\n💳 ${order.paymentMethod}`,
          { parse_mode: "HTML" }
        );
      }
    } catch {
      // недоступен
    }
  }
}

// ─── Инициализация платежа ────────────────────────────────────────────────────
async function initiatePayment(
  ctx: Context,
  productId: number,
  method: "sbp" | "card" | "cryptobot" | "stripe" | "lava" | "crypto_platega",
  botUsername: string,
  botId: number | null,
  couponCode?: string
) {
  const { id, username, first_name } = ctx.from!;
  await getOrCreateUser(id, username, first_name, undefined, undefined, botId);

  const product = await getProductById(productId);
  if (!product || !product.isActive) {
    await ctx.reply("❌ Товар не найден или снят с продажи.");
    return;
  }

  let baseAmount = parseFloat(product.price.toString());
  let discountAmount = 0;
  let discountPercent = 0;
  let validCoupon = null;

  if (couponCode) {
    const coupon = await validateCoupon(couponCode, productId, baseAmount);
    if (coupon) {
      discountAmount = calcDiscount(coupon, baseAmount);
      discountPercent = coupon.discountType === "percent" ? coupon.discountPercent : 0;
      baseAmount = Math.max(0, baseAmount - discountAmount);
      validCoupon = coupon;
    }
  }

  // Применить купонную скидку от реф.программы вторичного бота
  if (botId) {
    const botRow = await getManagedBotById(botId);
    if (botRow && botRow.couponDiscountPercent > 0) {
      const botDiscount = +(parseFloat(product.price.toString()) * botRow.couponDiscountPercent / 100).toFixed(2);
      discountAmount += botDiscount;
      discountPercent += botRow.couponDiscountPercent;
      baseAmount = Math.max(0, baseAmount - botDiscount);
    }
  }

  let finalAmount = baseAmount;

  if (method === "sbp" || method === "card") {
    finalAmount = calcAmountWithCommission(baseAmount);
  }

  const usdRate = await getLiveUsdRate();

  const order = await createOrder({
    buyerTelegramId: id,
    productId,
    amount: finalAmount,
    paymentMethod: method,
    couponCode,
    discountPercent,
    discountAmount,
    botId,
  });

  const orderId = String(order.id);

  if (method === "sbp" || method === "card") {
    const result = await createPlategaInvoice(finalAmount, orderId, product.name, method, botUsername);
    if (!result) {
      await ctx.reply("⚠️ Платёжная система временно недоступна. Попробуйте другой способ оплаты.");
      return;
    }
    await ctx.replyWithHTML(
      `💳 <b>Оплата ${method === "sbp" ? "СБП" : "картой"}</b>\n\n📦 ${product.name}\n💰 ${formatMoney(finalAmount)} (+10% комиссия)\n\n🆔 Заказ: #${order.id}`,
      Markup.inlineKeyboard([[Markup.button.url("💳 Перейти к оплате", result.paymentUrl)]])
    );
  } else if (method === "cryptobot") {
    const amountUsdt = rubToUsdt(finalAmount, usdRate);
    const result = await createCryptoBotInvoice(amountUsdt, product.name, orderId);
    if (!result) {
      await ctx.reply("⚠️ CryptoBot временно недоступен. Попробуйте другой способ оплаты.");
      return;
    }
    await ctx.replyWithHTML(
      `🪙 <b>Оплата USDT (CryptoBot)</b>\n\n📦 ${product.name}\n💰 ${amountUsdt} USDT\n\n🆔 Заказ: #${order.id}`,
      Markup.inlineKeyboard([[Markup.button.url("🪙 Оплатить через CryptoBot", result.invoiceUrl)]])
    );
  } else if (method === "stripe") {
    const result = await createStripeInvoice(finalAmount, orderId, product.name, botUsername);
    if (!result) {
      await ctx.reply("⚠️ Международный эквайринг временно недоступен. Попробуйте другой способ оплаты.");
      return;
    }
    await ctx.replyWithHTML(
      `💳 <b>Международная оплата картой (Stripe)</b>\n\n📦 ${product.name}\n💰 ${formatMoney(finalAmount)}\n\n🆔 Заказ: #${order.id}`,
      Markup.inlineKeyboard([[Markup.button.url("💳 Оплатить картой (Stripe)", result.paymentUrl)]])
    );
  } else if (method === "lava") {
    const result = await createLavaInvoice(finalAmount, orderId, product.name, botUsername);
    if (!result) {
      await ctx.reply("⚠️ Lava временно недоступна. Попробуйте другой способ оплаты.");
      return;
    }
    await ctx.replyWithHTML(
      `🌋 <b>Оплата через Lava</b>\n\n📦 ${product.name}\n💰 ${formatMoney(finalAmount)}\n\n🆔 Заказ: #${order.id}`,
      Markup.inlineKeyboard([[Markup.button.url("🌋 Оплатить через Lava", result.paymentUrl)]])
    );
  } else if (method === "crypto_platega") {
    const result = await createPlategaCryptoInvoice(finalAmount, orderId, product.name, botUsername);
    if (!result) {
      await ctx.reply("⚠️ Крипто-оплата временно недоступна. Попробуйте другой способ оплаты.");
      return;
    }
    await ctx.replyWithHTML(
      `₿ <b>Оплата криптой через Platega</b>\n\n📦 ${product.name}\n💰 ${formatMoney(finalAmount)}\n\n🆔 Заказ: #${order.id}`,
      Markup.inlineKeyboard([[Markup.button.url("₿ Оплатить криптой", result.paymentUrl)]])
    );
  }
}

// ─── Создание экземпляра бота ─────────────────────────────────────────────────
export function createBot(config?: BotInstanceConfig) {
  const token = config?.token ?? process.env.TELEGRAM_BOT_TOKEN ?? "";
  const botId = config?.botId ?? null;
  const botUsername = config?.botUsername ?? process.env.TELEGRAM_BOT_USERNAME ?? "myrefbot";

  if (!token) {
    console.warn("TELEGRAM_BOT_TOKEN не задан — бот не запустится");
    return null;
  }

  const bot = new Telegraf(token);
  const isMain = botId === null;

  registerBotInstance(botId, bot);

  function refUrlFor(code: string) {
    return `https://t.me/${botUsername}?start=${code}`;
  }

  // Уведомления владельцам всегда через ГЛАВНОГО бота
  async function notifyOwners(text: string, extra?: Parameters<Telegraf<Context>["telegram"]["sendMessage"]>[2]) {
    const mainBot = getBotInstance(null) ?? bot;
    for (const adminId of FULL_ADMIN_IDS) {
      try {
        await mainBot.telegram.sendMessage(adminId, text, { parse_mode: "HTML", ...extra });
      } catch {
        // владелец недоступен
      }
    }
  }

  async function notifyAllAdmins(text: string, extra?: Parameters<Telegraf<Context>["telegram"]["sendMessage"]>[2]) {
    const mainBot = getBotInstance(null) ?? bot;
    const allAdmins = [...FULL_ADMIN_IDS, ...(await getAdminList()).map((a) => a.telegramId)];
    const uniqueAdmins = Array.from(new Set(allAdmins));
    for (const adminId of uniqueAdmins) {
      try {
        await mainBot.telegram.sendMessage(adminId, text, { parse_mode: "HTML", ...extra });
      } catch {
        // недоступен
      }
    }
  }

  const MAIN_BOT_URL = `https://t.me/${process.env.TELEGRAM_BOT_USERNAME ?? "mainbot"}`;

  function mainMenuKeyboard(isMainBot: boolean) {
    if (isMainBot) {
      return Markup.inlineKeyboard([
        [Markup.button.callback("🛒 Магазин", "menu_shop")],
        [
          Markup.button.callback("🔗 Реф. ссылка", "menu_mylink"),
          Markup.button.callback("💸 Вывод", "menu_withdraw"),
        ],
        [
          Markup.button.callback("📊 Статистика", "menu_mystats"),
          Markup.button.callback("👤 Профиль", "menu_profile"),
        ],
        [
          Markup.button.callback("💰 Баланс", "menu_balance"),
          Markup.button.callback("🏆 Топ рефералов", "menu_top"),
        ],
        [Markup.button.callback("🤖 Создать бота", "menu_createbot")],
        [Markup.button.callback("🆘 Поддержка", "menu_support")],
        [Markup.button.callback("📄 Соглашение", "menu_tos")],
      ]);
    } else {
      return Markup.inlineKeyboard([
        [Markup.button.callback("🛒 Магазин", "menu_shop")],
        [
          Markup.button.callback("📊 Статистика", "menu_mystats"),
          Markup.button.callback("👤 Профиль", "menu_profile"),
        ],
        [
          Markup.button.callback("💰 Баланс", "menu_balance"),
          Markup.button.callback("🏆 Топ рефералов", "menu_top"),
        ],
        [Markup.button.callback("🆘 Поддержка", "menu_support")],
        [Markup.button.url("🔗 Реф. ссылка и вывод", MAIN_BOT_URL)],
        [Markup.button.callback("📄 Соглашение", "menu_tos")],
      ]);
    }
  }

  // ─── Проверка подписки для текущего бота ─────────────────────────────────
  async function ensureSubscribed(ctx: Context, userId: number): Promise<boolean> {
    let channels: string[] = [];

    if (isMain) {
      const chRows = await getRequiredChannels();
      channels = chRows.map((c) => c.channelId);
    } else {
      const botRow = await getManagedBotById(botId!);
      channels = (botRow?.requiredChannels as string[]) ?? [];
    }

    if (channels.length === 0) return true;

    const { subscribed, missing } = await checkChannelSubscription(bot, userId, channels);
    if (!subscribed) {
      const urlBtns = missing.map((ch) => [Markup.button.url(`📢 ${ch}`, `https://t.me/${ch.replace("@", "")}`)] as ReturnType<typeof Markup.inlineKeyboard>["reply_markup"]["inline_keyboard"][number]);
      const claimBtn = [Markup.button.callback("✅ Я подписался", "check_subscription")] as ReturnType<typeof Markup.inlineKeyboard>["reply_markup"]["inline_keyboard"][number];
      const buttons = [...urlBtns, claimBtn];
      await ctx.replyWithHTML(
        `⚠️ Для использования бота необходимо подписаться на каналы:\n\n${missing.join("\n")}`,
        Markup.inlineKeyboard(buttons)
      );
      return false;
    }
    return true;
  }

  // ─── /start ───────────────────────────────────────────────────────────────
  bot.start(async (ctx) => {
    const { id, username, first_name, last_name } = ctx.from;
    const payload = ctx.startPayload;

    if (payload) {
      await incrementLinkClick(payload).catch(() => {});
    }

    const user = await getOrCreateUser(id, username, first_name, last_name, payload || undefined, botId);

    // Проверка подписки
    const ok = await ensureSubscribed(ctx, id);
    if (!ok) return;

    const link = await getReferralLink(id);
    const refUrl = link ? refUrlFor(link.code) : "—";

    let adminHint = "";
    if (isOwner(id)) {
      adminHint = `\n\n👑 Вы главный администратор. Команды: /admin`;
    } else if (await isAdminInDb(id)) {
      adminHint = `\n\n🎧 Вы в команде поддержки. Тикеты: /tickets`;
    }

    let welcomeTemplate: string;
    let stickerId: string | null = null;

    if (isMain) {
      welcomeTemplate = await getBotSetting(
        "welcome_message",
        `👋 Привет, {name}!\n\nДобро пожаловать в наш магазин с реферальной программой.\n\n🔗 Ваша реферальная ссылка:\n{ref_url}\n\n📢 Делитесь ссылкой и зарабатывайте % с каждой покупки!\n\nПользуйтесь меню ниже 👇`
      );
      stickerId = (await getBotSetting("welcome_sticker_id", "")) || null;
    } else {
      const botRow = await getManagedBotById(botId!);
      welcomeTemplate =
        botRow?.welcomeMessage ??
        (await getBotSetting(
          "welcome_message",
          `👋 Привет, {name}!\n\nДобро пожаловать!\n\nДля реферальной ссылки и вывода средств используйте основной бот: ${MAIN_BOT_URL}\n\nПользуйтесь меню ниже 👇`
        ));
      stickerId = botRow?.welcomeStickerId ?? null;
      // В конце приветствия вторичного бота — всегда ссылка на главного
      if (!welcomeTemplate.includes(MAIN_BOT_URL)) {
        welcomeTemplate += `\n\n🤖 Основной бот (реф. ссылка, вывод): ${MAIN_BOT_URL}`;
      }
    }

    const msg =
      welcomeTemplate
        .replace(/\{name\}/g, first_name ?? "друг")
        .replace(/\{ref_url\}/g, refUrl) + adminHint;

    if (stickerId) {
      try {
        await ctx.replyWithSticker(stickerId);
      } catch {
        // стикер недоступен
      }
    }

    await ctx.replyWithHTML(msg, mainMenuKeyboard(isMain));

    if (user.referredBy && (payload || botId)) {
      const referrer = await getUserByTelegramId(user.referredBy);
      const referrerName = displayName(referrer?.username, referrer?.firstName);
      const newUserName = displayName(username, first_name);
      const viaText = payload ? `по ссылке (код: ${payload})` : `через бот @${botUsername}`;
      await notifyOwners(
        `🆕 Новый реферал!\n\n👤 Пользователь: ${newUserName} (${id})\n🔗 Пришёл от: ${referrerName} ${viaText}\n📅 ${new Date().toLocaleString("ru-RU")}`
      );
    }
  });

  // ─── Проверка подписки по кнопке ─────────────────────────────────────────
  bot.action("check_subscription", async (ctx) => {
    await ctx.answerCbQuery();
    const { id, username, first_name } = ctx.from;
    const ok = await ensureSubscribed(ctx, id);
    if (ok) {
      const link = await getReferralLink(id);
      const refUrl = link ? refUrlFor(link.code) : "—";
      await ctx.replyWithHTML(`✅ Подписка подтверждена! Добро пожаловать, ${first_name}!`, mainMenuKeyboard(isMain));
    }
  });

  // ─── Магазин ──────────────────────────────────────────────────────────────
  async function sendShop(ctx: Context) {
    const { id } = ctx.from!;
    const ok = await ensureSubscribed(ctx, id);
    if (!ok) return;

    const prods = await getActiveProducts();
    if (prods.length === 0) {
      await ctx.reply("🛒 Товаров пока нет. Загляните позже!");
      return;
    }
    await ctx.replyWithHTML(
      "🛒 <b>Наш магазин</b>\n\nВыберите товар:",
      Markup.inlineKeyboard(prods.map((p) => [Markup.button.callback(`${p.name} — ${formatMoney(p.price)}`, `product_${p.id}`)]))
    );
  }

  bot.command("shop", async (ctx) => {
    const { id, username, first_name } = ctx.from;
    await getOrCreateUser(id, username, first_name, undefined, undefined, botId);
    await sendShop(ctx);
  });
  bot.action("menu_shop", async (ctx) => {
    await ctx.answerCbQuery();
    await sendShop(ctx);
  });

  bot.action(/^product_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const productId = parseInt((ctx.match as RegExpMatchArray)[1]);
    const product = await getProductById(productId);

    if (!product || !product.isActive) {
      await ctx.reply("❌ Товар не найден или снят с продажи.");
      return;
    }

    const usdRate = await getLiveUsdRate();
    const amountRub = parseFloat(product.price.toString());
    const starsUsername = calcStarsByUsername(amountRub, FRAGMENT_RATE);
    const amountUsdt = rubToUsdt(amountRub, usdRate);

    const text =
      `📦 <b>${product.name}</b>\n\n` +
      (product.description ? `📝 ${product.description}\n\n` : "") +
      `💰 Цена: <b>${formatMoney(product.price)}</b>\n\n` +
      `💵 Курс USD: ${usdRate} ₽ (≈ ${amountUsdt} USDT)\n` +
      `⭐ Звёзды: ~${starsUsername} ⭐\n\n` +
      `Выберите способ оплаты:`;

    const payButtons = [
      [Markup.button.callback("💳 СБП (+10%)", `pay_sbp_${productId}`)],
      [Markup.button.callback("🏦 Карта РФ (+10%)", `pay_card_${productId}`)],
      [Markup.button.callback(`🪙 CryptoBot USDT (~${amountUsdt})`, `pay_crypto_${productId}`)],
      [Markup.button.callback("₿ Крипта через Platega", `pay_cryptoplatega_${productId}`)],
      [Markup.button.callback("💳 Международная карта (Stripe)", `pay_stripe_${productId}`)],
      [Markup.button.callback("🌋 Lava", `pay_lava_${productId}`)],
      [Markup.button.callback(`⭐ Telegram Stars (~${starsUsername} ⭐)`, `pay_stars_username_${productId}`)],
      [Markup.button.callback(`🎁 Stars подарком (${GIFT_STARS_AMOUNT} ⭐)`, `pay_stars_gift_${productId}`)],
      [Markup.button.callback("🏷 Применить купон", `coupon_${productId}`)],
      [Markup.button.callback("◀️ Назад", "back_to_shop")],
    ];

    if (product.photoFileId) {
      try {
        await ctx.replyWithPhoto(product.photoFileId, {
          caption: text,
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard(payButtons).reply_markup,
        });
        return;
      } catch {
        // фото недоступно
      }
    }

    await ctx.replyWithHTML(text, Markup.inlineKeyboard(payButtons));
  });

  bot.action("back_to_shop", async (ctx) => {
    await ctx.answerCbQuery();
    await sendShop(ctx);
  });

  bot.action(/^coupon_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const productId = parseInt((ctx.match as RegExpMatchArray)[1]);
    const { id } = ctx.from;
    await setUserState(id, "apply_coupon", { productId });
    await ctx.reply("🏷 Введите код купона:");
  });

  bot.action(/^pay_(sbp|card)_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const method = (ctx.match as RegExpMatchArray)[1] as "sbp" | "card";
    const productId = parseInt((ctx.match as RegExpMatchArray)[2]);
    await initiatePayment(ctx, productId, method, botUsername, botId);
  });

  bot.action(/^pay_crypto_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const productId = parseInt((ctx.match as RegExpMatchArray)[1]);
    await initiatePayment(ctx, productId, "cryptobot", botUsername, botId);
  });

  bot.action(/^pay_stripe_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const productId = parseInt((ctx.match as RegExpMatchArray)[1]);
    await initiatePayment(ctx, productId, "stripe", botUsername, botId);
  });

  bot.action(/^pay_lava_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const productId = parseInt((ctx.match as RegExpMatchArray)[1]);
    await initiatePayment(ctx, productId, "lava", botUsername, botId);
  });

  bot.action(/^pay_cryptoplatega_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const productId = parseInt((ctx.match as RegExpMatchArray)[1]);
    await initiatePayment(ctx, productId, "crypto_platega", botUsername, botId);
  });

  bot.action(/^pay_(sbp|card)_coupon_(\d+)_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const method = (ctx.match as RegExpMatchArray)[1] as "sbp" | "card";
    const productId = parseInt((ctx.match as RegExpMatchArray)[2]);
    const couponCode = (ctx.match as RegExpMatchArray)[3];
    await initiatePayment(ctx, productId, method, botUsername, botId, couponCode);
  });

  bot.action(/^pay_crypto_coupon_(\d+)_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const productId = parseInt((ctx.match as RegExpMatchArray)[1]);
    const couponCode = (ctx.match as RegExpMatchArray)[2];
    await initiatePayment(ctx, productId, "cryptobot", botUsername, botId, couponCode);
  });

  bot.action(/^pay_stars_username_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const productId = parseInt((ctx.match as RegExpMatchArray)[1]);
    const product = await getProductById(productId);
    if (!product) return;

    const { id, username, first_name } = ctx.from;
    await getOrCreateUser(id, username, first_name, undefined, undefined, botId);

    const amount = parseFloat(product.price.toString());
    const starsNeeded = calcStarsByUsername(amount, FRAGMENT_RATE);
    const order = await createOrder({ buyerTelegramId: id, productId, amount, paymentMethod: "stars_username", botId: botId ?? undefined });

    const recipient = STARS_RECIPIENT_USERNAME || botUsername;
    await ctx.replyWithHTML(
      `⭐ <b>Оплата Telegram Stars</b>\n\n📦 Товар: ${product.name}\n💰 Сумма: ${formatMoney(amount)}\n⭐ Нужно отправить: <b>${starsNeeded} ⭐</b>\n\nОтправьте звёзды пользователю @${recipient} через встроенный подарок Stars.\n\n❗ ID заказа: <b>${order.id}</b>\n\nПосле отправки нажмите кнопку:`,
      Markup.inlineKeyboard([
        [Markup.button.callback("✅ Я отправил звёзды", `stars_sent_${order.id}`)],
        [Markup.button.callback("❌ Отмена", "back_to_shop")],
      ])
    );
  });

  bot.action(/^pay_stars_gift_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const productId = parseInt((ctx.match as RegExpMatchArray)[1]);
    const product = await getProductById(productId);
    if (!product) return;

    const { id, username, first_name } = ctx.from;
    await getOrCreateUser(id, username, first_name, undefined, undefined, botId);

    const amount = parseFloat(product.price.toString());
    const order = await createOrder({ buyerTelegramId: id, productId, amount, paymentMethod: "stars_gift", botId: botId ?? undefined });
    const recipient = STARS_RECIPIENT_USERNAME || botUsername;

    await ctx.replyWithHTML(
      `🎁 <b>Оплата Stars подарком</b>\n\n📦 Товар: ${product.name}\n💰 Сумма: ${formatMoney(amount)}\n⭐ Подарок: <b>${GIFT_STARS_AMOUNT} ⭐</b>\n\n🎁 Отправьте подарок на ${GIFT_STARS_AMOUNT} ⭐ пользователю:\n@${recipient}\n\n❗ ID заказа: <b>${order.id}</b>\n\nПосле отправки нажмите кнопку:`,
      Markup.inlineKeyboard([
        [Markup.button.callback("✅ Я отправил подарок", `stars_sent_${order.id}`)],
        [Markup.button.callback("❌ Отмена", "back_to_shop")],
      ])
    );
  });

  bot.action(/^stars_sent_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const orderId = parseInt((ctx.match as RegExpMatchArray)[1]);
    const { id } = ctx.from;

    await notifyOwners(
      `⭐ <b>Запрос подтверждения Stars-оплаты</b>\n\n👤 Пользователь: ${id}\n🆔 Заказ: #${orderId}\n\nПодтвердите командой: /admin_confirm_order ${orderId}`
    );
    for (const adminId of FULL_ADMIN_IDS) {
      try {
        const mainBot = getBotInstance(null) ?? bot;
        await mainBot.telegram.sendMessage(adminId, `Подтвердить заказ #${orderId}:`, {
          ...Markup.inlineKeyboard([[Markup.button.callback(`✅ Подтвердить #${orderId}`, `admin_confirm_${orderId}`)]]),
        });
      } catch {
        // недоступен
      }
    }
    await ctx.reply(`✅ Запрос отправлен!\n\n🆔 Заказ: #${orderId}\n\nОжидайте подтверждения (до 24 часов).`);
  });

  bot.action(/^admin_confirm_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const orderId = parseInt((ctx.match as RegExpMatchArray)[1]);
    const { id } = ctx.from;
    if (!isOwner(id)) {
      await ctx.answerCbQuery("⛔ Доступ запрещён");
      return;
    }
    const order = await getOrderById(orderId);
    if (!order) {
      await ctx.reply(`❌ Заказ #${orderId} не найден.`);
      return;
    }
    await deliverOrder(bot, orderId, order.buyerTelegramId, botId, botUsername);
    await ctx.reply(`✅ Заказ #${orderId} подтверждён и доставлен.`);
  });

  // ─── Реф. ссылка (только в главном боте) ──────────────────────────────────
  async function sendMyLink(ctx: Context) {
    if (!isMain) {
      await ctx.replyWithHTML(
        `🔗 Реферальная ссылка доступна только в основном боте.\n\n👉 ${MAIN_BOT_URL}`
      );
      return;
    }
    const { id } = ctx.from!;
    const link = await getReferralLink(id);
    if (!link) {
      await ctx.reply("⚠️ Реферальная ссылка не найдена. Используйте /start");
      return;
    }
    const refUrl = refUrlFor(link.code);
    const balance = await getReferralBalance(id);
    const totalRefPurchases = parseFloat(balance?.totalRefPurchases?.toString() ?? "0");
    const currentPercent = calcDynamicCommissionPercent(totalRefPurchases);
    const breakdown = await getReferralBreakdown(id);

    await ctx.replyWithHTML(
      `🔗 <b>Ваша реферальная ссылка</b>\n\n${refUrl}\n\n` +
        `📊 Статистика\n👆 Кликов: ${link.clickCount}\n👥 Привлечено: ${link.referredCount}\n` +
        `   ├ по ссылке: ${breakdown.linkRefs}\n   └ через ботов: ${breakdown.botRefs}\n\n` +
        `💹 Текущая комиссия: <b>${currentPercent}%</b>\n` +
        (totalRefPurchases < 5000
          ? `📈 До повышения до 50%: ещё ${formatMoney(5000 - totalRefPurchases)}\n`
          : `🎉 Максимальный уровень активирован!\n`)
    );
  }
  bot.command("mylink", async (ctx) => {
    const { id, username, first_name } = ctx.from;
    await getOrCreateUser(id, username, first_name, undefined, undefined, botId);
    await sendMyLink(ctx);
  });
  bot.action("menu_mylink", async (ctx) => {
    await ctx.answerCbQuery();
    await sendMyLink(ctx);
  });

  // ─── Статистика ───────────────────────────────────────────────────────────
  async function sendMyStats(ctx: Context) {
    const { id, username, first_name } = ctx.from!;
    await ensureReferralBalanceRow(id, username, first_name);
    const [link, earned, balance] = await Promise.all([
      getReferralLink(id),
      getEarningsByTelegramId(id),
      getReferralBalance(id),
    ]);
    const refUrl = link ? refUrlFor(link.code) : "—";
    const totalRefPurchases = parseFloat(balance?.totalRefPurchases?.toString() ?? "0");
    const currentPercent = calcDynamicCommissionPercent(totalRefPurchases);
    const rank = await getUserLeaderboardRank(id);

    let nextInfo = "";
    if (totalRefPurchases < 5000) {
      nextInfo = `📈 До 50%: ${formatMoney(5000 - totalRefPurchases)}\n`;
    } else {
      const step = Math.floor((totalRefPurchases - 5000) / 1000);
      const nextThreshold = 5000 + (step + 1) * 1000;
      nextInfo = `📈 До ${50 + step + 1}%: ${formatMoney(nextThreshold - totalRefPurchases)}\n`;
    }

    await ctx.replyWithHTML(
      `📊 <b>Ваша статистика</b>\n\n` +
        (isMain ? `🔗 Реф. ссылка: ${refUrl}\n` : `🤖 Основной бот: ${MAIN_BOT_URL}\n`) +
        `👥 Привлечено: ${link?.referredCount ?? 0}\n👆 Кликов: ${link?.clickCount ?? 0}\n\n` +
        `💰 Всего заработано: <b>${formatMoney(earned?.totalEarned ?? 0)}</b>\n💎 Текущий баланс: <b>${formatMoney(balance?.balanceRub ?? 0)}</b>\n📤 Выведено: ${formatMoney(balance?.totalWithdrawn ?? 0)}\n\n` +
        `💹 Комиссия: <b>${currentPercent}%</b>\n${nextInfo}\n🏆 Место в рейтинге: #${rank}`
    );
  }
  bot.command("mystats", async (ctx) => {
    const { id, username, first_name } = ctx.from;
    await getOrCreateUser(id, username, first_name, undefined, undefined, botId);
    await sendMyStats(ctx);
  });
  bot.action("menu_mystats", async (ctx) => {
    await ctx.answerCbQuery();
    await sendMyStats(ctx);
  });

  // ─── Баланс ───────────────────────────────────────────────────────────────
  async function sendBalance(ctx: Context) {
    const { id, username, first_name } = ctx.from!;
    await ensureReferralBalanceRow(id, username, first_name);
    const balance = await getReferralBalance(id);
    const balanceRub = parseFloat(balance?.balanceRub?.toString() ?? "0");
    const totalWithdrawn = parseFloat(balance?.totalWithdrawn?.toString() ?? "0");
    const totalRefPurchases = parseFloat(balance?.totalRefPurchases?.toString() ?? "0");
    const currentPercent = calcDynamicCommissionPercent(totalRefPurchases);
    const usdRate = await getLiveUsdRate();
    const balanceUsdt = (balanceRub / usdRate).toFixed(2);

    await ctx.replyWithHTML(
      `💰 <b>Ваш баланс</b>\n\n💎 Доступно: <b>${formatMoney(balanceRub)}</b> (~${balanceUsdt} USDT)\n📤 Выведено: ${formatMoney(totalWithdrawn)}\n\n` +
        `💹 Комиссия: ${currentPercent}%\n📊 Объём покупок рефералов: ${formatMoney(totalRefPurchases)}\n\n` +
        (isMain
          ? balanceRub >= 100
            ? `✅ Минимальная сумма вывода достигнута!\n/withdraw — вывести средства`
            : `⏳ Минимум для вывода: 100 ₽ (нужно ещё ${formatMoney(100 - balanceRub)})`
          : `🔗 Для вывода перейдите в основной бот: ${MAIN_BOT_URL}`)
    );
  }
  bot.command("balance", async (ctx) => {
    const { id, username, first_name } = ctx.from;
    await getOrCreateUser(id, username, first_name, undefined, undefined, botId);
    await sendBalance(ctx);
  });
  bot.action("menu_balance", async (ctx) => {
    await ctx.answerCbQuery();
    await sendBalance(ctx);
  });

  // ─── Вывод (только главный бот) ───────────────────────────────────────────
  async function sendWithdraw(ctx: Context) {
    if (!isMain) {
      await ctx.replyWithHTML(`💸 Вывод средств доступен только в основном боте.\n\n👉 ${MAIN_BOT_URL}`);
      return;
    }
    const { id, username, first_name } = ctx.from!;
    await ensureReferralBalanceRow(id, username, first_name);
    const balance = await getReferralBalance(id);
    const balanceRub = parseFloat(balance?.balanceRub?.toString() ?? "0");

    if (balanceRub < 100) {
      await ctx.replyWithHTML(
        `❌ Недостаточно средств.\n\n💎 Текущий баланс: <b>${formatMoney(balanceRub)}</b>\n📏 Минимум: 100 ₽`
      );
      return;
    }

    const usdRate = await getLiveUsdRate();
    const officialRate = await getOfficialUsdRate();
    const balanceUsdt = rubToUsdt(balanceRub, usdRate);

    await ctx.replyWithHTML(
      `💸 <b>Вывод средств</b>\n\n💎 Доступно: <b>${formatMoney(balanceRub)}</b>\n💵 USDT: ~${balanceUsdt}\n\n💱 Закупочный курс: ${usdRate} ₽/$ (ЦБ: ${officialRate} ₽)\n\n⏰ Срок обработки: до 48 часов\n💳 Выплата в USDT через CryptoBot\n\nПодтвердите вывод:`,
      Markup.inlineKeyboard([
        [Markup.button.callback(`✅ Вывести ${formatMoney(balanceRub)}`, `confirm_withdraw_${balanceRub}_${balanceUsdt}_${usdRate}`)],
        [Markup.button.callback("❌ Отмена", "cancel_withdraw")],
      ])
    );
  }
  bot.command("withdraw", async (ctx) => {
    const { id, username, first_name } = ctx.from;
    await getOrCreateUser(id, username, first_name, undefined, undefined, botId);
    await sendWithdraw(ctx);
  });
  bot.action("menu_withdraw", async (ctx) => {
    await ctx.answerCbQuery();
    await sendWithdraw(ctx);
  });

  bot.action(/^confirm_withdraw_(\d+\.?\d*)_(\d+\.?\d*)_(\d+\.?\d*)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const { id, username, first_name } = ctx.from;
    const m = ctx.match as RegExpMatchArray;
    const amountRub = parseFloat(m[1]);
    const amountUsdt = parseFloat(m[2]);
    const rate = parseFloat(m[3]);

    const result = await createWithdrawalRequest({ telegramId: id, username, firstName: first_name, amountRub, amountUsdt, rateUsed: rate });
    if (!result.success) {
      await ctx.reply(`❌ ${result.error}`);
      return;
    }

    await notifyOwners(
      `💸 <b>Новая заявка на вывод #${result.request!.id}</b>\n\n👤 ${displayName(username, first_name)} (${id})\n💰 ${formatMoney(amountRub)} = ${amountUsdt} USDT\n💱 Курс: ${rate} ₽/$\n\n/admin_pay_withdrawal ${result.request!.id} [чек]\n/admin_reject_withdrawal ${result.request!.id}`
    );

    await ctx.replyWithHTML(
      `✅ <b>Заявка принята!</b>\n\n🆔 Заявка: #${result.request!.id}\n💰 Сумма: ${formatMoney(amountRub)}\n💵 USDT: ${amountUsdt}\n\n🕐 Обработка до 48 часов`
    );
    await logAction(id, username, "WITHDRAW_REQUEST", `${amountRub}₽ = ${amountUsdt}USDT`);
  });

  bot.action("cancel_withdraw", async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply("❌ Вывод отменён. /balance — ваш баланс");
  });

  // ─── Топ рефералов ────────────────────────────────────────────────────────
  async function sendTop(ctx: Context) {
    const top = await getTopByRefPurchases(5);
    if (top.length === 0) {
      await ctx.reply("🏆 Рейтинг пуст. Будьте первым!");
      return;
    }
    let text = `🏆 <b>Топ-5 рефералов</b>\n\n`;
    top.forEach((entry, i) => {
      const name = displayName(entry.username, entry.firstName);
      const totalPurchases = formatMoney(entry.totalRefPurchases);
      const pct = calcDynamicCommissionPercent(parseFloat(entry.totalRefPurchases?.toString() ?? "0"));
      text += `${MEDALS[i]} ${name}\n   💰 ${totalPurchases} | ${pct}%\n\n`;
    });
    await ctx.replyWithHTML(text);
  }
  bot.command("statistics", async (ctx) => {
    const { id, username, first_name } = ctx.from;
    await getOrCreateUser(id, username, first_name, undefined, undefined, botId);
    await sendTop(ctx);
  });
  bot.action("menu_top", async (ctx) => {
    await ctx.answerCbQuery();
    await sendTop(ctx);
  });

  // ─── Профиль (единый для всех ботов, данные из общей БД) ──────────────────
  async function sendProfile(ctx: Context) {
    const { id } = ctx.from!;
    const profile = await getPublicProfile(id);
    if (!profile) {
      await ctx.reply("❌ Профиль не найден. Используйте /start");
      return;
    }
    await ctx.replyWithHTML(
      `👤 <b>Профиль</b>\n\n📛 Имя: ${displayName(profile.username, profile.firstName)}\n📅 В боте с: ${new Date(profile.joinedAt).toLocaleDateString("ru-RU")}\n\n` +
        `🔗 Реф. код: <code>${profile.referralCode ?? "нет"}</code>\n👆 Кликов: ${profile.clickCount}\n👥 Рефералов: ${profile.referredCount} (по ссылке: ${profile.breakdown.linkRefs}, ботов: ${profile.breakdown.botRefs})\n` +
        `🛒 Покупок рефералов: ${profile.refPurchasesCount} на ${formatMoney(profile.refRevenue)}\n💹 Комиссия: ${profile.commissionPercent}%\n🏆 Место в рейтинге: #${profile.rank}`
    );
  }
  bot.command("profile", async (ctx) => {
    const { id, username, first_name } = ctx.from;
    await getOrCreateUser(id, username, first_name, undefined, undefined, botId);
    await sendProfile(ctx);
  });
  bot.action("menu_profile", async (ctx) => {
    await ctx.answerCbQuery();
    await sendProfile(ctx);
  });

  // ─── Пользовательское соглашение ──────────────────────────────────────────
  bot.action("menu_tos", async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.replyWithHTML(TERMS_OF_SERVICE);
  });
  bot.command("tos", async (ctx) => {
    await ctx.replyWithHTML(TERMS_OF_SERVICE);
  });

  // ─── Поддержка ────────────────────────────────────────────────────────────
  bot.action("menu_support", async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.replyWithHTML(
      `🆘 <b>Поддержка</b>\n\nВыберите тему обращения:`,
      Markup.inlineKeyboard([
        [Markup.button.callback("💳 Проблема с оплатой", "ticket_cat_payment")],
        [Markup.button.callback("📦 Проблема с товаром", "ticket_cat_product")],
        [Markup.button.callback("🤖 Технический вопрос", "ticket_cat_support")],
        [Markup.button.callback("❓ Другое", "ticket_cat_other")],
      ])
    );
  });

  for (const cat of ["payment", "product", "support", "other"] as const) {
    const labels: Record<string, string> = {
      payment: "Проблема с оплатой",
      product: "Проблема с товаром",
      support: "Технический вопрос",
      other: "Другое",
    };
    bot.action(`ticket_cat_${cat}`, async (ctx) => {
      await ctx.answerCbQuery();
      const { id } = ctx.from;
      await setUserState(id, "support_await_message", { category: cat });
      await ctx.reply(`✍️ Опишите вашу проблему (тема: ${labels[cat]}):`);
    });
  }

  // ─── Создание собственного бота (только главный бот) ─────────────────────
  if (isMain) {
    bot.command("createbot", async (ctx) => {
      const { id } = ctx.from;
      await setUserState(id, "createbot_await_token", {});
      await ctx.replyWithHTML(
        `🤖 <b>Создание собственного бота</b>\n\n` +
          `1. Откройте @BotFather → /newbot → придумайте имя и username\n` +
          `2. Скопируйте токен вида <code>123456789:AAExampleToken</code>\n` +
          `3. Отправьте его сюда\n\n` +
          `Ваш бот будет работать так же, как этот: магазин, поддержка. ` +
          `Все, кто напишет /start вашему боту, автоматически станут вашими рефералами!\n\n` +
          `⚠️ Реферальная ссылка и вывод доступны только в этом (главном) боте.\n\n` +
          `Отправьте /cancel для отмены.`
      );
    });

    bot.command("mybots", async (ctx) => {
      const { id } = ctx.from;
      const list = await getManagedBotsByOwner(id);
      if (list.length === 0) {
        await ctx.reply("У вас нет созданных ботов. Используйте /createbot");
        return;
      }
      let text = `🤖 <b>Ваши боты (${list.length})</b>\n\n`;
      for (const b of list) {
        text += `${b.isActive ? "✅" : "⛔️"} @${b.botUsername}\n   Создан: ${new Date(b.createdAt).toLocaleDateString("ru-RU")}\n   /bot_settings ${b.id}\n\n`;
      }
      await ctx.replyWithHTML(text);
    });

    bot.hears(/^\/bot_settings (\d+)$/, async (ctx) => {
      const { id } = ctx.from;
      const botRowId = parseInt(ctx.match[1]);
      const botRow = await getManagedBotById(botRowId);
      if (!botRow) return ctx.reply("❌ Бот не найден.");
      if (botRow.ownerTelegramId !== id && !isOwner(id)) return ctx.reply("⛔ Нет доступа.");

      const balance = await getReferralBalance(id);
      const commPercent = parseFloat(balance?.commissionPercent?.toString() ?? "40");
      const maxCoupon = Math.floor(commPercent / 5) * 5;

      await ctx.replyWithHTML(
        `⚙️ <b>Настройки бота @${botRow.botUsername}</b>\n\n` +
          `Что можно настроить:\n` +
          `• /setwelcome_bot ${botRow.id} — изменить приветствие\n` +
          `• /addchannel_bot ${botRow.id} <@channel> — добавить обязательный канал\n` +
          `• /delchannel_bot ${botRow.id} <@channel> — удалить канал\n` +
          `• /setcoupon_bot ${botRow.id} <процент> — купонная скидка (макс. ${maxCoupon}%, кратно 5)\n\n` +
          `Текущая скидка купона: ${botRow.couponDiscountPercent}%\n` +
          `Каналы: ${((botRow.requiredChannels as string[]) ?? []).join(", ") || "нет"}`
      );
    });

    bot.hears(/^\/setwelcome_bot (\d+)$/, async (ctx) => {
      const { id } = ctx.from;
      const botRowId = parseInt(ctx.match[1]);
      const botRow = await getManagedBotById(botRowId);
      if (!botRow) return ctx.reply("❌ Бот не найден.");
      if (botRow.ownerTelegramId !== id && !isOwner(id)) return ctx.reply("⛔ Нет доступа.");
      await setUserState(id, "setwelcome_bot", { botRowId });
      await ctx.reply(
        `✏️ Отправьте новый текст приветствия для @${botRow.botUsername}.\n\nПеременные: {name} — имя, {ref_url} — реф. ссылка.`
      );
    });

    bot.hears(/^\/addchannel_bot (\d+) (.+)$/, async (ctx) => {
      const { id } = ctx.from;
      const botRowId = parseInt(ctx.match[1]);
      const channelId = ctx.match[2].trim();
      const botRow = await getManagedBotById(botRowId);
      if (!botRow) return ctx.reply("❌ Бот не найден.");
      if (botRow.ownerTelegramId !== id && !isOwner(id)) return ctx.reply("⛔ Нет доступа.");
      const channels = [...((botRow.requiredChannels as string[]) ?? [])];
      if (!channels.includes(channelId)) channels.push(channelId);
      await setManagedBotRequiredChannels(botRowId, channels);
      await ctx.reply(`✅ Канал ${channelId} добавлен для @${botRow.botUsername}.`);
    });

    bot.hears(/^\/delchannel_bot (\d+) (.+)$/, async (ctx) => {
      const { id } = ctx.from;
      const botRowId = parseInt(ctx.match[1]);
      const channelId = ctx.match[2].trim();
      const botRow = await getManagedBotById(botRowId);
      if (!botRow) return ctx.reply("❌ Бот не найден.");
      if (botRow.ownerTelegramId !== id && !isOwner(id)) return ctx.reply("⛔ Нет доступа.");
      const channels = ((botRow.requiredChannels as string[]) ?? []).filter((c) => c !== channelId);
      await setManagedBotRequiredChannels(botRowId, channels);
      await ctx.reply(`✅ Канал ${channelId} удалён.`);
    });

    bot.hears(/^\/setcoupon_bot (\d+) (\d+)$/, async (ctx) => {
      const { id } = ctx.from;
      const botRowId = parseInt(ctx.match[1]);
      const percent = parseInt(ctx.match[2]);
      const botRow = await getManagedBotById(botRowId);
      if (!botRow) return ctx.reply("❌ Бот не найден.");
      if (botRow.ownerTelegramId !== id && !isOwner(id)) return ctx.reply("⛔ Нет доступа.");

      const balance = await getReferralBalance(id);
      const commPercent = parseFloat(balance?.commissionPercent?.toString() ?? "40");
      const maxCoupon = Math.floor(commPercent / 5) * 5;

      if (percent % 5 !== 0) return ctx.reply("⚠️ Процент должен быть кратен 5 (10, 15, 20...)");
      if (percent > maxCoupon) return ctx.reply(`⚠️ Максимально допустимая скидка: ${maxCoupon}%`);
      if (percent < 0) return ctx.reply("⚠️ Процент не может быть отрицательным.");

      await setManagedBotCouponDiscount(botRowId, percent);
      await ctx.reply(`✅ Купонная скидка для @${botRow.botUsername}: ${percent}%. Вы будете получать ${commPercent - percent}% вместо ${commPercent}%.`);
    });

    bot.action("menu_createbot", async (ctx) => {
      await ctx.answerCbQuery();
      const { id } = ctx.from;
      await setUserState(id, "createbot_await_token", {});
      await ctx.replyWithHTML(
        `🤖 <b>Создание собственного бота</b>\n\nОтправьте токен бота, полученный от @BotFather.\n\nОтправьте /cancel для отмены.`
      );
    });
  }

  bot.command("cancel", async (ctx) => {
    await clearUserState(ctx.from.id);
    await ctx.reply("❌ Действие отменено.");
  });

  // ─── Иерархия админов (только главный бот, только владелец) ──────────────
  bot.command("addadmin", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return ctx.reply("⛔ Только главный владелец может добавлять админов.");
    const parts = ctx.message.text.split(" ");
    const targetId = parseInt(parts[1]);
    const role = (parts[2] === "co_admin" ? "co_admin" : "support") as "support" | "co_admin";
    if (!targetId) return ctx.reply("Использование: /addadmin <telegram_id> [support|co_admin]");
    if (isOwner(targetId)) return ctx.reply("Это уже владелец.");
    await addAdminToDb(targetId, undefined, id, role);
    await ctx.reply(`✅ ${targetId} назначен ${role === "co_admin" ? "со-администратором" : "поддержкой"}.`);
    try {
      const mainBot = getBotInstance(null) ?? bot;
      await mainBot.telegram.sendMessage(
        targetId,
        `🎉 Вас назначили ${role === "co_admin" ? "со-администратором" : "поддержкой"}!\n\nОтвечайте пользователям: /reply <id_тикета> <текст>\nСписок тикетов: /tickets`
      );
    } catch {
      // пользователь ещё не запускал бота
    }
  });

  bot.command("deladmin", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return ctx.reply("⛔ Только главный владелец может удалять админов.");
    const targetId = parseInt(ctx.message.text.split(" ")[1]);
    if (!targetId) return ctx.reply("Использование: /deladmin <telegram_id>");
    if (isOwner(targetId)) return ctx.reply("⛔ Владельца удалить нельзя.");
    await removeAdminFromDb(targetId);
    await ctx.reply(`✅ ${targetId} больше не в команде.`);
  });

  bot.command("admins", async (ctx) => {
    const { id } = ctx.from;
    if (!(await isAdminOrOwner(id))) return;
    const list = await getAdminList();
    const ownersText = FULL_ADMIN_IDS.map((o) => `👑 ${o}${o === OWNER_ID ? " (главный)" : ""}`).join("\n");
    const adminsText = list.length
      ? list
          .map((a) => `${a.role === "co_admin" ? "🔧" : "🎧"} ${a.telegramId}${a.username ? " @" + a.username : ""} (${a.role})`)
          .join("\n")
      : "Других админов пока нет.";
    await ctx.replyWithHTML(`${ownersText}\n\n${adminsText}`);
  });

  // ─── /admin — панель владельца ────────────────────────────────────────────
  bot.command("admin", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    await ctx.replyWithHTML(
      `🔧 <b>Панель администратора</b>\n\n` +
        `<b>Товары:</b>\n/admin_products — список\n/admin_add_product — добавить\n\n` +
        `<b>Купоны:</b>\n/admin_coupons — список\n/admin_add_coupon — добавить\n\n` +
        `<b>Статистика и пользователи:</b>\n/admin_stats — статистика\n/admin_users — пользователи\n/admin_orders — заказы\n\n` +
        `<b>Финансы:</b>\n/admin_withdrawals — заявки на вывод\n\n` +
        `<b>Боты:</b>\n/admin_bots — все созданные боты\n\n` +
        `<b>Команда:</b>\n/addadmin <id> — добавить\n/deladmin <id> — удалить\n/admins — список\n\n` +
        `<b>Настройки:</b>\n/setwelcome — изменить приветствие\n/addchannel — добавить обяз. канал\n/delchannel — удалить канал\n/channels — список каналов\n\n` +
        `<b>Тикеты:</b>\n/tickets — открытые обращения`
    );
  });

  bot.command("admin_products", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    const prods = await getAllProductsAdmin();
    if (prods.length === 0) return ctx.reply("Товаров нет. /admin_add_product");
    let text = `📦 <b>Товары (${prods.length})</b>\n\n`;
    for (const p of prods) {
      text += `${p.isActive ? "✅" : "⛔️"} #${p.id} ${p.name} — ${formatMoney(p.price)} (${p.productType})\n`;
      if (p.channelId) text += `   📢 Канал: ${p.channelId}\n`;
      text += `   /admin_toggle_product ${p.id}\n\n`;
    }
    await ctx.replyWithHTML(text);
  });

  bot.hears(/^\/admin_toggle_product (\d+)$/, async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    const productId = parseInt(ctx.match[1]);
    const product = await getProductById(productId);
    if (!product) return ctx.reply("❌ Товар не найден.");
    if (product.isActive) {
      await deactivateProduct(productId);
      await ctx.reply(`⛔️ Товар #${productId} скрыт.`);
    } else {
      await activateProduct(productId);
      await ctx.reply(`✅ Товар #${productId} активирован.`);
    }
  });

  bot.command("admin_add_product", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    await setUserState(id, "admin_add_product_name", {});
    await ctx.reply("Шаг 1/5: Введите название товара:");
  });

  bot.command("admin_coupons", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    const list = await getAllCoupons();
    if (list.length === 0) return ctx.reply("Купонов нет. /admin_add_coupon");
    let text = `🏷 <b>Купоны (${list.length})</b>\n\n`;
    for (const c of list) {
      const discount = c.discountType === "fixed" ? `${formatMoney(c.discountFixed)}` : `${c.discountPercent}%`;
      text += `${c.isActive ? "✅" : "⛔️"} <code>${c.code}</code> — ${discount} (${c.usageCount}/${c.usageLimit || "∞"})\n`;
    }
    await ctx.replyWithHTML(text);
  });

  bot.command("admin_add_coupon", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    await setUserState(id, "admin_add_coupon_code", {});
    await ctx.reply("Шаг 1/5: Введите код купона (например: SALE20):");
  });

  bot.command("admin_stats", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    const stats = await getTotalStats();
    await ctx.replyWithHTML(
      `📊 <b>Полная статистика</b>\n\n👥 Пользователей: ${stats.users}\n🔗 Реф. ссылок: ${stats.links}\n🤖 Активных ботов: ${stats.activeBots}\n` +
        `🛒 Покупок: ${stats.purchases}\n✅ Оплаченных заказов: ${stats.paidOrders}\n💰 Выручка: ${formatMoney(stats.ordersRevenue)}\n` +
        `💵 Общая выручка: ${formatMoney(stats.totalRevenue)}\n💎 Комиссий: ${formatMoney(stats.totalCommissions)}\n📤 Выплачено: ${formatMoney(stats.totalPaidOut)}\n` +
        `⏳ Ожид. выводов: ${stats.pendingWithdrawals}\n🆘 Открытых тикетов: ${stats.openTickets}`
    );
  });

  bot.command("admin_users", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    const allUsers = await getAllUsers();
    let text = `👥 <b>Пользователи (${allUsers.length})</b>\n\n`;
    for (const u of allUsers.slice(0, 15)) {
      text += `${displayName(u.username, u.firstName)} (${u.telegramId})\n   ${new Date(u.joinedAt).toLocaleDateString("ru-RU")}\n\n`;
    }
    if (allUsers.length > 15) text += `...и ещё ${allUsers.length - 15}\n`;
    await ctx.replyWithHTML(text);
  });

  bot.command("admin_orders", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    const recentOrders = await getRecentOrders(10);
    if (recentOrders.length === 0) return ctx.reply("📋 Заказов нет.");
    let text = `📋 <b>Последние заказы</b>\n\n`;
    for (const o of recentOrders) {
      const statusEmoji = o.status === "paid" ? "✅" : o.status === "pending" ? "⏳" : "❌";
      text += `${statusEmoji} #${o.id} — ${formatMoney(o.amount)}\n   👤 ${o.buyerTelegramId} | ${o.paymentMethod}\n   📅 ${new Date(o.createdAt).toLocaleDateString("ru-RU")}\n`;
      if (o.status === "pending") text += `   /admin_confirm_order ${o.id}\n`;
      text += "\n";
    }
    await ctx.replyWithHTML(text);
  });

  bot.hears(/^\/admin_confirm_order (\d+)$/, async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    const orderId = parseInt(ctx.match[1]);
    const order = await getOrderById(orderId);
    if (!order) return ctx.reply(`❌ Заказ #${orderId} не найден.`);
    await deliverOrder(bot, orderId, order.buyerTelegramId, botId, botUsername);
    await ctx.reply(`✅ Заказ #${orderId} выполнен.`);
  });

  bot.command("admin_withdrawals", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    const pending = await getPendingWithdrawals();
    if (pending.length === 0) return ctx.reply("✅ Заявок на вывод нет.");
    let text = `⏳ <b>Ожидают вывода (${pending.length})</b>\n\n`;
    for (const wd of pending) {
      text += `#${wd.id} — ${displayName(wd.username, wd.firstName)} (${wd.telegramId})\n   💰 ${formatMoney(wd.amountRub)} = ${wd.amountUsdt} USDT\n   💱 Курс: ${wd.rateUsed} ₽/$\n   /admin_pay_withdrawal ${wd.id} [чек]\n   /admin_reject_withdrawal ${wd.id}\n\n`;
    }
    await ctx.replyWithHTML(text);
  });

  bot.hears(/^\/admin_pay_withdrawal (\d+)(.*)$/, async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    const wdId = parseInt(ctx.match[1]);
    const cryptoCheck = ctx.match[2]?.trim() || undefined;
    const req = await processWithdrawal(wdId, "paid", cryptoCheck, "Выплачено администратором");
    if (!req) return ctx.reply(`❌ Заявка #${wdId} не найдена.`);
    try {
      const mainBot = getBotInstance(null) ?? bot;
      await mainBot.telegram.sendMessage(
        req.telegramId,
        `✅ Выплата произведена!\n\n🆔 Заявка: #${wdId}\n💰 Сумма: ${formatMoney(req.amountRub)}\n💵 USDT: ${req.amountUsdt}\n` +
          (cryptoCheck ? `🎁 Чек: ${cryptoCheck}\n` : "") +
          `\nСпасибо! /balance`
      );
    } catch {
      // недоступен
    }
    await ctx.reply(`✅ Заявка #${wdId} выплачена.`);
  });

  bot.hears(/^\/admin_reject_withdrawal (\d+)(.*)$/, async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    const wdId = parseInt(ctx.match[1]);
    const note = ctx.match[2]?.trim() || "Отклонено администратором";
    const req = await processWithdrawal(wdId, "rejected", undefined, note);
    if (!req) return ctx.reply(`❌ Заявка #${wdId} не найдена.`);
    try {
      const mainBot = getBotInstance(null) ?? bot;
      await mainBot.telegram.sendMessage(
        req.telegramId,
        `❌ Заявка на вывод отклонена\n\n🆔 Заявка: #${wdId}\n💰 Сумма: ${formatMoney(req.amountRub)} (возвращена на баланс)\n📝 Причина: ${note}\n\n/balance`
      );
    } catch {
      // недоступен
    }
    await ctx.reply(`❌ Заявка #${wdId} отклонена. Средства возвращены.`);
  });

  bot.command("admin_bots", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    const list = await getAllManagedBots();
    if (list.length === 0) return ctx.reply("Пока никто не создал своего бота.");
    let text = `🤖 <b>Созданные боты (${list.length})</b>\n\n`;
    for (const b of list) {
      text += `${b.isActive ? "✅" : "⛔️"} @${b.botUsername} — владелец ${b.ownerTelegramId}${b.ownerUsername ? " (@" + b.ownerUsername + ")" : ""}\n`;
    }
    await ctx.replyWithHTML(text);
  });

  // ─── Настройка приветствия ─────────────────────────────────────────────────
  bot.command("setwelcome", async (ctx) => {
    const { id } = ctx.from;
    const isBotOwner = !isMain ? (await getManagedBotById(botId!))?.ownerTelegramId === id : false;
    if (!isOwner(id) && !isBotOwner) return ctx.reply("⛔ Только владелец бота может изменить приветствие.");
    await setUserState(id, "await_welcome_text", {});
    await ctx.replyWithHTML(
      `✏️ Отправьте новый текст приветствия.\n\nПеременные: <code>{name}</code> — имя, <code>{ref_url}</code> — реф. ссылка.`
    );
  });

  // ─── Управление обязательными каналами ────────────────────────────────────
  bot.command("addchannel", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return ctx.reply("⛔ Только главный администратор.");
    const parts = ctx.message.text.split(" ");
    const channelId = parts[1];
    if (!channelId) return ctx.reply("Использование: /addchannel @channel_username");
    await addRequiredChannel(channelId);
    await ctx.reply(`✅ Канал ${channelId} добавлен. Теперь все пользователи должны быть подписаны.`);
  });

  bot.command("delchannel", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return ctx.reply("⛔ Только главный администратор.");
    const channelId = ctx.message.text.split(" ")[1];
    if (!channelId) return ctx.reply("Использование: /delchannel @channel_username");
    await removeRequiredChannel(channelId);
    await ctx.reply(`✅ Канал ${channelId} удалён.`);
  });

  bot.command("channels", async (ctx) => {
    const { id } = ctx.from;
    if (!isOwner(id)) return;
    const channels = await getRequiredChannels();
    if (channels.length === 0) return ctx.reply("Обязательных каналов нет.");
    const text = channels.map((c) => `• ${c.channelId}${c.channelTitle ? " (" + c.channelTitle + ")" : ""}`).join("\n");
    await ctx.reply(`📢 Обязательные каналы:\n\n${text}`);
  });

  // ─── Тикеты поддержки ─────────────────────────────────────────────────────
  bot.command("tickets", async (ctx) => {
    const { id } = ctx.from;
    if (!(await isAdminOrOwner(id))) return;
    const list = await getOpenTickets();
    if (list.length === 0) {
      await ctx.reply("✅ Открытых обращений нет.");
      return;
    }
    let text = `🆘 <b>Обращения (${list.length})</b>\n\n`;
    for (const t of list) {
      const statusEmoji = t.status === "open" ? "🟦" : "🟡";
      text += `${statusEmoji} #${t.id} — ${displayName(t.fromUsername, t.fromFirstName)} (${t.fromTelegramId})\n   Тема: ${t.category || "support"} | Бот: ${t.botUsername ?? "главный"}\n   ${t.status === "claimed" ? `Взял: @${t.claimedByUsername ?? t.claimedByAdminId}` : "Ожидает"}\n   /reply ${t.id} <текст>\n\n`;
    }
    await ctx.replyWithHTML(text);
  });

  bot.action(/^ticket_claim_(\d+)$/, async (ctx) => {
    const ticketId = parseInt((ctx.match as RegExpMatchArray)[1]);
    const { id, username } = ctx.from;
    if (!(await isAdminOrOwner(id))) {
      await ctx.answerCbQuery("⛔ Только для команды поддержки");
      return;
    }
    const ticket = await claimTicket(ticketId, id, username);
    if (!ticket) {
      await ctx.answerCbQuery("⚠️ Уже взято другим специалистом");
      return;
    }
    await ctx.answerCbQuery("✅ Тикет взят в работу!");

    try {
      await ctx.editMessageText(
        `✅ Тикет #${ticketId} взят вами (@${username ?? id}).\n\nОтвечайте: /reply ${ticketId} <текст>\nЗакрыть: /close ${ticketId}`
      );
    } catch {
      // сообщение уже изменено
    }

    // Убрать кнопку у других админов
    const notified = (ticket.notifiedMessages as Record<string, number>) ?? {};
    const mainBot = getBotInstance(null) ?? bot;
    for (const [adminIdStr, msgId] of Object.entries(notified)) {
      const adminIdNum = parseInt(adminIdStr);
      if (adminIdNum === id) continue;
      try {
        await mainBot.telegram.editMessageText(
          adminIdNum,
          msgId,
          undefined,
          `🔒 Тикет #${ticketId} взят специалистом @${username ?? id}.`
        );
      } catch {
        // не удалось
      }
    }

    // Уведомить пользователя через главного бота
    await sendViaTicketBot(
      ticket.botId,
      ticket.fromTelegramId,
      "🟢 Специалист поддержки подключился к диалогу! Пожалуйста, оставайтесь на связи."
    );
  });

  bot.hears(/^\/reply (\d+) ([\s\S]+)$/, async (ctx) => {
    const { id, username } = ctx.from;
    if (!(await isAdminOrOwner(id))) return;
    const ticketId = parseInt(ctx.match[1]);
    const replyText = ctx.match[2];

    const ticket = await getTicketById(ticketId);
    if (!ticket) return ctx.reply("❌ Тикет не найден.");
    if (ticket.status === "closed") return ctx.reply("⚠️ Тикет уже закрыт.");

    if (!ticket.claimedByAdminId) {
      await claimTicket(ticketId, id, username);
    } else if (ticket.claimedByAdminId !== id && !isOwner(id)) {
      return ctx.reply(`⛔ Тикет уже занят @${ticket.claimedByUsername ?? ticket.claimedByAdminId}.`);
    }

    // Ответ пользователю через главного бота
    const sent = await sendViaTicketBot(ticket.botId, ticket.fromTelegramId, `💬 Ответ поддержки:\n\n${replyText}`);
    await addSupportMessage({ ticketId, senderTelegramId: id, senderRole: "admin", senderUsername: username, text: replyText });

    if (sent) await ctx.reply("✅ Отправлено.");
    else await ctx.reply("❌ Не удалось отправить — пользователь недоступен.");
  });

  bot.hears(/^\/close (\d+)$/, async (ctx) => {
    const { id } = ctx.from;
    if (!(await isAdminOrOwner(id))) return;
    const ticketId = parseInt(ctx.match[1]);
    const ticket = await getTicketById(ticketId);
    if (!ticket) return ctx.reply("❌ Тикет не найден.");
    await closeTicket(ticketId);
    await sendViaTicketBot(ticket.botId, ticket.fromTelegramId, "✅ Ваше обращение закрыто. Если появятся новые вопросы — просто напишите.");
    await ctx.reply(`✅ Тикет #${ticketId} закрыт.`);
  });

  // ─── Обработка текстовых сообщений (FSM) ──────────────────────────────────
  bot.on("text", async (ctx) => {
    const { id, username, first_name } = ctx.from;
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) return;

    const stateRow = await getUserState(id);
    const state = stateRow?.state;
    const data = ((stateRow?.data ?? {}) as Record<string, unknown>);

    // ── Создание бота ─────────────────────────────────────────────────────
    if (state === "createbot_await_token") {
      if (!isMain) { await clearUserState(id); return; }
      const tokenRegex = /^\d+:[A-Za-z0-9_-]{35,}$/;
      if (!tokenRegex.test(text)) {
        await ctx.reply("⚠️ Неверный формат токена. Он должен выглядеть как: 123456789:AAExampleToken_abc-def");
        return;
      }
      try {
        const tempBot = new Telegraf(text);
        const botInfo = await tempBot.telegram.getMe();
        await clearUserState(id);

        const existing = await getManagedBotsByOwner(id);
        if (existing.some((b) => b.token === text)) {
          await ctx.reply("⚠️ Такой бот уже создан.");
          return;
        }

        const created = await createManagedBot({
          ownerTelegramId: id,
          ownerUsername: username,
          token: text,
          botUsername: botInfo.username ?? "unknown",
          botFirstName: botInfo.first_name,
        });

        if (!created) {
          await ctx.reply("⚠️ Этот токен уже используется другим пользователем.");
          return;
        }

        await ctx.replyWithHTML(
          `✅ <b>Бот создан!</b>\n\n🤖 @${botInfo.username}\n\nЗапуск может занять до 20 секунд.\n\n` +
            `Управление: /mybots\n` +
            `Изменить приветствие: /setwelcome_bot ${created.id}\n` +
            `Добавить канал: /addchannel_bot ${created.id} @channel`
        );

        // Динамический запуск бота
        import("./manager").then(({ launchManagedBot }) => {
          return launchManagedBot(created);
        }).catch((e: unknown) => {
          console.error("Ошибка запуска бота:", e);
        });

        await notifyOwners(
          `🤖 Новый бот создан!\n\n👤 Владелец: ${displayName(username, first_name)} (${id})\n🤖 @${botInfo.username}`
        );
      } catch {
        await ctx.reply("❌ Не удалось проверить токен. Убедитесь, что токен правильный и бот не запущен на другом сервере.");
      }
      return;
    }

    // ── Настройка приветствия (для ботов-копий) ────────────────────────────
    if (state === "setwelcome_bot") {
      const botRowId = data.botRowId as number;
      const botRow = await getManagedBotById(botRowId);
      if (!botRow) { await clearUserState(id); return; }
      if (botRow.ownerTelegramId !== id && !isOwner(id)) { await clearUserState(id); return; }
      await setUserState(id, "setwelcome_bot_await_sticker", { botRowId, welcomeText: text });
      await ctx.reply(
        "Теперь отправьте стикер (или напишите «-» чтобы без стикера):"
      );
      return;
    }

    // ── Ожидание текста приветствия ────────────────────────────────────────
    if (state === "await_welcome_text") {
      const isBotOwner = !isMain ? (await getManagedBotById(botId!))?.ownerTelegramId === id : false;
      if (!isOwner(id) && !isBotOwner) { await clearUserState(id); return; }
      await setUserState(id, "await_welcome_sticker", { welcomeText: text });
      await ctx.reply("Теперь отправьте стикер (или напишите «-» чтобы без стикера):");
      return;
    }

    if (state === "await_welcome_text_nosticker" || (state === "await_welcome_sticker" && text === "-")) {
      const isBotOwner = !isMain ? (await getManagedBotById(botId!))?.ownerTelegramId === id : false;
      if (!isOwner(id) && !isBotOwner) { await clearUserState(id); return; }
      const welcomeText = (data.welcomeText as string) ?? text;
      await clearUserState(id);
      if (isMain) {
        await setBotSetting("welcome_message", welcomeText);
        await setBotSetting("welcome_sticker_id", "");
      } else if (botId) {
        await setManagedBotWelcome(botId, welcomeText, null);
      }
      await ctx.reply("✅ Приветствие обновлено (без стикера).");
      return;
    }

    // ── Купон ──────────────────────────────────────────────────────────────
    if (state === "apply_coupon") {
      const productId = data.productId as number;
      const coupon = await validateCoupon(text, productId);
      await clearUserState(id);
      if (!coupon) {
        await ctx.reply("❌ Купон недействителен или не применим к этому товару.");
        return;
      }
      const product = await getProductById(productId);
      if (!product) return;
      const baseAmount = parseFloat(product.price.toString());
      const discount = calcDiscount(coupon, baseAmount);
      const newAmount = baseAmount - discount;

      await ctx.replyWithHTML(
        `✅ Купон <code>${coupon.code}</code> применён!\n\n` +
          `📦 Товар: ${product.name}\n` +
          `💰 Цена: ${formatMoney(baseAmount)}\n` +
          `🏷 Скидка: ${formatMoney(discount)}\n` +
          `💵 Итого: ${formatMoney(newAmount)}\n\n` +
          `Выберите способ оплаты:`,
        Markup.inlineKeyboard([
          [Markup.button.callback("💳 СБП (+10%)", `pay_sbp_coupon_${productId}_${coupon.code}`)],
          [Markup.button.callback("🏦 Карта РФ (+10%)", `pay_card_coupon_${productId}_${coupon.code}`)],
          [Markup.button.callback("🪙 CryptoBot USDT", `pay_crypto_coupon_${productId}_${coupon.code}`)],
          [Markup.button.callback("◀️ Назад", "back_to_shop")],
        ])
      );
      return;
    }

    // ── Поддержка ──────────────────────────────────────────────────────────
    if (state === "support_await_message") {
      await getOrCreateUser(id, username, first_name, undefined, undefined, botId);
      const category = (data.category as string) ?? "support";

      let ticket = await getOpenTicketForUser(id, botId);
      if (!ticket) {
        ticket = await createSupportTicket({
          botId,
          botUsername: isMain ? undefined : botUsername,
          fromTelegramId: id,
          fromUsername: username,
          fromFirstName: first_name,
          category,
        });
      }

      await addSupportMessage({ ticketId: ticket.id, senderTelegramId: id, senderRole: "user", senderUsername: username, text });
      await clearUserState(id);

      if (ticket.status === "claimed" && ticket.claimedByAdminId) {
        const mainBot = getBotInstance(null) ?? bot;
        try {
          await mainBot.telegram.sendMessage(
            ticket.claimedByAdminId,
            `✉️ Новое сообщение по тикету #${ticket.id} от ${displayName(username, first_name)} (${id}):\n\n${text}\n\nОтветить: /reply ${ticket.id} <текст>`
          );
        } catch {
          // недоступен
        }
      } else {
        // Новый тикет — уведомляем всех
        const allAdmins = [...FULL_ADMIN_IDS, ...(await getAdminList()).map((a) => a.telegramId)];
        const uniqueAdmins = Array.from(new Set(allAdmins));
        const notified: Record<string, number> = {};
        const mainBot = getBotInstance(null) ?? bot;

        for (const adminId of uniqueAdmins) {
          try {
            const sentMsg = await mainBot.telegram.sendMessage(
              adminId,
              `✉️ <b>Новое обращение #${ticket.id}</b>\n\n👤 От: ${displayName(username, first_name)} (${id})\n🤖 Бот: ${isMain ? "главный" : "@" + botUsername}\n📌 Тема: ${category}\n\n💬 ${text}`,
              {
                parse_mode: "HTML",
                ...Markup.inlineKeyboard([[Markup.button.callback("🟦 Онлайн — Взять в работу", `ticket_claim_${ticket.id}`)]]),
              }
            );
            notified[String(adminId)] = sentMsg.message_id;
          } catch {
            // недоступен
          }
        }
        await setTicketNotifiedMessages(ticket.id, notified);
      }

      await ctx.reply("✅ Ваше обращение передано. Специалист поддержки скоро ответит — пожалуйста, оставайтесь на связи.");
      return;
    }

    // ── Товары: добавление (пошагово) ─────────────────────────────────────
    if (state === "admin_add_product_name") {
      if (!isOwner(id)) { await clearUserState(id); return; }
      data.name = text;
      await setUserState(id, "admin_add_product_desc", data);
      await ctx.reply("Шаг 2/5: Введите описание (или «-» пропустить):");
      return;
    }
    if (state === "admin_add_product_desc") {
      if (!isOwner(id)) { await clearUserState(id); return; }
      data.description = text === "-" ? null : text;
      await setUserState(id, "admin_add_product_photo", data);
      await ctx.reply("Шаг 3/5: Отправьте фото товара (или «-» пропустить):");
      return;
    }
    if (state === "admin_add_product_photo" && text === "-") {
      if (!isOwner(id)) { await clearUserState(id); return; }
      data.photoFileId = null;
      await setUserState(id, "admin_add_product_price", data);
      await ctx.reply("Шаг 4/5: Введите цену в рублях (например: 1500):");
      return;
    }
    if (state === "admin_add_product_price") {
      if (!isOwner(id)) { await clearUserState(id); return; }
      const price = parseFloat(text.replace(",", "."));
      if (isNaN(price) || price <= 0) return ctx.reply("⚠️ Введите корректную цену (число > 0).");
      data.price = price;
      await setUserState(id, "admin_add_product_type", data);
      await ctx.replyWithHTML(
        "Шаг 5/5: Выберите тип товара:",
        Markup.inlineKeyboard([
          [Markup.button.callback("🔗 Ссылка-приглашение в канал/чат", "product_type_invite_link")],
          [Markup.button.callback("📄 Цифровой контент (текст)", "product_type_digital")],
        ])
      );
      return;
    }
    if (state === "admin_add_product_channel") {
      if (!isOwner(id)) { await clearUserState(id); return; }
      data.channelId = text;
      const product = await createProduct({
        name: data.name as string,
        description: data.description as string | null,
        photoFileId: data.photoFileId as string | null,
        price: data.price as number,
        productType: "invite_link",
        channelId: text,
      });
      await clearUserState(id);
      await ctx.replyWithHTML(`✅ <b>Товар добавлен!</b>\n\n🆔 ID: ${product.id}\n📦 ${product.name}\n💵 ${formatMoney(product.price)}\n📢 Канал: ${text}\n\n⚠️ Убедитесь, что бот является администратором в ${text}`);
      return;
    }
    if (state === "admin_add_product_digital") {
      if (!isOwner(id)) { await clearUserState(id); return; }
      const product = await createProduct({
        name: data.name as string,
        description: data.description as string | null,
        photoFileId: data.photoFileId as string | null,
        price: data.price as number,
        productType: "digital",
        digitalContent: text,
      });
      await clearUserState(id);
      await ctx.replyWithHTML(`✅ <b>Товар добавлен!</b>\n\n🆔 ID: ${product.id}\n📦 ${product.name}\n💵 ${formatMoney(product.price)}`);
      return;
    }

    // ── Купоны: добавление ────────────────────────────────────────────────
    if (state === "admin_add_coupon_code") {
      if (!isOwner(id)) { await clearUserState(id); return; }
      data.code = text.toUpperCase();
      await setUserState(id, "admin_add_coupon_dtype", data);
      await ctx.replyWithHTML(
        "Шаг 2/5: Тип скидки:",
        Markup.inlineKeyboard([
          [Markup.button.callback("Процент", "coupon_dtype_percent")],
          [Markup.button.callback("Фиксированная сумма", "coupon_dtype_fixed")],
        ])
      );
      return;
    }
    if (state === "admin_add_coupon_discount_value") {
      if (!isOwner(id)) { await clearUserState(id); return; }
      const value = parseFloat(text.replace(",", "."));
      if (isNaN(value) || value <= 0) return ctx.reply("⚠️ Введите корректное число.");
      if (data.discountType === "percent") data.discountPercent = value;
      else data.discountFixed = value;
      await setUserState(id, "admin_add_coupon_ltype", data);
      await ctx.replyWithHTML(
        "Шаг 4/5: Тип ограничения:",
        Markup.inlineKeyboard([
          [Markup.button.callback("По числу активаций", "coupon_ltype_activations")],
          [Markup.button.callback("По сумме скидок", "coupon_ltype_amount")],
          [Markup.button.callback("По времени (дней)", "coupon_ltype_time")],
        ])
      );
      return;
    }
    if (state === "admin_add_coupon_limit_value") {
      if (!isOwner(id)) { await clearUserState(id); return; }
      const value = parseFloat(text.replace(",", "."));
      if (isNaN(value) || value < 0) return ctx.reply("⚠️ Введите корректное число.");

      let expiresAt: Date | undefined;
      if (data.limitType === "time") {
        expiresAt = new Date(Date.now() + value * 24 * 60 * 60 * 1000);
      }

      const coupon = await createCoupon({
        code: data.code as string,
        discountType: data.discountType as string,
        discountPercent: (data.discountPercent as number) ?? 0,
        discountFixed: (data.discountFixed as number) ?? 0,
        limitType: data.limitType as string,
        usageLimit: data.limitType === "activations" ? value : 0,
        maxDiscountAmount: data.limitType === "amount" ? value : 0,
        expiresAt,
      });
      await clearUserState(id);
      await ctx.replyWithHTML(`✅ <b>Купон создан!</b>\n\n🏷 Код: <code>${coupon.code}</code>\n\nСписок: /admin_coupons`);
      return;
    }

    // ── Настройка приветствия (бот-копия) ─────────────────────────────────
    if (state === "setwelcome_bot_await_sticker" && text === "-") {
      const botRowId = data.botRowId as number;
      const welcomeText = data.welcomeText as string;
      const botRow = await getManagedBotById(botRowId);
      if (!botRow) { await clearUserState(id); return; }
      await setManagedBotWelcome(botRowId, welcomeText, null);
      await clearUserState(id);
      await ctx.reply(`✅ Приветствие для @${botRow.botUsername} обновлено.`);
      return;
    }

    // ── Если ничего не подошло — создаём тикет ────────────────────────────
    if (await isAdminOrOwner(id)) return;

    await getOrCreateUser(id, username, first_name, undefined, undefined, botId);

    let ticket = await getOpenTicketForUser(id, botId);
    if (!ticket) {
      ticket = await createSupportTicket({
        botId,
        botUsername: isMain ? undefined : botUsername,
        fromTelegramId: id,
        fromUsername: username,
        fromFirstName: first_name,
        category: "support",
      });
    }

    await addSupportMessage({ ticketId: ticket.id, senderTelegramId: id, senderRole: "user", senderUsername: username, text });

    if (ticket.status === "claimed" && ticket.claimedByAdminId) {
      const mainBot = getBotInstance(null) ?? bot;
      try {
        await mainBot.telegram.sendMessage(
          ticket.claimedByAdminId,
          `✉️ Новое сообщение по тикету #${ticket.id} от ${displayName(username, first_name)} (${id}):\n\n${text}\n\nОтветить: /reply ${ticket.id} <текст>`
        );
      } catch {
        // недоступен
      }
      return;
    }

    const allAdmins = [...FULL_ADMIN_IDS, ...(await getAdminList()).map((a) => a.telegramId)];
    const uniqueAdmins = Array.from(new Set(allAdmins));
    const notified: Record<string, number> = {};
    const mainBot = getBotInstance(null) ?? bot;

    for (const adminId of uniqueAdmins) {
      try {
        const sentMsg = await mainBot.telegram.sendMessage(
          adminId,
          `✉️ <b>Новое обращение #${ticket.id}</b>\n\n👤 От: ${displayName(username, first_name)} (${id})\n🤖 Бот: ${isMain ? "главный" : "@" + botUsername}\n\n💬 ${text}`,
          {
            parse_mode: "HTML",
            ...Markup.inlineKeyboard([[Markup.button.callback("🟦 Онлайн — Взять в работу", `ticket_claim_${ticket.id}`)]]),
          }
        );
        notified[String(adminId)] = sentMsg.message_id;
      } catch {
        // недоступен
      }
    }
    await setTicketNotifiedMessages(ticket.id, notified);
    await ctx.reply("✅ Ваше сообщение передано. Специалист поддержки скоро ответит — пожалуйста, оставайтесь на связи.");
  });

  // ─── Фото ─────────────────────────────────────────────────────────────────
  bot.on("photo", async (ctx) => {
    const { id } = ctx.from;
    const stateRow = await getUserState(id);
    if (!stateRow) return;

    const photos = ctx.message.photo;
    const fileId = photos[photos.length - 1].file_id;

    if (stateRow.state === "admin_add_product_photo") {
      if (!isOwner(id)) { await clearUserState(id); return; }
      const data = (stateRow.data ?? {}) as Record<string, unknown>;
      data.photoFileId = fileId;
      await setUserState(id, "admin_add_product_price", data);
      await ctx.reply("✅ Фото сохранено. Шаг 4/5: Введите цену в рублях:");
      return;
    }
  });

  // ─── Стикеры ──────────────────────────────────────────────────────────────
  bot.on("sticker", async (ctx) => {
    const { id } = ctx.from;
    const stateRow = await getUserState(id);
    if (!stateRow) return;

    const stickerId = ctx.message.sticker.file_id;

    if (stateRow.state === "await_welcome_sticker") {
      const isBotOwner = !isMain ? (await getManagedBotById(botId!))?.ownerTelegramId === id : false;
      if (!isOwner(id) && !isBotOwner) { await clearUserState(id); return; }
      const data = (stateRow.data ?? {}) as Record<string, unknown>;
      const welcomeText = data.welcomeText as string;
      await clearUserState(id);
      if (isMain) {
        await setBotSetting("welcome_message", welcomeText);
        await setBotSetting("welcome_sticker_id", stickerId);
      } else if (botId) {
        await setManagedBotWelcome(botId, welcomeText, stickerId);
      }
      await ctx.reply("✅ Приветствие и стикер сохранены!");
      return;
    }

    if (stateRow.state === "setwelcome_bot_await_sticker") {
      const data = (stateRow.data ?? {}) as Record<string, unknown>;
      const botRowId = data.botRowId as number;
      const welcomeText = data.welcomeText as string;
      const botRow = await getManagedBotById(botRowId);
      if (!botRow) { await clearUserState(id); return; }
      await setManagedBotWelcome(botRowId, welcomeText, stickerId);
      await clearUserState(id);
      await ctx.reply(`✅ Приветствие и стикер для @${botRow.botUsername} сохранены!`);
      return;
    }
  });

  // ─── Inline-кнопки FSM ─────────────────────────────────────────────────────
  bot.action("product_type_invite_link", async (ctx) => {
    await ctx.answerCbQuery();
    const { id } = ctx.from;
    const stateRow = await getUserState(id);
    if (!stateRow || stateRow.state !== "admin_add_product_type") return;
    await setUserState(id, "admin_add_product_channel", stateRow.data as Record<string, unknown>);
    await ctx.reply("Введите ID канала/группы.\nНапример: -1001234567890\n\n⚠️ Бот должен быть администратором в этом канале!");
  });

  bot.action("product_type_digital", async (ctx) => {
    await ctx.answerCbQuery();
    const { id } = ctx.from;
    const stateRow = await getUserState(id);
    if (!stateRow || stateRow.state !== "admin_add_product_type") return;
    await setUserState(id, "admin_add_product_digital", stateRow.data as Record<string, unknown>);
    await ctx.reply("Введите цифровой контент (текст, который получит покупатель):");
  });

  bot.action("coupon_dtype_percent", async (ctx) => {
    await ctx.answerCbQuery();
    const { id } = ctx.from;
    const stateRow = await getUserState(id);
    if (!stateRow) return;
    const data = (stateRow.data as Record<string, unknown>) ?? {};
    data.discountType = "percent";
    await setUserState(id, "admin_add_coupon_discount_value", data);
    await ctx.reply("Шаг 3/5: Введите процент скидки (например: 20):");
  });

  bot.action("coupon_dtype_fixed", async (ctx) => {
    await ctx.answerCbQuery();
    const { id } = ctx.from;
    const stateRow = await getUserState(id);
    if (!stateRow) return;
    const data = (stateRow.data as Record<string, unknown>) ?? {};
    data.discountType = "fixed";
    await setUserState(id, "admin_add_coupon_discount_value", data);
    await ctx.reply("Шаг 3/5: Введите сумму скидки в рублях (например: 500):");
  });

  bot.action("coupon_ltype_activations", async (ctx) => {
    await ctx.answerCbQuery();
    const { id } = ctx.from;
    const stateRow = await getUserState(id);
    if (!stateRow) return;
    const data = (stateRow.data as Record<string, unknown>) ?? {};
    data.limitType = "activations";
    await setUserState(id, "admin_add_coupon_limit_value", data);
    await ctx.reply("Шаг 5/5: Введите максимальное количество активаций:");
  });

  bot.action("coupon_ltype_amount", async (ctx) => {
    await ctx.answerCbQuery();
    const { id } = ctx.from;
    const stateRow = await getUserState(id);
    if (!stateRow) return;
    const data = (stateRow.data as Record<string, unknown>) ?? {};
    data.limitType = "amount";
    await setUserState(id, "admin_add_coupon_limit_value", data);
    await ctx.reply("Шаг 5/5: Введите максимальную сумму скидки (₽):");
  });

  bot.action("coupon_ltype_time", async (ctx) => {
    await ctx.answerCbQuery();
    const { id } = ctx.from;
    const stateRow = await getUserState(id);
    if (!stateRow) return;
    const data = (stateRow.data as Record<string, unknown>) ?? {};
    data.limitType = "time";
    await setUserState(id, "admin_add_coupon_limit_value", data);
    await ctx.reply("Шаг 5/5: Введите количество дней действия купона:");
  });

  return bot;
}
