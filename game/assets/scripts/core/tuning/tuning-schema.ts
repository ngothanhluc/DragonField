/**
 * Schema + validator for balance tuning numbers (`game/config/tuning.json`).
 *
 * This file **does not read files and does not import `cc`** — it only takes a raw object and
 * returns a validated object. That way both call sites share exactly one rule set:
 *
 * 1. `scripts/gen-tuning.ts` (bun, at generate time) validates the JSON before emitting
 *    `tuning.generated.ts`.
 * 2. `tuning.ts` (at runtime, inside the game) re-validates the generated module as a
 *    defence layer — a broken generated file blows up immediately instead of quietly producing `NaN`.
 *
 * Every block is one `*_SPEC` object; the type, the field list, the zero value and the parser
 * are all derived from it in `tuning-spec.ts`, so a block is written once instead of four times.
 * `parseTuning()` collects every problem by path (`enemies.roles.caster.health: …`) then throws
 * a single `Error`, same shape as `level-data.ts`.
 */
import { ENEMY_ROLES } from '../level/level-data';
import { CHAPTERS_PER_RUN } from '../run/run-state';
import {
  blockField,
  blockListField,
  booleanField,
  describe,
  fixedTableField,
  isRecord,
  keyedBlockField,
  keyedNumberField,
  numberField,
  numberListField,
  numberTableField,
  optionalNumberField,
  parseBlock,
  parseKeyedRecord,
  ratioField,
  signedIntegerField,
  type InferBlock,
  type ProblemSink,
} from './tuning-spec';

/** Player combat numbers (GDD §3). */
export const COMBAT_SPEC = {
  /** Shots per second in the base state. */
  fireRatePerSecond: numberField({ positive: true }),
  /** Damage per base projectile. */
  damage: numberField(),
  /** Projectiles per shot in the base state. */
  projectiles: numberField({ integer: true, positive: true }),
  /** Projectile speed, tiles/second. */
  projectileSpeedTilesPerSecond: numberField({ positive: true }),
  /** Base movement speed, tiles/second. */
  moveSpeedTilesPerSecond: numberField({ positive: true }),
  /** Out-of-combat room-clear movement multiplier (1.45 = +45%). */
  roomClearSpeedMultiplier: numberField({ positive: true, min: 1 }),
  /** Base player maximum HP. */
  playerBaseMaxHp: numberField({ integer: true, positive: true }),
  /** Invulnerability after taking a hit, ms. */
  invulnerabilityMs: numberField(),
  /** Base damage when an enemy touches the player. */
  contactDamage: numberField(),
  /** Auto-aim range, tiles. */
  targetingRangeTiles: numberField({ positive: true }),
  /** Player knockback distance when hit, tiles. */
  playerKnockbackDistanceTiles: numberField({ positive: true }),
  /** Time to travel the full player knockback distance, ms. */
  playerKnockbackDurationMs: numberField({ positive: true }),
  /** Enemy knockback distance when hit by a projectile, tiles. */
  enemyKnockbackDistanceTiles: numberField(),
  /** Time to travel the full enemy knockback distance, ms. */
  enemyKnockbackDurationMs: numberField(),
  /** Hitstop when a player projectile hits an enemy, ms (see `core/combat/hitstop.ts`). */
  enemyHitstopMs: numberField(),
  /** Time an enemy stands still after being hit by a projectile, ms. */
  enemyStaggerMs: numberField(),
} as const;

export type CombatTuning = InferBlock<typeof COMBAT_SPEC>;

/**
 * A pounce needs travel time: a telegraph with a 0 ms pounce would lock the player in place
 * and never move the elite.
 */
function checkPounce(
  chaser: EliteChaserTuning,
  path: string,
  problems: ProblemSink,
): void {
  if (chaser.pounceTelegraphMs > 0 && chaser.pounceDurationMs <= 0) {
    problems.add(
      `${path}.pounceDurationMs`,
      'must be > 0 when there is a telegraph — a pounce needs travel time',
    );
  }
}

/** Elite chaser extra attack: telegraph, then a short pounce. */
export const ELITE_CHASER_SPEC = {
  /** Telegraph duration before the pounce, ms. */
  pounceTelegraphMs: numberField(),
  /** Speed during the pounce, tiles/second. */
  pounceSpeedTilesPerSecond: numberField(),
  /** Time pouncing in a straight line, ms. */
  pounceDurationMs: numberField(),
  /** Cooldown between two pounces, ms. */
  pounceCooldownMs: numberField(),
  /** Only pounce when the player is within this range, tiles. */
  pounceRangeTiles: numberField(),
} as const;

export type EliteChaserTuning = InferBlock<typeof ELITE_CHASER_SPEC>;

/** Elite caster extra attack: a fan volley instead of a single projectile. */
export const ELITE_CASTER_SPEC = {
  /** Projectiles per volley; odd and >= 1 so there is a centre projectile. */
  volleyShots: numberField({ integer: true, positive: true }),
  /** Angular offset between two adjacent projectiles, radians. */
  volleySpreadRadians: numberField(),
} as const;

export type EliteCasterTuning = InferBlock<typeof ELITE_CASTER_SPEC>;

/** Elite tank extra attack: charge `extraCharges` more times, each locking a new direction. */
export const ELITE_TANK_SPEC = {
  extraCharges: numberField({ integer: true }),
} as const;

export type EliteTankTuning = InferBlock<typeof ELITE_TANK_SPEC>;

/** Elite bomber extra attack: wider blast radius plus a delayed second shockwave pulse. */
export const ELITE_BOMBER_SPEC = {
  /** Multiplier applied to `roles.bomber.blastRadiusTiles` on the primary blast (>= 1). */
  blastRadiusMultiplier: numberField({ positive: true, min: 1 }),
  /** Delay between primary blast and secondary pulse, ms. */
  doublePulseDelayMs: numberField({ integer: true }),
  /** Multiplier applied to `roles.bomber.blastRadiusTiles` on the secondary pulse (>= 1). */
  doublePulseRadiusMultiplier: numberField({ positive: true, min: 1 }),
} as const;

export type EliteBomberTuning = InferBlock<typeof ELITE_BOMBER_SPEC>;

/** Elite buffer extra attack: wider, stronger haste aura and a defensive spread when solo. */
export const ELITE_BUFFER_SPEC = {
  /** Multiplier applied to `roles.buffer.buffRadiusTiles` (>= 1). */
  buffRadiusMultiplier: numberField({ positive: true, min: 1 }),
  /** Haste speed multiplier granted by elite buffer (>= 1). */
  buffSpeedMultiplier: numberField({ positive: true, min: 1 }),
  /** Defensive orbs fired when solo (odd >= 1). */
  volleyShots: numberField({ integer: true, positive: true }),
  /** Angular spread between adjacent defensive orbs, radians. */
  volleySpreadRadians: numberField(),
} as const;

export type EliteBufferTuning = InferBlock<typeof ELITE_BUFFER_SPEC>;

/** Elite dasher extra attack: chains `extraCharges` follow-up dashes, re-locking onto the player. */
export const ELITE_DASHER_SPEC = {
  extraCharges: numberField({ integer: true }),
} as const;

export type EliteDasherTuning = InferBlock<typeof ELITE_DASHER_SPEC>;

/** Elite gunner extra attack: fires a second staggered alternating fan volley. */
export const ELITE_GUNNER_SPEC = {
  /** Delay before the second staggered alternating fan volley fires, ms. */
  staggerDelayMs: numberField({ integer: true }),
  /** Fraction of `gunnerSpreadRadians` to shift the second volley so gaps alternate (e.g. `0.5`). */
  staggerAngleOffsetFactor: numberField(),
} as const;

export type EliteGunnerTuning = InferBlock<typeof ELITE_GUNNER_SPEC>;

/** Every number specific to the elite version (GDD §4). */
export const ELITE_SPEC = {
  /** Node scale relative to the regular version (GDD §4: 1.15). */
  scale: numberField({ positive: true }),
  chaser: blockField(ELITE_CHASER_SPEC, checkPounce),
  caster: blockField(ELITE_CASTER_SPEC),
  tank: blockField(ELITE_TANK_SPEC),
  bomber: blockField(ELITE_BOMBER_SPEC),
  buffer: blockField(ELITE_BUFFER_SPEC),
  dasher: blockField(ELITE_DASHER_SPEC),
  gunner: blockField(ELITE_GUNNER_SPEC),
} as const;

export type EliteTuning = InferBlock<typeof ELITE_SPEC>;

