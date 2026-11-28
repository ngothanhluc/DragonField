/**
 * Player-dealt damage on **one hit**: apply the hit's status → execute threshold → status damage
 * bonus → take damage → report.
 *
 * Kept in `core/` because the game and the balance simulation drifted when each wrote this order
 * by hand: the sim read "afflicted" before applying the hit's status, so the first hit on a fresh
 * target never got `statusDamageBonus` (Corrosive / Blightfrost) while the game did.
 *
 * `health` is read before `takeDamage`, because execute depends on the target's health at hit time.
 */
import type { DerivedStats } from '../skills/derived-stats';
import { damageAfterExecute, damageWithStatusBonus } from './shot-effects';

/** One hit's target: the adapter decides which status this hit applies and how damage lands. */
export interface DamageTarget {
  /** Health BEFORE the hit; execute reads health / maxHealth. */
  readonly health: number;
  readonly maxHealth: number;
  /** Apply whichever status this hit carries; `hasAnyStatus` is read after this, not before. */
  applyStatus(nowMs: number): void;
  /** Freeze/Poison/Burn, read AFTER `applyStatus`. */
  hasAnyStatus(nowMs: number): boolean;
  takeDamage(amount: number, nowMs: number): void;
}

export interface PlayerDamageResult {
  readonly damage: number;
  readonly executeApplied: boolean;
}

export function dealPlayerDamage(
  target: DamageTarget,
  stats: Pick<DerivedStats, 'executeThreshold' | 'executeBonus' | 'statusDamageBonus'>,
  baseDamage: number,
  nowMs: number,
  report: (damage: number) => void,
): PlayerDamageResult {
  target.applyStatus(nowMs);
  const executed = damageAfterExecute(stats, baseDamage, target.health / target.maxHealth);
  const damage = damageWithStatusBonus(stats, executed, target.hasAnyStatus(nowMs));
  target.takeDamage(damage, nowMs);
  report(damage);
  // The same epsilon the combat loop uses to decide the execute FX.
  return { damage, executeApplied: executed > baseDamage + 1e-9 };
}
