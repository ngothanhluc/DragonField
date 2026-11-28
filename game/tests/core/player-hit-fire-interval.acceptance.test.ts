/**
 * The player hit rule (i-frames, then Qi shield, then Shield charge, then Iron Skin roll, then
 * health) and the fire-interval rule (post-dash window, fire-rate bonus, class-skill buff) live
 * once in core. The player controller, the combat loop and both simulations call them instead of
 * carrying their own copies, so the balance gate (ADR-013) measures the game the player plays.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { HealthState } from "../../assets/scripts/core/combat/health";
import { ShieldCharger } from "../../assets/scripts/core/combat/shield";
import type * as PlayerHitApi from "../../assets/scripts/core/combat/player-hit";
import type * as FireIntervalApi from "../../assets/scripts/core/combat/fire-interval";

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME = join(HERE, "..", "..");
const CORE_COMBAT = join(GAME, "assets", "scripts", "core", "combat");
const PLAYER_HIT_FILE = join(CORE_COMBAT, "player-hit.ts");
const FIRE_INTERVAL_FILE = join(CORE_COMBAT, "fire-interval.ts");

let playerHit: typeof PlayerHitApi | undefined;
let fireInterval: typeof FireIntervalApi | undefined;

beforeAll(async () => {
  try {
    playerHit = await import("../../assets/scripts/core/combat/player-hit");
  } catch {
    playerHit = undefined;
  }
  try {
    fireInterval =
      await import("../../assets/scripts/core/combat/fire-interval");
  } catch {
    fireInterval = undefined;
  }
});

function hitRule(): typeof PlayerHitApi {
  expect(
    playerHit,
    "core/combat/player-hit.ts must exist and export resolvePlayerHit",
  ).toBeDefined();
  return playerHit as typeof PlayerHitApi;
}

function fireRule(): typeof FireIntervalApi {
  expect(
    fireInterval,
    "core/combat/fire-interval.ts must exist and export fireDeltaMs + extendPostDashWindow",
  ).toBeDefined();
  return fireInterval as typeof FireIntervalApi;
}

/** An rng that returns the given rolls in order and records how many were drawn. */
function scriptedRng(...rolls: number[]): {
  next(): number;
  readonly drawn: number;
} {
  let drawn = 0;
  return {
    next(): number {
      const roll = rolls[drawn];
      drawn += 1;
      if (roll === undefined)
        throw new Error("rng drawn more often than the test scripted");
      return roll;
    },
    get drawn(): number {
      return drawn;
    },
  };
}

function qiShield(ready: boolean): {
  consumeQiShield(): boolean;
  readonly consumed: number;
} {
  let charged = ready;
  let consumed = 0;
  return {
    consumeQiShield(): boolean {
      if (!charged) return false;
      charged = false;
      consumed += 1;
      return true;
    },
    get consumed(): number {
      return consumed;
    },
  };
}

const NOW = 10_000;

function freshHealth(): HealthState {
  return new HealthState({ playerBaseMaxHp: 100, invulnerabilityMs: 800 });
}

