import { ARENA_SIZE, GRID_SIZE, HALF_TILE, TANK_CLASSES, TANK_SIZE } from './balance';
import type {
  AllyTactic,
  Bullet,
  Direction,
  GameEvent,
  GameMode,
  GameState,
  GameStatus,
  PowerUp,
  PowerUpType,
  SmokeCloud,
  Tank,
  TankClassId,
  TempWallBlock,
  TileType,
} from './types';

const TILE_TO_CHAR: Record<TileType, string> = {
  empty: '.',
  brick: 'b',
  steel: 's',
  water: 'w',
  bush: 'g',
  ice: 'i',
};

const CHAR_TO_TILE: Record<string, TileType> = {
  '.': 'empty',
  b: 'brick',
  s: 'steel',
  w: 'water',
  g: 'bush',
  i: 'ice',
};

const DIR_TO_NUM: Record<Direction, number> = {
  up: 0,
  right: 1,
  down: 2,
  left: 3,
};

const NUM_TO_DIR: Direction[] = ['up', 'right', 'down', 'left'];

const CLS_TO_NUM: Record<TankClassId, number> = {
  light: 0,
  medium: 1,
  heavy: 2,
};

const NUM_TO_CLS: TankClassId[] = ['light', 'medium', 'heavy'];

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

export type CompactTank = [
  string, // 0: id
  0 | 1, // 1: team (0=player, 1=enemy)
  0 | 1 | 2, // 2: playerSlot
  number, // 3: class num
  number, // 4: x
  number, // 5: y
  number, // 6: dir num
  number, // 7: hp
  number, // 8: maxHp
  number, // 9: stars
  number, // 10: shieldTimer
  0 | 1, // 11: apLoaded
  0 | 1, // 12: isMoving
  0 | 1, // 13: isBonusCarrier
  number, // 14: cd.smoke
  number, // 15: cd.wall
  number, // 16: cd.ap
];

export type CompactBullet = [
  string, // 0: id
  string, // 1: ownerId
  0 | 1, // 2: team (0=player, 1=enemy)
  number, // 3: x
  number, // 4: y
  number, // 5: dir num
  number, // 6: speed
  0 | 1, // 7: isAp
];

export type CompactTempWall = [number, number, number, number, string]; // gx, gy, hp, ttl, ownerId
export type CompactSmoke = [string, number, number, number, number]; // id, x, y, radius, ttl
export type CompactPowerUp = [string, PowerUpType, number, number, number]; // id, type, x, y, ttl
export type GridTileDiff = [number, number, string]; // gy, gx, tileChar

export interface CompactNetPayload {
  li: number;
  ln: string;
  md: GameMode;
  at: AllyTactic;
  ac: string;
  st: GameStatus;
  tm: number;
  sc: number;
  l1: number;
  l2: number;
  c1: number;
  c2: number;
  eh: number;
  em: number;
  ea: number;
  tk: CompactTank[];
  bl: CompactBullet[];
  tw: CompactTempWall[];
  sm: CompactSmoke[];
  pu: CompactPowerUp[];
  eq: string;
  ev: GameEvent[];
  g?: string;
  gt?: GridTileDiff[];
}

export interface CoopNetPacket {
  type: 'full' | 'tick';
  seq: number;
  d: CompactNetPayload;
}

export function encodeGridString(grid: TileType[][]): string {
  let out = '';
  for (let gy = 0; gy < GRID_SIZE; gy += 1) {
    const row = grid[gy];
    for (let gx = 0; gx < GRID_SIZE; gx += 1) {
      out += TILE_TO_CHAR[row[gx]] ?? '.';
    }
  }
  return out;
}

export function decodeGridString(str: string): TileType[][] {
  const grid: TileType[][] = [];
  for (let gy = 0; gy < GRID_SIZE; gy += 1) {
    const row: TileType[] = [];
    const base = gy * GRID_SIZE;
    for (let gx = 0; gx < GRID_SIZE; gx += 1) {
      row.push(CHAR_TO_TILE[str[base + gx]] ?? 'empty');
    }
    grid.push(row);
  }
  return grid;
}

