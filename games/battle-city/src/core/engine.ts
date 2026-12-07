import {
  ABILITY_CONFIG,
  AP_BONUS_DAMAGE,
  AP_BONUS_PENETRATION,
  AP_SPEED_MULTIPLIER,
  ARENA_SIZE,
  BULLET_RADIUS,
  calculateHitDamage,
  CORNER_ASSIST_PX,
  EAGLE_GRID_X,
  EAGLE_GRID_Y,
  EAGLE_MAX_HP,
  ENEMY_SPAWN_INTERVAL,
  getEffectiveStats,
  getZoneArmor,
  GRID_SIZE,
  HALF_TILE,
  MAX_ACTIVE_ENEMIES,
  PLAYER_RESPAWN_DELAY,
  POWERUP_TTL,
  SHIELD_DURATION,
  SHOVEL_DURATION,
  SMOKE_RADIUS,
  STEEL_BREAK_PENETRATION,
  TANK_CLASSES,
  TANK_SIZE,
  TEMP_WALL_HP,
} from './balance';
import { LEVELS, parseLevelGrid } from './levels';
import type {
  AllyTactic,
  ArmorZone,
  Bullet,
  Direction,
  GameMode,
  GameState,
  PlayerInput,
  PowerUpType,
  Tank,
  TankClassId,
  TileType,
} from './types';

const PLAYER_SPAWN_X = 8 * HALF_TILE;
const PLAYER_SPAWN_Y = 24 * HALF_TILE;
const PLAYER2_SPAWN_X = 16 * HALF_TILE;
const PLAYER2_SPAWN_Y = 24 * HALF_TILE;

const ENEMY_SPAWN_SLOTS: [number, number][] = [
  [0 * HALF_TILE, 0 * HALF_TILE],
  [12 * HALF_TILE, 0 * HALF_TILE],
  [24 * HALF_TILE, 0 * HALF_TILE],
];

const EAGLE_FORT_COORDS: [number, number][] = [
  [11, 23],
  [12, 23],
  [13, 23],
  [14, 23],
  [11, 24],
  [14, 24],
  [11, 25],
  [14, 25],
];

export function oppositeDir(dir: Direction): Direction {
  switch (dir) {
    case 'up':
      return 'down';
    case 'down':
      return 'up';
    case 'left':
      return 'right';
    case 'right':
      return 'left';
  }
}

export function dirVector(dir: Direction): { dx: number; dy: number } {
  switch (dir) {
    case 'up':
      return { dx: 0, dy: -1 };
    case 'down':
      return { dx: 0, dy: 1 };
    case 'left':
      return { dx: -1, dy: 0 };
    case 'right':
      return { dx: 1, dy: 0 };
  }
}

export function resolveHitZone(bulletDir: Direction, targetDir: Direction): ArmorZone {
  if (bulletDir === oppositeDir(targetDir)) return 'front';
  if (bulletDir === targetDir) return 'rear';
  return 'side';
}

function allocId(state: GameState, prefix: string): string {
  const id = `${prefix}_${state.nextEntityId}`;
  state.nextEntityId += 1;
  return id;
}

function createTank(
  state: GameState,
  team: 'player' | 'enemy',
  tankClass: TankClassId,
  x: number,
  y: number,
  dir: Direction,
  isBonusCarrier = false,
  playerSlot?: 1 | 2,
): Tank {
  const spec = TANK_CLASSES[tankClass];
  return {
    id: allocId(state, team === 'player' ? `p${playerSlot ?? 1}` : 'enemy'),
    team,
    playerSlot,
    tankClass,
    x,
    y,
    dir,
    hp: spec.maxHp,
    maxHp: spec.maxHp,
    stars: 0,
    reloadTimer: 0,
    shieldTimer: team === 'player' ? 3.0 : 0,
    apLoaded: false,
    cooldowns: { smoke: 0, wall: 0, ap: 0 },
    isMoving: false,
    isBonusCarrier,
    aiTimer: 0.6 + Math.random() * 1.2,
    aiShootTimer: 0.9 + Math.random() * 1.1,
    iceSlideTimer: 0,
  };
}

export function createGameState(
  levelIndex = 0,
  selectedClass: TankClassId = 'medium',
  carryScore = 0,
  carryLives = 3,
  mode: GameMode = 'solo',
  allyTactic: AllyTactic = 'defend',
  carryP2Lives = 3,
): GameState {
  const safeIndex = Math.max(0, Math.min(LEVELS.length - 1, levelIndex));
  const level = LEVELS[safeIndex];
  const p2Class: TankClassId = selectedClass === 'light' ? 'medium' : selectedClass === 'heavy' ? 'medium' : 'light';
  const state: GameState = {
    levelIndex: safeIndex,
    levelName: level.name,
    mode,
    allyTactic,
    allyCallout: mode === 'aelita' ? 'Прикрываю правый фланг!' : '',
    allyCalloutTimer: mode === 'aelita' ? 3.2 : 0,
    status: 'playing',
    time: 0,
    score: carryScore,
    playerLives: carryLives,
    p2Lives: mode === 'solo' ? 0 : carryP2Lives,
    selectedClass,
    p2Class,
    grid: parseLevelGrid(level.rows),
    tempWalls: [],
    eagleHp: EAGLE_MAX_HP,
    eagleMaxHp: EAGLE_MAX_HP,
    eagleArmorTimer: 0,
    tanks: [],
    bullets: [],
    smokeClouds: [],
    powerUps: [],
    enemyQueue: [...level.enemies],
    spawnTimer: 0.4,
    spawnSlotIndex: 0,
    respawnTimer: 0,
    p2RespawnTimer: 0,
    events: [],
    nextEntityId: 1,
  };

  state.tanks.push(
    createTank(state, 'player', selectedClass, PLAYER_SPAWN_X, PLAYER_SPAWN_Y, 'up', false, 1),
  );
  if (mode !== 'solo') {
    state.tanks.push(
      createTank(state, 'player', p2Class, PLAYER2_SPAWN_X, PLAYER2_SPAWN_Y, 'up', false, 2),
    );
  }
  return state;
}

