import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { useEffect } from 'react';
import { AssetGeneratorPage } from './components/AssetGeneratorPage.tsx';
import { BaseCanvas } from './components/BaseCanvas.tsx';
import { BattleView } from './components/BattleView.tsx';
import { BuildingModal } from './components/BuildingModal.tsx';
import { GlobalHud } from './components/GlobalHud.tsx';
import { LevelMapModal } from './components/LevelMapModal.tsx';
import {
  AdminModal,
  GlobeMenuModal,
  LeaderboardModal,
  ProfileModal,
} from './components/MetaModals.tsx';
import { QuestsScreen } from './components/QuestsScreen.tsx';
import { ReferralsScreen } from './components/ReferralsScreen.tsx';
import { WalletScreen } from './components/WalletScreen.tsx';
import { WarScreen } from './components/WarScreen.tsx';
import { setAppLanguage } from './i18n/index.ts';
import { areAllAssetsReady, apiFetch, useGameStore } from './store/gameStore.ts';
import { hydrateCachedAssets } from './utils/assetPipeline.ts';
import { soundEngine } from './utils/audio.ts';

const queryClient = new QueryClient();

function NovaInvasionApp() {
  const user = useGameStore((s) => s.user);
  const loading = useGameStore((s) => s.loading);
  const activeTab = useGameStore((s) => s.activeTab);
  const modal = useGameStore((s) => s.modal);
  const activeBattleTarget = useGameStore((s) => s.activeBattleTarget);
  const toast = useGameStore((s) => s.toast);
  const assetUrls = useGameStore((s) => s.assetUrls);
  const assetsHydrated = useGameStore((s) => s.assetsHydrated);
  const assetStudioOpen = useGameStore((s) => s.assetStudioOpen);

  const setSession = useGameStore((s) => s.setSession);
  const setActiveTab = useGameStore((s) => s.setActiveTab);
  const setModal = useGameStore((s) => s.setModal);
  const exitBattle = useGameStore((s) => s.exitBattle);
  const setAssetUrls = useGameStore((s) => s.setAssetUrls);
  const setAssetsHydrated = useGameStore((s) => s.setAssetsHydrated);
  const setAssetStudioOpen = useGameStore((s) => s.setAssetStudioOpen);

  // Hydrate cached raster assets from IndexedDB + /assets/
  useEffect(() => {
    hydrateCachedAssets()
      .then((urls) => {
        setAssetUrls(urls);
        setAssetsHydrated(true);
      })
      .catch(() => {
        setAssetsHydrated(true);
      });
  }, [setAssetUrls, setAssetsHydrated]);

  // Initialize Telegram WebApp SDK & authenticate session
  useEffect(() => {
    const tg = (window as any).Telegram?.WebApp;
    if (tg) {
      tg.ready?.();
      tg.expand?.();
    }

    const initData = tg?.initData || '';
    const refParam = tg?.initDataUnsafe?.start_param || new URLSearchParams(window.location.search).get('ref') || undefined;
    const langParam = tg?.initDataUnsafe?.user?.language_code;

    fetch('/api/auth/telegram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData, ref: refParam, lang: langParam }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (data.token && data.user) {
          setSession(data.token, data.user);
          setAppLanguage(data.user.lang || 'en');
          soundEngine.setVolumes(
            data.user.settings?.sfxVolume ?? 0.8,
            data.user.settings?.musicVolume ?? 0.45,
            data.user.settings?.haptics ?? true
          );
        }
      })
      .catch(() => {});
  }, [setSession]);

  // Periodic background sync
  useEffect(() => {
    if (!user) return;
    const id = setInterval(() => {
      apiFetch('/api/me').catch(() => {});
    }, 5000);
    return () => clearInterval(id);
  }, [Boolean(user)]);

  // Telegram BackButton binding
  useEffect(() => {
    const tg = (window as any).Telegram?.WebApp;
    if (!tg?.BackButton) return;
    if (modal || activeTab !== 'base') {
      tg.BackButton.show();
      const handler = () => {
        if (modal) setModal(null);
        else setActiveTab('base');
      };
      tg.BackButton.onClick(handler);
      return () => tg.BackButton.offClick(handler);
    } else {
      tg.BackButton.hide();
    }
  }, [modal, activeTab, setModal, setActiveTab]);

  // Unlock WebAudio on first gesture
  useEffect(() => {
    const unlock = () => {
      soundEngine.unlock();
      soundEngine.startAmbientMusic();
      window.removeEventListener('pointerdown', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  if (loading || !user || !assetsHydrated) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-[#2E2218] via-[#453120] to-[#1D1611] p-6 text-center">
        <div className="banner-plate rounded-2xl px-7 py-3">
          <h1 className="font-game text-3xl text-game-title tracking-wider">NOVA INVASION</h1>
        </div>
        <p className="mt-4 text-xs font-bold tracking-wide text-amber-200">
          Loading cached raster assets...
        </p>
      </div>
    );
  }

  const allReady = areAllAssetsReady(assetUrls);

  // Step 4: Until every required raster asset exists, show Asset Generator loading gate — never drawn shapes
  if (!allReady || assetStudioOpen) {
    return (
      <>
        <AssetGeneratorPage
          standalone={allReady}
          onEnterGame={() => setAssetStudioOpen(false)}
        />
        {toast && (
          <div className="pointer-events-none fixed inset-x-0 top-6 z-[60] flex justify-center px-4">
            <div className="rounded-xl border-2 border-[#25E6D8] bg-[#16272E]/95 px-4 py-2 font-game text-sm text-[#FFF3A8] shadow-[0_0_16px_rgba(37,230,216,0.5)]">
              {toast}
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#1A1612]">
      {!activeBattleTarget && modal?.type !== 'replay' && (
        <BaseCanvas blurred={activeTab !== 'base'} />
      )}

      {!activeBattleTarget && activeTab === 'war' && <WarScreen />}
      {!activeBattleTarget && activeTab === 'quests' && <QuestsScreen />}
      {!activeBattleTarget && activeTab === 'referrals' && <ReferralsScreen />}
      {!activeBattleTarget && activeTab === 'wallet' && <WalletScreen />}

      <GlobalHud />

      {activeBattleTarget && (
        <BattleView target={activeBattleTarget} onClose={exitBattle} />
      )}
      {modal?.type === 'replay' && (
        <BattleView replayRecord={modal.replay} onClose={() => setModal(null)} />
      )}

      {modal?.type === 'building' && <BuildingModal buildingType={modal.buildingType} />}
      {modal?.type === 'level_map' && <LevelMapModal buildingType={modal.buildingType} />}
      {modal?.type === 'globe_menu' && <GlobeMenuModal />}
      {modal?.type === 'profile' && <ProfileModal />}
      {modal?.type === 'leaderboard' && <LeaderboardModal />}
      {modal?.type === 'admin' && <AdminModal />}

      {toast && (
        <div className="pointer-events-none fixed inset-x-0 top-28 z-50 flex justify-center px-4">
          <div className="rounded-xl border-2 border-[#25E6D8] bg-[#16272E]/95 px-4 py-2 font-game text-sm text-[#FFF3A8] shadow-[0_0_16px_rgba(37,230,216,0.5)]">
            {toast}
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <NovaInvasionApp />
    </QueryClientProvider>
  );
}