/**
 * A flank band wider at the bottom than at the top would make the approach rule pick two
 * different answers for the same distance.
 */
function checkFlankBand(
  ai: EnemyAiTuning,
  path: string,
  problems: ProblemSink,
): void {
  if (ai.flankMaxDistanceTiles < ai.flankMinDistanceTiles) {
    problems.add(
      `${path}.flankMaxDistanceTiles`,
      `must be >= flankMinDistanceTiles (${ai.flankMinDistanceTiles}), got ${ai.flankMaxDistanceTiles}`,
    );
  }
}

/** Tier-2 enemy AI escalation parameters (GDD §15.3): predictive aim, bursts, and flanking. */
export const ENEMY_AI_SPEC = {
  /** First chapter (1-based) where regular casters use predictive lead aim. */
  predictiveMinChapter: numberField({ integer: true, positive: true }),
  /** Lead factor in `0..1` for regular late-chapter casters. */
  predictiveLeadFactor: ratioField(),
  /** Lead factor in `0..1` for elite casters. */
  elitePredictiveLeadFactor: ratioField(),
  /** Hard cap on lead offset distance, tiles (so perpendicular dodges beat it cleanly). */
  predictiveMaxLeadTiles: numberField(),
  /** First chapter (1-based) where regular casters fire a multi-shot burst. */
  casterBurstMinChapter: numberField({ integer: true, positive: true }),
  /** Projectiles per regular late-chapter caster burst. */
  casterBurstShots: numberField({ integer: true, positive: true }),
  /** Angular spacing between burst projectiles, radians. */
  casterBurstSpreadRadians: numberField(),
  /** First chapter (1-based) where elite casters upgrade to the wider fan volley. */
  eliteCasterLateMinChapter: numberField({ integer: true, positive: true }),
  /** Projectiles per late-chapter elite caster fan. */
  eliteCasterLateVolleyShots: numberField({ integer: true, positive: true }),
  /** Lateral flank approach angle for chasers/dashers, radians. */
  flankAngleRadians: numberField(),
  /** Below this distance, flanking chasers collapse directly onto the player, tiles. */
  flankMinDistanceTiles: numberField(),
  /** Above this distance, chasers approach directly without lateral offset, tiles. */
  flankMaxDistanceTiles: numberField(),
  /** Maximum lateral offset distance at mid-range, tiles. */
  flankOffsetTiles: numberField(),
  /** Projectiles per gunner fan volley in early chapters. */
  gunnerVolleyShots: numberField({ integer: true, positive: true }),
  /** First chapter (1-based) where gunners escalate to the wider fan. */
  gunnerLateMinChapter: numberField({ integer: true, positive: true }),
  /** Projectiles per gunner fan volley in late chapters. */
  gunnerLateVolleyShots: numberField({ integer: true, positive: true }),
  /** Angular spacing between adjacent gunner fan projectiles, radians. */
  gunnerSpreadRadians: numberField(),
} as const;

export type EnemyAiTuning = InferBlock<typeof ENEMY_AI_SPEC>;

/**
 * An inverted range band would make the approach rule retreat from the player while walking
 * toward them.
 */
function checkRangeBand(
  role: EnemyRoleTuning,
  path: string,
  problems: ProblemSink,
): void {
  if (role.preferredRangeMaxTiles < role.preferredRangeMinTiles) {
    problems.add(
      `${path}.preferredRangeMaxTiles`,
      `must be >= preferredRangeMinTiles (${role.preferredRangeMinTiles}), got ${role.preferredRangeMaxTiles}`,
    );
  }
}

/**
 * Numbers for one enemy role.
 *
 * The last two fields are 0 for roles that do not use them: chaser/caster never charge, so
 * `chargeSpeedTilesPerSecond` and `chargeDurationMs` = 0. Keeping the schema flat like this
 * lets the JSON table read like a table.
 *
 * `preferredRange*` means, per role: chaser = contact range, caster = spacing band (back off
 * closer than `min`, step in farther than `max`), tank = `max` is strike range.
 *
 * The per-role extras are optional because the original chaser/caster/tank blocks predate them
 * and must not change: a role that does not use a number simply omits it.
 */
export const ROLE_SPEC = {
  /** Base health before elite scaling. */
  health: numberField({ positive: true }),
  /** Walk speed, tiles/second. Elites keep the same speed. */
  speedTilesPerSecond: numberField(),
  /** Minimum cooldown between two attacks, ms. */
  attackCooldownMs: numberField(),
  /** Telegraph duration (attack tell), ms; 0 = no attack needs a tell. */
  telegraphMs: numberField(),
  /** Lower bound of the preferred range band, tiles. */
  preferredRangeMinTiles: numberField(),
  /** Upper bound of the preferred range band, tiles. */
  preferredRangeMaxTiles: numberField(),
  /** Contact damage (or damage per caster projectile). */
  contactDamage: numberField(),
  /** Charge speed, tiles/second; 0 = this role does not charge. */
  chargeSpeedTilesPerSecond: numberField(),
  /** Time charging in a straight line, ms; 0 = this role does not charge. */
  chargeDurationMs: numberField(),
  /**
   * Silhouette factor: node scale relative to the source frame (1 texture px = 1/16 unit).
   * Every monster in the pack uses a 16×16 frame, so a brute can only look "big" through this
   * number (elites multiply it by `enemies.elite.scale`).
   */
  scale: numberField({ positive: true }),
  /** `sniper`: speed of its single shot, tiles/second (much faster than the caster bullet). */
  projectileSpeedTilesPerSecond: optionalNumberField({ positive: true }),
  /** `splitter`: how many `splitling`s it leaves behind (2–3). */
  splitCount: optionalNumberField({ integer: true }),
  /** `bomber`: radial AoE blast radius, tiles. */
  blastRadiusTiles: optionalNumberField({ positive: true }),
  /** `bomber`: radial AoE blast damage before chapter/elite scaling. */
  blastDamage: optionalNumberField({ integer: true, positive: true }),
  /** `buffer`: haste aura radius, tiles. */
  buffRadiusTiles: optionalNumberField({ positive: true }),
  /** `buffer`: haste speed multiplier applied to nearby allies. */
  buffSpeedMultiplier: optionalNumberField({ positive: true, min: 1 }),
  /** `buffer`: haste aura duration, ms. */
  buffDurationMs: optionalNumberField({ integer: true, positive: true }),
} as const;

export type EnemyRoleTuning = InferBlock<typeof ROLE_SPEC>;

export const ENEMIES_SPEC = {
  /** Elite health multiplier (GDD §4: ×2). */
  eliteHealthMultiplier: numberField({ positive: true }),
  /** Elite damage multiplier. */
  eliteDamageMultiplier: numberField({ positive: true }),
  /** Wall margin so an enemy/player centre never touches the room edge, tiles. */
  roomEdgeMarginTiles: numberField(),
  /** Elite-only numbers: scale, extra attack per role. */
  elite: blockField(ELITE_SPEC),
  /** Tier-2 AI numbers: predictive lead, late-chapter bursts, flanking chasers. */
  ai: blockField(ENEMY_AI_SPEC, checkFlankBand),
  roles: keyedBlockField(ROLE_SPEC, ENEMY_ROLES, checkRangeBand),
} as const;

export type EnemiesTuning = InferBlock<typeof ENEMIES_SPEC>;

/** Enemy scaling per chapter. Most difficulty comes from room count/composition, not here. */
export const CHAPTERS_SPEC = {
  /** Enemy health multiplier per chapter, index 0 = chapter 1. */
  enemyHealthMultipliers: fixedTableField({
    length: CHAPTERS_PER_RUN,
    elementLabel: 'numbers',
    entryLabel: 'one factor per chapter',
  }),
  /** Enemy damage multiplier per chapter, index 0 = chapter 1. */
  enemyDamageMultipliers: fixedTableField({
    length: CHAPTERS_PER_RUN,
    elementLabel: 'numbers',
    entryLabel: 'one factor per chapter',
  }),
} as const;

export type ChapterScalingTuning = InferBlock<typeof CHAPTERS_SPEC>;

/** Enemy navigation numbers: flow-field rebuild throttle and the stuck guard. */
export const NAVIGATION_SPEC = {
  /** The shared flow field is rebuilt at most this often, ms — and only when the player moved tile. */
  rebuildMinMs: numberField(),
  /** Window used by the stuck guard: walking this long without ... */
  stuckWindowMs: numberField({ positive: true }),
  /** ... covering this many tiles counts as stuck. */
  stuckDistanceTiles: numberField(),
  /** How long a stuck enemy follows a detour direction before trying the field again, ms. */
  detourMs: numberField(),
} as const;

