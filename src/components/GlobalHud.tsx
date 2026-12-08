import React from 'react';
import { useTranslation } from 'react-i18next';
import { getTroopCapacity, getUnitSpec } from '../../packages/shared/balance.ts';
import type { NavTab } from '../../packages/shared/types.ts';
import { useGameStore } from '../store/gameStore.ts';
import { soundEngine } from '../utils/audio.ts';
import { CommanderAvatar, GlobeIcon, NavTabIcon, RasterAsset, SpcCoinIcon } from './GameArt.tsx';

export function GlobalHud() {
  const { t } = useTranslation();
  const user = useGameStore((s) => s.user);
  const activeTab = useGameStore((s) => s.activeTab);
  const activeBattleTarget = useGameStore((s) => s.activeBattleTarget);
  const setActiveTab = useGameStore((s) => s.setActiveTab);
  const setModal = useGameStore((s) => s.setModal);

  if (!user) return null;

  const baseLvl = user.buildings.find((b) => b.type === 'base')?.level || 1;
  const housingLvl = user.buildings.find((b) => b.type === 'housing')?.level || 1;
  const maxCap = getTroopCapacity(baseLvl, housingLvl);
  const usedCap =
    user.units.trooper * getUnitSpec('trooper').housingSize +
    user.units.mech * getUnitSpec('mech').housingSize +
    user.units.tank * getUnitSpec('tank').housingSize +
    user.units.drone * getUnitSpec('drone').housingSize;

  const isInBattle = Boolean(activeBattleTarget);

  const handleNav = (tab: NavTab) => {
    soundEngine.click();
    if (activeTab === tab) {
      setActiveTab('base');
    } else {
      setActiveTab(tab);
    }
  };

  return (
    <>
      {/* TOP BAR */}
      <header className="pointer-events-none fixed top-0 left-0 right-0 z-30 flex flex-col items-center px-3 pt-2">
        <div className="flex w-full max-w-[440px] items-center justify-between gap-2">
          {/* Top-Left Globe Button */}
          <button
            type="button"
            aria-label="Global Menu"
            onClick={() => {
              soundEngine.click();
              setModal({ type: 'globe_menu' });
            }}
            className="pointer-events-auto relative flex h-12 w-12 items-center justify-center rounded-full sci-frame active:scale-95 transition-transform"
          >
            <GlobeIcon size={40} />
          </button>

          {/* Center Base Return Pill when on sub-screens */}
          {!isInBattle && activeTab !== 'base' && (
            <button
              type="button"
              onClick={() => {
                soundEngine.click();
                setActiveTab('base');
              }}
              className="pointer-events-auto px-3 py-1 rounded-full sci-frame text-[11px] font-game text-game-sm tracking-wide hover:brightness-110 active:scale-95"
            >
              {t('base')}
            </button>
          )}

          {/* Top-Right Commander Avatar + ID Plate */}
          <button
            type="button"
            onClick={() => {
              soundEngine.click();
              setModal({ type: 'profile' });
            }}
            className="pointer-events-auto relative flex items-center active:scale-95 transition-transform"
          >
            <div className="z-10 -mr-3 rounded-full p-0.5 sci-frame">
              <CommanderAvatar avatarId={user.activeSkin || user.avatarId} size={42} />
            </div>
            <div className="flex h-9 items-center rounded-r-xl border-2 border-[#1B2229] bg-gradient-to-b from-[#556473] to-[#323D48] pl-5 pr-3 shadow-[0_3px_0_#11161C,inset_0_1px_0_rgba(37,230,216,0.45)]">
              <span className="font-mono-num text-xs font-bold tracking-tight text-white">
                ID: {user.telegramId}
              </span>
            </div>
          </button>
        </div>

        {/* Compact Resource Strip using pure raster icons */}
        {!isInBattle && (
          <div className="pointer-events-auto mt-1.5 flex w-full max-w-[440px] items-center justify-between gap-1 rounded-xl border-2 border-[#1B2128] bg-[#222A33]/90 px-2 py-1 backdrop-blur-sm shadow-md">
            <div className="flex items-center gap-1 min-w-0">
              <RasterAsset filename="icon_crystal.png" alt="Crystals" size={16} />
              <span className="font-mono-num text-[11px] font-bold text-[#B8FFF9] truncate">
                {Math.floor(user.crystals).toLocaleString()}
              </span>
            </div>
            <div className="flex items-center gap-1 min-w-0">
              <RasterAsset filename="icon_food.png" alt="Food" size={16} />
              <span className="font-mono-num text-[11px] font-bold text-[#BBF7D0] truncate">
                {Math.floor(user.food).toLocaleString()}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <RasterAsset filename="icon_energy.png" alt="Energy" size={16} />
              <span className="font-mono-num text-[11px] font-bold text-amber-200">
                {user.energy}/{user.maxEnergy}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <RasterAsset filename="icon_helmet.png" alt="Troops" size={16} />
              <span className="font-mono-num text-[11px] font-bold text-sky-100">
                {usedCap}/{maxCap}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                soundEngine.click();
                setActiveTab('wallet');
              }}
              className="flex items-center gap-1 shrink-0 rounded-md bg-[#112C35] px-1.5 py-0.5 border border-[#25E6D8]/50"
            >
              <SpcCoinIcon size={15} />
              <span className="font-mono-num text-[11px] font-bold text-[#68FFF2]">
                {user.spcBalance.toFixed(4)}
              </span>
            </button>
          </div>
        )}
      </header>

      {/* BOTTOM NAVIGATION BAR */}
      {!isInBattle && (
        <nav className="fixed bottom-0 left-0 right-0 z-30 flex justify-center">
          <div className="relative w-full max-w-[460px] rounded-t-2xl border-t-[3px] border-x-[2px] border-[#1B2026] bg-gradient-to-b from-[#ECE2D0] via-[#D8CAB2] to-[#B7A78D] px-2 pt-1 pb-safe shadow-[0_-4px_18px_rgba(0,0,0,0.45)]">
            <div className="grid grid-cols-4 items-end gap-1">
              {(['war', 'quests', 'referrals', 'wallet'] as const).map((tab) => {
                const isActive = activeTab === tab;
                const claimableCount =
                  tab === 'quests'
                    ? user.quests.filter((q) => !q.claimed && q.progress >= q.target).length
                    : 0;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => handleNav(tab)}
                    className="group relative flex flex-col items-center justify-end pb-1 pt-0.5 min-h-[58px] active:scale-95 transition-transform"
                  >
                    {isActive && (
                      <div className="pointer-events-none absolute -top-4 h-16 w-16 rounded-full bg-[#25E6D8]/45 blur-md" />
                    )}
                    <div className={`relative -mt-4 transition-transform duration-150 ${isActive ? 'scale-110' : 'group-hover:scale-105'}`}>
                      <NavTabIcon tab={tab} active={isActive} />
                      {claimableCount > 0 && (
                        <span className="absolute -right-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full border-2 border-[#1A2026] bg-[#25E6D8] px-1 font-mono-num text-[10px] font-extrabold text-[#0B1C22]">
                          {claimableCount}
                        </span>
                      )}
                    </div>
                    <span
                      className={`mt-0.5 font-game text-[12px] font-bold tracking-wide whitespace-nowrap ${
                        isActive ? 'text-game-title scale-105' : 'text-game-sm'
                      }`}
                    >
                      {t(tab)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>
      )}
    </>
  );
}
