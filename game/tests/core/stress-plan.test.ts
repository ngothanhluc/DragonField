/**
 * Stress plan edges: role rotation across calls, elite cadence, room bounds on a tiny room.
 */
import { describe, expect, it } from "vitest";
import { ENEMY_ROLES } from "../../assets/scripts/core/level/level-data";
import {
  planStressTopUp,
  stressAliveTarget,
} from "../../assets/scripts/core/perf/stress-plan";

describe("stress plan edges", () => {
  const room = {
    roomCols: 64,
    roomRows: 36,
    chapter: 3,
    center: { x: 32, y: 18 },
  };

  it("continues the role rotation across successive top-ups", () => {
    const first = planStressTopUp({ ...room, alive: 0, nextIndex: 0 });
    const second = planStressTopUp({
      ...room,
      alive: 0,
      nextIndex: first.nextIndex,
    });
    const roles = [...first.spawns, ...second.spawns]
      .slice(0, ENEMY_ROLES.length - 1)
      .map((spawn) => spawn.role);
    expect(new Set(roles).size).toBe(ENEMY_ROLES.length - 1);
  });

  it("marks an elite every fourth spawn and gives it elite health", () => {
    const { spawns } = planStressTopUp({ ...room, alive: 0, nextIndex: 0 });
    spawns.forEach((spawn, index) => {
      expect(spawn.elite).toBe(index % 4 === 0);
    });
    // Same role, one elite (index 0) and one not (index 9): 9 roles per cycle.
    const elite = spawns[0];
    const plain = spawns[9];
    expect(elite).toBeDefined();
    expect(plain).toBeDefined();
    if (elite !== undefined && plain !== undefined) {
      expect(elite.role).toBe(plain.role);
      expect(elite.maxHealth).toBeGreaterThan(plain.maxHealth);
    }
  });

  it("treats a negative alive count as zero", () => {
    expect(
      planStressTopUp({ ...room, alive: -5, nextIndex: 0 }).spawns,
    ).toHaveLength(stressAliveTarget());
  });

  it("keeps every spawn inside a room smaller than the rings", () => {
    const { spawns } = planStressTopUp({
      ...room,
      roomCols: 8,
      roomRows: 6,
      center: { x: 1, y: 1 },
      alive: 0,
      nextIndex: 0,
    });
    for (const spawn of spawns) {
      expect(spawn.at.x).toBeGreaterThanOrEqual(1);
      expect(spawn.at.x).toBeLessThanOrEqual(7);
      expect(spawn.at.y).toBeGreaterThanOrEqual(1);
      expect(spawn.at.y).toBeLessThanOrEqual(5);
    }
  });
});