export type NavigationTuning = InferBlock<typeof NAVIGATION_SPEC>;

export const CAMERA_DEADZONE_SPEC = {
  x: numberField(),
  y: numberField(),
} as const;

export type CameraDeadzoneTuning = InferBlock<typeof CAMERA_DEADZONE_SPEC>;

/** Follow camera numbers: deadzone, look-ahead and smoothing rates. */
export const CAMERA_SPEC = {
  /** Half extents of the box deadzone around the focus, tiles. */
  deadzoneHalfTiles: blockField(CAMERA_DEADZONE_SPEC),
  /** How far ahead of the player's motion the camera aims, tiles. */
  lookAheadTiles: numberField(),
  /** Exponential smoothing rate of the centre, 1/s. */
  followRate: numberField({ positive: true }),
  /** Exponential smoothing rate of the look-ahead offset, 1/s. */
  lookAheadRate: numberField({ positive: true }),
} as const;

export type CameraTuning = InferBlock<typeof CAMERA_SPEC>;

/** Enemy total range of one chapter's normal rooms (index 0 = chapter 1). */
export const CHAPTER_WAVE_TOTAL_SPEC = {
  /** Fewest enemies a normal room of this chapter spawns. */
  min: numberField({ integer: true, positive: true }),
  /** Most enemies a normal room of this chapter spawns. */
  max: numberField({ integer: true, positive: true }),
} as const;

export type ChapterWaveTotal = InferBlock<typeof CHAPTER_WAVE_TOTAL_SPEC>;

/** A total below its minimum would make the room total unrepresentable. */
function checkWaveTotal(
  total: ChapterWaveTotal,
  path: string,
  problems: ProblemSink,
): void {
  if (total.max < total.min) {
    problems.add(`${path}.max`, `must be >= min (${total.min}), got ${total.max}`);
  }
}

/** A first-room cap above the hard cap would never be reached. */
function checkAliveCap(
  waves: WavesTuning,
  path: string,
  problems: ProblemSink,
): void {
  if (waves.aliveCapStart > waves.aliveCap) {
    problems.add(
      `${path}.aliveCapStart`,
      `must be <= aliveCap (${waves.aliveCap}), got ${waves.aliveCapStart}`,
    );
  }
}

/**
 * Wave delivery of a normal room (GDD §13.2): the enemy count arrives over time under an alive
 * cap, with fair spawn/attack rules. Read by `core/enemies/wave-scheduler.ts` and
 * `core/enemies/behaviours.ts` (aggro radius).
 */
export const WAVES_SPEC = {
  /** Most enemies alive at once in a normal room (the ramped cap never exceeds it). */
  aliveCap: numberField({ integer: true, positive: true }),
  /**
   * Alive cap of the **first** room of a run. A run opens with a smaller crowd and grows from
   * room to room, so a fresh chapter's room 1 is a fair fight against a 0-skill player.
   */
  aliveCapStart: numberField({ integer: true, positive: true }),
  /** Added to the alive cap per run slot; `cap(slot) = min(aliveCap, aliveCapStart + step·(slot-1))`. */
  aliveCapStepPerRoom: numberField({ integer: true }),
  /** Simulated time between two spawn batches, ms. */
  spawnIntervalMs: numberField({ positive: true }),
  /** Enemies per batch; the alive cap still wins when fewer slots are free. */
  spawnBatchSize: numberField({ integer: true, positive: true }),
  /** Seeded scatter around a room's authored spawn point, tiles. */
  spawnJitterTiles: numberField(),
  /** How long an on-screen spawn shows its telegraph before it becomes active, ms. */
  telegraphMs: numberField(),
  /** A spawn is never closer to the player than this, tiles. */
  minSpawnDistanceTiles: numberField(),
  /**
   * Preferred upper bound of the spawn distance, tiles (0 = no bound): a room's authored points
   * are spread over 16 screens, so without this the far corner feeds enemies that take 20+ s to
   * walk in and the room stops responding to the player's damage. Spawns outside the band are
   * used only when no free point inside it exists.
   */
  maxSpawnDistanceTiles: numberField(),
  /** Enemies farther from the player than this idle instead of walking toward it, tiles. */
  aggroRadiusTiles: numberField({ positive: true }),
  /** Per chapter: the room total range (one entry per chapter). */
  chapterTotals: blockListField(
    CHAPTER_WAVE_TOTAL_SPEC,
    { length: CHAPTERS_PER_RUN, entryLabel: 'one per chapter' },
    checkWaveTotal,
  ),
} as const;

export type WavesTuning = InferBlock<typeof WAVES_SPEC>;

/**
 * Trauma is a 0..1 ratio: above 1 the offset exceeds the declared amplitude, which is hard to
 * reason about while tuning, so it is reported and clamped.
 */
export const SHAKE_SPEC = {
  /** Maximum amplitude at trauma = 1, tiles. */
  maxOffsetTiles: numberField(),
  /** Trauma lost per second (linear). */
  decayPerSecond: numberField({ positive: true }),
  /** Trauma when the player takes a real hit (0..1). */
  playerHurt: ratioField(),
  /** Trauma when an Explosive enemy detonates (0..1). */
  explosion: ratioField(),
  /** Trauma when a boss body charges into the player (0..1). */
  bossCharge: ratioField(),
} as const;

export type ShakeTuning = InferBlock<typeof SHAKE_SPEC>;

/** Squash/stretch preserving area; each event is a duration + amplitude pair. */
export const SQUASH_SPEC = {
  playerTurnMs: numberField(),
  playerTurnAmount: numberField(),
  playerHurtMs: numberField(),
  playerHurtAmount: numberField(),
  enemyHitMs: numberField(),
  enemyHitAmount: numberField(),
  bossHitMs: numberField(),
  bossHitAmount: numberField(),
} as const;

export type SquashTuning = InferBlock<typeof SQUASH_SPEC>;

/** Damage numbers floating up. */
export const DAMAGE_NUMBER_SPEC = {
  /** How long it lives before fully fading, ms. */
  lifetimeMs: numberField({ positive: true }),
  /** How many tiles it rises over its whole life. */
  riseTiles: numberField(),
  /** Labels pre-built in the pool (no `new` node per hit). */
  poolSize: numberField({ integer: true, positive: true }),
} as const;

export type DamageNumberTuning = InferBlock<typeof DAMAGE_NUMBER_SPEC>;

/** Coins flying to the HUD gold slot when gold is collected. */
export const COIN_SPEC = {
  /** Coins per gold pickup (the amount is split evenly, the last coin takes the remainder). */
  coinsPerPickup: numberField({ integer: true, positive: true }),
  /** Flight time of one coin, ms. */
  durationMs: numberField({ positive: true }),
  /** Each later coin starts this much later than the previous one, ms. */
  staggerMs: numberField(),
  /** Arc height above the straight line, tiles. */
  arcHeightTiles: numberField(),
  /** Coins pre-built in the pool. */
  poolSize: numberField({ integer: true, positive: true }),
} as const;

export type CoinTuning = InferBlock<typeof COIN_SPEC>;

/** Muzzle flash per shot. */
export const MUZZLE_SPEC = {
  /** FX width, world units. */
  drawUnits: numberField({ positive: true }),
  lifetimeMs: numberField({ positive: true }),
  /** Distance from the player centre to the muzzle tip, tiles. */
  offsetTiles: numberField(),
} as const;

export type MuzzleTuning = InferBlock<typeof MUZZLE_SPEC>;

/** Weapon VFX: bullet trail, crit hitstop, impact sizes, aura. */
export const VFX_SPEC = {
  /** Milliseconds between two ghosts of the same bullet. */
  trailSpawnMs: numberField({ positive: true }),
  /** Ghost lifetime, ms (ghosts × spawnMs ≈ lifetime keeps the count steady). */
  trailLifetimeMs: numberField({ positive: true }),
  /** Ghost nodes pre-built once (no node per frame). */
  trailPoolSize: numberField({ integer: true, positive: true }),
  /** Hitstop on a crit, ms — slightly longer than `combat.enemyHitstopMs`, damage unchanged. */
  critHitstopMs: numberField({ positive: true }),
  /** Width of a normal hit impact, world units. */
  impactDrawUnits: numberField({ positive: true }),
  /** Width of a crit impact, world units. */
  critImpactDrawUnits: numberField({ positive: true }),
  /** Aura ring width at the player's feet, world units. */
  auraDrawUnits: numberField({ positive: true }),
  /** How far below the player centre the aura sits, tiles. */
  auraOffsetTiles: numberField(),
} as const;

