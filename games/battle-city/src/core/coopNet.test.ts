import { describe, expect, it } from 'vitest';
import { applyNetPacket, CoopHostEncoder, CoopSmoother } from './coopNet';
import { createGameState, stepGame } from './engine';
import type { PlayerInput } from './types';

const IDLE: PlayerInput = {
  moveDir: null,
  fire: false,
  useSmoke: false,
  useWall: false,
  useAp: false,
};

describe('Battle City coopNet codec & 60 FPS smoother', () => {
  it('encodes full snapshot compactly and sends only tile diffs on subsequent ticks', () => {
    const state = createGameState(0, 'medium', 0, 3, 'coop', 'defend', 3);
    const enc = new CoopHostEncoder();

    const full = enc.encode(state, [{ type: 'shoot', x: 64, y: 120 }]);
    expect(full.type).toBe('full');
    expect(full.d.g?.length).toBe(26 * 26);
    expect(full.d.gt).toBeUndefined();

    const appliedFull = applyNetPacket(null, full);
    expect(appliedFull.needFull).toBe(false);
    expect(appliedFull.state).not.toBeNull();
    expect(appliedFull.events.length).toBe(1);
    expect(appliedFull.state!.grid[0][0]).toBe(state.grid[0][0]);

    // Modify one tile and step simulation (move up without hitting bricks)
    state.grid[4][4] = state.grid[4][4] === 'brick' ? 'empty' : 'brick';
    stepGame(state, { ...IDLE, moveDir: 'up' }, 1 / 60, { ...IDLE, moveDir: 'up', fire: true });

    const tick = enc.encode(state, state.events);
    expect(tick.type).toBe('tick');
    expect(tick.d.g).toBeUndefined();
    expect(tick.d.gt).toBeDefined();
    expect(tick.d.gt!.some(([gy, gx]) => gy === 4 && gx === 4)).toBe(true);
    expect(tick.d.gt!.length).toBeLessThanOrEqual(4);

    // Tick payload should be very compact (< 1.5 KB even with tanks and bullets)
    expect(JSON.stringify(tick).length).toBeLessThan(1500);

    const appliedTick = applyNetPacket(appliedFull.state, tick);
    expect(appliedTick.needFull).toBe(false);
    expect(appliedTick.state!.grid[4][4]).toBe(state.grid[4][4]);
    expect(appliedTick.state!.bullets.length).toBe(state.bullets.length);
  });

  it('requests full snapshot if tick arrives before initial full state', () => {
    const state = createGameState(0, 'medium', 0, 3, 'coop', 'defend', 3);
    const enc = new CoopHostEncoder();
    enc.encode(state, []); // first is full
    const tick = enc.encode(state, []);
    expect(tick.type).toBe('tick');

    const res = applyNetPacket(null, tick);
    expect(res.needFull).toBe(true);
    expect(res.state).toBeNull();
  });

  it('smoothly interpolates tanks and bullets at 60 FPS without wall clipping', () => {
    const state = createGameState(0, 'medium', 0, 3, 'coop', 'defend', 3);
    const p2 = state.tanks.find((t) => t.team === 'player' && t.playerSlot === 2)!;
    // Ensure clear space above p2 and move it upward across two snapshots
    const gx = Math.floor(p2.x / 8);
    const gy = Math.floor(p2.y / 8);
    for (let dy = -3; dy <= 1; dy += 1) {
      for (let dx = 0; dx <= 1; dx += 1) {
        if (state.grid[gy + dy]?.[gx + dx]) {
          state.grid[gy + dy][gx + dx] = 'empty';
        }
      }
    }

    const smoother = new CoopSmoother();
    smoother.ingestSnapshot(state);
    const y0 = p2.y;

    stepGame(state, IDLE, 1 / 60, { ...IDLE, moveDir: 'up', fire: true });
    stepGame(state, IDLE, 1 / 60, { ...IDLE, moveDir: 'up', fire: false });
    const yAuth = p2.y;
    expect(yAuth).toBeLessThan(y0);

    smoother.ingestSnapshot(state);
    const frame1 = smoother.advanceAndBuildDisplayState(1 / 60, state);
    const frame2 = smoother.advanceAndBuildDisplayState(1 / 60, state);

    const p2Frame1 = frame1.tanks.find((t) => t.id === p2.id)!;
    const p2Frame2 = frame2.tanks.find((t) => t.id === p2.id)!;
    // Monotonic smooth movement between snapshots
    expect(p2Frame2.y).toBeLessThan(p2Frame1.y);
    expect(frame2.time).toBeGreaterThan(frame1.time);
    // Bullet advances smoothly too
    expect(frame1.bullets.length).toBe(1);
    expect(frame2.bullets[0].y).toBeLessThan(frame1.bullets[0].y);
  });
});
