/**
 * Acceptance: the `?debug=1` frame-time harness. Frame stats report update time, p50/p95/max
 * frame time and spikes; `stress()` keeps a real wave at the tuning alive cap with killable
 * enemies (splitters included) and the class's skills.
 */
import { describe, expect, it } from "vitest";
import { CHARACTER_IDS } from "../../assets/scripts/core/characters/roster";
import { maxHealthFor } from "../../assets/scripts/core/enemies/behaviours";
import {
  ENEMY_TUNING,
  WAVES_TUNING,
} from "../../assets/scripts/core/enemies/tuning";
import {
  FRAME_SAMPLE_CAPACITY,
  FrameStats,
  SPIKE_FRAME_MS,
} from "../../assets/scripts/core/perf/frame-stats";
import {
  planStressTopUp,
  stressAliveTarget,
  stressSkillIds,
} from "../../assets/scripts/core/perf/stress-plan";
import { classSkillsFor } from "../../assets/scripts/core/skills/class-skills";

describe("FrameStats", () => {
  it("reports mean, p50/p95/max frame time, spikes and update time (nearest-rank percentiles)", () => {
    const stats = new FrameStats();
    for (let ms = 1; ms <= 100; ms += 1) stats.record(ms, ms / 10);

    const summary = stats.summary();
    expect(summary.samples).toBe(100);
    expect(summary.frameMs).toBeCloseTo(50.5, 6);
    expect(summary.fps).toBeCloseTo(1000 / 50.5, 6);
    expect(summary.p50Ms).toBe(50);
    expect(summary.p95Ms).toBe(95);
    expect(summary.maxMs).toBe(100);
    // Frames of 34..100 ms are over 1000/30 ms.
    expect(summary.spikes).toBe(67);
    expect(summary.updateMs).toBeCloseTo(5.05, 6);
    expect(summary.updateP95Ms).toBeCloseTo(9.5, 6);
    expect(summary.updateMaxMs).toBeCloseTo(10, 6);
  });

  it("counts a spike only above the 30 Hz deadline", () => {
    expect(SPIKE_FRAME_MS).toBeCloseTo(33.333, 2);
    const stats = new FrameStats();
    for (const ms of [16, 33, 40, 16.7, 100]) stats.record(ms);
    expect(stats.summary().spikes).toBe(2);
  });

  it("keeps only the newest `capacity` frames", () => {
    expect(FRAME_SAMPLE_CAPACITY).toBeGreaterThanOrEqual(120);
    const stats = new FrameStats(4);
    for (const ms of [10, 20, 30, 40, 50]) stats.record(ms, 1);

    const summary = stats.summary();
    expect(summary.samples).toBe(4);
    expect(summary.frameMs).toBe(35);
    expect(summary.p50Ms).toBe(30);
    expect(summary.maxMs).toBe(50);
  });

  it("is all zeros when empty and after clear()", () => {
    const stats = new FrameStats();
    expect(stats.summary()).toMatchObject({
      samples: 0,
      fps: 0,
      p95Ms: 0,
      maxMs: 0,
      spikes: 0,
    });
    stats.record(50, 5);
    stats.clear();
    expect(stats.summary()).toMatchObject({
      samples: 0,
      fps: 0,
      frameMs: 0,
      updateMs: 0,
      spikes: 0,
    });
  });
});

describe("stress plan", () => {
  const room = { roomCols: 64, roomRows: 36, chapter: 3 };
  const center = { x: 32, y: 18 };

  it("targets the tuning alive cap, not a hard-coded count", () => {
    expect(stressAliveTarget()).toBe(WAVES_TUNING.aliveCap);
  });

  it("tops the wave up to the cap and no further", () => {
    const cap = stressAliveTarget();
    expect(
      planStressTopUp({ ...room, center, alive: 0, nextIndex: 0 }).spawns,
    ).toHaveLength(cap);
    expect(
      planStressTopUp({ ...room, center, alive: cap - 3, nextIndex: 7 }).spawns,
    ).toHaveLength(3);
    expect(
      planStressTopUp({ ...room, center, alive: cap, nextIndex: 7 }).spawns,
    ).toHaveLength(0);
    expect(
      planStressTopUp({ ...room, center, alive: cap + 2, nextIndex: 7 }).spawns,
    ).toHaveLength(0);
  });

  it("advances the rotation counter by the number of spawns", () => {
    const plan = planStressTopUp({
      ...room,
      center,
      alive: stressAliveTarget() - 5,
      nextIndex: 11,
    });
    expect(plan.nextIndex).toBe(16);
  });

  it("mixes real roles including splitters, never spawns splitlings directly", () => {
    const roles = new Set(
      planStressTopUp({ ...room, center, alive: 0, nextIndex: 0 }).spawns.map(
        (spawn) => spawn.role,
      ),
    );
    for (const role of ["chaser", "caster", "tank", "splitter"] as const) {
      expect(roles.has(role)).toBe(true);
    }
    expect(roles.has("splitling")).toBe(false);
  });

  it("gives every enemy its real chapter health so auto-fire kills it", () => {
    for (const chapter of [3, 4]) {
      const { spawns } = planStressTopUp({
        ...room,
        chapter,
        center,
        alive: 0,
        nextIndex: 0,
      });
      expect(spawns).toHaveLength(WAVES_TUNING.aliveCap);
      for (const spawn of spawns) {
        expect(spawn.maxHealth).toBe(
          maxHealthFor(spawn.role, spawn.elite, ENEMY_TUNING, chapter),
        );
      }
    }
  });

  it("places spawns inside the room and away from the player, even in a corner", () => {
    for (const at of [center, { x: 1, y: 1 }, { x: 63, y: 35 }]) {
      const { spawns } = planStressTopUp({
        ...room,
        center: at,
        alive: 0,
        nextIndex: 0,
      });
      expect(spawns).toHaveLength(WAVES_TUNING.aliveCap);
      for (const spawn of spawns) {
        expect(spawn.at.x).toBeGreaterThanOrEqual(1);
        expect(spawn.at.x).toBeLessThanOrEqual(63);
        expect(spawn.at.y).toBeGreaterThanOrEqual(1);
        expect(spawn.at.y).toBeLessThanOrEqual(35);
      }
    }
    const { spawns } = planStressTopUp({
      ...room,
      center,
      alive: 0,
      nextIndex: 0,
    });
    for (const spawn of spawns) {
      expect(
        Math.hypot(spawn.at.x - center.x, spawn.at.y - center.y),
      ).toBeGreaterThanOrEqual(3);
    }
  });

  it("grants the active character's four class skills", () => {
    for (const id of CHARACTER_IDS) {
      const expected = classSkillsFor(id).map((skill) => skill.id);
      expect(expected).toHaveLength(4);
      expect(stressSkillIds(id)).toEqual(expected);
    }
  });
});
