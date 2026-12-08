import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { gameStore, type StoreUser } from './apps/api/store.ts';
import {
  generateRawAssetWithGemini,
  getGeneratedAssetsStatus,
  saveProcessedAsset,
} from './apps/api/assetGenerator.ts';
import { startBackgroundWorkers } from './apps/api/workers.ts';
import { createNovaBot } from './apps/bot/bot.ts';
import { BALANCE, getBuildingLevelSpec } from './packages/shared/balance.ts';
import {
  BATTLE_MAX_TICKS,
  BATTLE_TICK_MS,
  BattleSimulation,
} from './packages/shared/battleSim.ts';
import { verifyTelegramInitData } from './packages/shared/tonUtils.ts';
import type { BuildingType, UnitType } from './packages/shared/types.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const BATTLE_SIGN_SECRET = process.env.BATTLE_SIGN_SECRET || crypto.randomBytes(32).toString('hex');

interface JwtPayload {
  sub: string;
  tgId: string;
  role: string;
  exp: number;
}

function signToken(payload: Omit<JwtPayload, 'exp'>, ttlSec = 86400): string {
  const full: JwtPayload = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec };
  const body = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string | undefined): JwtPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as JwtPayload;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const hashBuf = Buffer.from(hash, 'hex');
  return derived.length === hashBuf.length && crypto.timingSafeEqual(derived, hashBuf);
}

// In-memory sliding window rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxPerMin = 180) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const key = req.ip || 'local';
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > maxPerMin) {
      return res.status(429).json({ error: 'Rate limit exceeded' });
    }
    next();
  };
}

function toClientProfile(u: StoreUser) {
  const {
    banned,
    shadowBanned,
    spcEarnedToday,
    lastSpcDay,
    attacksToday,
    lastAttackAt,
    lastWithdrawAt,
    lastTickAt,
    ...rest
  } = u;
  return rest;
}

