/**
 * One fire-interval rule for the player's auto-fire, shared by the game and both simulations.
 *
 * The fire clock advances by the frame delta, multiplied by every live speed-up: the post-dash
 * window, the Ninja smoke zone and the class-skill buff. The multiplication order matches the old
 * per-caller copies term for term so the floats stay bit-identical and `sim:table` does not drift.
 *
 * Pure TS: no `cc`, no `Date.now`; the caller passes `nowMs`.
 */
import type { DerivedStats } from '../skills/derived-stats';

export interface FireDeltaInput {
  readonly deltaMs: number;
  readonly nowMs: number;
  /** End of the post-dash window; `-Infinity` when no dash has opened one. */
  readonly postDashUntilMs: number;
  readonly stats: Pick<DerivedStats, 'postDashFireRate'>;
  /** Extra fire rate from standing in smoke (Ninja *Bom Khói Ẩn Thân*); absent = none. */
  readonly fireRateBonus?: number;
  /** Live class-skill buff; ignored once `nowMs` reaches `untilMs`. */
  readonly classBuff?: { readonly fireRateMult: number; readonly untilMs: number } | null;
}

/** The fire clock advance for one frame. */
export function fireDeltaMs(input: FireDeltaInput): number {
  const postDash = input.stats.postDashFireRate;
  const postDashDeltaMs =
    postDash !== undefined && input.nowMs < input.postDashUntilMs
      ? input.deltaMs * (1 + Math.max(0, postDash.bonus))
      : input.deltaMs;

  const buff = input.classBuff;
  const buffMult =
    buff !== null && buff !== undefined && input.nowMs < buff.untilMs
      ? buff.fireRateMult
      : 1;

  return (
    postDashDeltaMs * (1 + Math.max(0, input.fireRateBonus ?? 0)) * buffMult
  );
}

/**
 * Open or extend the post-dash window after a dash. Only a skill that has the post-dash stat (and a
 * positive duration) opens it, and a dash never shortens a window that is already open.
 */
export function extendPostDashWindow(
  untilMs: number,
  nowMs: number,
  stats: Pick<DerivedStats, 'postDashFireRate'>,
): number {
  const postDash = stats.postDashFireRate;
  if (postDash === undefined || !(postDash.durationMs > 0)) return untilMs;
  return Math.max(untilMs, nowMs + postDash.durationMs);
}