export type VfxTuning = InferBlock<typeof VFX_SPEC>;

/** All juice numbers. */
export const FEEL_SPEC = {
  shake: blockField(SHAKE_SPEC),
  squash: blockField(SQUASH_SPEC),
  damageNumbers: blockField(DAMAGE_NUMBER_SPEC),
  coin: blockField(COIN_SPEC),
  muzzle: blockField(MUZZLE_SPEC),
  vfx: blockField(VFX_SPEC),
} as const;

export type FeelTuning = InferBlock<typeof FEEL_SPEC>;

export const DOOR_WEIGHTS_SPEC = {
  xp: numberField(),
  gold: numberField(),
  heal: numberField(),
  shop: numberField(),
  chest: numberField(),
} as const;

export type DoorWeightsTuning = InferBlock<typeof DOOR_WEIGHTS_SPEC>;

/** A challenge room that pays less XP than a normal kill defeats its purpose. */
function checkXpRoomMultiplier(
  doors: DoorsTuning,
  path: string,
  problems: ProblemSink,
): void {
  if (doors.xpRoomXpMultiplier < 1) {
    problems.add(
      `${path}.xpRoomXpMultiplier`,
      `must be >= 1, got ${doors.xpRoomXpMultiplier}`,
    );
  }
}

/**
 * Door-choice numbers (ADR-021): the gold a `gold` door pays, the XP/elite bonuses of an `xp`
 * challenge door, the flag that enables special rooms, and the relative weights.
 */
export const DOORS_SPEC = {
  /** Extra gold paid when a room's clear reward is `gold`. */
  goldBonus: numberField({ positive: true }),
  /** Base bonus XP chest awarded on clearing an `xp` / Elite challenge room (scaled by chapter). */
  xpBonus: numberField({ integer: true, positive: true }),
  /** Kill XP multiplier inside an `xp` / Elite challenge room (>= 1). */
  xpRoomXpMultiplier: numberField({ positive: true }),
  /** Extra elite spawns added to an `xp` / Elite challenge room (>= 0 integer). */
  xpRoomExtraElites: numberField({ integer: true }),
  /** Heal/shop/chest doors exist in the offer logic; the rooms behind them ship separately. */
  specialRoomsEnabled: booleanField(),
  /** How long the "choose a door" hint stays up after the doors open, ms. */
  hintMs: numberField({ integer: true, positive: true }),
  /** Relative weight of each reward in a door offer; all > 0 so every enabled reward comes up. */
  weights: blockField(DOOR_WEIGHTS_SPEC),
} as const;

export type DoorsTuning = InferBlock<typeof DOORS_SPEC>;

export const SHOP_PRICES_SPEC = {
  common: numberField({ integer: true, positive: true }),
  rare: numberField({ integer: true, positive: true }),
  epic: numberField({ integer: true, positive: true }),
} as const;

export type ShopPricesTuning = InferBlock<typeof SHOP_PRICES_SPEC>;

/** The mid-run shop: a flat heart refill plus one price per skill rarity, in **meta gold**. */
export const SHOP_SPEC = {
  /** Price of the `heart-refill` offer (restores every heart). */
  heartRefill: numberField({ integer: true, positive: true }),
  skillPrices: blockField(SHOP_PRICES_SPEC),
} as const;

export type ShopTuning = InferBlock<typeof SHOP_SPEC>;

/**
 * A heal room that restores nothing is a wasted room. Prices are in meta gold: the shop spends
 * the same gold the save keeps, so a purchase during a run means coming home with less.
 */
export const SPECIAL_ROOMS_SPEC = {
  /** Fraction of max HP restored by the heal NPC and mid-run shop refill (0..1). */
  healFraction: ratioField({ positive: true }),
  /** Gold a chest gives when its seeded reward is `gold`. */
  chestGold: numberField({ integer: true, positive: true }),
  shop: blockField(SHOP_SPEC),
} as const;

export type SpecialRoomsTuning = InferBlock<typeof SPECIAL_ROOMS_SPEC>;

/** Health Potion drop & healing parameters (ADR-025). */
export const HEALTH_POTION_SPEC = {
  /** Hard pre-allocated pool capacity (zero `new` per drop). */
  poolCapacity: numberField({ integer: true, positive: true }),
  /** Drop chance per normal enemy kill in `0..1`. */
  dropChanceNormal: ratioField(),
  /** Drop chance per elite enemy kill in `0..1`. */
  dropChanceElite: ratioField(),
  /** Fraction of max HP restored on pickup in `0..1`. */
  healFraction: ratioField({ positive: true }),
  /** Bonus gold granted if vacuumed at room clear while the player is at full HP. */
  fullHpGoldBonus: numberField({ integer: true }),
} as const;

export type HealthPotionTuning = InferBlock<typeof HEALTH_POTION_SPEC>;

/** Pooled world pickups (Gold Coins + Health Potions). */
export const PICKUPS_SPEC = {
  /** Hard pre-allocated pool capacity for physical world Gold Coins. */
  goldCoinPoolCapacity: numberField({ integer: true, positive: true }),
  healthPotion: blockField(HEALTH_POTION_SPEC),
} as const;

export type PickupsTuning = InferBlock<typeof PICKUPS_SPEC>;

/**
 * Room art density. `detailDensity` is the share of a room's tiles that carry a walkable detail
 * (grass tuft, pebble, bone): above 0.3 the floor turns into a carpet of pebbles.
 * `pathStoneDensity` is the share of trail cells accented with walkable stepping-stone decals.
 */
export const ROOM_ART_SPEC = {
  detailDensity: numberField({ positive: true, atMost: 0.3 }),
  pathStoneDensity: numberField({ positive: true, atMost: 0.5 }),
} as const;

export type RoomArtTuning = InferBlock<typeof ROOM_ART_SPEC>;

/** Canopy/roof and walk-in grass numbers. Visual only — no stealth. */
export const COVER_SPEC = {
  /** Opacity of a canopy/roof while the player or an enemy is under it (0..1). */
  overlayAlpha: ratioField(),
  /** Opacity of an actor standing in tall grass (0..1). */
  actorInCoverAlpha: ratioField(),
  /** Exponential fade rate, 1/s — `1 - exp(-fadeRate · dt)` per frame. */
  fadeRate: numberField({ positive: true }),
} as const;

export type CoverTuning = InferBlock<typeof COVER_SPEC>;

/**
 * Boss tuning.
 *
 * `introGraceMs` holds the boss idle on room entry so entering after minutes of play never
 * attacks, teleports, or lunges on frame 1. `healthByChapter` sets each chapter's boss max HP
 * (index 0 = chapter 1), keeping all balance numbers in `config/tuning.json`.
 */
export const BOSS_SPEC = {
  /** Entrance grace window before the boss starts step 0, ms. */
  introGraceMs: numberField({ integer: true }),
  /** Max health for each chapter's bosses (index 0 = chapter 1), positive integers. */
  healthByChapter: fixedTableField({
    length: CHAPTERS_PER_RUN,
    elementLabel: 'positive integers',
    entryLabel: 'one per chapter',
    positiveInteger: true,
  }),
} as const;

export type BossTuning = InferBlock<typeof BOSS_SPEC>;

/** XP level-up threshold curve: `round((base + linear·i + quadratic·i²) · chapterMultiplier)`. */
export const XP_CURVE_SPEC = {
  /** Base XP required for level 1 → 2 before chapter scaling. */
  baseThreshold: numberField({ integer: true, positive: true }),
  /** Linear XP increase added per subsequent level. */
  linearStep: numberField(),
  /** Quadratic XP term per level index squared (early levels quick, late levels paced). */
  quadraticStep: numberField(),
  /** Per-chapter threshold multiplier (index 0 = chapter 1) matching chapter enemy volume. */
  chapterMultipliers: fixedTableField({
    length: CHAPTERS_PER_RUN,
    elementLabel: 'numbers',
    entryLabel: 'one factor per chapter',
  }),
} as const;

export type XpCurveTuning = InferBlock<typeof XP_CURVE_SPEC>;

