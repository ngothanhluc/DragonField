import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, expectTypeOf, it } from "vitest";
import type { EnemyRole } from "../../assets/scripts/core/level/level-data";
import type * as TuningModule from "../../assets/scripts/core/tuning/tuning";
import type {
  BossTuning,
  CameraTuning,
  ChapterScalingTuning,
  ChapterWaveTotal,
  EnemiesTuning,
  EnemyRoleTuning,
  HubTuning,
  WavesTuning,
  XpTuning,
} from "../../assets/scripts/core/tuning/tuning";
import type * as SpecModule from "../../assets/scripts/core/tuning/tuning-spec";

/**
 * Acceptance for the last tuning migration: every remaining block (enemies, chapters, waves,
 * boss, xp, feel, …) is derived from a declarative spec, no hand-written parse/zero/field list
 * is left, and the whole tuning module (schema, spec engine, generated data, validated config)
 * lives in `core/tuning/` with no importer reaching into `core/enemies/` for it. The validated
 * data and the validation messages must not change, so `bun run sim:table` stays identical.
 */

const GAME_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const TUNING_DIR = join(GAME_ROOT, "assets/scripts/core/tuning");
const ENEMIES_DIR = join(GAME_ROOT, "assets/scripts/core/enemies");
const SCHEMA_PATH = join(TUNING_DIR, "tuning-schema.ts");
const THIS_FILE = fileURLToPath(import.meta.url);

/** Line count of `core/enemies/tuning-schema.ts` before the spec migration started (#120). */
const FORMER_SCHEMA_LINES = 4092;

/** The four tuning modules and the uuid each `.meta` must keep through the move. */
const MOVED_MODULES = {
  "tuning.ts": "e019cfa0-0d2f-478a-b33f-c5293be04ed2",
  "tuning-schema.ts": "34457d7b-bd6a-4d33-8671-48a854440745",
  "tuning-spec.ts": "04dd2f32-cd8d-41e2-bd00-ffc0943e769e",
  "tuning.generated.ts": "817654d9-ee56-4add-afc7-d74256d7a394",
} as const;

/** Top-level blocks migrated by this ticket, with the spec each must export. */
const MIGRATED_BLOCK_SPECS = {
  chapters: "CHAPTERS_SPEC",
  enemies: "ENEMIES_SPEC",
  navigation: "NAVIGATION_SPEC",
  camera: "CAMERA_SPEC",
  waves: "WAVES_SPEC",
  feel: "FEEL_SPEC",
  cover: "COVER_SPEC",
  doors: "DOORS_SPEC",
  specialRooms: "SPECIAL_ROOMS_SPEC",
  pickups: "PICKUPS_SPEC",
  roomArt: "ROOM_ART_SPEC",
  boss: "BOSS_SPEC",
  xp: "XP_SPEC",
  hub: "HUB_SPEC",
} as const;

/** Every type that was still a hand-written interface before this ticket. */
const FORMERLY_HAND_WRITTEN_TYPES = [
  "EliteChaserTuning",
  "EliteCasterTuning",
  "EliteTankTuning",
  "EliteBomberTuning",
  "EliteBufferTuning",
  "EliteDasherTuning",
  "EliteGunnerTuning",
  "EliteTuning",
  "EnemyAiTuning",
  "EnemyRoleTuning",
  "EnemiesTuning",
  "ChapterWaveTotal",
  "WavesTuning",
  "HubTuning",
  "XpCurveTuning",
  "XpOrbsTuning",
  "XpRerollTuning",
  "LevelUpWaveTuning",
  "XpTuning",
  "BossTuning",
  "RoomArtTuning",
  "DoorWeightsTuning",
  "DoorsTuning",
  "ShopPricesTuning",
  "ShopTuning",
  "SpecialRoomsTuning",
  "HealthPotionTuning",
  "PickupsTuning",
  "CoverTuning",
  "CameraTuning",
  "NavigationTuning",
  "ShakeTuning",
  "SquashTuning",
  "DamageNumberTuning",
  "CoinTuning",
  "MuzzleTuning",
  "VfxTuning",
  "FeelTuning",
  "ChapterScalingTuning",
] as const;

type Tuning = typeof TuningModule;
type Spec = typeof SpecModule;

let tuning: Tuning | undefined;
let spec: Spec | undefined;

