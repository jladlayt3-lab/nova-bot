# NOVA INVASION — Security & Anti-Cheat Architecture

1. **Telegram InitData HMAC Verification**: Every `/api/auth/telegram` call validates `initData` HMAC-SHA256 against `WebAppData` + `TELEGRAM_BOT_TOKEN` and enforces `auth_date` freshness (`verifyTelegramInitData`).
2. **Server-Authoritative Battle Engine**: Clients submit unit deploy coordinates over authenticated WebSockets (`/ws`); the server owns the PRNG seed, validates troop counts and deploy zones, steps the deterministic 20 Hz simulation, and signs the final replay record with `BATTLE_SIGN_SECRET`.
3. **Append-Only Double-Entry Ledger**: All SPC mutations pass through `gameStore.withUserLock` and `appendLedger` with idempotency keys, daily per-user (`0.25 SPC`) and global (`25,000 SPC`) emission caps, and an Admin kill-switch.
4. **Admin Operations Protection**: Admin passcode is read from `process.env.ADMIN_PASSCODE` or claimed once via scrypt salted hashing (`crypto.scryptSync`) with timing-safe comparison.
5. **Rate Limiting & Input Validation**: Sliding-window per-IP rate limiting on `/api/*`, `zod` payload validation, and CRC16 TON address checks (`isValidTonAddress`).
