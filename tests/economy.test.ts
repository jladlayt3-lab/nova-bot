import assert from 'node:assert/strict';
import test from 'node:test';
import { gameStore } from '../apps/api/store.ts';
import { getBuildingLevelSpec } from '../packages/shared/balance.ts';
import { isValidTonAddress } from '../packages/shared/tonUtils.ts';

test('TON address validation accepts valid UQ/EQ addresses and rejects malformed ones', () => {
  assert.equal(isValidTonAddress('UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2'), true);
  assert.equal(isValidTonAddress('bad_address'), false);
  assert.equal(isValidTonAddress(''), false);
});

test('Building level 1-30 curve scales monotonically', () => {
  const l1 = getBuildingLevelSpec('base', 1);
  const l15 = getBuildingLevelSpec('base', 15);
  const l30 = getBuildingLevelSpec('base', 30);
  assert.ok(l1.crystalCost < l15.crystalCost && l15.crystalCost < l30.crystalCost);
  assert.ok(l1.hp < l15.hp && l15.hp < l30.hp);
});

test('Store enforces withdrawal limits and double-entry ledger balance consistency', () => {
  const testTgId = `999${Date.now()}`;
  const u = gameStore.getOrCreateTelegramUser(testTgId, 'TestCmdr');
  const before = u.spcBalance;
  assert.throws(() => gameStore.requestWithdraw(u.id, 'UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2', 0.001));

  const wd = gameStore.requestWithdraw(u.id, 'UQBxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx94K2', 0.02);
  assert.equal(wd.amountSpc, 0.02);
  assert.equal(u.spcBalance, Number((before - 0.02).toFixed(6)));
  assert.equal(u.ledger[0].kind, 'WITHDRAW');
  assert.equal(u.ledger[0].balanceAfter, u.spcBalance);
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
