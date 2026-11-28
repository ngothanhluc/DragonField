import { describe, expect, it } from 'vitest';
import {
  dealPlayerDamage,
  type DamageTarget,
} from '../../assets/scripts/core/combat/damage-pipeline';

/** Target that records every pipeline step; `inflicts` = this hit's status afflicts the target. */
function fakeTarget(options: {
  health: number;
  maxHealth: number;
  inflicts: boolean;
  alreadyAfflicted?: boolean;
}): DamageTarget & { readonly log: string[] } {
  const log: string[] = [];
  let health = options.health;
  let afflicted = options.alreadyAfflicted === true;
  return {
    log,
    get health() {
      return health;
    },
    maxHealth: options.maxHealth,
    applyStatus(nowMs) {
      log.push(`applyStatus@${nowMs}`);
      if (options.inflicts) afflicted = true;
    },
    hasAnyStatus() {
      return afflicted;
    },
    takeDamage(amount, nowMs) {
      log.push(`takeDamage:${amount.toFixed(4)}@${nowMs}`);
      health = Math.max(0, health - amount);
    },
  };
}

const STATS = { executeThreshold: 0.3, executeBonus: 1, statusDamageBonus: 0.35 };

describe('dealPlayerDamage', () => {
  it('runs applyStatus → takeDamage → report, the status counting for this same hit', () => {
    const target = fakeTarget({ health: 10, maxHealth: 10, inflicts: true });
    const log = target.log;
    const result = dealPlayerDamage(target, STATS, 4, 1000, (damage) => {
      log.push(`report:${damage.toFixed(4)}`);
    });

    // 4 × (1 + 0.35): reading "afflicted" before applying the status would give 4.
    expect(result.damage).toBeCloseTo(5.4, 9);
    expect(result.executeApplied).toBe(false);
    expect(log).toEqual([
      'applyStatus@1000',
      'takeDamage:5.4000@1000',
      'report:5.4000',
    ]);
  });

  it('execute uses the health fraction before the hit and multiplies the status bonus on top', () => {
    const target = fakeTarget({ health: 2, maxHealth: 10, inflicts: true });
    const result = dealPlayerDamage(target, STATS, 4, 0, () => undefined);

    // health 2/10 = 0.2 < 0.3 → ×2 execute, then ×1.35 status → 10.8.
    expect(result.damage).toBeCloseTo(10.8, 9);
    expect(result.executeApplied).toBe(true);
  });

  it('does not execute when health before the hit is above the threshold', () => {
    const target = fakeTarget({ health: 4, maxHealth: 10, inflicts: true });
    const result = dealPlayerDamage(target, STATS, 4, 0, () => undefined);

    expect(result.executeApplied).toBe(false);
    expect(result.damage).toBeCloseTo(5.4, 9);
  });

  it('leaves damage unchanged when nothing is afflicted and no status is carried', () => {
    const target = fakeTarget({ health: 10, maxHealth: 10, inflicts: false });
    const reported: number[] = [];
    const result = dealPlayerDamage(target, STATS, 4, 0, (damage) => reported.push(damage));

    expect(result.damage).toBe(4);
    expect(reported).toEqual([4]);
  });

  it('still bonuses an already-afflicted target when this hit carries no status', () => {
    const target = fakeTarget({
      health: 10,
      maxHealth: 10,
      inflicts: false,
      alreadyAfflicted: true,
    });
    expect(dealPlayerDamage(target, STATS, 4, 0, () => undefined).damage).toBeCloseTo(5.4, 9);
  });

  it('passes base damage through with zero execute and zero status bonus', () => {
    const target = fakeTarget({ health: 1, maxHealth: 10, inflicts: true });
    const plain = { executeThreshold: 0, executeBonus: 0, statusDamageBonus: 0 };
    const result = dealPlayerDamage(target, plain, 3, 0, () => undefined);

    expect(result.damage).toBe(3);
    expect(result.executeApplied).toBe(false);
  });
});
