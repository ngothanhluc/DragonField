/**
 * One enemy's per-frame step and its role → attack dispatch, shared by the Cocos adapter
 * (`game/enemy-view.ts` + `game/combat-loop.ts`) and the balance sim (`sim/run-simulation.ts`).
 *
 * Why it lives in `core/`: the two callers used to carry the same rules twice (decision, attack
 * cycle, charge bookkeeping, knockback, movement, volley/blast/aura numbers) and drifted apart.
 * Here the rules are one pure function of `(state, memory, nowMs, deltaMs, player, level)`;
 * `EnemyView` keeps presentation only, and the two callers differ only in the options the game
 * and the sim genuinely disagree on (see `knockbackMode`, `dealDot`, `onRelease`).
 *
 * The module never spawns bullets, plays FX or owns the status effects: `dots` and `dealDot`
 * let each caller apply a DoT tick its own way, `onRelease` lets the sim fire inside the step
 * (its RNG order), while the game fires after the step returns (from the post-move position).
 * Pure TS — no `cc`, no clock, no `Math.random` (the caller passes `random`).
 */
import type { ViewRect } from '../camera/follow-camera';
import {
  casterShotPlan,
  gunnerShotPlan,
  scheduleGunnerFollowUp,
  sniperShotPlan,
  type PendingGunnerVolley,
} from '../combat/enemy-fire';
import { startKnockback, stepKnockback, type KnockbackState } from '../combat/knockback';
import type { EnemyRole, LevelData } from '../level/level-data';
import type { Vec2 } from '../math/vec2';
import { moveWithCollision } from '../movement/collision';
import { nextActionStartedMs } from './attack-cycle';
import {
  ROOM_EDGE_MARGIN_TILES,
  attackReleasedForRole,
  contactDamageFor,
  decideAction,
  speedFor,
  staggerAfterHit,
  type EnemyAction,
  type EnemyState,
} from './behaviours';
import {
  bomberBlastSpec,
  scheduleFollowUpBlast,
  type BomberBlastSpec,
  type PendingBomberBlast,
} from './bomber';
import { resolveBufferPulse, type BufferPulseResult } from './buffer';
import {
  walkTowards,
  type FlowField,
  type RoomNavigation,
  type StuckGuard,
} from './navigation';

/** An attack released by a telegraph finishing. */
export type EnemyRelease = 'shot' | 'charge' | 'blast' | 'buff';

/** Roles that deal damage by touching the player (they never fire a bullet). */
export function isMeleeRole(role: EnemyRole): boolean {
  return (
    role === 'chaser' || role === 'tank' || role === 'splitter' || role === 'splitling' || role === 'dasher'
  );
}

/**
 * Per-enemy runtime state that is not in `EnemyState` (one per enemy, owned by the caller).
 * `chargeUntilMs` is the running charge's `untilMs`: a new value means a new charge (the elite
 * tank and dasher chain several charges whose `kind` stays `'charge'`).
 */
export interface EnemyStepMemory {
  chargeUntilMs: number;
  chargeHitDone: boolean;
  knockback: KnockbackState | null;
}

export function createEnemyStepMemory(): EnemyStepMemory {
  return { chargeUntilMs: -1, chargeHitDone: false, knockback: null };
}

/**
 * DoT sources of one enemy. The game passes its `StatusEffects`; the sim passes
 * `statusOf(enemy)` plus its own ignite map. Kept apart because the sim's burn goes through its
 * damage pipeline (stagger + kill effects) while the game only subtracts health.
 */
export interface EnemyDotSource {
  poisonDamage(nowMs: number, deltaMs: number): number;
  burnDamage(nowMs: number, deltaMs: number): number;
}