describe("player hit rule: i-frames → Qi shield → Shield → Iron Skin → health", () => {
  it("a Shield charge blocks before the Iron Skin roll: no rng draw, no hp lost, no i-frame", () => {
    const { resolvePlayerHit } = hitRule();
    const health = freshHealth();
    const shield = new ShieldCharger(1, 20_000);
    const rng = scriptedRng(0);

    const outcome = resolvePlayerHit({
      nowMs: NOW,
      amount: 25,
      health,
      shield,
      stats: { damageReductionChance: 0.6, invulnerabilityMs: 800 },
      rng,
    });

    expect(outcome.kind).toBe("shield");
    expect(shield.charges).toBe(0);
    expect(rng.drawn).toBe(0);
    expect(health.current).toBe(100);
    expect(health.isInvulnerable(NOW + 1)).toBe(false);
  });

  it("with the Shield spent, a winning Iron Skin roll wards the hit and grants min(350, i-frame) ms", () => {
    const { resolvePlayerHit } = hitRule();
    const health = freshHealth();
    const shield = new ShieldCharger(0, 0);
    const rng = scriptedRng(0.5);

    const outcome = resolvePlayerHit({
      nowMs: NOW,
      amount: 25,
      health,
      shield,
      stats: { damageReductionChance: 0.6, invulnerabilityMs: 800 },
      rng,
    });

    expect(outcome.kind).toBe("ward");
    expect(rng.drawn).toBe(1);
    expect(health.current).toBe(100);
    expect(health.isInvulnerable(NOW + 349)).toBe(true);
    expect(health.isInvulnerable(NOW + 350)).toBe(false);
  });

  it("the Iron Skin ward i-frame is the hit i-frame when that is shorter than 350 ms", () => {
    const { resolvePlayerHit } = hitRule();
    const health = freshHealth();

    const outcome = resolvePlayerHit({
      nowMs: NOW,
      amount: 25,
      health,
      shield: new ShieldCharger(0, 0),
      stats: { damageReductionChance: 0.6, invulnerabilityMs: 200 },
      rng: scriptedRng(0.1),
    });

    expect(outcome.kind).toBe("ward");
    expect(health.isInvulnerable(NOW + 199)).toBe(true);
    expect(health.isInvulnerable(NOW + 200)).toBe(false);
  });

  it("a losing Iron Skin roll lets the hit reach health", () => {
    const { resolvePlayerHit } = hitRule();
    const health = freshHealth();
    const rng = scriptedRng(0.7);

    const outcome = resolvePlayerHit({
      nowMs: NOW,
      amount: 25,
      health,
      shield: new ShieldCharger(0, 0),
      stats: { damageReductionChance: 0.6, invulnerabilityMs: 800 },
      rng,
    });

    expect(outcome).toEqual({ kind: "hit", hp: 75, dead: false });
    expect(rng.drawn).toBe(1);
    expect(health.current).toBe(75);
    expect(health.isInvulnerable(NOW + 799)).toBe(true);
  });

  it("with no Iron Skin chance the rng is never drawn (the sims keep their random stream)", () => {
    const { resolvePlayerHit } = hitRule();
    const health = freshHealth();
    const rng = scriptedRng();

    const outcome = resolvePlayerHit({
      nowMs: NOW,
      amount: 30,
      health,
      shield: new ShieldCharger(0, 0),
      stats: { damageReductionChance: 0, invulnerabilityMs: 800 },
      rng,
    });

    expect(outcome).toEqual({ kind: "hit", hp: 70, dead: false });
    expect(rng.drawn).toBe(0);
  });

  it("a lethal hit reports death", () => {
    const { resolvePlayerHit } = hitRule();
    const health = new HealthState(
      { playerBaseMaxHp: 100, invulnerabilityMs: 800 },
      20,
    );

    const outcome = resolvePlayerHit({
      nowMs: NOW,
      amount: 25,
      health,
      shield: new ShieldCharger(0, 0),
      stats: { damageReductionChance: 0, invulnerabilityMs: 800 },
      rng: scriptedRng(),
    });

    expect(outcome).toEqual({ kind: "hit", hp: 0, dead: true });
    expect(health.isDead).toBe(true);
  });

  it("during i-frames the hit is ignored: Qi shield, Shield and Iron Skin are all kept", () => {
    const { resolvePlayerHit } = hitRule();
    const health = freshHealth();
    health.grantInvulnerability(NOW, 220);
    const shield = new ShieldCharger(1, 20_000);
    const qi = qiShield(true);
    const rng = scriptedRng(0);

    const outcome = resolvePlayerHit({
      nowMs: NOW + 100,
      amount: 25,
      health,
      shield,
      stats: { damageReductionChance: 0.6, invulnerabilityMs: 800 },
      rng,
      qiShield: qi,
    });

    expect(outcome.kind).toBe("ignored");
    expect(qi.consumed).toBe(0);
    expect(shield.charges).toBe(1);
    expect(rng.drawn).toBe(0);
    expect(health.current).toBe(100);
  });

  it("a dead player ignores further hits", () => {
    const { resolvePlayerHit } = hitRule();
    const health = new HealthState(
      { playerBaseMaxHp: 100, invulnerabilityMs: 800 },
      0,
    );
    const shield = new ShieldCharger(1, 20_000);

    const outcome = resolvePlayerHit({
      nowMs: NOW,
      amount: 25,
      health,
      shield,
      stats: { damageReductionChance: 0, invulnerabilityMs: 800 },
      rng: scriptedRng(),
    });

    expect(outcome.kind).toBe("ignored");
    expect(shield.charges).toBe(1);
  });

  it("a charged Qi shield absorbs the hit before the Shield charge", () => {
    const { resolvePlayerHit } = hitRule();
    const health = freshHealth();
    const shield = new ShieldCharger(1, 20_000);
    const qi = qiShield(true);

    const first = resolvePlayerHit({
      nowMs: NOW,
      amount: 25,
      health,
      shield,
      stats: { damageReductionChance: 0, invulnerabilityMs: 800 },
      rng: scriptedRng(),
      qiShield: qi,
    });

    expect(first.kind).toBe("qi-shield");
    expect(qi.consumed).toBe(1);
    expect(shield.charges).toBe(1);
    expect(health.current).toBe(100);

    const second = resolvePlayerHit({
      nowMs: NOW + 16,
      amount: 25,
      health,
      shield,
      stats: { damageReductionChance: 0, invulnerabilityMs: 800 },
      rng: scriptedRng(),
      qiShield: qi,
    });

    expect(second.kind).toBe("shield");
    expect(shield.charges).toBe(0);
    expect(health.current).toBe(100);
  });
});

