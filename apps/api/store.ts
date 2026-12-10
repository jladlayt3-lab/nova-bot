import crypto from 'crypto';
import {
  creditPgReferralCommission,
  getPgPool,
  loadAppStateFromPg,
  markPgWalletVerified,
  recordPgUserRegistration,
  runPgMigrations,
  saveAppStateToPg,
  setPgUserBanned,
  syncPgUserBalances,
  upsertPgWithdrawal,
} from './db.ts';
import {
  BALANCE,
  calculatePlayerPower,
  getBuildingLevelSpec,
  getTroopCapacity,
  getUnitSpec,
} from '../../packages/shared/balance.ts';
import { isValidTonAddress } from '../../packages/shared/tonUtils.ts';
import type {
  BattleReplayRecord,
  BuildingState,
  BuildingType,
  LedgerEntryDTO,
  PlayerProfileDTO,
  QuestState,
  SupportedLang,
  TrainingQueueItem,
  UnitType,
  WarTargetDTO,
} from '../../packages/shared/types.ts';

export interface WithdrawalRequest {
  id: string;
  userId: string;
  telegramId: string;
  toAddress: string;
  amountSpc: number;
  feeSpc: number;
  netSpc: number;
  status: 'PENDING' | 'APPROVED' | 'SENT' | 'CONFIRMED' | 'REJECTED';
  txHash?: string;
  reviewedBy?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AuditLogEntry {
  id: string;
  actor: string;
  action: string;
  target: string;
  details: string;
  createdAt: number;
}

export interface StoreUser extends PlayerProfileDTO {
  banned: boolean;
  shadowBanned: boolean;
  spcEarnedToday: number;
  lastSpcDay: string;
  attacksToday: number;
  lastAttackAt: number;
  lastWithdrawAt: number;
  lastTickAt: number;
  battlePassPremium: boolean;
  battlePassXp: number;
  unlockedSkins: string[];
  activeSkin: string;
  researchLevels: Record<string, number>;
}

interface PersistedState {
  users: Record<string, StoreUser>;
  replays: Record<string, BattleReplayRecord>;
  withdrawals: WithdrawalRequest[];
  auditLogs: AuditLogEntry[];
  broadcasts: Array<{ id: string; segment: string; message: string; sentAt: number }>;
  maintenanceMode: boolean;
  killSwitchSpc: boolean;
  doubleMiningActive: boolean;
  globalSpcEmittedToday: number;
  balanceVersion: number;
  referralPercentage?: number;
  processedVerifyTxHashes?: string[];
}

export function getTreasuryWalletAddress(): string {
  return (
    process.env.TREASURY_WALLET_ADDRESS ||
    process.env.HOT_WALLET_ADDRESS ||
    ''
  ).trim();
}

export function isTelegramAdmin(tgId: string): boolean {
  const configured = (process.env.ADMIN_TELEGRAM_ID || '').trim();
  if (configured) {
    return tgId === configured;
  }
  return tgId === '749208573';
}

const DEFAULT_CORE_BUILDINGS: BuildingType[] = [
  'base',
  'radar',
  'army_camp',
  'hospital',
  'food_dome',
  'housing',
  'mines',
];

const EXPANSION_BUILDINGS: Array<{ type: BuildingType; unlockBaseLevel: number }> = [
  { type: 'walls', unlockBaseLevel: 2 },
  { type: 'shield_gen', unlockBaseLevel: 4 },
];

const VALID_BUILDINGS = new Set<string>([...DEFAULT_CORE_BUILDINGS, ...EXPANSION_BUILDINGS.map((e) => e.type)]);
const VALID_LANGS = new Set<string>(['en', 'ru', 'es', 'tr']);
const VALID_SKINS = new Set<string>(['cmd_1', 'cmd_2', 'cmd_3', 'cmd_4', 'cmd_5', 'alien_1']);

function createDefaultQuests(): QuestState[] {
  return [
    {
      id: 'q_mine_500',
      code: 'MINE_500_CRYSTALS',
      tab: 'daily',
      title: 'MINE 500 CRYSTALS',
      icon: 'crystals',
      progress: 500,
      target: 500,
      rewardCrystals: 120,
      rewardSpc: 0.0015,
      claimed: false,
      deepLink: 'building:mines',
    },
    {
      id: 'q_upgrade_radar',
      code: 'UPGRADE_RADAR',
      tab: 'daily',
      title: 'UPGRADE RADAR',
      icon: 'radar',
      progress: 1,
      target: 1,
      rewardCrystals: 200,
      rewardSpc: 0.002,
      claimed: false,
      deepLink: 'building:radar',
    },
    {
      id: 'q_train_troopers',
      code: 'TRAIN_10_TROOPERS',
      tab: 'daily',
      title: 'TRAIN 10 TROOPERS',
      icon: 'trooper',
      progress: 7,
      target: 10,
      rewardCrystals: 150,
      rewardSpc: 0.0018,
      claimed: false,
      deepLink: 'building:army_camp',
    },
    {
      id: 'q_win_raids',
      code: 'WIN_3_RAIDS',
      tab: 'weekly',
      title: 'WIN 3 RAIDS',
      icon: 'raid',
      progress: 1,
      target: 3,
      rewardCrystals: 300,
      rewardSpc: 0.0045,
      claimed: false,
      deepLink: 'war',
    },
    {
      id: 'q_expand_food',
      code: 'EXPAND_FOOD_DOME',
      tab: 'daily',
      title: 'EXPAND FOOD DOME',
      icon: 'food_dome',
      progress: 0,
      target: 1,
      rewardCrystals: 180,
      rewardSpc: 0.0022,
      claimed: false,
      deepLink: 'building:food_dome',
    },
    {
      id: 'q_join_channel',
      code: 'JOIN_NOVA_CHANNEL',
      tab: 'special',
      title: 'JOIN NOVA DISPATCH',
      icon: 'channel',
      progress: 0,
      target: 1,
      rewardCrystals: 250,
      rewardSpc: 0.003,
      claimed: false,
      deepLink: 'quests',
      externalUrl: 'https://t.me/spacearmy_bot',
    },
    {
      id: 'q_invite_3',
      code: 'INVITE_3_FRIENDS',
      tab: 'achievements',
      title: 'RECRUIT 3 COMMANDERS',
      icon: 'referral',
      progress: 1,
      target: 3,
      rewardCrystals: 450,
      rewardSpc: 0.008,
      claimed: false,
      deepLink: 'referrals',
    },
  ];
}

function createInitialBuildings(baseLevel = 2): BuildingState[] {
  const list: BuildingState[] = DEFAULT_CORE_BUILDINGS.map((type) => ({
    id: `bld_${type}`,
    type,
    level: type === 'base' ? baseLevel : type === 'radar' ? 2 : 1,
    unlocked: true,
    upgradingUntil: null,
    upgradeStartedAt: null,
    pendingCollectCrystals: 0,
    pendingCollectFood: 0,
    pendingCollectSpc: 0,
  }));

  for (const exp of EXPANSION_BUILDINGS) {
    list.push({
      id: `bld_${exp.type}`,
      type: exp.type,
      level: baseLevel >= exp.unlockBaseLevel ? 1 : 0,
      unlocked: baseLevel >= exp.unlockBaseLevel,
      upgradingUntil: null,
      upgradeStartedAt: null,
      pendingCollectCrystals: 0,
      pendingCollectFood: 0,
      pendingCollectSpc: 0,
    });
  }
  return list;
}

function buildSeedState(): PersistedState {
  const now = Date.now();
  const demoId = '749208573';

  const demoUser: StoreUser = {
    id: 'user_749208573',
    telegramId: demoId,
    username: 'CmdrVanguard',
    avatarId: 'cmd_1',
    lang: 'en',
    role: 'OWNER',
    crystals: 1850,
    food: 1240,
    energy: 10,
    maxEnergy: 10,
    energyUpdatedAt: now,
    spcBalance: 0.0428,
    tonBalance: 0.15,
    gems: 85,
    trophies: 1120,
    power: 24600,
    shieldUntil: null,
    tonAddress: 'UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2',
    walletAddress: 'UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2',
    isWalletVerified: false,
    isBanned: false,
    isAdmin: isTelegramAdmin(demoId),
    referrerId: null,
    dailyStreak: 3,
    streakClaimedToday: false,
    buildersTotal: 2,
    tutorialStep: 99,
    buildings: createInitialBuildings(3),
    units: { trooper: 14, mech: 2, tank: 1, drone: 1 },
    woundedUnits: { trooper: 2, mech: 0, tank: 0, drone: 0 },
    trainingQueue: [],
    quests: createDefaultQuests(),
    referrals: {
      inviteLink: `t.me/spacearmy_bot?start=ref_${demoId}`,
      totalFriends: 3,
      totalEarnedCrystals: 650,
      totalEarnedSpc: 0.0065,
      friends: [
        { telegramId: '583920114', username: 'Kaelen', avatarId: 'cmd_1', earnedCrystals: 250, earnedSpc: 0.0025, tier: 1, qualified: true, isWalletVerified: true, joinedAt: now - 86400000 * 5 },
        { telegramId: '619044821', username: 'OrinX', avatarId: 'cmd_3', earnedCrystals: 250, earnedSpc: 0.0025, tier: 1, qualified: true, isWalletVerified: true, joinedAt: now - 86400000 * 3 },
        { telegramId: '804112935', username: 'Trooper7', avatarId: 'cmd_4', earnedCrystals: 150, earnedSpc: 0.0015, tier: 1, qualified: false, isWalletVerified: false, joinedAt: now - 86400000 * 1 },
      ],
    },
    ledger: [
      {
        id: 'led_1',
        kind: 'RAID_REWARD',
        currency: 'SPC',
        amount: 0.0045,
        balanceAfter: 0.0428,
        status: 'CONFIRMED',
        createdAt: now - 3600000 * 2,
      },
      {
        id: 'led_2',
        kind: 'MINE_OUTPUT',
        currency: 'SPC',
        amount: 0.0021,
        balanceAfter: 0.0383,
        status: 'CONFIRMED',
        createdAt: now - 3600000 * 6,
      },
      {
        id: 'led_3',
        kind: 'WITHDRAW',
        currency: 'SPC',
        amount: -0.01,
        balanceAfter: 0.0362,
        status: 'PENDING',
        memo: 'UQBx...94K2',
        createdAt: now - 3600000 * 12,
      },
    ],
    settings: {
      sfxVolume: 0.8,
      musicVolume: 0.45,
      haptics: true,
      quality: 'high',
      nightMode: false,
      notifications: true,
    },
    banned: false,
    shadowBanned: false,
    spcEarnedToday: 0.0066,
    lastSpcDay: new Date().toISOString().slice(0, 10),
    attacksToday: 1,
    lastAttackAt: now - 3600000,
    lastWithdrawAt: now - 3600000 * 12,
    lastTickAt: now,
    battlePassPremium: false,
    battlePassXp: 340,
    unlockedSkins: ['cmd_1', 'cmd_3'],
    activeSkin: 'cmd_1',
    researchLevels: { weapons: 1, armor: 1, mining: 1 },
  };
  demoUser.power = calculatePlayerPower(demoUser.buildings, demoUser.units);

  // Seed ranked NPC / rival commanders matching screenshot powers (#1 94,200 down to #5 29,800)
  const rivalsSpec = [
    { id: 'npc_1', tg: '910442118', name: 'General Krag', avatar: 'cmd_4', baseLvl: 9, power: 94200, trophies: 3250 },
    { id: 'npc_2', tg: '884120554', name: 'Xeno Prime', avatar: 'alien_1', baseLvl: 7, power: 78500, trophies: 2640 },
    { id: 'npc_3', tg: '772019331', name: 'Vex Cypher', avatar: 'cmd_1', baseLvl: 6, power: 61900, trophies: 1980 },
    { id: 'npc_4', tg: '663890124', name: 'Dune Striker', avatar: 'cmd_2', baseLvl: 5, power: 45300, trophies: 1420 },
    { id: 'npc_5', tg: '551908221', name: 'Nova Cadet', avatar: 'cmd_5', baseLvl: 3, power: 29800, trophies: 840 },
    { id: 'npc_6', tg: '449182003', name: 'Sand Viper', avatar: 'alien_1', baseLvl: 2, power: 19400, trophies: 520 },
  ];

  const users: Record<string, StoreUser> = { [demoUser.id]: demoUser };
  for (const r of rivalsSpec) {
    const blds = createInitialBuildings(r.baseLvl).map((b) => ({
      ...b,
      level: b.unlocked ? Math.max(1, r.baseLvl - (b.type === 'base' ? 0 : 1)) : 0,
    }));
    users[r.id] = {
      ...demoUser,
      id: r.id,
      telegramId: r.tg,
      username: r.name,
      avatarId: r.avatar,
      role: 'PLAYER',
      crystals: 1800 + r.baseLvl * 650,
      food: 1200 + r.baseLvl * 450,
      spcBalance: Number((0.02 + r.baseLvl * 0.008).toFixed(4)),
      tonBalance: Number((0.05 + r.baseLvl * 0.04).toFixed(4)),
      trophies: r.trophies,
      power: r.power,
      shieldUntil: null,
      tonAddress: `EQC${r.tg.padEnd(41, 'x')}9K2`,
      walletAddress: `EQC${r.tg.padEnd(41, 'x')}9K2`,
      isWalletVerified: r.baseLvl >= 5,
      buildings: blds,
      units: { trooper: 10 + r.baseLvl * 2, mech: r.baseLvl >= 4 ? 2 : 0, tank: r.baseLvl >= 6 ? 1 : 0, drone: 0 },
      ledger: [],
      referrals: { inviteLink: `t.me/spacearmy_bot?start=${r.tg}`, totalFriends: 2, totalEarnedCrystals: 300, totalEarnedSpc: 0.003, friends: [] },
    };
  }

  return {
    users,
    replays: {},
    withdrawals: [
      {
        id: 'wd_demo_1',
        userId: demoUser.id,
        telegramId: demoUser.telegramId,
        toAddress: 'UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2',
        amountSpc: 0.01,
        feeSpc: 0.0002,
        netSpc: 0.0098,
        status: 'PENDING',
        createdAt: now - 3600000 * 12,
        updatedAt: now - 3600000 * 12,
      },
    ],
    auditLogs: [
      { id: 'aud_1', actor: 'SYSTEM', action: 'BOOTSTRAP', target: 'NOVA_INVASION', details: 'Initialized economy & seeded sector', createdAt: now },
    ],
    broadcasts: [],
    maintenanceMode: false,
    killSwitchSpc: false,
    doubleMiningActive: false,
    globalSpcEmittedToday: 0.142,
    balanceVersion: 1,
    referralPercentage: Number(process.env.REFERRAL_PERCENTAGE || 5),
  };
}

class GameStore {
  private state: PersistedState;
  private idempotencySeen = new Set<string>();
  private userLocks = new Set<string>();
  private pgInitialized = false;
  private pgWriteChain: Promise<void> = Promise.resolve();

