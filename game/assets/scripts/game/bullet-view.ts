/**
 * Draw bullets from `BulletPool` with **pre-pooled** sprite nodes (no `new` per shot).
 *
 * `core/combat/bullets.ts` owns the lifecycle (travel, ttl expiry, recall, pool full). This
 * file only reads `pool.active()` each frame and assigns positions/frames to existing nodes.
 *
 * Ticket #3: the sprite is not fixed any more.
 * - Player bullets pick their look from the live loadout (`playerProjectileLook`), so a skill
 *   pickup changes the bullet on the next frame.
 * - Enemy bullets are round and per chapter (`enemyProjectileKey`); only ch1 keeps the old tint.
 * - A pooled **ghost trail** follows each player bullet, tinted by its strongest element.
 *
 * All frames come from the manifest and are sliced once at init — no path is assembled here.
 */
import {
  _decorator,
  Color as CocosColor,
  Component,
  Node as CocosNode,
  Sprite as CocosSprite,
  UITransform as CocosUITransform,
} from 'cc';
import { resolve } from '../core/art/manifest';
import type { Bullet, BulletPool } from '../core/combat/bullets';
import { FEEL_TUNING } from '../core/tuning/tuning';
import type { SignatureSkillId } from '../core/input/active-skill';
import type { Vec2 } from '../core/math/vec2';
import {
  ELEMENT_TINTS,
  effectsLayers,
  enemyProjectileKey,
  playerProjectileLook,
  strongestElement,
  type EffectsMode,
  type ProjectileLook,
  type VfxElement,
} from '../core/vfx/weapon-vfx';
import { loadAnimationManifest } from './anim/sprite-animator';
import { getFrame } from './assets/sprite-frame-cache';
import { tileToWorld } from './level-view';
import {
  createShapeSprite,
  shapeScaleX,
  shapeScaleY,
  tintedShapes,
  type ShapeSprite,
} from './tinted-shapes';

const { ccclass } = _decorator;

/** `cc` is an any module in this repo: types must be derived from the import value (see `texture-cache.ts`). */
type Color = InstanceType<typeof CocosColor>;
type Node = InstanceType<typeof CocosNode>;
type Sprite = InstanceType<typeof CocosSprite>;
type SpriteFrame = Awaited<ReturnType<typeof getFrame>>;

/** Every projectile the player can shoot (`playerProjectileLook` + 4-class default projectiles). */
const PLAYER_KEYS = [
  'fx.shuriken',
  'fx.big-shuriken',
  'fx.kunai',
  'fx.big-kunai',
  'fx.ice-spike',
  'fx.plant-spike',
  'fx.shuriken-magic',
  'fx.big-energy-ball',
  'fx.arrow',
  'fx.arcane-bolt',
  'fx.spirit-sword',
] as const;

/** Round enemy balls, one per chapter (`enemyProjectileKey`). */
const ENEMY_KEYS = ['fx.energy-ball', 'fx.bubble', 'fx.canon-ball', 'fx.fireball'] as const;

/** Pointed sprites are rotated into the flight direction; the spinning shuriken art is not. */
const ROTATING_KEYS: ReadonlySet<string> = new Set([
  'fx.ice-spike',
  'fx.plant-spike',
  'fx.kunai',
  'fx.big-kunai',
  'fx.arrow',
  'fx.arcane-bolt',
  'fx.spirit-sword',
]);

/**
 * Base colour (unchanged) and a **warm orange** for ch1 enemy bullets — clearly unlike the
 * player's blue shuriken. Chapters 2–4 use the art's own colour (ADR-016: round + dark outline).
 */
const BULLET_NO_TINT = new CocosColor(255, 255, 255, 255);
const ENEMY_BULLET_TINT = new CocosColor(255, 142, 78, 255);
/**
 * M18 (ADR-026): High-contrast enemy bullet layers (pooled once per node, zero per-frame redraws):
 * - subtle hostile crimson/magenta outer glow halo (hidden under `Effects: Reduced`),
 * - thick dark outer rim (`#140a16`) so shots pop against bright Ch4 sand and green Ch1 grass,
 * - bright high-luminance inner core (`#fffbe6`) at the center.
 */
