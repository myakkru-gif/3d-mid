export type Direction = 'up' | 'down' | 'left' | 'right';

export type TankClassId = 'light' | 'medium' | 'heavy';

export type ArmorZone = 'front' | 'side' | 'rear';

export type HitOutcome = 'crit' | 'penetration' | 'ricochet';

export type AbilityId = 'smoke' | 'wall' | 'ap';

export type PowerUpType = 'star' | 'shield' | 'repair' | 'shovel';

export type GameMode = 'solo' | 'aelita' | 'coop';

export type AllyTactic = 'defend' | 'attack';

/**
 * Tile types in the 26x26 half-tile grid.
 * Each half-tile is 8x8 logical pixels (a full block is 16x16).
 */
export type TileType = 'empty' | 'brick' | 'steel' | 'water' | 'bush' | 'ice';

export interface ArmorProfile {
  front: number;
  side: number;
  rear: number;
}

export interface TankClassSpec {
  id: TankClassId;
  name: string;
  tagline: string;
  maxHp: number;
  speed: number; // logical px/sec
  damage: number;
  reloadTime: number; // seconds
  penetration: number;
  bulletSpeed: number; // logical px/sec
  maxBullets: number;
  armor: ArmorProfile;
}

export interface AbilityCooldowns {
  smoke: number;
  wall: number;
  ap: number;
}

export interface Tank {
  id: string;
  team: 'player' | 'enemy';
  playerSlot?: 1 | 2;
  tankClass: TankClassId;
  x: number; // top-left in logical px
  y: number;
  dir: Direction;
  hp: number;
  maxHp: number;
  stars: number; // 0..3
  reloadTimer: number;
  shieldTimer: number;
  apLoaded: boolean;
  cooldowns: AbilityCooldowns;
  isMoving: boolean;
  isBonusCarrier: boolean; // flashes red/gold in classic Battle City
  aiTimer: number;
  aiShootTimer: number;
  iceSlideTimer: number;
}

export interface Bullet {
  id: string;
  ownerId: string;
  team: 'player' | 'enemy';
  x: number; // center x in logical px
  y: number; // center y in logical px
  dir: Direction;
  speed: number;
  damage: number;
  penetration: number;
  isAp: boolean;
}

export interface SmokeCloud {
  id: string;
  x: number; // center x
  y: number; // center y
  radius: number;
  ttl: number;
}

export interface TempWallBlock {
  gx: number;
  gy: number;
  hp: number;
  ttl: number;
  ownerId: string;
}

export interface PowerUp {
  id: string;
  type: PowerUpType;
  x: number; // top-left of 16x16 pickup
  y: number;
  ttl: number;
}

export interface GameEvent {
  type:
    | 'shoot'
    | 'brick_break'
    | 'steel_hit'
    | 'steel_break'
    | 'hit'
    | 'explosion'
    | 'powerup'
    | 'ability'
    | 'eagle_hit'
    | 'victory'
    | 'gameover';
  x: number;
  y: number;
  outcome?: HitOutcome;
  zone?: ArmorZone;
  damage?: number;
  isAp?: boolean;
  ability?: AbilityId;
  powerUp?: PowerUpType;
}

export interface PlayerInput {
  moveDir: Direction | null;
  fire: boolean;
  useSmoke: boolean;
  useWall: boolean;
  useAp: boolean;
}

export type GameStatus = 'playing' | 'level_clear' | 'victory' | 'gameover';

export interface GameState {
  levelIndex: number;
  levelName: string;
  mode: GameMode;
  allyTactic: AllyTactic;
  allyCallout: string;
  allyCalloutTimer: number;
  status: GameStatus;
  time: number;
  score: number;
  playerLives: number;
  p2Lives: number;
  selectedClass: TankClassId;
  p2Class: TankClassId;
  grid: TileType[][]; // [gy][gx], 26x26
  tempWalls: TempWallBlock[];
  eagleHp: number;
  eagleMaxHp: number;
  eagleArmorTimer: number; // shovel bonus
  tanks: Tank[];
  bullets: Bullet[];
  smokeClouds: SmokeCloud[];
  powerUps: PowerUp[];
  enemyQueue: { tankClass: TankClassId; isBonusCarrier: boolean }[];
  spawnTimer: number;
  spawnSlotIndex: number;
  respawnTimer: number;
  p2RespawnTimer: number;
  events: GameEvent[];
  nextEntityId: number;
}
