import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import {
  gameStore,
  getTreasuryWalletAddress,
  isTelegramAdmin,
  type StoreUser,
} from './apps/api/store.ts';
import {
  generateRawAssetWithGemini,
  getGeneratedAssetsStatus,
  saveProcessedAsset,
} from './apps/api/assetGenerator.ts';
import {
  buildTonkeeperVerifyUrl,
  buildVerifyCommentPayloadBase64,
  pollTonVerifyPayments,
  sendSpcJettonPayout,
} from './apps/api/tonService.ts';
import { startBackgroundWorkers } from './apps/api/workers.ts';
import { createNovaBot, verifyTelegramChannelMembership } from './apps/bot/bot.ts';
import { BALANCE, getBuildingLevelSpec } from './packages/shared/balance.ts';
import {
  BATTLE_MAX_TICKS,
  BATTLE_TICK_MS,
  BattleSimulation,
} from './packages/shared/battleSim.ts';
import { verifyTelegramInitData } from './packages/shared/tonUtils.ts';
import type { BuildingType, UnitType } from './packages/shared/types.ts';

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
  await gameStore.init();
  const bot = createNovaBot();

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

  // TonConnect 2.0 Manifest (dynamic origin so previews and production work seamlessly)
  app.get('/tonconnect-manifest.json', (req, res) => {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host = req.get('host') || 'localhost:3000';
    const baseUrl = `${proto}://${host}`;
    res.json({
      url: baseUrl,
      name: 'NOVA INVASION',
      iconUrl: `${baseUrl}/assets/icon_spc_coin.png`,
    });
  });

  // Health & Maintenance status
  app.get('/api/health', (_req, res) => {
    const botToken = process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN;
    res.json({
      ok: true,
      version: '1.0.0',
      maintenanceMode: gameStore.isMaintenanceMode(),
      telegramGuardRequired: Boolean(botToken),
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

    const botToken = process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN;
    const { initData, ref, lang } = parsed.data;

    let user: StoreUser;
    if (botToken) {
      if (!initData) {
        return res.status(401).json({
          error: '🔒 ACCESS DENIED. Open this app inside Telegram.',
          telegramGuardRequired: true,
        });
      }
      const check = verifyTelegramInitData(initData, botToken);
      if (!check.valid || !check.user) {
        return res.status(401).json({
          error: check.error || 'Unauthorized Telegram initData',
          telegramGuardRequired: true,
        });
      }
      user = gameStore.getOrCreateTelegramUser(
        String(check.user.id),
        check.user.username || check.user.first_name || 'Commander',
        check.user.language_code || lang,
        check.startParam || ref
      );
    } else if (initData) {
      // Parse unsigned Telegram user in preview when BOT_TOKEN isn't set
      let previewTgId = '749208573';
      let previewUsername = 'CmdrVanguard';
      try {
        const sp = new URLSearchParams(initData);
        const uStr = sp.get('user');
        if (uStr) {
          const parsedUser = JSON.parse(uStr);
          if (parsedUser?.id) previewTgId = String(parsedUser.id);
          if (parsedUser?.username || parsedUser?.first_name) {
            previewUsername = String(parsedUser.username || parsedUser.first_name);
          }
        }
      } catch {
        // fallback
      }
      user = gameStore.getOrCreateTelegramUser(previewTgId, previewUsername, lang || 'en', ref);
    } else {
      // Browser / AI Studio preview fallback commander session
      user = gameStore.getOrCreateTelegramUser('749208573', 'CmdrVanguard', lang || 'en', ref);
    }

    const token = signToken({ sub: user.id, tgId: user.telegramId, role: user.role });
    res.json({
      token,
      user: toClientProfile(user),
      telegramGuardRequired: Boolean(botToken),
    });
  });

  // Session middleware allowing /api/me to report ban status cleanly
  function requireSession(req: express.Request, res: express.Response, next: express.NextFunction) {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
    const payload = verifyToken(token);
    if (!payload) return res.status(401).json({ error: 'Unauthorized' });

    const user = gameStore.getUser(payload.sub);
    if (!user) return res.status(401).json({ error: 'User not found' });

    (req as any).user = user;
    next();
  }

  // Auth middleware for player mutations/gameplay
  function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
    requireSession(req, res, () => {
      const user = (req as any).user as StoreUser;
      if (user.banned || user.isBanned) return res.status(403).json({ error: 'SYSTEM BANNED' });
      next();
    });
  }

  // Player Profile & Base
  app.get('/api/me', requireSession, (req, res) => {
    const user = gameStore.getUser((req as any).user.id)!;
    res.json({
      user: toClientProfile(user),
      maintenanceMode: gameStore.isMaintenanceMode(),
      telegramGuardRequired: Boolean(process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN),
    });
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

  app.post('/api/tasks/verify', requireAuth, async (req, res) => {
    try {
      const user = (req as any).user as StoreUser;
      const questId = String(req.body?.questId || 'q_join_channel');
      const channel = String(
        req.body?.channel || process.env.TELEGRAM_CHANNEL_USERNAME || '@spacearmy_channel'
      ).trim();

      if (bot) {
        try {
          const membership = await verifyTelegramChannelMembership(bot, channel, user.telegramId);
          if (!membership.joined) {
            return res.status(400).json({
              verified: false,
              status: membership.status,
              error: `Please join ${channel} before verifying this task.`,
            });
          }
        } catch {
          return res.status(400).json({
            verified: false,
            error: `Could not verify membership in ${channel}. Ensure you joined first.`,
          });
        }
      }

      const result = gameStore.verifyChannelTaskAndAward(user.id, questId);
      return res.json({
        verified: true,
        ...result,
        user: toClientProfile(gameStore.getUser(user.id)!),
      });
    } catch (e: any) {
      return res.status(400).json({ verified: false, error: e?.message || 'Task verification failed' });
    }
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
    res.json({
      referrals: {
        ...user.referrals,
        referralPercentage: gameStore.getReferralPercentage(),
      },
    });
  });

  app.get('/api/referrals/:userId', requireAuth, (req, res) => {
    const reqUser = (req as any).user as StoreUser;
    const requestedId = String(req.params.userId || '').trim();
    const target = gameStore.getUserByIdOrTelegramId(requestedId);
    if (!target) {
      return res.status(404).json({ error: 'Player not found' });
    }
    const isOwner = target.id === reqUser.id || target.telegramId === reqUser.telegramId;
    if (!isOwner && !isTelegramAdmin(reqUser.telegramId)) {
      return res.status(403).json({ error: 'Access denied' });
    }
    res.json({
      referrals: {
        ...target.referrals,
        referralPercentage: gameStore.getReferralPercentage(),
      },
    });
  });

  app.get('/api/wallet', requireAuth, (req, res) => {
    const user = gameStore.getUser((req as any).user.id)!;
    const treasuryAddress = getTreasuryWalletAddress();
    const verifyMemo = `verify_${user.telegramId}`;
    res.json({
      spcBalance: user.spcBalance,
      tonBalance: user.tonBalance || 0,
      tonAddress: user.tonAddress,
      walletAddress: user.walletAddress,
      isWalletVerified: user.isWalletVerified,
      verifyMemo,
      verifyPayloadBase64: buildVerifyCommentPayloadBase64(user.telegramId),
      tonkeeperUrl: treasuryAddress ? buildTonkeeperVerifyUrl(user.telegramId, treasuryAddress) : '',
      treasuryAddress,
      hotWalletAddress: treasuryAddress,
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

  const handleAutoVerifyCheck = async (req: express.Request, res: express.Response) => {
    try {
      const user = (req as any).user as StoreUser;
      if (user.isWalletVerified) {
        return res.json({
          verified: true,
          walletAddress: user.walletAddress,
          user: toClientProfile(user),
        });
      }

      const pollRes = await pollTonVerifyPayments();
      const freshUser = gameStore.getUser(user.id)!;

      if (pollRes.rateLimited && !freshUser.isWalletVerified) {
        return res.status(429).json({
          verified: false,
          rateLimited: true,
          error: 'TON API rate limit reached, retrying shortly...',
          user: toClientProfile(freshUser),
        });
      }

      res.json({
        verified: Boolean(freshUser.isWalletVerified),
        walletAddress: freshUser.walletAddress,
        newlyVerifiedCount: pollRes.newlyVerifiedCount,
        user: toClientProfile(freshUser),
      });
    } catch (e: any) {
      res.status(400).json({ error: e?.message || 'Wallet verification check failed' });
    }
  };

  app.post('/api/wallet/verify-check', requireAuth, handleAutoVerifyCheck);
  app.post('/api/wallet/check-verification', requireAuth, handleAutoVerifyCheck);
  app.get('/api/wallet/check-verification', requireAuth, handleAutoVerifyCheck);
  app.post('/api/wallet/verify', requireAuth, handleAutoVerifyCheck);

  const withdrawSchema = z.object({
    address: z.string().min(10),
    amount: z.number().positive(),
  });

  const handleWithdrawRequest = (req: express.Request, res: express.Response) => {
    const user = (req as any).user as StoreUser;
    if (!user.isWalletVerified) {
      return res.status(403).json({ error: 'Please verify your wallet by paying 0.1 GRAM.' });
    }
    const parsed = withdrawSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid withdrawal payload' });
    try {
      const wd = gameStore.requestWithdraw(user.id, parsed.data.address, parsed.data.amount);
      res.json({ withdrawal: wd, user: toClientProfile(gameStore.getUser(user.id)!) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  };

  app.post('/api/withdrawals', requireAuth, handleWithdrawRequest);
  app.post('/api/wallet/withdraw', requireAuth, handleWithdrawRequest);

  app.get('/api/leaderboard', requireAuth, (_req, res) => {
    res.json({ leaderboard: gameStore.getTopSpcLeaderboard(50) });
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

  // Passwordless Admin Guard via ADMIN_TELEGRAM_ID
  function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
    const payload = verifyToken(token);
    if (!payload) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const user = gameStore.getUser(payload.sub);
    if (!user || !isTelegramAdmin(user.telegramId)) {
      return res.status(403).json({ error: 'Admin access denied for this Telegram ID' });
    }
    (req as any).adminActor = user.telegramId;
    next();
  }

  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const overview = gameStore.getAdminOverview();
    res.json({
      ...overview,
      withdrawals: gameStore.getAdminWithdrawals(),
    });
  });

  app.get('/api/admin/users', requireAdmin, (_req, res) => {
    res.json({ users: gameStore.getAdminUsersDetailed() });
  });

  app.get('/api/admin/deposits', requireAdmin, (_req, res) => {
    res.json({ deposits: gameStore.getAdminDeposits() });
  });

  app.get('/api/admin/withdrawals', requireAdmin, (_req, res) => {
    res.json({ withdrawals: gameStore.getAdminWithdrawals() });
  });

  app.get('/api/admin/leaderboard', requireAdmin, (_req, res) => {
    res.json({ leaderboard: gameStore.getTopSpcLeaderboard(50) });
  });

  app.post('/api/admin/withdrawals/:id/approve', requireAdmin, async (req, res) => {
    const withdrawalId = String(req.params.id);
    const wd = gameStore.getWithdrawalById(withdrawalId);
    if (!wd) {
      return res.status(404).json({ error: 'Withdrawal not found' });
    }
    if (wd.status === 'CONFIRMED' || wd.status === 'REJECTED') {
      return res.status(400).json({ error: `Withdrawal already ${wd.status.toLowerCase()}` });
    }

    try {
      const payout = await sendSpcJettonPayout({
        withdrawalId: wd.id,
        toAddress: wd.toAddress,
        amount: wd.netSpc,
      });
      const completed = gameStore.markWithdrawalCompleted(
        (req as any).adminActor,
        wd.id,
        payout.txHash
      );
      return res.json({ withdrawal: completed, payout });
    } catch (e: any) {
      // Do NOT change DB status to completed if on-chain payout fails
      return res.status(400).json({ error: e?.message || 'Jetton payout failed' });
    }
  });

  app.post('/api/admin/withdrawals/:id/reject', requireAdmin, (req, res) => {
    try {
      const wd = gameStore.adminUpdateWithdrawal(
        (req as any).adminActor,
        String(req.params.id),
        'REJECT'
      );
      res.json({ withdrawal: wd });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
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

  const adminUserPatchSchema = z.object({
    spcBalance: z.number().min(0).optional(),
    tonBalance: z.number().min(0).optional(),
    crystals: z.number().min(0).optional(),
    spcDelta: z.number().optional(),
    crystalsDelta: z.number().optional(),
    isBanned: z.boolean().optional(),
    banned: z.boolean().optional(),
    shadowBanned: z.boolean().optional(),
  });

  app.post('/api/admin/users/:id', requireAdmin, (req, res) => {
    const parsed = adminUserPatchSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid user update payload' });
    try {
      const u = gameStore.adminAdjustUser((req as any).adminActor, String(req.params.id), parsed.data);
      res.json({ user: toClientProfile(u) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  const adminSettingsSchema = z.object({
    maintenanceMode: z.boolean().optional(),
    killSwitchSpc: z.boolean().optional(),
    doubleMiningActive: z.boolean().optional(),
    referralPercentage: z.number().min(0).max(50).optional(),
  });

  const handleAdminSettingsUpdate = (req: express.Request, res: express.Response) => {
    const parsed = adminSettingsSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid settings payload' });
    }
    gameStore.adminUpdateFlags((req as any).adminActor, parsed.data);
    res.json({
      ok: true,
      referralPercentage: gameStore.getReferralPercentage(),
      treasuryAddress: getTreasuryWalletAddress(),
    });
  };

  app.post('/api/admin/flags', requireAdmin, handleAdminSettingsUpdate);
  app.post('/api/admin/settings', requireAdmin, handleAdminSettingsUpdate);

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
    finalized?: boolean;
  }

  const activeBattles = new Map<string, ActiveBattleSession>();

  function finalizeBattle(session: ActiveBattleSession) {
    if (session.finalized) return;
    session.finalized = true;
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
          user: committed.attacker ? toClientProfile(committed.attacker) : undefined,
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
          const targetId = String(msg.targetId || '').trim();
          const attacker = gameStore.getUser(auth.sub);
          const target = targetId
            ? gameStore.getWarTargetById(auth.sub, targetId)
            : gameStore.getWarTargets(auth.sub)[0];
          if (!attacker || !target) {
            ws.send(JSON.stringify({ type: 'error', error: 'Target profile not found' }));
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

          const updatedAttacker = gameStore.consumeEnergyForBattle(attacker.id);
          const seed = crypto.randomInt(1, 2_000_000_000);
          const battleId = `bat_${crypto.randomUUID().slice(0, 10)}`;
          const availableSquad = { ...updatedAttacker.units };

          const sim = new BattleSimulation({
            seed,
            defenderBuildings: target.buildings,
            availableSquad,
            lootPool: target.lootPreview,
          });

          const session: ActiveBattleSession = {
            battleId,
            attackerId: updatedAttacker.id,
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
                    remainingSquad: sim.remainingSquad,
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
              user: toClientProfile(updatedAttacker),
            })
          );
        } else if (msg.type === 'battle:deploy') {
          const session = activeBattles.get(String(msg.battleId || currentBattleId));
          if (!session || session.attackerId !== auth.sub) return;
          const unitType = msg.unitType as UnitType;
          const x = Number(msg.x);
          const y = Number(msg.y);
          const ok = session.sim.deployUnit(unitType, x, y, true);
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
  if (bot) {
    bot.start().catch(() => {});
  }
  startBackgroundWorkers();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NOVA INVASION server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap();
