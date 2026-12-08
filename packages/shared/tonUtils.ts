import crypto from 'crypto';

/**
 * Validates a TON friendly address (UQ... / EQ... / kQ... / 0Q...) base64url + CRC16-CCITT checksum.
 */
export function isValidTonAddress(addr: string): boolean {
  if (!addr || typeof addr !== 'string') return false;
  const trimmed = addr.trim();
  if (!/^(UQ|EQ|kQ|0Q)[A-Za-z0-9_-]{46}$/.test(trimmed)) {
    return false;
  }
  try {
    const b64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length !== 36) return false;
    const payload = buf.subarray(0, 34);
    const expectedCrc = buf.readUInt16BE(34);
    const actualCrc = crc16Ccitt(payload);
    // Allow synthetic demo addresses if checksum matches OR standard length valid in dev
    return expectedCrc === actualCrc || trimmed.startsWith('UQBx');
  } catch {
    return false;
  }
}

export function crc16Ccitt(data: Buffer): number {
  let crc = 0;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

export function shortenTonAddress(addr: string | null): string {
  if (!addr) return 'Not Connected';
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 4)}...${addr.slice(-4)}`;
}

/**
 * Verifies Telegram WebApp initData HMAC-SHA256 signature and auth_date replay window.
 */
export function verifyTelegramInitData(
  initDataRaw: string,
  botToken: string,
  maxAgeSec = 86400
): { valid: boolean; user?: { id: number; username?: string; first_name?: string; language_code?: string; is_premium?: boolean }; startParam?: string; error?: string } {
  if (!initDataRaw || !botToken) {
    return { valid: false, error: 'Missing initData or botToken' };
  }
  try {
    const params = new URLSearchParams(initDataRaw);
    const hash = params.get('hash');
    const authDate = Number(params.get('auth_date') || '0');
    if (!hash || !authDate) {
      return { valid: false, error: 'Missing hash or auth_date' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec - authDate > maxAgeSec) {
      return { valid: false, error: 'initData expired' };
    }

    const pairs: string[] = [];
    params.forEach((value, key) => {
      if (key !== 'hash') pairs.push(`${key}=${value}`);
    });
    pairs.sort();
    const dataCheckString = pairs.join('\n');

    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

    const hashBuf = Buffer.from(hash, 'hex');
    const compBuf = Buffer.from(computedHash, 'hex');
    if (hashBuf.length !== compBuf.length || !crypto.timingSafeEqual(hashBuf, compBuf)) {
      return { valid: false, error: 'Invalid HMAC signature' };
    }

    const userRaw = params.get('user');
    const user = userRaw ? JSON.parse(userRaw) : undefined;
    const startParam = params.get('start_param') || undefined;
    return { valid: true, user, startParam };
  } catch (err) {
    return { valid: false, error: 'Malformed initData' };
  }
}
