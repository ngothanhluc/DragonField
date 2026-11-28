/**
 * Pure plan for the `?debug=1` `stress()` scenario: which enemies to add so a real wave stays at
 * the tuning alive cap, and which class skills the player gets.
 */
import type { CharacterId } from "../characters/roster";
import { maxHealthFor } from "../enemies/behaviours";
import { ENEMY_TUNING, WAVES_TUNING } from "../enemies/tuning";
import { ENEMY_ROLES, type EnemyRole } from "../level/level-data";
import type { Vec2 } from "../math/vec2";
import { classSkillsFor } from "../skills/class-skills";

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

/** Every role the director can spawn; splitlings only exist when a splitter dies. */
const STRESS_ROLES: readonly EnemyRole[] = ENEMY_ROLES.filter(
  (role) => role !== "splitling",
);
/** Three rings so a full wave does not stack on one circle, tiles. */
const STRESS_RING_RADII = [4, 6, 8] as const;
/** Closer than this and an enemy would stand on top of the player, tiles. */
const STRESS_MIN_DISTANCE_TILES = 3;

/** Enemies `stress()` keeps alive. */
export function stressAliveTarget(): number {
  return WAVES_TUNING.aliveCap;
}

export function planStressTopUp(args: StressTopUpArgs): StressTopUp {
  const wanted = Math.max(0, stressAliveTarget() - Math.max(0, args.alive));
  if (wanted === 0) return { spawns: [], nextIndex: args.nextIndex };

  const cap = Math.max(1, stressAliveTarget());
  const spawns: StressSpawn[] = [];
  for (let i = 0; i < wanted; i += 1) {
    const index = args.nextIndex + i;
    const role = STRESS_ROLES[index % STRESS_ROLES.length] ?? "chaser";
    const elite = index % 4 === 0;
    const ring = STRESS_RING_RADII[index % STRESS_RING_RADII.length] ?? 4;
    const angle = (index / cap) * Math.PI * 2;
    spawns.push({
      role,
      elite,
      at: ringPoint(args, angle, ring),
      maxHealth: maxHealthFor(role, elite, ENEMY_TUNING, args.chapter),
    });
  }
  return { spawns, nextIndex: args.nextIndex + wanted };
}

/** Class skill ids granted when stress starts. */
export function stressSkillIds(characterId: CharacterId): readonly string[] {
  return classSkillsFor(characterId).map((skill) => skill.id);
}

/**
 * A point `radius` tiles from the player at `angle`, clamped inside the room. When the clamp
 * pulls a ring point toward the player (room corner), it is pushed back out along the same
 * direction so the wave never spawns on the player.
 */
function ringPoint(args: StressTopUpArgs, angle: number, radius: number): Vec2 {
  const maxX = Math.max(1, args.roomCols - 1);
  const maxY = Math.max(1, args.roomRows - 1);
  const center = args.center;
  const x = clamp(center.x + Math.cos(angle) * radius, 1, maxX);
  const y = clamp(center.y + Math.sin(angle) * radius, 1, maxY);

  const dx = x - center.x;
  const dy = y - center.y;
  const distance = Math.hypot(dx, dy);
  if (distance >= STRESS_MIN_DISTANCE_TILES) return { x, y };
  if (distance === 0) return { x, y };

  const scale = STRESS_MIN_DISTANCE_TILES / distance;
  return {
    x: clamp(center.x + dx * scale, 1, maxX),
    y: clamp(center.y + dy * scale, 1, maxY),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