function rectsOverlap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): boolean {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function isTileSolidForTank(tile: TileType): boolean {
  return tile === 'brick' || tile === 'steel' || tile === 'water';
}

function hasTempWallAt(state: GameState, gx: number, gy: number): boolean {
  return state.tempWalls.some((w) => w.gx === gx && w.gy === gy);
}

function isEagleGridCell(gx: number, gy: number): boolean {
  return (
    gx >= EAGLE_GRID_X &&
    gx < EAGLE_GRID_X + 2 &&
    gy >= EAGLE_GRID_Y &&
    gy < EAGLE_GRID_Y + 2
  );
}

function canTankOccupy(state: GameState, tankId: string, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x + TANK_SIZE > ARENA_SIZE || y + TANK_SIZE > ARENA_SIZE) {
    return false;
  }

  const minGx = Math.floor(x / HALF_TILE);
  const maxGx = Math.floor((x + TANK_SIZE - 0.01) / HALF_TILE);
  const minGy = Math.floor(y / HALF_TILE);
  const maxGy = Math.floor((y + TANK_SIZE - 0.01) / HALF_TILE);

  for (let gy = minGy; gy <= maxGy; gy += 1) {
    for (let gx = minGx; gx <= maxGx; gx += 1) {
      if (gx < 0 || gx >= GRID_SIZE || gy < 0 || gy >= GRID_SIZE) return false;
      if (isEagleGridCell(gx, gy) && state.eagleHp > 0) return false;
      if (isTileSolidForTank(state.grid[gy][gx])) return false;
      if (hasTempWallAt(state, gx, gy)) return false;
    }
  }

  for (const other of state.tanks) {
    if (other.id === tankId) continue;
    if (rectsOverlap(x, y, TANK_SIZE, TANK_SIZE, other.x, other.y, TANK_SIZE, TANK_SIZE)) {
      return false;
    }
  }

  return true;
}

function isTankOnIce(state: GameState, tank: Tank): boolean {
  const cx = Math.floor((tank.x + TANK_SIZE / 2) / HALF_TILE);
  const cy = Math.floor((tank.y + TANK_SIZE / 2) / HALF_TILE);
  if (cx < 0 || cx >= GRID_SIZE || cy < 0 || cy >= GRID_SIZE) return false;
  return state.grid[cy][cx] === 'ice';
}

function isTankConcealed(state: GameState, tank: Tank): boolean {
  const cx = tank.x + TANK_SIZE / 2;
  const cy = tank.y + TANK_SIZE / 2;
  const gx = Math.floor(cx / HALF_TILE);
  const gy = Math.floor(cy / HALF_TILE);
  if (gx >= 0 && gx < GRID_SIZE && gy >= 0 && gy < GRID_SIZE) {
    if (state.grid[gy][gx] === 'bush') return true;
  }
  return state.smokeClouds.some((s) => Math.hypot(cx - s.x, cy - s.y) <= s.radius);
}

/**
 * Moves tank along desired direction with Battle City corner-assist snapping
 * so tanks smoothly enter 16px corridors without snagging on 1-4px corners.
 */
function moveTank(state: GameState, tank: Tank, dir: Direction, dt: number): boolean {
  const stats = getEffectiveStats(tank.tankClass, tank.stars);
  const step = stats.speed * dt;
  const prevDir = tank.dir;
  tank.dir = dir;

  // Smoothly align towards 8px half-tile lane when turning 90 degrees
  if (prevDir !== dir) {
    const isHorizontalNow = dir === 'left' || dir === 'right';
    if (isHorizontalNow) {
      const snappedY = Math.round(tank.y / HALF_TILE) * HALF_TILE;
      const diff = snappedY - tank.y;
      if (Math.abs(diff) <= CORNER_ASSIST_PX) {
        const nudge = Math.sign(diff) * Math.min(Math.abs(diff), Math.max(step * 1.5, 1));
        if (canTankOccupy(state, tank.id, tank.x, tank.y + nudge)) {
          tank.y += nudge;
        }
      }
    } else {
      const snappedX = Math.round(tank.x / HALF_TILE) * HALF_TILE;
      const diff = snappedX - tank.x;
      if (Math.abs(diff) <= CORNER_ASSIST_PX) {
        const nudge = Math.sign(diff) * Math.min(Math.abs(diff), Math.max(step * 1.5, 1));
        if (canTankOccupy(state, tank.id, tank.x + nudge, tank.y)) {
          tank.x += nudge;
        }
      }
    }
  }

  const { dx, dy } = dirVector(dir);
  const nextX = Math.max(0, Math.min(ARENA_SIZE - TANK_SIZE, tank.x + dx * step));
  const nextY = Math.max(0, Math.min(ARENA_SIZE - TANK_SIZE, tank.y + dy * step));

  if (canTankOccupy(state, tank.id, nextX, nextY)) {
    const moved = Math.abs(nextX - tank.x) > 0.001 || Math.abs(nextY - tank.y) > 0.001;
    tank.x = nextX;
    tank.y = nextY;
    return moved;
  }

  // Smooth corner assist: glide perpendicular towards open corridor without teleporting
  const glideStep = Math.max(step * 0.9, 0.75);
  for (const sign of [-1, 1]) {
    for (let probe = 1; probe <= CORNER_ASSIST_PX; probe += 1) {
      const probeX = dx !== 0 ? nextX : tank.x + sign * probe;
      const probeY = dy !== 0 ? nextY : tank.y + sign * probe;
      if (canTankOccupy(state, tank.id, probeX, probeY)) {
        const slideX = dx !== 0 ? tank.x : tank.x + sign * Math.min(glideStep, probe);
        const slideY = dy !== 0 ? tank.y : tank.y + sign * Math.min(glideStep, probe);
        if (canTankOccupy(state, tank.id, slideX, slideY)) {
          tank.x = slideX;
          tank.y = slideY;
          return true;
        }
      }
    }
  }

  return false;
}