function encodeEnemyQueue(queue: { tankClass: TankClassId; isBonusCarrier: boolean }[]): string {
  let out = '';
  for (let i = 0; i < queue.length; i += 1) {
    const q = queue[i];
    const ch = q.tankClass === 'light' ? 'l' : q.tankClass === 'heavy' ? 'h' : 'm';
    out += q.isBonusCarrier ? ch.toUpperCase() : ch;
  }
  return out;
}

function decodeEnemyQueue(str: string): { tankClass: TankClassId; isBonusCarrier: boolean }[] {
  const res: { tankClass: TankClassId; isBonusCarrier: boolean }[] = [];
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    const lower = ch.toLowerCase();
    const tankClass: TankClassId = lower === 'l' ? 'light' : lower === 'h' ? 'heavy' : 'medium';
    res.push({ tankClass, isBonusCarrier: ch !== lower });
  }
  return res;
}

export class CoopHostEncoder {
  private lastGridChars: string[] | null = null;
  private lastLevelIndex = -1;
  private seq = 0;

  public reset(): void {
    this.lastGridChars = null;
    this.lastLevelIndex = -1;
  }

  public encode(state: GameState, events: GameEvent[], forceFull = false): CoopNetPacket {
    this.seq += 1;
    const needFull =
      forceFull || this.lastGridChars === null || this.lastLevelIndex !== state.levelIndex;

    const tk: CompactTank[] = state.tanks.map((t) => [
      t.id,
      t.team === 'enemy' ? 1 : 0,
      t.playerSlot ?? 0,
      CLS_TO_NUM[t.tankClass] ?? 1,
      round2(t.x),
      round2(t.y),
      DIR_TO_NUM[t.dir] ?? 0,
      Math.round(t.hp),
      Math.round(t.maxHp),
      t.stars,
      round2(t.shieldTimer),
      t.apLoaded ? 1 : 0,
      t.isMoving ? 1 : 0,
      t.isBonusCarrier ? 1 : 0,
      round2(t.cooldowns.smoke),
      round2(t.cooldowns.wall),
      round2(t.cooldowns.ap),
    ]);

    const bl: CompactBullet[] = state.bullets.map((b) => [
      b.id,
      b.ownerId,
      b.team === 'enemy' ? 1 : 0,
      round2(b.x),
      round2(b.y),
      DIR_TO_NUM[b.dir] ?? 0,
      Math.round(b.speed),
      b.isAp ? 1 : 0,
    ]);

    const tw: CompactTempWall[] = state.tempWalls.map((w) => [
      w.gx,
      w.gy,
      w.hp,
      round2(w.ttl),
      w.ownerId,
    ]);

    const sm: CompactSmoke[] = state.smokeClouds.map((s) => [
      s.id,
      round2(s.x),
      round2(s.y),
      s.radius,
      round2(s.ttl),
    ]);

    const pu: CompactPowerUp[] = state.powerUps.map((p) => [
      p.id,
      p.type,
      round2(p.x),
      round2(p.y),
      round2(p.ttl),
    ]);

    const payload: CompactNetPayload = {
      li: state.levelIndex,
      ln: state.levelName,
      md: state.mode,
      at: state.allyTactic,
      ac: state.allyCallout,
      st: state.status,
      tm: round3(state.time),
      sc: state.score,
      l1: state.playerLives,
      l2: state.p2Lives,
      c1: CLS_TO_NUM[state.selectedClass] ?? 1,
      c2: CLS_TO_NUM[state.p2Class] ?? 0,
      eh: state.eagleHp,
      em: state.eagleMaxHp,
      ea: round2(state.eagleArmorTimer),
      tk,
      bl,
      tw,
      sm,
      pu,
      eq: encodeEnemyQueue(state.enemyQueue),
      ev: events,
    };

    if (needFull) {
      const gridStr = encodeGridString(state.grid);
      this.lastGridChars = gridStr.split('');
      this.lastLevelIndex = state.levelIndex;
      payload.g = gridStr;
      return { type: 'full', seq: this.seq, d: payload };
    }

    const diffs: GridTileDiff[] = [];
    const prevChars = this.lastGridChars!;
    for (let gy = 0; gy < GRID_SIZE; gy += 1) {
      const row = state.grid[gy];
      const base = gy * GRID_SIZE;
      for (let gx = 0; gx < GRID_SIZE; gx += 1) {
        const ch = TILE_TO_CHAR[row[gx]] ?? '.';
        if (prevChars[base + gx] !== ch) {
          prevChars[base + gx] = ch;
          diffs.push([gy, gx, ch]);
        }
      }
    }
    if (diffs.length > 0) {
      payload.gt = diffs;
    }
    return { type: 'tick', seq: this.seq, d: payload };
  }
}

