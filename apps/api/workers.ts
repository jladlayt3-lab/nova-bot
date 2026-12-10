import { pollToncenterVerifyPayments } from './tonService.ts';

/**
 * Background worker polling Toncenter for 0.1 TON `verify_<tgId>` verification payments.
 */
export function startBackgroundWorkers() {
  const verifyInterval = setInterval(async () => {
    try {
      const treasury = (process.env.TREASURY_WALLET_ADDRESS || process.env.HOT_WALLET_ADDRESS || '').trim();
      if (treasury && !treasury.includes('xxxx')) {
        await pollToncenterVerifyPayments();
      }
    } catch {
      // Non-fatal network retry on next tick
    }
  }, 20_000);

  return () => {
    clearInterval(verifyInterval);
  };
}
