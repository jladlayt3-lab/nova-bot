import { Bot, InlineKeyboard } from 'grammy';
import { gameStore } from '../api/store.ts';

export function createNovaBot() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    return null;
  }

  const bot = new Bot(token);
  const miniAppUrl = process.env.MINI_APP_URL || process.env.APP_URL || 'https://t.me/spacearmy_bot/app';

  bot.command('start', async (ctx) => {
    const tgUser = ctx.from;
    if (!tgUser) return;
    const refParam = ctx.match?.trim();
    const user = gameStore.getOrCreateTelegramUser(
      String(tgUser.id),
      tgUser.username || tgUser.first_name || 'Commander',
      tgUser.language_code,
      refParam
    );

    const kb = new InlineKeyboard()
      .webApp('PLAY NOVA INVASION', miniAppUrl)
      .row()
      .url('Join Community', 'https://t.me/spacearmy_bot');

    await ctx.reply(
      `Welcome Commander ${user.username}!\n\nCommand your fortified desert base, mine Crystals & SPC, train Troopers, Mechs & Tanks, and raid rival commanders.\n\nID: ${user.telegramId}\nPower: ${user.power.toLocaleString()}`,
      { reply_markup: kb }
    );
  });

  bot.command('play', async (ctx) => {
    const kb = new InlineKeyboard().webApp('Launch Base', miniAppUrl);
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
    await ctx.reply(`Share your recruitment link:\nhttps://t.me/spacearmy_bot?start=${tgId}`);
  });

  bot.command('help', async (ctx) => {
    await ctx.reply(
      'NOVA INVASION Commands:\n/start - Launch & capture referral\n/play - Open Mini App\n/stats - View base stats\n/invite - Get referral link\n/lang - Change language in Settings'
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