function tryFire(state: GameState, tank: Tank): boolean {
  if (tank.reloadTimer > 0) return false;
  const stats = getEffectiveStats(tank.tankClass, tank.stars);
  const activeOwned = state.bullets.filter((b) => b.ownerId === tank.id).length;
  if (activeOwned >= stats.maxBullets) return false;

  const { dx, dy } = dirVector(tank.dir);
  const cx = tank.x + TANK_SIZE / 2 + dx * (TANK_SIZE / 2 + 1);
  const cy = tank.y + TANK_SIZE / 2 + dy * (TANK_SIZE / 2 + 1);

  const isAp = tank.apLoaded;
  tank.apLoaded = false;
  tank.reloadTimer = stats.reloadTime;

  state.bullets.push({
    id: allocId(state, 'bullet'),
    ownerId: tank.id,
    team: tank.team,
    x: cx,
    y: cy,
    dir: tank.dir,
    speed: stats.bulletSpeed * (isAp ? AP_SPEED_MULTIPLIER : 1),
    damage: stats.damage + (isAp ? AP_BONUS_DAMAGE : 0),
    penetration: stats.penetration + (isAp ? AP_BONUS_PENETRATION : 0),
    isAp,
  });

  state.events.push({ type: 'shoot', x: cx, y: cy, isAp });
  return true;
}

function activateAbilities(state: GameState, player: Tank, input: PlayerInput): void {
  if (input.useSmoke && player.cooldowns.smoke <= 0) {
    player.cooldowns.smoke = ABILITY_CONFIG.smoke.cooldown;
    const cx = player.x + TANK_SIZE / 2;
    const cy = player.y + TANK_SIZE / 2;
    state.smokeClouds.push({
      id: allocId(state, 'smoke'),
      x: cx,
      y: cy,
      radius: SMOKE_RADIUS,
      ttl: ABILITY_CONFIG.smoke.duration,
    });
    state.events.push({ type: 'ability', x: cx, y: cy, ability: 'smoke' });
  }

  if (input.useWall && player.cooldowns.wall <= 0) {
    const placed = tryPlaceTempWall(state, player);
    if (placed) {
      player.cooldowns.wall = ABILITY_CONFIG.wall.cooldown;
      state.events.push({
        type: 'ability',
        x: player.x + TANK_SIZE / 2,
        y: player.y + TANK_SIZE / 2,
        ability: 'wall',
      });
    }
  }

  if (input.useAp && player.cooldowns.ap <= 0 && !player.apLoaded) {
    player.cooldowns.ap = ABILITY_CONFIG.ap.cooldown;
    player.apLoaded = true;
    state.events.push({
      type: 'ability',
      x: player.x + TANK_SIZE / 2,
      y: player.y + TANK_SIZE / 2,
      ability: 'ap',
    });
  }
}

function tryPlaceTempWall(state: GameState, player: Tank): boolean {
  const baseGx = Math.round(player.x / HALF_TILE);
  const baseGy = Math.round(player.y / HALF_TILE);

  let cells: [number, number][];
  switch (player.dir) {
    case 'up': {
      const gy = Math.floor(player.y / HALF_TILE) - 1;
      cells = [
        [baseGx, gy],
        [baseGx + 1, gy],
      ];
      break;
    }
    case 'down': {
      const gy = Math.floor((player.y + TANK_SIZE - 0.01) / HALF_TILE) + 1;
      cells = [
        [baseGx, gy],
        [baseGx + 1, gy],
      ];
      break;
    }
    case 'left': {
      const gx = Math.floor(player.x / HALF_TILE) - 1;
      cells = [
        [gx, baseGy],
        [gx, baseGy + 1],
      ];
      break;
    }
    case 'right': {
      const gx = Math.floor((player.x + TANK_SIZE - 0.01) / HALF_TILE) + 1;
      cells = [
        [gx, baseGy],
        [gx, baseGy + 1],
      ];
      break;
    }
  }

  const validCells = cells.filter(([gx, gy]) => {
    if (gx < 0 || gx >= GRID_SIZE || gy < 0 || gy >= GRID_SIZE) return false;
    if (isEagleGridCell(gx, gy)) return false;
    const tile = state.grid[gy][gx];
    if (tile !== 'empty' && tile !== 'ice' && tile !== 'bush') return false;
    const cellX = gx * HALF_TILE;
    const cellY = gy * HALF_TILE;
    return !state.tanks.some((t) =>
      rectsOverlap(cellX, cellY, HALF_TILE, HALF_TILE, t.x, t.y, TANK_SIZE, TANK_SIZE),
    );
  });

  if (validCells.length === 0) return false;

  // Enforce 1 active tactical wall per player
  state.tempWalls = state.tempWalls.filter((w) => w.ownerId !== player.id);

  for (const [gx, gy] of validCells) {
    state.tempWalls.push({
      gx,
      gy,
      hp: TEMP_WALL_HP,
      ttl: ABILITY_CONFIG.wall.duration,
      ownerId: player.id,
    });
  }
  return true;
}

function setEagleFortTile(state: GameState, tile: 'brick' | 'steel'): void {
  for (const [gx, gy] of EAGLE_FORT_COORDS) {
    if (state.grid[gy][gx] !== 'empty' || tile === 'steel') {
      state.grid[gy][gx] = tile;
    }
  }
}