/** A pickup radius beyond the magnet radius would collect orbs that never accelerate. */
function checkOrbRadii(
  orbs: XpOrbsTuning,
  path: string,
  problems: ProblemSink,
): void {
  if (orbs.pickupRadiusTiles > orbs.magnetRadiusTiles) {
    problems.add(
      `${path}.pickupRadiusTiles`,
      `must be <= magnetRadiusTiles (${orbs.magnetRadiusTiles}), got ${orbs.pickupRadiusTiles}`,
    );
  }
}

/** Pooled XP orb scatter, magnet acceleration, pickup, and room-clear vacuum physics. */
export const XP_ORBS_SPEC = {
  /** Hard pre-allocated pool capacity (zero `new` per drop). */
  poolCapacity: numberField({ integer: true, positive: true }),
  /** Outward scatter speed on drop, tiles/second. */
  scatterSpeedTilesPerSecond: numberField(),
  /** Duration of the initial scatter glide before settling, ms. */
  scatterDurationMs: numberField(),
  /** Radius within which orbs accelerate toward the player, tiles. */
  magnetRadiusTiles: numberField({ positive: true }),
  /** Radius within which an orb is collected, tiles (`<= magnetRadiusTiles`). */
  pickupRadiusTiles: numberField({ positive: true }),
  /** Acceleration toward player while inside magnet radius, tiles/s². */
  magnetAccelTilesPerSecondSq: numberField({ positive: true }),
  /** Top speed while pulled by the magnet, tiles/s. */
  magnetMaxSpeedTilesPerSecond: numberField({ positive: true }),
  /** Acceleration across the whole room once the room clears (auto-vacuum), tiles/s². */
  vacuumAccelTilesPerSecondSq: numberField({ positive: true }),
  /** Top speed during room-clear auto-vacuum, tiles/s. */
  vacuumMaxSpeedTilesPerSecond: numberField({ positive: true }),
} as const;

export type XpOrbsTuning = InferBlock<typeof XP_ORBS_SPEC>;

/** Escalating gold cost to reroll a 1-of-3 level-up skill offer. */
export const XP_REROLL_SPEC = {
  /** Gold cost of the first reroll (`rerollsUsed = 0`). */
  baseCost: numberField({ integer: true }),
  /** Additional gold added for each subsequent reroll. */
  costStep: numberField({ integer: true }),
} as const;

export type XpRerollTuning = InferBlock<typeof XP_REROLL_SPEC>;

/** Safety wave emitted when closing the mid-combat level-up modal (ADR-021). */
export const LEVEL_UP_WAVE_SPEC = {
  /** Radial reach around the player within which enemies are pushed back, tiles. */
  knockbackRadiusTiles: numberField({ positive: true }),
  /** Knockback distance applied to pushed enemies, tiles. */
  knockbackDistanceTiles: numberField({ positive: true }),
  /** Knockback duration applied to pushed enemies, ms. */
  knockbackDurationMs: numberField({ positive: true }),
  /** Player invulnerability window upon resuming from the level-up modal, ms. */
  resumeInvulnerabilityMs: numberField({ integer: true }),
} as const;

export type LevelUpWaveTuning = InferBlock<typeof LEVEL_UP_WAVE_SPEC>;

/** Every XP & level-up tuning number (ADR-021). */
export const XP_SPEC = {
  curve: blockField(XP_CURVE_SPEC),
  /** Base XP dropped by each enemy role (`splitling` = 0 to prevent splitter farming). */
  roles: keyedNumberField(ENEMY_ROLES, { integer: true }),
  /** XP multiplier for elite enemies (>= 1). */
  eliteMultiplier: numberField({ positive: true, min: 1 }),
  orbs: blockField(XP_ORBS_SPEC, checkOrbRadii),
  reroll: blockField(XP_REROLL_SPEC),
  levelUpWave: blockField(LEVEL_UP_WAVE_SPEC),
} as const;

export type XpTuning = InferBlock<typeof XP_SPEC>;

/** Living Village Hub population numbers: animal yard leash and plaza keep-out. */
export const HUB_SPEC = {
  /** How far (tiles) a village animal may stray from the spot the map placed it. */
  animalYardLeashTiles: numberField({ positive: true }),
  /** Animals never come closer than this (tiles) to the village spawn: the plaza stays people-only. */
  animalPlazaKeepOutTiles: numberField({ positive: true }),
} as const;

export type HubTuning = InferBlock<typeof HUB_SPEC>;

/** Meteor (`mage-meteor`): periodic heavy AoE on the densest cluster. */
export const MAGE_METEOR_SPEC = {
  /** Interval at 1 stack, ms. */
  intervalMs: numberField({ positive: true }),
  /** Shorter interval per extra stack, ms (subtracted from `intervalMs`). */
  intervalStepMs: numberField(),
  /** Meteor AoE radius, tiles. */
  radiusTiles: numberField({ positive: true }),
  /** AoE damage as a multiple of the player's per-shot damage. */
  damageRatio: numberField({ positive: true }),
  /** Burn DPS as a multiple of the player's per-shot damage. */
  burnDpsRatio: numberField(),
  /** Burn duration, ms. */
  burnDurationMs: numberField({ integer: true }),
} as const;

export type MageMeteorTuning = InferBlock<typeof MAGE_METEOR_SPEC>;

/** Frost Orbs (`mage-frost-orbs`): orbiting contact spheres. */
export const MAGE_FROST_ORBS_SPEC = {
  /** Orbs at 1 stack. */
  baseCount: numberField({ integer: true }),
  /** Extra orbs per additional stack. */
  countPerStack: numberField({ integer: true }),
  /** Orbit radius around the Mage, tiles. */
  radiusTiles: numberField({ positive: true }),
  /** Orbit angular speed at base, radians/second. */
  orbitRadiansPerSecond: numberField({ positive: true }),
  /** Orbit speed multiplier while the Evolution is owned. */
  evolvedOrbitMultiplier: numberField({ positive: true }),
  /** Contact radius of one orb, tiles. */
  hitRadiusTiles: numberField({ positive: true }),
  /** Contact DPS as a multiple of the player's per-shot damage. */
  damagePerSecondRatio: numberField({ positive: true }),
  /** Heavy slow speed factor `0..1` on contact. */
  slowFactor: ratioField(),
  /** Slow duration, ms. */
  slowDurationMs: numberField({ integer: true }),
} as const;

export type MageFrostOrbsTuning = InferBlock<typeof MAGE_FROST_ORBS_SPEC>;

/** Storm Strike (`mage-storm-strike`): on-hit lightning proc. */
export const MAGE_STORM_STRIKE_SPEC = {
  /** Proc chance at 1 stack. */
  procChance: ratioField(),
  /** Extra proc chance per additional stack. */
  procChancePerStack: ratioField(),
  /** Bolt damage as a multiple of the player's per-shot damage. */
  damageRatio: numberField({ positive: true }),
} as const;

export type MageStormStrikeTuning = InferBlock<typeof MAGE_STORM_STRIKE_SPEC>;

/** Arcane Pulse (`mage-arcane-pulse`): every-Nth-shot ring. */
export const MAGE_ARCANE_PULSE_SPEC = {
  /** Ring fires on every Nth auto-fire shot. */
  shotEvery: numberField({ integer: true, positive: true }),
  /** Ring radius, tiles. */
  radiusTiles: numberField({ positive: true }),
  /** Ring damage at 1 stack, as a multiple of the player's per-shot damage. */
  damageRatio: numberField(),
  /** Extra damage ratio per additional stack. */
  damageRatioPerStack: numberField(),
} as const;

export type MageArcanePulseTuning = InferBlock<typeof MAGE_ARCANE_PULSE_SPEC>;

/** Elemental Cataclysm (`mage-elemental-cataclysm`): Evolution extras. */
export const MAGE_EVOLUTION_SPEC = {
  /** Ice-shard launch interval, ms. */
  shardIntervalMs: numberField({ integer: true, positive: true }),
  /** Shard damage as a multiple of the player's per-shot damage. */
  shardDamageRatio: numberField({ positive: true }),
  /** Orb damage multiplier against ignited (burning) foes. */
  shatterBurnMultiplier: numberField({ positive: true }),
} as const;

export type MageEvolutionTuning = InferBlock<typeof MAGE_EVOLUTION_SPEC>;

/** One class's exclusive-skill tuning block. */
export const MAGE_SPEC = {
  meteor: blockField(MAGE_METEOR_SPEC),
  frostOrbs: blockField(MAGE_FROST_ORBS_SPEC),
  stormStrike: blockField(MAGE_STORM_STRIKE_SPEC),
  arcanePulse: blockField(MAGE_ARCANE_PULSE_SPEC),
  evolution: blockField(MAGE_EVOLUTION_SPEC),
} as const;

