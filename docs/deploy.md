# NOVA INVASION — Deployment & BotFather Setup Guide

## 1. BotFather & Telegram Mini App Setup
1. Open `@BotFather` in Telegram and select `@spacearmy_bot` (or create a new bot with `/newbot`).
2. Copy the Bot Token into `TELEGRAM_BOT_TOKEN` in `.env` (or AI Studio Secrets).
3. Run `/setmenubutton` in `@BotFather` -> set the Mini App URL to your HTTPS domain (`https://your-domain.com`).
4. Run `/setcommands` and paste:
   ```
   start - Launch NOVA INVASION
   play - Deploy to your base
   stats - View commander power and SPC
   invite - Share referral invite link
   help - Command reference
   ```
5. Enable Telegram Stars (XTR) payments in `@BotFather` -> Payments if selling Stars bundles.

## 2. TON & SPC Jetton Setup
1. Deploy or locate your SPC Jetton Master contract address -> set `SPC_JETTON_MASTER`.
2. Provision an isolated payout hot wallet -> set `HOT_WALLET_ADDRESS` and keep `HOT_WALLET_MNEMONIC` strictly in server-side secret storage.
3. Configure `TONAPI_KEY` for deposit watcher polling in `/apps/api/workers.ts`.

## 3. One-Command Docker Launch
```bash
cd infra
docker compose up -d --build
```
PostgreSQL 15 automatically runs `/db/migrations/001_init.sql` on first boot.