beforeAll(async () => {
  try {
    tuning = await import("../../assets/scripts/core/tuning/tuning");
  } catch {
    tuning = undefined;
  }
  try {
    spec = await import("../../assets/scripts/core/tuning/tuning-spec");
  } catch {
    spec = undefined;
  }
});

function tuningModule(): Tuning {
  expect(
    tuning,
    "core/tuning/tuning.ts must exist and export TUNING, TUNING_SOURCE and parseTuning",
  ).toBeDefined();
  return tuning as Tuning;
}

function specModule(): Spec {
  expect(spec, "core/tuning/tuning-spec.ts must exist").toBeDefined();
  return spec as Spec;
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function lineCount(text: string): number {
  return text === "" ? 0 : text.replace(/\n$/, "").split("\n").length;
}

/** Every `.ts` file under `dir`, recursively (skips node_modules). */
function tsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...tsFiles(path));
    else if (name.endsWith(".ts")) out.push(path);
  }
  return out;
}

function cloneSource(): Record<string, unknown> {
  return structuredClone(tuningModule().TUNING_SOURCE) as Record<
    string,
    unknown
  >;
}

/** Walk a dotted path inside a cloned config (`enemies.elite.chaser`). */
function at(root: Record<string, unknown>, path: string): Record<string, unknown> {
  let node: unknown = root;
  for (const key of path.split(".")) {
    node = (node as Record<string, unknown>)[key];
  }
  return node as Record<string, unknown>;
}

function parseError(mutate: (root: Record<string, unknown>) => void): string {
  const root = cloneSource();
  mutate(root);
  try {
    tuningModule().parseTuning(root);
  } catch (error) {
    return (error as Error).message;
  }
  return "<accepted>";
}

function oneProblem(line: string): string {
  return `config/tuning.json is invalid (1 problem(s))\n  - ${line}`;
}

describe("criterion 1 — the schema file is a fraction of its former size", () => {
  it(`core/tuning/tuning-schema.ts is at most 40% of the former ${FORMER_SCHEMA_LINES} lines`, () => {
    const lines = lineCount(readText(SCHEMA_PATH));
    expect(lines, "core/tuning/tuning-schema.ts must exist").toBeGreaterThan(0);
    expect(lines).toBeLessThanOrEqual(Math.floor(FORMER_SCHEMA_LINES * 0.4));
  });

  it("the hand-written code was deleted, not moved: core/tuning (minus generated data) stays under 2600 lines", () => {
    const total = tsFiles(TUNING_DIR)
      .filter((path) => !path.endsWith(".generated.ts"))
      .reduce((sum, path) => sum + lineCount(readText(path)), 0);
    expect(total, "core/tuning/ must hold the tuning modules").toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(2600);
  });
});

