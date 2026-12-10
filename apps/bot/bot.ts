import { Bot, InlineKeyboard } from 'grammy';
import { recordPgUserRegistration } from '../api/db.ts';
import { gameStore } from '../api/store.ts';

export function createNovaBot() {
  const token = process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    return null;
  }

  const bot = new Bot(token);
  const frontendUrl =
    process.env.FRONTEND_URL ||
    process.env.MINI_APP_URL ||
    process.env.APP_URL ||
    'https://t.me/spacearmy_bot/app';

  bot.command('start', async (ctx) => {
    const tgUser = ctx.from;
    if (!tgUser) return;

    // Parse start_param (supports both "ref_123456" and "123456")
    const rawParam = ctx.match?.trim() || '';
    const refId = rawParam.replace(/^ref_/i, '').trim() || undefined;
    const tgId = String(tgUser.id);
    const username = tgUser.username || tgUser.first_name || 'Commander';

    const user = gameStore.getOrCreateTelegramUser(
      tgId,
      username,
      tgUser.language_code,
      refId
    );
    await recordPgUserRegistration(tgId, username, user.referrerId || undefined);

    const kb = new InlineKeyboard()
      .webApp('🚀 Open Nova Bot', frontendUrl)
      .row()
      .url('Join Community', 'https://t.me/spacearmy_bot');

    await ctx.reply(
      `Welcome Commander ${user.username}!\n\nCommand your desert base, mine Crystals & SPC, raid rival bases, and earn 5% referral commissions.\n\nID: ${user.telegramId}\nPower: ${user.power.toLocaleString()}`,
      { reply_markup: kb }
    );
  });

  bot.command('play', async (ctx) => {
    const kb = new InlineKeyboard().webApp('🚀 Open Nova Bot', frontendUrl);
    await ctx.reply('Deploy to your desert sector:', { reply_markup: kb });
  });

  bot.command('stats', async (ctx) => {
    const tgId = ctx.from?.id ? String(ctx.from.id) : '';
    const user = gameStore.getOrCreateTelegramUser(tgId, ctx.from?.username || 'Commander');
    await ctx.reply(
      `Commander ID: ${user.telegramId}\nPower: ${user.power.toLocaleString()}\nTrophies: ${user.trophies}\nCrystals: ${Math.floor(user.crystals)}\nSPC: ${user.spcBalance.toFixed(4)} SPC`
    );
  });

  bot.command('invite', async (ctx) => {
    const tgId = ctx.from?.id ? String(ctx.from.id) : '749208573';
    await ctx.reply(`Share your recruitment link:\nhttps://t.me/spacearmy_bot?start=ref_${tgId}`);
  });

  bot.command('help', async (ctx) => {
    await ctx.reply(
      'NOVA INVASION Commands:\n/start - Launch & capture referral\n/play - Open Nova Bot\n/stats - View base stats\n/invite - Get referral link'
    );
  });

  // Telegram Stars (XTR) payment handler
  bot.on('pre_checkout_query', async (ctx) => {
    await ctx.answerPreCheckoutQuery(true);
  });

  bot.on('message:successful_payment', async (ctx) => {
    const tgId = String(ctx.from.id);
    const u = gameStore.getOrCreateTelegramUser(tgId, ctx.from.username || 'Commander');
    u.gems += 100;
    await ctx.reply('Payment confirmed! +100 Gems credited to your base.');
  });

  return bot;
}
