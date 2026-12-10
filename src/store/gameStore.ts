import { create } from 'zustand';
import { ASSET_MANIFEST } from '../../packages/shared/assetManifest.ts';
import type {
  BattleReplayRecord,
  BuildingType,
  NavTab,
  PlayerProfileDTO,
  WarTargetDTO,
} from '../../packages/shared/types.ts';

export type ActiveModal =
  | null
  | { type: 'building'; buildingType: BuildingType }
  | { type: 'level_map'; buildingType: BuildingType }
  | { type: 'globe_menu' }
  | { type: 'profile' }
  | { type: 'leaderboard' }
  | { type: 'admin' }
  | { type: 'withdraw' }
  | { type: 'ton_connect' }
  | { type: 'replay'; replay: BattleReplayRecord };

interface GameState {
  token: string | null;
  user: PlayerProfileDTO | null;
  activeTab: NavTab;
  modal: ActiveModal;
  activeBattleTarget: WarTargetDTO | null;
  toast: string | null;
  loading: boolean;
  maintenanceMode: boolean;
  telegramGuardRequired: boolean;
  telegramGuardBlocked: boolean;

  assetUrls: Record<string, string>;
  assetsHydrated: boolean;
  assetStudioOpen: boolean;

  setSession: (token: string, user: PlayerProfileDTO) => void;
  setUser: (user: PlayerProfileDTO) => void;
  setActiveTab: (tab: NavTab) => void;
  setModal: (modal: ActiveModal) => void;
  startBattle: (target: WarTargetDTO) => void;
  exitBattle: () => void;
  showToast: (msg: string) => void;
  setLoading: (loading: boolean) => void;
  setMaintenanceMode: (m: boolean) => void;
  setTelegramGuard: (required: boolean, blocked: boolean) => void;

  setAssetUrls: (urls: Record<string, string>) => void;
  setAssetUrl: (filename: string, url: string) => void;
  setAssetsHydrated: (ready: boolean) => void;
  setAssetStudioOpen: (open: boolean) => void;
}

export const useGameStore = create<GameState>((set) => ({
  token: null,
  user: null,
  activeTab: 'base',
  modal: null,
  activeBattleTarget: null,
  toast: null,
  loading: true,
  maintenanceMode: false,
  telegramGuardRequired: false,
  telegramGuardBlocked: false,

  assetUrls: {},
  assetsHydrated: false,
  assetStudioOpen: false,

  setSession: (token, user) => set({ token, user, loading: false, telegramGuardBlocked: false }),
  setUser: (user) => set({ user }),
  setActiveTab: (activeTab) => set({ activeTab, modal: null }),
  setModal: (modal) => set({ modal }),
  startBattle: (target) => set({ activeBattleTarget: target, modal: null }),
  exitBattle: () => set({ activeBattleTarget: null }),
  showToast: (msg) => {
    set({ toast: msg });
    setTimeout(() => {
      set((s) => (s.toast === msg ? { toast: null } : s));
    }, 2600);
  },
  setLoading: (loading) => set({ loading }),
  setMaintenanceMode: (maintenanceMode) => set({ maintenanceMode }),
  setTelegramGuard: (telegramGuardRequired, telegramGuardBlocked) =>
    set({ telegramGuardRequired, telegramGuardBlocked, loading: telegramGuardBlocked ? false : undefined } as any),

  setAssetUrls: (assetUrls) => set({ assetUrls }),
  setAssetUrl: (filename, url) =>
    set((s) => ({
      assetUrls: { ...s.assetUrls, [filename]: url },
    })),
  setAssetsHydrated: (assetsHydrated) => set({ assetsHydrated }),
  setAssetStudioOpen: (assetStudioOpen) => set({ assetStudioOpen }),
}));

export function areAllAssetsReady(assetUrls: Record<string, string>): boolean {
  return ASSET_MANIFEST.every((spec) => Boolean(assetUrls[spec.filename]));
}

export async function apiFetch<T = any>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = useGameStore.getState().token;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((opts.headers as Record<string, string>) || {}),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  if (data.user) {
    useGameStore.getState().setUser(data.user);
  }
  return data as T;
}
