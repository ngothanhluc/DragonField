import {
  DIRECTIONS,
  type SpriteEntry,
} from '../../assets/scripts/core/art/manifest';

/**
 * Column count of the sheet.
 *
 * `grid` takes columns from `directions`; a single-column sheet (`Dead.png`, `directions: []`) has
 * 1 column. Inferring it from `directions.length` would give a dead sheet 0 columns and divide by
 * zero, so the floor of 1 is part of the contract this test suite locks.
 */
export function frameColumns(entry: SpriteEntry): number {
  return entry.layout === 'strip' ? entry.frames : Math.max(1, entry.directions.length);
}

/** Row count: strip is always 1, grid has one row per frame. */
export function frameRows(entry: SpriteEntry): number {
  return entry.layout === 'strip' ? 1 : entry.frames;
}

/**
 * The required M6 keys, grouped by actor. Tests use this table to prove **every
 * role** has its minimum animation set, not just that "the manifest has many keys".
 */
export const REQUIRED_ACTOR_ANIMATIONS: Readonly<Record<string, readonly string[]>> = {
  player: [
    ...DIRECTIONS.map((dir) => `player.idle.${dir}`),
    ...DIRECTIONS.map((dir) => `player.walk.${dir}`),
    ...DIRECTIONS.map((dir) => `player.attack.${dir}`),
    ...DIRECTIONS.map((dir) => `player.hit.${dir}`),
    ...DIRECTIONS.map((dir) => `player.roll.${dir}`),
    ...DIRECTIONS.map((dir) => `player.dash.${dir}`),
    'player.dead',
  ],
  archer: playableCharacterAnimations('archer'),
  mage: playableCharacterAnimations('mage'),
  cultivator: playableCharacterAnimations('cultivator'),
  attachment: [
    ...DIRECTIONS.map((dir) => `attachment.bow-hand.${dir}`),
    ...DIRECTIONS.map((dir) => `attachment.staff-hand.${dir}`),
    ...DIRECTIONS.map((dir) => `attachment.sword-back.${dir}`),
  ],
  bluebat: monsterAnimations('bluebat'),
  spiderred: monsterAnimations('spiderred'),
  snake3: monsterAnimations('snake3'),
  eye: monsterAnimations('eye'),
  greenoctopus: monsterAnimations('greenoctopus'),
  lanternred: monsterAnimations('lanternred'),
  bear: monsterAnimations('bear'),
  trex: monsterAnimations('trex'),
  cyclope: monsterAnimations('cyclope'),
  // M13 — bomber and buffer monsters (Ch1–Ch4).
  flam: monsterAnimations('flam'),
  mushroom: monsterAnimations('mushroom'),
  flam2: monsterAnimations('flam2'),
  mushroom2: monsterAnimations('mushroom2'),
  spirit: monsterAnimations('spirit'),
  lanterngreen: monsterAnimations('lanterngreen'),
  spirit2: monsterAnimations('spirit2'),
  owl2: monsterAnimations('owl2'),
  // M18 — dasher and gunner monsters (Ch1–Ch4; `spirit` already listed above).
  owl: monsterAnimations('owl'),
  reptile: monsterAnimations('reptile'),
  beast: monsterAnimations('beast'),
  lizard: monsterAnimations('lizard'),
  octopus2: monsterAnimations('octopus2'),
  skull: monsterAnimations('skull'),
  dragon: monsterAnimations('dragon'),
  tengu: ['tengu.idle', 'tengu.walk', 'tengu.attack', 'tengu.hit', 'tengu.trans'],
  squid: [
    'squid.idle',
    'squid.walk',
    'squid.attack',
    'squid.attack-loop',
    'squid.shoot',
    'squid.hit',
  ],
  samurai: [
    'samurai.idle',
    'samurai.walk',
    'samurai.attack.left',
    'samurai.attack.right',
    'samurai.charge.left',
    'samurai.charge.right',
    'samurai.hit',
  ],
  // Ticket #43 — boss pool alternatives.
  frog: ['frog.idle', 'frog.jump', 'frog.charge', 'frog.attack', 'frog.hit'],
  slime: ['slime.idle', 'slime.jump', 'slime.hit'],
  // Ticket #44 — ch3/ch4 pool bosses.
  bamboo: ['bamboo.idle', 'bamboo.walk', 'bamboo.attack', 'bamboo.charge', 'bamboo.hit'],
  racoon: ['racoon.idle', 'racoon.jump', 'racoon.attack', 'racoon.charge'],
  redtengu: ['redtengu.idle', 'redtengu.walk', 'redtengu.attack', 'redtengu.trans', 'redtengu.hit'],
  fx: [
    'fx.shuriken',
    'fx.coin',
    'fx.energy-ball',
    'fx.impact',
    'fx.explosion',
    'fx.smoke',
    'fx.shield',
    'fx.ice',
    'fx.poison',
    // Ticket #3 — weapon VFX: player projectiles by loadout, per-chapter enemy balls,
    // dedicated impacts, aura/boost.
    'fx.big-energy-ball',
    'fx.ice-spike',
    'fx.plant-spike',
    'fx.shuriken-magic',
    'fx.kunai',
    'fx.big-shuriken',
    'fx.big-kunai',
    'fx.bubble',
    'fx.canon-ball',
    'fx.fireball',
    'fx.spark',
    'fx.cut',
    'fx.slash-arc',
    'fx.boost',
    'fx.smoke-circular',
    'fx.aura',
    // Ticket #6 / M11 (ADR-019) — chapter weather particles at 1:1 pixel scale (no full-screen overlays).
    'fx.leaf',
    'fx.leaf-pink',
    'fx.cloud-shadow',
    'fx.rain',
    'fx.rain-splash',
    'fx.ash',
    'fx.sand',
    'fx.ripple',
    // M12 — XP crystal orb tiers (`small` / `medium` / `large`, diamond silhouette per ADR-016).
    'fx.xp-orb-small',
    'fx.xp-orb-medium',
    'fx.xp-orb-large',
    // M14 — pointed class projectiles (ADR-016).
    'fx.arrow',
    'fx.arcane-bolt',
    'fx.spirit-sword',
  ],
  // Ticket #6 / M11 — living decor: wandering animals and animated flags/flowers/plants/campfires.
  animal: ['animal.frog', 'animal.chicken', 'animal.cat', 'animal.racoon', 'animal.dog'],
  decor: [
    'decor.flower',
    'decor.plant',
    'decor.campfire',
    'decor.flag-green',
    'decor.flag-blue',
    'decor.flag-red',
    'decor.flag-black',
  ],
};

function monsterAnimations(actor: string): readonly string[] {
  return [
    ...DIRECTIONS.map((dir) => `${actor}.idle.${dir}`),
    ...DIRECTIONS.map((dir) => `${actor}.walk.${dir}`),
  ];
}

function playableCharacterAnimations(actor: string): readonly string[] {
  return [
    ...DIRECTIONS.map((dir) => `${actor}.idle.${dir}`),
    ...DIRECTIONS.map((dir) => `${actor}.walk.${dir}`),
    ...DIRECTIONS.map((dir) => `${actor}.attack.${dir}`),
    ...DIRECTIONS.map((dir) => `${actor}.hit.${dir}`),
    ...DIRECTIONS.map((dir) => `${actor}.dash.${dir}`),
    `${actor}.dead`,
  ];
}

/** Flat list of every required key — used by the can-be-resolved test. */
export const REQUIRED_KEYS: readonly string[] = Object.values(REQUIRED_ACTOR_ANIMATIONS).flat();
