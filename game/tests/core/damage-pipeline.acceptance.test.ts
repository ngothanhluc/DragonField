import { existsSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * Acceptance for the shared player-damage pipeline: apply status → execute threshold → status
 * damage bonus → take damage → report, in one core module used by every bullet/Arcane Nova hit in
 * the combat loop and by both simulations.
 *
 * The sim drifted because it read "afflicted" *before* applying the hit's status, so the first
 * hit on a fresh target never got `statusDamageBonus`; the game applies the status first.
 */

const GAME_DIR = new URL("../../", import.meta.url);
const PIPELINE_PATH = new URL("assets/scripts/core/combat/damage-pipeline.ts", GAME_DIR);
const PIPELINE_META_PATH = new URL(
  "assets/scripts/core/combat/damage-pipeline.ts.meta",
  GAME_DIR,
);
const COMBAT_LOOP_PATH = new URL("assets/scripts/game/combat-loop.ts", GAME_DIR);
const SIM_PATHS = [
  new URL("sim/run-simulation.ts", GAME_DIR),
  new URL("sim/boss-run.ts", GAME_DIR),
] as const;

interface FakeStats {
  readonly executeThreshold: number;
  readonly executeBonus: number;
  readonly statusDamageBonus: number;
}

/** The agreed contract of `core/combat/damage-pipeline.ts` (kept local so this file typechecks while red). */
interface DamageTarget {
  readonly health: number;
  readonly maxHealth: number;
  applyStatus(nowMs: number): void;
  hasAnyStatus(nowMs: number): boolean;
  takeDamage(amount: number, nowMs: number): void;
}

interface PlayerDamageResult {
  readonly damage: number;
  readonly executeApplied: boolean;
}

type DealPlayerDamage = (
  target: DamageTarget,
  stats: FakeStats,
  baseDamage: number,
  nowMs: number,
  report: (damage: number) => void,
) => PlayerDamageResult;

let dealPlayerDamage: DealPlayerDamage | undefined;

beforeAll(async () => {
  try {
    const mod = (await import(
      "../../assets/scripts/core/combat/damage-pipeline"
    )) as unknown as { dealPlayerDamage?: DealPlayerDamage };
    dealPlayerDamage = mod.dealPlayerDamage;
  } catch {
    dealPlayerDamage = undefined;
  }
});

function pipeline(): DealPlayerDamage {
  expect(
    dealPlayerDamage,
    "core/combat/damage-pipeline.ts must export dealPlayerDamage(target, stats, baseDamage, nowMs, report)",
  ).toBeTypeOf("function");
  return dealPlayerDamage as DealPlayerDamage;
}

/**
 * A target that logs every pipeline call. `inflicts` = whether this hit's `applyStatus` actually
 * afflicts it (Freeze/Poison/Burn); `alreadyAfflicted` = it was afflicted before the hit.
 */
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

const STATS: FakeStats = { executeThreshold: 0.3, executeBonus: 1, statusDamageBonus: 0.35 };

describe("dealPlayerDamage (core/combat/damage-pipeline)", () => {
  it("applies the hit's status first, so a fresh target gets the status bonus on that same hit", () => {
    const target = fakeTarget({ health: 10, maxHealth: 10, inflicts: true });
    const reported: number[] = [];
    const result = pipeline()(target, STATS, 4, 1000, (d) => reported.push(d));

    // 4 × (1 + 0.35) = 5.4 — the sim's old order gave 4 here.
    expect(result.damage).toBeCloseTo(5.4, 9);
    expect(result.executeApplied).toBe(false);
    expect(target.log).toEqual(["applyStatus@1000", "takeDamage:5.4000@1000"]);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toBeCloseTo(5.4, 9);
  });

  it("execute then status bonus: a low-health afflicted target takes 4 × 2 × 1.35 = 10.8", () => {
    const target = fakeTarget({ health: 2, maxHealth: 10, inflicts: true });
    const reported: number[] = [];
    const result = pipeline()(target, STATS, 4, 50, (d) => reported.push(d));

    expect(result.damage).toBeCloseTo(10.8, 9);
    expect(result.executeApplied).toBe(true);
    expect(target.log).toEqual(["applyStatus@50", "takeDamage:10.8000@50"]);
    expect(reported).toEqual([result.damage]);
  });

  it("reads the execute threshold from health before the hit, not after", () => {
    // 4/10 = 0.4 ≥ 0.3: no execute. Reading health after the 4-damage hit (0) would wrongly execute.
    const target = fakeTarget({ health: 4, maxHealth: 10, inflicts: true });
    const result = pipeline()(target, STATS, 4, 0, () => undefined);

    expect(result.executeApplied).toBe(false);
    expect(result.damage).toBeCloseTo(5.4, 9);
  });

  it("no bonus when the hit afflicts nothing and the target was clean", () => {
    const target = fakeTarget({ health: 10, maxHealth: 10, inflicts: false });
    const reported: number[] = [];
    const result = pipeline()(target, STATS, 4, 0, (d) => reported.push(d));

    expect(result.damage).toBe(4);
    expect(reported).toEqual([4]);
    expect(target.log).toEqual(["applyStatus@0", "takeDamage:4.0000@0"]);
  });

  it("an already-afflicted target gets the bonus even when this hit carries no status", () => {
    const target = fakeTarget({
      health: 10,
      maxHealth: 10,
      inflicts: false,
      alreadyAfflicted: true,
    });
    expect(pipeline()(target, STATS, 4, 0, () => undefined).damage).toBeCloseTo(5.4, 9);
  });

  it("no statusDamageBonus and no execute stats: the base damage passes through unchanged", () => {
    const target = fakeTarget({ health: 1, maxHealth: 10, inflicts: true });
    const plain: FakeStats = { executeThreshold: 0, executeBonus: 0, statusDamageBonus: 0 };
    const result = pipeline()(target, plain, 3, 0, () => undefined);

    expect(result.damage).toBe(3);
    expect(result.executeApplied).toBe(false);
  });
});

function readText(url: URL): string {
  try {
    return readFileSync(url, "utf8");
  } catch {
    return "";
  }
}

const IMPORTS_PIPELINE = /from\s+["'][^"']*core\/combat\/damage-pipeline["']/;

describe("one pipeline, used by the game and the simulation", () => {
  it("damage-pipeline.ts exists under core/combat with a typescript .meta", () => {
    expect(existsSync(PIPELINE_PATH), "core/combat/damage-pipeline.ts").toBe(true);
    const meta = JSON.parse(readText(PIPELINE_META_PATH) || "{}") as {
      importer?: string;
      uuid?: string;
    };
    expect(meta.importer).toBe("typescript");
    expect(meta.uuid).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("the combat loop has no inline copy left: it calls the pipeline instead", () => {
    const source = readText(COMBAT_LOOP_PATH);
    expect(source).not.toBe("");
    expect(source).not.toMatch(/damageAfterExecute\s*\(/);
    expect(source).not.toMatch(/damageWithStatusBonus\s*\(/);
    expect(source).toMatch(IMPORTS_PIPELINE);
    // Bullet → boss, bullet → mob, Arcane Nova → mob, Arcane Nova → boss.
    expect(source.match(/dealPlayerDamage\s*\(/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
  });

  it.each(SIM_PATHS.map((url) => [url.pathname.split("/game/")[1] ?? url.pathname, url]))(
    "%s computes player damage only through the pipeline",
    (_name, url) => {
      const source = readText(url as URL);
      expect(source).not.toBe("");
      expect(source).not.toMatch(/damageAfterExecute\s*\(/);
      expect(source).not.toMatch(/damageWithStatusBonus\s*\(/);
      expect(source).not.toMatch(/statusDamageBonus/);
      expect(source).toMatch(IMPORTS_PIPELINE);
      expect(source).toMatch(/dealPlayerDamage\s*\(/);
    },
  );
});
