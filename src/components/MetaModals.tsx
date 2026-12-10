import { useQuery } from '@tanstack/react-query';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getLeagueForTrophies } from '../../packages/shared/balance.ts';
import type { SupportedLang } from '../../packages/shared/types.ts';
import { setAppLanguage } from '../i18n/index.ts';
import { apiFetch, useGameStore } from '../store/gameStore.ts';
import { soundEngine } from '../utils/audio.ts';
import { AdminDashboard } from './AdminDashboard.tsx';
import { CommanderAvatar, RasterAsset, SpcCoinIcon } from './GameArt.tsx';

export { AdminDashboard };

export function GlobeMenuModal() {
  const { t } = useTranslation();
  const user = useGameStore((s) => s.user);
  const setModal = useGameStore((s) => s.setModal);
  const setAssetStudioOpen = useGameStore((s) => s.setAssetStudioOpen);
  const showToast = useGameStore((s) => s.showToast);

  if (!user) return null;

  const updateSetting = async (patch: any) => {
    try {
      await apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      if (patch.lang) setAppLanguage(patch.lang);
      const nextSfx = patch.sfxVolume ?? user.settings.sfxVolume;
      const nextMus = patch.musicVolume ?? user.settings.musicVolume;
      const nextHap = patch.haptics ?? user.settings.haptics;
      soundEngine.setVolumes(nextSfx, nextMus, nextHap);
    } catch (e: any) {
      showToast(e.message);
    }
  };

  const langs: Array<{ code: SupportedLang; label: string }> = [
    { code: 'en', label: 'EN' },
    { code: 'ru', label: 'RU' },
    { code: 'es', label: 'ES' },
    { code: 'tr', label: 'TR' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm">
      <div className="w-full max-w-[400px] sci-frame rounded-2xl p-3">
        <div className="flex items-center justify-between pb-2">
          <h2 className="font-game text-xl text-game-title">COMMAND CENTER</h2>
          <button
            type="button"
            onClick={() => {
              soundEngine.click();
              setModal(null);
            }}
            className="btn-metal rounded-xl px-3 py-1 font-game text-xs text-white"
          >
            CLOSE
          </button>
        </div>

        <div className="sci-plate rounded-xl p-3 space-y-3 text-slate-900 max-h-[72vh] overflow-y-auto no-scrollbar">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                soundEngine.click();
                setModal({ type: 'leaderboard' });
              }}
              className="btn-cyan flex items-center justify-center gap-1.5 rounded-xl py-2 font-game text-xs text-game-sm"
            >
              <RasterAsset filename="icon_trophy.png" alt="Leaderboard" size={18} />
              <span>{t('leaderboard')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                soundEngine.click();
                setModal({ type: 'level_map', buildingType: 'base' });
              }}
              className="btn-cyan flex items-center justify-center gap-1.5 rounded-xl py-2 font-game text-xs text-game-sm"
            >
              <RasterAsset filename="bld_base.png" alt="Map" size={18} />
              <span>{t('levelMap')}</span>
            </button>
          </div>

          <div className="rounded-xl border border-slate-400 bg-[#D8CBB4] p-2.5 space-y-2 text-xs font-bold">
            <div className="flex items-center justify-between">
              <span>SFX Volume</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.1}
                value={user.settings.sfxVolume}
                onChange={(e) => updateSetting({ sfxVolume: Number(e.target.value) })}
              />
            </div>
            <div className="flex items-center justify-between">
              <span>Music Volume</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.1}
                value={user.settings.musicVolume}
                onChange={(e) => updateSetting({ musicVolume: Number(e.target.value) })}
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <span>Desert Night Mode</span>
              <button
                type="button"
                onClick={() => updateSetting({ nightMode: !user.settings.nightMode })}
                className={`rounded-lg px-3 py-1 font-bold text-white ${user.settings.nightMode ? 'bg-teal-700' : 'bg-slate-600'}`}
              >
                {user.settings.nightMode ? 'NIGHT' : 'DAY'}
              </button>
            </div>
            <div className="flex items-center justify-between">
              <span>Haptics</span>
              <button
                type="button"
                onClick={() => updateSetting({ haptics: !user.settings.haptics })}
                className={`rounded-lg px-3 py-1 font-bold text-white ${user.settings.haptics ? 'bg-teal-700' : 'bg-slate-600'}`}
              >
                {user.settings.haptics ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          <div>
            <div className="text-xs font-extrabold mb-1">Language</div>
            <div className="grid grid-cols-4 gap-1.5">
              {langs.map((l) => (
                <button
                  key={l.code}
                  type="button"
                  onClick={() => {
                    soundEngine.click();
                    updateSetting({ lang: l.code });
                  }}
                  className={`rounded-lg py-1.5 font-mono-num text-xs font-extrabold border-2 ${
                    user.lang === l.code
                      ? 'border-teal-800 bg-[#25E6D8] text-slate-900'
                      : 'border-slate-600 bg-slate-700 text-white'
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>

          <div className={user.isAdmin ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1 gap-2'}>
            <button
              type="button"
              onClick={() => {
                soundEngine.click();
                setModal(null);
                setAssetStudioOpen(true);
              }}
              className="btn-cyan rounded-xl py-2 font-game text-xs text-game-sm"
            >
              ASSET GENERATOR
            </button>
            {user.isAdmin && (
              <button
                type="button"
                onClick={() => {
                  soundEngine.click();
                  setModal({ type: 'admin' });
                }}
                className="btn-metal rounded-xl py-2 font-game text-xs text-amber-200"
              >
                {t('admin')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ProfileModal() {
  const user = useGameStore((s) => s.user);
  const setModal = useGameStore((s) => s.setModal);
  const showToast = useGameStore((s) => s.showToast);

  if (!user) return null;
  const league = getLeagueForTrophies(user.trophies);
  const currentAvatar = user.activeSkin || user.avatarId || 'cmd_1';

  const selectSkin = async (skin: string) => {
    soundEngine.click();
    try {
      await apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify({ avatarId: skin, activeSkin: skin }),
      });
      showToast('Commander appearance updated!');
    } catch (e: any) {
      showToast(e.message);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm">
      <div className="w-full max-w-[390px] sci-frame rounded-2xl p-3">
        <div className="flex items-center justify-between pb-2">
          <h2 className="font-game text-xl text-game-title">COMMANDER PROFILE</h2>
          <button type="button" onClick={() => setModal(null)} className="btn-metal rounded-xl px-3 py-1 font-game text-xs text-white">CLOSE</button>
        </div>
        <div className="sci-plate rounded-xl p-3 space-y-3 text-slate-900">
          <div className="flex items-center gap-3">
            <CommanderAvatar avatarId={currentAvatar} size={64} />
            <div>
              <div className="font-game text-xl text-slate-900">{user.username}</div>
              <div className="font-mono-num text-xs font-bold text-slate-700">ID: {user.telegramId}</div>
              <div className="flex items-center gap-1 text-xs font-extrabold text-teal-900">
                <RasterAsset filename="icon_trophy.png" alt="Trophies" size={14} />
                <span>{league.name} · {user.trophies} · PWR {user.power.toLocaleString()}</span>
              </div>
            </div>
          </div>

          <div>
            <div className="text-xs font-extrabold mb-1.5">Commander Skins</div>
            <div className="flex items-center justify-between gap-2">
              {['cmd_1', 'cmd_2', 'cmd_3', 'cmd_4', 'cmd_5'].map((skin) => (
                <button
                  key={skin}
                  type="button"
                  onClick={() => selectSkin(skin)}
                  className={`rounded-full p-0.5 border-2 transition-transform ${
                    currentAvatar === skin
                      ? 'border-[#25E6D8] scale-110 shadow-[0_0_12px_rgba(37,230,216,0.75)]'
                      : 'border-slate-600 opacity-85 hover:opacity-100'
                  }`}
                >
                  <CommanderAvatar avatarId={skin} size={46} />
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              soundEngine.click();
              setModal({ type: 'leaderboard' });
            }}
            className="btn-cyan flex w-full items-center justify-center gap-2 rounded-xl py-2.5 font-game text-sm text-game-sm"
          >
            <RasterAsset filename="icon_trophy.png" alt="Leaderboard" size={18} />
            <span>LEADERBOARD (TOP 50)</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function LeaderboardModal() {
  const setModal = useGameStore((s) => s.setModal);
  const { data, isLoading } = useQuery({
    queryKey: ['leaderboard'],
    queryFn: () => apiFetch<{ leaderboard: any[] }>('/api/leaderboard'),
  });

  const rows = data?.leaderboard || [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm">
      <div className="w-full max-w-[420px] sci-frame rounded-2xl p-3">
        <div className="flex items-center justify-between pb-2">
          <h2 className="font-game text-xl text-game-title">TOP 50 LEADERBOARD</h2>
          <button
            type="button"
            onClick={() => {
              soundEngine.click();
              setModal(null);
            }}
            className="btn-metal rounded-xl px-3 py-1 font-game text-xs text-white"
          >
            CLOSE
          </button>
        </div>
        <div className="sci-plate rounded-xl p-2.5 space-y-2 max-h-[68vh] overflow-y-auto no-scrollbar">
          {isLoading ? (
            <div className="py-6 text-center text-xs font-bold text-slate-700">
              Loading Top 50 commanders...
            </div>
          ) : rows.length === 0 ? (
            <div className="py-6 text-center text-xs font-bold text-slate-700">
              No ranked commanders yet.
            </div>
          ) : (
            rows.map((row) => (
              <div
                key={row.telegramId}
                className="flex items-center justify-between gap-2 rounded-xl bg-[#D8CBB4] px-2.5 py-2 border border-slate-500"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-game text-base text-game-sm w-8 text-center shrink-0">
                    #{row.rank}
                  </span>
                  <CommanderAvatar avatarId={row.avatarId} size={36} />
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-slate-900 truncate">
                      {row.username}
                    </div>
                    <div className="font-mono-num text-[10px] font-bold text-slate-700">
                      PWR {Number(row.power || 0).toLocaleString()} · {row.trophies} 🏆
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 font-mono-num text-xs font-extrabold text-teal-950 shrink-0">
                  <SpcCoinIcon size={15} />
                  <span>{Number(row.spcBalance || 0).toFixed(4)} SPC</span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function AdminModal() {
  const setModal = useGameStore((s) => s.setModal);
  return <AdminDashboard onClose={() => setModal(null)} />;
}
