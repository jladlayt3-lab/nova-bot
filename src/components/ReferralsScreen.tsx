import React from 'react';
import { useTranslation } from 'react-i18next';
import { BALANCE } from '../../packages/shared/balance.ts';
import { useGameStore } from '../store/gameStore.ts';
import { soundEngine } from '../utils/audio.ts';
import { CommanderAvatar, GoldCoinIcon, RasterAsset } from './GameArt.tsx';

export function ReferralsScreen() {
  const { t } = useTranslation();
  const user = useGameStore((s) => s.user);
  const showToast = useGameStore((s) => s.showToast);

  if (!user) return null;

  const fullUrl = `https://${user.referrals.inviteLink}`;

  const handleCopy = async () => {
    soundEngine.click();
    try {
      await navigator.clipboard.writeText(fullUrl);
      showToast('Invite link copied!');
    } catch {
      showToast(user.referrals.inviteLink);
    }
  };

  const handleInvite = () => {
    soundEngine.click();
    const shareText = encodeURIComponent(
      `Join my squad in NOVA INVASION! Build your desert base & earn SPC on TON:`
    );
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(fullUrl)}&text=${shareText}`;
    const tg = (window as any).Telegram?.WebApp;
    if (tg?.openTelegramLink) {
      tg.openTelegramLink(shareUrl);
    } else {
      window.open(shareUrl, '_blank', 'noopener,noreferrer');
    }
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
                  {user.referrals.inviteLink}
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
            <div className="mt-0.5 font-game text-3xl text-white-outline">
              {user.referrals.totalFriends}
            </div>
          </div>
          <div className="sci-plate rounded-2xl py-2.5 px-3 text-center">
            <div className="font-game text-base text-game-sm">{t('earned')}</div>
            <div className="mt-0.5 flex items-center justify-center gap-1.5">
              <GoldCoinIcon size={26} />
              <span className="font-game text-2xl text-cyan-outline">
                +{user.referrals.totalEarnedCrystals.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border-2 border-[#1C232A] bg-[#26313C]/90 px-3 py-2 text-[11px] text-slate-200">
          <div className="flex items-center justify-between font-bold text-cyan-300">
            <span>Tier 1: 10% · Tier 2: 3%</span>
            <span>+{BALANCE.referrals.registrationCrystalBonus} Crystals / Recruit</span>
          </div>
        </div>

        <div className="space-y-2">
          {user.referrals.friends.map((f) => (
            <div key={f.telegramId} className="sci-plate flex items-center justify-between gap-2.5 rounded-2xl px-3 py-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="rounded-full sci-frame p-0.5 shrink-0">
                  <CommanderAvatar avatarId={f.avatarId} size={44} />
                </div>
                <div className="min-w-0">
                  <div className="font-game text-base text-game-sm truncate">
                    ID: {f.telegramId}
                  </div>
                  <div className="text-[11px] font-bold text-slate-700">
                    {f.username} · Tier {f.tier}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 rounded-xl border-2 border-[#25E6D8] bg-[#2E4D58] px-3 py-1.5 shadow-[0_0_10px_rgba(37,230,216,0.3)] shrink-0">
                <RasterAsset filename="icon_crystal.png" alt="Crystals" size={18} />
                <span className="font-game text-base text-white-outline">+{f.earnedCrystals}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