async function bootstrap() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '15mb' }));

  // Basic security headers (frame-friendly for Telegram & AI Studio iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', rateLimit(480));

  // Asset Generation Pipeline Routes (Server-side Gemini + /public/assets storage)
  app.get('/api/assets/manifest', (_req, res) => {
    res.json({ assets: getGeneratedAssetsStatus() });
  });

  app.post('/api/assets/generate', async (req, res) => {
    try {
      const filename = String(req.body?.filename || '');
      const force = Boolean(req.body?.force);
      const result = await generateRawAssetWithGemini(filename, force);
      res.json(result);
    } catch (e: any) {
      const status = e?.status || e?.code === 429 ? 429 : 500;
      res.status(status).json({ error: e?.message || 'Asset generation failed' });
    }
  });

  app.post('/api/assets/save', (req, res) => {
    try {
      const filename = String(req.body?.filename || '');
      const pngBase64 = String(req.body?.pngBase64 || '');
      if (!pngBase64) return res.status(400).json({ error: 'Missing pngBase64' });
      const saved = saveProcessedAsset(filename, pngBase64);
      res.json(saved);
    } catch (e: any) {
      res.status(400).json({ error: e?.message || 'Failed to save asset' });
    }
  });

  // Health & Maintenance status
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      version: '1.0.0',
      maintenanceMode: gameStore.isMaintenanceMode(),
      timestamp: Date.now(),
    });
  });

  // OpenAPI Spec
  app.get('/api/openapi.json', (_req, res) => {
    res.json({
      openapi: '3.0.3',
      info: { title: 'NOVA INVASION API', version: '1.0.0' },
      paths: {
        '/api/auth/telegram': { post: { summary: 'Verify Telegram initData and issue Bearer JWT' } },
        '/api/me': { get: { summary: 'Get authenticated commander profile & base state' } },
        '/api/buildings/{type}/upgrade': { post: { summary: 'Start building upgrade' } },
        '/api/buildings/{id}/speedup': { post: { summary: 'Instant finish upgrade with Gems' } },
        '/api/resources/collect': { post: { summary: 'Collect accrued Crystals, Food, SPC' } },
        '/api/units/train': { post: { summary: 'Queue troops at Army Camp' } },
        '/api/hospital/heal': { post: { summary: 'Heal wounded troops in Hospital' } },
        '/api/war/targets': { get: { summary: 'Matchmaking ranked opponent list' } },
        '/api/battles/{id}/replay': { get: { summary: 'Fetch signed deterministic battle replay' } },
        '/api/quests/{id}/claim': { post: { summary: 'Claim quest reward' } },
        '/api/wallet/connect': { post: { summary: 'Bind TON wallet address' } },
        '/api/wallet/deposit/check': { post: { summary: 'Check/credit TON SPC deposit' } },
        '/api/wallet/withdraw': { post: { summary: 'Request SPC withdrawal' } },
        '/api/leaderboard': { get: { summary: 'Global commander leaderboard' } },
        '/api/levels/{building}': { get: { summary: 'Level 1-30 progression table for building' } },
      },
    });
  });

  // Telegram Auth
  const authSchema = z.object({
    initData: z.string().optional(),
    ref: z.string().optional(),
    lang: z.string().optional(),
  });

  app.post('/api/auth/telegram', (req, res) => {
    const parsed = authSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid request' });

    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const { initData, ref, lang } = parsed.data;

    let user: StoreUser;
    if (initData && botToken) {
      const check = verifyTelegramInitData(initData, botToken);
      if (!check.valid || !check.user) {
        return res.status(401).json({ error: check.error || 'Unauthorized Telegram initData' });
      }
      user = gameStore.getOrCreateTelegramUser(
        String(check.user.id),
        check.user.username || check.user.first_name || 'Commander',
        check.user.language_code || lang,
        check.startParam || ref
      );
    } else {
      // Browser / AI Studio preview fallback commander session
      user = gameStore.getOrCreateTelegramUser('749208573', 'CmdrVanguard', lang || 'en', ref);
    }

    if (user.banned) return res.status(403).json({ error: 'Commander account suspended' });

    const token = signToken({ sub: user.id, tgId: user.telegramId, role: user.role });
    res.json({ token, user: toClientProfile(user) });
  });

  // Auth middleware for player routes
  function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
    const payload = verifyToken(token);
    if (!payload) return res.status(401).json({ error: 'Unauthorized' });

    const user = gameStore.getUser(payload.sub);
    if (!user) return res.status(401).json({ error: 'User not found' });
    if (user.banned) return res.status(403).json({ error: 'Account banned' });

    (req as any).user = user;
    next();
  }

  // Player Profile & Base
  app.get('/api/me', requireAuth, (req, res) => {
    const user = gameStore.getUser((req as any).user.id)!;
    res.json({ user: toClientProfile(user), maintenanceMode: gameStore.isMaintenanceMode() });
  });

  app.get('/api/base', requireAuth, (req, res) => {
    const user = gameStore.getUser((req as any).user.id)!;
    res.json({ buildings: user.buildings, units: user.units, trainingQueue: user.trainingQueue });
  });

  app.post('/api/buildings/:type/upgrade', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as StoreUser;
      const bType = req.params.type as BuildingType;
      const b = gameStore.startBuildingUpgrade(user.id, bType);
      res.json({ building: b, user: toClientProfile(gameStore.getUser(user.id)!) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post('/api/buildings/:id/speedup', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as StoreUser;
      const result = gameStore.speedupBuilding(user.id, String(req.params.id));
      res.json({ ...result, user: toClientProfile(gameStore.getUser(user.id)!) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post('/api/resources/collect', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as StoreUser;
      const bType = req.body?.buildingType as BuildingType | undefined;
      const result = gameStore.collectResources(user.id, bType);
      res.json({ ...result, user: toClientProfile(gameStore.getUser(user.id)!) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  const trainSchema = z.object({
    unitType: z.enum(['trooper', 'mech', 'tank', 'drone']),
    count: z.number().int().min(1).max(20),
  });

  app.post('/api/units/train', requireAuth, (req, res) => {
    const parsed = trainSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid unit payload' });
    try {
      const user = (req as any).user as StoreUser;
      const item = gameStore.trainUnits(user.id, parsed.data.unitType, parsed.data.count);
      res.json({ item, user: toClientProfile(gameStore.getUser(user.id)!) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post('/api/hospital/heal', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as StoreUser;
      const result = gameStore.healWounded(user.id);
      res.json({ ...result, user: toClientProfile(gameStore.getUser(user.id)!) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.get('/api/war/targets', requireAuth, (req, res) => {
    const user = (req as any).user as StoreUser;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ targets: gameStore.getWarTargets(user.id, q) });
  });

  app.get('/api/battles/:id/replay', requireAuth, (req, res) => {
    const replay = gameStore.getReplay(String(req.params.id));
    if (!replay) return res.status(404).json({ error: 'Replay not found' });
    res.json({ replay });
  });

  app.get('/api/quests', requireAuth, (req, res) => {
    const user = gameStore.getUser((req as any).user.id)!;
    res.json({ quests: user.quests, dailyStreak: user.dailyStreak, streakClaimedToday: user.streakClaimedToday });
  });

  app.post('/api/quests/:id/claim', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as StoreUser;
      const result = gameStore.claimQuest(user.id, String(req.params.id));
      res.json({ ...result, user: toClientProfile(gameStore.getUser(user.id)!) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post('/api/quests/claim-all', requireAuth, (req, res) => {
    const user = gameStore.getUser((req as any).user.id)!;
    const claimed: string[] = [];
    for (const q of user.quests) {
      if (!q.claimed && q.progress >= q.target) {
        try {
          gameStore.claimQuest(user.id, q.id);
          claimed.push(q.id);
        } catch {
          // ignore
        }
      }
    }
    res.json({ claimed, user: toClientProfile(gameStore.getUser(user.id)!) });
  });

  app.post('/api/streak/claim', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as StoreUser;
      const result = gameStore.claimDailyStreak(user.id);
      res.json({ ...result, user: toClientProfile(gameStore.getUser(user.id)!) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.get('/api/referrals', requireAuth, (req, res) => {
    const user = gameStore.getUser((req as any).user.id)!;
    res.json({ referrals: user.referrals });
  });

  app.get('/api/wallet', requireAuth, (req, res) => {
    const user = gameStore.getUser((req as any).user.id)!;
    res.json({
      spcBalance: user.spcBalance,
      tonAddress: user.tonAddress,
      depositMemo: user.depositMemo,
      hotWalletAddress: process.env.HOT_WALLET_ADDRESS || 'UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2',
      ledger: user.ledger,
    });
  });

  app.post('/api/wallet/connect', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as StoreUser;
      const address = String(req.body?.address || '');
      const result = gameStore.connectTonWallet(user.id, address);
      res.json({ ...result, user: toClientProfile(gameStore.getUser(user.id)!) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post('/api/wallet/deposit/check', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as StoreUser;
      const txHash = typeof req.body?.txHash === 'string' ? req.body.txHash : undefined;
      const result = gameStore.checkDeposit(user.id, txHash);
      res.json({ ...result, user: toClientProfile(gameStore.getUser(user.id)!) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  const withdrawSchema = z.object({
    address: z.string().min(10),
    amount: z.number().positive(),
  });

  app.post('/api/wallet/withdraw', requireAuth, (req, res) => {
    const parsed = withdrawSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid withdrawal payload' });
    try {
      const user = (req as any).user as StoreUser;
      const wd = gameStore.requestWithdraw(user.id, parsed.data.address, parsed.data.amount);
      res.json({ withdrawal: wd, user: toClientProfile(gameStore.getUser(user.id)!) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.get('/api/leaderboard', requireAuth, (_req, res) => {
    res.json({ leaderboard: gameStore.getLeaderboard() });
  });

  app.get('/api/levels/:building', (req, res) => {
    const bType = req.params.building as BuildingType;
    if (!(BALANCE.buildings as Record<string, any>)[bType]) {
      return res.status(404).json({ error: 'Building not found' });
    }
    const levels = [];
    for (let i = 1; i <= 30; i++) {
      levels.push(getBuildingLevelSpec(bType, i));
    }
    res.json({ building: bType, levels });
  });

  app.post('/api/settings', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as StoreUser;
      const updated = gameStore.updateSettings(user.id, req.body || {});
      res.json({ user: toClientProfile(updated) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  // Admin Console Auth (env ADMIN_PASSCODE or one-time bootstrap password claim)
  app.get('/api/admin/auth/status', (_req, res) => {
    const hasEnv = Boolean(process.env.ADMIN_PASSCODE);
    const hasClaimed = Boolean(gameStore.getAdminPasswordHash());
    res.json({ configured: hasEnv || hasClaimed, mode: hasEnv ? 'env' : hasClaimed ? 'claimed' : 'unclaimed' });
  });

  app.post('/api/admin/auth/claim', (req, res) => {
    if (process.env.ADMIN_PASSCODE || gameStore.getAdminPasswordHash()) {
      return res.status(400).json({ error: 'Admin passcode already configured' });
    }
    const password = String(req.body?.password || '');
    if (password.length < 6) return res.status(400).json({ error: 'Passcode must be at least 6 characters' });
    gameStore.setAdminPasswordHash(hashPassword(password));
    const adminToken = signToken({ sub: 'admin_root', tgId: 'ADMIN', role: 'OWNER' }, 43200);
    res.json({ adminToken });
  });

  app.post('/api/admin/auth/login', (req, res) => {
    const password = String(req.body?.password || '');
    const envPass = process.env.ADMIN_PASSCODE;
    if (envPass) {
      const a = Buffer.from(password);
      const b = Buffer.from(envPass);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(401).json({ error: 'Invalid admin passcode' });
      }
    } else {
      const stored = gameStore.getAdminPasswordHash();
      if (!stored || !verifyPassword(password, stored)) {
        return res.status(401).json({ error: 'Invalid admin passcode' });
      }
    }
    const adminToken = signToken({ sub: 'admin_root', tgId: 'ADMIN', role: 'OWNER' }, 43200);
    res.json({ adminToken });
  });

  function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
    const payload = verifyToken(token);
    if (!payload || (payload.role !== 'OWNER' && payload.role !== 'ADMIN')) {
      return res.status(403).json({ error: 'Admin access required' });
    }
    (req as any).adminActor = payload.tgId;
    next();
  }

  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    res.json(gameStore.getAdminOverview());
  });

  app.post('/api/admin/withdrawals/:id', requireAdmin, (req, res) => {
    try {
      const action = req.body?.action as 'APPROVE' | 'SENT' | 'REJECT';
      const wd = gameStore.adminUpdateWithdrawal((req as any).adminActor, String(req.params.id), action);
      res.json({ withdrawal: wd });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post('/api/admin/users/:id', requireAdmin, (req, res) => {
    try {
      const u = gameStore.adminAdjustUser((req as any).adminActor, String(req.params.id), req.body || {});
      res.json({ user: toClientProfile(u) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post('/api/admin/flags', requireAdmin, (req, res) => {
    gameStore.adminUpdateFlags((req as any).adminActor, req.body || {});
    res.json({ ok: true });
  });

  app.post('/api/admin/broadcast', requireAdmin, (req, res) => {
    const msg = String(req.body?.message || '');
    const seg = String(req.body?.segment || 'ALL');
    if (!msg.trim()) return res.status(400).json({ error: 'Empty message' });
    const bc = gameStore.adminBroadcast((req as any).adminActor, seg, msg);
    res.json({ broadcast: bc });
  });

  // Setup HTTP + WebSocket Server
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  interface ActiveBattleSession {
    battleId: string;
    attackerId: string;
    defenderId: string;
    defenderName: string;
    defenderAvatar: string;
    defenderBuildings: Record<BuildingType, number>;
    attackerSquad: Record<UnitType, number>;
    seed: number;
    sim: BattleSimulation;
    interval: NodeJS.Timeout;
    ws: WebSocket | null;
  }

  const activeBattles = new Map<string, ActiveBattleSession>();

  function finalizeBattle(session: ActiveBattleSession) {
    clearInterval(session.interval);
    activeBattles.delete(session.battleId);
    const stats = session.sim.getProgressStats();
    const lostUnits = session.sim.getLostUnits();
    const payload = {
      battleId: session.battleId,
      seed: session.seed,
      stars: stats.stars,
      destructionPercent: stats.destructionPercent,
      lootCrystals: stats.lootEarned.crystals,
      lootFood: stats.lootEarned.food,
      lootSpc: stats.lootEarned.spc,
    };
    const signature = crypto
      .createHmac('sha256', BATTLE_SIGN_SECRET)
      .update(JSON.stringify(payload))
      .digest('hex');

    const replayRecord = {
      id: session.battleId,
      seed: session.seed,
      attackerId: session.attackerId,
      attackerName: gameStore.getUser(session.attackerId)?.username || 'Commander',
      defenderId: session.defenderId,
      defenderName: session.defenderName,
      defenderAvatar: session.defenderAvatar,
      defenderBuildings: session.defenderBuildings,
      attackerSquad: session.attackerSquad,
      deploys: session.sim.deployHistory,
      durationTicks: session.sim.tick,
      stars: stats.stars,
      destructionPercent: stats.destructionPercent,
      lootCrystals: stats.lootEarned.crystals,
      lootFood: stats.lootEarned.food,
      lootSpc: stats.lootEarned.spc,
      signature,
      createdAt: Date.now(),
    };

    const committed = gameStore.commitBattleResult(
      session.attackerId,
      session.defenderId,
      replayRecord,
      lostUnits
    );

    if (session.ws && session.ws.readyState === WebSocket.OPEN) {
      session.ws.send(
        JSON.stringify({
          type: 'battle:end',
          replay: committed.replay,
          lostUnits,
          stats: { ...stats, lootEarned: { ...stats.lootEarned, spc: committed.creditedSpc } },
        })
      );
    }
  }

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const token = url.searchParams.get('token') || undefined;
    const payload = verifyToken(token);
    if (!payload) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, payload);
    });
  });

  wss.on('connection', (ws: WebSocket, auth: JwtPayload) => {
    let currentBattleId: string | null = null;

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'battle:start') {
          const targetId = String(msg.targetId || '');
          const attacker = gameStore.getUser(auth.sub);
          const targets = gameStore.getWarTargets(auth.sub);
          const target = targets.find((t) => t.id === targetId) || targets[0];
          if (!attacker || !target) {
            ws.send(JSON.stringify({ type: 'error', error: 'Target not found' }));
            return;
          }
          if (attacker.energy < 1) {
            ws.send(JSON.stringify({ type: 'error', error: 'Not enough Energy (1 required)' }));
            return;
          }
          const totalTroops =
            attacker.units.trooper + attacker.units.mech + attacker.units.tank + attacker.units.drone;
          if (totalTroops <= 0) {
            ws.send(JSON.stringify({ type: 'error', error: 'Train troops at Army Camp first' }));
            return;
          }

          attacker.energy -= 1;
          const seed = crypto.randomInt(1, 2_000_000_000);
          const battleId = `bat_${crypto.randomUUID().slice(0, 10)}`;
          const availableSquad = { ...attacker.units };

          const sim = new BattleSimulation({
            seed,
            defenderBuildings: target.buildings,
            availableSquad,
            lootPool: target.lootPreview,
          });

          const session: ActiveBattleSession = {
            battleId,
            attackerId: attacker.id,
            defenderId: target.id,
            defenderName: target.username,
            defenderAvatar: target.avatarId,
            defenderBuildings: target.buildings,
            attackerSquad: availableSquad,
            seed,
            sim,
            ws,
            interval: setInterval(() => {
              if (sim.finished || sim.tick >= BATTLE_MAX_TICKS) {
                finalizeBattle(session);
                return;
              }
              sim.step();
              if (sim.tick % 10 === 0 && session.ws && session.ws.readyState === WebSocket.OPEN) {
                session.ws.send(
                  JSON.stringify({
                    type: 'battle:state',
                    tick: sim.tick,
                    stats: sim.getProgressStats(),
                  })
                );
              }
              if (sim.finished) {
                finalizeBattle(session);
              }
            }, BATTLE_TICK_MS),
          };

          activeBattles.set(battleId, session);
          currentBattleId = battleId;

          ws.send(
            JSON.stringify({
              type: 'battle:started',
              battleId,
              seed,
              defender: target,
              availableSquad,
              lootPool: target.lootPreview,
            })
          );
        } else if (msg.type === 'battle:deploy') {
          const session = activeBattles.get(String(msg.battleId || currentBattleId));
          if (!session || session.attackerId !== auth.sub) return;
          const unitType = msg.unitType as UnitType;
          const x = Number(msg.x);
          const y = Number(msg.y);
          const ok = session.sim.deployUnit(unitType, x, y);
          if (ok) {
            ws.send(
              JSON.stringify({
                type: 'battle:deploy_ack',
                tick: session.sim.tick,
                unitType,
                x: Math.round(x),
                y: Math.round(y),
                remainingSquad: session.sim.remainingSquad,
              })
            );
          }
        } else if (msg.type === 'battle:retreat') {
          const session = activeBattles.get(String(msg.battleId || currentBattleId));
          if (!session || session.attackerId !== auth.sub) return;
          session.sim.retreat();
          finalizeBattle(session);
        }
      } catch {
        // Ignore malformed WS message
      }
    });

    ws.on('close', () => {
      if (currentBattleId) {
        const session = activeBattles.get(currentBattleId);
        if (session) {
          session.ws = null; // Authoritative simulation keeps running on server until timer ends!
        }
      }
    });
  });

  // Start Vite in dev or serve static dist in production
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist/index.html'));
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Launch optional grammY bot & TonAPI background worker
  const bot = createNovaBot();
  if (bot) {
    bot.start().catch(() => {});
  }
  startBackgroundWorkers();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NOVA INVASION server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap();