describe("fire-interval rule: post-dash × fire-rate bonus × class-skill buff", () => {
  const POST_DASH = { bonus: 0.5, durationMs: 1_000 } as const;

  it("with nothing active the fire clock advances by the frame delta", () => {
    const { fireDeltaMs } = fireRule();
    expect(
      fireDeltaMs({
        deltaMs: 16,
        nowMs: NOW,
        postDashUntilMs: Number.NEGATIVE_INFINITY,
        stats: {},
      }),
    ).toBe(16);
  });

  it("the post-dash bonus applies strictly before the window ends", () => {
    const { fireDeltaMs } = fireRule();
    const stats = { postDashFireRate: POST_DASH };
    expect(
      fireDeltaMs({ deltaMs: 16, nowMs: NOW, postDashUntilMs: NOW + 1, stats }),
    ).toBe(24);
    expect(
      fireDeltaMs({ deltaMs: 16, nowMs: NOW, postDashUntilMs: NOW, stats }),
    ).toBe(16);
  });

  it("an open window without the post-dash stat changes nothing", () => {
    const { fireDeltaMs } = fireRule();
    expect(
      fireDeltaMs({
        deltaMs: 16,
        nowMs: NOW,
        postDashUntilMs: NOW + 500,
        stats: {},
      }),
    ).toBe(16);
  });

  it("post-dash, the fire-rate bonus and a live class-skill buff stack multiplicatively", () => {
    const { fireDeltaMs } = fireRule();
    const stats = { postDashFireRate: POST_DASH };
    // 16 × 1.5 (post-dash) × 1.25 (smoke zone) × 2 (class-skill buff) = 60
    expect(
      fireDeltaMs({
        deltaMs: 16,
        nowMs: NOW,
        postDashUntilMs: NOW + 500,
        stats,
        fireRateBonus: 0.25,
        classBuff: { fireRateMult: 2, untilMs: NOW + 1 },
      }),
    ).toBe(60);
    // The buff ends at `untilMs`: 16 × 1.5 × 1.25 = 30
    expect(
      fireDeltaMs({
        deltaMs: 16,
        nowMs: NOW,
        postDashUntilMs: NOW + 500,
        stats,
        fireRateBonus: 0.25,
        classBuff: { fireRateMult: 2, untilMs: NOW },
      }),
    ).toBe(30);
  });

  it("keeps the old copies’ multiplication order so sim:table stays bit-identical", () => {
    const { fireDeltaMs } = fireRule();
    // Old run-simulation expression: SIM_STEP_MS * postDashBonus * (1 + smokeFireBonus) * classSkillFireRateMult()
    const legacy = 33 * (1 + 0.3) * (1 + 0.15) * 1.4;
    expect(
      fireDeltaMs({
        deltaMs: 33,
        nowMs: NOW,
        postDashUntilMs: NOW + 1,
        stats: { postDashFireRate: { bonus: 0.3, durationMs: 900 } },
        fireRateBonus: 0.15,
        classBuff: { fireRateMult: 1.4, untilMs: NOW + 1 },
      }),
    ).toBe(legacy);
  });

  it("negative bonuses never slow the fire clock", () => {
    const { fireDeltaMs } = fireRule();
    expect(
      fireDeltaMs({
        deltaMs: 16,
        nowMs: NOW,
        postDashUntilMs: NOW + 500,
        stats: { postDashFireRate: { bonus: -0.5, durationMs: 1_000 } },
        fireRateBonus: -0.5,
      }),
    ).toBe(16);
  });

  it("a dash opens or extends the post-dash window, never shortens it", () => {
    const { extendPostDashWindow } = fireRule();
    const stats = { postDashFireRate: POST_DASH };
    expect(extendPostDashWindow(Number.NEGATIVE_INFINITY, 200, stats)).toBe(
      1_200,
    );
    expect(extendPostDashWindow(1_500, 200, stats)).toBe(1_500);
    expect(extendPostDashWindow(900, 200, stats)).toBe(1_200);
    expect(extendPostDashWindow(Number.NEGATIVE_INFINITY, 200, {})).toBe(
      Number.NEGATIVE_INFINITY,
    );
    expect(
      extendPostDashWindow(Number.NEGATIVE_INFINITY, 200, {
        postDashFireRate: { bonus: 0.5, durationMs: 0 },
      }),
    ).toBe(Number.NEGATIVE_INFINITY);
  });
});

