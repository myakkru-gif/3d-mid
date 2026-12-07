import { describe, expect, it } from 'vitest';
import {
  AP_BONUS_PENETRATION,
  calculateHitDamage,
  getEffectiveStats,
  STEEL_BREAK_PENETRATION,
  TANK_CLASSES,
} from './balance';
import { createGameState, resolveHitZone, stepGame } from './engine';
import type { PlayerInput } from './types';

const IDLE_INPUT: PlayerInput = {
  moveDir: null,
  fire: false,
  useSmoke: false,
  useWall: false,
  useAp: false,
};

describe('Battle City balance & core engine', () => {
  it('resolves armor zones correctly on 4-way grid', () => {
    expect(resolveHitZone('down', 'up')).toBe('front');
    expect(resolveHitZone('up', 'up')).toBe('rear');
    expect(resolveHitZone('left', 'up')).toBe('side');
    expect(resolveHitZone('right', 'up')).toBe('side');
  });

  it('prevents zero-damage softlock on ricochet while preserving armor advantage', () => {
    const light = TANK_CLASSES.light;
    const heavy = TANK_CLASSES.heavy;

    // Light vs Heavy front: ricochet (25% chip damage, never 0)
    const frontHit = calculateHitDamage(light.penetration, light.damage, heavy.armor.front);
    expect(frontHit.outcome).toBe('ricochet');
    expect(frontHit.damage).toBe(5);

    // Light vs Heavy rear: equality -> 100% penetration
    const rearHit = calculateHitDamage(light.penetration, light.damage, heavy.armor.rear);
    expect(rearHit.outcome).toBe('penetration');
    expect(rearHit.damage).toBe(light.damage);

    // Heavy vs Light front: crit -> 125%
    const heavyCrit = calculateHitDamage(heavy.penetration, heavy.damage, light.armor.front);
    expect(heavyCrit.outcome).toBe('crit');
    expect(heavyCrit.damage).toBe(44);
  });

  it('requires AP shot or 3-star upgrade to break steel', () => {
    // Heavy base penetration (3) cannot break steel (4) without AP or stars
    expect(TANK_CLASSES.heavy.penetration).toBeLessThan(STEEL_BREAK_PENETRATION);
    // Light with AP breaks steel (1 + 3 >= 4)
    expect(TANK_CLASSES.light.penetration + AP_BONUS_PENETRATION).toBeGreaterThanOrEqual(
      STEEL_BREAK_PENETRATION,
    );
    // Medium at 3 stars reaches penetration 4
    expect(getEffectiveStats('medium', 3).penetration).toBeGreaterThanOrEqual(
      STEEL_BREAK_PENETRATION,
    );
  });

  it('moves player, fires bullet, and breaks brick half-tile', () => {
    const state = createGameState(0, 'medium');
    const player = state.tanks.find((t) => t.team === 'player')!;
    const startY = player.y;

    // Move up for 0.2s
    for (let i = 0; i < 10; i += 1) {
      stepGame(state, { ...IDLE_INPUT, moveDir: 'up' }, 0.02);
    }
    expect(player.y).toBeLessThan(startY);

    // Place a brick 3 half-tiles ahead of player and shoot it
    const frontGx = Math.floor((player.x + 8) / 8);
    const frontGy = Math.floor(player.y / 8) - 3;
    state.grid[frontGy][frontGx] = 'brick';

    stepGame(state, { ...IDLE_INPUT, fire: true }, 0.02);
    expect(state.bullets.length).toBe(1);

    for (let i = 0; i < 20; i += 1) {
      stepGame(state, IDLE_INPUT, 0.02);
    }
    expect(state.grid[frontGy][frontGx]).toBe('empty');
  });

  it('activates tactical wall with 1-active-wall limit per player', () => {
    const state = createGameState(0, 'medium');
    // Step with useWall
    stepGame(state, { ...IDLE_INPUT, useWall: true }, 0.02);
    expect(state.tempWalls.length).toBeGreaterThan(0);
    const firstBatch = state.tempWalls.map((w) => `${w.gx},${w.gy}`);

    // Move left, reset cooldown, place second wall -> first wall is replaced
    const player = state.tanks.find((t) => t.team === 'player')!;
    player.cooldowns.wall = 0;
    for (let i = 0; i < 10; i += 1) {
      stepGame(state, { ...IDLE_INPUT, moveDir: 'left' }, 0.02);
    }
    stepGame(state, { ...IDLE_INPUT, useWall: true }, 0.02);
    const secondBatch = state.tempWalls.map((w) => `${w.gx},${w.gy}`);
    expect(secondBatch).not.toEqual(firstBatch);
    expect(state.tempWalls.length).toBeLessThanOrEqual(2);
  });
});
