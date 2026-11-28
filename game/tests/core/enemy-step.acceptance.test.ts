import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ViewRect } from '../../assets/scripts/core/camera/follow-camera';
import type { KnockbackState } from '../../assets/scripts/core/combat/knockback';
import {
  maxHealthFor,
  type EnemyAction,
  type EnemyState,
} from '../../assets/scripts/core/enemies/behaviours';
import { RoomNavigation, StuckGuard } from '../../assets/scripts/core/enemies/navigation';
import { parseLevelData, type EnemyRole, type LevelData } from '../../assets/scripts/core/level/level-data';
import type { Vec2 } from '../../assets/scripts/core/math/vec2';

/**
 * Acceptance for the one enemy-step module (`core/enemies/enemy-step.ts`): an enemy's per-frame
 * step (DoT ticks, action decision, attack-cycle timing, charge bookkeeping, knockback, movement)
 * and the role → attack dispatch (caster, sniper, gunner volleys; bomber blast; buffer aura/orb)
 * live once in core. `EnemyView` only renders and calls into it; the combat loop and the balance
 * sim both use the same dispatch.
 *
 * Expected numbers come from `config/tuning.json` (2026-11-28): chaser 3.45 t/s; elite pounce
 * 300 ms / 7.8 t/s; caster cooldown 2600, telegraph 500, shot 6.2 t/s, damage 18; tank telegraph
 * 700, charge 8 t/s × 260 ms; sniper telegraph 900, shot 13.5 t/s, damage 25; bomber telegraph
 * 900, blast 2.6 tiles / 30 dmg (elite ×1.35 radius, 450 ms follow-up ×1.2); buffer telegraph
 * 700, aura 6 tiles ×1.35 for 3500 ms, orb 5 t/s / 15 dmg (elite 3 × 0.28 rad); dasher telegraph
 * 350, charge 9.5 t/s; gunner telegraph 550, 3 × 0.22 rad at 7.5 t/s (Ch3+: 5), elite follow-up
 * +260 ms shifted by half a step; elite damage ×1.5 rounded.
 */

const GAME_DIR = new URL('../../', import.meta.url);
const STEP_PATH = new URL('assets/scripts/core/enemies/enemy-step.ts', GAME_DIR);
const STEP_META_PATH = new URL('assets/scripts/core/enemies/enemy-step.ts.meta', GAME_DIR);
const ENEMY_VIEW_PATH = new URL('assets/scripts/game/enemy-view.ts', GAME_DIR);
const COMBAT_LOOP_PATH = new URL('assets/scripts/game/combat-loop.ts', GAME_DIR);
const SIM_PATH = new URL('sim/run-simulation.ts', GAME_DIR);

// ---------------------------------------------------------------------------
// The agreed contract (kept local so this file typechecks while the module is missing).
// ---------------------------------------------------------------------------

type EnemyRelease = 'shot' | 'charge' | 'blast' | 'buff';

interface EnemyStepMemory {
  chargeUntilMs: number;
  chargeHitDone: boolean;
  knockback: KnockbackState | null;
}

interface EnemyDotSource {
  poisonDamage(nowMs: number, deltaMs: number): number;
  burnDamage(nowMs: number, deltaMs: number): number;
}

interface EnemyStepArgs {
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
  readonly radiusTiles: number;
  readonly speedMultiplier: number;
  readonly dots: EnemyDotSource;
  readonly dealDot: (amount: number) => void;
  readonly knockbackMode: 'holds-action' | 'after-move';
  readonly onRelease?: (released: EnemyRelease) => void;
}

interface EnemyStepResult {
  readonly died: boolean;
  readonly held: boolean;
  readonly released: EnemyRelease | null;
  readonly chargeSweep: { readonly from: Vec2; readonly to: Vec2 } | null;
}

interface EnemyVolleyPlan {
  readonly origin: Vec2;
  readonly aimTarget: Vec2;
  readonly angles: readonly number[];
  readonly speedTilesPerSecond: number;
  readonly damage: number;
  readonly role: EnemyRole;
}

interface PendingGunnerVolleyShape {
  readonly enemyId: string;
  readonly damage: number;
  readonly angles: readonly number[];
  readonly speedTilesPerSecond: number;
  readonly triggerAtMs: number;
}