const ENEMY_HALO_COLOR = new CocosColor(255, 62, 118, 92);
const ENEMY_RIM_COLOR = new CocosColor(20, 10, 22, 245);
const ENEMY_CORE_COLOR = new CocosColor(255, 252, 232, 250);
const ENEMY_HALO_RADIUS_TILES = 0.44;
const ENEMY_RIM_RADIUS_TILES = 0.34;
const ENEMY_CORE_RADIUS_TILES = 0.11;
/** Signature Active (*Shadow Barrage*) shuriken tint + scale so barrages read immediately. */
const SHADOW_BULLET_TINT = new CocosColor(195, 130, 255, 255);
const SHADOW_DRAW_SCALE = 1.35;
const PIERCING_VOLLEY_DRAW_SCALE = 1.3;
const ARCANE_NOVA_DRAW_SCALE = 1.3;
const SPIRIT_SWORD_DRAW_SCALE = 1.35;

/** Cached `cc.Color` per element — the trail spawns many ghosts and must not allocate per frame. */
const ELEMENT_COLORS: Readonly<Record<VfxElement, Color>> = {
  fire: new CocosColor(ELEMENT_TINTS.fire.r, ELEMENT_TINTS.fire.g, ELEMENT_TINTS.fire.b, 255),
  ice: new CocosColor(ELEMENT_TINTS.ice.r, ELEMENT_TINTS.ice.g, ELEMENT_TINTS.ice.b, 255),
  poison: new CocosColor(ELEMENT_TINTS.poison.r, ELEMENT_TINTS.poison.g, ELEMENT_TINTS.poison.b, 255),
  homing: new CocosColor(ELEMENT_TINTS.homing.r, ELEMENT_TINTS.homing.g, ELEMENT_TINTS.homing.b, 255),
  crit: new CocosColor(ELEMENT_TINTS.crit.r, ELEMENT_TINTS.crit.g, ELEMENT_TINTS.crit.b, 255),
};

/**
 * Maximum number of pre-built bullet nodes. The pool holds 256 bullets, but a 32×18 tile screen
 * rarely has more than a few dozen at once; past this threshold extra bullets are simply not
 * drawn (silently, no crash) instead of allocating unbounded nodes.
 */
const MAX_BULLET_NODES = 64;

/** Drawn diameter of one bullet, world units — larger than the 0.15 tile hitbox so it is visible. */
const BULLET_DRAW_UNITS = 0.6;
/**
 * Big variants must read as *bigger*, not just different: a `big-kunai` has the same longest
 * side as `kunai`. Visual only — the 0.15 tile hitbox is unchanged.
 */
const BIG_DRAW_SCALE = 1.4;
const DRAW_SCALE: Readonly<Record<string, number>> = {
  'fx.big-shuriken': BIG_DRAW_SCALE,
  'fx.big-kunai': BIG_DRAW_SCALE,
};
/** Ghosts are slightly smaller than the bullet so the trail reads as "behind", not "another shot". */
const GHOST_SCALE = 0.85;

/**
 * Resolve a playable class's auto-fire projectile sprite:
 * - Any stronger elemental override (`Explosive`, `Freeze`, `Poison`, `Homing`) wins for all classes.
 * - Otherwise, classes with a dedicated weapon projectile (`fx.arrow`, `fx.arcane-bolt`,
 *   `fx.spirit-sword`) keep their pointed class sprite instead of reverting to Ninja shuriken/kunai.
 */
export function resolveClassProjectileLook(
  owned: ReadonlyMap<string, number>,
  defaultProjectileKey = 'fx.shuriken',
): ProjectileLook {
  const element = strongestElement(owned);
  if (element !== null || defaultProjectileKey === 'fx.shuriken') {
    return playerProjectileLook(owned);
  }
  return { key: defaultProjectileKey, tint: null };
}

export interface BulletViewOptions {
  /** Chapter of the current run — picks the enemy ball. Cheap read, cached per change. */
  readonly chapter: () => number;
  /** Default class projectile key (`fx.shuriken`, `fx.arrow`, `fx.arcane-bolt`, `fx.spirit-sword`). */
  readonly defaultProjectileKey?: string;
  /** Optional predicate identifying Ninja's *Shadow Barrage* projectiles for distinct VFX. */
  readonly isShadowBullet?: (bulletId: number) => boolean;
  /** Optional lookup returning the Signature Active skill id for a bullet, or `null`. */
  readonly signatureSkillForBullet?: (bulletId: number) => SignatureSkillId | null;
}