  constructor() {
    this.state = buildSeedState();
  }

  public async init(): Promise<void> {
    if (this.pgInitialized) return;
    this.pgInitialized = true;

    const pool = getPgPool();
    if (!pool) return;

    await runPgMigrations();
    const saved = await loadAppStateFromPg<PersistedState>();
    if (saved && saved.users && Object.keys(saved.users).length > 0) {
      this.state = saved;
      this.sanitizeLoadedState();
    } else {
      await saveAppStateToPg(this.state);
      for (const u of Object.values(this.state.users)) {
        await syncPgUserBalances({
          telegramId: u.telegramId,
          username: u.username,
          avatarId: u.avatarId,
          activeSkin: u.activeSkin || u.avatarId,
          spcBalance: u.spcBalance,
          tonBalance: u.tonBalance || 0,
          crystals: u.crystals,
          food: u.food,
          trophies: u.trophies,
          power: u.power,
          isWalletVerified: u.isWalletVerified,
          walletAddress: u.walletAddress || u.tonAddress || null,
          isBanned: Boolean(u.isBanned || u.banned),
        });
      }
      for (const wd of this.state.withdrawals) {
        await upsertPgWithdrawal(wd);
      }
    }
  }

  private sanitizeLoadedState() {
    let dirty = false;
    if ((this.state as any).alliances) {
      delete (this.state as any).alliances;
      dirty = true;
    }
    if ((this.state as any).adminPasswordHash !== undefined) {
      delete (this.state as any).adminPasswordHash;
      dirty = true;
    }
    for (const u of Object.values(this.state.users || {})) {
      if (!VALID_LANGS.has(u.lang)) {
        u.lang = 'en';
        dirty = true;
      }
      const beforeLen = u.buildings.length;
      u.buildings = u.buildings.filter((b) => VALID_BUILDINGS.has(b.type));
      if (u.buildings.length !== beforeLen) dirty = true;
      if (typeof u.tonBalance !== 'number' || !Number.isFinite(u.tonBalance)) {
        u.tonBalance = 0;
        dirty = true;
      }
      if (typeof u.isWalletVerified !== 'boolean') {
        u.isWalletVerified = false;
        dirty = true;
      }
      if (u.walletAddress === undefined) {
        u.walletAddress = u.tonAddress || null;
        dirty = true;
      }
      const bannedFlag = Boolean(u.isBanned || u.banned);
      if (u.isBanned !== bannedFlag || u.banned !== bannedFlag) {
        u.isBanned = bannedFlag;
        u.banned = bannedFlag;
        dirty = true;
      }
      if (u.referrerId === undefined) {
        u.referrerId = null;
        dirty = true;
      }
      u.isAdmin = isTelegramAdmin(u.telegramId);
      if ((u as any).depositMemo !== undefined) {
        delete (u as any).depositMemo;
        dirty = true;
      }
      if (Array.isArray(u.ledger)) {
        const beforeLedger = u.ledger.length;
        u.ledger = u.ledger
          .map((l) =>
            (l.kind as string) === 'DEPOSIT' && l.memo?.startsWith('verify_')
              ? { ...l, kind: 'WALLET_VERIFY' as const }
              : l
          )
          .filter((l) => (l.kind as string) !== 'DEPOSIT');
        if (u.ledger.length !== beforeLedger) dirty = true;
      }
      if (!VALID_SKINS.has(u.avatarId)) {
        u.avatarId = 'cmd_1';
        dirty = true;
      }
      if (!u.activeSkin || !VALID_SKINS.has(u.activeSkin)) {
        u.activeSkin = u.avatarId;
        dirty = true;
      } else if (u.activeSkin === 'cmd_1' && u.avatarId !== 'cmd_1') {
        u.activeSkin = u.avatarId;
        dirty = true;
      }
      if ((u as any).allianceId !== undefined || (u as any).allianceName !== undefined) {
        delete (u as any).allianceId;
        delete (u as any).allianceName;
        dirty = true;
      }
    }
    if (!Array.isArray(this.state.processedVerifyTxHashes)) {
      this.state.processedVerifyTxHashes = [];
      dirty = true;
    }
    for (const h of this.state.processedVerifyTxHashes) {
      this.idempotencySeen.add(`verify_tx_${h}`);
    }
    if (dirty) this.persist();
  }