type EnemyAttackPlan =
  | {
      readonly kind: 'volley';
      readonly volley: EnemyVolleyPlan;
      readonly gunnerFollowUp: PendingGunnerVolleyShape | null;
    }
  | {
      readonly kind: 'blast';
      readonly spec: { readonly center: Vec2; readonly radiusTiles: number; readonly damage: number };
      readonly followUp: { readonly radiusTiles: number; readonly damage: number; readonly triggerAtMs: number } | null;
    }
  | {
      readonly kind: 'aura';
      readonly pulse: {
        readonly affectedIds: readonly string[];
        readonly speedMultiplier: number;
        readonly untilMs: number;
      };
    }
  | { readonly kind: 'none' };

interface PlanEnemyAttackArgs {
  readonly state: EnemyState;
  readonly released: EnemyRelease;
  readonly chapter: number;
  readonly player: Vec2;
  readonly playerVelocity: Vec2;
  readonly nowMs: number;
  readonly livingEnemies: readonly EnemyState[];
  readonly damageMult?: number;
  readonly singleShotJitter?: () => number;
}

interface EnemyStepModule {
  createEnemyStepMemory(): EnemyStepMemory;
  stepEnemy(args: EnemyStepArgs): EnemyStepResult;
  planEnemyAttack(args: PlanEnemyAttackArgs): EnemyAttackPlan;
  isMeleeRole(role: EnemyRole): boolean;
}

let loaded: Partial<EnemyStepModule> | undefined;

beforeAll(async () => {
  try {
    loaded = (await import(
      '../../assets/scripts/core/enemies/enemy-step'
    )) as unknown as Partial<EnemyStepModule>;
  } catch {
    loaded = undefined;
  }
});

