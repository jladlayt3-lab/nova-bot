-- NOVA INVASION — Wallet Verification, Referral Commissions & Admin Controls (002_wallet_verify_referrals.sql)

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS referrer_id BIGINT REFERENCES users(telegram_id),
  ADD COLUMN IF NOT EXISTS is_wallet_verified BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS wallet_address VARCHAR(255),
  ADD COLUMN IF NOT EXISTS is_banned BOOLEAN DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS referrals (
  id SERIAL PRIMARY KEY,
  referrer_id BIGINT,
  referred_id BIGINT UNIQUE,
  total_earned DECIMAL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_users_referrer_id ON users(referrer_id);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer_id ON referrals(referrer_id);