export type MageClassSkillsTuning = InferBlock<typeof MAGE_SPEC>;

/** Playable character IDs validated in `config/tuning.json`. */
export const TUNING_CHARACTER_IDS = ['ninja', 'archer', 'mage', 'cultivator'] as const;

export type TuningCharacterId = (typeof TUNING_CHARACTER_IDS)[number];

/** Layer 1 per-class base stat deltas & multipliers relative to the `combat` baseline. */
export const CHARACTER_BASE_STATS_SPEC = {
  /** Signed integer HP delta added to `combat.playerBaseMaxHp`. */
  maxHpDelta: signedIntegerField({ min: -80, max: 200 }),
  damageMult: numberField({ positive: true }),
  fireRateMult: numberField({ positive: true }),
  moveSpeedMult: numberField({ positive: true }),
  projectileSpeedMult: numberField({ positive: true }),
  targetingRangeMult: numberField({ positive: true }),
} as const;

export type CharacterBaseStatsTuning = InferBlock<
  typeof CHARACTER_BASE_STATS_SPEC
>;

/** Layer 2 per-class starting passive parameters. */
export const CHARACTER_PASSIVE_SPEC = {
  /** Additive move-speed bonus ratio (`0.1` = +10% move speed). */
  moveSpeedBonus: numberField(),
  /** Multiplicative Dash cooldown factor (`0.85` = -15% cooldown). */
  dashCooldownMult: numberField({ positive: true }),
  /** Additive base pierce count. */
  pierceAdd: numberField({ integer: true }),
  /** Additive crit chance in `0..1`. */
  critChanceAdd: ratioField(),
  /** Minimum crit multiplier applied when crit chance > 0 (`>= 1`). */
  critMultiplier: numberField({ positive: true, min: 1 }),
  /** Multiplicative Signature Active cooldown factor (`0.8` = -20%). */
  activeCooldownMult: numberField({ positive: true }),
  /** Additive Signature Active power bonus (`0.25` = +25%). */
  activePowerBonus: numberField(),
  /** Additive AoE power bonus (`0.25` = +25%). */
  aoePowerBonus: numberField(),
  /** Multiplicative base damage bonus ratio (`0.15` = +15%). */
  damageBonus: numberField(),
  /** Execute threshold in `0..1` (`0` = disabled; `0.3` = enemies below 30% HP). */
  executeThreshold: ratioField(),
  /** Additive execute damage bonus ratio (`0.1` = +10%). */
  executeBonus: numberField(),
} as const;

export type CharacterPassiveTuning = InferBlock<
  typeof CHARACTER_PASSIVE_SPEC
>;

/** Layer 3 per-class Signature Active parameters. */
export const CHARACTER_SIGNATURE_SPEC = {
  cooldownMs: numberField({ integer: true, positive: true }),
  hitCooldownReductionMs: numberField({ integer: true }),
  killCooldownReductionMs: numberField({ integer: true }),
  projectileCount: numberField({ integer: true, positive: true }),
  maxProjectileCount: numberField({ integer: true, positive: true }),
  fanArcDegrees: numberField({ max: 360 }),
  speedTilesPerSecond: numberField({ positive: true }),
  radiusTiles: numberField({ positive: true }),
  ttlMs: numberField({ integer: true, positive: true }),
  damageMultiplier: numberField({ positive: true }),
  pierceCount: numberField({ integer: true }),
  homing: booleanField(),
  /** Radial AoE nova radius in tiles (`0` when the signature has no radial nova). */
  novaRadiusTiles: numberField(),
  /** Radial AoE nova damage multiplier (`0` when the signature has no radial nova). */
  novaDamageMultiplier: numberField(),
  /** Radial AoE slow/freeze speed factor in `0..1` (`1` = no slow). */
  novaSlowFactor: ratioField(),
  /** Radial AoE slow/freeze duration in ms (`0` = no slow). */
  novaSlowDurationMs: numberField({ integer: true }),
  /** Duration in ms to hide the worn back attachment during the signature (`0` = do not hide). */
  hideAttachmentMs: numberField({ integer: true }),
} as const;

export type CharacterSignatureTuning = InferBlock<
  typeof CHARACTER_SIGNATURE_SPEC
>;

/**
 * The barrage can never be wider than its capped projectile count. A `maxProjectileCount` of 0
 * is the fallback for an already-reported invalid value, so the rule stays quiet then instead
 * of adding a second problem for the same field.
 */
function checkSignatureProjectiles(
  signature: CharacterSignatureTuning,
  path: string,
  problems: ProblemSink,
): void {
  if (
    signature.maxProjectileCount > 0 &&
    signature.maxProjectileCount < signature.projectileCount
  ) {
    problems.add(
      `${path}.maxProjectileCount`,
      `must be >= projectileCount (${signature.projectileCount}), got ${signature.maxProjectileCount}`,
    );
  }
}

/** Complete tuning block for one playable character class. */
export const CHARACTER_SPEC = {
  /** Chapter clear milestone for free unlock (`0` = unlocked from start, `1..3` = clear Ch1..Ch3). */
  unlockChapter: signedIntegerField({ min: 0, max: CHAPTERS_PER_RUN - 1 }),
  /** Meta gold cost for early unlock (`0` for default unlocked classes). */
  unlockGoldCost: numberField({ integer: true }),
  baseStats: blockField(CHARACTER_BASE_STATS_SPEC),
  passive: blockField(CHARACTER_PASSIVE_SPEC),
  signature: blockField(CHARACTER_SIGNATURE_SPEC, checkSignatureProjectiles),
} as const;

export type CharacterTuning = InferBlock<typeof CHARACTER_SPEC>;

/** All 4 playable character tuning blocks keyed by character id. */
export type CharactersTuning = Readonly<Record<TuningCharacterId, CharacterTuning>>;

/** Mưa Tên (`archer-arrow-rain`): every-Nth-shot volley. */
export const ARROW_RAIN_SPEC = {
  /** Auto-fire shots between two volleys (1-based counter; 5 = shots 5, 10, …). */
  everyShots: numberField({ integer: true, positive: true }),
  /** Volley AoE radius, tiles. */
  radiusTiles: numberField({ positive: true }),
  /** Damage multiplier of the shot damage, one entry per stack (index 0 = 1 stack). */
  damageRatioByStack: numberListField(),
} as const;

export type ArrowRainTuning = InferBlock<typeof ARROW_RAIN_SPEC>;

/** Tên Tách Chùm (`archer-split-arrow`): first-hit split. */
export const SPLIT_ARROW_SPEC = {
  /** Projectiles spawned per split. */
  arrows: numberField({ integer: true, positive: true }),
  /** Half-angle of each split projectile off the flight direction, degrees. */
  angleDegrees: numberField({ positive: true }),
  /** Damage multiplier of the hit damage, one entry per stack. */
  damageRatioByStack: numberListField(),
} as const;

export type SplitArrowTuning = InferBlock<typeof SPLIT_ARROW_SPEC>;

/** Ấn Ký Săn Mồi (`archer-hunters-mark`): mark, then detonate on crit. */
export const HUNTERS_MARK_SPEC = {
  /** How long a mark stays armed, ms. */
  durationMs: numberField({ positive: true }),
  /** Detonation AoE radius, tiles. */
  radiusTiles: numberField({ positive: true }),
  /** Detonation damage multiplier of the hit damage, one entry per stack. */
  damageRatioByStack: numberListField(),
} as const;

export type HuntersMarkTuning = InferBlock<typeof HUNTERS_MARK_SPEC>;

/** Phong Tiễn (`archer-wind-arrow`): hit-momentum buff. */
export const WIND_ARROW_SPEC = {
  /** Momentum cap (each hit adds 1). */
  momentumCap: numberField({ integer: true, positive: true }),
  /** Gap between hits that resets momentum, ms. */
  resetMs: numberField({ positive: true }),
  /** Buff lifetime, ms. */
  buffDurationMs: numberField({ positive: true }),
  /** Additive fire-rate bonus per momentum point per skill stack (0.01 = +1%). */
  fireRatePerMomentum: numberField(),
  /** Additive projectile-speed bonus per momentum point per skill stack (0.02 = +2%). */
  projectileSpeedPerMomentum: numberField(),
} as const;

export type WindArrowTuning = InferBlock<typeof WIND_ARROW_SPEC>;