function mod(): EnemyStepModule {
  expect(
    loaded?.stepEnemy,
    'core/enemies/enemy-step.ts must export stepEnemy, planEnemyAttack, createEnemyStepMemory, isMeleeRole',
  ).toBeTypeOf('function');
  expect(loaded?.planEnemyAttack).toBeTypeOf('function');
  expect(loaded?.createEnemyStepMemory).toBeTypeOf('function');
  expect(loaded?.isMeleeRole).toBeTypeOf('function');
  return loaded as EnemyStepModule;
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Open 32×18 room, no obstacles: every walk/charge below travels in a straight line. */
const level: LevelData = parseLevelData({
  id: 'enemy-step-room',
  chapter: 1,
  room: 1,
  isBossRoom: false,
  size: { cols: 32, rows: 18 },
  tileSizePx: 16,
  playerStart: { x: 16, y: 16 },
  waves: [{ enemies: [{ role: 'chaser', at: { x: 3, y: 3 }, elite: false }] }],
  obstacles: [],
  doors: [],
});

const MARGIN_TILES = 0.5;
const NO_DOTS: EnemyDotSource = { poisonDamage: () => 0, burnDamage: () => 0 };

interface EnemyOptions {
  readonly role: EnemyRole;
  readonly x: number;
  readonly y: number;
  readonly elite?: boolean;
  readonly health?: number;
  readonly action?: EnemyAction;
  readonly actionStartedMs?: number;
  readonly id?: string;
}

function enemy(options: EnemyOptions): EnemyState {
  const elite = options.elite ?? false;
  const maxHealth = maxHealthFor(options.role, elite);
  return {
    id: options.id ?? `step-${options.role}`,
    role: options.role,
    elite,
    position: { x: options.x, y: options.y },
    health: options.health ?? maxHealth,
    maxHealth,
    action: options.action ?? { kind: 'idle' },
    actionStartedMs: options.actionStartedMs ?? 0,
  };
}

interface StepOptions {
  readonly state: EnemyState;
  readonly player: Vec2;
  readonly nowMs: number;
  readonly deltaMs?: number;
  readonly memory?: EnemyStepMemory;
  readonly radiusTiles?: number;
  readonly speedMultiplier?: number;
  readonly fireRateMult?: number;
  readonly dots?: EnemyDotSource;
  readonly dealDot?: (amount: number) => void;
  readonly knockbackMode?: 'holds-action' | 'after-move';
  readonly onRelease?: (released: EnemyRelease) => void;
}

function step(options: StepOptions): EnemyStepResult {
  const m = mod();
  const state = options.state;
  return m.stepEnemy({
    state,
    memory: options.memory ?? m.createEnemyStepMemory(),
    nowMs: options.nowMs,
    deltaMs: options.deltaMs ?? 50,
    player: options.player,
    level,
    ...(options.fireRateMult !== undefined ? { fireRateMult: options.fireRateMult } : {}),
    navigation: new RoomNavigation(level, MARGIN_TILES, 250),
    stuckGuard: new StuckGuard(2000, 0.5, 1000),
    random: () => 0.5,
    radiusTiles: options.radiusTiles ?? 0.4,
    speedMultiplier: options.speedMultiplier ?? 1,
    dots: options.dots ?? NO_DOTS,
    dealDot:
      options.dealDot ??
      ((amount: number) => {
        state.health = Math.max(0, state.health - amount);
      }),
    knockbackMode: options.knockbackMode ?? 'after-move',
    ...(options.onRelease !== undefined ? { onRelease: options.onRelease } : {}),
  });
}

function plan(args: Omit<PlanEnemyAttackArgs, 'playerVelocity' | 'livingEnemies' | 'chapter'> & {
  readonly chapter?: number;
  readonly playerVelocity?: Vec2;
  readonly livingEnemies?: readonly EnemyState[];
}): EnemyAttackPlan {
  return mod().planEnemyAttack({
    chapter: 1,
    playerVelocity: { x: 0, y: 0 },
    livingEnemies: [args.state],
    ...args,
  });
}

function volleyOf(result: EnemyAttackPlan): Extract<EnemyAttackPlan, { kind: 'volley' }> {
  expect(result.kind).toBe('volley');
  return result as Extract<EnemyAttackPlan, { kind: 'volley' }>;
}

function expectAngles(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((angle, index) => expect(actual[index]).toBeCloseTo(angle, 9));
}

/** Telegraph that started at 0 and is elapsed at `nowMs`. */
const WINDING_UP: EnemyAction = { kind: 'telegraph', sinceMs: 0 };

// ---------------------------------------------------------------------------
// Per-role step through the module interface
// ---------------------------------------------------------------------------

describe('stepEnemy — every role', () => {
  it('chaser: walks straight at a far player, 3.45 t/s × 100 ms = 0.345 tiles', () => {
    const state = enemy({ role: 'chaser', x: 2, y: 9 });
    const result = step({ state, player: { x: 20, y: 9 }, nowMs: 1000, deltaMs: 100 });

    expect(result).toMatchObject({ died: false, held: false, released: null, chargeSweep: null });
    expect(state.action.kind).toBe('walk');
    expect(state.position.x).toBeCloseTo(2.345, 6);
    expect(state.position.y).toBeCloseTo(9, 6);
  });

  it('chaser: the caller-composed speed multiplier scales the walk (0.5 → 0.1725 tiles)', () => {
    const state = enemy({ role: 'chaser', x: 2, y: 9 });
    step({ state, player: { x: 20, y: 9 }, nowMs: 1000, deltaMs: 100, speedMultiplier: 0.5 });
    expect(state.position.x).toBeCloseTo(2.1725, 6);
  });

  it('elite chaser: the 300 ms pounce wind-up releases a 7.8 t/s charge and reports its sweep', () => {
    const state = enemy({ role: 'chaser', elite: true, x: 8, y: 9, action: WINDING_UP });
    const result = step({ state, player: { x: 12, y: 9 }, nowMs: 310, deltaMs: 50 });

    expect(result.released).toBe('charge');
    expect(state.action.kind).toBe('charge');
    expect(state.actionStartedMs).toBe(310);
    expect(result.chargeSweep).not.toBeNull();
    expect(result.chargeSweep?.from).toEqual({ x: 8, y: 9 });
    expect(result.chargeSweep?.to.x).toBeCloseTo(8.39, 6);
    expect(result.chargeSweep?.to.y).toBeCloseTo(9, 6);
  });

  it('caster: off cooldown inside its 4–6 band it starts a telegraph and anchors the attack cycle', () => {
    const state = enemy({ role: 'caster', x: 10, y: 9, actionStartedMs: -10_000 });
    const result = step({ state, player: { x: 15, y: 9 }, nowMs: 1000 });

    expect(result.released).toBeNull();
    expect(state.action).toEqual({ kind: 'telegraph', sinceMs: 1000 });
    expect(state.actionStartedMs).toBe(1000);
  });

  it('caster: fireRateMult reaches the decision (1500 ms after the last attack: ×1 waits, ×2 attacks)', () => {
    const slow = enemy({ role: 'caster', x: 10, y: 9, actionStartedMs: 0 });
    step({ state: slow, player: { x: 15, y: 9 }, nowMs: 1500 });
    expect(slow.action.kind).toBe('idle');

    const fast = enemy({ role: 'caster', x: 10, y: 9, actionStartedMs: 0 });
    step({ state: fast, player: { x: 15, y: 9 }, nowMs: 1500, fireRateMult: 2 });
    expect(fast.action.kind).toBe('telegraph');
  });

  it('caster: the elapsed 500 ms telegraph releases a shot and stands still', () => {
    const state = enemy({ role: 'caster', x: 10, y: 9, action: WINDING_UP });
    const result = step({ state, player: { x: 15, y: 9 }, nowMs: 510 });

    expect(result.released).toBe('shot');
    expect(result.chargeSweep).toBeNull();
    expect(state.action.kind).toBe('idle');
    expect(state.actionStartedMs).toBe(510);
    expect(state.position).toEqual({ x: 10, y: 9 });
  });

  it('tank: the elapsed 700 ms telegraph releases an 8 t/s charge (0.4 tiles in 50 ms)', () => {
    const memory = mod().createEnemyStepMemory();
    const state = enemy({ role: 'tank', x: 8, y: 9, action: WINDING_UP });
    const result = step({ state, memory, player: { x: 14, y: 9 }, nowMs: 710, radiusTiles: 0.7 });

    expect(result.released).toBe('charge');
    expect(result.chargeSweep?.from).toEqual({ x: 8, y: 9 });
    expect(result.chargeSweep?.to.x).toBeCloseTo(8.4, 6);
    expect(state.position.x).toBeCloseTo(8.4, 6);
    expect(memory.chargeUntilMs).toBe(970);
    expect(memory.chargeHitDone).toBe(false);
  });

  it('elite tank: a running charge keeps its hit flag; the follow-up charge resets it', () => {
    const memory = mod().createEnemyStepMemory();
    memory.chargeUntilMs = 970;
    memory.chargeHitDone = true;
    const charging: EnemyAction = {
      kind: 'charge',
      direction: { x: 1, y: 0 },
      untilMs: 970,
      speedTilesPerSecond: 8,
      followUps: 1,
    };
    const state = enemy({ role: 'tank', elite: true, x: 8, y: 9, action: charging });

    step({ state, memory, player: { x: 14, y: 9 }, nowMs: 900, radiusTiles: 0.7 });
    expect(memory.chargeHitDone).toBe(true);
    expect(memory.chargeUntilMs).toBe(970);

    const result = step({ state, memory, player: { x: 14, y: 9 }, nowMs: 980, radiusTiles: 0.7 });
    expect(state.action.kind).toBe('charge');
    expect(memory.chargeUntilMs).toBe(1240);
    expect(memory.chargeHitDone).toBe(false);
    expect(result.chargeSweep).not.toBeNull();
  });

  it('sniper: the elapsed 900 ms telegraph releases a shot', () => {
    const state = enemy({ role: 'sniper', x: 4, y: 9, action: WINDING_UP });
    const result = step({ state, player: { x: 14, y: 9 }, nowMs: 910 });
    expect(result.released).toBe('shot');
    expect(state.action.kind).toBe('idle');
  });

  it.each(['splitter', 'splitling'] as const)(
    '%s: contact-only, walks at the player and never releases an attack',
    (role) => {
      const state = enemy({ role, x: 2, y: 9 });
      for (let frame = 0; frame < 20; frame += 1) {
        const result = step({ state, player: { x: 20, y: 9 }, nowMs: 1000 + frame * 50 });
        expect(result.released).toBeNull();
        expect(state.action.kind).toBe('walk');
      }
      expect(state.position.x).toBeGreaterThan(2);
      expect(state.position.y).toBeCloseTo(9, 6);
    },
  );

  it('bomber: the elapsed 900 ms telegraph releases a blast', () => {
    const state = enemy({ role: 'bomber', x: 10, y: 9, action: WINDING_UP });
    const result = step({ state, player: { x: 11, y: 9 }, nowMs: 910 });
    expect(result.released).toBe('blast');
    expect(state.action.kind).toBe('idle');
  });

  it('buffer: the elapsed 700 ms telegraph releases a buff', () => {
    const state = enemy({ role: 'buffer', x: 10, y: 9, action: WINDING_UP });
    const result = step({ state, player: { x: 15, y: 9 }, nowMs: 710 });
    expect(result.released).toBe('buff');
  });

  it('dasher: the elapsed 350 ms telegraph releases a 9.5 t/s charge (0.475 tiles in 50 ms)', () => {
    const state = enemy({ role: 'dasher', x: 8, y: 9, action: WINDING_UP });
    const result = step({ state, player: { x: 12, y: 9 }, nowMs: 360 });
    expect(result.released).toBe('charge');
    expect(result.chargeSweep?.to.x).toBeCloseTo(8.475, 6);
  });

  it('gunner: the elapsed 550 ms telegraph releases a shot', () => {
    const state = enemy({ role: 'gunner', x: 10, y: 9, action: WINDING_UP });
    const result = step({ state, player: { x: 16, y: 9 }, nowMs: 560 });
    expect(result.released).toBe('shot');
  });

  it('onRelease fires once, after the action is committed and before the enemy moves', () => {
    const state = enemy({ role: 'tank', x: 8, y: 9, action: WINDING_UP });
    const seen: { released: EnemyRelease; action: string; x: number }[] = [];
    step({
      state,
      player: { x: 14, y: 9 },
      nowMs: 710,
      radiusTiles: 0.7,
      onRelease: (released) => seen.push({ released, action: state.action.kind, x: state.position.x }),
    });
    expect(seen).toEqual([{ released: 'charge', action: 'charge', x: 8 }]);
  });
});

describe('stepEnemy — DoT ticks, death and knockback', () => {
  it('poison then burn tick through the caller, before the decision', () => {
    const dealt: number[] = [];
    const state = enemy({ role: 'chaser', x: 2, y: 9, health: 10 });
    const result = step({
      state,
      player: { x: 20, y: 9 },
      nowMs: 1000,
      dots: { poisonDamage: () => 1, burnDamage: () => 2 },
      dealDot: (amount) => {
        dealt.push(amount);
        state.health -= amount;
      },
    });
    expect(dealt).toEqual([1, 2]);
    expect(state.health).toBe(7);
    expect(result.died).toBe(false);
    expect(state.action.kind).toBe('walk');
  });

  it('a lethal poison tick ends the step: no burn tick, no decision, no movement', () => {
    const dealt: number[] = [];
    const state = enemy({ role: 'chaser', x: 2, y: 9, health: 1 });
    const result = step({
      state,
      player: { x: 20, y: 9 },
      nowMs: 1000,
      dots: { poisonDamage: () => 2, burnDamage: () => 2 },
      dealDot: (amount) => {
        dealt.push(amount);
        state.health = Math.max(0, state.health - amount);
      },
    });
    expect(dealt).toEqual([2]);
    expect(result).toMatchObject({ died: true, released: null, chargeSweep: null });
    expect(state.position).toEqual({ x: 2, y: 9 });
  });

  it("knockbackMode 'holds-action' (balance sim): DoT still ticks, the push replaces decision and walk", () => {
    const memory = mod().createEnemyStepMemory();
    memory.knockback = { direction: { x: 1, y: 0 }, speedTilesPerSecond: 10, remainingMs: 500 };
    const dealt: number[] = [];
    const state = enemy({ role: 'chaser', x: 5, y: 9, health: 10 });
    const result = step({
      state,
      memory,
      player: { x: 20, y: 9 },
      nowMs: 1000,
      deltaMs: 100,
      knockbackMode: 'holds-action',
      dots: { poisonDamage: () => 1, burnDamage: () => 0 },
      dealDot: (amount) => {
        dealt.push(amount);
        state.health -= amount;
      },
    });
    expect(dealt).toEqual([1]);
    expect(result).toMatchObject({ died: false, held: true, released: null, chargeSweep: null });
    expect(state.action.kind).toBe('idle');
    expect(state.position.x).toBeCloseTo(6, 6);
    expect(memory.knockback?.remainingMs).toBeCloseTo(400, 6);
  });

  it("knockbackMode 'after-move' (game): the enemy decides and walks, then the push applies on top", () => {
    const memory = mod().createEnemyStepMemory();
    memory.knockback = { direction: { x: 1, y: 0 }, speedTilesPerSecond: 10, remainingMs: 500 };
    const state = enemy({ role: 'chaser', x: 5, y: 9 });
    const result = step({
      state,
      memory,
      player: { x: 25, y: 9 },
      nowMs: 1000,
      deltaMs: 100,
      knockbackMode: 'after-move',
    });
    expect(result.held).toBe(false);
    expect(state.action.kind).toBe('walk');
    expect(state.position.x).toBeCloseTo(6.345, 6);
  });

  it('a spent knockback clears itself from memory', () => {
    const memory = mod().createEnemyStepMemory();
    memory.knockback = { direction: { x: 1, y: 0 }, speedTilesPerSecond: 10, remainingMs: 50 };
    const state = enemy({ role: 'chaser', x: 5, y: 9 });
    step({ state, memory, player: { x: 25, y: 9 }, nowMs: 1000, deltaMs: 100, knockbackMode: 'holds-action' });
    expect(memory.knockback).toBeNull();
  });

  it('createEnemyStepMemory starts with no charge, no hit and no knockback', () => {
    expect(mod().createEnemyStepMemory()).toEqual({
      chargeUntilMs: -1,
      chargeHitDone: false,
      knockback: null,
    });
  });
});

// ---------------------------------------------------------------------------
// Role → attack dispatch (exists once)
// ---------------------------------------------------------------------------

describe('planEnemyAttack — role → volley/blast/aura dispatch', () => {
  const player = { x: 15, y: 9 };

  it('caster Ch1: one 6.2 t/s bullet aimed at the player, 18 damage', () => {
    const state = enemy({ role: 'caster', x: 10, y: 9 });
    const { volley, gunnerFollowUp } = volleyOf(plan({ state, released: 'shot', player, nowMs: 510 }));
    expectAngles(volley.angles, [0]);
    expect(volley.speedTilesPerSecond).toBeCloseTo(6.2, 9);
    expect(volley.damage).toBe(18);
    expect(volley.origin).toEqual({ x: 10, y: 9 });
    expect(volley.aimTarget).toEqual(player);
    expect(volley.role).toBe('caster');
    expect(gunnerFollowUp).toBeNull();
  });

  it('elite caster Ch1: 3-shot fan 0.22 rad apart, 27 damage', () => {
    const state = enemy({ role: 'caster', elite: true, x: 10, y: 9 });
    const { volley } = volleyOf(plan({ state, released: 'shot', player, nowMs: 510 }));
    expectAngles(volley.angles, [-0.22, 0, 0.22]);
    expect(volley.damage).toBe(27);
  });

  it('caster Ch3: 2-shot burst; elite caster Ch4: 4-shot volley', () => {
    const regular = enemy({ role: 'caster', x: 10, y: 9 });
    expectAngles(volleyOf(plan({ state: regular, released: 'shot', player, nowMs: 0, chapter: 3 })).volley.angles, [
      -0.11, 0.11,
    ]);
    const elite = enemy({ role: 'caster', elite: true, x: 10, y: 9 });
    expectAngles(volleyOf(plan({ state: elite, released: 'shot', player, nowMs: 0, chapter: 4 })).volley.angles, [
      -0.33, -0.11, 0.11, 0.33,
    ]);
  });

  it('damageMult (Ascension/Endless) scales volley damage: caster 18 × 2 = 36', () => {
    const state = enemy({ role: 'caster', x: 10, y: 9 });
    expect(volleyOf(plan({ state, released: 'shot', player, nowMs: 0, damageMult: 2 })).volley.damage).toBe(36);
  });

  it('singleShotJitter (balance sim) replaces a lone caster angle and is not consulted for a fan', () => {
    let calls = 0;
    const jitter = (): number => {
      calls += 1;
      return 0.05;
    };
    const regular = enemy({ role: 'caster', x: 10, y: 9 });
    const lone = volleyOf(plan({ state: regular, released: 'shot', player, nowMs: 0, singleShotJitter: jitter }));
    expectAngles(lone.volley.angles, [0.05]);
    expect(calls).toBe(1);

    const elite = enemy({ role: 'caster', elite: true, x: 10, y: 9 });
    const fan = volleyOf(plan({ state: elite, released: 'shot', player, nowMs: 0, singleShotJitter: jitter }));
    expectAngles(fan.volley.angles, [-0.22, 0, 0.22]);
    expect(calls).toBe(1);
  });

  it('sniper: exactly one 13.5 t/s bullet at the player, 25 damage', () => {
    const state = enemy({ role: 'sniper', x: 4, y: 9 });
    const { volley, gunnerFollowUp } = volleyOf(plan({ state, released: 'shot', player, nowMs: 910 }));
    expectAngles(volley.angles, [0]);
    expect(volley.speedTilesPerSecond).toBeCloseTo(13.5, 9);
    expect(volley.damage).toBe(25);
    expect(volley.aimTarget).toEqual(player);
    expect(volley.role).toBe('sniper');
    expect(gunnerFollowUp).toBeNull();
  });

  it('gunner Ch1: 3 lanes 0.22 rad apart at 7.5 t/s, no follow-up; Ch3: 5 lanes', () => {
    const state = enemy({ role: 'gunner', x: 10, y: 9 });
    const ch1 = volleyOf(plan({ state, released: 'shot', player, nowMs: 560 }));
    expectAngles(ch1.volley.angles, [-0.22, 0, 0.22]);
    expect(ch1.volley.speedTilesPerSecond).toBeCloseTo(7.5, 9);
    expect(ch1.volley.damage).toBe(18);
    expect(ch1.volley.role).toBe('gunner');
    expect(ch1.gunnerFollowUp).toBeNull();

    const ch3 = volleyOf(plan({ state, released: 'shot', player, nowMs: 560, chapter: 3 }));
    expectAngles(ch3.volley.angles, [-0.44, -0.22, 0, 0.22, 0.44]);
  });

  it('elite gunner: a follow-up volley 260 ms later, every lane shifted by half a step', () => {
    const state = enemy({ role: 'gunner', elite: true, x: 10, y: 9, id: 'g1' });
    const { volley, gunnerFollowUp } = volleyOf(plan({ state, released: 'shot', player, nowMs: 1000 }));
    expect(volley.damage).toBe(27);
    expect(gunnerFollowUp).not.toBeNull();
    expect(gunnerFollowUp?.enemyId).toBe('g1');
    expect(gunnerFollowUp?.triggerAtMs).toBe(1260);
    expect(gunnerFollowUp?.damage).toBe(27);
    expectAngles(gunnerFollowUp?.angles ?? [], [-0.11, 0.11, 0.33]);
  });

  it('bomber: a 2.6-tile blast of 30 on its own position, no follow-up', () => {
    const state = enemy({ role: 'bomber', x: 10, y: 9 });
    const result = plan({ state, released: 'blast', player, nowMs: 910 });
    expect(result.kind).toBe('blast');
    if (result.kind !== 'blast') return;
    expect(result.spec.center).toEqual({ x: 10, y: 9 });
    expect(result.spec.radiusTiles).toBeCloseTo(2.6, 9);
    expect(result.spec.damage).toBe(30);
    expect(result.followUp).toBeNull();
  });

  it('elite bomber: 3.51-tile blast of 45 plus a 3.12-tile pulse 450 ms later; damageMult 2 → 60', () => {
    const state = enemy({ role: 'bomber', elite: true, x: 10, y: 9 });
    const result = plan({ state, released: 'blast', player, nowMs: 1000 });
    expect(result.kind).toBe('blast');
    if (result.kind !== 'blast') return;
    expect(result.spec.radiusTiles).toBeCloseTo(3.51, 9);
    expect(result.spec.damage).toBe(45);
    expect(result.followUp?.triggerAtMs).toBe(1450);
    expect(result.followUp?.radiusTiles).toBeCloseTo(3.12, 9);

    const regular = enemy({ role: 'bomber', x: 10, y: 9 });
    const doubled = plan({ state: regular, released: 'blast', player, nowMs: 0, damageMult: 2 });
    expect(doubled.kind === 'blast' ? doubled.spec.damage : null).toBe(60);
  });

  it('buffer with an ally in its 6-tile radius: a ×1.35 haste aura for 3500 ms', () => {
    const state = enemy({ role: 'buffer', x: 10, y: 9, id: 'u' });
    const ally = enemy({ role: 'chaser', x: 12, y: 9, id: 'a' });
    const result = plan({ state, released: 'buff', player, nowMs: 1000, livingEnemies: [state, ally] });
    expect(result.kind).toBe('aura');
    if (result.kind !== 'aura') return;
    expect(result.pulse.affectedIds).toEqual(['a']);
    expect(result.pulse.speedMultiplier).toBeCloseTo(1.35, 9);
    expect(result.pulse.untilMs).toBe(4500);
  });

  it('solo buffer: one 5 t/s defensive orb of 15 from its own position; elite: 3 orbs 0.28 rad apart, 23', () => {
    const state = enemy({ role: 'buffer', x: 10, y: 9 });
    const { volley } = volleyOf(plan({ state, released: 'buff', player, nowMs: 1000 }));
    expectAngles(volley.angles, [0]);
    expect(volley.speedTilesPerSecond).toBeCloseTo(5, 9);
    expect(volley.damage).toBe(15);
    expect(volley.origin).toEqual({ x: 10, y: 9 });
    expect(volley.aimTarget).toEqual(player);
    expect(volley.role).toBe('buffer');

    const elite = enemy({ role: 'buffer', elite: true, x: 10, y: 9 });
    const fan = volleyOf(plan({ state: elite, released: 'buff', player, nowMs: 1000 }));
    expectAngles(fan.volley.angles, [-0.28, 0, 0.28]);
    expect(fan.volley.damage).toBe(23);
  });

  it('a charge release, or a "shot" from a role with no ranged attack, plans nothing', () => {
    const tank = enemy({ role: 'tank', x: 8, y: 9 });
    expect(plan({ state: tank, released: 'charge', player, nowMs: 0 }).kind).toBe('none');
    expect(plan({ state: tank, released: 'shot', player, nowMs: 0 }).kind).toBe('none');
    const chaser = enemy({ role: 'chaser', elite: true, x: 8, y: 9 });
    expect(plan({ state: chaser, released: 'shot', player, nowMs: 0 }).kind).toBe('none');
  });
});

describe('isMeleeRole', () => {
  it('chaser, tank, splitter, splitling and dasher deal contact damage; the shooters do not', () => {
    const m = mod();
    for (const role of ['chaser', 'tank', 'splitter', 'splitling', 'dasher'] as const) {
      expect(m.isMeleeRole(role), role).toBe(true);
    }
    for (const role of ['caster', 'sniper', 'gunner', 'bomber', 'buffer'] as const) {
      expect(m.isMeleeRole(role), role).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Wiring: EnemyView is presentation only; the dispatch exists once
// ---------------------------------------------------------------------------

function source(url: URL): string {
  return readFileSync(url, 'utf8');
}

const IMPORTS_STEP = /from\s+['"][./]*(?:assets\/scripts\/)?core\/enemies\/enemy-step['"]/;

describe('wiring', () => {
  it('enemy-step.ts lives under core/enemies with a typescript .meta', () => {
    expect(existsSync(STEP_PATH), 'core/enemies/enemy-step.ts').toBe(true);
    expect(existsSync(STEP_META_PATH), 'core/enemies/enemy-step.ts.meta').toBe(true);
    const meta = JSON.parse(readFileSync(STEP_META_PATH, 'utf8')) as { importer?: string; uuid?: string };
    expect(meta.importer).toBe('typescript');
    expect(meta.uuid).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('EnemyView holds no AI/timing rules: it calls stepEnemy instead', () => {
    const view = source(ENEMY_VIEW_PATH);
    for (const rule of [
      /decideAction\s*\(/,
      /attackReleasedForRole\s*\(/,
      /nextActionStartedMs\s*\(/,
      /walkTowards\s*\(/,
      /moveWithCollision\s*\(/,
      /stepKnockback\s*\(/,
      /startKnockback\s*\(/,
      /staggerAfterHit\s*\(/,
      /poisonDamage\s*\(/,
      /burnDamage\s*\(/,
      /speedFor\s*\(/,
      /chargeUntilMs/,
      /role\s*===\s*'splitling'/,
    ]) {
      expect(view, `enemy-view.ts still contains ${String(rule)}`).not.toMatch(rule);
    }
    expect(view).toMatch(IMPORTS_STEP);
    expect(view).toMatch(/stepEnemy\s*\(/);
  });

  it('the combat loop dispatches released attacks through planEnemyAttack only', () => {
    const loop = source(COMBAT_LOOP_PATH);
    for (const rule of [
      /casterShotPlan\s*\(/,
      /sniperShotPlan\s*\(/,
      /gunnerShotPlan\s*\(/,
      /scheduleGunnerFollowUp\s*\(/,
      /eliteVolleyAngles\s*\(/,
      /resolveBufferPulse\s*\(/,
      /bomberBlastSpec\s*\(/,
      /scheduleFollowUpBlast\s*\(/,
    ]) {
      expect(loop, `combat-loop.ts still contains ${String(rule)}`).not.toMatch(rule);
    }
    expect(loop).toMatch(IMPORTS_STEP);
    expect(loop).toMatch(/planEnemyAttack\s*\(/);
  });

  it('the balance sim steps enemies and dispatches attacks through the same module', () => {
    const sim = source(SIM_PATH);
    for (const rule of [
      /decideAction\s*\(/,
      /attackReleasedForRole\s*\(/,
      /nextActionStartedMs\s*\(/,
      /casterShotPlan\s*\(/,
      /sniperShotPlan\s*\(/,
      /gunnerShotPlan\s*\(/,
      /scheduleGunnerFollowUp\s*\(/,
      /resolveBufferPulse\s*\(/,
      /bomberBlastSpec\s*\(/,
      /scheduleFollowUpBlast\s*\(/,
      /function\s+advanceEnemy\b/,
      /role\s*===\s*'splitling'/,
    ]) {
      expect(sim, `sim/run-simulation.ts still contains ${String(rule)}`).not.toMatch(rule);
    }
    expect(sim).toMatch(IMPORTS_STEP);
    expect(sim).toMatch(/stepEnemy\s*\(/);
    expect(sim).toMatch(/planEnemyAttack\s*\(/);
  });
});