function spawnPowerUp(state: GameState): void {
  const types: PowerUpType[] = ['star', 'shield', 'repair', 'shovel'];
  const type = types[Math.floor(Math.random() * types.length)];

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const gx = 2 + Math.floor(Math.random() * (GRID_SIZE - 4));
    const gy = 2 + Math.floor(Math.random() * (GRID_SIZE - 6));
    const t0 = state.grid[gy][gx];
    const t1 = state.grid[gy][gx + 1];
    const t2 = state.grid[gy + 1][gx];
    const t3 = state.grid[gy + 1][gx + 1];
    if (
      t0 !== 'water' &&
      t1 !== 'water' &&
      t2 !== 'water' &&
      t3 !== 'water' &&
      !isEagleGridCell(gx, gy)
    ) {
      state.powerUps.push({
        id: allocId(state, 'pu'),
        type,
        x: gx * HALF_TILE,
        y: gy * HALF_TILE,
        ttl: POWERUP_TTL,
      });
      return;
    }
  }
}

function collectPowerUp(state: GameState, player: Tank, type: PowerUpType, x: number, y: number): void {
  switch (type) {
    case 'star':
      if (player.stars < 3) {
        player.stars += 1;
      } else {
        player.hp = Math.min(player.maxHp, player.hp + 25);
      }
      break;
    case 'shield':
      player.shieldTimer = SHIELD_DURATION;
      break;
    case 'repair':
      player.hp = Math.min(player.maxHp, player.hp + 40);
      state.eagleHp = Math.min(state.eagleMaxHp, state.eagleHp + 35);
      break;
    case 'shovel':
      state.eagleArmorTimer = SHOVEL_DURATION;
      setEagleFortTile(state, 'steel');
      break;
  }
  state.score += 500;
  state.events.push({ type: 'powerup', x, y, powerUp: type });
}

function updateEnemySpawns(state: GameState, dt: number): void {
  const activeEnemies = state.tanks.filter((t) => t.team === 'enemy').length;
  if (state.enemyQueue.length === 0 || activeEnemies >= MAX_ACTIVE_ENEMIES) return;

  state.spawnTimer -= dt;
  if (state.spawnTimer > 0) return;

  const [sx, sy] = ENEMY_SPAWN_SLOTS[state.spawnSlotIndex % ENEMY_SPAWN_SLOTS.length];
  state.spawnSlotIndex += 1;

  if (!canTankOccupy(state, '__spawn__', sx, sy)) {
    state.spawnTimer = 0.6;
    return;
  }

  const nextEnemy = state.enemyQueue.shift()!;
  state.tanks.push(
    createTank(state, 'enemy', nextEnemy.tankClass, sx, sy, 'down', nextEnemy.isBonusCarrier),
  );
  state.spawnTimer = ENEMY_SPAWN_INTERVAL;
}

function chooseAiDirection(state: GameState, enemy: Tank, player: Tank | undefined): Direction {
  const dirs: Direction[] = ['up', 'down', 'left', 'right'];
  const valid = dirs.filter((d) => {
    const { dx, dy } = dirVector(d);
    return canTankOccupy(state, enemy.id, enemy.x + dx * 2, enemy.y + dy * 2);
  });

  if (valid.length === 0) return dirs[Math.floor(Math.random() * dirs.length)];

  // Bias towards player (if visible) or Eagle at bottom center
  const targetX =
    player && !isTankConcealed(state, player) && Math.random() < 0.5
      ? player.x
      : EAGLE_GRID_X * HALF_TILE;
  const targetY =
    player && !isTankConcealed(state, player) && Math.random() < 0.5
      ? player.y
      : EAGLE_GRID_Y * HALF_TILE;

  if (Math.random() < 0.65) {
    const preferred: Direction[] = [];
    if (Math.abs(targetX - enemy.x) > Math.abs(targetY - enemy.y)) {
      preferred.push(targetX > enemy.x ? 'right' : 'left');
      preferred.push(targetY > enemy.y ? 'down' : 'up');
    } else {
      preferred.push(targetY > enemy.y ? 'down' : 'up');
      preferred.push(targetX > enemy.x ? 'right' : 'left');
    }
    for (const p of preferred) {
      if (valid.includes(p)) return p;
    }
  }

  return valid[Math.floor(Math.random() * valid.length)];
}

function updateEnemiesAi(state: GameState, dt: number): void {
  const players = state.tanks.filter((t) => t.team === 'player');

  for (const enemy of state.tanks) {
    if (enemy.team !== 'enemy') continue;

    enemy.aiTimer -= dt;
    enemy.aiShootTimer -= dt;

    const moved = moveTank(state, enemy, enemy.dir, dt);
    enemy.isMoving = moved;

    if (!moved || enemy.aiTimer <= 0) {
      let nearestPlayer: Tank | undefined;
      let bestDist = Infinity;
      for (const p of players) {
        const d = Math.hypot(p.x - enemy.x, p.y - enemy.y);
        if (d < bestDist) {
          bestDist = d;
          nearestPlayer = p;
        }
      }
      enemy.dir = chooseAiDirection(state, enemy, nearestPlayer);
      enemy.aiTimer = 0.7 + Math.random() * 1.3;
    }

    if (enemy.aiShootTimer <= 0) {
      tryFire(state, enemy);
      enemy.aiShootTimer = 0.8 + Math.random() * 1.4;
    }
  }
}

function setAllyCallout(state: GameState, text: string, force = false): void {
  if (state.mode !== 'aelita') return;
  if (!force && state.allyCalloutTimer > 0.3) return;
  state.allyCallout = text;
  state.allyCalloutTimer = 2.6;
}

function isEagleFortCell(gx: number, gy: number): boolean {
  return EAGLE_FORT_COORDS.some(([fx, fy]) => fx === gx && fy === gy);
}

