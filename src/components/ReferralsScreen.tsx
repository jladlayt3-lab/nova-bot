import { useQuery } from '@tanstack/react-query';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { BALANCE } from '../../packages/shared/balance.ts';
import type { ReferralFriendDTO } from '../../packages/shared/types.ts';
import { apiFetch, useGameStore } from '../store/gameStore.ts';
import { soundEngine } from '../utils/audio.ts';
import { CommanderAvatar, GoldCoinIcon, SpcCoinIcon } from './GameArt.tsx';

export function ReferralsScreen() {
  const { t } = useTranslation();
  const user = useGameStore((s) => s.user);
  const showToast = useGameStore((s) => s.showToast);

  const { data: referralPayload, isLoading } = useQuery({
    queryKey: ['referrals', user?.telegramId],
    queryFn: () =>
      apiFetch<{
        referrals: {
          inviteLink: string;
          totalFriends: number;
          totalEarnedCrystals: number;
          totalEarnedSpc: number;
          referralPercentage?: number;
          friends: ReferralFriendDTO[];
        };
      }>(`/api/referrals/${user?.telegramId}`),
    enabled: Boolean(user?.telegramId),
    refetchInterval: 15000,
  });

  if (!user) return null;

  const referrals = referralPayload?.referrals || user.referrals;
  const referralPct = referrals.referralPercentage ?? 5;
  const fullUrl = `https://${referrals.inviteLink}`;

  const handleCopy = async () => {
    soundEngine.click();
    try {
      await navigator.clipboard.writeText(fullUrl);
      showToast('Invite link copied!');
    } catch {
      showToast(referrals.inviteLink);
    }
  };

  const handleInvite = async () => {
    soundEngine.click();
    const shareText = encodeURIComponent(
      `Join my squad in NOVA INVASION! Build your desert base & earn SPC on TON:`
    );
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(fullUrl)}&text=${shareText}`;
    const tg = (window as any).Telegram?.WebApp;
    if (tg?.openTelegramLink) {
      tg.openTelegramLink(shareUrl);
      return;
    }
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'NOVA INVASION',
          text: 'Join my squad in NOVA INVASION & earn SPC on TON!',
          url: fullUrl,
        });
        return;
      }
    } catch {
      // fallback to copy
    }
    await handleCopy();
  };

  return (
    <div className="relative z-10 flex h-full w-full flex-col items-center overflow-y-auto px-3 pt-[108px] pb-[92px] no-scrollbar">
      <div className="w-full max-w-[420px] space-y-2.5">
        <div className="mx-auto w-64 rounded-xl banner-plate py-1.5 text-center">
          <h1 className="font-game text-2xl text-game-title tracking-wider">{t('referrals')}</h1>
        </div>

        <div className="sci-plate rounded-2xl p-3">
          <div className="flex items-stretch gap-2.5">
            <div className="flex-1 min-w-0 flex flex-col justify-between">
              <div className="text-center font-game text-xl text-game-title">{t('invite')}</div>
              <div className="mt-1 rounded-xl border-2 border-[#25E6D8] bg-[#213B44] px-2.5 py-2 text-center shadow-[0_0_12px_rgba(37,230,216,0.25)]">
                <div className="font-mono-num text-[11px] font-bold text-white break-all leading-snug">
                  {referrals.inviteLink}
                </div>
              </div>
            </div>
            <div className="flex w-[108px] shrink-0 flex-col gap-2 justify-center">
              <button
                type="button"
                onClick={handleInvite}
                className="btn-cyan rounded-xl py-2.5 font-game text-base text-game-sm"
              >
                {t('invite')}
              </button>
              <button
                type="button"
                onClick={handleCopy}
                className="btn-metal rounded-xl py-2.5 font-game text-base text-game-sm"
              >
                {t('copy')}
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="sci-plate rounded-2xl py-2.5 px-3 text-center">
            <div className="font-game text-base text-game-sm">{t('friends')}</div>
            <div className="mt-0.5 font-game text-3xl text-white-outline font-mono-num">
              {referrals.totalFriends}
            </div>
          </div>
          <div className="sci-plate rounded-2xl py-2.5 px-3 text-center">
            <div className="font-game text-base text-game-sm">{t('earned')}</div>
            <div className="mt-0.5 flex items-center justify-center gap-1.5">
              <SpcCoinIcon size={22} />
              <span className="font-game text-xl text-cyan-outline font-mono-num">
                +{Number(referrals.totalEarnedSpc || 0).toFixed(4)} SPC
              </span>
            </div>
            <div className="mt-0.5 flex items-center justify-center gap-1 text-[11px] font-bold text-slate-700">
              <GoldCoinIcon size={14} />
              <span className="font-mono-num">
                +{referrals.totalEarnedCrystals.toLocaleString()} Crystals
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border-2 border-[#1C232A] bg-[#26313C]/90 px-3 py-2 text-[11px] text-slate-200">
          <div className="flex items-center justify-between font-bold text-cyan-300">
            <span>{referralPct}% Instant Commission</span>
            <span>+{BALANCE.referrals.registrationCrystalBonus} Crystals / Recruit</span>
          </div>
        </div>

        <div className="space-y-2">
          {isLoading && referrals.friends.length === 0 ? (
            <div className="sci-plate rounded-2xl p-4 text-center text-xs font-bold text-slate-700">
              Loading invited commanders...
            </div>
          ) : referrals.friends.length === 0 ? (
            <div className="sci-plate rounded-2xl p-4 text-center text-xs font-bold text-slate-700">
              No invited friends yet. Share your link to earn {referralPct}% SPC commission!
            </div>
          ) : (
            referrals.friends.map((f) => {
              const name = f.username || `Cmdr_${f.telegramId.slice(-4)}`;
              const isVerified = Boolean(f.isWalletVerified || f.qualified);
              const isRemoteAvatar =
                typeof f.avatarId === 'string' &&
                (f.avatarId.startsWith('http://') || f.avatarId.startsWith('https://'));

              return (
                <div
                  key={f.telegramId}
                  className="sci-plate flex items-center justify-between gap-2.5 rounded-2xl px-3 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="rounded-full sci-frame p-0.5 shrink-0">
                      {isRemoteAvatar ? (
                        <img
                          src={f.avatarId}
                          alt={name}
                          referrerPolicy="no-referrer"
                          className="h-11 w-11 rounded-full object-cover"
                        />
                      ) : (
                        <CommanderAvatar avatarId={f.avatarId || 'cmd_1'} size={44} />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-game text-base text-game-sm truncate">{name}</span>
                        <span
                          className={`text-[10px] font-extrabold uppercase ${
                            isVerified ? 'text-emerald-800' : 'text-amber-800'
                          }`}
                        >
                          · {isVerified ? 'Verified' : 'Pending'}
                        </span>
                      </div>
                      <div className="font-mono-num text-[11px] font-bold text-slate-700">
                        TG ID: {f.telegramId}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-col items-end shrink-0">
                    <div className="flex items-center gap-1 font-mono-num text-xs font-extrabold text-teal-950">
                      <SpcCoinIcon size={15} />
                      <span>+{Number(f.earnedSpc || 0).toFixed(4)} SPC</span>
                    </div>
                    {f.earnedCrystals > 0 && (
                      <div className="font-mono-num text-[10px] font-bold text-slate-700">
                        +{f.earnedCrystals} Crystals
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