  private persist() {
    if (!getPgPool()) return;
    const snapshot = this.state;
    this.pgWriteChain = this.pgWriteChain
      .then(() => saveAppStateToPg(snapshot))
      .catch(() => {
        // Non-fatal retry on next mutation if PG connection blips
      });
  }

  public withUserLock<T>(userId: string, fn: () => T): T {
    if (this.userLocks.has(userId)) {
      throw new Error('Concurrent mutation in progress');
    }
    this.userLocks.add(userId);
    try {
      const res = fn();
      this.persist();
      return res;
    } finally {
      this.userLocks.delete(userId);
    }
  }

  public getOrCreateTelegramUser(tgId: string, username: string, lang?: string, refTgId?: string): StoreUser {
    const cleanRef = refTgId ? refTgId.replace(/^ref_/i, '').trim() : undefined;
    const existing = Object.values(this.state.users).find((u) => u.telegramId === tgId);
    if (existing) {
      existing.isAdmin = isTelegramAdmin(tgId);
      if (existing.isAdmin) existing.role = 'ADMIN';
      this.tickUserProgress(existing.id);
      return existing;
    }

    const now = Date.now();
    const id = `user_${tgId}`;
    const validRef = cleanRef && cleanRef !== tgId ? cleanRef : null;
    const isAdmin = isTelegramAdmin(tgId);

    const newUser: StoreUser = {
      id,
      telegramId: tgId,
      username: username || `Cmdr_${tgId.slice(-4)}`,
      avatarId: 'cmd_1',
      lang: (VALID_LANGS.has(lang || '') ? lang : 'en') as SupportedLang,
      role: isAdmin ? 'ADMIN' : 'PLAYER',
      crystals: BALANCE.economy.startingCrystals,
      food: BALANCE.economy.startingFood,
      energy: BALANCE.economy.startingEnergy,
      maxEnergy: BALANCE.economy.maxEnergy,
      energyUpdatedAt: now,
      spcBalance: BALANCE.economy.startingSpc,
      tonBalance: 0,
      gems: BALANCE.economy.startingGems,
      trophies: 500,
      power: 0,
      shieldUntil: null,
      tonAddress: null,
      walletAddress: null,
      isWalletVerified: false,
      isBanned: false,
      isAdmin,
      referrerId: validRef,
      dailyStreak: 1,
      streakClaimedToday: false,
      buildersTotal: 1,
      tutorialStep: 0,
      buildings: createInitialBuildings(1),
      units: { trooper: 10, mech: 0, tank: 0, drone: 0 },
      woundedUnits: { trooper: 0, mech: 0, tank: 0, drone: 0 },
      trainingQueue: [],
      quests: createDefaultQuests(),
      referrals: {
        inviteLink: `t.me/spacearmy_bot?start=ref_${tgId}`,
        totalFriends: 0,
        totalEarnedCrystals: 0,
        totalEarnedSpc: 0,
        friends: [],
      },
      ledger: [],
      settings: {
        sfxVolume: 0.8,
        musicVolume: 0.45,
        haptics: true,
        quality: 'high',
        nightMode: false,
        notifications: true,
      },
      banned: false,
      shadowBanned: false,
      spcEarnedToday: 0,
      lastSpcDay: new Date().toISOString().slice(0, 10),
      attacksToday: 0,
      lastAttackAt: 0,
      lastWithdrawAt: 0,
      lastTickAt: now,
      battlePassPremium: false,
      battlePassXp: 0,
      unlockedSkins: ['cmd_1'],
      activeSkin: 'cmd_1',
      researchLevels: { weapons: 1, armor: 1, mining: 1 },
    };
    newUser.power = calculatePlayerPower(newUser.buildings, newUser.units);
    this.state.users[id] = newUser;

    // Anti-fraud self-referral block & one-referrer rule
    if (validRef) {
      const referrer = Object.values(this.state.users).find((u) => u.telegramId === validRef);
      if (referrer) {
        const regBonus = BALANCE.referrals.registrationCrystalBonus;
        referrer.crystals += regBonus;
        referrer.referrals.totalFriends += 1;
        referrer.referrals.totalEarnedCrystals += regBonus;
        referrer.referrals.friends.unshift({
          telegramId: newUser.telegramId,
          username: newUser.username,
          avatarId: newUser.avatarId,
          earnedCrystals: regBonus,
          earnedSpc: 0,
          tier: 1,
          qualified: false,
          isWalletVerified: false,
          joinedAt: now,
        });
        this.appendLedger(referrer, {
          idempotencyKey: `ref_reg_${referrer.id}_${newUser.id}`,
          kind: 'REFERRAL',
          currency: 'CRYSTALS',
          amount: regBonus,
          balanceAfter: referrer.crystals,
          status: 'CONFIRMED',
          memo: `Recruit ID ${newUser.telegramId}`,
        });
      }
    }

    void recordPgUserRegistration(tgId, newUser.username, validRef || undefined);
    this.persist();
    return newUser;
  }

  public getUser(userId: string): StoreUser | undefined {
    const u = this.state.users[userId];
    if (u) this.tickUserProgress(userId);
    return u;
  }

