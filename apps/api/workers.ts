import { pollTonVerifyPayments } from './tonService.ts';

/**
 * Background worker polling TonAPI / Toncenter for 0.1 TON `verify_<tgId>` verification payments.
 */
export function startBackgroundWorkers() {
  const runVerifyCheck = async () => {
    try {
      const treasury = (process.env.TREASURY_WALLET_ADDRESS || process.env.HOT_WALLET_ADDRESS || '').trim();
      if (treasury && !treasury.includes('xxxx')) {
        await pollTonVerifyPayments();
      }
    } catch {
      // Non-fatal network retry on next tick
    }
  };

  void runVerifyCheck();
  const verifyInterval = setInterval(runVerifyCheck, 15_000);

  return () => {
    clearInterval(verifyInterval);
  };
}