export interface EnemyStepArgs {
  readonly state: EnemyState;
  readonly memory: EnemyStepMemory;
  readonly nowMs: number;
  readonly deltaMs: number;
  readonly player: Vec2;
  readonly level: LevelData;
  readonly view?: ViewRect;
  readonly fireRateMult?: number;
  readonly navigation: RoomNavigation;
  readonly stuckGuard: StuckGuard;
  readonly random: () => number;
  /** Hitbox radius used for movement and knockback (the caller's collision radius, tiles). */
  readonly radiusTiles: number;
  /**
   * Freeze slow × haste × Ascension speed, already composed by the caller: the game clamps the
   * buffer/smoke multiplier to `> 1` while the sim multiplies everything (a known drift).
   */
  readonly speedMultiplier: number;
  readonly dots: EnemyDotSource;
  /** Apply one DoT tick the caller's way (kill effects, stagger, death events). */
  readonly dealDot: (amount: number) => void;
  /**
   * `holds-action`: a running push replaces the decision and the move for this frame (balance
   * sim). `after-move`: the enemy decides and moves, then the push applies on top (game).
   */
  readonly knockbackMode: 'holds-action' | 'after-move';
  /** Called once with the released attack, after the action is committed and before movement. */
  readonly onRelease?: (released: EnemyRelease) => void;
}

export interface EnemyStepResult {
  /** DoT took the health to zero, or `decideAction` returned `'dead'`. */
  readonly died: boolean;
  /** `knockbackMode === 'holds-action'` and a push was active (decision and move skipped). */
  readonly held: boolean;
  readonly released: EnemyRelease | null;
  /** Path travelled this frame while charging, for sweep-tested hitboxes. */
  readonly chargeSweep: { readonly from: Vec2; readonly to: Vec2 } | null;
}

const DIED: EnemyStepResult = { died: true, held: false, released: null, chargeSweep: null };

/**
 * Advance one enemy by one frame.
 *
 * Order matters and is the sim's: DoT ticks first (an enemy can die before deciding), then a
 * push in `holds-action` mode, then the action decision and its timing/bookkeeping, the release
 * callback, the move, and finally the push in `after-move` mode.
 */
export function stepEnemy(args: EnemyStepArgs): EnemyStepResult {
  const { state, memory, nowMs, deltaMs, player, level, navigation, stuckGuard } = args;

  const poison = args.dots.poisonDamage(nowMs, deltaMs);
  if (poison > 0) {
    args.dealDot(poison);
    if (state.health <= 0) return DIED;
  }
  const burn = args.dots.burnDamage(nowMs, deltaMs);
  if (burn > 0) {
    args.dealDot(burn);
    if (state.health <= 0) return DIED;
  }

  if (args.knockbackMode === 'holds-action' && memory.knockback !== null) {
    stepPush(state, memory, deltaMs, level, args.radiusTiles);
    return { died: false, held: true, released: null, chargeSweep: null };
  }

  const previous = state.action;
  const next =
    args.view === undefined
      ? decideAction({ state, player, nowMs, level, fireRateMult: args.fireRateMult })
      : decideAction({ state, player, nowMs, level, view: args.view, fireRateMult: args.fireRateMult });
  const released = attackReleasedForRole(state.role, previous, next);

  // The attack-cycle anchor must survive a stagger, or an enemy under constant fire never attacks.
  state.actionStartedMs = nextActionStartedMs(previous, next, nowMs, state.actionStartedMs);
  if (next.kind === 'charge' && next.untilMs !== memory.chargeUntilMs) {
    memory.chargeUntilMs = next.untilMs;
    memory.chargeHitDone = false;
  }
  state.action = next;

  if (next.kind === 'dead') return DIED;

  if (released !== null) args.onRelease?.(released);

  const from: Vec2 = { x: state.position.x, y: state.position.y };
  const field = navigation.field(args.radiusTiles, player, nowMs);
  const detour = stuckGuard.update(
    state.id,
    state.position,
    next.kind === 'walk',
    nowMs,
    field,
    args.random,
  );
  advance(state, next, deltaMs, args.speedMultiplier, args.radiusTiles, level, field, detour);

  if (args.knockbackMode === 'after-move' && memory.knockback !== null) {
    stepPush(state, memory, deltaMs, level, args.radiusTiles);
  }

  const chargeSweep =
    next.kind === 'charge'
      ? { from, to: { x: state.position.x, y: state.position.y } }
      : null;

  return { died: false, held: false, released, chargeSweep };
}