export function applyNetPacket(
  prev: GameState | null,
  packet: CoopNetPacket,
): { state: GameState | null; events: GameEvent[]; needFull: boolean } {
  const d = packet.d;
  if (!d) return { state: prev, events: [], needFull: prev === null };

  let grid: TileType[][];
  if (packet.type === 'full') {
    if (typeof d.g !== 'string' || d.g.length < GRID_SIZE * GRID_SIZE) {
      return { state: prev, events: [], needFull: true };
    }
    grid = decodeGridString(d.g);
  } else {
    if (!prev || prev.levelIndex !== d.li || !Array.isArray(prev.grid) || prev.grid.length !== GRID_SIZE) {
      return { state: prev, events: [], needFull: true };
    }
    grid = prev.grid;
    if (Array.isArray(d.gt)) {
      for (let i = 0; i < d.gt.length; i += 1) {
        const [gy, gx, ch] = d.gt[i];
        if (gy >= 0 && gy < GRID_SIZE && gx >= 0 && gx < GRID_SIZE) {
          grid[gy][gx] = CHAR_TO_TILE[ch] ?? 'empty';
        }
      }
    }
  }

  const tanks: Tank[] = (d.tk || []).map((t) => ({
    id: t[0],
    team: t[1] === 1 ? 'enemy' : 'player',
    playerSlot: t[2] === 1 ? 1 : t[2] === 2 ? 2 : undefined,
    tankClass: NUM_TO_CLS[t[3]] ?? 'medium',
    x: t[4],
    y: t[5],
    dir: NUM_TO_DIR[t[6]] ?? 'up',
    hp: t[7],
    maxHp: t[8],
    stars: t[9],
    reloadTimer: 0,
    shieldTimer: t[10],
    apLoaded: t[11] === 1,
    isMoving: t[12] === 1,
    isBonusCarrier: t[13] === 1,
    cooldowns: { smoke: t[14], wall: t[15], ap: t[16] },
    aiTimer: 0,
    aiShootTimer: 0,
    iceSlideTimer: 0,
  }));

  const bullets: Bullet[] = (d.bl || []).map((b) => ({
    id: b[0],
    ownerId: b[1],
    team: b[2] === 1 ? 'enemy' : 'player',
    x: b[3],
    y: b[4],
    dir: NUM_TO_DIR[b[5]] ?? 'up',
    speed: b[6],
    damage: 0,
    penetration: 0,
    isAp: b[7] === 1,
  }));

  const tempWalls: TempWallBlock[] = (d.tw || []).map((w) => ({
    gx: w[0],
    gy: w[1],
    hp: w[2],
    ttl: w[3],
    ownerId: w[4],
  }));

  const smokeClouds: SmokeCloud[] = (d.sm || []).map((s) => ({
    id: s[0],
    x: s[1],
    y: s[2],
    radius: s[3],
    ttl: s[4],
  }));

  const powerUps: PowerUp[] = (d.pu || []).map((p) => ({
    id: p[0],
    type: p[1],
    x: p[2],
    y: p[3],
    ttl: p[4],
  }));

  const events = Array.isArray(d.ev) ? d.ev : [];

  const nextState: GameState = {
    levelIndex: d.li,
    levelName: d.ln,
    mode: d.md,
    allyTactic: d.at,
    allyCallout: d.ac,
    allyCalloutTimer: 0,
    status: d.st,
    time: d.tm,
    score: d.sc,
    playerLives: d.l1,
    p2Lives: d.l2,
    selectedClass: NUM_TO_CLS[d.c1] ?? 'medium',
    p2Class: NUM_TO_CLS[d.c2] ?? 'light',
    grid,
    tempWalls,
    eagleHp: d.eh,
    eagleMaxHp: d.em,
    eagleArmorTimer: d.ea,
    tanks,
    bullets,
    smokeClouds,
    powerUps,
    enemyQueue: decodeEnemyQueue(d.eq || ''),
    spawnTimer: 0,
    spawnSlotIndex: 0,
    respawnTimer: 0,
    p2RespawnTimer: 0,
    events,
    nextEntityId: 0,
  };

  return { state: nextState, events, needFull: false };
}

