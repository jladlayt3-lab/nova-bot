import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BALANCE } from '../../packages/shared/balance.ts';
import { shortenTonAddress } from '../../packages/shared/tonUtils.ts';
import type { LedgerEntryDTO } from '../../packages/shared/types.ts';
import { apiFetch, useGameStore } from '../store/gameStore.ts';
import { soundEngine } from '../utils/audio.ts';
import { RasterAsset, SpcCoinIcon } from './GameArt.tsx';

function LedgerRasterIcon({ kind }: { kind: LedgerEntryDTO['kind'] }) {
  if (kind === 'MINE_OUTPUT') {
    return <RasterAsset filename="ledger_pickaxe.png" alt="Mine" size={44} />;
  }
  if (kind === 'WITHDRAW') {
    return <RasterAsset filename="icon_retreat.png" alt="Withdraw" size={44} />;
  }
  return <RasterAsset filename="icon_spc_coin.png" alt="Reward" size={44} />;
}

export function WalletScreen() {
  const { t } = useTranslation();
  const user = useGameStore((s) => s.user);
  const showToast = useGameStore((s) => s.showToast);
  const [subModal, setSubModal] = useState<'none' | 'deposit' | 'withdraw' | 'connect'>('none');
  const [tonInput, setTonInput] = useState(user?.tonAddress || '');
  const [wdAddress, setWdAddress] = useState(user?.tonAddress || '');
  const [wdAmount, setWdAmount] = useState('0.02');
  const [txHash, setTxHash] = useState('');
  const [busy, setBusy] = useState(false);

  if (!user) return null;

  const shortAddr = shortenTonAddress(user.tonAddress);

  const handleCopyAddress = async () => {
    soundEngine.click();
    if (!user.tonAddress) {
      setSubModal('connect');
      return;
    }
    try {
      await navigator.clipboard.writeText(user.tonAddress);
      showToast('TON address copied!');
    } catch {
      showToast(shortAddr);
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/wallet/connect', {
        method: 'POST',
        body: JSON.stringify({ address: tonInput }),
      });
      soundEngine.collect();
      showToast('TON Wallet connected!');
      setSubModal('none');
    } catch (err: any) {
      showToast(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCheckDeposit = async () => {
    setBusy(true);
    try {
      const res = await apiFetch('/api/wallet/deposit/check', {
        method: 'POST',
        body: JSON.stringify({ txHash: txHash || undefined }),
      });
      if (res.found) {
        soundEngine.collect();
        showToast(`Deposit confirmed: +${res.amount} SPC`);
        setSubModal('none');
      } else {
        showToast(res.message || 'No new Jetton deposit found yet');
      }
    } catch (err: any) {
      showToast(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch('/api/wallet/withdraw', {
        method: 'POST',
        body: JSON.stringify({ address: wdAddress, amount: Number(wdAmount) }),
      });
      soundEngine.collect();
      showToast(`Withdrawal ${res.withdrawal.status}: ${res.withdrawal.amountSpc} SPC`);
      setSubModal('none');
    } catch (err: any) {
      showToast(err.message);
    } finally {
      setBusy(false);
    }
  };

  const formatKind = (k: LedgerEntryDTO['kind']) => k.replace('_', ' ');

  return (
    <div className="relative z-10 flex h-full w-full flex-col items-center overflow-y-auto px-3 pt-[108px] pb-[92px] no-scrollbar">
      <div className="w-full max-w-[420px] space-y-2.5">
        <div className="mx-auto w-60 rounded-xl banner-plate py-1.5 text-center">
          <h1 className="font-game text-2xl text-game-title tracking-wider">{t('wallet')}</h1>
        </div>

        <div className="sci-plate rounded-2xl p-3 text-center">
          <div className="font-game text-sm tracking-wider text-[#262E36]">{t('balance')}</div>
          <div className="mt-1 flex items-center justify-center gap-2">
            <span className="font-game text-3xl text-white-outline font-mono-num">
              {user.spcBalance.toFixed(4)} SPC
            </span>
            <SpcCoinIcon size={32} />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                soundEngine.click();
                setSubModal('deposit');
              }}
              className="btn-cyan rounded-xl py-2.5 font-game text-lg text-game-sm"
            >
              {t('deposit')}
            </button>
            <button
              type="button"
              onClick={() => {
                soundEngine.click();
                setWdAddress(user.tonAddress || '');
                setSubModal('withdraw');
              }}
              className="btn-metal rounded-xl py-2.5 font-game text-lg text-game-sm"
            >
              {t('withdraw')}
            </button>
          </div>
        </div>

        <div className="sci-plate flex items-center gap-2 rounded-2xl p-2.5">
          <button
            type="button"
            onClick={() => {
              soundEngine.click();
              setTonInput(user.tonAddress || '');
              setSubModal('connect');
            }}
            className="flex-1 rounded-xl border-2 border-[#1B232B] bg-[#303E48] py-2 px-3 text-center font-mono-num text-sm font-bold text-white"
          >
            {shortAddr}
          </button>
          <button
            type="button"
            onClick={handleCopyAddress}
            className="btn-cyan rounded-xl px-4 py-2 font-game text-base text-game-sm shrink-0"
          >
            {user.tonAddress ? t('copy') : 'CONNECT'}
          </button>
        </div>

        <div className="space-y-2">
          {user.ledger.slice(0, 12).map((item) => {
            const isOut = item.amount < 0;
            return (
              <div key={item.id} className="sci-plate flex items-center justify-between gap-2.5 rounded-2xl px-3 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full overflow-hidden">
                    <LedgerRasterIcon kind={item.kind} />
                  </div>
                  <div className="min-w-0">
                    <div
                      className={`font-game text-base truncate ${
                        isOut ? 'text-slate-600' : 'text-game-sm'
                      }`}
                    >
                      {formatKind(item.kind)}
                    </div>
                    {item.status !== 'CONFIRMED' && (
                      <div className="text-[10px] font-extrabold uppercase text-amber-800">
                        {item.status}
                      </div>
                    )}
                  </div>
                </div>
                <div
                  className={`font-game text-base font-mono-num shrink-0 ${
                    isOut ? 'text-slate-600' : 'text-cyan-outline'
                  }`}
                >
                  {item.amount > 0 ? '+' : ''}
                  {item.amount.toFixed(4)} {item.currency}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {subModal !== 'none' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-[380px] sci-frame rounded-2xl p-3">
            <div className="flex items-center justify-between pb-2">
              <h3 className="font-game text-lg text-game-title uppercase">
                {subModal === 'connect'
                  ? 'TON CONNECT'
                  : subModal === 'deposit'
                    ? 'DEPOSIT SPC JETTON'
                    : 'WITHDRAW SPC'}
              </h3>
              <button
                type="button"
                onClick={() => setSubModal('none')}
                className="btn-metal rounded-lg px-2.5 py-1 font-game text-xs text-white"
              >
                CLOSE
              </button>
            </div>

            {subModal === 'connect' && (
              <form onSubmit={handleConnect} className="sci-plate rounded-xl p-3 space-y-2.5 text-slate-900">
                <p className="text-xs font-bold">
                  Enter your TON wallet address (UQ... / EQ...) for TON Connect 2.0 Jetton payouts:
                </p>
                <input
                  value={tonInput}
                  onChange={(e) => setTonInput(e.target.value)}
                  placeholder="UQBx..."
                  className="w-full rounded-xl border-2 border-slate-700 bg-white px-3 py-2 font-mono-num text-xs font-bold"
                />
                <button type="submit" disabled={busy} className="btn-cyan w-full rounded-xl py-2.5 font-game text-sm text-game-sm">
                  VERIFY & BIND WALLET
                </button>
              </form>
            )}

            {subModal === 'deposit' && (
              <div className="sci-plate rounded-xl p-3 space-y-2.5 text-slate-900">
                <div className="text-xs font-bold">
                  Send SPC Jettons on TON to the treasury address with your exact Memo:
                </div>
                <div className="rounded-lg bg-slate-800 p-2 font-mono-num text-[11px] text-cyan-200 break-all">
                  UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2
                </div>
                <div className="flex items-center justify-between rounded-lg bg-slate-800 px-2.5 py-2 text-xs text-white">
                  <span className="font-bold">MEMO:</span>
                  <span className="font-mono-num font-extrabold text-[#FFF3A8]">{user.depositMemo}</span>
                </div>
                <input
                  value={txHash}
                  onChange={(e) => setTxHash(e.target.value)}
                  placeholder="Optional TON tx hash to verify"
                  className="w-full rounded-xl border-2 border-slate-700 bg-white px-3 py-2 font-mono-num text-xs"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCheckDeposit}
                  className="btn-cyan w-full rounded-xl py-2.5 font-game text-sm text-game-sm"
                >
                  CHECK JETTON DEPOSIT
                </button>
              </div>
            )}

            {subModal === 'withdraw' && (
              <form onSubmit={handleWithdraw} className="sci-plate rounded-xl p-3 space-y-2.5 text-slate-900">
                <div className="text-[11px] font-bold text-slate-700">
                  Min: {BALANCE.economy.withdrawalMinSpc} SPC · Max: {BALANCE.economy.withdrawalMaxSpc} SPC · Fee: 2%
                </div>
                <input
                  value={wdAddress}
                  onChange={(e) => setWdAddress(e.target.value)}
                  placeholder="Destination TON Address (UQ...)"
                  className="w-full rounded-xl border-2 border-slate-700 bg-white px-3 py-2 font-mono-num text-xs font-bold"
                />
                <input
                  type="number"
                  step="0.001"
                  value={wdAmount}
                  onChange={(e) => setWdAmount(e.target.value)}
                  className="w-full rounded-xl border-2 border-slate-700 bg-white px-3 py-2 font-mono-num text-sm font-bold"
                />
                <button type="submit" disabled={busy} className="btn-cyan w-full rounded-xl py-2.5 font-game text-sm text-game-sm">
                  REQUEST WITHDRAWAL
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