/** Move the body by the committed action; obstacles stay solid (same rule as the player). */
function advance(
  state: EnemyState,
  action: EnemyAction,
  deltaMs: number,
  speedMultiplier: number,
  radiusTiles: number,
  level: LevelData,
  field: FlowField,
  detour: Vec2 | null,
): void {
  const factor = Number.isFinite(speedMultiplier) ? Math.max(0, speedMultiplier) : 1;
  const seconds = (deltaMs / 1000) * factor;

  if (action.kind === 'charge') {
    const step = action.speedTilesPerSecond * seconds;
    state.position = moveWithCollision(
      state.position,
      { x: action.direction.x * step, y: action.direction.y * step },
      radiusTiles,
      level,
      ROOM_EDGE_MARGIN_TILES,
    );
    return;
  }
  if (action.kind !== 'walk') return;

  state.position = walkTowards({
    position: state.position,
    target: action.target,
    field,
    maxDistanceTiles: speedFor(state.role, state.elite) * seconds,
    radiusTiles,
    level,
    marginTiles: ROOM_EDGE_MARGIN_TILES,
    detour,
  });
}

/** One frame of the running push; a spent or blocked push clears itself from memory. */
function stepPush(
  state: EnemyState,
  memory: EnemyStepMemory,
  deltaMs: number,
  level: LevelData,
  radiusTiles: number,
): void {
  const running = memory.knockback;
  if (running === null) return;
  const result = stepKnockback(
    state.position,
    running,
    deltaMs,
    level,
    ROOM_EDGE_MARGIN_TILES,
    radiusTiles,
  );
  state.position = result.position;
  memory.knockback = result.state;
}

/** Stagger and knockback numbers of a bullet hit (from `config/tuning.json` / `DEFAULT_COMBAT`). */
export interface EnemyHitRules {
  readonly staggerMs: number;
  readonly knockbackDistanceTiles: number;
  readonly knockbackDurationMs: number;
}

export interface EnemyHitArgs {
  readonly state: EnemyState;
  readonly memory: EnemyStepMemory;
  readonly source: Vec2 | null;
  readonly nowMs: number;
  readonly rules: EnemyHitRules;
}

/**
 * The hit reaction after damage was applied: a stagger (delayed, not cancelled, while a
 * telegraph runs) and a short push away from the source. Never resets `actionStartedMs`: the
 * cooldown keeps running through the stun.
 */
export function applyEnemyHit(args: EnemyHitArgs): void {
  const { state, memory, source, nowMs, rules } = args;
  if (rules.staggerMs > 0) {
    state.action = staggerAfterHit(state.action, nowMs, rules.staggerMs);
  }
  if (source !== null && rules.knockbackDistanceTiles > 0 && rules.knockbackDurationMs > 0) {
    memory.knockback = startKnockback(state.position, source, {
      distanceTiles: rules.knockbackDistanceTiles,
      durationMs: rules.knockbackDurationMs,
    });
  }
}

/** One volley as planned, before the caller's own spawn loop turns it into bullets. */
export interface EnemyVolleyPlan {
  readonly origin: Vec2;
  readonly aimTarget: Vec2;
  readonly angles: readonly number[];
  readonly speedTilesPerSecond: number;
  readonly damage: number;
  readonly role: EnemyRole;
}

export type EnemyAttackPlan =
  | {
      readonly kind: 'volley';
      readonly volley: EnemyVolleyPlan;
      readonly gunnerFollowUp: PendingGunnerVolley | null;
    }
  | {
      readonly kind: 'blast';
      readonly spec: BomberBlastSpec;
      readonly followUp: PendingBomberBlast | null;
    }
  | { readonly kind: 'aura'; readonly pulse: Extract<BufferPulseResult, { kind: 'aura' }> }
  | { readonly kind: 'none' };

