import fs from 'fs';
import path from 'path';
import { Pool, type PoolClient } from 'pg';

let pool: Pool | null = null;
let migrationsApplied = false;

export function getPgPool(): Pool | null {
  const dbUrl = (process.env.DATABASE_URL || '').trim();
  if (!dbUrl) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: dbUrl,
      ssl: { rejectUnauthorized: false },
      max: 15,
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

export async function runPgMigrations(): Promise<boolean> {
  const p = getPgPool();
  if (!p) return false;
  if (migrationsApplied) return true;

  const migrationsDir = path.resolve(process.cwd(), 'db/migrations');
  const initSqlPath = path.join(migrationsDir, '001_init.sql');
  const initSql = fs.readFileSync(initSqlPath, 'utf8');
  await p.query(initSql);

  const extraSqlPath = path.join(migrationsDir, '002_wallet_verify_referrals.sql');
  if (fs.existsSync(extraSqlPath)) {
    const extraSql = fs.readFileSync(extraSqlPath, 'utf8');
    await p.query(extraSql);
  }

  migrationsApplied = true;
  return true;
}

export async function loadAppStateFromPg<T>(): Promise<T | null> {
  const p = getPgPool();
  if (!p) return null;
  const res = await p.query<{ state_json: T }>(
    `SELECT state_json FROM nova_app_state WHERE id = 1`
  );
  return res.rows[0]?.state_json ?? null;
}

export async function saveAppStateToPg(stateJson: unknown): Promise<void> {
  const p = getPgPool();
  if (!p) return;
  await p.query(
    `INSERT INTO nova_app_state (id, state_json, updated_at)
     VALUES (1, $1::jsonb, NOW())
     ON CONFLICT (id) DO UPDATE
     SET state_json = EXCLUDED.state_json, updated_at = NOW()`,
    [JSON.stringify(stateJson)]
  );
}

export async function recordPgUserRegistration(
  telegramId: string,
  username: string,
  referrerTelegramId?: string
): Promise<void> {
  const p = getPgPool();
  if (!p || !/^\d+$/.test(telegramId)) return;
  try {
    await withPgTransaction(async (client) => {
      const refNum =
        referrerTelegramId && /^\d+$/.test(referrerTelegramId) && referrerTelegramId !== telegramId
          ? referrerTelegramId
          : null;
      const userRes = await client.query<{ id: string }>(
        `INSERT INTO users (telegram_id, username, referrer_id)
         VALUES ($1::bigint, $2, $3::bigint)
         ON CONFLICT (telegram_id) DO UPDATE
         SET username = EXCLUDED.username,
             referrer_id = COALESCE(users.referrer_id, EXCLUDED.referrer_id),
             updated_at = NOW()
         RETURNING id`,
        [telegramId, username, refNum]
      );
      const userUuid = userRes.rows[0]?.id;
      if (userUuid) {
        await client.query(
          `INSERT INTO balances (user_id) VALUES ($1::uuid) ON CONFLICT (user_id) DO NOTHING`,
          [userUuid]
        );
      }
      if (refNum) {
        await client.query(
          `INSERT INTO referrals (referrer_id, referred_id, total_earned)
           VALUES ($1::bigint, $2::bigint, 0)
           ON CONFLICT (referred_id) DO NOTHING`,
          [refNum, telegramId]
        );
      }
    });
  } catch {
    // Non-fatal if DB unavailable in unit test without Postgres
  }
}

export async function syncPgUserBalances(params: {
  telegramId: string;
  username: string;
  avatarId: string;
  activeSkin: string;
  spcBalance: number;
  tonBalance: number;
  crystals: number;
  food: number;
  trophies: number;
  power: number;
  isWalletVerified: boolean;
  walletAddress: string | null;
  isBanned: boolean;
}): Promise<void> {
  const p = getPgPool();
  if (!p || !/^\d+$/.test(params.telegramId)) return;
  try {
    await withPgTransaction(async (client) => {
      const uRes = await client.query<{ id: string }>(
        `INSERT INTO users (telegram_id, username, avatar_id, active_skin, trophies, power, is_wallet_verified, wallet_address, is_banned)
         VALUES ($1::bigint, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (telegram_id) DO UPDATE
         SET username = EXCLUDED.username,
             avatar_id = EXCLUDED.avatar_id,
             active_skin = EXCLUDED.active_skin,
             trophies = EXCLUDED.trophies,
             power = EXCLUDED.power,
             is_wallet_verified = EXCLUDED.is_wallet_verified,
             wallet_address = COALESCE(EXCLUDED.wallet_address, users.wallet_address),
             is_banned = EXCLUDED.is_banned,
             updated_at = NOW()
         RETURNING id`,
        [
          params.telegramId,
          params.username,
          params.avatarId,
          params.activeSkin,
          Math.round(params.trophies),
          Math.round(params.power),
          params.isWalletVerified,
          params.walletAddress,
          params.isBanned,
        ]
      );
      const userUuid = uRes.rows[0]?.id;
      if (userUuid) {
        await client.query(
          `INSERT INTO balances (user_id, crystals, food, spc_balance, ton_balance)
           VALUES ($1::uuid, $2::bigint, $3::bigint, $4::numeric, $5::numeric)
           ON CONFLICT (user_id) DO UPDATE
           SET crystals = EXCLUDED.crystals,
               food = EXCLUDED.food,
               spc_balance = EXCLUDED.spc_balance,
               ton_balance = EXCLUDED.ton_balance`,
          [
            userUuid,
            Math.max(0, Math.floor(params.crystals)),
            Math.max(0, Math.floor(params.food)),
            params.spcBalance,
            params.tonBalance,
          ]
        );
      }
    });
  } catch {
    // Non-fatal sync
  }
}

export async function markPgWalletVerified(
  telegramId: string,
  walletAddress: string,
  txHash?: string
): Promise<void> {
  const p = getPgPool();
  if (!p || !/^\d+$/.test(telegramId)) return;
  try {
    await withPgTransaction(async (client) => {
      const res = await client.query<{ id: string }>(
        `UPDATE users
         SET is_wallet_verified = TRUE,
             wallet_address = $2,
             updated_at = NOW()
         WHERE telegram_id = $1::bigint
         RETURNING id`,
        [telegramId, walletAddress]
      );
      const userUuid = res.rows[0]?.id;
      if (txHash) {
        await client.query(
          `INSERT INTO processed_verify_txs (tx_hash, telegram_id, sender_address, amount_ton)
           VALUES ($1, $2::bigint, $3, 0.1)
           ON CONFLICT (tx_hash) DO NOTHING`,
          [txHash, telegramId, walletAddress]
        );
        if (userUuid) {
          await client.query(
            `INSERT INTO deposits (user_id, telegram_id, tx_hash, lt, currency, amount_spc, memo, status)
             VALUES ($1::uuid, $2::bigint, $3, 0, 'TON', 0.1, $4, 'CONFIRMED')
             ON CONFLICT (tx_hash, lt) DO NOTHING`,
            [userUuid, telegramId, txHash, `verify_${telegramId}`]
          );
        }
      }
      await client.query(
        `UPDATE referrals SET qualified = TRUE WHERE referred_id = $1::bigint`,
        [telegramId]
      );
    });
  } catch {
    // Non-fatal sync
  }
}

export async function setPgUserBanned(telegramId: string, isBanned: boolean): Promise<void> {
  const p = getPgPool();
  if (!p || !/^\d+$/.test(telegramId)) return;
  try {
    await p.query(
      `UPDATE users SET is_banned = $2, updated_at = NOW() WHERE telegram_id = $1::bigint`,
      [telegramId, isBanned]
    );
  } catch {
    // Non-fatal
  }
}

export async function upsertPgWithdrawal(wd: {
  id: string;
  userId: string;
  telegramId: string;
  toAddress: string;
  amountSpc: number;
  feeSpc: number;
  netSpc: number;
  status: string;
  txHash?: string;
  reviewedBy?: string;
}): Promise<void> {
  const p = getPgPool();
  if (!p || !/^\d+$/.test(wd.telegramId)) return;
  try {
    await p.query(
      `INSERT INTO withdrawals (id, user_id, telegram_id, to_address, amount_spc, fee_spc, net_spc, status, tx_hash, reviewed_by, created_at, updated_at)
       VALUES ($1, $2, $3::bigint, $4, $5, $6, $7, $8, $9, $10, NOW(), NOW())
       ON CONFLICT (id) DO UPDATE
       SET status = EXCLUDED.status,
           tx_hash = COALESCE(EXCLUDED.tx_hash, withdrawals.tx_hash),
           reviewed_by = COALESCE(EXCLUDED.reviewed_by, withdrawals.reviewed_by),
           updated_at = NOW()`,
      [
        wd.id,
        wd.userId,
        wd.telegramId,
        wd.toAddress,
        wd.amountSpc,
        wd.feeSpc,
        wd.netSpc,
        wd.status,
        wd.txHash || null,
        wd.reviewedBy || null,
      ]
    );
  } catch {
    // Non-fatal
  }
}

/**
 * Credits a referral commission atomically inside a PostgreSQL BEGIN/COMMIT transaction
 * when the referred user earns SPC and is wallet-verified (or always for verified recruits).
 */
export async function creditPgReferralCommission(
  referredTelegramId: string,
  earnedAmount: number,
  percentageOverride?: number
): Promise<number> {
  const pct =
    typeof percentageOverride === 'number' && Number.isFinite(percentageOverride)
      ? percentageOverride
      : Number(process.env.REFERRAL_PERCENTAGE || 5);
  const commission = Number((earnedAmount * (pct / 100)).toFixed(6));
  if (commission <= 0) return 0;

  const p = getPgPool();
  if (!p || !/^\d+$/.test(referredTelegramId)) return commission;

  try {
    await withPgTransaction(async (client) => {
      const userRes = await client.query<{ referrer_id: string | null; is_wallet_verified: boolean }>(
        `SELECT referrer_id::text, is_wallet_verified
         FROM users
         WHERE telegram_id = $1::bigint
         FOR UPDATE`,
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
         WHERE b.user_id = u.id AND u.telegram_id = $1::bigint`,
        [row.referrer_id, commission]
      );

      await client.query(
        `INSERT INTO referrals (referrer_id, referred_id, total_earned, qualified)
         VALUES ($1::bigint, $2::bigint, $3, TRUE)
         ON CONFLICT (referred_id) DO UPDATE
         SET total_earned = referrals.total_earned + EXCLUDED.total_earned,
             qualified = TRUE`,
        [row.referrer_id, referredTelegramId, commission]
      );
    });
  } catch {
    // Non-fatal if DB table hasn't been seeded yet
  }
  return commission;
}
