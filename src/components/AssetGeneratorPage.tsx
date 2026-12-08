import React, { useState } from 'react';
import { ASSET_MANIFEST, type AssetSpec } from '../../packages/shared/assetManifest.ts';
import { useGameStore } from '../store/gameStore.ts';
import {
  downloadAssetsZip,
  generateAndCacheSingleAsset,
} from '../utils/assetPipeline.ts';

export function AssetGeneratorPage({
  onEnterGame,
  standalone = false,
}: {
  onEnterGame?: () => void;
  standalone?: boolean;
}) {
  const assetUrls = useGameStore((s) => s.assetUrls);
  const setAssetUrl = useGameStore((s) => s.setAssetUrl);
  const showToast = useGameStore((s) => s.showToast);

  const [generating, setGenerating] = useState(false);
  const [currentFilename, setCurrentFilename] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filterCat, setFilterCat] = useState<string>('all');

  const readyCount = ASSET_MANIFEST.filter((a) => Boolean(assetUrls[a.filename])).length;
  const totalCount = ASSET_MANIFEST.length;
  const pct = Math.round((readyCount / totalCount) * 100);
  const allReady = readyCount === totalCount;

  const generateMissingOneByOne = async () => {
    setGenerating(true);
    setErrorMsg(null);
    for (const spec of ASSET_MANIFEST) {
      if (useGameStore.getState().assetUrls[spec.filename]) continue;
      setCurrentFilename(spec.filename);
      try {
        const url = await generateAndCacheSingleAsset(spec, false);
        setAssetUrl(spec.filename, url);
      } catch (err: any) {
        setErrorMsg(`Failed on ${spec.filename}: ${err?.message || 'Error'}`);
        setGenerating(false);
        setCurrentFilename(null);
        return;
      }
    }
    setGenerating(false);
    setCurrentFilename(null);
    showToast(`All ${totalCount} raster assets generated and cached!`);
  };

  const regenerateSingle = async (spec: AssetSpec) => {
    if (generating) return;
    setGenerating(true);
    setCurrentFilename(spec.filename);
    setErrorMsg(null);
    try {
      const url = await generateAndCacheSingleAsset(spec, true);
      setAssetUrl(spec.filename, url);
      showToast(`Regenerated ${spec.filename}`);
    } catch (err: any) {
      setErrorMsg(`Failed ${spec.filename}: ${err?.message || 'Error'}`);
    } finally {
      setGenerating(false);
      setCurrentFilename(null);
    }
  };

  const visibleSpecs =
    filterCat === 'all'
      ? ASSET_MANIFEST
      : ASSET_MANIFEST.filter((s) => s.category === filterCat);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#1A1612] text-white">
      <div className="mx-auto flex h-full w-full max-w-[920px] flex-col p-3 md:p-5">
        {/* Header Banner */}
        <div className="banner-plate flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3">
          <div>
            <h1 className="font-game text-xl md:text-2xl text-game-title">
              NOVA INVASION ASSET GENERATOR
            </h1>
            <p className="text-xs font-bold text-cyan-200">
              Gemini Image Pipeline · Reference Style Locked · Chroma-Key PNG + IndexedDB + /assets
            </p>
          </div>
          <div className="flex items-center gap-2">
            {readyCount > 0 && (
              <button
                type="button"
                onClick={() => downloadAssetsZip(assetUrls)}
                className="btn-metal rounded-xl px-3 py-2 font-game text-xs text-white"
              >
                DOWNLOAD ZIP ({readyCount})
              </button>
            )}
            {allReady && onEnterGame && (
              <button
                type="button"
                onClick={onEnterGame}
                className="btn-cyan rounded-xl px-4 py-2 font-game text-sm text-game-sm"
              >
                {standalone ? 'CLOSE STUDIO' : 'LAUNCH GAME'}
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="sci-plate mt-3 rounded-2xl p-3 text-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-game text-base text-game-sm">
              {generating
                ? `Generating assets ${readyCount}/${totalCount}`
                : allReady
                  ? `All assets cached (${readyCount}/${totalCount})`
                  : `Assets ready: ${readyCount}/${totalCount}`}
            </div>
            <button
              type="button"
              disabled={generating || allReady}
              onClick={generateMissingOneByOne}
              className="btn-cyan disabled:opacity-50 rounded-xl px-4 py-2 font-game text-sm text-game-sm"
            >
              {generating
                ? `GENERATING ${currentFilename}...`
                : allReady
                  ? `ALL ${totalCount} READY`
                  : `GENERATE MISSING (${totalCount - readyCount})`}
            </button>
          </div>

          <div className="mt-2 h-6 w-full overflow-hidden rounded-full border-2 border-[#1B2228] bg-[#2D3640]">
            <div
              className="h-full bg-gradient-to-r from-[#18B0C4] to-[#4DF6EB] transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>

          {errorMsg && (
            <div className="mt-2 rounded-xl border-2 border-red-800 bg-red-100 px-3 py-2 text-xs font-bold text-red-900">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Category Filter Tabs */}
        <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {['all', 'background', 'building', 'unit', 'avatar', 'hud', 'quest', 'vfx'].map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setFilterCat(c)}
              className={`rounded-lg px-3 py-1.5 text-xs font-extrabold uppercase whitespace-nowrap border-2 ${
                filterCat === c
                  ? 'border-[#12262E] bg-[#25E6D8] text-[#0D2129]'
                  : 'border-[#1B2128] bg-[#36414D] text-slate-200'
              }`}
            >
              {c}
            </button>
          ))}
        </div>

        {/* Asset Grid */}
        <div className="mt-2 flex-1 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 pb-6 no-scrollbar">
          {visibleSpecs.map((spec) => {
            const url = assetUrls[spec.filename];
            const isBusy = currentFilename === spec.filename;
            return (
              <div
                key={spec.filename}
                className="sci-plate flex flex-col justify-between rounded-2xl p-2 text-slate-900"
              >
                <div className="flex items-center justify-between gap-1 text-[10px] font-extrabold">
                  <span className="truncate font-mono-num">{spec.filename}</span>
                  <span className={url ? 'text-emerald-800' : 'text-amber-800'}>
                    {isBusy ? 'RUN' : url ? 'OK' : 'NONE'}
                  </span>
                </div>

                {/* Transparent checkerboard preview */}
                <div
                  className="my-1.5 flex h-28 items-center justify-center overflow-hidden rounded-xl border-2 border-[#394450]"
                  style={{
                    backgroundImage:
                      'linear-gradient(45deg, #94a3b8 25%, transparent 25%), linear-gradient(-45deg, #94a3b8 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #94a3b8 75%), linear-gradient(-45deg, transparent 75%, #94a3b8 75%)',
                    backgroundSize: '16px 16px',
                    backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
                    backgroundColor: '#cbd5e1',
                  }}
                >
                  {url ? (
                    <img
                      src={url}
                      alt={spec.filename}
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <span className="font-mono-num text-[11px] font-bold text-slate-700">
                      {spec.width}x{spec.height}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  disabled={generating}
                  onClick={() => regenerateSingle(spec)}
                  className="btn-metal disabled:opacity-50 w-full rounded-lg py-1 font-game text-[11px] text-white"
                >
                  {isBusy ? 'GENERATING...' : url ? 'REGENERATE' : 'GENERATE'}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