function wouldShotHitEagleOrFort(state: GameState, tank: Tank, dir: Direction): boolean {
  const { dx, dy } = dirVector(dir);
  let x = tank.x + TANK_SIZE / 2 + dx * (TANK_SIZE / 2 + 1);
  let y = tank.y + TANK_SIZE / 2 + dy * (TANK_SIZE / 2 + 1);
  for (let i = 0; i < 42; i += 1) {
    x += dx * 5;
    y += dy * 5;
    if (x < 0 || y < 0 || x >= ARENA_SIZE || y >= ARENA_SIZE) return false;
    const gx = Math.floor(x / HALF_TILE);
    const gy = Math.floor(y / HALF_TILE);
    if (isEagleGridCell(gx, gy) || isEagleFortCell(gx, gy)) return true;
    const tile = state.grid[gy]?.[gx];
    if (tile === 'steel') return false;
    // Stop checking if an enemy tank is in front of the eagle
    const enemyHit = state.tanks.some(
      (t) =>
        t.team === 'enemy' &&
        x >= t.x - 2 &&
        x <= t.x + TANK_SIZE + 2 &&
        y >= t.y - 2 &&
        y <= t.y + TANK_SIZE + 2,
    );
    if (enemyHit) return false;
  }
  return false;
}

function findLineOfSightDir(state: GameState, tank: Tank, target: Tank): Direction | null {
  const cx = tank.x + TANK_SIZE / 2;
  const cy = tank.y + TANK_SIZE / 2;
  const tx = target.x + TANK_SIZE / 2;
  const ty = target.y + TANK_SIZE / 2;
  const dx = tx - cx;
  const dy = ty - cy;

  let dir: Direction | null = null;
  if (Math.abs(dx) <= 9) {
    dir = dy < 0 ? 'up' : 'down';
  } else if (Math.abs(dy) <= 9) {
    dir = dx < 0 ? 'left' : 'right';
  }
  if (!dir) return null;
  if (wouldShotHitEagleOrFort(state, tank, dir)) return null;

  // Check if steel blocks the shot
  const v = dirVector(dir);
  const dist = Math.max(Math.abs(dx), Math.abs(dy));
  const steps = Math.min(35, Math.ceil(dist / 6));
  for (let i = 1; i < steps; i += 1) {
    const px = cx + v.dx * i * 6;
    const py = cy + v.dy * i * 6;
    const gx = Math.floor(px / HALF_TILE);
    const gy = Math.floor(py / HALF_TILE);
    if (gx < 0 || gx >= GRID_SIZE || gy < 0 || gy >= GRID_SIZE) break;
    if (state.grid[gy][gx] === 'steel') return null;
  }
  return dir;
}

