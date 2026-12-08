import { getBuildingLevelSpec, getUnitSpec } from './balance.ts';
import type { BuildingType, DeployCommand, UnitType } from './types.ts';

export const BATTLE_TICK_RATE = 20; // 20 Hz deterministic tick
export const BATTLE_TICK_MS = 1000 / BATTLE_TICK_RATE;
export const BATTLE_DURATION_SEC = 120; // 02:00
export const BATTLE_MAX_TICKS = BATTLE_DURATION_SEC * BATTLE_TICK_RATE;

export const ARENA_WIDTH = 420;
export const ARENA_HEIGHT = 740;

// City Energy Shield hovering over the gate lintel (units strike the shield icon at the gate before breaching)
export const CITY_SHIELD_CENTER = { x: 116, y: 488 };
export const CITY_SHIELD_RADIUS = 38;
export const CITY_SHIELD_RADIUS_X = 38;
export const CITY_SHIELD_RADIUS_Y = 34;
export const BRIDGE_WAYPOINT = { x: 116, y: 552 };
export const GATE_WAYPOINT = { x: 120, y: 512 };

export interface SimBuilding {
  id: string;
  type: BuildingType;
  label: string;
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  dps: number;
  range: number;
  aimAngle: number;
  attackCooldownTicks: number;
  cooldownTimer: number;
  isDefense: boolean;
  isWall: boolean;
  isGateTurret: boolean;
  destroyed: boolean;
  burning: boolean;
  hitFlashTicks: number;
  shieldRippleTicks: number;
  lootCrystals: number;
  lootFood: number;
  lootSpc: number;
}

export interface SimUnit {
  id: string;
  type: UnitType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  hp: number;
  maxHp: number;
  dps: number;
  range: number;
  speed: number;
  attackCooldownTicks: number;
  cooldownTimer: number;
  flying: boolean;
  splashRadius: number;
  buildingMultiplier: number;
  priority: 'nearest' | 'defenses';
  targetId: string | null;
  state: 'walk' | 'attack' | 'dead';
  hitFlashTicks: number;
  animFrame: number;
  stompCounter: number;
  passedBridge: boolean;
  passedGate: boolean;
}

export interface SimProjectile {
  id: string;
  fromSide: 'attacker' | 'defender';
  kind: 'laser_cyan' | 'laser_red' | 'shell' | 'rocket' | 'plasma';
  x: number;
  y: number;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  targetId: string;
  progress: number;
  speedPerTick: number;
  damage: number;
  splashRadius: number;
}

export interface SimMineTrap {
  id: string;
  x: number;
  y: number;
  triggered: boolean;
  damage: number;
  radius: number;
}

export interface SimEvent {
  type:
    | 'muzzle'
    | 'impact'
    | 'explosion'
    | 'shield_hit'
    | 'shield_broken'
    | 'building_destroyed'
    | 'base_breached'
    | 'loot'
    | 'damage_number'
    | 'trap'
    | 'stomp';
  x: number;
  y: number;
  angle?: number;
  value?: number;
  crit?: boolean;
  entityId?: string;
  buildingId?: string;
  unitType?: UnitType;
  kind?: string;
}

export interface BattleSimInput {
  seed: number;
  defenderBuildings: Record<BuildingType, number>;
  availableSquad: Record<UnitType, number>;
  lootPool: {
    crystals: number;
    food: number;
    spc: number;
  };
}