interface KeyData {
  readonly frames: readonly SpriteFrame[];
  readonly fps: number;
  readonly width: number;
  readonly height: number;
}

interface BulletNode {
  readonly node: Node;
  readonly spriteNode: Node;
  readonly sprite: Sprite;
  /** Contrast layers live in shared containers (not under the bullet) so they batch (#139). */
  readonly enemyHalo: ShapeSprite;
  readonly enemyRim: ShapeSprite;
  readonly enemyCore: ShapeSprite;
  lastFrame: number;
  lastKey: string;
  lastPlayer: boolean | null;
  lastSignature: SignatureSkillId | null;
  lastRadiusScale: number;
  lastAngle: number;
}

interface GhostNode {
  readonly node: Node;
  readonly sprite: Sprite;
  readonly color: Color;
  active: boolean;
  remainingMs: number;
  totalMs: number;
}

@ccclass('BulletView')
export class BulletView extends Component {
  private pool: BulletPool | null = null;
  private options: BulletViewOptions | null = null;
  private readonly byKey = new Map<string, KeyData>();
  private readonly nodes: BulletNode[] = [];
  private readonly ghosts: GhostNode[] = [];
  /** Last ghost spawn time per player bullet id (bullets are recycled, ids never repeat). */
  private readonly ghostClock = new Map<number, number>();
  private limit = MAX_BULLET_NODES;
  private elapsedMs = 0;
  /** Loadout-derived look, cached by `setLoadout` — never recomputed inside the frame loop. */
  private defaultProjectileKey = 'fx.shuriken';
  private lastOwned: ReadonlyMap<string, number> = new Map();
  private playerKey = 'fx.shuriken';
  private playerTint: Color = BULLET_NO_TINT;
  private baseTrail: VfxElement | null = null;
  private trailEnabled = true;
  /** Chapter-derived enemy look, recomputed only when the chapter changes. */
  private enemyKey = 'fx.energy-ball';
  private enemyTint: Color = BULLET_NO_TINT;
  private chapter = 0;
  private ghostCursor = 0;
  /** One container per contrast layer: all halos draw together, then all rims, then all cores. */
  private haloLayer: Node | null = null;
  private rimLayer: Node | null = null;
  private coreLayer: Node | null = null;

  /** Preload every projectile sheet and **pre-build every node** — no allocation during play. */
  async init(pool: BulletPool, options: BulletViewOptions): Promise<void> {
    this.pool = pool;
    this.options = options;
    this.defaultProjectileKey = options.defaultProjectileKey ?? 'fx.shuriken';
    this.limit = Math.max(1, Math.min(pool.capacity, MAX_BULLET_NODES));

    const manifest = await loadAnimationManifest();
    for (const key of [...PLAYER_KEYS, ...ENEMY_KEYS]) {
      const entry = resolve(manifest, key);
      const frames = await Promise.all(
        Array.from({ length: entry.frames }, (_, index) => getFrame(entry, 'down', index)),
      );
      this.byKey.set(key, {
        frames,
        fps: entry.fps,
        width: entry.frameWidth,
        height: entry.frameHeight,
      });
    }

    // Ghosts first: children of one node draw in creation order, so the trail stays behind bullets.
    for (let index = 0; index < FEEL_TUNING.vfx.trailPoolSize; index += 1) {
      this.ghosts.push(this.createGhost(index));
    }
    this.haloLayer = this.createLayer('enemy-halos');
    this.rimLayer = this.createLayer('enemy-rims');
    this.coreLayer = this.createLayer('enemy-cores');
    // The node pool is built once here: 8 enemies + 40 bullets spawn no nodes mid-run.
    for (let index = 0; index < this.limit; index += 1) {
      this.ensureNode(index);
    }
    // Bullet nodes were created after the layer containers; cores must still draw over the ball.
    this.coreLayer.setSiblingIndex(this.node.childrenCount - 1);
    this.setLoadout(new Map());
    this.setEffectsMode('full');
  }

  /** Update the class's default projectile key (e.g. when switching character in `?debug=1`). */
  setDefaultProjectileKey(key: string): void {
    this.defaultProjectileKey = key;
    this.setLoadout(this.lastOwned);
  }