function computeAelitaInput(state: GameState, ally: Tank, dt: number): PlayerInput {
  const input: PlayerInput = {
    moveDir: null,
    fire: false,
    useSmoke: false,
    useWall: false,
    useAp: false,
  };

  const enemies = state.tanks.filter((t) => t.team === 'enemy');
  const eagleX = EAGLE_GRID_X * HALF_TILE;
  const eagleY = EAGLE_GRID_Y * HALF_TILE;

  // 1. Check immediate line of sight to any enemy -> shoot!
  let shotTarget: Tank | null = null;
  let shotDir: Direction | null = null;
  let bestShotDist = Infinity;
  for (const e of enemies) {
    const d = findLineOfSightDir(state, ally, e);
    if (d) {
      const dist = Math.hypot(e.x - ally.x, e.y - ally.y);
      if (dist < bestShotDist) {
        bestShotDist = dist;
        shotDir = d;
        shotTarget = e;
      }
    }
  }

  // Abilities for Aelita
  if (ally.hp < ally.maxHp * 0.45 && ally.cooldowns.smoke <= 0 && enemies.length > 0) {
    input.useSmoke = true;
    setAllyCallout(state, 'Ставлю дымовую завесу!');
  }
  if (shotTarget && shotTarget.tankClass === 'heavy' && ally.cooldowns.ap <= 0 && !ally.apLoaded) {
    input.useAp = true;
    setAllyCallout(state, 'Заряжаю бронебойный!');
  }

  // 2. Pick target point: urgent eagle threat > nearby powerup > tactic target
  const urgentEnemy = enemies
    .filter((e) => e.y >= 124)
    .sort((a, b) => Math.hypot(a.x - eagleX, a.y - eagleY) - Math.hypot(b.x - eagleX, b.y - eagleY))[0];

  const nearbyPowerUp = !urgentEnemy
    ? state.powerUps
        .filter((p) => Math.hypot(p.x - ally.x, p.y - ally.y) <= 92)
        .sort((a, b) => Math.hypot(a.x - ally.x, a.y - ally.y) - Math.hypot(b.x - ally.x, b.y - ally.y))[0]
    : undefined;

  let goalX = 16 * HALF_TILE;
  let goalY = 20 * HALF_TILE;

  if (urgentEnemy) {
    goalX = urgentEnemy.x;
    goalY = Math.max(0, urgentEnemy.y - 4);
    setAllyCallout(state, 'Перехватываю прорыв у базы!');
  } else if (nearbyPowerUp) {
    goalX = nearbyPowerUp.x;
    goalY = nearbyPowerUp.y;
    setAllyCallout(state, 'Забираю бонус!');
  } else if (state.allyTactic === 'defend') {
    const closeThreat = enemies
      .filter((e) => e.y >= 88)
      .sort((a, b) => Math.hypot(a.x - ally.x, a.y - ally.y) - Math.hypot(b.x - ally.x, b.y - ally.y))[0];
    if (closeThreat) {
      goalX = closeThreat.x;
      goalY = Math.min(184, closeThreat.y + 12);
    } else {
      // Gentle patrol near the base perimeter
      const phase = Math.floor(state.time / 4.5) % 3;
      goalX = phase === 0 ? 16 * HALF_TILE : phase === 1 ? 8 * HALF_TILE : 12 * HALF_TILE;
      goalY = phase === 2 ? 19 * HALF_TILE : 21 * HALF_TILE;
    }
  } else {
    // Attack mode: hunt closest enemy (prefer bonus carriers)
    const target = [...enemies].sort((a, b) => {
      const da = Math.hypot(a.x - ally.x, a.y - ally.y) - (a.isBonusCarrier ? 28 : 0);
      const db = Math.hypot(b.x - ally.x, b.y - ally.y) - (b.isBonusCarrier ? 28 : 0);
      return da - db;
    })[0];
    if (target) {
      goalX = target.x;
      goalY = target.y;
    }
  }

  // If we have a clear shot, turn toward enemy & fire
  if (shotDir && shotTarget) {
    input.moveDir = bestShotDist > 42 ? shotDir : null;
    if (ally.dir !== shotDir) {
      input.moveDir = shotDir;
    }
    input.fire = true;
    // Place tactical wall if urgent enemy is very close and we face away from eagle
    if (
      urgentEnemy &&
      bestShotDist < 48 &&
      ally.cooldowns.wall <= 0 &&
      ally.dir === 'up' &&
      ally.y > 140
    ) {
      input.useWall = true;
      setAllyCallout(state, 'Ставлю щит-стену!');
    }
    return input;
  }

  // Navigate toward goal
  ally.aiTimer -= dt;
  const dx = goalX - ally.x;
  const dy = goalY - ally.y;
  const distToGoal = Math.hypot(dx, dy);

  if (distToGoal > 6) {
    const preferred: Direction[] =
      Math.abs(dx) > Math.abs(dy)
        ? [dx > 0 ? 'right' : 'left', dy > 0 ? 'down' : 'up']
        : [dy > 0 ? 'down' : 'up', dx > 0 ? 'right' : 'left'];

    let chosen: Direction | null = null;
    for (const d of preferred) {
      const v = dirVector(d);
      if (canTankOccupy(state, ally.id, ally.x + v.dx * 2.5, ally.y + v.dy * 2.5)) {
        chosen = d;
        break;
      }
    }

    if (!chosen) {
      // Check if primary direction is blocked by breakable brick (not eagle fort!)
      const primary = preferred[0];
      const pv = dirVector(primary);
      const checkGx = Math.floor((ally.x + TANK_SIZE / 2 + pv.dx * 11) / HALF_TILE);
      const checkGy = Math.floor((ally.y + TANK_SIZE / 2 + pv.dy * 11) / HALF_TILE);
      if (
        checkGx >= 0 &&
        checkGx < GRID_SIZE &&
        checkGy >= 0 &&
        checkGy < GRID_SIZE &&
        state.grid[checkGy][checkGx] === 'brick' &&
        !isEagleFortCell(checkGx, checkGy) &&
        !wouldShotHitEagleOrFort(state, ally, primary)
      ) {
        chosen = primary;
        input.fire = true;
      } else {
        const allDirs: Direction[] = ['up', 'left', 'right', 'down'];
        const openDirs = allDirs.filter((d) => {
          const v = dirVector(d);
          return canTankOccupy(state, ally.id, ally.x + v.dx * 2.5, ally.y + v.dy * 2.5);
        });
        if (openDirs.length > 0) {
          if (ally.aiTimer <= 0 || !openDirs.includes(ally.dir)) {
            chosen = openDirs[Math.floor(Math.random() * openDirs.length)];
            ally.aiTimer = 0.45 + Math.random() * 0.45;
          } else {
            chosen = ally.dir;
          }
        }
      }
    }

    input.moveDir = chosen;
  } else if (ally.dir !== 'up' && state.allyTactic === 'defend') {
    input.moveDir = 'up';
  }

  return input;
}

