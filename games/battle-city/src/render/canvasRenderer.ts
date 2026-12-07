import {
  ARENA_SIZE,
  EAGLE_GRID_X,
  EAGLE_GRID_Y,
  GRID_SIZE,
  HALF_TILE,
  TANK_SIZE,
} from '../core/balance';
import type { Direction, GameEvent, GameState, Tank, TankClassId } from '../core/types';

export const RENDER_SCALE = 3;
export const CANVAS_PX = ARENA_SIZE * RENDER_SCALE; // 624x624

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  ttl: number;
  maxTtl: number;
}

interface Shockwave {
  x: number;
  y: number;
  maxRadius: number;
  color: string;
  ttl: number;
  maxTtl: number;
}

interface FloatingTag {
  x: number;
  y: number;
  text: string;
  color: string;
  ttl: number;
}

export function dirToRadians(dir: Direction): number {
  switch (dir) {
    case 'up':
      return 0;
    case 'right':
      return Math.PI / 2;
    case 'down':
      return Math.PI;
    case 'left':
      return -Math.PI / 2;
  }
}

export function renderTankSprite(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  tankClass: TankClassId,
  team: 'player' | 'enemy',
  angleRad: number,
  time: number,
  isMoving: boolean,
  apLoaded = false,
  isBonusCarrier = false,
  playerSlot?: 1 | 2,
): void {
  let bodyColor = '#eab308';
  let darkColor = '#a16207';
  let highlight = '#fef08a';

  if (team === 'player' && playerSlot === 2) {
    bodyColor = '#38bdf8';
    darkColor = '#0369a1';
    highlight = '#e0f2fe';
  }

  if (team === 'enemy') {
    const flash = isBonusCarrier && Math.floor(time * 8) % 2 === 0;
    if (flash) {
      bodyColor = '#ef4444';
      darkColor = '#991b1b';
      highlight = '#fca5a5';
    } else if (tankClass === 'heavy') {
      bodyColor = '#94a3b8';
      darkColor = '#475569';
      highlight = '#f1f5f9';
    } else if (tankClass === 'light') {
      bodyColor = '#6ee7b7';
      darkColor = '#047857';
      highlight = '#ecfdf5';
    } else {
      bodyColor = '#cbd5e1';
      darkColor = '#64748b';
      highlight = '#ffffff';
    }
  }

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angleRad);

  const trackWidth = tankClass === 'heavy' ? 4 : tankClass === 'light' ? 2.5 : 3;
  const hullInset = tankClass === 'light' ? 3.5 : 2.5;
  const treadShift = isMoving ? (time * 18) % 3 : 0;

  // Tracks
  ctx.fillStyle = darkColor;
  ctx.fillRect(-7.5, -7, trackWidth, 14);
  ctx.fillRect(7.5 - trackWidth, -7, trackWidth, 14);

  // Smooth scrolling treads
  ctx.fillStyle = '#18181b';
  for (let ty = -6.5 + treadShift; ty <= 5.5; ty += 3) {
    ctx.fillRect(-7.5, ty, trackWidth, 1);
    ctx.fillRect(7.5 - trackWidth, ty, trackWidth, 1);
  }

  // Hull
  ctx.fillStyle = bodyColor;
  ctx.fillRect(-7.5 + hullInset, -6, 15 - hullInset * 2, 12);

  // Front glacis plate indicator (shows front armor orientation)
  ctx.fillStyle = highlight;
  ctx.fillRect(-7.5 + hullInset, -6, 15 - hullInset * 2, 2);

  // Heavy side skirt rivets
  if (tankClass === 'heavy') {
    ctx.fillStyle = darkColor;
    ctx.fillRect(-4, -2, 8, 5);
  }

  // Turret & barrel
  ctx.fillStyle = darkColor;
  ctx.fillRect(-3, -3, 6, 6);
  ctx.fillStyle = highlight;
  const barrelW = tankClass === 'heavy' ? 2.6 : tankClass === 'light' ? 1.5 : 1.9;
  ctx.fillRect(-barrelW / 2, -8.5, barrelW, 6.5);

  if (apLoaded) {
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(-1.5, -9, 3, 2);
  }

  ctx.restore();
}

export class ArenaRenderer {
  private particles: Particle[] = [];
  private waves: Shockwave[] = [];
  private tags: FloatingTag[] = [];
  private visualAngles = new Map<string, number>();
  private shakeTimer = 0;
  private shakeStrength = 0;

