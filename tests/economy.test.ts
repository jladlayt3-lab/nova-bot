import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { Cell } from '@ton/core';
import { gameStore, isTelegramAdmin } from '../apps/api/store.ts';
import { buildTonkeeperVerifyUrl, buildVerifyCommentPayloadBase64 } from '../apps/api/tonService.ts';
import { getBuildingLevelSpec } from '../packages/shared/balance.ts';
import { isValidTonAddress } from '../packages/shared/tonUtils.ts';

test('TON address validation accepts valid UQ/EQ addresses and rejects malformed ones', () => {
  assert.equal(isValidTonAddress('UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2'), true);
  assert.equal(isValidTonAddress('bad_address'), false);
  assert.equal(isValidTonAddress(''), false);
});

test('Auto-verification builds valid verify_<tgId> comment BOC and blocks duplicate tx replay', () => {
  const tgId = `auto_verify_${Date.now()}`;
  const u = gameStore.getOrCreateTelegramUser(tgId, 'AutoVerifyCmdr');
  const bocBase64 = buildVerifyCommentPayloadBase64(tgId);
  const cell = Cell.fromBase64(bocBase64);
  const slice = cell.beginParse();
  assert.equal(slice.loadUint(32), 0);
  assert.equal(slice.loadStringTail(), `verify_${tgId}`);

  const sender = 'UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2';
  const txHash = `tx_hash_${tgId}`;
  const first = gameStore.markWalletVerifiedByTelegramId(tgId, sender, txHash);
  assert.equal(first, true);
  assert.equal(u.isWalletVerified, true);
  assert.equal(u.walletAddress, sender);
  assert.equal(gameStore.isVerifyTxProcessed(txHash), true);

  // Replay attempt must be ignored
  const second = gameStore.markWalletVerifiedByTelegramId(tgId, sender, txHash);
  assert.equal(second, false);
});

test('Building level 1-30 curve scales monotonically', () => {
  const l1 = getBuildingLevelSpec('base', 1);
  const l15 = getBuildingLevelSpec('base', 15);
  const l30 = getBuildingLevelSpec('base', 30);
  assert.ok(l1.crystalCost < l15.crystalCost && l15.crystalCost < l30.crystalCost);
  assert.ok(l1.hp < l15.hp && l15.hp < l30.hp);
});

test('Store enforces 0.1 GRAM wallet verification, withdrawal limits, and double-entry ledger balance consistency', () => {
  const testTgId = `999${Date.now()}`;
  const u = gameStore.getOrCreateTelegramUser(testTgId, 'TestCmdr');
  const addr = 'UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2';

  // Must reject if wallet is not verified
  assert.throws(
    () => gameStore.requestWithdraw(u.id, addr, 0.02),
    /Please verify your wallet by paying 0\.1 GRAM\./
  );

  // Verify wallet and retry
  gameStore.markWalletVerified(u.id, addr, `tx_verify_${testTgId}`);
  const before = u.spcBalance;
  assert.throws(() => gameStore.requestWithdraw(u.id, addr, 0.001));

  const wd = gameStore.requestWithdraw(u.id, addr, 0.02);
  assert.equal(wd.amountSpc, 0.02);
  assert.equal(u.spcBalance, Number((before - 0.02).toFixed(6)));
  assert.equal(u.ledger[0].kind, 'WITHDRAW');
  assert.equal(u.ledger[0].balanceAfter, u.spcBalance);
});

test('Verified referred friends award 5% instant commission to referrer', () => {
  const now = Date.now();
  const referrer = gameStore.getOrCreateTelegramUser(`ref_parent_${now}`, 'ParentCmdr');
  const friend = gameStore.getOrCreateTelegramUser(`ref_child_${now}`, 'ChildCmdr', 'en', `ref_${referrer.telegramId}`);

  const beforeRefSpc = referrer.spcBalance;

  // Unverified friend earnings must NOT pay 5% commission
  gameStore.creditSpcWithCaps(friend, 0.02, 'RAID_REWARD', `test_unverified_${now}`, 'Raid');
  assert.equal(referrer.spcBalance, beforeRefSpc);

  // Once friend verifies wallet with 0.1 GRAM, referrer earns 5% immediately
  gameStore.markWalletVerified(friend.id, 'UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2', `tx_child_${now}`);
  gameStore.creditSpcWithCaps(friend, 0.02, 'RAID_REWARD', `test_verified_${now}`, 'Raid');
  assert.equal(referrer.spcBalance, Number((beforeRefSpc + 0.001).toFixed(6)));
});

