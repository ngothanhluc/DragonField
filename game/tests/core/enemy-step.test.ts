import { describe, expect, it } from 'vitest';
import type { EnemyState } from '../../assets/scripts/core/enemies/behaviours';
import {
  applyEnemyHit,
  createEnemyStepMemory,
  type EnemyHitRules,
} from '../../assets/scripts/core/enemies/enemy-step';

function enemy(action: EnemyState['action']): EnemyState {
  return {
    id: 'hit-target',
    role: 'caster',
    elite: false,
    position: { x: 4, y: 4 },
    health: 20,
    maxHealth: 20,
    action,
    actionStartedMs: 1000,
  };
}

const HIT: EnemyHitRules = {
  staggerMs: 150,
  knockbackDistanceTiles: 0.5,
  knockbackDurationMs: 200,
};

describe('applyEnemyHit — the bullet-hit reaction', () => {
  it('staggers the action and starts a push away from the source', () => {
    const state = enemy({ kind: 'walk', target: { x: 8, y: 4 } });
    const memory = createEnemyStepMemory();

    applyEnemyHit({ state, memory, source: { x: 3, y: 4 }, nowMs: 1200, rules: HIT });

    expect(state.action).toEqual({ kind: 'stagger', untilMs: 1350 });
    expect(memory.knockback).not.toBeNull();
    expect(memory.knockback?.direction).toEqual({ x: 1, y: 0 });
    expect(memory.knockback?.remainingMs).toBe(200);
    // The attack-cycle anchor survives the stun.
    expect(state.actionStartedMs).toBe(1000);
  });

  it('delays a running telegraph instead of cancelling it', () => {
    const state = enemy({ kind: 'telegraph', sinceMs: 1000 });
    const memory = createEnemyStepMemory();

    applyEnemyHit({ state, memory, source: null, nowMs: 1200, rules: HIT });

    expect(state.action).toEqual({ kind: 'telegraph', sinceMs: 1150 });
    expect(memory.knockback).toBeNull();
  });

  it('is a no-op at the shipped tuning (0 ms stagger, 0 knockback)', () => {
    const state = enemy({ kind: 'walk', target: { x: 8, y: 4 } });
    const memory = createEnemyStepMemory();

    applyEnemyHit({
      state,
      memory,
      source: { x: 3, y: 4 },
      nowMs: 1200,
      rules: { staggerMs: 0, knockbackDistanceTiles: 0, knockbackDurationMs: 0 },
    });

    expect(state.action).toEqual({ kind: 'walk', target: { x: 8, y: 4 } });
    expect(memory.knockback).toBeNull();
  });

  it('a source on the enemy has no push direction, so memory stays clear', () => {
    const state = enemy({ kind: 'idle' });
    const memory = createEnemyStepMemory();

    applyEnemyHit({ state, memory, source: { x: 4, y: 4 }, nowMs: 1200, rules: HIT });

    expect(memory.knockback).toBeNull();
  });
});
