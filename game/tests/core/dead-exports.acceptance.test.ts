import { beforeAll, describe, expect, it } from "vitest";
import {
  scanExportedValues,
  type ExportedValue,
} from "../helpers/export-graph";

// Entry points the import graph cannot see: the scene attaches Bootstrap by uuid (main.scene).
// Every other @ccclass component is added in code and therefore imported by Bootstrap's tree.
const ENTRY_EXPORTS = new Set(["assets/scripts/game/bootstrap.ts::Bootstrap"]);

// The simulation is a test/balance harness that still lives under assets/ (another ticket moves it
// out); its exports are meant for tests and scripts, so the test-only rule does not apply to it.
const TEST_HARNESS_DIR = "assets/scripts/core/sim/";

const key = (e: ExportedValue): string => `${e.file}::${e.name}`;
const isTestFile = (file: string): boolean => file.startsWith("tests/");

describe("#112 dead exports", () => {
  let exported: ExportedValue[];

  // Building a full ts.Program takes ~3 s alone and well over vitest's 10 s hook default when the
  // whole suite runs in parallel.
  beforeAll(() => {
    exported = scanExportedValues();
  }, 60_000);

  it("the scan sees the module graph (sanity: known live exports have importers)", () => {
    const byKey = new Map(exported.map((e) => [key(e), e]));
    // Imported by bootstrap / screens at runtime.
    expect(
      byKey.get("assets/scripts/core/meta/upgrades.ts::buy")?.importers.length,
    ).toBeGreaterThan(0);
    expect(
      byKey.get("assets/scripts/core/input/dash.ts::createDashState")?.importers
        .length,
    ).toBeGreaterThan(0);
    // Reached only through the `core/hub/index.ts` barrel (`export * from`).
    expect(
      byKey.get("assets/scripts/core/hub/hub-tmx.ts::resolveNpcAnimKey")
        ?.importers,
    ).toContain("assets/scripts/game/hub-life-view.ts");
  });

  it("no exported value under assets/scripts has zero importers (used only in its own file → not exported)", () => {
    const dead = exported
      .filter((e) => e.importers.length === 0 && !ENTRY_EXPORTS.has(key(e)))
      .map(key);
    expect(dead).toEqual([]);
  });

  it("no runtime export exists only to serve tests (test-only importers and never read by runtime code)", () => {
    const testOnly = exported
      .filter(
        (e) =>
          !e.file.startsWith(TEST_HARNESS_DIR) &&
          e.importers.length > 0 &&
          e.importers.every(isTestFile) &&
          !e.usedInOwnFile,
      )
      .map(key);
    expect(testOnly).toEqual([]);
  });

  it("the old test-only aliases are gone and tests use the runtime names", () => {
    const names = new Set(exported.map(key));
    for (const alias of [
      "assets/scripts/core/meta/upgrades.ts::upgradePrice",
      "assets/scripts/core/meta/upgrades.ts::canBuyUpgrade",
      "assets/scripts/core/meta/upgrades.ts::buyUpgrade",
      "assets/scripts/core/input/dash.ts::initialDashState",
      "assets/scripts/core/input/active-skill.ts::initialActiveSkillState",
      "assets/scripts/core/input/active-skill.ts::tryTriggerActiveSkill",
    ]) {
      expect(names.has(alias), alias).toBe(false);
    }
    const byKey = new Map(exported.map((e) => [key(e), e]));
    for (const runtimeName of ["costFor", "canBuy", "buy"]) {
      expect(
        byKey.get(`assets/scripts/core/meta/upgrades.ts::${runtimeName}`)
          ?.importers,
        runtimeName,
      ).toContain("tests/core/upgrades.test.ts");
    }
  });
});
