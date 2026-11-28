/**
 * Pure plan for the `?debug=1` `stress()` scenario: which enemies to add so a real wave stays at
 * the tuning alive cap, and which class skills the player gets.
 */
import type { CharacterId } from "../characters/roster";
import type { EnemyRole } from "../level/level-data";
import type { Vec2 } from "../math/vec2";

export interface StressSpawn {
  readonly role: EnemyRole;
  readonly elite: boolean;
  readonly at: Vec2;
  /** Real health for this role/chapter, so auto-fire kills it like in a run. */
  readonly maxHealth: number;
}

export interface StressTopUpArgs {
  /** Enemies alive right now (splitlings included). */
  readonly alive: number;
  /** Rotation counter carried between calls. */
  readonly nextIndex: number;
  /** Ring centre: the player. */
  readonly center: Vec2;
  readonly roomCols: number;
  readonly roomRows: number;
  readonly chapter: number;
}

export interface StressTopUp {
  readonly spawns: readonly StressSpawn[];
  readonly nextIndex: number;
}

/** Enemies `stress()` keeps alive. */
export function stressAliveTarget(): number {
  return 0;
}

export function planStressTopUp(args: StressTopUpArgs): StressTopUp {
  return { spawns: [], nextIndex: args.nextIndex };
}

/** Class skill ids granted when stress starts. */
export function stressSkillIds(characterId: CharacterId): readonly string[] {
  void characterId;
  return [];
}