  public tickUserProgress(userId: string) {
    const u = this.state.users[userId];
    if (!u) return;
    const now = Date.now();
    const elapsedSec = Math.max(0, (now - u.lastTickAt) / 1000);
    u.lastTickAt = now;

    // Reset daily SPC cap at midnight UTC
    const today = new Date().toISOString().slice(0, 10);
    if (u.lastSpcDay !== today) {
      u.lastSpcDay = today;
      u.spcEarnedToday = 0;
      u.attacksToday = 0;
      u.streakClaimedToday = false;
    }

    // Energy regen
    if (u.energy < u.maxEnergy) {
      const regenPer = BALANCE.economy.energyRegenSeconds;
      const gained = Math.floor((now - u.energyUpdatedAt) / 1000 / regenPer);
      if (gained > 0) {
        u.energy = Math.min(u.maxEnergy, u.energy + gained);
        u.energyUpdatedAt = now;
      }
    } else {
      u.energyUpdatedAt = now;
    }

    // Complete upgrades
    const baseBld = u.buildings.find((b) => b.type === 'base');
    for (const b of u.buildings) {
      if (b.upgradingUntil && now >= b.upgradingUntil) {
        b.level += 1;
        b.upgradingUntil = null;
        b.upgradeStartedAt = null;
        this.incrementQuest(u, b.type === 'radar' ? 'UPGRADE_RADAR' : b.type === 'food_dome' ? 'EXPAND_FOOD_DOME' : '', 1);
      }
      if (!b.unlocked && baseBld) {
        const exp = EXPANSION_BUILDINGS.find((e) => e.type === b.type);
        if (exp && baseBld.level >= exp.unlockBaseLevel) {
          b.unlocked = true;
          b.level = 1;
        }
      }
    }

    // Automatic live / offline resource production directly credited to player's account
    const mult = this.state.doubleMiningActive ? 2 : 1;
    const mines = u.buildings.find((b) => b.type === 'mines');
    if (mines) {
      if (elapsedSec > 0) {
        const spec = getBuildingLevelSpec('mines', mines.level);
        mines.pendingCollectCrystals += (spec.productionPerHour / 3600) * elapsedSec * mult;
        mines.pendingCollectSpc += (spec.spcPerHour / 3600) * elapsedSec * mult;
      }
      if (mines.pendingCollectCrystals >= 1) {
        const wholeCrystals = Math.floor(mines.pendingCollectCrystals);
        mines.pendingCollectCrystals = Number((mines.pendingCollectCrystals - wholeCrystals).toFixed(4));
        u.crystals += wholeCrystals;
        this.incrementQuest(u, 'MINE_500_CRYSTALS', wholeCrystals);
      }
      if (mines.pendingCollectSpc >= 0.0001) {
        const spcChunk = Number((Math.floor(mines.pendingCollectSpc * 10000) / 10000).toFixed(4));
        mines.pendingCollectSpc = Math.max(0, Number((mines.pendingCollectSpc - spcChunk).toFixed(6)));
        this.creditAutoMiningSpc(u, spcChunk);
      }
    }
    const foodDome = u.buildings.find((b) => b.type === 'food_dome');
    if (foodDome) {
      if (elapsedSec > 0) {
        const spec = getBuildingLevelSpec('food_dome', foodDome.level);
        foodDome.pendingCollectFood += (spec.productionPerHour / 3600) * elapsedSec * mult;
      }
      if (foodDome.pendingCollectFood >= 1) {
        const wholeFood = Math.floor(foodDome.pendingCollectFood);
        foodDome.pendingCollectFood = Number((foodDome.pendingCollectFood - wholeFood).toFixed(4));
        u.food += wholeFood;
      }
    }

    // Complete training queue
    const stillTraining: TrainingQueueItem[] = [];
    for (const q of u.trainingQueue) {
      if (now >= q.completesAt) {
        u.units[q.unitType] = (u.units[q.unitType] || 0) + q.count;
        if (q.unitType === 'trooper') {
          this.incrementQuest(u, 'TRAIN_10_TROOPERS', q.count);
        }
      } else {
        stillTraining.push(q);
      }
    }
    u.trainingQueue = stillTraining;
    u.power = calculatePlayerPower(u.buildings, u.units);
  }

  public appendLedger(
    u: StoreUser,
    entry: Omit<LedgerEntryDTO, 'id' | 'createdAt'> & { idempotencyKey: string }
  ): LedgerEntryDTO {
    if (this.idempotencySeen.has(entry.idempotencyKey)) {
      const existing = u.ledger.find((l) => l.memo === entry.memo);
      if (existing) return existing;
    }
    this.idempotencySeen.add(entry.idempotencyKey);
    const full: LedgerEntryDTO = {
      id: `led_${crypto.randomUUID().slice(0, 8)}`,
      kind: entry.kind,
      currency: entry.currency,
      amount: entry.amount,
      balanceAfter: Number(entry.balanceAfter.toFixed(6)),
      status: entry.status,
      txHash: entry.txHash,
      memo: entry.memo,
      createdAt: Date.now(),
    };
    u.ledger.unshift(full);
    if (u.ledger.length > 100) u.ledger.pop();
    return full;
  }

  public creditSpcWithCaps(u: StoreUser, rawAmount: number, kind: LedgerEntryDTO['kind'], key: string, memo?: string): number {
    if (this.state.killSwitchSpc || rawAmount <= 0) return 0;
    const userRem = Math.max(0, BALANCE.economy.spcDailyUserCap - u.spcEarnedToday);
    const globalRem = Math.max(0, BALANCE.economy.spcDailyGlobalCap - this.state.globalSpcEmittedToday);
    const allowed = Number(Math.min(rawAmount, userRem, globalRem).toFixed(6));
    if (allowed <= 0) return 0;

    u.spcBalance = Number((u.spcBalance + allowed).toFixed(6));
    u.spcEarnedToday = Number((u.spcEarnedToday + allowed).toFixed(6));
    this.state.globalSpcEmittedToday = Number((this.state.globalSpcEmittedToday + allowed).toFixed(6));
    this.appendLedger(u, {
      idempotencyKey: key,
      kind,
      currency: 'SPC',
      amount: allowed,
      balanceAfter: u.spcBalance,
      status: 'CONFIRMED',
      memo,
    });
    if (kind !== 'REFERRAL') {
      this.awardVerifiedReferralCommission(u, allowed, key);
    }
    return allowed;
  }

  private awardVerifiedReferralCommission(earner: StoreUser, earnedSpc: number, sourceKey: string) {
    if (!earner.referrerId || !earner.isWalletVerified || earnedSpc <= 0) return;
    const pctNum = this.getReferralPercentage();
    const pct = pctNum / 100;
    const commission = Number((earnedSpc * pct).toFixed(6));
    if (commission <= 0) return;

    const referrer = Object.values(this.state.users).find((u) => u.telegramId === earner.referrerId);
    if (referrer && !referrer.banned && !referrer.isBanned) {
      referrer.spcBalance = Number((referrer.spcBalance + commission).toFixed(6));
      referrer.referrals.totalEarnedSpc = Number((referrer.referrals.totalEarnedSpc + commission).toFixed(6));
      const friendEntry = referrer.referrals.friends.find((f) => f.telegramId === earner.telegramId);
      if (friendEntry) {
        friendEntry.earnedSpc = Number((friendEntry.earnedSpc + commission).toFixed(6));
      }
      this.appendLedger(referrer, {
        idempotencyKey: `ref_comm_${sourceKey}_${earner.telegramId}`,
        kind: 'REFERRAL',
        currency: 'SPC',
        amount: commission,
        balanceAfter: referrer.spcBalance,
        status: 'CONFIRMED',
        memo: `${pctNum}% from ${earner.username}`,
      });
    }
    void creditPgReferralCommission(earner.telegramId, earnedSpc, pctNum);
  }

  private creditAutoMiningSpc(u: StoreUser, rawAmount: number): number {
    if (this.state.killSwitchSpc || rawAmount <= 0) return 0;
    const userRem = Math.max(0, BALANCE.economy.spcDailyUserCap - u.spcEarnedToday);
    const globalRem = Math.max(0, BALANCE.economy.spcDailyGlobalCap - this.state.globalSpcEmittedToday);
    const allowed = Number(Math.min(rawAmount, userRem, globalRem).toFixed(6));
    if (allowed <= 0) return 0;

    u.spcBalance = Number((u.spcBalance + allowed).toFixed(6));
    u.spcEarnedToday = Number((u.spcEarnedToday + allowed).toFixed(6));
    this.state.globalSpcEmittedToday = Number((this.state.globalSpcEmittedToday + allowed).toFixed(6));

    const todayMemo = `Auto-Mining (${new Date().toISOString().slice(0, 10)})`;
    const existing = u.ledger.find((l) => l.kind === 'MINE_OUTPUT' && l.memo === todayMemo);
    if (existing) {
      existing.amount = Number((existing.amount + allowed).toFixed(6));
      existing.balanceAfter = Number(u.spcBalance.toFixed(6));
      existing.createdAt = Date.now();
    } else {
      this.appendLedger(u, {
        idempotencyKey: `automine_${u.id}_${todayMemo}`,
        kind: 'MINE_OUTPUT',
        currency: 'SPC',
        amount: allowed,
        balanceAfter: u.spcBalance,
        status: 'CONFIRMED',
        memo: todayMemo,
      });
    }
    this.awardVerifiedReferralCommission(u, allowed, `automine_${Date.now()}`);
    return allowed;
  }

