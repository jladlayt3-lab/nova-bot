import React from 'react';
import { BALANCE, getBuildingLevelSpec } from '../../packages/shared/balance.ts';
import type { BuildingType } from '../../packages/shared/types.ts';
import { useGameStore } from '../store/gameStore.ts';
import { soundEngine } from '../utils/audio.ts';

export function LevelMapModal({ buildingType }: { buildingType: BuildingType }) {
  const user = useGameStore((s) => s.user);
  const setModal = useGameStore((s) => s.setModal);

  if (!user) return null;
  const bState = user.buildings.find((b) => b.type === buildingType);
  const currentLvl = bState?.level || 0;
  const cfg = (BALANCE.buildings as Record<string, any>)[buildingType];

  const nodes = Array.from({ length: 30 }, (_, idx) => {
    const lvl = idx + 1;
    return getBuildingLevelSpec(buildingType, lvl);
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm">
      <div className="flex w-full max-w-[420px] max-h-[86vh] flex-col sci-frame rounded-2xl p-3">
        <div className="flex items-center justify-between pb-2">
          <div>
            <h2 className="font-game text-lg text-game-title">{cfg?.name} — LEVELS 1–30</h2>
            <p className="text-xs font-bold text-cyan-200">Zig-Zag Progression Roadmap</p>
          </div>
          <button
            type="button"
            onClick={() => {
              soundEngine.click();
              setModal({ type: 'building', buildingType });
            }}
            className="btn-metal rounded-xl px-3 py-1.5 font-game text-xs text-white"
          >
            BACK
          </button>
        </div>

        <div className="sci-plate flex-1 overflow-y-auto rounded-xl p-3 space-y-2.5 no-scrollbar">
          {nodes.map((spec, idx) => {
            const unlocked = spec.level <= currentLvl;
            const isCurrent = spec.level === currentLvl;
            const alignRight = idx % 2 === 1;
            return (
              <div
                key={spec.level}
                className={`flex items-center gap-2.5 ${alignRight ? 'flex-row-reverse text-right' : 'flex-row text-left'}`}
              >
                <div
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-[3px] font-game text-base ${
                    isCurrent
                      ? 'border-[#12262E] bg-[#25E6D8] text-[#0E2229] shadow-[0_0_14px_rgba(37,230,216,0.8)]'
                      : unlocked
                        ? 'border-[#1B2128] bg-[#657586] text-[#FFF3A8]'
                        : 'border-[#2D3540] bg-[#363E47] text-slate-400'
                  }`}
                >
                  {spec.level}
                </div>
                <div
                  className={`flex-1 rounded-xl border-2 px-3 py-2 ${
                    isCurrent
                      ? 'border-[#1FB5C9] bg-[#E8FBF9]'
                      : unlocked
                        ? 'border-[#6D7B8A] bg-[#DFD2BA]'
                        : 'border-[#555E68] bg-[#C8BCA7]/70 opacity-80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-extrabold text-slate-900">
                    <span>Level {spec.level}</span>
                    <span className="font-mono-num text-[11px] text-slate-700">
                      {spec.crystalCost.toLocaleString()}C · {spec.buildTimeSec}s
                    </span>
                  </div>
                  <div className="text-[11px] font-bold text-teal-900">{spec.unlocks}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
