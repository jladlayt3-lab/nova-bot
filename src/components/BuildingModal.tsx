import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BALANCE, getBuildingLevelSpec, getUnitSpec } from '../../packages/shared/balance.ts';
import type { BuildingType, UnitType } from '../../packages/shared/types.ts';
import { apiFetch, useGameStore } from '../store/gameStore.ts';
import { soundEngine } from '../utils/audio.ts';
import { RasterAsset, UnitCardArt } from './GameArt.tsx';

export function BuildingModal({ buildingType }: { buildingType: BuildingType }) {
  const { t } = useTranslation();
  const user = useGameStore((s) => s.user);
  const setModal = useGameStore((s) => s.setModal);
  const showToast = useGameStore((s) => s.showToast);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  if (!user) return null;
  const bState = user.buildings.find((b) => b.type === buildingType);
  const cfg = (BALANCE.buildings as Record<string, any>)[buildingType];
  if (!bState || !cfg) return null;

  const currentSpec = getBuildingLevelSpec(buildingType, Math.max(1, bState.level));
  const nextSpec = getBuildingLevelSpec(buildingType, Math.min(30, bState.level + 1));
  const isUpgrading = Boolean(bState.upgradingUntil && bState.upgradingUntil > now);
  const remSec = bState.upgradingUntil ? Math.max(0, Math.ceil((bState.upgradingUntil - now) / 1000)) : 0;
  const speedupGems = Math.max(2, Math.ceil(remSec / 15));

  const handleUpgrade = async () => {
    soundEngine.click();
    setBusy(true);
    try {
      await apiFetch(`/api/buildings/${buildingType}/upgrade`, { method: 'POST' });
      showToast(`Upgrading ${cfg.name} to Lv.${bState.level + 1}`);
    } catch (e: any) {
      showToast(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSpeedup = async () => {
    soundEngine.collect();
    setBusy(true);
    try {
      await apiFetch(`/api/buildings/${bState.id}/speedup`, { method: 'POST' });
      showToast(`${cfg.name} upgraded!`);
    } catch (e: any) {
      showToast(e.message);
    } finally {
      setBusy(false);
    }
  };


  const handleTrain = async (unitType: UnitType, count: number) => {
    soundEngine.click();
    setBusy(true);
    try {
      await apiFetch('/api/units/train', {
        method: 'POST',
        body: JSON.stringify({ unitType, count }),
      });
      showToast(`Training ${count}x ${unitType.toUpperCase()}`);
    } catch (e: any) {
      showToast(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleHeal = async () => {
    soundEngine.collect();
    setBusy(true);
    try {
      const res = await apiFetch('/api/hospital/heal', { method: 'POST' });
      showToast(`Healed ${res.healed} troops!`);
    } catch (e: any) {
      showToast(e.message);
    } finally {
      setBusy(false);
    }
  };

  const totalWounded =
    user.woundedUnits.trooper + user.woundedUnits.mech + user.woundedUnits.tank + user.woundedUnits.drone;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm">
      <div className="w-full max-w-[400px] sci-frame rounded-2xl p-3 text-slate-900">
        <div className="flex items-center justify-between gap-2 pb-2">
          <div className="flex items-center gap-2">
            <RasterAsset filename={`bld_${buildingType}.png`} alt={cfg.name} size={44} />
            <div>
              <h2 className="font-game text-xl text-game-title tracking-wide">{cfg.name}</h2>
              <p className="text-xs font-bold text-cyan-200">
                {bState.unlocked ? `LEVEL ${bState.level} / 30` : `LOCKED · Requires Base Lv.${cfg.unlockBaseLevel}`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                soundEngine.click();
                setModal({ type: 'level_map', buildingType });
              }}
              className="btn-cyan rounded-xl px-2.5 py-1.5 font-game text-xs text-game-sm whitespace-nowrap"
            >
              {t('levelMap')}
            </button>
            <button
              type="button"
              onClick={() => {
                soundEngine.click();
                setModal(null);
              }}
              className="btn-metal rounded-xl px-3 py-1.5 font-game text-xs text-white"
            >
              CLOSE
            </button>
          </div>
        </div>

        <div className="sci-plate rounded-xl p-3 space-y-3 max-h-[68vh] overflow-y-auto no-scrollbar">
          <div className="grid grid-cols-2 gap-2 text-xs font-bold text-slate-800">
            <div className="rounded-lg bg-[#C9B99F] p-2 border border-[#8B7D67]">
              <div className="text-[10px] uppercase text-slate-600">Structure HP</div>
              <div className="font-mono-num text-sm font-extrabold">{currentSpec.hp.toLocaleString()}</div>
            </div>
            <div className="rounded-lg bg-[#C9B99F] p-2 border border-[#8B7D67]">
              <div className="text-[10px] uppercase text-slate-600">Current Output</div>
              <div className="text-xs font-extrabold text-teal-900">{currentSpec.unlocks}</div>
            </div>
          </div>

          {(buildingType === 'mines' || buildingType === 'food_dome') && bState.unlocked && (
            <div className="flex items-center justify-between rounded-xl bg-[#27323D] p-2.5 text-white border-2 border-[#182026]">
              <div className="text-xs">
                <div className="text-slate-300 font-semibold">Automatic Direct Credit</div>
                <div className="font-mono-num font-bold text-[#68FFF2]">
                  {buildingType === 'mines'
                    ? `+${currentSpec.productionPerHour} Crystals/hr · +${currentSpec.spcPerHour.toFixed(4)} SPC/hr`
                    : `+${currentSpec.productionPerHour} Food/hr`}
                </div>
              </div>
              <span className="rounded-lg border border-[#25E6D8]/50 bg-[#122C34] px-2.5 py-1 font-game text-[11px] text-[#68FFF2]">
                AUTO
              </span>
            </div>
          )}

          {buildingType === 'army_camp' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-extrabold text-slate-800">
                <span>TRAIN TROOPS</span>
                <span className="font-mono-num text-teal-900">Queue: {user.trainingQueue.length}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(['trooper', 'mech', 'tank', 'drone'] as UnitType[]).map((uType) => {
                  const spec = getUnitSpec(uType);
                  const unlocked = bState.level >= spec.unlockCampLevel;
                  const owned = user.units[uType] || 0;
                  return (
                    <div
                      key={uType}
                      className="flex flex-col justify-between rounded-xl border-2 border-[#394450] bg-[#E5DAC6] p-2"
                    >
                      <div className="flex items-center gap-2">
                        <UnitCardArt unit={uType} />
                        <div className="min-w-0">
                          <div className="font-game text-xs font-bold text-slate-900">{spec.name}</div>
                          <div className="font-mono-num text-[11px] font-bold text-teal-900">Owned: {owned}</div>
                          <div className="text-[10px] font-semibold text-slate-600">
                            {spec.crystalCost}C / {spec.foodCost}F
                          </div>
                        </div>
                      </div>
                      {unlocked ? (
                        <div className="mt-2 flex gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleTrain(uType, 1)}
                            className="btn-cyan flex-1 rounded-lg py-1 font-game text-[11px] text-game-sm"
                          >
                            +1
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleTrain(uType, 5)}
                            className="btn-metal flex-1 rounded-lg py-1 font-game text-[11px] text-white"
                          >
                            +5
                          </button>
                        </div>
                      ) : (
                        <div className="mt-2 rounded-lg bg-slate-700/80 py-1 text-center text-[10px] font-bold text-amber-200">
                          Camp Lv.{spec.unlockCampLevel}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {buildingType === 'hospital' && (
            <div className="flex items-center justify-between rounded-xl bg-[#27323D] p-2.5 text-white border-2 border-[#182026]">
              <div className="text-xs">
                <div className="font-bold text-cyan-200">Wounded Troops: {totalWounded}</div>
                <div className="text-[11px] text-slate-300">
                  Recover wounded soldiers ({totalWounded * 15} Food)
                </div>
              </div>
              <button
                type="button"
                disabled={busy || totalWounded === 0}
                onClick={handleHeal}
                className="btn-cyan disabled:opacity-50 rounded-xl px-3 py-2 font-game text-xs text-game-sm"
              >
                HEAL ALL
              </button>
            </div>
          )}

          {bState.unlocked && bState.level < 30 && (
            <div className="rounded-xl border-2 border-[#394450] bg-[#D8CBB4] p-2.5">
              <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                <span>Next Level ({bState.level + 1})</span>
                <span className="font-mono-num">{nextSpec.buildTimeSec}s</span>
              </div>
              <div className="mt-1 text-xs font-semibold text-teal-900">{nextSpec.unlocks}</div>

              {isUpgrading ? (
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <div className="font-mono-num text-sm font-extrabold text-slate-900">
                    {remSec}s remaining
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSpeedup}
                    className="btn-cyan flex items-center gap-1 rounded-xl px-4 py-2 font-game text-xs text-game-sm"
                  >
                    <span>{t('speedup')} ({speedupGems}</span>
                    <RasterAsset filename="icon_gem.png" alt="Gem" size={14} />
                    <span>)</span>
                  </button>
                </div>
              ) : (
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-mono-num text-xs font-extrabold text-slate-800">
                    <span className="flex items-center gap-1">
                      <RasterAsset filename="icon_crystal.png" alt="Crystals" size={16} />
                      {nextSpec.crystalCost.toLocaleString()}
                    </span>
                    <span className="flex items-center gap-1">
                      <RasterAsset filename="icon_food.png" alt="Food" size={16} />
                      {nextSpec.foodCost.toLocaleString()}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleUpgrade}
                    className="btn-cyan rounded-xl px-4 py-2 font-game text-sm text-game-sm"
                  >
                    {t('upgrade')}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