test('Telegram ID admin determination matches ADMIN_TELEGRAM_ID without password', () => {
  const prev = process.env.ADMIN_TELEGRAM_ID;
  process.env.ADMIN_TELEGRAM_ID = '555999111';
  assert.equal(isTelegramAdmin('555999111'), true);
  assert.equal(isTelegramAdmin('111222333'), false);
  if (prev === undefined) delete process.env.ADMIN_TELEGRAM_ID;
  else process.env.ADMIN_TELEGRAM_ID = prev;
});

test('Mining and Food production automatically credit user balances directly', () => {
  const testTgId = `auto_${Date.now()}`;
  const u = gameStore.getOrCreateTelegramUser(testTgId, 'AutoCmdr');
  const startCrystals = u.crystals;
  const startFood = u.food;
  const startSpc = u.spcBalance;

  // Simulate 1 hour of offline/online elapsed production
  u.lastTickAt = Date.now() - 3600 * 1000;
  gameStore.tickUserProgress(u.id);

  assert.ok(u.crystals > startCrystals, 'Mines automatically credit Crystals directly to account');
  assert.ok(u.food > startFood, 'Food Dome automatically credits Food directly to account');
  assert.ok(u.spcBalance > startSpc, 'Mines automatically credit SPC directly to account');

  const mines = u.buildings.find((b) => b.type === 'mines')!;
  const dome = u.buildings.find((b) => b.type === 'food_dome')!;
  assert.ok(mines.pendingCollectCrystals < 1, 'Whole crystals are flushed immediately, leaving only <1 fraction');
  assert.ok(dome.pendingCollectFood < 1, 'Whole food is flushed immediately, leaving only <1 fraction');
});

test('Admin user adjustments update TON/SPC balances and dynamic referral percentage scales commissions', () => {
  const prevPct = gameStore.getReferralPercentage();
  const now = Date.now();
  const ref = gameStore.getOrCreateTelegramUser(`adm_ref_${now}`, 'AdmRef');
  const child = gameStore.getOrCreateTelegramUser(`adm_child_${now}`, 'AdmChild', 'en', `ref_${ref.telegramId}`);

  // Update TON and SPC balances via adminAdjustUser
  const updatedChild = gameStore.adminAdjustUser('ADMIN', child.id, {
    spcBalance: 1.25,
    tonBalance: 2.5,
  });
  assert.equal(updatedChild.spcBalance, 1.25);
  assert.equal(updatedChild.tonBalance, 2.5);

  // Verify child wallet and verify 0.1 TON verification is logged in transaction history
  gameStore.markWalletVerified(child.id, 'UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2', `tx_adm_${now}`);
  const detailed = gameStore.getAdminUsersDetailed().find((u) => u.id === child.id);
  assert.ok(detailed);
  assert.equal(detailed.tonBalance, 2.5);
  assert.equal(detailed.referrerId, ref.telegramId);
  assert.ok(detailed.transactionHistory.some((tx) => tx.kind === 'WALLET_VERIFY' && tx.currency === 'TON' && tx.amount === 0.1));

  // Update Referral Commission to 10% and verify commission calculation
  gameStore.adminUpdateFlags('ADMIN', { referralPercentage: 10 });
  assert.equal(gameStore.getReferralPercentage(), 10);

  const beforeRef = ref.spcBalance;
  gameStore.creditSpcWithCaps(child, 0.05, 'RAID_REWARD', `raid_pct_${now}`, 'Raid');
  assert.equal(ref.spcBalance, Number((beforeRef + 0.005).toFixed(6)));

  const top50 = gameStore.getTopSpcLeaderboard(50);
  assert.ok(top50.length <= 50 && top50.length >= 2);
  assert.ok(top50[0].spcBalance >= top50[1].spcBalance);

  // Restore original referral percentage
  gameStore.adminUpdateFlags('ADMIN', { referralPercentage: prevPct });
});

test('Commander skin selection updates both avatarId and activeSkin across profile, leaderboard, and war targets', () => {
  const now = Date.now();
  const cmdr = gameStore.getOrCreateTelegramUser(`skin_user_${now}`, 'SkinCmdr');
  const peer = gameStore.getOrCreateTelegramUser(`skin_peer_${now}`, 'SkinPeer');
  gameStore.adminAdjustUser('ADMIN', cmdr.id, { spcBalance: 9999 });

  const updated = gameStore.updateSettings(cmdr.id, { avatarId: 'cmd_4', activeSkin: 'cmd_4' });
  assert.equal(updated.avatarId, 'cmd_4');
  assert.equal(updated.activeSkin, 'cmd_4');

  const top = gameStore.getTopSpcLeaderboard(50).find((r) => r.id === cmdr.id);
  assert.equal(top?.avatarId, 'cmd_4');

  const warTarget = gameStore.getWarTargetById(peer.id, cmdr.id);
  assert.ok(warTarget);
  assert.equal(warTarget.avatarId, 'cmd_4');
});