function stepBullets(state: GameState, dt: number): void {
  const survivedBullets: Bullet[] = [];
  const deadBulletIds = new Set<string>();

  for (const b of state.bullets) {
    if (deadBulletIds.has(b.id)) continue;

    const { dx, dy } = dirVector(b.dir);
    const totalDist = b.speed * dt;
    const subSteps = Math.max(1, Math.ceil(totalDist / 3));
    const stepDist = totalDist / subSteps;

    let destroyed = false;

    for (let s = 0; s < subSteps; s += 1) {
      b.x += dx * stepDist;
      b.y += dy * stepDist;

      // Arena bounds
      if (
        b.x - BULLET_RADIUS < 0 ||
        b.y - BULLET_RADIUS < 0 ||
        b.x + BULLET_RADIUS > ARENA_SIZE ||
        b.y + BULLET_RADIUS > ARENA_SIZE
      ) {
        state.events.push({ type: 'steel_hit', x: b.x, y: b.y });
        destroyed = true;
        break;
      }

      // Eagle hit
      const eagleX = EAGLE_GRID_X * HALF_TILE;
      const eagleY = EAGLE_GRID_Y * HALF_TILE;
      if (
        state.eagleHp > 0 &&
        rectsOverlap(
          b.x - BULLET_RADIUS,
          b.y - BULLET_RADIUS,
          BULLET_RADIUS * 2,
          BULLET_RADIUS * 2,
          eagleX,
          eagleY,
          TANK_SIZE,
          TANK_SIZE,
        )
      ) {
        state.eagleHp = Math.max(0, state.eagleHp - b.damage);
        state.events.push({ type: 'eagle_hit', x: b.x, y: b.y, damage: b.damage });
        if (state.eagleHp <= 0) {
          state.status = 'gameover';
          state.events.push({ type: 'gameover', x: eagleX + 8, y: eagleY + 8 });
        }
        destroyed = true;
        break;
      }

      // Bullet vs Tile & TempWall
      const hitTiles = getBulletFrontGridCells(b);
      let hitWall = false;
      for (const [gx, gy] of hitTiles) {
        const tempWall = state.tempWalls.find((w) => w.gx === gx && w.gy === gy);
        if (tempWall) {
          tempWall.hp -= b.isAp ? 2 : 1;
          state.events.push({
            type: 'brick_break',
            x: gx * HALF_TILE + 4,
            y: gy * HALF_TILE + 4,
          });
          hitWall = true;
          continue;
        }

        const tile = state.grid[gy][gx];
        if (tile === 'brick') {
          state.grid[gy][gx] = 'empty';
          state.events.push({
            type: 'brick_break',
            x: gx * HALF_TILE + 4,
            y: gy * HALF_TILE + 4,
          });
          hitWall = true;
        } else if (tile === 'steel') {
          if (b.penetration >= STEEL_BREAK_PENETRATION) {
            state.grid[gy][gx] = 'empty';
            state.events.push({
              type: 'steel_break',
              x: gx * HALF_TILE + 4,
              y: gy * HALF_TILE + 4,
            });
          } else {
            state.events.push({
              type: 'steel_hit',
              x: gx * HALF_TILE + 4,
              y: gy * HALF_TILE + 4,
            });
          }
          hitWall = true;
        }
      }
      state.tempWalls = state.tempWalls.filter((w) => w.hp > 0);

      if (hitWall) {
        destroyed = true;
        break;
      }

      // Bullet vs Tank
      const hitTank = state.tanks.find(
        (t) =>
          t.id !== b.ownerId &&
          t.team !== b.team &&
          rectsOverlap(
            b.x - BULLET_RADIUS,
            b.y - BULLET_RADIUS,
            BULLET_RADIUS * 2,
            BULLET_RADIUS * 2,
            t.x,
            t.y,
            TANK_SIZE,
            TANK_SIZE,
          ),
      );

      if (hitTank) {
        if (hitTank.shieldTimer > 0) {
          state.events.push({ type: 'steel_hit', x: b.x, y: b.y });
        } else {
          const zone = resolveHitZone(b.dir, hitTank.dir);
          const armor = getZoneArmor(hitTank.tankClass, zone);
          const { damage, outcome } = calculateHitDamage(b.penetration, b.damage, armor);
          hitTank.hp -= damage;

          state.events.push({
            type: 'hit',
            x: hitTank.x + TANK_SIZE / 2,
            y: hitTank.y + TANK_SIZE / 2,
            outcome,
            zone,
            damage,
          });

          if (hitTank.hp <= 0) {
            handleTankDestroyed(state, hitTank, b.ownerId);
          }
        }
        destroyed = true;
        break;
      }

      // Bullet vs Bullet
      const opposingBullet = state.bullets.find(
        (other) =>
          other.id !== b.id &&
          !deadBulletIds.has(other.id) &&
          other.team !== b.team &&
          Math.hypot(other.x - b.x, other.y - b.y) <= BULLET_RADIUS * 2.5,
      );

      if (opposingBullet) {
        deadBulletIds.add(opposingBullet.id);
        state.events.push({ type: 'steel_hit', x: b.x, y: b.y });
        destroyed = true;
        break;
      }
    }

    if (!destroyed) {
      survivedBullets.push(b);
    }
  }

  state.bullets = survivedBullets.filter((b) => !deadBulletIds.has(b.id));
}

function getBulletFrontGridCells(b: Bullet): [number, number][] {
  const spread = 2.6;
  const minX = b.x - (b.dir === 'up' || b.dir === 'down' ? spread : BULLET_RADIUS);
  const maxX = b.x + (b.dir === 'up' || b.dir === 'down' ? spread : BULLET_RADIUS);
  const minY = b.y - (b.dir === 'left' || b.dir === 'right' ? spread : BULLET_RADIUS);
  const maxY = b.y + (b.dir === 'left' || b.dir === 'right' ? spread : BULLET_RADIUS);

  const minGx = Math.max(0, Math.floor(minX / HALF_TILE));
  const maxGx = Math.min(GRID_SIZE - 1, Math.floor(maxX / HALF_TILE));
  const minGy = Math.max(0, Math.floor(minY / HALF_TILE));
  const maxGy = Math.min(GRID_SIZE - 1, Math.floor(maxY / HALF_TILE));

  const cells: [number, number][] = [];
  for (let gy = minGy; gy <= maxGy; gy += 1) {
    for (let gx = minGx; gx <= maxGx; gx += 1) {
      cells.push([gx, gy]);
    }
  }
  return cells;
}

function handleTankDestroyed(state: GameState, tank: Tank, killerId?: string): void {
  state.tanks = state.tanks.filter((t) => t.id !== tank.id);
  const cx = tank.x + TANK_SIZE / 2;
  const cy = tank.y + TANK_SIZE / 2;
  state.events.push({ type: 'explosion', x: cx, y: cy });

  if (tank.team === 'enemy') {
    const pts = tank.tankClass === 'heavy' ? 400 : tank.tankClass === 'medium' ? 200 : 100;
    state.score += pts;
    if (tank.isBonusCarrier) {
      spawnPowerUp(state);
    }
    if (state.mode === 'aelita' && killerId && killerId.startsWith('p2_')) {
      const phrases = ['Минус один!', 'Цель снята!', 'Чистое попадание!', 'Есть пробитие!'];
      setAllyCallout(state, phrases[Math.floor(Math.random() * phrases.length)], true);
    }
  } else {
    if (tank.playerSlot === 2) {
      state.p2Lives = Math.max(0, state.p2Lives - 1);
      if (state.p2Lives > 0) {
        state.p2RespawnTimer = PLAYER_RESPAWN_DELAY;
        if (state.mode === 'aelita') {
          setAllyCallout(state, 'Подбили! Перезапускаю броню...', true);
        }
      } else if (state.mode === 'aelita') {
        setAllyCallout(state, 'Танк выведен из строя, держись!', true);
      }
    } else {
      state.playerLives = Math.max(0, state.playerLives - 1);
      if (state.playerLives > 0) {
        state.respawnTimer = PLAYER_RESPAWN_DELAY;
      }
    }

    const anyAlivePlayer = state.tanks.some((t) => t.team === 'player');
    const anyLivesLeft =
      state.mode === 'solo'
        ? state.playerLives > 0
        : state.playerLives > 0 || state.p2Lives > 0;
    if (!anyAlivePlayer && !anyLivesLeft) {
      state.status = 'gameover';
      state.events.push({ type: 'gameover', x: cx, y: cy });
    }
  }
}