  /**
   * Bootstrap pushes the loadout on every skill pick (same moment as `PlayerController.setLoadout`).
   * `SkillLoadout.snapshot()` allocates a Map and `resolveOwnedSkills` builds arrays, so calling
   * this from the frame loop was measurable — the loop now only reads the cached look.
   */
  setLoadout(owned: ReadonlyMap<string, number>): void {
    this.lastOwned = owned;
    const look = resolveClassProjectileLook(owned, this.defaultProjectileKey);
    this.playerKey = look.key;
    this.playerTint = look.tint === null ? BULLET_NO_TINT : ELEMENT_COLORS[look.tint];
    this.baseTrail = strongestElement(owned);
  }

  /** `Settings.effects`: Reduced hides the trail (cached; the loop reads one boolean). */
  setEffectsMode(mode: EffectsMode): void {
    this.trailEnabled = effectsLayers(mode).trail;
  }

  /** Bullet + ghost animation clock (independent of the display frame rate). */
  update(deltaTime: number): void {
    this.elapsedMs += Math.max(0, deltaTime) * 1000;
    const step = Math.max(0, deltaTime) * 1000;

    for (const ghost of this.ghosts) {
      if (!ghost.active) continue;
      ghost.remainingMs -= step;
      if (ghost.remainingMs <= 0) {
        ghost.active = false;
        ghost.node.active = false;
        continue;
      }
      // Fade out linearly; the tint stays so the element colour is readable.
      ghost.color.a = Math.round(255 * Math.min(1, ghost.remainingMs / ghost.totalMs));
      ghost.sprite.color = ghost.color;
    }
  }

