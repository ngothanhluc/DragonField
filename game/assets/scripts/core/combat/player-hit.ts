/**
 * One incoming-hit rule for the player, shared by the game and both simulations.
 *
 * Order matters: i-frames, then the Cultivator Qi shield, then a Shield charge, then the Iron Skin
 * roll, then health. Each step is a primitive (`HealthState`, `ShieldCharger`, the Qi runtime) — this
 * module only decides which one answers first, so the game and the balance sim cannot drift apart.
 *
 * Pure TS: no `cc`, no `Date.now`; the caller passes `nowMs` and the run's rng.
 */
import type { DerivedStats } from '../skills/derived-stats';
import type { HealthState } from './health';
import type { ShieldCharger } from './shield';

/** Which step answered the hit. `hit` carries the health after the damage. */
export type PlayerHitOutcome =
  | { readonly kind: 'ignored' }
  | { readonly kind: 'qi-shield' }
  | { readonly kind: 'shield' }
  | { readonly kind: 'ward' }
  | { readonly kind: 'hit'; readonly hp: number; readonly dead: boolean };

export interface PlayerHitInput {
  readonly nowMs: number;
  readonly amount: number;
  readonly health: HealthState;
  readonly shield: ShieldCharger;
  readonly stats: Pick<DerivedStats, 'damageReductionChance' | 'invulnerabilityMs'>;
  /** Drawn only when the Iron Skin chance is above 0, so a caller without it keeps its random stream. */
  readonly rng: { next(): number };
  /** The Cultivator Qi shield; absent for every other class. */
  readonly qiShield?: { consumeQiShield(): boolean } | null;
}

/** The Iron Skin ward never grants more i-frames than this, even with a longer hit i-frame. */
const WARD_IFRAME_CAP_MS = 350;

export function resolvePlayerHit(input: PlayerHitInput): PlayerHitOutcome {
  const { health, nowMs } = input;
  // Dash, hit and level-up i-frames come first: nothing is consumed while they hold.
  if (health.isDead || health.isInvulnerable(nowMs)) return { kind: 'ignored' };

  const qi = input.qiShield;
  if (qi !== undefined && qi !== null && qi.consumeQiShield()) {
    return { kind: 'qi-shield' };
  }

  // A blocked hit costs no i-frame and no rng draw.
  if (input.shield.tryBlock(nowMs)) return { kind: 'shield' };

  const chance = input.stats.damageReductionChance;
  if (chance > 0 && input.rng.next() < chance) {
    health.grantInvulnerability(
      nowMs,
      Math.min(WARD_IFRAME_CAP_MS, input.stats.invulnerabilityMs),
    );
    return { kind: 'ward' };
  }

  const result = health.tryDamage(input.amount, nowMs);
  return { kind: 'hit', hp: result.hp, dead: result.dead };
}
