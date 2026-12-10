-- NOVA INVASION — Unified PostgreSQL Schema Migration (001_init.sql)
-- Idempotent for startup execution and Render PostgreSQL deployments.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_id BIGINT UNIQUE NOT NULL,
  username VARCHAR(64) NOT NULL DEFAULT 'Commander',
  avatar_id VARCHAR(32) NOT NULL DEFAULT 'cmd_1',
  active_skin VARCHAR(32) NOT NULL DEFAULT 'cmd_1',
  lang VARCHAR(8) NOT NULL DEFAULT 'en',
  role VARCHAR(16) NOT NULL DEFAULT 'PLAYER',
  trophies INT NOT NULL DEFAULT 500,
  power INT NOT NULL DEFAULT 18400,
  shield_until TIMESTAMPTZ,
  daily_streak INT NOT NULL DEFAULT 1,
  last_streak_claim DATE,
  tutorial_step INT NOT NULL DEFAULT 0,
  referrer_id BIGINT REFERENCES users(telegram_id) ON DELETE SET NULL,
  is_wallet_verified BOOLEAN NOT NULL DEFAULT FALSE,
  wallet_address VARCHAR(255),
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  is_shadow_banned BOOLEAN NOT NULL DEFAULT FALSE,
  fingerprint_hash VARCHAR(128),
  last_ip INET,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure columns exist if upgrading from an earlier schema
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS active_skin VARCHAR(32) NOT NULL DEFAULT 'cmd_1',
  ADD COLUMN IF NOT EXISTS referrer_id BIGINT,
  ADD COLUMN IF NOT EXISTS is_wallet_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS wallet_address VARCHAR(255),
  ADD COLUMN IF NOT EXISTS is_banned BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS balances (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  crystals BIGINT NOT NULL DEFAULT 1200 CHECK (crystals >= 0),
  food BIGINT NOT NULL DEFAULT 800 CHECK (food >= 0),
  energy INT NOT NULL DEFAULT 10 CHECK (energy >= 0),
  energy_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  gems INT NOT NULL DEFAULT 50 CHECK (gems >= 0),
  spc_balance NUMERIC(18, 6) NOT NULL DEFAULT 0.042800 CHECK (spc_balance >= 0),
  ton_balance NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (ton_balance >= 0),
  spc_earned_today NUMERIC(18, 6) NOT NULL DEFAULT 0,
  spc_day DATE NOT NULL DEFAULT CURRENT_DATE,
  version INT NOT NULL DEFAULT 1
);

ALTER TABLE balances
  ADD COLUMN IF NOT EXISTS ton_balance NUMERIC(18, 6) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ton_address VARCHAR(128),
  ton_proof_verified BOOLEAN NOT NULL DEFAULT FALSE,
  connected_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(128) UNIQUE NOT NULL,
  kind VARCHAR(32) NOT NULL,
  currency VARCHAR(16) NOT NULL,
  amount NUMERIC(18, 6) NOT NULL,
  balance_after NUMERIC(18, 6) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'CONFIRMED',
  tx_hash VARCHAR(128),
  memo VARCHAR(128),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ledger_user_created ON ledger_entries(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS buildings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(32) NOT NULL,
  level INT NOT NULL DEFAULT 1,
  unlocked BOOLEAN NOT NULL DEFAULT TRUE,
  last_collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, type)
);

CREATE TABLE IF NOT EXISTS upgrade_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  building_type VARCHAR(32) NOT NULL,
  target_level INT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completes_at TIMESTAMPTZ NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS units (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  unit_type VARCHAR(24) NOT NULL,
  count INT NOT NULL DEFAULT 0 CHECK (count >= 0),
  wounded_count INT NOT NULL DEFAULT 0 CHECK (wounded_count >= 0),
  PRIMARY KEY (user_id, unit_type)
);

