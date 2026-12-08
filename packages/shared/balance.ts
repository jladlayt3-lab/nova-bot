import balanceData from '../../config/balance.json';
import type { BuildingType, UnitType } from './types.ts';

export const BALANCE = balanceData;

export interface BuildingLevelSpec {
  level: number;
  crystalCost: number;
  foodCost: number;
  buildTimeSec: number;
  hp: number;
  productionPerHour: number;
  spcPerHour: number;
  storageCap: number;
  troopCap: number;
  defenseDps: number;
  shieldHp: number;
  unlocks: string;
}

export function getBuildingLevelSpec(type: BuildingType, level: number): BuildingLevelSpec {
  const cfg = (BALANCE.buildings as Record<string, any>)[type];
  if (!cfg) {
    throw new Error(`Unknown building type: ${type}`);
  }
  const lvl = Math.max(1, Math.min(cfg.maxLevel ?? 30, level));
  const crystalCost = Math.round(cfg.baseCrystalCost * Math.pow(cfg.costGrowth, lvl - 1));
  const foodCost = Math.round(cfg.baseFoodCost * Math.pow(cfg.costGrowth, lvl - 1));
  const buildTimeSec = Math.round(cfg.baseTimeSec * Math.pow(cfg.timeGrowth, lvl - 1));
  const hp = Math.round(cfg.baseHp * Math.pow(cfg.hpGrowth, lvl - 1));

  const productionPerHour = cfg.baseProdPerHour
    ? Math.round(cfg.baseProdPerHour * Math.pow(cfg.prodGrowth, lvl - 1))
    : 0;
  const spcPerHour = cfg.baseSpcPerHour
    ? Number((cfg.baseSpcPerHour * Math.pow(cfg.spcGrowth, lvl - 1)).toFixed(6))
    : 0;
  const storageCap = cfg.baseStorage
    ? Math.round(cfg.baseStorage * Math.pow(cfg.storageGrowth, lvl - 1))
    : 0;
  const troopCap =
    type === 'base'
      ? cfg.baseTroopCap + (lvl - 1) * cfg.troopCapPerLevel
      : type === 'housing'
        ? cfg.baseCap + (lvl - 1) * cfg.capPerLevel
        : 0;
  const defenseDps = cfg.baseDefenseDps
    ? Math.round(cfg.baseDefenseDps * Math.pow(cfg.dpsGrowth, lvl - 1))
    : 0;
  const shieldHp = cfg.baseShieldHp
    ? Math.round(cfg.baseShieldHp * Math.pow(cfg.shieldGrowth, lvl - 1))
    : 0;

  let unlocks = `Tier ${lvl} Chassis`;
  if (type === 'base') {
    if (lvl === 2) unlocks = 'Unlocks Perimeter Walls';
    else if (lvl === 4) unlocks = 'Unlocks City Energy Shield Generator';
    else unlocks = `+${cfg.troopCapPerLevel} Base Cap & +18% HP`;
  } else if (type === 'army_camp') {
    if (lvl === 1) unlocks = 'Unlocks Trooper Squads';
    else if (lvl === 8) unlocks = 'Unlocks Heavy Mech';
    else if (lvl === 15) unlocks = 'Unlocks Siege Tank';
    else if (lvl === 22) unlocks = 'Unlocks Recon Drone';
    else unlocks = `+${Math.round((cfg.dpsGrowth - 1) * 100)}% Camp Turret DPS`;
  } else if (type === 'mines') {
    unlocks = `${productionPerHour}/hr Crystals · ${spcPerHour.toFixed(5)} SPC/hr`;
  } else if (type === 'food_dome') {
    unlocks = `${productionPerHour}/hr Food · ${storageCap} Cap`;
  } else if (type === 'housing') {
    unlocks = `+${cfg.capPerLevel} Troop Capacity`;
  } else if (type === 'hospital') {
    const healPct = Math.min(85, cfg.healRatePercent + (lvl - 1) * cfg.healPerLevel);
    unlocks = `${healPct.toFixed(0)}% Post-Raid Troop Recovery`;
  } else if (type === 'radar') {
    const targets = cfg.targetsBase + Math.floor((lvl - 1) / 5) * cfg.targetsPer5Levels;
    unlocks = `Scans ${targets} Targets · Raid Alerts`;
  } else if (type === 'shield_gen') {
    unlocks = `${shieldHp} Base Energy Shield HP`;
  }

  return {
    level: lvl,
    crystalCost,
    foodCost,
    buildTimeSec,
    hp,
    productionPerHour,
    spcPerHour,
    storageCap,
    troopCap,
    defenseDps,
    shieldHp,
    unlocks,
  };
}

export function getUnitSpec(unitType: UnitType) {
  return (BALANCE.units as Record<string, any>)[unitType];
}

export function getTroopCapacity(baseLevel: number, housingLevel: number): number {
  const baseSpec = getBuildingLevelSpec('base', baseLevel);
  const housingSpec = getBuildingLevelSpec('housing', housingLevel);
  return baseSpec.troopCap + housingSpec.troopCap;
}

export function calculatePlayerPower(
  buildings: Array<{ type: BuildingType; level: number; unlocked: boolean }>,
  units: Record<UnitType, number>
): number {
  let power = 0;
  for (const b of buildings) {
    if (!b.unlocked) continue;
    power += b.level * 1200 + (b.type === 'base' ? b.level * 1500 : 0);
  }
  for (const [u, count] of Object.entries(units)) {
    const spec = (BALANCE.units as Record<string, any>)[u];
    if (spec && count > 0) {
      power += count * spec.power;
    }
  }
  return Math.round(power);
}

export function getLeagueForTrophies(trophies: number) {
  let current = BALANCE.leagues[0];
  for (const l of BALANCE.leagues) {
    if (trophies >= l.minTrophies) current = l;
  }
  return current;
}