export interface PlanEnemyAttackArgs {
  readonly state: EnemyState;
  readonly released: EnemyRelease;
  readonly chapter: number;
  readonly player: Vec2;
  readonly playerVelocity: Vec2;
  readonly nowMs: number;
  /** Living enemies, for the buffer's ally search. */
  readonly livingEnemies: readonly EnemyState[];
  /** Ascension/Endless enemy damage multiplier (the game passes it, the sim does not). */
  readonly damageMult?: number;
  /**
   * Sim only: replaces the angle of a lone caster shot with a seeded jitter so two casters do
   * not fire the same line. Never consulted for a fan (the sim consumes one RNG draw, not N).
   */
  readonly singleShotJitter?: () => number;
}

/**
 * What a released attack becomes: a caster/sniper/gunner volley (plus the elite gunner's
 * follow-up), a bomber blast (plus the elite follow-up pulse), a buffer aura/orb, or nothing.
 * Spawning stays with each caller: the game fires with `fireEnemyVolley` (8 s TTL), the sim
 * keeps its own loop (3 s TTL, `atan2` path) so `sim:table` stays identical.
 */
export function planEnemyAttack(args: PlanEnemyAttackArgs): EnemyAttackPlan {
  const { state, released, chapter, player, playerVelocity, nowMs, livingEnemies } = args;
  const damage = contactDamageFor(state.role, state.elite, undefined, chapter, args.damageMult ?? 1);

  switch (released) {
    case 'shot': {
      if (state.role === 'caster') {
        const plan = casterShotPlan({
          elite: state.elite,
          chapter,
          origin: state.position,
          targetPos: player,
          targetVel: playerVelocity,
        });
        const angles =
          args.singleShotJitter !== undefined && plan.angles.length === 1
            ? [args.singleShotJitter()]
            : plan.angles;
        return {
          kind: 'volley',
          volley: {
            origin: copy(state.position),
            aimTarget: copy(plan.aimTarget),
            angles,
            speedTilesPerSecond: plan.speedTilesPerSecond,
            damage,
            role: 'caster',
          },
          gunnerFollowUp: null,
        };
      }
      if (state.role === 'sniper') {
        const plan = sniperShotPlan();
        return {
          kind: 'volley',
          volley: {
            origin: copy(state.position),
            aimTarget: copy(player),
            angles: plan.angles,
            speedTilesPerSecond: plan.speedTilesPerSecond,
            damage,
            role: 'sniper',
          },
          gunnerFollowUp: null,
        };
      }
      if (state.role === 'gunner') {
        const plan = gunnerShotPlan(state.elite, chapter);
        return {
          kind: 'volley',
          volley: {
            origin: copy(state.position),
            aimTarget: copy(player),
            angles: plan.angles,
            speedTilesPerSecond: plan.speedTilesPerSecond,
            damage,
            role: 'gunner',
          },
          gunnerFollowUp: scheduleGunnerFollowUp({
            enemyId: state.id,
            origin: state.position,
            aimTarget: player,
            damage,
            plan,
            nowMs,
          }),
        };
      }
      // A melee role never telephones a shot; planning nothing matches the game's old fallback.
      return { kind: 'none' };
    }
    case 'blast': {
      const spec = bomberBlastSpec(state, chapter, undefined, args.damageMult ?? 1);
      return { kind: 'blast', spec, followUp: scheduleFollowUpBlast(spec, nowMs) };
    }
    case 'buff': {
      const pulse = resolveBufferPulse(state, livingEnemies, nowMs);
      if (pulse.kind === 'aura') return { kind: 'aura', pulse };
      return {
        kind: 'volley',
        volley: {
          origin: copy(pulse.center),
          aimTarget: copy(player),
          angles: pulse.angles,
          speedTilesPerSecond: pulse.speedTilesPerSecond,
          damage,
          role: 'buffer',
        },
        gunnerFollowUp: null,
      };
    }
    case 'charge':
      // The charge hit is a sweep test in the combat loop, using `memory.chargeHitDone`.
      return { kind: 'none' };
  }
}

function copy(point: Vec2): Vec2 {
  return { x: point.x, y: point.y };
}