describe("criterion 2 — no hand-written parse/zero functions remain", () => {
  const schema = (): string => {
    const text = readText(SCHEMA_PATH);
    expect(text, "core/tuning/tuning-schema.ts must exist").not.toBe("");
    return text;
  };

  it("the only parse/zero/default/read function left in the schema is parseTuning", () => {
    const perBlock = /function\s+((?:zero|default|parse|read)\w*)/g;
    const found = Array.from(schema().matchAll(perBlock), (match) => match[1]);
    expect(found).toEqual(["parseTuning"]);
  });

  it("no hand-written field list remains", () => {
    const lists = Array.from(
      schema().matchAll(/\bconst\s+([A-Z][A-Z0-9_]*_FIELDS)\b/g),
      (match) => match[1],
    );
    expect(lists).toEqual([]);
  });

  it("no tuning interface remains; each formerly hand-written type is derived from a spec", () => {
    const text = schema();
    expect(
      Array.from(text.matchAll(/interface\s+(\w+)/g), (match) => match[1]),
    ).toEqual([]);
    for (const name of FORMERLY_HAND_WRITTEN_TYPES) {
      const alias = new RegExp(`type\\s+${name}\\s*=\\s*([^;]+);`).exec(text);
      expect(alias, `type ${name} = … must exist`).not.toBeNull();
      expect(
        alias?.[1] ?? "",
        `type ${name} must be derived from a spec, not an object literal`,
      ).not.toMatch(/[{]|\breadonly\b/);
    }
  });

  it.each(Object.entries(MIGRATED_BLOCK_SPECS))(
    "%s has an exported spec (%s) listing the fields in JSON order",
    (block, specName) => {
      const exported = (tuningModule() as unknown as Record<string, unknown>)[
        specName
      ];
      expect(exported, `core/tuning/tuning.ts must export ${specName}`).toBeDefined();
      const source = cloneSource()[block] as Record<string, unknown>;
      expect(
        specModule().blockFields(exported as SpecModule.BlockSpec),
      ).toEqual(Object.keys(source));
    },
  );

  it("the derived types keep their public shape (tsc checks this)", () => {
    expectTypeOf<ChapterWaveTotal>().toEqualTypeOf<{
      readonly min: number;
      readonly max: number;
    }>();
    expectTypeOf<WavesTuning["chapterTotals"]>().toEqualTypeOf<
      readonly ChapterWaveTotal[]
    >();
    expectTypeOf<ChapterScalingTuning>().toEqualTypeOf<{
      readonly enemyHealthMultipliers: readonly number[];
      readonly enemyDamageMultipliers: readonly number[];
    }>();
    expectTypeOf<BossTuning>().toEqualTypeOf<{
      readonly introGraceMs: number;
      readonly healthByChapter: readonly number[];
    }>();
    expectTypeOf<HubTuning>().toEqualTypeOf<{
      readonly animalYardLeashTiles: number;
      readonly animalPlazaKeepOutTiles: number;
    }>();
    expectTypeOf<CameraTuning["deadzoneHalfTiles"]>().toEqualTypeOf<{
      readonly x: number;
      readonly y: number;
    }>();
    expectTypeOf<EnemiesTuning["roles"]>().toEqualTypeOf<
      Readonly<Record<EnemyRole, EnemyRoleTuning>>
    >();
    expectTypeOf<XpTuning["roles"]>().toEqualTypeOf<
      Readonly<Record<EnemyRole, number>>
    >();
    expectTypeOf<EnemyRoleTuning>().toEqualTypeOf<{
      readonly health: number;
      readonly speedTilesPerSecond: number;
      readonly attackCooldownMs: number;
      readonly telegraphMs: number;
      readonly preferredRangeMinTiles: number;
      readonly preferredRangeMaxTiles: number;
      readonly contactDamage: number;
      readonly chargeSpeedTilesPerSecond: number;
      readonly chargeDurationMs: number;
      readonly scale: number;
      readonly projectileSpeedTilesPerSecond?: number;
      readonly splitCount?: number;
      readonly blastRadiusTiles?: number;
      readonly blastDamage?: number;
      readonly buffRadiusTiles?: number;
      readonly buffSpeedMultiplier?: number;
      readonly buffDurationMs?: number;
    }>();
  });
});

describe("criterion 3 — tuning lives under core/tuning; nothing reaches into core/enemies for it", () => {
  it.each(Object.entries(MOVED_MODULES))(
    "core/tuning/%s exists and its .meta kept uuid %s",
    (file, uuid) => {
      expect(existsSync(join(TUNING_DIR, file)), `core/tuning/${file}`).toBe(true);
      const meta = readText(join(TUNING_DIR, `${file}.meta`));
      expect(meta, `core/tuning/${file}.meta must exist`).not.toBe("");
      expect((JSON.parse(meta) as { uuid?: string }).uuid).toBe(uuid);
    },
  );

  it("core/tuning has a folder .meta (directory importer)", () => {
    const meta = readText(`${TUNING_DIR}.meta`);
    expect(meta, "assets/scripts/core/tuning.meta must exist").not.toBe("");
    expect((JSON.parse(meta) as { importer?: string }).importer).toBe("directory");
  });

  it("core/enemies holds no tuning module any more", () => {
    const leftovers = existsSync(ENEMIES_DIR)
      ? readdirSync(ENEMIES_DIR).filter((name) => name.startsWith("tuning"))
      : [];
    expect(leftovers).toEqual([]);
  });

  it("no source, sim, script or test file references the old core/enemies tuning path", () => {
    const oldPath = ["enemies", "tuning"].join("/");
    const offenders = ["assets/scripts", "sim", "scripts", "tests"]
      .flatMap((dir) => tsFiles(join(GAME_ROOT, dir)))
      .filter((path) => path !== THIS_FILE)
      .filter((path) => readText(path).includes(oldPath))
      .map((path) => relative(GAME_ROOT, path));
    expect(offenders).toEqual([]);
  });

  it("no core/enemies module imports a sibling ./tuning module", () => {
    const offenders = tsFiles(ENEMIES_DIR)
      .filter((path) => /from\s+['"]\.\/tuning/.test(readText(path)))
      .map((path) => relative(GAME_ROOT, path));
    expect(offenders).toEqual([]);
  });

  it("gen-tuning writes the generated module into core/tuning", () => {
    expect(readText(join(GAME_ROOT, "scripts/gen-tuning.ts"))).toContain(
      "assets/scripts/core/tuning/tuning.generated.ts",
    );
  });
});

describe("criterion 4 — AGENTS.md command/paths updated", () => {
  const agents = (): string => {
    const text = readText(join(REPO_ROOT, "AGENTS.md"));
    expect(text, "AGENTS.md must exist").not.toBe("");
    return text;
  };

  it("the `bun run gen` command names the generated file under core/tuning", () => {
    expect(agents()).toMatch(
      /bun run gen\s+#[^\n]*core\/tuning\/tuning\.generated\.ts/,
    );
  });

  it("the per-system core/ directory list includes tuning/", () => {
    const line = agents()
      .split("\n")
      .find((text) => text.includes("One directory per system in `core/`"));
    expect(line, "AGENTS.md conventions line").toBeDefined();
    expect(line).toContain("`tuning/`");
  });

  it("AGENTS.md and ADR-013 no longer point at core/enemies tuning files", () => {
    const oldPath = ["core", "enemies", "tuning"].join("/");
    expect(agents()).not.toContain(oldPath);
    expect(
      readText(join(REPO_ROOT, "docs/tech-decisions.md")),
    ).not.toContain(oldPath);
  });
});

describe("criterion 5 — validated data unchanged (sim:table identical)", () => {
  it("the whole config deep-equals the source JSON, same key order at every level", () => {
    const { TUNING, TUNING_SOURCE } = tuningModule();
    expect(TUNING).toEqual(TUNING_SOURCE);
    expect(JSON.stringify(TUNING)).toBe(JSON.stringify(TUNING_SOURCE));
  });

  it("re-parsing a fresh copy gives the same bytes", () => {
    const { parseTuning, TUNING_SOURCE } = tuningModule();
    expect(JSON.stringify(parseTuning(cloneSource()))).toBe(
      JSON.stringify(TUNING_SOURCE),
    );
  });

  it("spot values from config/tuning.json survive", () => {
    const { TUNING } = tuningModule();
    expect(TUNING.chapters.enemyHealthMultipliers).toEqual([1, 1.15, 1.28, 1.42]);
    expect(TUNING.boss).toEqual({
      introGraceMs: 1000,
      healthByChapter: [95, 135, 175, 220],
    });
    expect(TUNING.waves.aliveCap).toBe(30);
    expect(TUNING.waves.chapterTotals).toEqual([
      { min: 24, max: 32 },
      { min: 40, max: 48 },
      { min: 56, max: 64 },
      { min: 64, max: 72 },
    ]);
    expect(TUNING.camera.deadzoneHalfTiles).toEqual({ x: 2, y: 1.5 });
    expect(TUNING.enemies.roles.buffer).toMatchObject({
      buffRadiusTiles: 6,
      buffSpeedMultiplier: 1.35,
      buffDurationMs: 3500,
    });
    expect(TUNING.enemies.elite.chaser.pounceTelegraphMs).toBe(300);
    expect(TUNING.xp.orbs.magnetRadiusTiles).toBe(4.5);
  });

  it("optional per-role extras stay absent when the JSON omits them", () => {
    const { TUNING } = tuningModule();
    expect("projectileSpeedTilesPerSecond" in TUNING.enemies.roles.chaser).toBe(
      false,
    );
    expect("splitCount" in TUNING.enemies.roles.caster).toBe(false);
    expect("blastDamage" in TUNING.enemies.roles.sniper).toBe(false);
  });

  it("migrated blocks stay deep-frozen", () => {
    const { TUNING } = tuningModule();
    expect(Object.isFrozen(TUNING)).toBe(true);
    expect(Object.isFrozen(TUNING.enemies.roles.caster)).toBe(true);
    expect(Object.isFrozen(TUNING.enemies.elite.gunner)).toBe(true);
    expect(Object.isFrozen(TUNING.waves.chapterTotals)).toBe(true);
    expect(Object.isFrozen(TUNING.waves.chapterTotals[0])).toBe(true);
    expect(Object.isFrozen(TUNING.boss.healthByChapter)).toBe(true);
    expect(Object.isFrozen(TUNING.xp.roles)).toBe(true);
    expect(Object.isFrozen(TUNING.feel.vfx)).toBe(true);
  });
});

describe("criterion 5 — invalid input is rejected with the same messages", () => {
  it.each<[string, (root: Record<string, unknown>) => void, string]>([
    [
      "chapters: multiplier table with the wrong length",
      (root) => (at(root, "chapters").enemyHealthMultipliers = [1, 2]),
      "chapters.enemyHealthMultipliers: must have exactly 4 elements (one factor per chapter), got 2",
    ],
    [
      "chapters: multiplier table not an array",
      (root) => (at(root, "chapters").enemyDamageMultipliers = "x"),
      'chapters.enemyDamageMultipliers: must be an array of 4 numbers, got "x"',
    ],
    [
      "chapters: zero multiplier",
      (root) => {
        (at(root, "chapters").enemyHealthMultipliers as number[])[1] = 0;
      },
      "chapters.enemyHealthMultipliers[1]: must be a finite number > 0, got 0",
    ],
    [
      "enemies: non-positive elite health multiplier",
      (root) => (at(root, "enemies").eliteHealthMultiplier = 0),
      "enemies.eliteHealthMultiplier: must be > 0, got 0",
    ],
    [
      "elite chaser: telegraph without pounce travel time",
      (root) => (at(root, "enemies.elite.chaser").pounceDurationMs = 0),
      "enemies.elite.chaser.pounceDurationMs: must be > 0 when there is a telegraph — a pounce needs travel time",
    ],
    [
      "elite caster: fractional volley",
      (root) => (at(root, "enemies.elite.caster").volleyShots = 1.5),
      "enemies.elite.caster.volleyShots: must be an integer, got 1.5",
    ],
    [
      "elite bomber: radius multiplier below 1",
      (root) => (at(root, "enemies.elite.bomber").blastRadiusMultiplier = 0.5),
      "enemies.elite.bomber.blastRadiusMultiplier: must be >= 1, got 0.5",
    ],
    [
      "elite buffer: speed multiplier below 1",
      (root) => (at(root, "enemies.elite.buffer").buffSpeedMultiplier = 0.9),
      "enemies.elite.buffer.buffSpeedMultiplier: must be >= 1, got 0.9",
    ],
    [
      "elite: zero scale",
      (root) => (at(root, "enemies.elite").scale = 0),
      "enemies.elite.scale: must be > 0, got 0",
    ],
    [
      "ai: lead factor above 1",
      (root) => (at(root, "enemies.ai").predictiveLeadFactor = 1.5),
      "enemies.ai.predictiveLeadFactor: must be within 0..1, got 1.5",
    ],
    [
      "ai: flank max below flank min",
      (root) => (at(root, "enemies.ai").flankMaxDistanceTiles = 0),
      "enemies.ai.flankMaxDistanceTiles: must be >= flankMinDistanceTiles (2.6), got 0",
    ],
    [
      "ai: fractional gunner volley",
      (root) => (at(root, "enemies.ai").gunnerVolleyShots = 2.5),
      "enemies.ai.gunnerVolleyShots: must be an integer, got 2.5",
    ],
    [
      "role: inverted preferred range",
      (root) => (at(root, "enemies.roles.caster").preferredRangeMaxTiles = 0),
      "enemies.roles.caster.preferredRangeMaxTiles: must be >= preferredRangeMinTiles (4), got 0",
    ],
    [
      "role: optional projectile speed present but 0",
      (root) =>
        (at(root, "enemies.roles.sniper").projectileSpeedTilesPerSecond = 0),
      "enemies.roles.sniper.projectileSpeedTilesPerSecond: must be > 0, got 0",
    ],
    [
      "role: optional buff speed multiplier below 1",
      (root) => (at(root, "enemies.roles.buffer").buffSpeedMultiplier = 0.5),
      "enemies.roles.buffer.buffSpeedMultiplier: must be >= 1, got 0.5",
    ],
    [
      "role: fractional optional split count",
      (root) => (at(root, "enemies.roles.splitter").splitCount = 2.5),
      "enemies.roles.splitter.splitCount: must be an integer, got 2.5",
    ],
    [
      "navigation: zero stuck window",
      (root) => (at(root, "navigation").stuckWindowMs = 0),
      "navigation.stuckWindowMs: must be > 0, got 0",
    ],
    [
      "camera: negative deadzone",
      (root) => (at(root, "camera.deadzoneHalfTiles").x = -1),
      "camera.deadzoneHalfTiles.x: must not be negative, got -1",
    ],
    [
      "camera: zero follow rate",
      (root) => (at(root, "camera").followRate = 0),
      "camera.followRate: must be > 0, got 0",
    ],
    [
      "waves: start cap above the cap",
      (root) => (at(root, "waves").aliveCapStart = 999),
      "waves.aliveCapStart: must be <= aliveCap (30), got 999",
    ],
    [
      "waves: zero batch size",
      (root) => (at(root, "waves").spawnBatchSize = 0),
      "waves.spawnBatchSize: must be > 0, got 0",
    ],
    [
      "waves: chapter totals with the wrong length",
      (root) => {
        const waves = at(root, "waves");
        waves.chapterTotals = (waves.chapterTotals as unknown[]).slice(0, 3);
      },
      "waves.chapterTotals: must have exactly 4 entries (one per chapter), got 3",
    ],
    [
      "waves: chapter totals not an array",
      (root) => (at(root, "waves").chapterTotals = "x"),
      'waves.chapterTotals: must be an array of 4 { min, max } objects, got "x"',
    ],
    [
      "waves: chapter total entry not an object",
      (root) => {
        (at(root, "waves").chapterTotals as unknown[])[1] = 5;
      },
      "waves.chapterTotals[1]: must be { min, max }, got 5",
    ],
    [
      "waves: chapter total max below min",
      (root) => {
        (at(root, "waves").chapterTotals as Array<Record<string, unknown>>)[2]!.max = 1;
      },
      "waves.chapterTotals[2].max: must be >= min (56), got 1",
    ],
    [
      "waves: fractional chapter total",
      (root) => {
        (at(root, "waves").chapterTotals as Array<Record<string, unknown>>)[0]!.min = 1.5;
      },
      "waves.chapterTotals[0].min: must be an integer, got 1.5",
    ],
    [
      "feel: trauma above 1",
      (root) => (at(root, "feel.shake").playerHurt = 1.5),
      "feel.shake.playerHurt: must be within 0..1, got 1.5",
    ],
    [
      "feel: zero coin pool",
      (root) => (at(root, "feel.coin").poolSize = 0),
      "feel.coin.poolSize: must be > 0, got 0",
    ],
    [
      "feel: fractional trail pool",
      (root) => (at(root, "feel.vfx").trailPoolSize = 1.5),
      "feel.vfx.trailPoolSize: must be an integer, got 1.5",
    ],
    [
      "cover: alpha above 1",
      (root) => (at(root, "cover").overlayAlpha = 2),
      "cover.overlayAlpha: must be within 0..1, got 2",
    ],
    [
      "doors: xp multiplier below 1",
      (root) => (at(root, "doors").xpRoomXpMultiplier = 0.5),
      "doors.xpRoomXpMultiplier: must be >= 1, got 0.5",
    ],
    [
      "doors: flag not a boolean",
      (root) => (at(root, "doors").specialRoomsEnabled = "yes"),
      'doors.specialRoomsEnabled: must be a boolean, got "yes"',
    ],
    [
      "doors: negative weight",
      (root) => (at(root, "doors.weights").heal = -1),
      "doors.weights.heal: must not be negative, got -1",
    ],
    [
      "specialRooms: zero heal fraction",
      (root) => (at(root, "specialRooms").healFraction = 0),
      "specialRooms.healFraction: must be > 0, got 0",
    ],
    [
      "specialRooms: fractional price",
      (root) => (at(root, "specialRooms.shop.skillPrices").epic = 1.5),
      "specialRooms.shop.skillPrices.epic: must be an integer, got 1.5",
    ],
    [
      "pickups: zero potion heal fraction",
      (root) => (at(root, "pickups.healthPotion").healFraction = 0),
      "pickups.healthPotion.healFraction: must be > 0, got 0",
    ],
    [
      "pickups: drop chance above 1",
      (root) => (at(root, "pickups.healthPotion").dropChanceElite = 1.2),
      "pickups.healthPotion.dropChanceElite: must be within 0..1, got 1.2",
    ],
    [
      "roomArt: detail density above 0.3",
      (root) => (at(root, "roomArt").detailDensity = 0.4),
      "roomArt.detailDensity: must be <= 0.3, got 0.4",
    ],
    [
      "roomArt: path stone density above 0.5",
      (root) => (at(root, "roomArt").pathStoneDensity = 0.6),
      "roomArt.pathStoneDensity: must be <= 0.5, got 0.6",
    ],
    [
      "boss: health table with the wrong length",
      (root) => (at(root, "boss").healthByChapter = [60, 80]),
      "boss.healthByChapter: must have exactly 4 elements (one per chapter), got 2",
    ],
    [
      "boss: zero health entry",
      (root) => {
        (at(root, "boss").healthByChapter as number[])[1] = 0;
      },
      "boss.healthByChapter[1]: must be a positive integer, got 0",
    ],
    [
      "boss: health table not an array",
      (root) => (at(root, "boss").healthByChapter = "x"),
      'boss.healthByChapter: must be an array of 4 positive integers, got "x"',
    ],
    [
      "boss: fractional grace",
      (root) => (at(root, "boss").introGraceMs = 1.5),
      "boss.introGraceMs: must be an integer, got 1.5",
    ],
    [
      "xp: chapter multipliers with the wrong length",
      (root) => (at(root, "xp.curve").chapterMultipliers = [1]),
      "xp.curve.chapterMultipliers: must have exactly 4 elements (one factor per chapter), got 1",
    ],
    [
      "xp: fractional role xp",
      (root) => (at(root, "xp.roles").chaser = 1.5),
      "xp.roles.chaser: must be an integer, got 1.5",
    ],
    [
      "xp: elite multiplier below 1",
      (root) => (at(root, "xp").eliteMultiplier = 0.5),
      "xp.eliteMultiplier: must be >= 1, got 0.5",
    ],
    [
      "xp: pickup radius above magnet radius",
      (root) => (at(root, "xp.orbs").pickupRadiusTiles = 99),
      "xp.orbs.pickupRadiusTiles: must be <= magnetRadiusTiles (4.5), got 99",
    ],
    [
      "xp: fractional resume i-frames",
      (root) => (at(root, "xp.levelUpWave").resumeInvulnerabilityMs = 1.5),
      "xp.levelUpWave.resumeInvulnerabilityMs: must be an integer, got 1.5",
    ],
    [
      "hub: zero leash",
      (root) => (at(root, "hub").animalYardLeashTiles = 0),
      "hub.animalYardLeashTiles: must be > 0, got 0",
    ],
    [
      "root: version below 1",
      (root) => (root.version = 0),
      "version: must be an integer >= 1, got 0",
    ],
  ])("%s", (_name, mutate, line) => {
    expect(parseError(mutate)).toBe(oneProblem(line));
  });

  it("a missing role field reports 'missing field' then the type problem, as before", () => {
    expect(
      parseError((root) => delete at(root, "enemies.roles.caster").health),
    ).toBe(
      "config/tuning.json is invalid (2 problem(s))\n" +
        "  - enemies.roles.caster.health: missing field\n" +
        "  - enemies.roles.caster.health: must be a finite number, got undefined (missing field?)",
    );
  });

  it.each<[string, (root: Record<string, unknown>) => void, string]>([
    [
      "waves",
      (root) => delete root.waves,
      "waves: must be an object { aliveCap, aliveCapStart, aliveCapStepPerRoom, spawnIntervalMs, spawnBatchSize, spawnJitterTiles, telegraphMs, minSpawnDistanceTiles, maxSpawnDistanceTiles, aggroRadiusTiles, chapterTotals }, got undefined (missing field?)",
    ],
    [
      "feel",
      (root) => delete root.feel,
      "feel: must be an object { shake, squash, damageNumbers, coin, muzzle, vfx }, got undefined (missing field?)",
    ],
    [
      "enemies.roles.dasher",
      (root) => delete at(root, "enemies.roles").dasher,
      "enemies.roles.dasher: must be an object { health, speedTilesPerSecond, attackCooldownMs, telegraphMs, preferredRangeMinTiles, preferredRangeMaxTiles, contactDamage, chargeSpeedTilesPerSecond, chargeDurationMs, scale }, got undefined (missing field?)",
    ],
    [
      "enemies.elite.gunner",
      (root) => delete at(root, "enemies.elite").gunner,
      "enemies.elite.gunner: must be an object { staggerDelayMs, staggerAngleOffsetFactor }, got undefined (missing field?)",
    ],
    [
      "xp.roles",
      (root) => delete at(root, "xp").roles,
      "xp.roles: must be an object { chaser, caster, tank, sniper, splitter, splitling, bomber, buffer, dasher, gunner }, got undefined (missing field?)",
    ],
    [
      "camera.deadzoneHalfTiles",
      (root) => (at(root, "camera").deadzoneHalfTiles = null),
      "camera.deadzoneHalfTiles: must be an object { x, y }, got null",
    ],
  ])("a missing or non-object %s block is reported at the block path", (_name, mutate, line) => {
    const message = parseError(mutate);
    expect(message).toMatch(/^config\/tuning\.json is invalid/);
    expect(message).toContain(`  - ${line}`);
  });

  it("problems from several blocks keep the top-level block order", () => {
    expect(
      parseError((root) => {
        at(root, "hub").animalYardLeashTiles = 0;
        at(root, "boss").introGraceMs = 1.5;
        at(root, "waves").spawnBatchSize = 0;
        at(root, "enemies.roles.caster").preferredRangeMaxTiles = 0;
        at(root, "chapters").enemyHealthMultipliers = [1, 2];
      }),
    ).toBe(
      "config/tuning.json is invalid (5 problem(s))\n" +
        "  - chapters.enemyHealthMultipliers: must have exactly 4 elements (one factor per chapter), got 2\n" +
        "  - enemies.roles.caster.preferredRangeMaxTiles: must be >= preferredRangeMinTiles (4), got 0\n" +
        "  - waves.spawnBatchSize: must be > 0, got 0\n" +
        "  - boss.introGraceMs: must be an integer, got 1.5\n" +
        "  - hub.animalYardLeashTiles: must be > 0, got 0",
    );
  });

  it("edge values are still accepted, and unknown keys are dropped", () => {
    const root = cloneSource();
    at(root, "enemies.roles.chaser").extra = "ignored";
    (at(root, "waves").chapterTotals as Array<Record<string, unknown>>)[0]!.extra = 1;
    at(root, "boss").extra = true;
    at(root, "waves").aliveCapStart = 30;
    at(root, "enemies.ai").flankMaxDistanceTiles = 2.6;
    at(root, "enemies.roles.caster").preferredRangeMaxTiles = 4;
    at(root, "enemies.elite.bomber").blastRadiusMultiplier = 1;
    at(root, "xp.orbs").pickupRadiusTiles = 4.5;
    at(root, "roomArt").detailDensity = 0.3;
    at(root, "cover").overlayAlpha = 1;
    (at(root, "waves").chapterTotals as Array<Record<string, unknown>>)[1]!.max = 40;

    const parsed = tuningModule().parseTuning(root);
    expect("extra" in parsed.enemies.roles.chaser).toBe(false);
    expect("extra" in (parsed.waves.chapterTotals[0] ?? {})).toBe(false);
    expect("extra" in parsed.boss).toBe(false);
    expect(parsed.waves.aliveCapStart).toBe(30);
    expect(parsed.enemies.ai.flankMaxDistanceTiles).toBe(2.6);
    expect(parsed.enemies.roles.caster.preferredRangeMaxTiles).toBe(4);
    expect(parsed.enemies.elite.bomber.blastRadiusMultiplier).toBe(1);
    expect(parsed.xp.orbs.pickupRadiusTiles).toBe(4.5);
    expect(parsed.roomArt.detailDensity).toBe(0.3);
    expect(parsed.cover.overlayAlpha).toBe(1);
    expect(parsed.waves.chapterTotals[1]).toEqual({ min: 40, max: 40 });
  });
});
