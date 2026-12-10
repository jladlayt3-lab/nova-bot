import { useQuery } from '@tanstack/react-query';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WarTargetDTO } from '../../packages/shared/types.ts';
import { apiFetch, useGameStore } from '../store/gameStore.ts';
import { soundEngine } from '../utils/audio.ts';
import { CommanderAvatar } from './GameArt.tsx';

export function WarScreen() {
  const { t } = useTranslation();
  const user = useGameStore((s) => s.user);
  const startBattle = useGameStore((s) => s.startBattle);
  const showToast = useGameStore((s) => s.showToast);
  const [search, setSearch] = useState('');

  const { data, refetch, isFetching } = useQuery({
    queryKey: ['war-targets', search],
    queryFn: () => apiFetch<{ targets: WarTargetDTO[] }>(`/api/war/targets?q=${encodeURIComponent(search)}`),
    enabled: Boolean(user),
  });

  if (!user) return null;

  const targets = data?.targets || [];
  const totalTroops = user.units.trooper + user.units.mech + user.units.tank + user.units.drone;

  const handleAttack = (target: WarTargetDTO) => {
    soundEngine.click();
    if (user.energy < 1) {
      showToast('Not enough Energy (1 required)');
      return;
    }
    if (totalTroops <= 0) {
      showToast('Train troops in ARMY CAMP first!');
      return;
    }
    startBattle(target);
  };

  return (
    <div className="relative z-10 flex h-full w-full flex-col items-center overflow-y-auto px-3 pt-[108px] pb-[92px] no-scrollbar">
      <div className="w-full max-w-[420px] space-y-2.5">
        <div className="mx-auto w-56 rounded-xl banner-plate py-1.5 text-center">
          <h1 className="font-game text-2xl text-game-title tracking-wider">{t('war')}</h1>
        </div>

        <div className="flex items-center gap-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID or Commander..."
            className="flex-1 rounded-xl border-2 border-[#1B2229] bg-[#242E38]/95 px-3 py-1.5 text-xs font-semibold text-white placeholder:text-slate-400"
          />
          <button
            type="button"
            onClick={() => {
              soundEngine.click();
              refetch();
            }}
            className="btn-metal rounded-xl px-3 py-1.5 font-game text-xs text-white"
          >
            {isFetching ? '...' : 'SCAN'}
          </button>
        </div>

        <div className="space-y-2.5">
          {targets.map((target, idx) => (
            <div key={target.id} className="sci-plate flex items-center justify-between gap-2 rounded-2xl px-2.5 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-game text-2xl text-game-title w-9 text-center shrink-0">
                  #{idx + 1}
                </span>
                <div className="rounded-full sci-frame p-0.5 shrink-0">
                  <CommanderAvatar avatarId={target.avatarId} size={50} />
                </div>
                <div className="min-w-0">
                  <div className="font-game text-sm leading-none text-game-sm">PWR</div>
                  <div className="font-game text-xl leading-tight text-game-title font-mono-num">
                    {target.power.toLocaleString()}
                  </div>
                  <div className="text-[10px] font-bold text-slate-700 truncate">
                    {target.username} · +{target.lootPreview.spc} SPC
                    {target.shieldUntil && target.shieldUntil > Date.now() ? ' · 🛡️ SHIELD' : ''}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleAttack(target)}
                className="btn-cyan rounded-xl px-4 py-2.5 font-game text-base text-game-sm shrink-0"
              >
                {t('attack')}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
