import { useQuery } from '@tanstack/react-query';
import { useTonConnectUI, useTonWallet } from '@tonconnect/ui-react';
import React, { useCallback, useEffect, useState } from 'react';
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
  const [tonConnectUI] = useTonConnectUI();
  const tonWallet = useTonWallet();

  const [subModal, setSubModal] = useState<'none' | 'withdraw' | 'verify'>('none');
  const [wdAddress, setWdAddress] = useState(user?.tonAddress || '');
  const [wdAmount, setWdAmount] = useState('0.02');
  const [busy, setBusy] = useState(false);
  const [awaitingVerification, setAwaitingVerification] = useState(false);
  const [pendingTxAfterConnect, setPendingTxAfterConnect] = useState(false);

  const { data: walletInfo } = useQuery({
    queryKey: ['wallet-info', user?.id],
    queryFn: () => apiFetch<any>('/api/wallet'),
    enabled: Boolean(user),
  });

  const treasuryAddress = walletInfo?.treasuryAddress || '';
  const verifyMemo = walletInfo?.verifyMemo || (user ? `verify_${user.telegramId}` : '');
  const verifyPayloadBase64 = walletInfo?.verifyPayloadBase64 || '';
  const tonkeeperUrl =
    walletInfo?.tonkeeperUrl ||
    (treasuryAddress
      ? `https://app.tonkeeper.com/transfer/${treasuryAddress}?amount=100000000&text=${encodeURIComponent(verifyMemo)}`
      : '');
  const verifyDeepLink = `ton://transfer/${treasuryAddress}?amount=100000000&text=${encodeURIComponent(verifyMemo)}`;

  const checkAutoVerification = useCallback(async () => {
    try {
      const res = await apiFetch<any>('/api/wallet/verify-check', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (res?.verified) {
        setAwaitingVerification(false);
        setSubModal('none');
        soundEngine.collect();
        showToast('Wallet verified on-chain! Withdrawals unlocked.');
        return true;
      }
    } catch {
      // keep polling silently while waiting
    }
    return false;
  }, [showToast]);

  // Poll /api/wallet/check-verification while waiting for on-chain payment confirmation
  useEffect(() => {
    if (!awaitingVerification || user?.isWalletVerified) return;

    const timer = setInterval(() => {
      void checkAutoVerification();
    }, 4000);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void checkAutoVerification();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [awaitingVerification, user?.isWalletVerified, checkAutoVerification]);

  // Sync TON Connect connected wallet address to server automatically
  useEffect(() => {
    const connectedAddr = tonWallet?.account?.address;
    if (!user || !connectedAddr) return;
    if (user.walletAddress === connectedAddr || user.tonAddress === connectedAddr) return;
    apiFetch('/api/wallet/connect', {
      method: 'POST',
      body: JSON.stringify({ address: connectedAddr }),
    }).catch(() => {});
  }, [tonWallet?.account?.address, user?.id, user?.walletAddress, user?.tonAddress]);

  const sendVerificationTx = useCallback(async () => {
    if (!user) return;
    if (!treasuryAddress || treasuryAddress.includes('xxxx')) {
      showToast('Treasury wallet is not configured on the server yet.');
      return;
    }

    setBusy(true);
    try {
      setAwaitingVerification(true);
      await tonConnectUI.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 300,
        messages: [
          {
            address: treasuryAddress,
            amount: '100000000', // 0.1 TON (9 decimals)
            payload: verifyPayloadBase64 || undefined,
          },
        ],
      });
      void checkAutoVerification();
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (!msg.toLowerCase().includes('reject') && !msg.toLowerCase().includes('cancel')) {
        const tg = (window as any).Telegram?.WebApp;
        if (tg?.openLink) {
          tg.openLink(verifyDeepLink);
        } else {
          window.location.href = verifyDeepLink;
        }
      } else {
        setAwaitingVerification(false);
        showToast('Transaction cancelled.');
      }
    } finally {
      setBusy(false);
    }
  }, [user, treasuryAddress, tonConnectUI, verifyPayloadBase64, verifyDeepLink, checkAutoVerification, showToast]);

  // Automatically trigger 0.1 TON verify transaction as soon as TON Connect finishes connecting
  useEffect(() => {
    if (pendingTxAfterConnect && tonWallet) {
      setPendingTxAfterConnect(false);
      void sendVerificationTx();
    }
  }, [pendingTxAfterConnect, tonWallet, sendVerificationTx]);

  if (!user) return null;

  const shortAddr = shortenTonAddress(user.walletAddress || user.tonAddress);

  const handleCopyAddress = async () => {
    soundEngine.click();
    const addr = user.walletAddress || user.tonAddress;
    if (!addr) {
      void tonConnectUI.openModal();
      return;
    }
    try {
      await navigator.clipboard.writeText(addr);
      showToast('TON address copied!');
    } catch {
      showToast(shortAddr);
    }
  };

  const handleOneClickVerify = async () => {
    soundEngine.click();
    if (!treasuryAddress || treasuryAddress.includes('xxxx')) {
      showToast('Treasury wallet is not configured on the server yet.');
      return;
    }
    if (tonConnectUI.connected && tonWallet) {
      await sendVerificationTx();
      return;
    }
    try {
      setPendingTxAfterConnect(true);
      await tonConnectUI.openModal();
    } catch {
      setPendingTxAfterConnect(false);
      setAwaitingVerification(true);
      const tg = (window as any).Telegram?.WebApp;
      if (tg?.openLink) {
        tg.openLink(verifyDeepLink);
      } else {
        window.location.href = verifyDeepLink;
      }
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAddr = (user.walletAddress || user.tonAddress || wdAddress || '').trim();
    if (!targetAddr) {
      void tonConnectUI.openModal();
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch('/api/withdrawals', {
        method: 'POST',
        body: JSON.stringify({ address: targetAddr, amount: Number(wdAmount) }),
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
          <div className="flex items-center justify-between">
            <span className="font-game text-sm tracking-wider text-[#262E36]">{t('balance')}</span>
            <span
              className={`rounded-lg px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                user.isWalletVerified ? 'bg-emerald-700 text-white' : 'bg-amber-700 text-white'
              }`}
            >
              {user.isWalletVerified ? '✓ Verified' : 'Unverified'}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-center gap-2">
            <span className="font-game text-3xl text-white-outline font-mono-num">
              {user.spcBalance.toFixed(4)} SPC
            </span>
            <SpcCoinIcon size={32} />
          </div>
          <div className="mt-3">
            <button
              type="button"
              onClick={() => {
                soundEngine.click();
                if (!user.isWalletVerified) {
                  setSubModal('verify');
                  return;
                }
                setWdAddress(user.walletAddress || user.tonAddress || '');
                setSubModal('withdraw');
              }}
              className="btn-metal w-full rounded-xl py-2.5 font-game text-lg text-game-sm"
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
              void tonConnectUI.openModal();
            }}
            className="flex-1 rounded-xl border-2 border-[#1B232B] bg-[#303E48] py-2 px-3 text-center font-mono-num text-sm font-bold text-white"
          >
            {shortAddr}
          </button>
          <button
            type="button"
            onClick={() => {
              if (user.walletAddress || user.tonAddress) {
                void handleCopyAddress();
              } else {
                soundEngine.click();
                void tonConnectUI.openModal();
              }
            }}
            className="btn-cyan rounded-xl px-4 py-2 font-game text-base text-game-sm shrink-0"
          >
            {user.walletAddress || user.tonAddress ? t('copy') : 'CONNECT'}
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
                {subModal === 'verify' ? 'WALLET VERIFICATION' : 'WITHDRAW SPC'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setAwaitingVerification(false);
                  setPendingTxAfterConnect(false);
                  setSubModal('none');
                }}
                className="btn-metal rounded-lg px-2.5 py-1 font-game text-xs text-white"
              >
                CLOSE
              </button>
            </div>

            {subModal === 'verify' && (
              <div className="sci-plate rounded-xl p-4 space-y-3 text-center text-slate-900">
                <p className="text-xs font-bold leading-relaxed text-slate-800">
                  Verify ownership of your TON wallet with a one-time <span className="font-extrabold text-teal-900">0.1 TON</span> payment (<span className="font-mono-num">verify_{user.telegramId}</span>).
                </p>

                {awaitingVerification ? (
                  <div className="rounded-xl border-2 border-teal-700 bg-teal-950/90 p-4 text-white space-y-2">
                    <div className="mx-auto h-7 w-7 animate-spin rounded-full border-4 border-cyan-300 border-t-transparent" />
                    <div className="font-game text-sm text-cyan-200">
                      Waiting for payment confirmation...
                    </div>
                    <p className="text-[11px] text-slate-300">
                      Complete the 0.1 TON transfer in your wallet. Status updates automatically once confirmed.
                    </p>
                    <button
                      type="button"
                      onClick={() => void checkAutoVerification()}
                      className="btn-metal mt-1 w-full rounded-xl py-2 font-game text-xs text-white"
                    >
                      CHECK VERIFICATION NOW
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <a
                      href={tonkeeperUrl || verifyDeepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        if (!treasuryAddress || treasuryAddress.includes('xxxx')) {
                          e.preventDefault();
                          showToast('Treasury wallet is not configured on the server yet.');
                          return;
                        }
                        soundEngine.click();
                        setAwaitingVerification(true);
                      }}
                      className="btn-cyan flex w-full items-center justify-center rounded-xl py-3 font-game text-sm text-game-sm shadow-lg"
                    >
                      Verify via Tonkeeper (0.1 TON)
                    </a>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleOneClickVerify}
                      className="btn-metal w-full rounded-xl py-2.5 font-game text-xs text-white"
                    >
                      Connect Wallet &amp; Verify (0.1 TON)
                    </button>
                  </div>
                )}
              </div>
            )}

            {subModal === 'withdraw' && (
              <form onSubmit={handleWithdraw} className="sci-plate rounded-xl p-3 space-y-2.5 text-slate-900">
                <div className="text-[11px] font-bold text-slate-700">
                  Min: {BALANCE.economy.withdrawalMinSpc} SPC · Max: {BALANCE.economy.withdrawalMaxSpc} SPC · Fee: 2%
                </div>
                <div className="flex items-center justify-between rounded-xl border-2 border-slate-700 bg-slate-800 px-3 py-2 text-white">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase text-cyan-300">Verified TON Wallet</div>
                    <div className="font-mono-num text-xs font-bold truncate">
                      {shortenTonAddress(user.walletAddress || user.tonAddress || wdAddress)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void tonConnectUI.openModal()}
                    className="rounded-lg bg-slate-700 px-2.5 py-1 text-[10px] font-bold text-cyan-200 hover:bg-slate-600 shrink-0"
                  >
                    CHANGE
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: 'MIN', val: BALANCE.economy.withdrawalMinSpc },
                    { label: '50%', val: Number(Math.max(BALANCE.economy.withdrawalMinSpc, user.spcBalance * 0.5).toFixed(4)) },
                    { label: 'MAX', val: Number(Math.min(BALANCE.economy.withdrawalMaxSpc, user.spcBalance).toFixed(4)) },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setWdAmount(String(preset.val))}
                      className="rounded-lg border border-slate-600 bg-slate-700 py-1 font-mono-num text-[11px] font-bold text-white hover:bg-slate-600"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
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
