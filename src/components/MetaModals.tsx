import { useQuery } from '@tanstack/react-query';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getLeagueForTrophies } from '../../packages/shared/balance.ts';
import type { SupportedLang } from '../../packages/shared/types.ts';
import { setAppLanguage } from '../i18n/index.ts';
import { apiFetch, useGameStore } from '../store/gameStore.ts';
import { soundEngine } from '../utils/audio.ts';
import { CommanderAvatar, RasterAsset, SpcCoinIcon } from './GameArt.tsx';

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

          <div className="grid grid-cols-2 gap-2">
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

  const selectSkin = async (skin: string) => {
    soundEngine.click();
    try {
      await apiFetch('/api/settings', { method: 'POST', body: JSON.stringify({ avatarId: skin }) });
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
            <CommanderAvatar avatarId={user.avatarId} size={64} />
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
                  className={`rounded-full p-0.5 border-2 ${
                    user.avatarId === skin ? 'border-[#25E6D8] scale-105' : 'border-slate-600'
                  }`}
                >
                  <CommanderAvatar avatarId={skin} size={46} />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function LeaderboardModal() {
  const setModal = useGameStore((s) => s.setModal);
  const { data } = useQuery({
    queryKey: ['leaderboard'],
    queryFn: () => apiFetch<{ leaderboard: any[] }>('/api/leaderboard'),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm">
      <div className="w-full max-w-[400px] sci-frame rounded-2xl p-3">
        <div className="flex items-center justify-between pb-2">
          <h2 className="font-game text-xl text-game-title">SECTOR LEADERBOARD</h2>
          <button type="button" onClick={() => setModal(null)} className="btn-metal rounded-xl px-3 py-1 font-game text-xs text-white">CLOSE</button>
        </div>
        <div className="sci-plate rounded-xl p-2.5 space-y-2 max-h-[65vh] overflow-y-auto no-scrollbar">
          {(data?.leaderboard || []).map((row) => (
            <div key={row.telegramId} className="flex items-center justify-between rounded-xl bg-[#D8CBB4] px-2.5 py-2 border border-slate-500">
              <div className="flex items-center gap-2">
                <span className="font-game text-lg text-game-sm w-7 text-center">#{row.rank}</span>
                <CommanderAvatar avatarId={row.avatarId} size={36} />
                <div>
                  <div className="text-xs font-extrabold text-slate-900">{row.username}</div>
                  <div className="font-mono-num text-[10px] font-bold text-slate-700">PWR {row.power.toLocaleString()}</div>
                </div>
              </div>
              <div className="flex items-center gap-1 font-mono-num text-xs font-extrabold text-teal-950">
                <RasterAsset filename="icon_trophy.png" alt="Trophies" size={14} />
                <span>{row.trophies}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminModal() {
  const setModal = useGameStore((s) => s.setModal);
  const showToast = useGameStore((s) => s.showToast);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [broadcastMsg, setBroadcastMsg] = useState('');

  const { data: statusData } = useQuery({
    queryKey: ['admin-auth-status'],
    queryFn: () => fetch('/api/admin/auth/status').then((r) => r.json()),
  });

  const { data: overview, refetch } = useQuery({
    queryKey: ['admin-overview', adminToken],
    queryFn: async () => {
      const r = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (!r.ok) throw new Error('Unauthorized');
      return r.json();
    },
    enabled: Boolean(adminToken),
  });

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = statusData?.configured ? '/api/admin/auth/login' : '/api/admin/auth/claim';
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const d = await r.json();
    if (!r.ok) {
      showToast(d.error || 'Auth failed');
      return;
    }
    setAdminToken(d.adminToken);
  };

  const adminPost = async (path: string, body: any) => {
    await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify(body),
    });
    refetch();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm">
      <div className="flex w-full max-w-[440px] max-h-[88vh] flex-col sci-frame rounded-2xl p-3">
        <div className="flex items-center justify-between pb-2">
          <h2 className="font-game text-xl text-game-title">ADMIN OPS CONSOLE</h2>
          <button type="button" onClick={() => setModal(null)} className="btn-metal rounded-xl px-3 py-1 font-game text-xs text-white">CLOSE</button>
        </div>

        <div className="sci-plate flex-1 overflow-y-auto rounded-xl p-3 text-slate-900 space-y-3 no-scrollbar">
          {!adminToken ? (
            <form onSubmit={handleAuth} className="space-y-2.5">
              <p className="text-xs font-bold">
                {statusData?.configured
                  ? 'Enter Admin Passcode to unlock Ops Console:'
                  : 'First-Run Setup: Claim your Admin Passcode (min 6 chars):'}
              </p>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Admin passcode..."
                className="w-full rounded-xl border-2 border-slate-700 bg-white px-3 py-2 text-xs font-bold"
              />
              <button type="submit" className="btn-cyan w-full rounded-xl py-2 font-game text-sm text-game-sm">
                {statusData?.configured ? 'UNLOCK CONSOLE' : 'CLAIM & UNLOCK'}
              </button>
            </form>
          ) : overview ? (
            <>
              <div className="grid grid-cols-3 gap-1.5 text-center">
                <div className="rounded-lg bg-slate-800 p-2 text-white">
                  <div className="text-[10px] text-slate-400">PLAYERS</div>
                  <div className="font-mono-num text-sm font-bold">{overview.totalUsers}</div>
                </div>
                <div className="rounded-lg bg-slate-800 p-2 text-white">
                  <div className="text-[10px] text-slate-400">SPC TODAY</div>
                  <div className="font-mono-num text-sm font-bold text-cyan-300">{overview.spcEmittedToday}</div>
                </div>
                <div className="rounded-lg bg-slate-800 p-2 text-white">
                  <div className="text-[10px] text-slate-400">PENDING WD</div>
                  <div className="font-mono-num text-sm font-bold text-amber-300">{overview.pendingWithdrawals}</div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => adminPost('/api/admin/flags', { doubleMiningActive: !overview.doubleMiningActive })}
                  className={`rounded-lg px-2.5 py-1.5 font-bold text-white ${overview.doubleMiningActive ? 'bg-emerald-700' : 'bg-slate-600'}`}
                >
                  2x Mining: {overview.doubleMiningActive ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => adminPost('/api/admin/flags', { killSwitchSpc: !overview.killSwitchSpc })}
                  className={`rounded-lg px-2.5 py-1.5 font-bold text-white ${overview.killSwitchSpc ? 'bg-red-700' : 'bg-slate-600'}`}
                >
                  SPC Kill-Switch: {overview.killSwitchSpc ? 'ON' : 'OFF'}
                </button>
              </div>

              <div>
                <div className="text-xs font-extrabold mb-1">Withdrawal Queue</div>
                <div className="space-y-1.5">
                  {overview.withdrawals.slice(0, 6).map((w: any) => (
                    <div key={w.id} className="flex items-center justify-between rounded-lg bg-[#D8CBB4] p-2 border border-slate-500 text-xs">
                      <div>
                        <div className="font-mono-num font-bold">ID {w.telegramId} · {w.amountSpc} SPC</div>
                        <div className="text-[10px] font-bold text-slate-700">{w.status}</div>
                      </div>
                      {w.status !== 'CONFIRMED' && w.status !== 'REJECTED' && (
                        <div className="flex gap-1">
                          <button type="button" onClick={() => adminPost(`/api/admin/withdrawals/${w.id}`, { action: 'SENT' })} className="rounded bg-emerald-700 px-2 py-1 text-[10px] font-bold text-white">PAY</button>
                          <button type="button" onClick={() => adminPost(`/api/admin/withdrawals/${w.id}`, { action: 'REJECT' })} className="rounded bg-red-700 px-2 py-1 text-[10px] font-bold text-white">REJECT</button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex gap-1.5">
                <input
                  value={broadcastMsg}
                  onChange={(e) => setBroadcastMsg(e.target.value)}
                  placeholder="Bot broadcast message..."
                  className="flex-1 rounded-lg border border-slate-600 bg-white px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    adminPost('/api/admin/broadcast', { segment: 'ALL', message: broadcastMsg });
                    setBroadcastMsg('');
                    showToast('Broadcast queued!');
                  }}
                  className="btn-cyan rounded-lg px-3 py-1 font-game text-xs text-game-sm"
                >
                  SEND
                </button>
              </div>
            </>
          ) : (
            <div className="text-center text-xs font-bold">Loading Ops data...</div>
          )}
        </div>
      </div>
    </div>
  );
}
