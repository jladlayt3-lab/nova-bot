import confetti from 'canvas-confetti';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BuildingType, QuestState } from '../../packages/shared/types.ts';
import { apiFetch, useGameStore } from '../store/gameStore.ts';
import { soundEngine } from '../utils/audio.ts';
import { GoldCoinIcon, RasterAsset } from './GameArt.tsx';

function QuestRasterIcon({ icon }: { icon: QuestState['icon'] }) {
  const map: Record<QuestState['icon'], string> = {
    crystals: 'quest_crystals.png',
    radar: 'quest_radar.png',
    trooper: 'quest_trooper.png',
    raid: 'quest_raid.png',
    food_dome: 'quest_food_dome.png',
    referral: 'quest_referral.png',
    streak: 'icon_gold_coin.png',
    channel: 'quest_channel.png',
  };
  return <RasterAsset filename={map[icon] || 'quest_crystals.png'} alt={icon} size={52} />;
}

export function QuestsScreen() {
  const { t } = useTranslation();
  const user = useGameStore((s) => s.user);
  const setActiveTab = useGameStore((s) => s.setActiveTab);
  const setModal = useGameStore((s) => s.setModal);
  const showToast = useGameStore((s) => s.showToast);
  const [tab, setTab] = useState<'all' | 'daily' | 'weekly' | 'achievements' | 'special'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openedChannelIds, setOpenedChannelIds] = useState<Record<string, boolean>>({});

  if (!user) return null;

  const filtered = tab === 'all' ? user.quests : user.quests.filter((q) => q.tab === tab);
  const hasClaimable = user.quests.some((q) => !q.claimed && q.progress >= q.target);

  const handleClaim = async (q: QuestState) => {
    soundEngine.collect();
    setBusyId(q.id);
    try {
      const res = await apiFetch('/api/quests/' + q.id + '/claim', { method: 'POST' });
      confetti({ particleCount: 45, spread: 60, origin: { y: 0.7 } });
      showToast(`+${q.rewardCrystals} Crystals · +${res.spcCredited || 0} SPC`);
    } catch (e: any) {
      showToast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleVerifyChannelTask = async (q: QuestState) => {
    soundEngine.click();
    setBusyId(q.id);
    try {
      const res = await apiFetch<any>('/api/tasks/verify', {
        method: 'POST',
        body: JSON.stringify({ questId: q.id }),
      });
      if (res?.verified) {
        confetti({ particleCount: 45, spread: 60, origin: { y: 0.7 } });
        showToast(`Verified! +${q.rewardCrystals} Crystals · +${res.spcCredited || 0} SPC`);
      }
    } catch (e: any) {
      showToast(e?.message || 'Join the channel first, then tap Verify.');
    } finally {
      setBusyId(null);
    }
  };

  const handleClaimAll = async () => {
    soundEngine.collect();
    try {
      const res = await apiFetch('/api/quests/claim-all', { method: 'POST' });
      if (res.claimed?.length) {
        confetti({ particleCount: 70, spread: 75, origin: { y: 0.65 } });
        showToast(`Claimed ${res.claimed.length} quests!`);
      }
    } catch (e: any) {
      showToast(e.message);
    }
  };

  const handleClaimStreak = async () => {
    soundEngine.collect();
    try {
      const res = await apiFetch('/api/streak/claim', { method: 'POST' });
      confetti({ particleCount: 40, spread: 55, origin: { y: 0.6 } });
      showToast(`Day Streak +${res.bonusCrystals} Crystals · +${res.spcCredited} SPC`);
    } catch (e: any) {
      showToast(e.message);
    }
  };

  const handleGo = (q: QuestState) => {
    soundEngine.click();
    if (q.externalUrl) {
      setOpenedChannelIds((prev) => ({ ...prev, [q.id]: true }));
      const tg = (window as any).Telegram?.WebApp;
      if (tg?.openTelegramLink && q.externalUrl.startsWith('https://t.me/')) {
        tg.openTelegramLink(q.externalUrl);
      } else if (tg?.openLink) {
        tg.openLink(q.externalUrl);
      }
      return;
    }
    if (q.deepLink.startsWith('building:')) {
      const bType = q.deepLink.split(':')[1] as BuildingType;
      setActiveTab('base');
      setModal({ type: 'building', buildingType: bType });
    } else {
      setActiveTab(q.deepLink as any);
    }
  };

  return (
    <div className="relative z-10 flex h-full w-full flex-col items-center overflow-y-auto px-3 pt-[108px] pb-[92px] no-scrollbar">
      <div className="w-full max-w-[420px] space-y-2.5">
        <div className="mx-auto w-60 rounded-xl banner-plate py-1.5 text-center">
          <h1 className="font-game text-2xl text-game-title tracking-wider">{t('quests')}</h1>
        </div>

        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {(['all', 'daily', 'weekly', 'achievements', 'special'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  soundEngine.click();
                  setTab(k);
                }}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold uppercase whitespace-nowrap shrink-0 border-2 ${
                  tab === k
                    ? 'border-[#12262E] bg-[#25E6D8] text-[#0D2129]'
                    : 'border-[#1B2128] bg-[#36414D]/90 text-slate-200'
                }`}
              >
                {k}
              </button>
            ))}
          </div>
          {hasClaimable && (
            <button
              type="button"
              onClick={handleClaimAll}
              className="btn-cyan rounded-lg px-2.5 py-1 font-game text-[11px] text-game-sm whitespace-nowrap shrink-0"
            >
              CLAIM ALL
            </button>
          )}
        </div>

        <div className="sci-plate flex items-center justify-between rounded-xl px-3 py-2">
          <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
            <RasterAsset filename="icon_energy.png" alt="Streak" size={20} />
            <span>7-DAY STREAK · DAY {user.dailyStreak}/7</span>
          </div>
          <button
            type="button"
            disabled={user.streakClaimedToday}
            onClick={handleClaimStreak}
            className={`${user.streakClaimedToday ? 'btn-metal opacity-60' : 'btn-cyan'} rounded-lg px-3 py-1 font-game text-xs text-game-sm`}
          >
            {user.streakClaimedToday ? 'CLAIMED' : 'CHECK IN'}
          </button>
        </div>

        <div className="space-y-2.5">
          {filtered.map((q) => {
            const pct = Math.min(100, Math.round((q.progress / Math.max(1, q.target)) * 100));
            const complete = q.progress >= q.target;
            const isChannelTask = q.code === 'JOIN_NOVA_CHANNEL' || Boolean(q.externalUrl);
            const hasOpenedChannel = Boolean(openedChannelIds[q.id]);

            return (
              <div key={q.id} className="sci-plate flex items-center gap-2.5 rounded-2xl p-2.5">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full overflow-hidden">
                  <QuestRasterIcon icon={q.icon} />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="font-game text-[15px] leading-tight text-game-sm truncate">
                    {q.title}
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <div className="relative h-5 flex-1 overflow-hidden rounded-full border-2 border-[#1B2228] bg-[#2D3640]">
                      <div
                        className="h-full bg-gradient-to-r from-[#19B5C9] to-[#4DF6EB] transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                      <span className="absolute inset-0 flex items-center justify-center font-mono-num text-[11px] font-extrabold text-white drop-shadow">
                        {q.progress}/{q.target}
                      </span>
                    </div>
                    <div className="flex items-center gap-0.5 rounded-lg bg-[#2A333D] px-1.5 py-0.5 border border-[#171D23]">
                      <span className="font-mono-num text-xs font-extrabold text-[#FFF3A8]">
                        +{q.rewardCrystals}
                      </span>
                      <GoldCoinIcon size={16} />
                    </div>
                  </div>
                </div>

                <div className="shrink-0">
                  {q.claimed ? (
                    <span className="inline-block rounded-xl bg-emerald-800/80 px-3 py-2 font-game text-xs text-emerald-200 border-2 border-emerald-950">
                      DONE
                    </span>
                  ) : complete ? (
                    <button
                      type="button"
                      disabled={busyId === q.id}
                      onClick={() => handleClaim(q)}
                      className="btn-cyan min-w-[78px] rounded-xl px-3 py-2.5 font-game text-base text-game-sm"
                    >
                      {t('claim')}
                    </button>
                  ) : isChannelTask ? (
                    hasOpenedChannel ? (
                      <button
                        type="button"
                        disabled={busyId === q.id}
                        onClick={() => handleVerifyChannelTask(q)}
                        className="btn-cyan min-w-[78px] rounded-xl px-3 py-2.5 font-game text-sm text-game-sm"
                      >
                        {busyId === q.id ? '...' : 'VERIFY'}
                      </button>
                    ) : (
                      <a
                        href={q.externalUrl || 'https://t.me/spacearmy_bot'}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => handleGo(q)}
                        className="btn-metal inline-flex items-center justify-center min-w-[78px] rounded-xl px-3 py-2.5 font-game text-base text-game-sm"
                      >
                        {t('go')}
                      </a>
                    )
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleGo(q)}
                      className="btn-metal min-w-[78px] rounded-xl px-3 py-2.5 font-game text-base text-game-sm"
                    >
                      {t('go')}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