/** Thiên Tiễn Lôi Đình (`archer-sky-tempest`): radial piercing volley on each rain. */
export const SKY_TEMPEST_SPEC = {
  /** Projectiles per radial volley. */
  arrows: numberField({ integer: true, positive: true }),
  /** Enemies every volley projectile passes through. */
  pierce: numberField({ integer: true }),
  /** Damage multiplier of the shot damage. */
  damageRatio: numberField({ positive: true }),
} as const;

export type SkyTempestTuning = InferBlock<typeof SKY_TEMPEST_SPEC>;

/** Archer class-skill numbers. */
export const ARCHER_CLASS_SKILLS_SPEC = {
  arrowRain: blockField(ARROW_RAIN_SPEC),
  splitArrow: blockField(SPLIT_ARROW_SPEC),
  huntersMark: blockField(HUNTERS_MARK_SPEC),
  windArrow: blockField(WIND_ARROW_SPEC),
  skyTempest: blockField(SKY_TEMPEST_SPEC),
} as const;

export type ArcherClassSkillTuning = InferBlock<
  typeof ARCHER_CLASS_SKILLS_SPEC
>;

/** Player dash timing, speed and i-frames (ADR-022). */
export const DASH_SPEC = {
  /** Game-time action buffer window, ms (freezes during pause/hitstop). */
  bufferMs: numberField({ integer: true }),
  /** Base cooldown between dashes, ms. */
  cooldownMs: numberField({ integer: true, positive: true }),
  /** Dash movement duration, ms. */
  durationMs: numberField({ integer: true, positive: true }),
  /** Dash speed, tiles/second. */
  speedTilesPerSecond: numberField({ positive: true }),
  /** Invulnerability window granted when starting a dash, ms. */
  invulnerabilityMs: numberField({ integer: true }),
} as const;

export type DashTuning = InferBlock<typeof DASH_SPEC>;

/** Signature Active Skill tuning. */
export const ACTIVE_SKILL_SPEC = {
  /** Game-time action buffer window, ms. */
  bufferMs: numberField({ integer: true }),
} as const;

export type ActiveSkillTuning = InferBlock<typeof ACTIVE_SKILL_SPEC>;

/** Ninja exclusive skill *Phân Thân Ám Ảnh* (shadow clone) tuning. */
export const NINJA_SHADOW_CLONE_SPEC = {
  /** Clone shuriken damage as a fraction of the player's shot damage, indexed per stack. */
  damageRatioByStack: numberTableField({
    length: 3,
    positive: true,
  }),
  /** Clone lifetime, ms. */
  durationMs: numberField({ positive: true }),
  /** Time between two clone shurikens, ms. */
  fireIntervalMs: numberField({ integer: true, positive: true }),
  /** Clone auto-aim range, tiles. */
  rangeTiles: numberField({ positive: true }),
  projectileSpeedTilesPerSecond: numberField({ positive: true }),
  projectileTtlMs: numberField({ integer: true, positive: true }),
} as const;

export type NinjaShadowCloneTuning = InferBlock<
  typeof NINJA_SHADOW_CLONE_SPEC
>;

/** Ninja exclusive skill *Phi Tiêu Độc Vụ* (venom shuriken) tuning. */
export const NINJA_VENOM_SHURIKEN_SPEC = {
  /** Throw the giant venom shuriken every N auto-fire shots. */
  everyNShots: numberField({ integer: true, positive: true }),
  /** Cloud damage per tick (not per second), indexed per stack. */
  damageByStack: numberTableField({ length: 3, positive: true }),
  /** Cloud radius, tiles, indexed per stack. */
  radiusTilesByStack: numberTableField({ length: 3, positive: true }),
  /** Cloud lifetime, ms, indexed per stack. */
  durationMsByStack: numberTableField({ length: 3, positive: true }),
  /** Time between two cloud damage ticks, ms. */
  damageTickMs: numberField({ integer: true, positive: true }),
  projectileSpeedTilesPerSecond: numberField({ positive: true }),
  projectileTtlMs: numberField({ integer: true, positive: true }),
} as const;

export type NinjaVenomShurikenTuning = InferBlock<
  typeof NINJA_VENOM_SHURIKEN_SPEC
>;

/** Ninja exclusive skill *Liên Hoàn Kunai* (kunai burst) tuning. */
export const NINJA_KUNAI_BURST_SPEC = {
  /** Kunai per kill at stack 1. */
  baseKunai: numberField({ integer: true, positive: true }),
  /** Extra kunai per additional stack. */
  kunaiPerStack: numberField({ integer: true }),
  /** Damage per kunai. */
  damage: numberField({ positive: true }),
  speedTilesPerSecond: numberField({ positive: true }),
  ttlMs: numberField({ integer: true, positive: true }),
  radiusTiles: numberField({ positive: true }),
} as const;

export type NinjaKunaiBurstTuning = InferBlock<typeof NINJA_KUNAI_BURST_SPEC>;

/** Ninja exclusive skill *Bom Khói Ẩn Thân* (smoke bomb) tuning. */
export const NINJA_SMOKE_BOMB_SPEC = {
  /** Enemy speed reduction fraction inside the smoke, indexed per stack. */
  slowByStack: numberTableField({ length: 2, positive: true }),
  /** Player fire-rate bonus fraction inside the smoke, indexed per stack. */
  fireRateBonusByStack: numberTableField({ length: 2 }),
  /** Smoke radius, tiles, indexed per stack. */
  radiusTilesByStack: numberTableField({ length: 2, positive: true }),
  /** Smoke lifetime, ms, indexed per stack. */
  durationMsByStack: numberTableField({ length: 2, positive: true }),
} as const;

export type NinjaSmokeBombTuning = InferBlock<typeof NINJA_SMOKE_BOMB_SPEC>;

/** Complete Ninja class-exclusive skill tuning block. */
export const NINJA_CLASS_SKILLS_SPEC = {
  shadowClone: blockField(NINJA_SHADOW_CLONE_SPEC),
  venomShuriken: blockField(NINJA_VENOM_SHURIKEN_SPEC),
  kunaiBurst: blockField(NINJA_KUNAI_BURST_SPEC),
  smokeBomb: blockField(NINJA_SMOKE_BOMB_SPEC),
} as const;

export type NinjaClassSkillsTuning = InferBlock<
  typeof NINJA_CLASS_SKILLS_SPEC
>;

/** Cultivator exclusive skill *Ngự Kiếm Hộ Thể* (orbit swords) tuning. */
export const CULTIVATOR_ORBIT_SWORDS_SPEC = {
  /** Sword count per stack. */
  swordsByStack: numberTableField({ length: 3, integer: true, positive: true }),
  /** Time between two slash cadences, ms. */
  slashIntervalMs: numberField({ integer: true, positive: true }),
  /** Slash damage as a fraction of the player's shot damage, indexed per stack. */
  damageRatioByStack: numberTableField({ length: 3, positive: true }),
  /** How far a sword darts from the player, tiles, indexed per stack. */
  reachTilesByStack: numberTableField({ length: 3, positive: true }),
  dartSpeedTilesPerSecond: numberField({ positive: true }),
  /** Out-and-back travel time of one dart, ms. */
  dartTravelMs: numberField({ integer: true, positive: true }),
  /** Orbit radius around the player, tiles (view + mini-wave origin). */
  orbitRadiusTiles: numberField({ positive: true }),
  /** Orbit angular speed, radians/second (view + mini-wave origin). */
  orbitSpinRadiansPerSecond: numberField({ positive: true }),
} as const;

export type CultivatorOrbitSwordsTuning = InferBlock<
  typeof CULTIVATOR_ORBIT_SWORDS_SPEC
>;

/** Cultivator exclusive skill *Kiếm Trận* (sword array) tuning. */
export const CULTIVATOR_SWORD_ARRAY_SPEC = {
  /** Array radius, tiles, indexed per stack. */
  radiusTilesByStack: numberTableField({ length: 2, positive: true }),
  /** Array lifetime, ms, indexed per stack. */
  durationMsByStack: numberTableField({ length: 2, positive: true }),
  /** Damage per slice tick as a fraction of the player's shot damage, indexed per stack. */
  damageRatioByStack: numberTableField({ length: 2, positive: true }),
  /** Time between two slice ticks, ms. */
  tickMs: numberField({ integer: true, positive: true }),
} as const;

export type CultivatorSwordArrayTuning = InferBlock<
  typeof CULTIVATOR_SWORD_ARRAY_SPEC
>;