describe("exactly one implementation of each rule", () => {
  /** The adapters and the sims: none may carry its own copy of either rule. */
  const CALLER_DIRS = [
    join(GAME, "assets", "scripts", "game"),
    join(GAME, "sim"),
  ];
  /** Rule internals that only the two core rule files may touch. */
  const RULE_INTERNALS = [
    ".tryBlock(",
    ".consumeQiShield(",
    "damageReductionChance",
    "postDashFireRate",
  ] as const;

  function tsFiles(dir: string): string[] {
    if (!existsSync(dir)) return [];
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return tsFiles(path);
      return name.endsWith(".ts") ? [path] : [];
    });
  }

  it("the adapters and sims no longer touch the rule internals", () => {
    const offenders = CALLER_DIRS.flatMap(tsFiles).flatMap((file) => {
      const source = readFileSync(file, "utf8");
      return RULE_INTERNALS.filter((needle) => source.includes(needle)).map(
        (needle) => `${relative(GAME, file)}: ${needle}`,
      );
    });
    expect(offenders).toEqual([]);
  });

  it("the core rule files own those internals", () => {
    const hit = existsSync(PLAYER_HIT_FILE)
      ? readFileSync(PLAYER_HIT_FILE, "utf8")
      : "";
    const fire = existsSync(FIRE_INTERVAL_FILE)
      ? readFileSync(FIRE_INTERVAL_FILE, "utf8")
      : "";
    expect(hit).toContain(".tryBlock(");
    expect(hit).toContain(".consumeQiShield(");
    expect(hit).toContain("damageReductionChance");
    expect(fire).toContain("postDashFireRate");
  });

  it.each([
    [
      "assets/scripts/game/player-controller.ts",
      ["resolvePlayerHit", "fireDeltaMs", "extendPostDashWindow"],
    ],
    [
      "sim/run-simulation.ts",
      ["resolvePlayerHit", "fireDeltaMs", "extendPostDashWindow"],
    ],
    [
      "sim/boss-run.ts",
      ["resolvePlayerHit", "fireDeltaMs", "extendPostDashWindow"],
    ],
  ] as const)("%s calls the core rules", (file, names) => {
    const source = readFileSync(join(GAME, file), "utf8");
    for (const name of names) {
      expect(source, `${file} must call ${name}`).toMatch(
        new RegExp(`\\b${name}\\(`),
      );
    }
    expect(source).toMatch(
      /from '[./]+(?:assets\/scripts\/)?core\/combat\/player-hit'/,
    );
    expect(source).toMatch(
      /from '[./]+(?:assets\/scripts\/)?core\/combat\/fire-interval'/,
    );
  });

  it("the new core files carry Cocos .meta files", () => {
    for (const file of [PLAYER_HIT_FILE, FIRE_INTERVAL_FILE]) {
      const metaPath = `${file}.meta`;
      expect(
        existsSync(metaPath),
        `${relative(GAME, metaPath)} must exist`,
      ).toBe(true);
      if (existsSync(metaPath)) {
        expect(JSON.parse(readFileSync(metaPath, "utf8")).importer).toBe(
          "typescript",
        );
      }
    }
  });
});
