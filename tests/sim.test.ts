import assert from 'node:assert/strict';
import test from 'node:test';
import { BattleSimulation, replayBattleDeterministic } from '../packages/shared/battleSim.ts';
import type { BuildingType, DeployCommand } from '../packages/shared/types.ts';

const sampleBuildings: Record<BuildingType, number> = {
  base: 3,
  radar: 2,
  army_camp: 2,
  hospital: 2,
  food_dome: 2,
  housing: 2,
  mines: 2,
  walls: 1,
  turrets: 1,
  shield_gen: 1,
};

const sampleDeploys: DeployCommand[] = [
  { tick: 1, unitType: 'trooper', x: 110, y: 610 },
  { tick: 4, unitType: 'trooper', x: 130, y: 615 },
  { tick: 8, unitType: 'mech', x: 145, y: 605 },
  { tick: 12, unitType: 'tank', x: 165, y: 610 },
  { tick: 16, unitType: 'drone', x: 220, y: 600 },
];

test('BattleSimulation is 100% deterministic for identical seed and deploy commands', () => {
  const input = {
    seed: 987654321,
    defenderBuildings: sampleBuildings,
    availableSquad: { trooper: 10, mech: 2, tank: 1, drone: 1 },
    lootPool: { crystals: 800, food: 600, spc: 0.008 },
  };

  const runA = replayBattleDeterministic(input, sampleDeploys);
  const runB = replayBattleDeterministic(input, sampleDeploys);

  assert.deepEqual(runA, runB);
  assert.ok(runA.durationTicks > 10);
  assert.ok(runA.stats.destructionPercent >= 0 && runA.stats.destructionPercent <= 100);
});

test('City Shield absorbs siege damage before interior buildings take damage, then attackers penetrate city', () => {
  const sim = new BattleSimulation({
    seed: 123456,
    defenderBuildings: sampleBuildings,
    availableSquad: { trooper: 12, mech: 3, tank: 2, drone: 2 },
    lootPool: { crystals: 800, food: 600, spc: 0.008 },
  });

  const initialShield = sim.cityShield;
  assert.ok(initialShield > 0, 'Defender city starts with active outer energy shield');

  // Deploy heavy siege squad in southern zone
  sim.deployUnit('tank', 130, 620);
  sim.deployUnit('tank', 170, 620);
  sim.deployUnit('mech', 150, 620);
  sim.deployUnit('trooper', 110, 620);
  sim.deployUnit('trooper', 190, 620);

  let shieldHitSeen = false;
  let shieldBrokenTick = -1;
  let allBuildingsFullHpBeforeShieldBreak = true;

  for (let i = 0; i < 600 && !sim.finished; i++) {
    const events = sim.step();
    if (events.some((e) => e.type === 'shield_hit')) shieldHitSeen = true;
    if (sim.cityShield > 0) {
      if (sim.buildings.some((b) => b.hp < b.maxHp)) {
        allBuildingsFullHpBeforeShieldBreak = false;
      }
    } else if (shieldBrokenTick === -1) {
      shieldBrokenTick = sim.tick;
    }
  }

  assert.ok(shieldHitSeen, 'Units hit outer city shield first');
  assert.ok(allBuildingsFullHpBeforeShieldBreak, 'Buildings take zero damage while city shield stands');
  assert.ok(shieldBrokenTick > 0, 'Squad destroys the outer city shield');
  assert.ok(
    sim.buildings.some((b) => b.hp < b.maxHp),
    'Once city shield breaks, units penetrate the city and damage buildings'
  );
});

test('Gate turrets spawn from Level 1, fire until gate breaks, and are destroyed along with the gate', () => {
  const groundOnlySim = new BattleSimulation({
    seed: 555111,
    defenderBuildings: { ...sampleBuildings, walls: 0, turrets: 0 },
    availableSquad: { trooper: 10, mech: 2, tank: 2, drone: 0 },
    lootPool: { crystals: 800, food: 600, spc: 0.008 },
  });

  const turretsAtStart = groundOnlySim.buildings.filter((b) => b.isGateTurret);
  assert.equal(turretsAtStart.length, 2, 'Two gate turrets spawn in every city from level 1');
  const startGate = groundOnlySim.buildings.find((b) => b.isWall)!;
  const tWest = turretsAtStart.find((t) => t.id === 't_west')!;
  const tEast = turretsAtStart.find((t) => t.id === 't_east')!;
  assert.ok(tWest.x < startGate.x && tWest.y > startGate.y, 'West turret is outside on the left side of the gate');
  assert.ok(tEast.x > startGate.x && tEast.y > startGate.y, 'East turret is outside on the right side of the gate');

  groundOnlySim.deployUnit('tank', 120, 620);
  groundOnlySim.deployUnit('tank', 150, 620);
  groundOnlySim.deployUnit('trooper', 110, 620);

  let interiorDamagedBeforeGateBroken = false;
  let gateDestroyed = false;
  let gateBreakEventSeen = false;
  let turretsDestroyedWithGate = false;
  let turretFiredLaser = false;

  for (let i = 0; i < 650 && !groundOnlySim.finished; i++) {
    const events = groundOnlySim.step();
    if (events.some((e) => e.type === 'muzzle' && e.kind === 'laser_red')) {
      turretFiredLaser = true;
    }
    if (events.some((e) => e.type === 'building_destroyed' && e.buildingId === 'w_gate')) {
      gateBreakEventSeen = true;
    }
    const gate = groundOnlySim.buildings.find((b) => b.isWall)!;
    if (!gate.destroyed) {
      if (groundOnlySim.buildings.some((b) => !b.isWall && !b.isGateTurret && b.hp < b.maxHp)) {
        interiorDamagedBeforeGateBroken = true;
      }
    } else {
      gateDestroyed = true;
      if (groundOnlySim.buildings.filter((b) => b.isGateTurret).every((t) => t.destroyed)) {
        turretsDestroyedWithGate = true;
      }
    }
  }

  assert.ok(turretFiredLaser, 'Gate turrets fire at attackers while gate stands');
  assert.equal(interiorDamagedBeforeGateBroken, false, 'Ground troops cannot damage interior buildings before destroying the gate');
  assert.ok(gateDestroyed && gateBreakEventSeen, 'Ground troops breach the city gate and emit gate break event');
  assert.ok(turretsDestroyedWithGate, 'Both gate turrets are destroyed automatically along with the gate');
  assert.ok(
    groundOnlySim.buildings.some((b) => !b.isWall && !b.isGateTurret && b.hp < b.maxHp),
    'Ground troops enter city and attack interior buildings after gate destruction'
  );

  // Now verify flying drones ignore the gate once shield is down
  const airSim = new BattleSimulation({
    seed: 777222,
    defenderBuildings: { ...sampleBuildings, turrets: 0 },
    availableSquad: { trooper: 0, mech: 0, tank: 0, drone: 6 },
    lootPool: { crystals: 800, food: 600, spc: 0.008 },
  });
  airSim.cityShield = 0;
  airSim.deployUnit('drone', 220, 620);
  for (let i = 0; i < 120 && !airSim.finished; i++) {
    airSim.step();
  }
  const airGate = airSim.buildings.find((b) => b.isWall)!;
  assert.equal(airGate.hp, airGate.maxHp, 'Aircraft do not waste fire on the gate');
  assert.ok(
    airSim.buildings.some((b) => !b.isWall && !b.isGateTurret && b.hp < b.maxHp),
    'Aircraft fly over the gate and attack interior buildings directly'
  );
});