  /** Call every frame **after** `BulletPool.update()` so positions are final. */
  sync(): void {
    const pool = this.pool;
    const options = this.options;
    if (pool === null || options === null) return;

    const chapter = options.chapter();
    if (chapter !== this.chapter) {
      this.chapter = chapter;
      this.enemyKey = enemyProjectileKey(chapter);
      this.enemyTint = chapter === 1 ? ENEMY_BULLET_TINT : BULLET_NO_TINT;
    }

    const playerKey = this.playerKey;
    const playerTint = this.playerTint;
    const enemyTint = this.enemyTint;
    const baseTrail = this.baseTrail;
    const trailOn = this.trailEnabled;

    const active = pool.active();
    const drawn = Math.min(active.length, this.limit);

    for (let index = 0; index < drawn; index += 1) {
      const bullet: Bullet | undefined = active[index];
      if (bullet === undefined) continue;

      const entry = this.ensureNode(index);
      if (entry === null) break;

      const player = bullet.owner === 'player';
      const sigSkill = player
        ? (options.signatureSkillForBullet?.(bullet.id) ??
          (options.isShadowBullet?.(bullet.id) ? 'shadow-barrage' : null))
        : null;
      const key =
        sigSkill === 'shadow-barrage'
          ? 'fx.shuriken-magic'
          : sigSkill === 'piercing-volley'
            ? 'fx.arrow'
            : sigSkill === 'arcane-nova'
              ? 'fx.arcane-bolt'
              : sigSkill === 'ten-thousand-swords'
                ? 'fx.spirit-sword'
                : player
                  ? playerKey
                  : this.enemyKey;
      const data = this.byKey.get(key);
      if (data === undefined) continue;

      const frameIndex = Math.floor((this.elapsedMs * data.fps) / 1000) % data.frames.length;
      const frame = data.frames[frameIndex];
      if (frame === undefined) continue;

      const radiusScale =
        sigSkill === 'shadow-barrage'
          ? SHADOW_DRAW_SCALE
          : sigSkill === 'piercing-volley'
            ? PIERCING_VOLLEY_DRAW_SCALE
            : sigSkill === 'arcane-nova'
              ? ARCANE_NOVA_DRAW_SCALE
              : sigSkill === 'ten-thousand-swords'
                ? SPIRIT_SWORD_DRAW_SCALE
                : !player && bullet.radiusTiles > 0.22
                  ? Math.min(1.6, bullet.radiusTiles / 0.2)
                  : 1;
      const drawScale =
        (BULLET_DRAW_UNITS / Math.max(data.width, data.height)) * (DRAW_SCALE[key] ?? 1);
      const showEnemyContrast = !player;
      const showEnemyHalo = showEnemyContrast && trailOn;

      if (
        entry.lastFrame !== frameIndex ||
        entry.lastKey !== key ||
        entry.lastPlayer !== player ||
        entry.lastSignature !== sigSkill ||
        entry.lastRadiusScale !== radiusScale
      ) {
        entry.lastFrame = frameIndex;
        entry.lastKey = key;
        entry.lastPlayer = player;
        entry.lastSignature = sigSkill;
        entry.lastRadiusScale = radiusScale;
        entry.sprite.spriteFrame = frame;

        const transform = entry.spriteNode.getComponent(CocosUITransform);
        // `sizeMode = CUSTOM` takes its size from UITransform — set the sliced frame size.
        if (transform !== null) transform.setContentSize(data.width, data.height);
        entry.node.setScale(radiusScale, radiusScale, 1);
        entry.spriteNode.setScale(drawScale, drawScale, 1);
        const disc = tintedShapes().disc;
        for (const [layer, radius] of [
          [entry.enemyHalo, ENEMY_HALO_RADIUS_TILES],
          [entry.enemyRim, ENEMY_RIM_RADIUS_TILES],
          [entry.enemyCore, ENEMY_CORE_RADIUS_TILES],
        ] as const) {
          layer.node.setScale(
            shapeScaleX(disc, radius * radiusScale),
            shapeScaleY(disc, radius * radiusScale),
            1,
          );
        }
        entry.sprite.color =
          sigSkill === 'shadow-barrage'
            ? SHADOW_BULLET_TINT
            : sigSkill !== null
              ? BULLET_NO_TINT
              : player
                ? playerTint
                : enemyTint;
      }

      const world = tileToWorld(bullet.position);
      entry.node.setPosition(world.x, world.y, 0);
      entry.enemyHalo.node.setPosition(world.x, world.y, 0);
      entry.enemyRim.node.setPosition(world.x, world.y, 0);
      entry.enemyCore.node.setPosition(world.x, world.y, 0);
      // Nodes are pre-built inactive; the pool only ever deactivates them, so a drawn bullet
      // must switch itself back on every frame.
      entry.node.active = true;
      entry.enemyHalo.node.active = showEnemyHalo;
      entry.enemyRim.node.active = showEnemyContrast;
      entry.enemyCore.node.active = showEnemyContrast;
      // Tile space has y down, Cocos rotation counter-clockwise: negate the angle.
      const angle =
        player && ROTATING_KEYS.has(key)
          ? (-Math.atan2(bullet.velocity.y, bullet.velocity.x) * 180) / Math.PI
          : 0;
      if (entry.lastAngle !== angle) {
        entry.lastAngle = angle;
        entry.spriteNode.angle = angle;
      }

      if (player && trailOn) {
        const element: VfxElement | null =
          sigSkill === 'shadow-barrage' || sigSkill === 'ten-thousand-swords'
            ? 'homing'
            : sigSkill === 'piercing-volley'
              ? 'crit'
              : sigSkill === 'arcane-nova'
                ? 'ice'
                : bullet.crit
                  ? 'crit'
                  : baseTrail;
        if (element !== null) {
          this.spawnGhost(bullet, data, frameIndex, element, angle, drawScale * radiusScale);
        }
      }
    }

    for (let index = drawn; index < this.nodes.length; index += 1) {
      const entry: BulletNode | undefined = this.nodes[index];
      if (entry === undefined || !entry.node.isValid) continue;
      entry.node.active = false;
      entry.enemyHalo.node.active = false;
      entry.enemyRim.node.active = false;
      entry.enemyCore.node.active = false;
    }
  }

  /** Debug `vfx()`: how many trail ghosts are alive right now. */
  get trailGhostsActive(): number {
    return this.ghosts.filter((ghost) => ghost.active).length;
  }

  /** Debug `vfx()`: the projectile key the current loadout selects. */
  get projectileKey(): string {
    return this.playerKey;
  }

  /** Debug `vfx()`: the enemy ball of the current chapter. */
  get enemyProjectileKey(): string {
    return this.enemyKey;
  }