  public ingestEvents(events: GameEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'shoot':
          this.spawnBurst(ev.x, ev.y, ev.isAp ? '#38bdf8' : '#fef08a', 4, 38, 0.12);
          break;
        case 'brick_break':
          this.spawnBurst(ev.x, ev.y, '#d66530', 7, 48, 0.28);
          break;
        case 'steel_break':
          this.spawnBurst(ev.x, ev.y, '#e2e8f0', 12, 70, 0.36);
          this.waves.push({ x: ev.x, y: ev.y, maxRadius: 10, color: '#93c5fd', ttl: 0.22, maxTtl: 0.22 });
          this.addTag(ev.x, ev.y - 6, 'BREAK!', '#93c5fd');
          break;
        case 'steel_hit':
          this.spawnBurst(ev.x, ev.y, '#ffffff', 5, 60, 0.16);
          break;
        case 'hit':
          if (ev.outcome === 'ricochet') {
            this.spawnBurst(ev.x, ev.y, '#f8fafc', 8, 75, 0.24);
            this.addTag(ev.x, ev.y - 10, `RICOCHET -${ev.damage ?? 0}`, '#cbd5e1');
          } else if (ev.outcome === 'crit') {
            this.spawnBurst(ev.x, ev.y, '#ef4444', 11, 70, 0.3);
            this.waves.push({ x: ev.x, y: ev.y, maxRadius: 11, color: '#fbbf24', ttl: 0.22, maxTtl: 0.22 });
            this.addTag(ev.x, ev.y - 10, `CRIT! -${ev.damage ?? 0}`, '#fbbf24');
          } else {
            this.spawnBurst(ev.x, ev.y, '#f97316', 7, 55, 0.22);
            this.addTag(ev.x, ev.y - 10, `-${ev.damage ?? 0}`, '#fca5a5');
          }
          break;
        case 'explosion':
          this.spawnBurst(ev.x, ev.y, '#f97316', 20, 90, 0.48);
          this.spawnBurst(ev.x, ev.y, '#fef08a', 12, 52, 0.34);
          this.waves.push({ x: ev.x, y: ev.y, maxRadius: 16, color: '#fb923c', ttl: 0.32, maxTtl: 0.32 });
          this.triggerShake(0.16, 1.8);
          break;
        case 'eagle_hit':
          this.spawnBurst(ev.x, ev.y, '#ef4444', 14, 75, 0.36);
          this.waves.push({ x: ev.x, y: ev.y, maxRadius: 18, color: '#ef4444', ttl: 0.35, maxTtl: 0.35 });
          this.addTag(ev.x, ev.y - 12, `BASE -${ev.damage ?? 0}`, '#f87171');
          this.triggerShake(0.22, 2.5);
          break;
        case 'powerup':
          this.waves.push({ x: ev.x, y: ev.y, maxRadius: 14, color: '#fde047', ttl: 0.28, maxTtl: 0.28 });
          this.addTag(ev.x, ev.y - 8, (ev.powerUp ?? 'BONUS').toUpperCase(), '#fde047');
          break;
        case 'ability':
          if (ev.ability === 'ap') {
            this.addTag(ev.x, ev.y - 10, 'AP READY', '#38bdf8');
          }
          break;
      }
    }
  }

  private triggerShake(duration: number, strength: number): void {
    this.shakeTimer = Math.max(this.shakeTimer, duration);
    this.shakeStrength = Math.max(this.shakeStrength, strength);
  }

  public updateFx(dt: number, state?: GameState): void {
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      if (this.shakeTimer === 0) this.shakeStrength = 0;
    }

    // Smooth visual rotation interpolation for tanks
    if (state) {
      const aliveIds = new Set<string>();
      const turnSpeed = 22;
      for (const tank of state.tanks) {
        aliveIds.add(tank.id);
        const target = dirToRadians(tank.dir);
        const current = this.visualAngles.get(tank.id);
        if (current === undefined) {
          this.visualAngles.set(tank.id, target);
        } else {
          let diff = target - current;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const maxStep = turnSpeed * dt;
          if (Math.abs(diff) <= maxStep) {
            this.visualAngles.set(tank.id, target);
          } else {
            this.visualAngles.set(tank.id, current + Math.sign(diff) * maxStep);
          }
        }
      }
      for (const id of this.visualAngles.keys()) {
        if (!aliveIds.has(id)) this.visualAngles.delete(id);
      }
    }

    this.particles = this.particles
      .map((p) => ({
        ...p,
        x: p.x + p.vx * dt,
        y: p.y + p.vy * dt,
        vx: p.vx * 0.94,
        vy: p.vy * 0.94,
        ttl: p.ttl - dt,
      }))
      .filter((p) => p.ttl > 0);

    this.waves = this.waves
      .map((w) => ({ ...w, ttl: w.ttl - dt }))
      .filter((w) => w.ttl > 0);

    this.tags = this.tags
      .map((t) => ({
        ...t,
        y: t.y - 14 * dt,
        ttl: t.ttl - dt,
      }))
      .filter((t) => t.ttl > 0);
  }

  private spawnBurst(
    x: number,
    y: number,
    color: string,
    count: number,
    speed: number,
    ttl: number,
  ): void {
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = speed * (0.4 + Math.random() * 0.7);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        color,
        size: 1.5 + Math.random() * 1.5,
        ttl,
        maxTtl: ttl,
      });
    }
  }

  private addTag(x: number, y: number, text: string, color: string): void {
    this.tags.push({ x, y, text, color, ttl: 0.85 });
  }

  public render(ctx: CanvasRenderingContext2D, state: GameState): void {
    ctx.save();
    ctx.imageSmoothingEnabled = false;

    const shakeX = this.shakeTimer > 0 ? (Math.random() * 2 - 1) * this.shakeStrength : 0;
    const shakeY = this.shakeTimer > 0 ? (Math.random() * 2 - 1) * this.shakeStrength : 0;
    ctx.setTransform(
      RENDER_SCALE,
      0,
      0,
      RENDER_SCALE,
      shakeX * RENDER_SCALE,
      shakeY * RENDER_SCALE,
    );

    ctx.fillStyle = '#09090b';
    ctx.fillRect(-4, -4, ARENA_SIZE + 8, ARENA_SIZE + 8);

    // Ground & solid tiles (everything except bush)
    for (let gy = 0; gy < GRID_SIZE; gy += 1) {
      for (let gx = 0; gx < GRID_SIZE; gx += 1) {
        const tile = state.grid[gy][gx];
        if (tile === 'empty' || tile === 'bush') continue;
        this.drawTile(ctx, gx * HALF_TILE, gy * HALF_TILE, tile, state.time);
      }
    }

    // Tactical temporary walls
    for (const w of state.tempWalls) {
      this.drawTempWall(ctx, w.gx * HALF_TILE, w.gy * HALF_TILE, w.hp, w.ttl);
    }

    // Eagle base
    this.drawEagle(ctx, state);

    // Tanks
    for (const tank of state.tanks) {
      const angle = this.visualAngles.get(tank.id) ?? dirToRadians(tank.dir);
      this.drawTank(ctx, tank, angle, state.time, state.mode);
    }

    // Bullets with subtle tracer
    for (const b of state.bullets) {
      if (b.isAp) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
        ctx.beginPath();
        ctx.arc(b.x, b.y, 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = b.isAp ? '#38bdf8' : '#f8fafc';
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.isAp ? 2.3 : 1.7, 0, Math.PI * 2);
      ctx.fill();
      if (b.isAp) {
        ctx.fillStyle = '#facc15';
        ctx.fillRect(b.x - 0.9, b.y - 0.9, 1.8, 1.8);
      }
    }

    // Bushes (above tanks for ambush stealth)
    for (let gy = 0; gy < GRID_SIZE; gy += 1) {
      for (let gx = 0; gx < GRID_SIZE; gx += 1) {
        if (state.grid[gy][gx] === 'bush') {
          this.drawBush(ctx, gx * HALF_TILE, gy * HALF_TILE);
        }
      }
    }

    // Smoke clouds with soft drift
    for (const s of state.smokeClouds) {
      const pulse = 1 + Math.sin(state.time * 4 + s.x) * 0.04;
      const alpha = Math.min(0.82, s.ttl * 0.35 + 0.25);
      ctx.fillStyle = `rgba(203, 213, 225, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(148, 163, 184, ${(alpha * 0.72).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(s.x - 3.5, s.y - 2.5, s.radius * 0.68 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }

    // Power-ups
    for (const pu of state.powerUps) {
      const blink = Math.floor(state.time * 6) % 2 === 0;
      if (pu.ttl < 3 && !blink) continue;
      this.drawPowerUp(ctx, pu.x, pu.y, pu.type, state.time);
    }

    // Shockwaves
    for (const w of this.waves) {
      const progress = 1 - w.ttl / w.maxTtl;
      ctx.globalAlpha = Math.max(0, 1 - progress);
      ctx.strokeStyle = w.color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(w.x, w.y, 2 + w.maxRadius * progress, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Particles
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, p.ttl / p.maxTtl);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;

    // Floating combat feedback tags
    ctx.font = 'bold 5.5px monospace';
    ctx.textAlign = 'center';
    for (const tag of this.tags) {
      ctx.globalAlpha = Math.min(1, tag.ttl * 1.6);
      ctx.fillStyle = '#000000';
      ctx.fillText(tag.text, tag.x + 0.5, tag.y + 0.5);
      ctx.fillStyle = tag.color;
      ctx.fillText(tag.text, tag.x, tag.y);
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  private drawTile(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    tile: string,
    time: number,
  ): void {
    switch (tile) {
      case 'brick': {
        ctx.fillStyle = '#a8381b';
        ctx.fillRect(px, py, HALF_TILE, HALF_TILE);
        ctx.fillStyle = '#d96236';
        ctx.fillRect(px, py + 0.5, 3.5, 3);
        ctx.fillRect(px + 4.5, py + 0.5, 3.5, 3);
        ctx.fillRect(px + 2, py + 4.5, 4, 3);
        ctx.fillStyle = '#4a1b0d';
        ctx.fillRect(px, py + 3.5, HALF_TILE, 1);
        ctx.fillRect(px + 3.5, py, 1, 4);
        ctx.fillRect(px + 1, py + 4, 1, 4);
        break;
      }
      case 'steel': {
        ctx.fillStyle = '#8b95a5';
        ctx.fillRect(px, py, HALF_TILE, HALF_TILE);
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(px, py, HALF_TILE, 1);
        ctx.fillRect(px, py, 1, HALF_TILE);
        ctx.fillStyle = '#475569';
        ctx.fillRect(px, py + HALF_TILE - 1, HALF_TILE, 1);
        ctx.fillRect(px + HALF_TILE - 1, py, 1, HALF_TILE);
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(px + 2, py + 2, 4, 4);
        break;
      }
      case 'water': {
        const shift = (time * 6) % 6;
        ctx.fillStyle = '#1d4ed8';
        ctx.fillRect(px, py, HALF_TILE, HALF_TILE);
        ctx.fillStyle = '#60a5fa';
        ctx.fillRect(px + ((1 + shift) % 5), py + 2, 3, 1);
        ctx.fillRect(px + ((4 + shift) % 5), py + 5, 3, 1);
        break;
      }
      case 'ice': {
        ctx.fillStyle = '#bae6fd';
        ctx.fillRect(px, py, HALF_TILE, HALF_TILE);
        ctx.fillStyle = '#e0f2fe';
        ctx.fillRect(px + 1, py + 1, 2, 2);
        ctx.fillRect(px + 5, py + 4, 2, 2);
        break;
      }
    }
  }

  private drawBush(ctx: CanvasRenderingContext2D, px: number, py: number): void {
    ctx.fillStyle = 'rgba(22, 101, 52, 0.85)';
    ctx.fillRect(px, py, HALF_TILE, HALF_TILE);
    ctx.fillStyle = '#4ade80';
    ctx.fillRect(px + 1, py + 1, 2, 2);
    ctx.fillRect(px + 4, py + 2, 3, 2);
    ctx.fillRect(px + 2, py + 5, 3, 2);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(px + 5, py + 5, 2, 2);
  }

  private drawTempWall(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    hp: number,
    ttl: number,
  ): void {
    if (ttl < 2.5 && Math.floor(ttl * 6) % 2 === 0) return;
    ctx.fillStyle = hp >= 2 ? '#b45309' : '#78350f';
    ctx.fillRect(px, py, HALF_TILE, HALF_TILE);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 0.8;
    ctx.strokeRect(px + 0.5, py + 0.5, HALF_TILE - 1, HALF_TILE - 1);
  }

  private drawEagle(ctx: CanvasRenderingContext2D, state: GameState): void {
    const x = EAGLE_GRID_X * HALF_TILE;
    const y = EAGLE_GRID_Y * HALF_TILE;

    if (state.eagleHp <= 0) {
      ctx.fillStyle = '#27272a';
      ctx.fillRect(x + 1, y + 1, 14, 14);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(x + 4, y + 5, 8, 5);
      ctx.fillStyle = '#fca5a5';
      ctx.fillRect(x + 6, y + 7, 4, 2);
      return;
    }

    ctx.fillStyle = '#18181b';
    ctx.fillRect(x, y, TANK_SIZE, TANK_SIZE);

    const primary = state.eagleArmorTimer > 0 ? '#60a5fa' : '#e2e8f0';
    const shade = state.eagleArmorTimer > 0 ? '#2563eb' : '#94a3b8';

    // Detailed pixel eagle crest
    ctx.fillStyle = shade;
    ctx.fillRect(x + 1, y + 4, 14, 5);
    ctx.fillStyle = primary;
    ctx.fillRect(x + 6, y + 1, 4, 4); // head
    ctx.fillRect(x + 2, y + 4, 4, 4); // left wing
    ctx.fillRect(x + 10, y + 4, 4, 4); // right wing
    ctx.fillRect(x + 5, y + 5, 6, 6); // chest
    ctx.fillRect(x + 4, y + 11, 8, 2); // tail
    ctx.fillRect(x + 5, y + 13, 2, 2); // left talon
    ctx.fillRect(x + 9, y + 13, 2, 2); // right talon

    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(x + 7, y + 2, 2, 1.5); // beak
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x + 6, y + 6, 4, 2); // crest emblem

    if (state.eagleHp < state.eagleMaxHp) {
      const ratio = Math.max(0, state.eagleHp / state.eagleMaxHp);
      ctx.fillStyle = '#000000';
      ctx.fillRect(x + 1, y + 14.5, 14, 1.5);
      ctx.fillStyle = ratio > 0.4 ? '#22c55e' : '#ef4444';
      ctx.fillRect(x + 1, y + 14.5, 14 * ratio, 1.5);
    }
  }

  private drawTank(
    ctx: CanvasRenderingContext2D,
    tank: Tank,
    angleRad: number,
    time: number,
    mode?: string,
  ): void {
    const cx = tank.x + TANK_SIZE / 2;
    const cy = tank.y + TANK_SIZE / 2;

    renderTankSprite(
      ctx,
      cx,
      cy,
      tank.tankClass,
      tank.team,
      angleRad,
      time,
      tank.isMoving,
      tank.apLoaded,
      tank.isBonusCarrier,
      tank.playerSlot,
    );

    // Shield ring
    if (tank.shieldTimer > 0) {
      ctx.strokeStyle = Math.floor(time * 12) % 2 === 0 ? '#f8fafc' : '#38bdf8';
      ctx.lineWidth = 1;
      ctx.strokeRect(tank.x - 1, tank.y - 1, TANK_SIZE + 2, TANK_SIZE + 2);
    }

    // HP bar
    if (tank.hp < tank.maxHp || tank.team === 'player') {
      const ratio = Math.max(0, tank.hp / tank.maxHp);
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      ctx.fillRect(tank.x + 1, tank.y - 3, TANK_SIZE - 2, 2);
      ctx.fillStyle =
        tank.team === 'player'
          ? tank.playerSlot === 2
            ? ratio > 0.45
              ? '#38bdf8'
              : '#c084fc'
            : ratio > 0.45
              ? '#4ade80'
              : '#facc15'
          : '#f87171';
      ctx.fillRect(tank.x + 1, tank.y - 3, (TANK_SIZE - 2) * ratio, 2);
    }

    // Compact badge for P2 (Aelita or Guest)
    if (tank.team === 'player' && mode && mode !== 'solo') {
      ctx.font = 'bold 5px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = tank.playerSlot === 2 ? '#7dd3fc' : '#fde047';
      const tag = tank.playerSlot === 2 ? (mode === 'aelita' ? '⚡' : '2P') : '1P';
      ctx.fillText(tag, cx, tank.y - 3.5);
    }
  }

  private drawPowerUp(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    type: string,
    time: number,
  ): void {
    const pulse = Math.sin(time * 7) * 0.4;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x - pulse, y - pulse, TANK_SIZE + pulse * 2, TANK_SIZE + pulse * 2);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, TANK_SIZE - 1, TANK_SIZE - 1);

    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const label =
      type === 'star' ? '★' : type === 'shield' ? '⛨' : type === 'repair' ? '+' : '⚒';
    const color =
      type === 'star'
        ? '#facc15'
        : type === 'shield'
          ? '#38bdf8'
          : type === 'repair'
            ? '#4ade80'
            : '#fb923c';

    ctx.fillStyle = color;
    ctx.fillText(label, x + 8, y + 8.5);
  }
}
