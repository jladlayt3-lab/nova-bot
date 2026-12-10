import { Address, beginCell } from '@ton/core';
import { mnemonicToPrivateKey } from '@ton/crypto';
import { SendMode, TonClient, WalletContractV4, internal, toNano } from '@ton/ton';
import { isValidTonAddress } from '../../packages/shared/tonUtils.ts';
import { gameStore } from './store.ts';

const TONAPI_BASE = 'https://tonapi.io/v2';
const TONCENTER_API_BASE = 'https://toncenter.com/api/v2';
const VERIFY_AMOUNT_NANO = BigInt(100_000_000); // Exactly 0.1 TON (100,000,000 nanoTON)

interface TonApiTx {
  hash?: string;
  in_msg?: {
    source?: { address?: string };
    value?: number | string;
    decoded_op_name?: string;
    decoded_body?: { text?: string };
    raw_body?: string;
  };
}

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

export interface VerifyPollResult {
  checked: boolean;
  newlyVerifiedCount: number;
  verifiedTelegramIds: string[];
  rateLimited?: boolean;
  provider?: 'tonapi' | 'toncenter';
}

let lastTonFetchAt = 0;
let inFlightVerifyPoll: Promise<VerifyPollResult> | null = null;
let lastPollResult: VerifyPollResult = {
  checked: true,
  newlyVerifiedCount: 0,
  verifiedTelegramIds: [],
};

export function buildVerifyCommentPayloadBase64(telegramId: string): string {
  const memo = `verify_${telegramId}`;
  return beginCell().storeUint(0, 32).storeStringTail(memo).endCell().toBoc().toString('base64');
}

export function buildTonkeeperVerifyUrl(telegramId: string, treasuryAddress: string): string {
  const cleanAddr = treasuryAddress.trim();
  const memo = encodeURIComponent(`verify_${telegramId}`);
  return `https://app.tonkeeper.com/transfer/${cleanAddr}?amount=100000000&text=${memo}`;
}

function extractToncenterMemoText(inMsg: ToncenterTx['in_msg']): string {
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

function extractTonApiMemoText(inMsg: TonApiTx['in_msg']): string {
  if (!inMsg) return '';
  const decodedText = inMsg.decoded_body?.text;
  if (typeof decodedText === 'string' && decodedText.trim()) {
    return decodedText.trim();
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

async function pollViaTonApi(treasuryAddr: string): Promise<VerifyPollResult | null> {
  const tonApiKey = (process.env.TONAPI_KEY || '').trim();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (tonApiKey) headers.Authorization = `Bearer ${tonApiKey}`;

  const url = `${TONAPI_BASE}/blockchain/accounts/${encodeURIComponent(treasuryAddr)}/transactions?limit=50`;
  const resp = await fetch(url, { headers });
  if (resp.status === 429) {
    return {
      checked: false,
      newlyVerifiedCount: 0,
      verifiedTelegramIds: [],
      rateLimited: true,
      provider: 'tonapi',
    };
  }
  if (!resp.ok) {
    return null;
  }

  const json = (await resp.json()) as { transactions?: TonApiTx[] };
  if (!Array.isArray(json.transactions)) {
    return null;
  }

  const verifiedTelegramIds: string[] = [];
  for (const tx of json.transactions) {
    const txHash = tx.hash || '';
    if (!txHash || gameStore.isVerifyTxProcessed(txHash)) continue;

    const inMsg = tx.in_msg;
    const sourceRaw = inMsg?.source?.address;
    if (!inMsg || !sourceRaw) continue;

    let valueNano = BigInt(0);
    try {
      valueNano = BigInt(inMsg.value ?? '0');
    } catch {
      continue;
    }
    if (valueNano !== VERIFY_AMOUNT_NANO) continue;

    const memo = extractTonApiMemoText(inMsg);
    if (!memo.startsWith('verify_')) continue;

    const telegramId = memo.slice('verify_'.length).trim();
    if (!/^\d+$/.test(telegramId)) continue;

    const senderAddress = formatFriendlyTonAddress(sourceRaw);
    const updated = gameStore.markWalletVerifiedByTelegramId(telegramId, senderAddress, txHash);
    if (updated) {
      verifiedTelegramIds.push(telegramId);
    }
  }

  return {
    checked: true,
    newlyVerifiedCount: verifiedTelegramIds.length,
    verifiedTelegramIds,
    provider: 'tonapi',
  };
}

async function pollViaToncenter(treasuryAddr: string): Promise<VerifyPollResult> {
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
      provider: 'toncenter',
    };
  }
  if (!resp.ok) {
    throw new Error(`TON API error (${resp.status})`);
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

    const memo = extractToncenterMemoText(inMsg);
    if (!memo.startsWith('verify_')) continue;

    const telegramId = memo.slice('verify_'.length).trim();
    if (!/^\d+$/.test(telegramId)) continue;

    const senderAddress = formatFriendlyTonAddress(inMsg.source);
    const updated = gameStore.markWalletVerifiedByTelegramId(telegramId, senderAddress, txHash);
    if (updated) {
      verifiedTelegramIds.push(telegramId);
    }
  }

  return {
    checked: true,
    newlyVerifiedCount: verifiedTelegramIds.length,
    verifiedTelegramIds,
    provider: 'toncenter',
  };
}

/**
 * Fetches recent incoming transactions on TREASURY_WALLET_ADDRESS via TonAPI (with Toncenter fallback),
 * matches exact 0.1 TON payments whose memo starts with `verify_<telegram_id>`,
 * marks matching users verified, and records each processed tx hash for idempotency.
 */
export async function pollTonVerifyPayments(): Promise<VerifyPollResult> {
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
  if (now - lastTonFetchAt < 3500) {
    return { ...lastPollResult, newlyVerifiedCount: 0, verifiedTelegramIds: [] };
  }

  inFlightVerifyPoll = (async () => {
    lastTonFetchAt = Date.now();
    try {
      const tonApiResult = await pollViaTonApi(treasuryAddr);
      if (tonApiResult && tonApiResult.checked) {
        lastPollResult = tonApiResult;
        return tonApiResult;
      }
    } catch {
      // Fallback to Toncenter when TonAPI is unreachable
    }

    const tcResult = await pollViaToncenter(treasuryAddr);
    lastPollResult = tcResult;
    return tcResult;
  })();

  try {
    return await inFlightVerifyPoll;
  } finally {
    inFlightVerifyPoll = null;
  }
}

export const pollToncenterVerifyPayments = pollTonVerifyPayments;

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
      .storeUint(0x0f8a7ea5, 32)
      .storeUint(0, 64)
      .storeCoins(jettonAmount)
      .storeAddress(destAddress)
      .storeAddress(wallet.address)
      .storeBit(false)
      .storeCoins(toNano('0.01'))
      .storeBit(true)
      .storeRef(forwardPayload)
      .endCell();
  } else {
    body = beginCell().storeUint(0, 32).storeStringTail(memoText).endCell();
  }

  await walletContract.sendTransfer({
    seqno,
    secretKey: keyPair.secretKey,
    timeout: validUntilOffsetSec,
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
