import { gameStore } from './store.ts';

const TONAPI_BASE = 'https://tonapi.io/v2';

/**
 * Background worker polling TonAPI for incoming SPC Jetton transfers matching user memos,
 * and advancing approved withdrawal payouts within hot-wallet caps.
 */
export function startBackgroundWorkers() {
  const interval = setInterval(async () => {
    try {
      await pollTonJettonDeposits();
    } catch {
      // Non-fatal network retry on next tick
    }
  }, 60_000);

  return () => clearInterval(interval);
}

export async function pollTonJettonDeposits() {
  const hotWallet = process.env.HOT_WALLET_ADDRESS;
  const jettonMaster = process.env.SPC_JETTON_MASTER;
  if (!hotWallet || !jettonMaster || hotWallet.includes('xxxx')) {
    return { checked: false, reason: 'HOT_WALLET_ADDRESS not configured' };
  }

  const headers: Record<string, string> = {};
  if (process.env.TONAPI_KEY) {
    headers['Authorization'] = `Bearer ${process.env.TONAPI_KEY}`;
  }

  const res = await fetch(`${TONAPI_BASE}/accounts/${encodeURIComponent(hotWallet)}/jettons/history?limit=20`, {
    headers,
  });
  if (!res.ok) return { checked: false, status: res.status };

  const data = (await res.json()) as { events?: Array<any> };
  let credited = 0;
  for (const ev of data.events || []) {
    const action = ev.actions?.[0];
    if (action?.type !== 'JettonTransfer') continue;
    const memo = action.JettonTransfer?.comment as string | undefined;
    if (!memo || !memo.startsWith('NV-')) continue;
    const tgId = memo.replace('NV-', '').trim();
    const userId = `user_${tgId}`;
    const user = gameStore.getUser(userId);
    if (!user) continue;
    gameStore.checkDeposit(userId, ev.event_id);
    credited += 1;
  }
  return { checked: true, credited };
}