  public incrementQuest(u: StoreUser, code: string, delta: number) {
    if (!code) return;
    const q = u.quests.find((item) => item.code === code);
    if (q && !q.claimed) {
      q.progress = Math.min(q.target, q.progress + delta);
    }
  }

  public startBuildingUpgrade(userId: string, buildingType: BuildingType) {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      const b = u.buildings.find((x) => x.type === buildingType);
      if (!b || !b.unlocked) throw new Error('Building is locked');
      if (b.upgradingUntil) throw new Error('Building is already upgrading');

      const activeBuilders = u.buildings.filter((x) => x.upgradingUntil && x.upgradingUntil > Date.now()).length;
      if (activeBuilders >= u.buildersTotal) {
        throw new Error(`All ${u.buildersTotal} builders are busy`);
      }

      const baseBld = u.buildings.find((x) => x.type === 'base')!;
      if (buildingType !== 'base' && b.level >= baseBld.level + 1) {
        throw new Error('Upgrade THE BASE first');
      }

      const spec = getBuildingLevelSpec(buildingType, b.level + 1);
      if (u.crystals < spec.crystalCost || u.food < spec.foodCost) {
        throw new Error('Insufficient Crystals or Food');
      }

      u.crystals -= spec.crystalCost;
      u.food -= spec.foodCost;
      const now = Date.now();
      b.upgradeStartedAt = now;
      b.upgradingUntil = now + spec.buildTimeSec * 1000;
      u.battlePassXp += 25;
      return b;
    });
  }

  public speedupBuilding(userId: string, buildingId: string) {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      const b = u.buildings.find((x) => x.id === buildingId || x.type === buildingId);
      if (!b || !b.upgradingUntil) throw new Error('Not upgrading');
      const remSec = Math.max(1, Math.ceil((b.upgradingUntil - Date.now()) / 1000));
      const gemCost = Math.max(2, Math.ceil(remSec / 15));
      if (u.gems < gemCost) throw new Error('Not enough Gems');

      u.gems -= gemCost;
      b.upgradingUntil = Date.now() - 1;
      this.tickUserProgress(userId);
      return { building: b, gemCost };
    });
  }

  public collectResources(userId: string, buildingType?: BuildingType) {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      let crystalsCollected = 0;
      let foodCollected = 0;
      let spcCollected = 0;

      for (const b of u.buildings) {
        if (buildingType && b.type !== buildingType) continue;
        if (b.pendingCollectCrystals >= 1) {
          const amt = Math.floor(b.pendingCollectCrystals);
          u.crystals += amt;
          crystalsCollected += amt;
          b.pendingCollectCrystals -= amt;
        }
        if (b.pendingCollectFood >= 1) {
          const amt = Math.floor(b.pendingCollectFood);
          u.food += amt;
          foodCollected += amt;
          b.pendingCollectFood -= amt;
        }
        if (b.pendingCollectSpc >= 0.0001) {
          const amt = Number(b.pendingCollectSpc.toFixed(4));
          const credited = this.creditSpcWithCaps(
            u,
            amt,
            'MINE_OUTPUT',
            `mine_${u.id}_${Date.now()}`,
            'Crystal Mine Extraction'
          );
          spcCollected += credited;
          b.pendingCollectSpc = 0;
        }
      }
      if (crystalsCollected > 0) {
        this.incrementQuest(u, 'MINE_500_CRYSTALS', crystalsCollected);
      }
      return { crystalsCollected, foodCollected, spcCollected };
    });
  }

  public trainUnits(userId: string, unitType: UnitType, count: number) {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      const spec = getUnitSpec(unitType);
      const camp = u.buildings.find((b) => b.type === 'army_camp')!;
      if (camp.level < spec.unlockCampLevel) {
        throw new Error(`Requires Army Camp Level ${spec.unlockCampLevel}`);
      }

      const base = u.buildings.find((b) => b.type === 'base')!;
      const housing = u.buildings.find((b) => b.type === 'housing')!;
      const maxCap = getTroopCapacity(base.level, housing.level);
      const currentUsed =
        u.units.trooper * getUnitSpec('trooper').housingSize +
        u.units.mech * getUnitSpec('mech').housingSize +
        u.units.tank * getUnitSpec('tank').housingSize +
        u.units.drone * getUnitSpec('drone').housingSize +
        u.trainingQueue.reduce((acc, q) => acc + q.count * getUnitSpec(q.unitType).housingSize, 0);

      const neededCap = count * spec.housingSize;
      if (currentUsed + neededCap > maxCap) {
        throw new Error(`Troop capacity full (${currentUsed}/${maxCap})`);
      }

      const cCost = spec.crystalCost * count;
      const fCost = spec.foodCost * count;
      if (u.crystals < cCost || u.food < fCost) {
        throw new Error('Insufficient Crystals or Food');
      }

      u.crystals -= cCost;
      u.food -= fCost;
      const now = Date.now();
      const lastEnd = u.trainingQueue.length > 0 ? u.trainingQueue[u.trainingQueue.length - 1].completesAt : now;
      const item: TrainingQueueItem = {
        id: `tr_${crypto.randomUUID().slice(0, 8)}`,
        unitType,
        count,
        startedAt: lastEnd,
        completesAt: lastEnd + spec.trainTimeSec * count * 1000,
      };
      u.trainingQueue.push(item);
      u.battlePassXp += 10 * count;
      return item;
    });
  }

  public healWounded(userId: string) {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      const totalWounded =
        u.woundedUnits.trooper + u.woundedUnits.mech + u.woundedUnits.tank + u.woundedUnits.drone;
      if (totalWounded === 0) throw new Error('No wounded troops in Hospital');

      const foodCost = totalWounded * 15;
      if (u.food < foodCost) throw new Error(`Need ${foodCost} Food to heal`);
      u.food -= foodCost;

      for (const t of ['trooper', 'mech', 'tank', 'drone'] as UnitType[]) {
        u.units[t] += u.woundedUnits[t];
        u.woundedUnits[t] = 0;
      }
      return { healed: totalWounded, foodCost };
    });
  }

  private buildWarTargetDTO(u: StoreUser, me?: StoreUser): WarTargetDTO {
    const bMap = {} as Record<BuildingType, number>;
    for (const b of u.buildings) bMap[b.type] = b.level;
    const shieldGenLvl = bMap.shield_gen || 0;
    const protect = Math.min(0.55, BALANCE.economy.warehouseProtectionBase + shieldGenLvl * 0.02);
    const lootableCrystals = Math.max(180, Math.round(u.crystals * BALANCE.economy.raidLootRatio * (1 - protect)));
    const lootableFood = Math.max(140, Math.round(u.food * BALANCE.economy.raidLootRatio * (1 - protect)));
    const lootableSpc = Number(Math.min(BALANCE.economy.spcLootCapPerRaid, Math.max(0.0025, u.spcBalance * 0.14)).toFixed(4));

    return {
      id: u.id,
      telegramId: u.telegramId,
      username: u.username,
      avatarId: u.activeSkin || u.avatarId,
      power: u.power,
      trophies: u.trophies,
      baseLevel: bMap.base || 1,
      shieldUntil: u.shieldUntil,
      lootPreview: {
        crystals: lootableCrystals,
        food: lootableFood,
        spc: lootableSpc,
      },
      isRevenge: Boolean(me && Math.abs(u.power - me.power) < 25000 && u.id === 'npc_3'),
      buildings: bMap,
    };
  }

  public getWarTargetById(attackerId: string, targetId: string): WarTargetDTO | undefined {
    const me = this.getUser(attackerId);
    const u = Object.values(this.state.users).find(
      (item) =>
        (item.id === targetId || item.telegramId === targetId) &&
        item.id !== attackerId &&
        !item.banned &&
        !item.isBanned
    );
    if (!u) return undefined;
    this.tickUserProgress(u.id);
    return this.buildWarTargetDTO(u, me);
  }

  public consumeEnergyForBattle(userId: string): StoreUser {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      if (u.energy < 1) throw new Error('Not enough Energy (1 required)');
      u.energy -= 1;
      u.energyUpdatedAt = Date.now();
      return u;
    });
  }

  public getWarTargets(userId: string, query?: string): WarTargetDTO[] {
    const me = this.getUser(userId);
    const list = Object.values(this.state.users)
      .filter((u) => u.id !== userId && !u.banned && !u.isBanned)
      .sort((a, b) => b.power - a.power);

    const filtered = query
      ? list.filter(
          (u) =>
            u.telegramId.includes(query) ||
            u.username.toLowerCase().includes(query.toLowerCase())
        )
      : list;

    return filtered.slice(0, 12).map((u) => this.buildWarTargetDTO(u, me));
  }

  public commitBattleResult(
    attackerId: string,
    defenderId: string,
    replay: BattleReplayRecord,
    lostUnits: Record<UnitType, number>
  ) {
    return this.withUserLock(attackerId, () => {
      const existingReplay = this.state.replays[replay.id];
      if (existingReplay) {
        return {
          replay: existingReplay,
          creditedSpc: existingReplay.lootSpc,
          attacker: this.getUser(attackerId),
        };
      }

      const attacker = this.getUser(attackerId);
      if (!attacker) throw new Error('Attacker not found');

      // Deduct lost troops, send portion to Hospital based on Hospital level
      const hosp = attacker.buildings.find((b) => b.type === 'hospital')!;
      const recoverRate = Math.min(0.85, (40 + (hosp.level - 1) * 1.5) / 100);
      for (const t of ['trooper', 'mech', 'tank', 'drone'] as UnitType[]) {
        const lost = Math.min(attacker.units[t] || 0, lostUnits[t] || 0);
        attacker.units[t] = Math.max(0, (attacker.units[t] || 0) - lost);
        const recovered = Math.floor(lost * recoverRate);
        attacker.woundedUnits[t] = (attacker.woundedUnits[t] || 0) + recovered;
      }

      // Break attacker shield if active
      attacker.shieldUntil = null;
      attacker.crystals += replay.lootCrystals;
      attacker.food += replay.lootFood;
      attacker.attacksToday += 1;
      attacker.lastAttackAt = Date.now();

      const creditedSpc = this.creditSpcWithCaps(
        attacker,
        replay.lootSpc,
        'RAID_REWARD',
        `raid_${replay.id}`,
        `Raid vs ${replay.defenderName} (${replay.stars}★)`
      );
      replay.lootSpc = creditedSpc;

      if (replay.stars > 0) {
        attacker.trophies += replay.stars * 18;
        this.incrementQuest(attacker, 'WIN_3_RAIDS', 1);
      } else {
        attacker.trophies = Math.max(0, attacker.trophies - 8);
      }
      attacker.battlePassXp += 40 + replay.stars * 20;
      attacker.power = calculatePlayerPower(attacker.buildings, attacker.units);
      this.state.replays[replay.id] = replay;

      // Apply shield & trophy loss to defender
      const defender = this.state.users[defenderId];
      if (defender) {
        defender.shieldUntil = Date.now() + BALANCE.economy.shieldAfterRaidHours * 3600000;
        if (replay.stars > 0) defender.trophies = Math.max(0, defender.trophies - replay.stars * 10);
      }

      return { replay, creditedSpc, attacker };
    });
  }

  public claimQuest(userId: string, questId: string) {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      const q = u.quests.find((item) => item.id === questId);
      if (!q) throw new Error('Quest not found');
      if (q.claimed) throw new Error('Already claimed');
      if (q.code === 'JOIN_NOVA_CHANNEL' && q.progress < q.target) {
        throw new Error('Verify channel membership first via /api/tasks/verify');
      }
      if (q.progress < q.target) throw new Error('Quest not completed yet');

      q.claimed = true;
      u.crystals += q.rewardCrystals;
      const spcCredited = this.creditSpcWithCaps(
        u,
        q.rewardSpc,
        'QUEST',
        `quest_${u.id}_${q.id}`,
        `Quest: ${q.title}`
      );
      u.battlePassXp += 35;
      return { quest: q, spcCredited };
    });
  }

  public verifyChannelTaskAndAward(userId: string, questId = 'q_join_channel') {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      const q = u.quests.find(
        (item) => item.id === questId || item.code === 'JOIN_NOVA_CHANNEL'
      );
      if (!q) throw new Error('Channel quest not found');
      if (q.claimed) {
        return { quest: q, spcCredited: 0, alreadyClaimed: true };
      }

      q.progress = q.target;
      q.claimed = true;
      u.crystals += q.rewardCrystals;
      const spcCredited = this.creditSpcWithCaps(
        u,
        q.rewardSpc,
        'QUEST',
        `quest_${u.id}_${q.id}`,
        `Quest: ${q.title}`
      );
      u.battlePassXp += 35;
      return { quest: q, spcCredited, alreadyClaimed: false };
    });
  }

  public claimDailyStreak(userId: string) {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      if (u.streakClaimedToday) throw new Error('Daily streak already claimed today');
      u.streakClaimedToday = true;
      const bonusCrystals = 100 * u.dailyStreak;
      const bonusSpc = Number((0.001 * u.dailyStreak).toFixed(4));
      u.crystals += bonusCrystals;
      const spcCredited = this.creditSpcWithCaps(
        u,
        bonusSpc,
        'QUEST',
        `streak_${u.id}_${new Date().toISOString().slice(0, 10)}`,
        `Day ${u.dailyStreak} Streak`
      );
      u.dailyStreak = u.dailyStreak >= 7 ? 1 : u.dailyStreak + 1;
      return { bonusCrystals, spcCredited, nextStreak: u.dailyStreak };
    });
  }

  public connectTonWallet(userId: string, address: string) {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      if (!isValidTonAddress(address)) throw new Error('Invalid TON address (UQ.../EQ...)');
      u.tonAddress = address.trim();
      u.walletAddress = address.trim();
      return { tonAddress: u.tonAddress, isWalletVerified: u.isWalletVerified };
    });
  }

  public isVerifyTxProcessed(txHash: string): boolean {
    if (!txHash) return false;
    return (
      this.idempotencySeen.has(`verify_tx_${txHash}`) ||
      Boolean(this.state.processedVerifyTxHashes?.includes(txHash))
    );
  }

  public markWalletVerified(userId: string, walletAddress: string, txHash: string) {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      const verifyKey = `verify_tx_${txHash}`;
      if (this.isVerifyTxProcessed(txHash) && !u.isWalletVerified) {
        throw new Error('Verification transaction hash already claimed');
      }
      this.idempotencySeen.add(verifyKey);
      if (!this.state.processedVerifyTxHashes) this.state.processedVerifyTxHashes = [];
      if (txHash && !this.state.processedVerifyTxHashes.includes(txHash)) {
        this.state.processedVerifyTxHashes.push(txHash);
        if (this.state.processedVerifyTxHashes.length > 2000) {
          this.state.processedVerifyTxHashes.shift();
        }
      }

      const cleanAddr = walletAddress.trim();
      u.isWalletVerified = true;
      u.walletAddress = cleanAddr;
      u.tonAddress = cleanAddr;
      this.appendLedger(u, {
        idempotencyKey: `verify_${u.telegramId}_${txHash}`,
        kind: 'WALLET_VERIFY',
        currency: 'TON',
        amount: 0.1,
        balanceAfter: u.tonBalance,
        status: 'CONFIRMED',
        txHash,
        memo: `verify_${u.telegramId}`,
      });

      if (u.referrerId) {
        const referrer = Object.values(this.state.users).find((r) => r.telegramId === u.referrerId);
        const friend = referrer?.referrals.friends.find((f) => f.telegramId === u.telegramId);
        if (friend) {
          friend.isWalletVerified = true;
          friend.qualified = true;
        }
      }
      void markPgWalletVerified(u.telegramId, cleanAddr, txHash);
      return { isWalletVerified: true, walletAddress: cleanAddr, txHash };
    });
  }

  public markWalletVerifiedByTelegramId(telegramId: string, walletAddress: string, txHash: string): boolean {
    if (this.isVerifyTxProcessed(txHash)) return false;
    const u = Object.values(this.state.users).find((item) => item.telegramId === telegramId);
    if (!u) return false;
    this.markWalletVerified(u.id, walletAddress, txHash);
    return true;
  }

  public requestWithdraw(userId: string, toAddress: string, amount: number) {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      if (!u.isWalletVerified) {
        throw new Error('Please verify your wallet by paying 0.1 GRAM.');
      }
      if (!isValidTonAddress(toAddress)) throw new Error('Invalid TON destination address');
      if (u.banned || u.isBanned || u.shadowBanned) throw new Error('Account under compliance review');
      if (amount < BALANCE.economy.withdrawalMinSpc) {
        throw new Error(`Minimum withdrawal is ${BALANCE.economy.withdrawalMinSpc} SPC`);
      }
      if (amount > BALANCE.economy.withdrawalMaxSpc) {
        throw new Error(`Maximum withdrawal is ${BALANCE.economy.withdrawalMaxSpc} SPC`);
      }
      if (u.spcBalance < amount) {
        throw new Error('Insufficient SPC balance');
      }

      const fee = Number((amount * BALANCE.economy.withdrawalFeeRate).toFixed(6));
      const net = Number((amount - fee).toFixed(6));
      u.spcBalance = Number((u.spcBalance - amount).toFixed(6));
      u.lastWithdrawAt = Date.now();

      const needsReview = amount >= BALANCE.economy.withdrawalManualReviewThreshold;
      const wd: WithdrawalRequest = {
        id: `wd_${crypto.randomUUID().slice(0, 8)}`,
        userId: u.id,
        telegramId: u.telegramId,
        toAddress: toAddress.trim(),
        amountSpc: amount,
        feeSpc: fee,
        netSpc: net,
        status: needsReview ? 'PENDING' : 'APPROVED',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      this.state.withdrawals.unshift(wd);

      this.appendLedger(u, {
        idempotencyKey: `wd_${wd.id}`,
        kind: 'WITHDRAW',
        currency: 'SPC',
        amount: -amount,
        balanceAfter: u.spcBalance,
        status: wd.status,
        memo: `${toAddress.slice(0, 4)}...${toAddress.slice(-4)}`,
      });
      void upsertPgWithdrawal(wd);
      return wd;
    });
  }

  public getReferralPercentage(): number {
    if (typeof this.state.referralPercentage === 'number' && Number.isFinite(this.state.referralPercentage)) {
      return this.state.referralPercentage;
    }
    return Number(process.env.REFERRAL_PERCENTAGE || 5);
  }

  public getUserByIdOrTelegramId(idOrTg: string): StoreUser | undefined {
    if (this.state.users[idOrTg]) return this.getUser(idOrTg);
    const byTg = Object.values(this.state.users).find((u) => u.telegramId === idOrTg);
    if (byTg) return this.getUser(byTg.id);
    return undefined;
  }

  public getLeaderboard(limit = 50) {
    return this.getTopSpcLeaderboard(limit);
  }

  public getTopSpcLeaderboard(limit = 50) {
    return Object.values(this.state.users)
      .filter((u) => !u.banned && !u.isBanned)
      .sort((a, b) => b.spcBalance - a.spcBalance || b.trophies - a.trophies)
      .slice(0, limit)
      .map((u, idx) => ({
        rank: idx + 1,
        id: u.id,
        telegramId: u.telegramId,
        username: u.username,
        avatarId: u.activeSkin || u.avatarId,
        spcBalance: u.spcBalance,
        tonBalance: u.tonBalance || 0,
        trophies: u.trophies,
        power: u.power,
        isWalletVerified: u.isWalletVerified,
      }));
  }

  public getAdminUsersDetailed() {
    return Object.values(this.state.users)
      .sort((a, b) => b.spcBalance - a.spcBalance)
      .map((u) => ({
        id: u.id,
        telegramId: u.telegramId,
        username: u.username,
        avatarId: u.activeSkin || u.avatarId,
        power: u.power,
        trophies: u.trophies,
        spcBalance: u.spcBalance,
        tonBalance: u.tonBalance || 0,
        crystals: u.crystals,
        walletAddress: u.walletAddress || u.tonAddress || null,
        isWalletVerified: u.isWalletVerified,
        banned: u.banned,
        isBanned: u.isBanned,
        shadowBanned: u.shadowBanned,
        referrerId: u.referrerId || null,
        totalReferrals: u.referrals?.totalFriends || 0,
        transactionHistory: (u.ledger || [])
          .slice(0, 30)
          .map((l) => ({
            id: l.id,
            kind: l.kind,
            currency: l.currency,
            amount: l.amount,
            status: l.status,
            txHash: l.txHash || null,
            memo: l.memo || null,
            createdAt: l.createdAt,
          })),
      }));
  }

  public getReplay(id: string): BattleReplayRecord | undefined {
    return this.state.replays[id];
  }

  public updateSettings(
    userId: string,
    patch: Partial<StoreUser['settings']> & {
      lang?: SupportedLang;
      avatarId?: string;
      activeSkin?: string;
      username?: string;
    }
  ) {
    return this.withUserLock(userId, () => {
      const u = this.getUser(userId);
      if (!u) throw new Error('User not found');
      if (patch.lang && VALID_LANGS.has(patch.lang)) u.lang = patch.lang;

      const requestedSkin = patch.activeSkin || patch.avatarId;
      if (requestedSkin && VALID_SKINS.has(requestedSkin)) {
        u.avatarId = requestedSkin;
        u.activeSkin = requestedSkin;
        if (!u.unlockedSkins.includes(requestedSkin)) {
          u.unlockedSkins.push(requestedSkin);
        }
        if (u.referrerId) {
          const referrer = Object.values(this.state.users).find((r) => r.telegramId === u.referrerId);
          const friend = referrer?.referrals.friends.find((f) => f.telegramId === u.telegramId);
          if (friend) friend.avatarId = requestedSkin;
        }
      }

      if (patch.username) u.username = patch.username.slice(0, 20);
      if (typeof patch.sfxVolume === 'number') u.settings.sfxVolume = patch.sfxVolume;
      if (typeof patch.musicVolume === 'number') u.settings.musicVolume = patch.musicVolume;
      if (typeof patch.haptics === 'boolean') u.settings.haptics = patch.haptics;
      if (patch.quality === 'low' || patch.quality === 'med' || patch.quality === 'high') {
        u.settings.quality = patch.quality;
      }
      if (typeof patch.nightMode === 'boolean') u.settings.nightMode = patch.nightMode;
      if (typeof patch.notifications === 'boolean') u.settings.notifications = patch.notifications;
      return u;
    });
  }

  // Admin Methods (authenticated via ADMIN_TELEGRAM_ID — no password)
  public getAdminOverview() {
    const allUsers = Object.values(this.state.users);
    const totalSpc = allUsers.reduce((acc, u) => acc + u.spcBalance, 0);
    return {
      totalUsers: allUsers.length,
      dau: Math.max(1, allUsers.length - 1),
      totalSpcCirculating: Number(totalSpc.toFixed(4)),
      spcEmittedToday: this.state.globalSpcEmittedToday,
      pendingWithdrawals: this.state.withdrawals.filter((w) => w.status === 'PENDING' || w.status === 'APPROVED').length,
      totalBattles: Object.keys(this.state.replays).length,
      maintenanceMode: this.state.maintenanceMode,
      killSwitchSpc: this.state.killSwitchSpc,
      doubleMiningActive: this.state.doubleMiningActive,
      referralPercentage: this.getReferralPercentage(),
      treasuryAddress: getTreasuryWalletAddress(),
      balanceVersion: this.state.balanceVersion,
      users: this.getAdminUsersDetailed(),
      withdrawals: this.state.withdrawals,
      leaderboard: this.getTopSpcLeaderboard(50),
      auditLogs: this.state.auditLogs.slice(0, 40),
      broadcasts: this.state.broadcasts,
    };
  }

  public getAdminWithdrawals() {
    return this.state.withdrawals.map((w) => ({
      ...w,
      username: this.state.users[w.userId]?.username || `Cmdr_${w.telegramId.slice(-4)}`,
    }));
  }

  public getAdminDeposits() {
    const records: Array<{
      id: string;
      userId: string;
      telegramId: string;
      username: string;
      currency: string;
      amount: number;
      status: string;
      txHash: string | null;
      memo: string | null;
      createdAt: number;
    }> = [];

    for (const u of Object.values(this.state.users)) {
      for (const l of u.ledger || []) {
        if (l.kind === 'WALLET_VERIFY') {
          records.push({
            id: l.id,
            userId: u.id,
            telegramId: u.telegramId,
            username: u.username,
            currency: l.currency,
            amount: l.amount,
            status: l.status,
            txHash: l.txHash || null,
            memo: l.memo || null,
            createdAt: l.createdAt,
          });
        }
      }
    }
    return records.sort((a, b) => b.createdAt - a.createdAt);
  }

  public getWithdrawalById(withdrawalId: string): WithdrawalRequest | undefined {
    return this.state.withdrawals.find((w) => w.id === withdrawalId);
  }

  public markWithdrawalCompleted(actor: string, withdrawalId: string, txHash: string) {
    const wd = this.state.withdrawals.find((w) => w.id === withdrawalId);
    if (!wd) throw new Error('Withdrawal not found');
    wd.status = 'CONFIRMED';
    wd.txHash = txHash;
    wd.reviewedBy = actor;
    wd.updatedAt = Date.now();
    const u = this.state.users[wd.userId];
    const ledgerRow = u?.ledger.find((l) => l.kind === 'WITHDRAW' && l.memo?.includes(wd.toAddress.slice(0, 4)));
    if (ledgerRow) {
      ledgerRow.status = 'CONFIRMED';
      ledgerRow.txHash = txHash;
    }
    this.logAudit(actor, 'WITHDRAW_APPROVE_PAYOUT', wd.id, `${wd.netSpc} SPC to ${wd.toAddress} (${txHash})`);
    void upsertPgWithdrawal(wd);
    this.persist();
    return wd;
  }

  public adminUpdateWithdrawal(actor: string, withdrawalId: string, action: 'APPROVE' | 'SENT' | 'REJECT') {
    const wd = this.state.withdrawals.find((w) => w.id === withdrawalId);
    if (!wd) throw new Error('Withdrawal not found');
    const u = this.state.users[wd.userId];
    if (action === 'APPROVE') {
      wd.status = 'APPROVED';
    } else if (action === 'SENT') {
      wd.status = 'CONFIRMED';
      wd.txHash = `ton_tx_${crypto.randomBytes(8).toString('hex')}`;
    } else if (action === 'REJECT') {
      if (wd.status !== 'REJECTED' && u) {
        u.spcBalance = Number((u.spcBalance + wd.amountSpc).toFixed(6));
        this.appendLedger(u, {
          idempotencyKey: `refund_${wd.id}`,
          kind: 'REFUND',
          currency: 'SPC',
          amount: wd.amountSpc,
          balanceAfter: u.spcBalance,
          status: 'CONFIRMED',
          memo: `Refund ${wd.id}`,
        });
      }
      wd.status = 'REJECTED';
    }
    wd.reviewedBy = actor;
    wd.updatedAt = Date.now();
    this.logAudit(actor, `WITHDRAW_${action}`, wd.id, `${wd.amountSpc} SPC for ${wd.telegramId}`);
    void upsertPgWithdrawal(wd);
    this.persist();
    return wd;
  }

  public adminAdjustUser(
    actor: string,
    userId: string,
    patch: {
      spcDelta?: number;
      crystalsDelta?: number;
      spcBalance?: number;
      tonBalance?: number;
      crystals?: number;
      banned?: boolean;
      isBanned?: boolean;
      shadowBanned?: boolean;
    }
  ) {
    const u = this.state.users[userId];
    if (!u) throw new Error('User not found');
    if (typeof patch.spcBalance === 'number' && Number.isFinite(patch.spcBalance)) {
      const delta = Number((patch.spcBalance - u.spcBalance).toFixed(6));
      u.spcBalance = Math.max(0, Number(patch.spcBalance.toFixed(6)));
      if (delta !== 0) {
        this.appendLedger(u, {
          idempotencyKey: `adm_set_${Date.now()}_${u.id}`,
          kind: 'ADMIN_ADJUST',
          currency: 'SPC',
          amount: delta,
          balanceAfter: u.spcBalance,
          status: 'CONFIRMED',
          memo: `Admin SPC balance set by ${actor}`,
        });
      }
    } else if (patch.spcDelta) {
      u.spcBalance = Math.max(0, Number((u.spcBalance + patch.spcDelta).toFixed(6)));
      this.appendLedger(u, {
        idempotencyKey: `adm_${Date.now()}_${u.id}`,
        kind: 'ADMIN_ADJUST',
        currency: 'SPC',
        amount: patch.spcDelta,
        balanceAfter: u.spcBalance,
        status: 'CONFIRMED',
        memo: `Admin adjustment by ${actor}`,
      });
    }
    if (typeof patch.tonBalance === 'number' && Number.isFinite(patch.tonBalance)) {
      const tonDelta = Number((patch.tonBalance - (u.tonBalance || 0)).toFixed(6));
      u.tonBalance = Math.max(0, Number(patch.tonBalance.toFixed(6)));
      if (tonDelta !== 0) {
        this.appendLedger(u, {
          idempotencyKey: `adm_ton_${Date.now()}_${u.id}`,
          kind: 'ADMIN_ADJUST',
          currency: 'TON',
          amount: tonDelta,
          balanceAfter: u.tonBalance,
          status: 'CONFIRMED',
          memo: `Admin TON balance set by ${actor}`,
        });
      }
    }
    if (typeof patch.crystals === 'number' && Number.isFinite(patch.crystals)) {
      u.crystals = Math.max(0, Math.round(patch.crystals));
    } else if (patch.crystalsDelta) {
      u.crystals = Math.max(0, u.crystals + patch.crystalsDelta);
    }
    const banVal = typeof patch.isBanned === 'boolean' ? patch.isBanned : patch.banned;
    if (typeof banVal === 'boolean') {
      u.banned = banVal;
      u.isBanned = banVal;
      void setPgUserBanned(u.telegramId, banVal);
    }
    if (typeof patch.shadowBanned === 'boolean') u.shadowBanned = patch.shadowBanned;
    this.logAudit(actor, 'USER_ADJUST', u.telegramId, JSON.stringify(patch));
    void syncPgUserBalances({
      telegramId: u.telegramId,
      username: u.username,
      avatarId: u.avatarId,
      activeSkin: u.activeSkin || u.avatarId,
      spcBalance: u.spcBalance,
      tonBalance: u.tonBalance || 0,
      crystals: u.crystals,
      food: u.food,
      trophies: u.trophies,
      power: u.power,
      isWalletVerified: u.isWalletVerified,
      walletAddress: u.walletAddress || u.tonAddress || null,
      isBanned: Boolean(u.isBanned || u.banned),
    });
    this.persist();
    return u;
  }

  public adminUpdateFlags(
    actor: string,
    flags: {
      maintenanceMode?: boolean;
      killSwitchSpc?: boolean;
      doubleMiningActive?: boolean;
      referralPercentage?: number;
    }
  ) {
    if (typeof flags.maintenanceMode === 'boolean') this.state.maintenanceMode = flags.maintenanceMode;
    if (typeof flags.killSwitchSpc === 'boolean') this.state.killSwitchSpc = flags.killSwitchSpc;
    if (typeof flags.doubleMiningActive === 'boolean') this.state.doubleMiningActive = flags.doubleMiningActive;
    if (
      typeof flags.referralPercentage === 'number' &&
      Number.isFinite(flags.referralPercentage)
    ) {
      this.state.referralPercentage = Math.max(0, Math.min(50, Number(flags.referralPercentage.toFixed(2))));
    }
    this.logAudit(actor, 'UPDATE_FLAGS', 'SYSTEM', JSON.stringify(flags));
    this.persist();
  }

  public adminBroadcast(actor: string, segment: string, message: string) {
    const b = { id: `bc_${Date.now()}`, segment, message, sentAt: Date.now() };
    this.state.broadcasts.unshift(b);
    this.logAudit(actor, 'BROADCAST', segment, message);
    this.persist();
    return b;
  }

  public isMaintenanceMode() {
    return this.state.maintenanceMode;
  }

  public logAudit(actor: string, action: string, target: string, details: string) {
    this.state.auditLogs.unshift({
      id: `aud_${Date.now()}`,
      actor,
      action,
      target,
      details,
      createdAt: Date.now(),
    });
    if (this.state.auditLogs.length > 200) this.state.auditLogs.pop();
  }
}

export const gameStore = new GameStore();