  private spawnGhost(
    bullet: Bullet,
    data: KeyData,
    frameIndex: number,
    element: VfxElement,
    angle: number,
    drawScale: number,
  ): void {
    const now = this.elapsedMs;
    const last = this.ghostClock.get(bullet.id);
    const spawnMs = FEEL_TUNING.vfx.trailSpawnMs;
    if (last !== undefined && now - last < spawnMs) return;
    this.ghostClock.set(bullet.id, now);
    // Bound the map: bullets are recycled by id, so dead ids would leak without pruning.
    if (this.ghostClock.size > 512) {
      for (const id of this.ghostClock.keys()) {
        if (id !== bullet.id) {
          this.ghostClock.delete(id);
          break;
        }
      }
    }

    const ghost = this.takeGhost();
    if (ghost === null) return;

    const frame = data.frames[frameIndex];
    if (frame === undefined) return;

    const tint = ELEMENT_COLORS[element];
    ghost.color.r = tint.r;
    ghost.color.g = tint.g;
    ghost.color.b = tint.b;
    ghost.color.a = 255;
    ghost.sprite.color = ghost.color;
    ghost.active = true;
    ghost.remainingMs = FEEL_TUNING.vfx.trailLifetimeMs;
    ghost.totalMs = ghost.remainingMs;
    ghost.node.active = true;
    ghost.sprite.spriteFrame = frame;
    // A rotated bullet (spike/kunai) leaves an equally rotated trail; every other key is 0.
    ghost.node.angle = angle;

    const transform = ghost.node.getComponent(CocosUITransform);
    if (transform !== null) transform.setContentSize(data.width, data.height);
    const scale = drawScale * GHOST_SCALE;
    ghost.node.setScale(scale, scale, 1);
    this.applyPosition(ghost.node, bullet.position);
  }

  /** Round-robin over the ghost slots: `find` over 96 entries per spawn was measurable. */
  private takeGhost(): GhostNode | null {
    const count = this.ghosts.length;
    for (let offset = 0; offset < count; offset += 1) {
      const index = (this.ghostCursor + offset) % count;
      const ghost = this.ghosts[index];
      if (ghost !== undefined && !ghost.active) {
        this.ghostCursor = (index + 1) % count;
        return ghost;
      }
    }
    return null;
  }

  private ensureNode(index: number): BulletNode | null {
    const existing: BulletNode | undefined = this.nodes[index];
    if (existing !== undefined) {
      return existing.node.isValid ? existing : null;
    }
    if (this.nodes.length >= this.limit) return null;

    const node = new CocosNode(`bullet-${index}`);
    node.parent = this.node;
    node.active = false;

    // Pre-built high-contrast layers for enemy bullets (tinted sprites, one shared white disc).
    const disc = tintedShapes().disc;
    const enemyHalo = createShapeSprite(`enemy-halo-${index}`, disc, ENEMY_HALO_COLOR);
    enemyHalo.node.parent = this.haloLayer;
    const enemyRim = createShapeSprite(`enemy-rim-${index}`, disc, ENEMY_RIM_COLOR);
    enemyRim.node.parent = this.rimLayer;
    const enemyCore = createShapeSprite(`enemy-core-${index}`, disc, ENEMY_CORE_COLOR);
    enemyCore.node.parent = this.coreLayer;

    const spriteNode = new CocosNode('sprite');
    spriteNode.parent = node;
    const sprite: Sprite = spriteNode.addComponent(CocosSprite);
    sprite.sizeMode = CocosSprite.SizeMode.CUSTOM;

    const entry: BulletNode = {
      node,
      spriteNode,
      sprite,
      enemyHalo,
      enemyRim,
      enemyCore,
      lastFrame: -1,
      lastKey: '',
      lastPlayer: null,
      lastSignature: null,
      lastRadiusScale: 1,
      lastAngle: Number.NaN,
    };
    this.nodes.push(entry);
    return entry;
  }

  private createLayer(name: string): Node {
    const node = new CocosNode(name);
    node.parent = this.node;
    return node;
  }

  private createGhost(index: number): GhostNode {
    const node = new CocosNode(`bullet-trail-${index}`);
    const sprite: Sprite = node.addComponent(CocosSprite);
    sprite.sizeMode = CocosSprite.SizeMode.CUSTOM;
    node.parent = this.node;
    node.active = false;
    return {
      node,
      sprite,
      color: new CocosColor(255, 255, 255, 255),
      active: false,
      remainingMs: 0,
      totalMs: 1,
    };
  }

  private applyPosition(node: Node, position: Vec2): void {
    const world = tileToWorld(position);
    node.setPosition(world.x, world.y, 0);
  }
}