CREATE TABLE IF NOT EXISTS training_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  unit_type VARCHAR(24) NOT NULL,
  count INT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completes_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS battles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attacker_id UUID NOT NULL REFERENCES users(id),
  defender_id UUID NOT NULL REFERENCES users(id),
  seed BIGINT NOT NULL,
  stars INT NOT NULL DEFAULT 0,
  destruction_percent INT NOT NULL DEFAULT 0,
  loot_json JSONB NOT NULL,
  replay_blob JSONB NOT NULL,
  signature VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_battles_attacker ON battles(attacker_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_battles_defender ON battles(defender_id, created_at DESC);

CREATE TABLE IF NOT EXISTS quests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) UNIQUE NOT NULL,
  tab VARCHAR(24) NOT NULL,
  title VARCHAR(128) NOT NULL,
  target INT NOT NULL,
  reward_crystals INT NOT NULL DEFAULT 0,
  reward_spc NUMERIC(18, 6) NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS user_quests (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quest_code VARCHAR(64) NOT NULL,
  progress INT NOT NULL DEFAULT 0,
  claimed BOOLEAN NOT NULL DEFAULT FALSE,
  reset_key VARCHAR(32) NOT NULL DEFAULT 'perm',
  PRIMARY KEY (user_id, quest_code, reset_key)
);

CREATE TABLE IF NOT EXISTS referrals (
  id SERIAL PRIMARY KEY,
  referrer_id BIGINT NOT NULL,
  referred_id BIGINT UNIQUE NOT NULL,
  total_earned NUMERIC(18, 6) NOT NULL DEFAULT 0,
  earned_crystals INT NOT NULL DEFAULT 0,
  qualified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS deposits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  telegram_id BIGINT,
  tx_hash VARCHAR(128) NOT NULL,
  lt BIGINT NOT NULL DEFAULT 0,
  currency VARCHAR(16) NOT NULL DEFAULT 'TON',
  amount_spc NUMERIC(18, 6) NOT NULL DEFAULT 0.1,
  memo VARCHAR(128),
  status VARCHAR(24) NOT NULL DEFAULT 'CONFIRMED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tx_hash, lt)
);

CREATE TABLE IF NOT EXISTS processed_verify_txs (
  tx_hash VARCHAR(128) PRIMARY KEY,
  telegram_id BIGINT,
  sender_address VARCHAR(255),
  amount_ton NUMERIC(18, 6) NOT NULL DEFAULT 0.1,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS withdrawals (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  telegram_id BIGINT NOT NULL,
  to_address VARCHAR(255) NOT NULL,
  amount_spc NUMERIC(18, 6) NOT NULL,
  fee_spc NUMERIC(18, 6) NOT NULL,
  net_spc NUMERIC(18, 6) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  tx_hash VARCHAR(128),
  reviewed_by VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS seasons (
  id SERIAL PRIMARY KEY,
  name VARCHAR(64) NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS leaderboard_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id INT REFERENCES seasons(id),
  user_id UUID NOT NULL REFERENCES users(id),
  trophies INT NOT NULL,
  power INT NOT NULL,
  rank INT NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(48) UNIQUE NOT NULL,
  title VARCHAR(96) NOT NULL,
  multiplier NUMERIC(4, 2) NOT NULL DEFAULT 1.0,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  kind VARCHAR(32) NOT NULL,
  payload JSONB NOT NULL,
  sent_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id VARCHAR(64) PRIMARY KEY,
  actor_id VARCHAR(64) NOT NULL,
  action VARCHAR(64) NOT NULL,
  target_id VARCHAR(64),
  details TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS config_kv (
  key VARCHAR(64) PRIMARY KEY,
  value_json JSONB NOT NULL,
  version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Durable JSONB state snapshot in PostgreSQL (replaces local nova_db.json completely)
CREATE TABLE IF NOT EXISTS nova_app_state (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  state_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_power ON users(power DESC);
CREATE INDEX IF NOT EXISTS idx_users_trophies ON users(trophies DESC);
CREATE INDEX IF NOT EXISTS idx_users_shield ON users(shield_until);
CREATE INDEX IF NOT EXISTS idx_users_referrer_id ON users(referrer_id);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer_id ON referrals(referrer_id);
