import type { DerivedStats } from '../../assets/scripts/core/skills/derived-stats';

/**
 * Expected damage per second of a loadout against one target, ignoring enemy health and
 * resistances:
 *
 * ```text
 * dps = damage × projectiles × rate × (1 + critChance × (critMultiplier − 1))
 * ```
 *
 * Balance tests compare the simulation against this oracle; the runtime never needs it.
 */
export function estimateDps(stats: DerivedStats): number {
  const critExpectation =
    1 + clamp01(stats.critChance) * (Math.max(1, stats.critMultiplier) - 1);
  const dps =
    sanitize(stats.damage) *
    Math.max(1, sanitize(stats.projectiles)) *
    sanitize(stats.fireRatePerSecond) *
    critExpectation;

  return sanitize(dps);
}

function sanitize(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