// Deterministic Mulberry32 PRNG
export function createPrng(seed: number) {
  let a = seed >>> 0;
  return function next(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Exact pad positions matched pixel-for-pixel to bg_base_map.png & bg_battle_arena.png (420x740)
export const BASE_BUILDING_LAYOUT: Array<{
  id: string;
  type: BuildingType;
  label: string;
  x: number;
  y: number;
  radius: number;
  isDefense?: boolean;
  isWall?: boolean;
  isGateTurret?: boolean;
}> = [
  { id: 'b_base', type: 'base', label: 'THE BASE', x: 318, y: 236, radius: 40 },
  { id: 'b_radar', type: 'radar', label: 'RADAR', x: 200, y: 214, radius: 22 },
  { id: 'b_army_camp', type: 'army_camp', label: 'ARMY CAMP', x: 136, y: 274, radius: 32, isDefense: true },
  { id: 'b_shield', type: 'shield_gen', label: 'SHIELD GEN', x: 74, y: 316, radius: 18 },
  { id: 'b_hospital', type: 'hospital', label: 'HOSPITAL', x: 102, y: 386, radius: 28 },
  { id: 'b_food_dome', type: 'food_dome', label: 'FOOD DOME', x: 362, y: 344, radius: 24 },
  { id: 'b_housing', type: 'housing', label: 'HOUSING', x: 318, y: 418, radius: 32 },
  { id: 'b_mines', type: 'mines', label: 'MINES', x: 243, y: 476, radius: 22 },
  // Fortified gate & twin defense turrets positioned outside the city on both sides of the gate
  { id: 'w_gate', type: 'walls', label: 'GATE', x: 114, y: 516, radius: 24, isWall: true },
  { id: 't_west', type: 'turrets', label: 'TURRET', x: 56, y: 528, radius: 14, isDefense: true, isGateTurret: true },
  { id: 't_east', type: 'turrets', label: 'TURRET', x: 162, y: 576, radius: 14, isDefense: true, isGateTurret: true },
];

export class BattleSimulation {
  public tick = 0;
  public finished = false;
  public retreated = false;
  public rng: () => number;
  public buildings: SimBuilding[] = [];
  public units: SimUnit[] = [];
  public projectiles: SimProjectile[] = [];
  public mines: SimMineTrap[] = [];
  public events: SimEvent[] = [];
  public remainingSquad: Record<UnitType, number>;
  public deployHistory: DeployCommand[] = [];
  public lootEarned = { crystals: 0, food: 0, spc: 0 };
  public baseBreachedAnnounced = false;
  public cityShield = 0;
  public cityMaxShield = 0;
  public cityShieldRippleTicks = 0;
  public cityShieldBrokenAnnounced = false;
  public slowMoTicksRemaining = 0;
  public nextEntityId = 1;
  private lastDeployTick: Record<UnitType, number> = {
    trooper: -100,
    mech: -100,
    tank: -100,
    drone: -100,
  };

  constructor(private input: BattleSimInput) {
    this.rng = createPrng(input.seed);
    this.remainingSquad = { ...input.availableSquad };

    const activeLayouts = BASE_BUILDING_LAYOUT.filter((slot) => {
      const lvl = input.defenderBuildings[slot.type] ?? 0;
      // Fortified gate and twin gate turrets exist in every city from Level 1; shield_gen spawns if unlocked
      if (slot.type === 'shield_gen') {
        return lvl > 0;
      }
      return true;
    });

    const coreBuildings = activeLayouts.filter((s) => !s.isWall && !s.isGateTurret);
    const totalCore = Math.max(1, coreBuildings.length);
    const baseLevel = Math.max(1, input.defenderBuildings.base ?? 1);
    const shieldLevel = input.defenderBuildings.shield_gen ?? 0;
    const shieldBonus = shieldLevel > 0 ? getBuildingLevelSpec('shield_gen', shieldLevel).shieldHp : 0;

    // Gate shield protects the city first before gate or buildings can be attacked
    this.cityMaxShield = 360 + baseLevel * 90 + shieldBonus;
    this.cityShield = this.cityMaxShield;

    for (const slot of activeLayouts) {
      const rawLvl = input.defenderBuildings[slot.type] ?? 0;
      const lvl = Math.max(1, rawLvl);
      const spec = getBuildingLevelSpec(slot.type, lvl);
      const hp = slot.isWall && rawLvl <= 0 ? Math.min(spec.hp, 650) : spec.hp;
      const isCore = !slot.isWall && !slot.isGateTurret;
      const isBase = slot.type === 'base';
      const lootWeight = isBase ? 0.34 : isCore ? 0.66 / Math.max(1, totalCore - 1) : 0;

      const dps = slot.isDefense ? Math.max(18, spec.defenseDps) : 0;
      const range = slot.type === 'turrets' ? 245 : slot.type === 'army_camp' ? 195 : 0;

      this.buildings.push({
        id: slot.id,
        type: slot.type,
        label: slot.label,
        x: slot.x,
        y: slot.y,
        radius: slot.radius,
        hp,
        maxHp: hp,
        shield: 0,
        maxShield: 0,
        dps,
        range,
        aimAngle: slot.id === 't_east' ? Math.PI / 4 : (3 * Math.PI) / 4,
        attackCooldownTicks: slot.type === 'turrets' ? 14 : 18,
        cooldownTimer: Math.floor(this.rng() * 10),
        isDefense: Boolean(slot.isDefense),
        isWall: Boolean(slot.isWall),
        isGateTurret: Boolean(slot.isGateTurret),
        destroyed: false,
        burning: false,
        hitFlashTicks: 0,
        shieldRippleTicks: 0,
        lootCrystals: Math.round(input.lootPool.crystals * lootWeight),
        lootFood: Math.round(input.lootPool.food * lootWeight),
        lootSpc: Number((input.lootPool.spc * lootWeight).toFixed(6)),
      });
    }

    // Place 2 hidden mine traps along the inner approach avenue inside the gate
    this.mines.push(
      { id: 'm1', x: 174, y: 446, triggered: false, damage: 95, radius: 26 },
      { id: 'm2', x: 222, y: 368, triggered: false, damage: 110, radius: 28 }
    );
  }

  public isValidDeployZone(x: number, y: number): boolean {
    return x >= 28 && x <= ARENA_WIDTH - 28 && y >= 590 && y <= ARENA_HEIGHT - 84;
  }

  public canDeploy(unitType: UnitType): { ok: boolean; reason?: string } {
    if (this.finished) return { ok: false, reason: 'Battle finished' };
    if ((this.remainingSquad[unitType] ?? 0) <= 0) return { ok: false, reason: 'No units left' };
    if (this.tick - this.lastDeployTick[unitType] < 4) return { ok: false, reason: 'Cooldown' };
    return { ok: true };
  }

  public deployUnit(unitType: UnitType, rawX: number, rawY: number): boolean {
    const check = this.canDeploy(unitType);
    if (!check.ok) return false;

    const x = Math.max(28, Math.min(ARENA_WIDTH - 28, rawX));
    const y = Math.max(592, Math.min(ARENA_HEIGHT - 84, rawY));

    const spec = getUnitSpec(unitType);
    this.remainingSquad[unitType] -= 1;
    this.lastDeployTick[unitType] = this.tick;
    this.deployHistory.push({ tick: this.tick, unitType, x: Math.round(x), y: Math.round(y) });

    this.units.push({
      id: `u_${this.nextEntityId++}`,
      type: unitType,
      x,
      y,
      vx: 0,
      vy: 0,
      angle: Math.atan2(CITY_SHIELD_CENTER.y - y, CITY_SHIELD_CENTER.x - x),
      hp: spec.hp,
      maxHp: spec.hp,
      dps: spec.dps,
      range: spec.range,
      speed: spec.speed,
      attackCooldownTicks: Math.max(4, Math.round(spec.attackCooldownMs / BATTLE_TICK_MS)),
      cooldownTimer: 0,
      flying: spec.flying,
      splashRadius: spec.splashRadius,
      buildingMultiplier: spec.buildingMultiplier,
      priority: spec.priority,
      targetId: null,
      state: 'walk',
      hitFlashTicks: 0,
      animFrame: 0,
      stompCounter: 0,
      passedBridge: true, // Open land outside the city (no river/bridge bottleneck)
      passedGate: spec.flying,
    });
    return true;
  }

  public retreat() {
    this.retreated = true;
    this.finished = true;
  }

  private getShieldContactPoint(ux: number, uy: number): { x: number; y: number; distToSurface: number } {
    const dx = ux - CITY_SHIELD_CENTER.x;
    const dy = uy - CITY_SHIELD_CENTER.y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    return {
      x: CITY_SHIELD_CENTER.x,
      y: CITY_SHIELD_CENTER.y,
      distToSurface: Math.max(0, dist - CITY_SHIELD_RADIUS),
    };
  }

  public step(): SimEvent[] {
    this.events = [];
    if (this.finished) return this.events;

    this.tick += 1;
    if (this.slowMoTicksRemaining > 0) {
      this.slowMoTicksRemaining -= 1;
    }
    if (this.cityShieldRippleTicks > 0) {
      this.cityShieldRippleTicks -= 1;
    }

    // 1. Update building flashes & ripples
    for (const b of this.buildings) {
      if (b.hitFlashTicks > 0) b.hitFlashTicks -= 1;
      if (b.shieldRippleTicks > 0) b.shieldRippleTicks -= 1;
    }

    // 2. Unit AI & movement
    for (const u of this.units) {
      if (u.state === 'dead') continue;
      if (u.hitFlashTicks > 0) u.hitFlashTicks -= 1;
      if (u.cooldownTimer > 0) u.cooldownTimer -= 1;
      u.animFrame += 1;

      // PHASE 1: City Shield active at the gate -> units march across desert land and strike the gate shield icon
      if (this.cityShield > 0) {
        u.targetId = '__CITY_SHIELD__';
        const hit = this.getShieldContactPoint(u.x, u.y);
        u.angle = Math.atan2(hit.y - u.y, hit.x - u.x);

        if (hit.distToSurface <= u.range * 0.85) {
          u.state = 'attack';
          u.vx = 0;
          u.vy = 0;
          if (u.cooldownTimer <= 0) {
            u.cooldownTimer = u.attackCooldownTicks;
            this.fireAtShield(u, hit.x, hit.y);
          }
        } else {
          u.state = 'walk';
          const stepDist = u.speed / BATTLE_TICK_RATE;
          const approachX = hit.x;
          const approachY = Math.max(hit.y + 54, 540);
          const mdx = approachX - u.x;
          const mdy = approachY - u.y;
          const mdist = Math.max(1, Math.hypot(mdx, mdy));
          u.vx = (mdx / mdist) * stepDist;
          u.vy = (mdy / mdist) * stepDist;
          u.x += u.vx;
          u.y += u.vy;
          u.angle = Math.atan2(mdy, mdx);
        }
        continue;
      }

      // PHASE 2: City Shield destroyed
      // Ground units (trooper/mech/tank) destroy the gate -> cross into city; aircraft (drone) fly directly over wall
      const target = this.pickTarget(u);
      if (!target) {
        u.vx = 0;
        u.vy = 0;
        continue;
      }
      u.targetId = target.id;

      if (!u.flying && !u.passedGate && target && !target.isWall) {
        if (Math.hypot(u.x - GATE_WAYPOINT.x, u.y - GATE_WAYPOINT.y) <= 22 || u.y < 498) {
          u.passedGate = true;
        }
      }

      const needsGateEntry = !u.flying && !u.passedGate && !target.isWall;

      const dx = target.x - u.x;
      const dy = target.y - u.y;
      const dist = Math.hypot(dx, dy);
      const effectiveDist = Math.max(0, dist - target.radius);
      const attackRange = !u.flying && target.isWall ? Math.min(u.range, 88) : u.range;

      if (!needsGateEntry && effectiveDist <= attackRange) {
        u.state = 'attack';
        u.vx = 0;
        u.vy = 0;
        u.angle = Math.atan2(dy, dx);
        if (u.cooldownTimer <= 0) {
          u.cooldownTimer = u.attackCooldownTicks;
          this.fireUnitWeapon(u, target);
        }
      } else {
        u.state = 'walk';
        const stepDist = u.speed / BATTLE_TICK_RATE;
        const moveTargetX = needsGateEntry ? GATE_WAYPOINT.x : target.x;
        const moveTargetY = needsGateEntry ? GATE_WAYPOINT.y : target.y;

        const mdx = moveTargetX - u.x;
        const mdy = moveTargetY - u.y;
        const mdist = Math.max(1, Math.hypot(mdx, mdy));
        u.vx = (mdx / mdist) * stepDist;
        u.vy = (mdy / mdist) * stepDist;
        u.x += u.vx;
        u.y += u.vy;
        u.angle = Math.atan2(mdy, mdx);

        // Trigger mine traps for ground units inside the courtyard
        if (!u.flying) {
          for (const mine of this.mines) {
            if (!mine.triggered && Math.hypot(u.x - mine.x, u.y - mine.y) <= mine.radius) {
              mine.triggered = true;
              this.events.push({ type: 'trap', x: mine.x, y: mine.y });
              this.events.push({ type: 'explosion', x: mine.x, y: mine.y, value: 1.2 });
              for (const other of this.units) {
                if (other.state !== 'dead' && !other.flying && Math.hypot(other.x - mine.x, other.y - mine.y) <= 44) {
                  this.damageUnit(other, mine.damage);
                }
              }
            }
          }
        }
      }
    }

    // 3. Defense building targeting & firing (continuously updates aimAngle!)
    for (const b of this.buildings) {
      if (b.destroyed || !b.isDefense || b.dps <= 0) continue;
      if (b.cooldownTimer > 0) b.cooldownTimer -= 1;

      let bestUnit: SimUnit | null = null;
      let bestDist = Infinity;
      for (const u of this.units) {
        if (u.state === 'dead') continue;
        const d = Math.hypot(u.x - b.x, u.y - b.y);
        if (d <= b.range && d < bestDist) {
          bestDist = d;
          bestUnit = u;
        }
      }

      if (bestUnit) {
        b.aimAngle = Math.atan2(bestUnit.y - b.y, bestUnit.x - b.x);
        if (b.cooldownTimer <= 0) {
          b.cooldownTimer = b.attackCooldownTicks;
          const dmg = Math.round((b.dps * b.attackCooldownTicks) / BATTLE_TICK_RATE);
          const muzzleX = b.x + Math.cos(b.aimAngle) * 14;
          const muzzleY = b.y + Math.sin(b.aimAngle) * 14 - 6;
          this.events.push({
            type: 'muzzle',
            x: muzzleX,
            y: muzzleY,
            angle: b.aimAngle,
            entityId: b.id,
            kind: 'laser_red',
          });
          this.projectiles.push({
            id: `p_${this.nextEntityId++}`,
            fromSide: 'defender',
            kind: 'laser_red',
            x: muzzleX,
            y: muzzleY,
            startX: muzzleX,
            startY: muzzleY,
            targetX: bestUnit.x,
            targetY: bestUnit.y,
            targetId: bestUnit.id,
            progress: 0,
            speedPerTick: 0.36,
            damage: dmg,
            splashRadius: 0,
          });
        }
      }
    }

    // 4. Advance projectiles
    const activeProjectiles: SimProjectile[] = [];
    for (const p of this.projectiles) {
      p.progress += p.speedPerTick;
      if (p.progress >= 1) {
        this.resolveProjectileImpact(p);
      } else {
        p.x = p.startX + (p.targetX - p.startX) * p.progress;
        p.y = p.startY + (p.targetY - p.startY) * p.progress;
        activeProjectiles.push(p);
      }
    }
    this.projectiles = activeProjectiles;

    // 5. Check victory / defeat / timeout conditions
    const coreRemaining = this.buildings.some((b) => !b.isWall && !b.isGateTurret && !b.destroyed);
    const totalLeftToDeploy =
      this.remainingSquad.trooper +
      this.remainingSquad.mech +
      this.remainingSquad.tank +
      this.remainingSquad.drone;
    const aliveUnits = this.units.some((u) => u.state !== 'dead');

    if (!coreRemaining) {
      this.finished = true;
    } else if (!aliveUnits && totalLeftToDeploy === 0) {
      this.finished = true;
    } else if (this.tick >= BATTLE_MAX_TICKS) {
      this.finished = true;
    }

    return this.events;
  }

  private pickTarget(unit: SimUnit): SimBuilding | null {
    const alive = this.buildings.filter((b) => !b.destroyed);
    const coreAlive = alive.filter((b) => !b.isWall && !b.isGateTurret);
    if (coreAlive.length === 0) return null;

    // Ground units (trooper/mech/tank) must destroy the fortified gate first; aircraft (drone) fly directly over the wall
    if (!unit.flying && !unit.passedGate) {
      const gate = alive.find((b) => b.isWall);
      if (gate) {
        return gate;
      }
    }

    let pool = coreAlive;
    if (unit.priority === 'defenses') {
      const defs = coreAlive.filter((b) => b.isDefense);
      if (defs.length > 0) pool = defs;
    }

    let chosen: SimBuilding | null = null;
    let minD = Infinity;
    for (const b of pool) {
      const d = Math.hypot(b.x - unit.x, b.y - unit.y) - b.radius;
      if (d < minD) {
        minD = d;
        chosen = b;
      }
    }
    return chosen;
  }

  private getProjectileKindAndMuzzle(u: SimUnit): { kind: SimProjectile['kind']; muzzleDist: number } {
    if (u.type === 'trooper') return { kind: 'laser_cyan', muzzleDist: 14 };
    if (u.type === 'mech') return { kind: 'plasma', muzzleDist: 17 };
    if (u.type === 'tank') return { kind: 'shell', muzzleDist: 21 };
    return { kind: 'rocket', muzzleDist: 15 };
  }

  private fireAtShield(u: SimUnit, hitX: number, hitY: number) {
    const baseDmg = Math.round(((u.dps * u.attackCooldownTicks) / BATTLE_TICK_RATE) * u.buildingMultiplier);
    const { kind, muzzleDist } = this.getProjectileKindAndMuzzle(u);
    const muzzleX = u.x + Math.cos(u.angle) * muzzleDist;
    const muzzleY = u.y + Math.sin(u.angle) * muzzleDist - (u.flying ? 12 : 4);

    this.events.push({
      type: 'muzzle',
      x: muzzleX,
      y: muzzleY,
      angle: u.angle,
      entityId: u.id,
      unitType: u.type,
      kind,
    });
    if (u.type === 'mech') {
      u.stompCounter += 1;
      if (u.stompCounter % 3 === 0) this.events.push({ type: 'stomp', x: u.x, y: u.y });
    }

    this.projectiles.push({
      id: `p_${this.nextEntityId++}`,
      fromSide: 'attacker',
      kind,
      x: muzzleX,
      y: muzzleY,
      startX: muzzleX,
      startY: muzzleY,
      targetX: hitX + (this.rng() - 0.5) * 10,
      targetY: hitY + (this.rng() - 0.5) * 10,
      targetId: '__CITY_SHIELD__',
      progress: 0,
      speedPerTick: u.type === 'tank' ? 0.28 : u.type === 'drone' ? 0.34 : 0.44,
      damage: baseDmg,
      splashRadius: u.splashRadius,
    });
  }

  private fireUnitWeapon(u: SimUnit, target: SimBuilding) {
    const baseDmg = Math.round(((u.dps * u.attackCooldownTicks) / BATTLE_TICK_RATE) * u.buildingMultiplier);
    const { kind, muzzleDist } = this.getProjectileKindAndMuzzle(u);
    const muzzleX = u.x + Math.cos(u.angle) * muzzleDist;
    const muzzleY = u.y + Math.sin(u.angle) * muzzleDist - (u.flying ? 12 : 4);

    this.events.push({
      type: 'muzzle',
      x: muzzleX,
      y: muzzleY,
      angle: u.angle,
      entityId: u.id,
      unitType: u.type,
      kind,
    });
    if (u.type === 'mech') {
      u.stompCounter += 1;
      if (u.stompCounter % 3 === 0) {
        this.events.push({ type: 'stomp', x: u.x, y: u.y });
      }
    }

    this.projectiles.push({
      id: `p_${this.nextEntityId++}`,
      fromSide: 'attacker',
      kind,
      x: muzzleX,
      y: muzzleY,
      startX: muzzleX,
      startY: muzzleY,
      targetX: target.x + (this.rng() - 0.5) * 10,
      targetY: target.y + (this.rng() - 0.5) * 10,
      targetId: target.id,
      progress: 0,
      speedPerTick: u.type === 'tank' ? 0.26 : u.type === 'drone' ? 0.32 : 0.42,
      damage: baseDmg,
      splashRadius: u.splashRadius,
    });
  }

  private resolveProjectileImpact(p: SimProjectile) {
    if (p.fromSide === 'attacker') {
      if (p.targetId === '__CITY_SHIELD__') {
        if (this.cityShield > 0) {
          const isCrit = this.rng() < 0.14;
          const dmg = isCrit ? Math.round(p.damage * 1.45) : p.damage;
          const absorbed = Math.min(this.cityShield, dmg);
          this.cityShield -= absorbed;
          this.cityShieldRippleTicks = 8;
          this.events.push({ type: 'shield_hit', x: p.targetX, y: p.targetY });
          this.events.push({
            type: 'damage_number',
            x: p.targetX,
            y: p.targetY - 12,
            value: absorbed,
            crit: isCrit,
          });

          if (this.cityShield <= 0 && !this.cityShieldBrokenAnnounced) {
            this.cityShield = 0;
            this.cityShieldBrokenAnnounced = true;
            this.slowMoTicksRemaining = 12;
            this.events.push({ type: 'explosion', x: p.targetX, y: p.targetY, value: 1.9 });
            this.events.push({ type: 'shield_broken', x: CITY_SHIELD_CENTER.x, y: CITY_SHIELD_CENTER.y });
          }
        }
        return;
      }

      const target = this.buildings.find((b) => b.id === p.targetId && !b.destroyed);
      if (!target) return;

      const isCrit = this.rng() < 0.14;
      const dmg = isCrit ? Math.round(p.damage * 1.45) : p.damage;
      this.applyBuildingDamage(target, dmg, isCrit, p.targetX, p.targetY);

      if (p.splashRadius > 0) {
        for (const other of this.buildings) {
          if (other.id !== target.id && !other.destroyed) {
            const d = Math.hypot(other.x - p.targetX, other.y - p.targetY);
            if (d <= p.splashRadius + other.radius) {
              this.applyBuildingDamage(other, Math.round(dmg * 0.4), false, other.x, other.y);
            }
          }
        }
      }

      if (p.kind === 'shell' || p.kind === 'rocket') {
        this.events.push({ type: 'explosion', x: p.targetX, y: p.targetY, value: p.kind === 'shell' ? 1.0 : 0.7 });
      } else {
        this.events.push({ type: 'impact', x: p.targetX, y: p.targetY, kind: p.kind });
      }
    } else {
      const unit = this.units.find((u) => u.id === p.targetId && u.state !== 'dead');
      if (unit) {
        this.damageUnit(unit, p.damage);
        this.events.push({ type: 'impact', x: unit.x, y: unit.y, kind: 'laser_red' });
      }
    }
  }

  private applyBuildingDamage(b: SimBuilding, dmg: number, crit: boolean, hitX: number, hitY: number) {
    if (b.destroyed) return;

    b.hp = Math.max(0, b.hp - dmg);
    b.hitFlashTicks = 3;
    if (b.hp < b.maxHp * 0.55) b.burning = true;

    this.events.push({ type: 'damage_number', x: hitX, y: hitY - 14, value: dmg, crit });

    if (b.hp <= 0) {
      b.destroyed = true;
      b.burning = false;
      this.events.push({ type: 'explosion', x: b.x, y: b.y, value: b.type === 'base' ? 2.0 : 1.3 });
      this.events.push({ type: 'building_destroyed', x: b.x, y: b.y, buildingId: b.id });

      if (b.isWall) {
        // Gate turrets are destroyed along with the gate when the gate falls
        for (const gt of this.buildings) {
          if (gt.isGateTurret && !gt.destroyed) {
            gt.hp = 0;
            gt.destroyed = true;
            gt.burning = false;
            this.events.push({ type: 'explosion', x: gt.x, y: gt.y, value: 0.9 });
            this.events.push({ type: 'building_destroyed', x: gt.x, y: gt.y, buildingId: gt.id });
          }
        }
        if (!this.baseBreachedAnnounced) {
          this.baseBreachedAnnounced = true;
          this.events.push({ type: 'base_breached', x: b.x, y: b.y });
        }
      }
      if (b.type === 'base') {
        this.slowMoTicksRemaining = 24;
      }
      if (b.lootCrystals > 0 || b.lootFood > 0 || b.lootSpc > 0) {
        this.lootEarned.crystals += b.lootCrystals;
        this.lootEarned.food += b.lootFood;
        this.lootEarned.spc = Number((this.lootEarned.spc + b.lootSpc).toFixed(6));
        this.events.push({
          type: 'loot',
          x: b.x,
          y: b.y,
          value: b.lootCrystals,
        });
      }
    }
  }

  private damageUnit(u: SimUnit, dmg: number) {
    u.hp = Math.max(0, u.hp - dmg);
    u.hitFlashTicks = 3;
    if (u.hp <= 0) {
      u.state = 'dead';
      this.events.push({ type: 'explosion', x: u.x, y: u.y, value: 0.55 });
    }
  }

  public getProgressStats() {
    const core = this.buildings.filter((b) => !b.isWall && !b.isGateTurret);
    const totalHp = core.reduce((acc, b) => acc + b.maxHp, 0);
    const remHp = core.reduce((acc, b) => acc + b.hp, 0);
    const destroyedCount = core.filter((b) => b.destroyed).length;
    const destructionPercent = totalHp > 0 ? Math.round(((totalHp - remHp) / totalHp) * 100) : 0;
    const baseDestroyed = core.find((b) => b.type === 'base')?.destroyed ?? false;

    let stars = 0;
    if (destructionPercent >= 50) stars += 1;
    if (baseDestroyed) stars += 1;
    if (destroyedCount === core.length) stars += 1;

    const attackerAliveHp = this.units.reduce((acc, u) => acc + Math.max(0, u.hp), 0);
    const attackerTotalHp = Math.max(
      1,
      this.units.reduce((acc, u) => acc + u.maxHp, 0) +
        Object.entries(this.remainingSquad).reduce((acc, [t, c]) => {
          const spec = getUnitSpec(t as UnitType);
          return acc + c * spec.hp;
        }, 0)
    );

    const attackerHpPercent = Math.round((attackerAliveHp / attackerTotalHp) * 100);
    const defenderHpPercent = totalHp > 0 ? Math.round((remHp / totalHp) * 100) : 0;
    const cityShieldPercent =
      this.cityMaxShield > 0 ? Math.max(0, Math.round((this.cityShield / this.cityMaxShield) * 100)) : 0;

    return {
      destructionPercent,
      stars,
      baseDestroyed,
      attackerHpPercent,
      defenderHpPercent,
      cityShield: this.cityShield,
      cityMaxShield: this.cityMaxShield,
      cityShieldPercent,
      lootEarned: { ...this.lootEarned },
      secondsRemaining: Math.max(0, Math.ceil((BATTLE_MAX_TICKS - this.tick) / BATTLE_TICK_RATE)),
    };
  }

  public getLostUnits(): Record<UnitType, number> {
    const lost: Record<UnitType, number> = { trooper: 0, mech: 0, tank: 0, drone: 0 };
    for (const u of this.units) {
      if (u.state === 'dead') lost[u.type] += 1;
    }
    return lost;
  }
}

export function replayBattleDeterministic(
  input: BattleSimInput,
  deploys: DeployCommand[],
  maxTicks = BATTLE_MAX_TICKS
) {
  const sim = new BattleSimulation(input);
  let deployIdx = 0;
  const sorted = [...deploys].sort((a, b) => a.tick - b.tick);

  while (!sim.finished && sim.tick < maxTicks) {
    while (deployIdx < sorted.length && sorted[deployIdx].tick === sim.tick) {
      const cmd = sorted[deployIdx++];
      sim.deployUnit(cmd.unitType, cmd.x, cmd.y);
    }
    sim.step();
  }
  return {
    stats: sim.getProgressStats(),
    lostUnits: sim.getLostUnits(),
    durationTicks: sim.tick,
  };
}
