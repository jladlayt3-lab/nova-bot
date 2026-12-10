import { Pool, type PoolClient } from 'pg';

let pool: Pool | null = null;

export function getPgPool(): Pool | null {
  if (!process.env.DATABASE_URL) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
    });
  }
  return pool;
}

export async function withPgTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T | null> {
  const p = getPgPool();
  if (!p) return null;
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function recordPgUserRegistration(
  telegramId: string,
  username: string,
  referrerTelegramId?: string
): Promise<void> {
  const p = getPgPool();
  if (!p) return;
  try {
    await withPgTransaction(async (client) => {
      const refNum = referrerTelegramId && /^\d+$/.test(referrerTelegramId) && referrerTelegramId !== telegramId
        ? referrerTelegramId
        : null;
      await client.query(
        `INSERT INTO users (telegram_id, username, referrer_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (telegram_id) DO UPDATE SET username = EXCLUDED.username`,
        [telegramId, username, refNum]
      );
      if (refNum) {
        await client.query(
          `INSERT INTO referrals (referrer_id, referred_id, total_earned)
           VALUES ($1, $2, 0)
           ON CONFLICT (referred_id) DO NOTHING`,
          [refNum, telegramId]
        );
      }
    });
  } catch {
    // Keep preview store operational if DB table hasn't been migrated yet
  }
}

export async function markPgWalletVerified(telegramId: string, walletAddress: string): Promise<void> {
  const p = getPgPool();
  if (!p) return;
  try {
    await p.query(
      `UPDATE users SET is_wallet_verified = TRUE, wallet_address = $2, updated_at = NOW() WHERE telegram_id = $1`,
      [telegramId, walletAddress]
    );
  } catch {
    // Non-fatal in preview
  }
}

export async function setPgUserBanned(telegramId: string, isBanned: boolean): Promise<void> {
  const p = getPgPool();
  if (!p) return;
  try {
    await p.query(
      `UPDATE users SET is_banned = $2, updated_at = NOW() WHERE telegram_id = $1`,
      [telegramId, isBanned]
    );
  } catch {
    // Non-fatal in preview
  }
}

/**
 * Credits a referral commission atomically inside a PostgreSQL BEGIN/COMMIT transaction
 * when the referred user is wallet-verified.
 */
export async function creditPgReferralCommission(
  referredTelegramId: string,
  earnedAmount: number
): Promise<number> {
  const pct = Number(process.env.REFERRAL_PERCENTAGE || 5);
  const commission = Number((earnedAmount * (pct / 100)).toFixed(6));
  if (commission <= 0) return 0;

  const p = getPgPool();
  if (!p) return commission;

  try {
    await withPgTransaction(async (client) => {
      const userRes = await client.query<{ referrer_id: string | null; is_wallet_verified: boolean }>(
        `SELECT referrer_id, is_wallet_verified FROM users WHERE telegram_id = $1 FOR UPDATE`,
        [referredTelegramId]
      );
      const row = userRes.rows[0];
      if (!row || !row.referrer_id || !row.is_wallet_verified) {
        return;
      }

      await client.query(
        `UPDATE balances b
         SET spc_balance = b.spc_balance + $2
         FROM users u
         WHERE b.user_id = u.id AND u.telegram_id = $1`,
        [row.referrer_id, commission]
      );

      await client.query(
        `INSERT INTO referrals (referrer_id, referred_id, total_earned)
         VALUES ($1, $2, $3)
         ON CONFLICT (referred_id) DO UPDATE
         SET total_earned = referrals.total_earned + EXCLUDED.total_earned`,
        [row.referrer_id, referredTelegramId, commission]
      );
    });
  } catch {
    // Keep store operational if DB table hasn't been migrated yet
  }
  return commission;
}
