import { Address, beginCell } from '@ton/core';
import { mnemonicToPrivateKey } from '@ton/crypto';
import { SendMode, TonClient, WalletContractV4, internal, toNano } from '@ton/ton';
import { isValidTonAddress } from '../../packages/shared/tonUtils.ts';
import { gameStore } from './store.ts';

const TONCENTER_API_BASE = 'https://toncenter.com/api/v2';
const VERIFY_AMOUNT_NANO = BigInt(100_000_000); // Exactly 0.1 TON (100,000,000 nanoTON)

interface ToncenterTx {
  transaction_id?: { hash?: string; lt?: string };
  in_msg?: {
    source?: string;
    value?: string;
    message?: string;
    msg_data?: {
      text?: string;
    };
  };
}

let lastToncenterFetchAt = 0;
let inFlightVerifyPoll: Promise<{
  checked: boolean;
  newlyVerifiedCount: number;
  verifiedTelegramIds: string[];
  rateLimited?: boolean;
}> | null = null;
let lastPollResult = {
  checked: true,
  newlyVerifiedCount: 0,
  verifiedTelegramIds: [] as string[],
};

export function buildVerifyCommentPayloadBase64(telegramId: string): string {
  const memo = `verify_${telegramId}`;
  return beginCell().storeUint(0, 32).storeStringTail(memo).endCell().toBoc().toString('base64');
}

function extractMemoText(inMsg: ToncenterTx['in_msg']): string {
  if (!inMsg) return '';
  if (typeof inMsg.message === 'string' && inMsg.message.trim()) {
    return inMsg.message.trim();
  }
  if (typeof inMsg.msg_data?.text === 'string' && inMsg.msg_data.text.trim()) {
    try {
      return Buffer.from(inMsg.msg_data.text.trim(), 'base64').toString('utf8').trim();
    } catch {
      return inMsg.msg_data.text.trim();
    }
  }
  return '';
}

function formatFriendlyTonAddress(rawOrFriendly: string): string {
  try {
    return Address.parse(rawOrFriendly).toString({ bounceable: false, urlSafe: true });
  } catch {
    return rawOrFriendly.trim();
  }
}

/**
 * Fetches recent incoming transactions on TREASURY_WALLET_ADDRESS from Toncenter API,
 * matches exact 0.1 TON payments whose memo starts with `verify_<telegram_id>`,
 * marks matching users verified, and records each processed tx hash for idempotency.
 */
export async function pollToncenterVerifyPayments(): Promise<{
  checked: boolean;
  newlyVerifiedCount: number;
  verifiedTelegramIds: string[];
  rateLimited?: boolean;
}> {
  const treasuryAddr = (
    process.env.TREASURY_WALLET_ADDRESS ||
    process.env.HOT_WALLET_ADDRESS ||
    ''
  ).trim();
  if (!treasuryAddr || treasuryAddr.includes('xxxx')) {
    throw new Error('TREASURY_WALLET_ADDRESS is not configured on the server');
  }

  const now = Date.now();
  if (inFlightVerifyPoll) {
    return inFlightVerifyPoll;
  }
  // Throttle Toncenter polling to protect API rate limits (min 3.5s between calls)
  if (now - lastToncenterFetchAt < 3500) {
    return { ...lastPollResult, newlyVerifiedCount: 0, verifiedTelegramIds: [] };
  }

  inFlightVerifyPoll = (async () => {
    lastToncenterFetchAt = Date.now();
    const apiKey = (process.env.TONCENTER_API_KEY || '').trim();
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) headers['X-API-Key'] = apiKey;

    const url = `${TONCENTER_API_BASE}/getTransactions?address=${encodeURIComponent(treasuryAddr)}&limit=50`;
    const resp = await fetch(url, { headers });
    if (resp.status === 429) {
      return {
        checked: false,
        newlyVerifiedCount: 0,
        verifiedTelegramIds: [],
        rateLimited: true,
      };
    }
    if (!resp.ok) {
      throw new Error(`Toncenter API error (${resp.status})`);
    }

    const json = (await resp.json()) as {
      ok?: boolean;
      result?: ToncenterTx[];
    };
    if (!json.ok || !Array.isArray(json.result)) {
      throw new Error('Unexpected response from Toncenter API');
    }

    const verifiedTelegramIds: string[] = [];

    for (const tx of json.result) {
      const txHash = tx.transaction_id?.hash || '';
      if (!txHash || gameStore.isVerifyTxProcessed(txHash)) continue;

      const inMsg = tx.in_msg;
      if (!inMsg || !inMsg.source) continue;

      let valueNano = BigInt(0);
      try {
        valueNano = BigInt(inMsg.value || '0');
      } catch {
        continue;
      }
      if (valueNano !== VERIFY_AMOUNT_NANO) continue;

      const memo = extractMemoText(inMsg);
      if (!memo.startsWith('verify_')) continue;

      const telegramId = memo.slice('verify_'.length).trim();
      if (!/^\d+$/.test(telegramId)) continue;

      const senderAddress = formatFriendlyTonAddress(inMsg.source);
      const updated = gameStore.markWalletVerifiedByTelegramId(telegramId, senderAddress, txHash);
      if (updated) {
        verifiedTelegramIds.push(telegramId);
      }
    }

    lastPollResult = {
      checked: true,
      newlyVerifiedCount: verifiedTelegramIds.length,
      verifiedTelegramIds,
    };
    return lastPollResult;
  })();

  try {
    return await inFlightVerifyPoll;
  } finally {
    inFlightVerifyPoll = null;
  }
}