test('commitBattleResult updates attacker trophies, loot, WIN_3_RAIDS quest, power, and prevents duplicate commits', () => {
  const now = Date.now();
  const attacker = gameStore.getOrCreateTelegramUser(`bat_atk_${now}`, 'BatAtk');
  const defender = gameStore.getOrCreateTelegramUser(`bat_def_${now}`, 'BatDef');

  const startTrophies = attacker.trophies;
  const startSpc = attacker.spcBalance;
  const startCrystals = attacker.crystals;
  const winQuestBefore = attacker.quests.find((q) => q.code === 'WIN_3_RAIDS')!.progress;

  const replay = {
    id: `bat_test_${now}`,
    seed: 12345,
    attackerId: attacker.id,
    attackerName: attacker.username,
    defenderId: defender.id,
    defenderName: defender.username,
    defenderAvatar: defender.avatarId,
    defenderBuildings: {
      base: 1,
      radar: 1,
      army_camp: 1,
      hospital: 1,
      food_dome: 1,
      housing: 1,
      mines: 1,
      walls: 0,
      turrets: 0,
      shield_gen: 0,
    },
    attackerSquad: { ...attacker.units },
    deploys: [],
    durationTicks: 200,
    stars: 2,
    destructionPercent: 75,
    lootCrystals: 200,
    lootFood: 150,
    lootSpc: 0.005,
    signature: 'sig',
    createdAt: now,
  };

  gameStore.commitBattleResult(attacker.id, defender.id, replay, { trooper: 2, mech: 0, tank: 0, drone: 0 });
  assert.equal(attacker.trophies, startTrophies + 36);
  assert.equal(attacker.crystals, startCrystals + 200);
  assert.equal(attacker.spcBalance, Number((startSpc + 0.005).toFixed(6)));
  assert.equal(attacker.units.trooper, 8);
  assert.equal(attacker.quests.find((q) => q.code === 'WIN_3_RAIDS')!.progress, winQuestBefore + 1);

  // Duplicate commit with same replay ID must be a no-op
  gameStore.commitBattleResult(attacker.id, defender.id, replay, { trooper: 2, mech: 0, tank: 0, drone: 0 });
  assert.equal(attacker.trophies, startTrophies + 36);
  assert.equal(attacker.units.trooper, 8);
});

test('Store avoids fs/nova_db.json, builds Tonkeeper verify URL, verifies channel task, and lists admin deposits/withdrawals', () => {
  const storeSource = fs.readFileSync('apps/api/store.ts', 'utf8');
  assert.equal(storeSource.includes('nova_db.json'), false);
  assert.equal(storeSource.includes("from 'fs'"), false);

  const tkUrl = buildTonkeeperVerifyUrl('123456789', 'EQTreasuryExampleAddress');
  assert.equal(
    tkUrl,
    'https://app.tonkeeper.com/transfer/EQTreasuryExampleAddress?amount=100000000&text=verify_123456789'
  );

  const now = Date.now();
  const ref = gameStore.getOrCreateTelegramUser(`ch_ref_${now}`, 'ChanRef');
  const child = gameStore.getOrCreateTelegramUser(`ch_child_${now}`, 'ChanChild', 'en', `ref_${ref.telegramId}`);
  gameStore.markWalletVerified(child.id, 'UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2', `tx_ch_${now}`);

  // Unverified channel claim must throw
  assert.throws(() => gameStore.claimQuest(child.id, 'q_join_channel'));

  const refSpcBefore = ref.spcBalance;
  const award = gameStore.verifyChannelTaskAndAward(child.id, 'q_join_channel');
  assert.equal(award.alreadyClaimed, false);
  assert.equal(award.quest.claimed, true);
  assert.ok(award.spcCredited > 0);
  assert.ok(ref.spcBalance > refSpcBefore, 'Referrer receives 5% commission from verified channel task SPC');

  // Re-verifying is idempotent
  const repeat = gameStore.verifyChannelTaskAndAward(child.id, 'q_join_channel');
  assert.equal(repeat.alreadyClaimed, true);
  assert.equal(repeat.spcCredited, 0);

  const deposits = gameStore.getAdminDeposits();
  assert.ok(deposits.some((d) => d.telegramId === child.telegramId && d.currency === 'TON'));

  const withdrawals = gameStore.getAdminWithdrawals();
  assert.ok(Array.isArray(withdrawals));
});