interface SmoothedTank {
  x: number;
  y: number;
  authX: number;
  authY: number;
  authTime: number;
  vx: number;
  vy: number;
}

interface SmoothedBullet {
  x: number;
  y: number;
  authX: number;
  authY: number;
  dx: number;
  dy: number;
  speed: number;
}

function dirDelta(dir: Direction): { dx: number; dy: number } {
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

function overlapsSolidTile(grid: TileType[][], x: number, y: number): boolean {
  const minGx = Math.max(0, Math.floor((x + 0.5) / HALF_TILE));
  const maxGx = Math.min(GRID_SIZE - 1, Math.floor((x + TANK_SIZE - 0.5) / HALF_TILE));
  const minGy = Math.max(0, Math.floor((y + 0.5) / HALF_TILE));
  const maxGy = Math.min(GRID_SIZE - 1, Math.floor((y + TANK_SIZE - 0.5) / HALF_TILE));
  for (let gy = minGy; gy <= maxGy; gy += 1) {
    const row = grid[gy];
    if (!row) continue;
    for (let gx = minGx; gx <= maxGx; gx += 1) {
      const tile = row[gx];
      if (tile === 'brick' || tile === 'steel' || tile === 'water') {
        return true;
      }
    }
  }
  return false;
}

/**
 * 60 FPS visual smoother for 2P Guest:
 * Bridges 30 Hz authoritative snapshots with velocity-aware bounded dead-reckoning
 * and wall-safe exponential interpolation so tanks and bullets glide smoothly at 60 FPS.
 */
export class CoopSmoother {
  private tanks = new Map<string, SmoothedTank>();
  private bullets = new Map<string, SmoothedBullet>();
  private sinceSnapshot = 0;
  private lastLevelIndex = -1;

  public reset(): void {
    this.tanks.clear();
    this.bullets.clear();
    this.sinceSnapshot = 0;
    this.lastLevelIndex = -1;
  }

  public ingestSnapshot(state: GameState): void {
    if (this.lastLevelIndex !== state.levelIndex) {
      this.tanks.clear();
      this.bullets.clear();
      this.lastLevelIndex = state.levelIndex;
    }
    this.sinceSnapshot = 0;

    const aliveTanks = new Set<string>();
    for (let i = 0; i < state.tanks.length; i += 1) {
      const t = state.tanks[i];
      aliveTanks.add(t.id);
      const existing = this.tanks.get(t.id);
      const maxSpd = TANK_CLASSES[t.tankClass].speed * 1.15;
      const { dx, dy } = dirDelta(t.dir);

      if (!existing) {
        this.tanks.set(t.id, {
          x: t.x,
          y: t.y,
          authX: t.x,
          authY: t.y,
          authTime: state.time,
          vx: t.isMoving ? dx * TANK_CLASSES[t.tankClass].speed : 0,
          vy: t.isMoving ? dy * TANK_CLASSES[t.tankClass].speed : 0,
        });
      } else {
        const dt = state.time - existing.authTime;
        const jumpDist = Math.hypot(t.x - existing.x, t.y - existing.y);
        if (jumpDist > 24 || dt < 0) {
          existing.x = t.x;
          existing.y = t.y;
          existing.vx = 0;
          existing.vy = 0;
        } else if (dt >= 0.008 && dt <= 0.25) {
          const obsVx = (t.x - existing.authX) / dt;
          const obsVy = (t.y - existing.authY) / dt;
          existing.vx = Math.max(-maxSpd, Math.min(maxSpd, obsVx));
          existing.vy = Math.max(-maxSpd, Math.min(maxSpd, obsVy));
        } else {
          existing.vx = t.isMoving ? dx * TANK_CLASSES[t.tankClass].speed : 0;
          existing.vy = t.isMoving ? dy * TANK_CLASSES[t.tankClass].speed : 0;
        }
        existing.authX = t.x;
        existing.authY = t.y;
        existing.authTime = state.time;
      }
    }
    for (const id of this.tanks.keys()) {
      if (!aliveTanks.has(id)) this.tanks.delete(id);
    }

    const aliveBullets = new Set<string>();
    for (let i = 0; i < state.bullets.length; i += 1) {
      const b = state.bullets[i];
      aliveBullets.add(b.id);
      const { dx, dy } = dirDelta(b.dir);
      const existing = this.bullets.get(b.id);
      if (!existing) {
        this.bullets.set(b.id, {
          x: b.x,
          y: b.y,
          authX: b.x,
          authY: b.y,
          dx,
          dy,
          speed: b.speed,
        });
      } else {
        if (Math.hypot(b.x - existing.x, b.y - existing.y) > 28) {
          existing.x = b.x;
          existing.y = b.y;
        }
        existing.authX = b.x;
        existing.authY = b.y;
        existing.dx = dx;
        existing.dy = dy;
        existing.speed = b.speed;
      }
    }
    for (const id of this.bullets.keys()) {
      if (!aliveBullets.has(id)) this.bullets.delete(id);
    }
  }

  public advanceAndBuildDisplayState(frameDt: number, state: GameState): GameState {
    if (state.status !== 'playing') {
      return state;
    }

    this.sinceSnapshot = Math.min(this.sinceSnapshot + frameDt, 0.12);
    const tankExtrap = Math.min(this.sinceSnapshot, 0.055);
    const bulletExtrap = Math.min(this.sinceSnapshot, 0.08);
    const tankAlpha = 1 - Math.exp(-24 * frameDt);
    const bulletAlpha = 1 - Math.exp(-30 * frameDt);

    const smoothedTanks: Tank[] = state.tanks.map((t) => {
      const entry = this.tanks.get(t.id);
      if (!entry) return t;
      let tx = Math.max(0, Math.min(ARENA_SIZE - TANK_SIZE, entry.authX + entry.vx * tankExtrap));
      let ty = Math.max(0, Math.min(ARENA_SIZE - TANK_SIZE, entry.authY + entry.vy * tankExtrap));
      if ((tx !== entry.authX || ty !== entry.authY) && overlapsSolidTile(state.grid, tx, ty)) {
        tx = entry.authX;
        ty = entry.authY;
      }
      entry.x += (tx - entry.x) * tankAlpha;
      entry.y += (ty - entry.y) * tankAlpha;
      return { ...t, x: entry.x, y: entry.y };
    });

    const smoothedBullets: Bullet[] = state.bullets.map((b) => {
      const entry = this.bullets.get(b.id);
      if (!entry) return b;
      const predX = entry.x + entry.dx * entry.speed * frameDt;
      const predY = entry.y + entry.dy * entry.speed * frameDt;
      const targetX = Math.max(
        0,
        Math.min(ARENA_SIZE, entry.authX + entry.dx * entry.speed * bulletExtrap),
      );
      const targetY = Math.max(
        0,
        Math.min(ARENA_SIZE, entry.authY + entry.dy * entry.speed * bulletExtrap),
      );
      entry.x = predX + (targetX - predX) * bulletAlpha;
      entry.y = predY + (targetY - predY) * bulletAlpha;
      return { ...b, x: entry.x, y: entry.y };
    });

    return {
      ...state,
      time: state.time + Math.min(this.sinceSnapshot, 0.1),
      tanks: smoothedTanks,
      bullets: smoothedBullets,
    };
  }
}