export async function sendSpcJettonPayout(params: {
  withdrawalId: string;
  toAddress: string;
  amount: number;
}): Promise<{ txHash: string; seqno: number }> {
  const mnemonicRaw = process.env.TREASURY_MNEMONIC || process.env.HOT_WALLET_MNEMONIC || '';
  const words = mnemonicRaw.trim().split(/\s+/).filter(Boolean);
  if (words.length !== 12 && words.length !== 24) {
    throw new Error('TREASURY_MNEMONIC (12 or 24 words) is not configured');
  }

  if (!isValidTonAddress(params.toAddress)) {
    throw new Error('Invalid destination TON address');
  }

  const jettonMasterStr = (process.env.SPC_JETTON_MASTER || '').trim();

  const endpoint = `${TONCENTER_API_BASE}/jsonRPC`;
  const client = new TonClient({
    endpoint,
    apiKey: process.env.TONCENTER_API_KEY || undefined,
  });

  const keyPair = await mnemonicToPrivateKey(words);
  const wallet = WalletContractV4.create({ workchain: 0, publicKey: keyPair.publicKey });
  const walletContract = client.open(wallet);

  const tonBalance = await walletContract.getBalance();
  const attachedGas = toNano('0.05');
  const minRequiredTon = toNano('0.06');
  if (tonBalance < minRequiredTon) {
    throw new Error('Insufficient gas in treasury wallet (minimum 0.06 TON required)');
  }

  const seqno = await walletContract.getSeqno();
  const destAddress = Address.parse(params.toAddress.trim());
  const memoText = `SPC PAYOUT #${params.withdrawalId}`;
  const validUntilOffsetSec = 300;

  let targetTransferAddress = destAddress;
  let body;

  if (jettonMasterStr && !jettonMasterStr.includes('AAAAAA')) {
    const jettonMaster = Address.parse(jettonMasterStr);
    const ownerSlice = beginCell().storeAddress(wallet.address).endCell();
    const res = await client.runMethod(jettonMaster, 'get_wallet_address', [
      { type: 'slice', cell: ownerSlice },
    ]);
    targetTransferAddress = res.stack.readAddress();

    const forwardPayload = beginCell().storeUint(0, 32).storeStringTail(memoText).endCell();
    const jettonAmount = BigInt(Math.round(params.amount * 1_000_000_000));
    body = beginCell()
      .storeUint(0x0f8a7ea5, 32) // TEP-74 jetton transfer op
      .storeUint(0, 64) // query_id
      .storeCoins(jettonAmount)
      .storeAddress(destAddress) // destination
      .storeAddress(wallet.address) // response_destination
      .storeBit(false) // no custom_payload
      .storeCoins(toNano('0.01')) // forward_ton_amount
      .storeBit(true) // forward_payload in ref
      .storeRef(forwardPayload)
      .endCell();
  } else {
    // Fallback comment cell payload if custom Jetton master is unset
    body = beginCell().storeUint(0, 32).storeStringTail(memoText).endCell();
  }

  await walletContract.sendTransfer({
    seqno,
    secretKey: keyPair.secretKey,
    timeout: validUntilOffsetSec, // Sets on-chain validUntil timestamp (now + 300s)
    sendMode: SendMode.PAY_GAS_SEPARATELY + SendMode.IGNORE_ERRORS,
    messages: [
      internal({
        to: targetTransferAddress,
        value: attachedGas,
        bounce: true,
        body,
      }),
    ],
  });

  return {
    txHash: `ton_seq_${seqno}_${Date.now().toString(16)}`,
    seqno,
  };
}
