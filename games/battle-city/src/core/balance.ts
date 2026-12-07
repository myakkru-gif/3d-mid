import type { AbilityId, ArmorZone, HitOutcome, TankClassId, TankClassSpec } from './types';

export const HALF_TILE = 8;
export const GRID_SIZE = 26;
export const ARENA_SIZE = GRID_SIZE * HALF_TILE; // 208 logical pixels
export const TANK_SIZE = 16; // 2x2 half-tiles
export const BULLET_RADIUS = 2;

export const EAGLE_GRID_X = 12;
export const EAGLE_GRID_Y = 24;
export const EAGLE_MAX_HP = 100;

export const STEEL_BREAK_PENETRATION = 4;
export const AP_BONUS_PENETRATION = 3;
export const AP_BONUS_DAMAGE = 15;
export const AP_SPEED_MULTIPLIER = 1.4;

export const MAX_ACTIVE_ENEMIES = 4;
export const ENEMY_SPAWN_INTERVAL = 2.6;
export const PLAYER_RESPAWN_DELAY = 1.2;
export const CORNER_ASSIST_PX = 5;

export const TANK_CLASSES: Record<TankClassId, TankClassSpec> = {
  light: {
    id: 'light',
    name: 'Лёгкий',
    tagline: 'Быстрый фланговик',
    maxHp: 60,
    speed: 68,
    damage: 20,
    reloadTime: 0.55,
    penetration: 1,
    bulletSpeed: 165,
    maxBullets: 1,
    armor: { front: 2, side: 1, rear: 0 },
  },
  medium: {
    id: 'medium',
    name: 'Средний',
    tagline: 'Классический баланс',
    maxHp: 80,
    speed: 52,
    damage: 25,
    reloadTime: 0.8,
    penetration: 2,
    bulletSpeed: 155,
    maxBullets: 1,
    armor: { front: 2, side: 1, rear: 0 },
  },
  heavy: {
    id: 'heavy',
    name: 'Тяжёлый',
    tagline: 'Броня и мощь',
    maxHp: 120,
    speed: 40,
    damage: 35,
    reloadTime: 1.2,
    penetration: 3,
    bulletSpeed: 145,
    maxBullets: 1,
    armor: { front: 3, side: 2, rear: 1 },
  },
};

export const ABILITY_CONFIG: Record<
  AbilityId,
  {
    name: string;
    keyHint: string;
    cooldown: number;
    duration: number;
  }
> = {
  smoke: {
    name: 'Дым',
    keyHint: '1 / Q',
    cooldown: 12,
    duration: 5,
  },
  wall: {
    name: 'Стена',
    keyHint: '2 / E',
    cooldown: 10,
    duration: 12,
  },
  ap: {
    name: 'ББ-снаряд',
    keyHint: '3 / R',
    cooldown: 8,
    duration: 0,
  },
};

export const SMOKE_RADIUS = 14;
export const TEMP_WALL_HP = 2;
export const SHOVEL_DURATION = 12;
export const SHIELD_DURATION = 8;
export const POWERUP_TTL = 16;

export interface EffectiveTankStats {
  speed: number;
  damage: number;
  reloadTime: number;
  penetration: number;
  bulletSpeed: number;
  maxBullets: number;
}

/**
 * Computes effective stats with field star upgrades (0..3):
 * - 1★: faster bullets & +1 simultaneous bullet in flight
 * - 2★: +1 penetration & +5 damage
 * - 3★: +1 penetration (can break steel!) & -15% reload
 */
export function getEffectiveStats(tankClass: TankClassId, stars: number): EffectiveTankStats {
  const base = TANK_CLASSES[tankClass];
  const clampedStars = Math.max(0, Math.min(3, stars));

  return {
    speed: base.speed,
    damage: base.damage + (clampedStars >= 2 ? 5 : 0),
    reloadTime: base.reloadTime * (clampedStars >= 3 ? 0.85 : 1),
    penetration: base.penetration + (clampedStars >= 2 ? 1 : 0) + (clampedStars >= 3 ? 1 : 0),
    bulletSpeed: base.bulletSpeed + (clampedStars >= 1 ? 25 : 0),
    maxBullets: base.maxBullets + (clampedStars >= 1 ? 1 : 0),
  };
}

export function calculateHitDamage(
  penetration: number,
  baseDamage: number,
  zoneArmor: number,
): { damage: number; outcome: HitOutcome } {
  if (penetration > zoneArmor) {
    return {
      damage: Math.round(baseDamage * 1.25),
      outcome: 'crit',
    };
  }
  if (penetration === zoneArmor) {
    return {
      damage: baseDamage,
      outcome: 'penetration',
    };
  }
  return {
    damage: Math.max(1, Math.round(baseDamage * 0.25)),
    outcome: 'ricochet',
  };
}

export function getZoneArmor(tankClass: TankClassId, zone: ArmorZone): number {
  return TANK_CLASSES[tankClass].armor[zone];
}