/** Cultivator exclusive skill *Kiếm Khí Bán Nguyệt* (sword qi) tuning. */
export const CULTIVATOR_SWORD_QI_SPEC = {
  /** Unleash a crescent every N auto-fire shots. */
  everyNShots: numberField({ integer: true, positive: true }),
  /** Wave damage as a fraction of the player's shot damage, indexed per stack. */
  damageRatioByStack: numberTableField({ length: 3, positive: true }),
  /** Crescent half-width, tiles, indexed per stack. */
  halfWidthTilesByStack: numberTableField({ length: 3, positive: true }),
  /** Wave travel lifetime, ms, indexed per stack. */
  durationMsByStack: numberTableField({ length: 3, positive: true }),
  speedTilesPerSecond: numberField({ positive: true }),
} as const;

export type CultivatorSwordQiTuning = InferBlock<
  typeof CULTIVATOR_SWORD_QI_SPEC
>;

/** Cultivator exclusive skill *Hộ Tâm Linh Khí* (qi barrier) tuning. */
export const CULTIVATOR_QI_BARRIER_SPEC = {
  /** Gauge charge per damaging hit in `0..1`, indexed per stack. */
  chargeByStack: numberTableField({ length: 3, positive: true, max: 1 }),
  /** Radial sword-qi waves released when the shield is raised, indexed per stack. */
  wavesByStack: numberTableField({ length: 3, integer: true, positive: true }),
  /** Wave damage as a fraction of the player's shot damage, indexed per stack. */
  waveDamageRatioByStack: numberTableField({ length: 3, positive: true }),
  /** Wave half-width, tiles, indexed per stack. */
  waveHalfWidthTilesByStack: numberTableField({ length: 3, positive: true }),
  /** Wave travel lifetime, ms, indexed per stack. */
  waveDurationMsByStack: numberTableField({ length: 3, positive: true }),
  waveSpeedTilesPerSecond: numberField({ positive: true }),
} as const;

export type CultivatorQiBarrierTuning = InferBlock<
  typeof CULTIVATOR_QI_BARRIER_SPEC
>;

/** Cultivator Class Evolution *Vạn Kiếm Quy Tông* tuning. */
export const CULTIVATOR_MYRIAD_SWORDS_SPEC = {
  /** Period between automatic Sword Arrays, ms. */
  arrayIntervalMs: numberField({ integer: true, positive: true }),
  /** Mini wave damage as a fraction of the player's shot damage. */
  miniWaveDamageRatio: numberField({ positive: true }),
  /** Mini wave half-width, tiles. */
  miniWaveRadiusTiles: numberField({ positive: true }),
  /** Mini wave travel lifetime, ms. */
  miniWaveDurationMs: numberField({ integer: true, positive: true }),
  miniWaveSpeedTilesPerSecond: numberField({ positive: true }),
} as const;

export type CultivatorMyriadSwordsTuning = InferBlock<
  typeof CULTIVATOR_MYRIAD_SWORDS_SPEC
>;

/** Complete Cultivator class-exclusive skill tuning block. */
export const CULTIVATOR_CLASS_SKILLS_SPEC = {
  orbitSwords: blockField(CULTIVATOR_ORBIT_SWORDS_SPEC),
  swordArray: blockField(CULTIVATOR_SWORD_ARRAY_SPEC),
  swordQi: blockField(CULTIVATOR_SWORD_QI_SPEC),
  qiBarrier: blockField(CULTIVATOR_QI_BARRIER_SPEC),
  myriadSwords: blockField(CULTIVATOR_MYRIAD_SWORDS_SPEC),
} as const;

export type CultivatorClassSkillsTuning = InferBlock<
  typeof CULTIVATOR_CLASS_SKILLS_SPEC
>;

/** Class-exclusive skill tuning, one block per class. */
export const CLASS_SKILLS_SPEC = {
  ninja: blockField(NINJA_CLASS_SKILLS_SPEC),
  archer: blockField(ARCHER_CLASS_SKILLS_SPEC),
  mage: blockField(MAGE_SPEC),
  cultivator: blockField(CULTIVATOR_CLASS_SKILLS_SPEC),
} as const;

export type ClassSkillsTuning = InferBlock<typeof CLASS_SKILLS_SPEC>;

/** Data source, used in error messages so whoever fixes it knows which file to open. */
export const TUNING_SOURCE_PATH = 'config/tuning.json';

/** Collect every problem then throw a single `Error` (same shape as `level-data.ts`). */
class ProblemList implements ProblemSink {
  private readonly items: string[] = [];

  add(path: string, message: string): void {
    this.items.push(`${path}: ${message}`);
  }

  throwIfAny(): void {
    if (this.items.length === 0) return;

    const details = this.items.map((item) => `  - ${item}`).join('\n');
    throw new Error(
      `${TUNING_SOURCE_PATH} is invalid (${this.items.length} problem(s))\n${details}`,
    );
  }
}

/** Deep freeze so nobody can accidentally change tuned numbers at runtime. */
function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value;

  for (const child of Object.values(value as Record<string, unknown>))
    deepFreeze(child);
  return Object.freeze(value);
}

export type TuningConfig = {
  /** Bump when a field changes meaning, so old saves/replays can tell. */
  readonly version: number;
  readonly combat: CombatTuning;
  readonly chapters: ChapterScalingTuning;
  readonly enemies: EnemiesTuning;
  readonly navigation: NavigationTuning;
  readonly camera: CameraTuning;
  readonly waves: WavesTuning;
  readonly feel: FeelTuning;
  readonly cover: CoverTuning;
  readonly doors: DoorsTuning;
  readonly specialRooms: SpecialRoomsTuning;
  readonly pickups: PickupsTuning;
  readonly roomArt: RoomArtTuning;
  readonly boss: BossTuning;
  readonly xp: XpTuning;
  readonly dash: DashTuning;
  readonly activeSkill: ActiveSkillTuning;
  readonly characters: CharactersTuning;
  readonly classSkills: ClassSkillsTuning;
  readonly hub: HubTuning;
};

export function parseTuning(raw: unknown): TuningConfig {
  if (!isRecord(raw)) {
    throw new Error(
      `${TUNING_SOURCE_PATH} is invalid: root must be an object, got ${describe(raw)}`,
    );
  }

  const problems = new ProblemList();

  let version = 1;
  if (
    typeof raw.version === 'number' &&
    Number.isInteger(raw.version) &&
    raw.version >= 1
  ) {
    version = raw.version;
  } else {
    problems.add(
      'version',
      `must be an integer >= 1, got ${describe(raw.version)}`,
    );
  }

  const config: TuningConfig = {
    version,
    combat: parseBlock(COMBAT_SPEC, raw, 'combat', '', problems),
    chapters: parseBlock(CHAPTERS_SPEC, raw, 'chapters', '', problems),
    enemies: parseBlock(ENEMIES_SPEC, raw, 'enemies', '', problems),
    navigation: parseBlock(NAVIGATION_SPEC, raw, 'navigation', '', problems),
    camera: parseBlock(CAMERA_SPEC, raw, 'camera', '', problems),
    waves: parseBlock(WAVES_SPEC, raw, 'waves', '', problems, checkAliveCap),
    feel: parseBlock(FEEL_SPEC, raw, 'feel', '', problems),
    cover: parseBlock(COVER_SPEC, raw, 'cover', '', problems),
    doors: parseBlock(
      DOORS_SPEC,
      raw,
      'doors',
      '',
      problems,
      checkXpRoomMultiplier,
    ),
    specialRooms: parseBlock(
      SPECIAL_ROOMS_SPEC,
      raw,
      'specialRooms',
      '',
      problems,
    ),
    pickups: parseBlock(PICKUPS_SPEC, raw, 'pickups', '', problems),
    roomArt: parseBlock(ROOM_ART_SPEC, raw, 'roomArt', '', problems),
    boss: parseBlock(BOSS_SPEC, raw, 'boss', '', problems),
    xp: parseBlock(XP_SPEC, raw, 'xp', '', problems),
    dash: parseBlock(DASH_SPEC, raw, 'dash', '', problems),
    activeSkill: parseBlock(ACTIVE_SKILL_SPEC, raw, 'activeSkill', '', problems),
    classSkills: parseBlock(CLASS_SKILLS_SPEC, raw, 'classSkills', '', problems),
    characters: parseKeyedRecord(
      CHARACTER_SPEC,
      TUNING_CHARACTER_IDS,
      raw,
      'characters',
      '',
      problems,
    ),
    hub: parseBlock(HUB_SPEC, raw, 'hub', '', problems),
  };

  problems.throwIfAny();
  return deepFreeze(config);
}
