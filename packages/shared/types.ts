export type BuildingType =
  | 'base'
  | 'radar'
  | 'army_camp'
  | 'hospital'
  | 'food_dome'
  | 'housing'
  | 'mines'
  | 'walls'
  | 'turrets'
  | 'shield_gen';

export type CoreBuildingType =
  | 'base'
  | 'radar'
  | 'army_camp'
  | 'hospital'
  | 'food_dome'
  | 'housing'
  | 'mines';

export type UnitType = 'trooper' | 'mech' | 'tank' | 'drone';

export type SupportedLang = 'en' | 'ru' | 'es' | 'tr';

export type NavTab = 'base' | 'war' | 'quests' | 'referrals' | 'wallet';

export interface BuildingState {
  id: string;
  type: BuildingType;
  level: number;
  unlocked: boolean;
  upgradingUntil: number | null;
  upgradeStartedAt: number | null;
  pendingCollectCrystals: number;
  pendingCollectFood: number;
  pendingCollectSpc: number;
}

export interface TrainingQueueItem {
  id: string;
  unitType: UnitType;
  count: number;
  startedAt: number;
  completesAt: number;
}

export interface QuestState {
  id: string;
  code: string;
  tab: 'daily' | 'weekly' | 'achievements' | 'special';
  title: string;
  icon: 'crystals' | 'radar' | 'trooper' | 'raid' | 'food_dome' | 'referral' | 'streak' | 'channel';
  progress: number;
  target: number;
  rewardCrystals: number;
  rewardSpc: number;
  claimed: boolean;
  deepLink: NavTab | 'building:radar' | 'building:food_dome' | 'building:army_camp' | 'building:mines';
  externalUrl?: string;
}

export interface LedgerEntryDTO {
  id: string;
  kind:
    | 'RAID_REWARD'
    | 'MINE_OUTPUT'
    | 'WITHDRAW'
    | 'WALLET_VERIFY'
    | 'REFERRAL'
    | 'QUEST'
    | 'PURCHASE'
    | 'REFUND'
    | 'ADMIN_ADJUST';
  currency: 'SPC' | 'TON' | 'CRYSTALS' | 'FOOD' | 'GEMS';
  amount: number;
  balanceAfter: number;
  status: 'CONFIRMED' | 'PENDING' | 'APPROVED' | 'SENT' | 'REJECTED';
  txHash?: string;
  memo?: string;
  createdAt: number;
}

export interface ReferralFriendDTO {
  telegramId: string;
  username: string;
  avatarId: string;
  earnedCrystals: number;
  earnedSpc: number;
  tier: 1 | 2;
  qualified: boolean;
  isWalletVerified?: boolean;
  joinedAt: number;
}

export interface WarTargetDTO {
  id: string;
  telegramId: string;
  username: string;
  avatarId: string;
  power: number;
  trophies: number;
  baseLevel: number;
  shieldUntil: number | null;
  lootPreview: {
    crystals: number;
    food: number;
    spc: number;
  };
  isRevenge?: boolean;
  buildings: Record<BuildingType, number>;
}

export interface DeployCommand {
  tick: number;
  unitType: UnitType;
  x: number;
  y: number;
}

export interface BattleReplayRecord {
  id: string;
  seed: number;
  attackerId: string;
  attackerName: string;
  defenderId: string;
  defenderName: string;
  defenderAvatar: string;
  defenderBuildings: Record<BuildingType, number>;
  attackerSquad: Record<UnitType, number>;
  deploys: DeployCommand[];
  durationTicks: number;
  stars: number;
  destructionPercent: number;
  lootCrystals: number;
  lootFood: number;
  lootSpc: number;
  signature: string;
  createdAt: number;
}

export interface PlayerProfileDTO {
  id: string;
  telegramId: string;
  username: string;
  avatarId: string;
  lang: SupportedLang;
  role: 'PLAYER' | 'ADMIN' | 'OWNER';
  crystals: number;
  food: number;
  energy: number;
  maxEnergy: number;
  energyUpdatedAt: number;
  spcBalance: number;
  tonBalance: number;
  gems: number;
  trophies: number;
  power: number;
  shieldUntil: number | null;
  tonAddress: string | null;
  walletAddress?: string | null;
  isWalletVerified: boolean;
  isBanned: boolean;
  isAdmin?: boolean;
  referrerId?: string | null;
  dailyStreak: number;
  streakClaimedToday: boolean;
  buildersTotal: number;
  tutorialStep: number;
  activeSkin?: string;
  unlockedSkins?: string[];
  battlePassPremium?: boolean;
  battlePassXp?: number;
  buildings: BuildingState[];
  units: Record<UnitType, number>;
  woundedUnits: Record<UnitType, number>;
  trainingQueue: TrainingQueueItem[];
  quests: QuestState[];
  referrals: {
    inviteLink: string;
    totalFriends: number;
    totalEarnedCrystals: number;
    totalEarnedSpc: number;
    referralPercentage?: number;
    friends: ReferralFriendDTO[];
  };
  ledger: LedgerEntryDTO[];
  settings: {
    sfxVolume: number;
    musicVolume: number;
    haptics: boolean;
    quality: 'low' | 'med' | 'high';
    nightMode: boolean;
    notifications: boolean;
  };
}