function applyPlayerControl(state: GameState, player: Tank, input: PlayerInput, dt: number): void {
  activateAbilities(state, player, input);

  if (input.moveDir) {
    player.isMoving = moveTank(state, player, input.moveDir, dt);
    if (isTankOnIce(state, player)) {
      player.iceSlideTimer = 0.2;
    }
  } else if (player.iceSlideTimer > 0 && isTankOnIce(state, player)) {
    player.iceSlideTimer -= dt;
    player.isMoving = moveTank(state, player, player.dir, dt * 0.65);
  } else {
    player.isMoving = false;
  }

  if (input.fire) {
    tryFire(state, player);
  }

  // Power-up pickup
  const remainingPowerUps = [];
  for (const pu of state.powerUps) {
    if (rectsOverlap(player.x, player.y, TANK_SIZE, TANK_SIZE, pu.x, pu.y, TANK_SIZE, TANK_SIZE)) {
      collectPowerUp(state, player, pu.type, pu.x + 8, pu.y + 8);
    } else {
      remainingPowerUps.push(pu);
    }
  }
  state.powerUps = remainingPowerUps;
}

export function stepGame(
  state: GameState,
  input: PlayerInput,
  rawDt: number,
  p2Input?: PlayerInput | null,
): void {
  state.events = [];
  if (state.status !== 'playing') return;

  const dt = Math.min(rawDt, 0.05);
  state.time += dt;

  if (state.allyCalloutTimer > 0) {
    state.allyCalloutTimer = Math.max(0, state.allyCalloutTimer - dt);
    if (state.allyCalloutTimer === 0) {
      state.allyCallout = '';
    }
  }

  // Timers for clouds, temp walls, shovel, powerups
  state.smokeClouds = state.smokeClouds
    .map((s) => ({ ...s, ttl: s.ttl - dt }))
    .filter((s) => s.ttl > 0);

  state.tempWalls = state.tempWalls
    .map((w) => ({ ...w, ttl: w.ttl - dt }))
    .filter((w) => w.ttl > 0);

  state.powerUps = state.powerUps
    .map((p) => ({ ...p, ttl: p.ttl - dt }))
    .filter((p) => p.ttl > 0);

  if (state.eagleArmorTimer > 0) {
    state.eagleArmorTimer -= dt;
    if (state.eagleArmorTimer <= 0) {
      state.eagleArmorTimer = 0;
      setEagleFortTile(state, 'brick');
    }
  }

  // Update tank cooldowns
  for (const t of state.tanks) {
    t.reloadTimer = Math.max(0, t.reloadTimer - dt);
    t.shieldTimer = Math.max(0, t.shieldTimer - dt);
    t.cooldowns.smoke = Math.max(0, t.cooldowns.smoke - dt);
    t.cooldowns.wall = Math.max(0, t.cooldowns.wall - dt);
    t.cooldowns.ap = Math.max(0, t.cooldowns.ap - dt);
  }

  // Player 1 respawn or control
  let p1 = state.tanks.find((t) => t.team === 'player' && t.playerSlot !== 2);
  if (!p1 && state.playerLives > 0) {
    state.respawnTimer -= dt;
    if (state.respawnTimer <= 0 && canTankOccupy(state, '__respawn_p1__', PLAYER_SPAWN_X, PLAYER_SPAWN_Y)) {
      p1 = createTank(
        state,
        'player',
        state.selectedClass,
        PLAYER_SPAWN_X,
        PLAYER_SPAWN_Y,
        'up',
        false,
        1,
      );
      state.tanks.push(p1);
    }
  }
  if (p1) {
    applyPlayerControl(state, p1, input, dt);
  }

  // Player 2 (Aelita AI or Online Guest Co-op)
  if (state.mode !== 'solo') {
    let p2 = state.tanks.find((t) => t.team === 'player' && t.playerSlot === 2);
    if (!p2 && state.p2Lives > 0) {
      state.p2RespawnTimer -= dt;
      if (state.p2RespawnTimer <= 0 && canTankOccupy(state, '__respawn_p2__', PLAYER2_SPAWN_X, PLAYER2_SPAWN_Y)) {
        p2 = createTank(
          state,
          'player',
          state.p2Class,
          PLAYER2_SPAWN_X,
          PLAYER2_SPAWN_Y,
          'up',
          false,
          2,
        );
        state.tanks.push(p2);
        if (state.mode === 'aelita') {
          setAllyCallout(state, 'Снова в строю!', true);
        }
      }
    }
    if (p2) {
      const effectiveP2Input: PlayerInput =
        state.mode === 'aelita'
          ? computeAelitaInput(state, p2, dt)
          : p2Input ?? { moveDir: null, fire: false, useSmoke: false, useWall: false, useAp: false };
      applyPlayerControl(state, p2, effectiveP2Input, dt);
    }
  }

  updateEnemySpawns(state, dt);
  updateEnemiesAi(state, dt);
  stepBullets(state, dt);

  // Check victory
  const remainingEnemies =
    state.enemyQueue.length + state.tanks.filter((t) => t.team === 'enemy').length;
  if (remainingEnemies === 0 && state.status === 'playing') {
    if (state.levelIndex < LEVELS.length - 1) {
      state.status = 'level_clear';
    } else {
      state.status = 'victory';
    }
    state.events.push({ type: 'victory', x: ARENA_SIZE / 2, y: ARENA_SIZE / 2 });
  }
}
