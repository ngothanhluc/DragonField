/**
 * Standalone pooled world renderer for M12 XP crystal orbs (`small` / `medium` / `large`).
 *
 * - Pre-allocates `XP_ORB_POOL_SIZE` (128) halo + crystal sprite nodes up front — **zero `new` per
 *   drop or frame**.
 * - Loads each tier sheet through `loadPixelTexture` (`NEAREST` min/mag filtering) and sets
 *   `Sprite.SizeMode.CUSTOM` + exact `UITransform.setContentSize(width, height)` so sprites never
 *   default to Cocos's 100×100 box.
 * - Uses crisp diamond crystal silhouettes (`fx.xp-orb-small`, `fx.xp-orb-medium`, `fx.xp-orb-large`)
 *   distinct from both round enemy bullets (ADR-016) and warm-gold coins, scaled cleanly off
 *   `ACTOR_SCALE` (`10/16`, `13/16`, and exact `1:1` `16/16` texels) with subtle idle bob and
 *   area-preserving magnetic vacuum stretch.
 * - Halos are tinted sprites over one shared white disc (#139), grouped in their own container so
 *   all halos batch and draw behind every crystal instead of one draw call per orb.
 * - Each orb keeps a **stable slot** keyed by `XpOrb.id`, so collecting one orb never rewrites the
 *   frame/tint of the survivors that the pool compacted forward.
 * - Re-exports `spawnLevelUpBurst` from `./fx/effect-pool` so Wave 2 (`xp-flow`) has one cohesive
 *   import surface for XP orbs + level-up / resume-knockback radial burst FX.
 */
import {
  Color as CocosColor,
  Node as CocosNode,
  Sprite as CocosSprite,
  UITransform as CocosUITransform,
} from 'cc';
import { frameRect, resolve } from '../core/art/manifest';
import type { EffectsMode } from '../core/vfx/weapon-vfx';
import { StableSlots } from '../core/view/stable-slots';
import { loadAnimationManifest } from './anim/sprite-animator';
import { loadPixelTexture } from './assets/texture-cache';
import { ACTOR_SCALE, sliceFrame, tileToWorld } from './level-view';
import {
  createShapeSprite,
  shapeScaleX,
  shapeScaleY,
  tintedShapes,
  type ShapeSprite,
} from './tinted-shapes';

export {
  spawnLevelUpBurst,
  type FxShockwaveOptions,
  type LevelUpBurstOptions,
} from './fx/effect-pool';

type Color = InstanceType<typeof CocosColor>;
type Node = InstanceType<typeof CocosNode>;
type Sprite = InstanceType<typeof CocosSprite>;
type UITransform = InstanceType<typeof CocosUITransform>;
type SpriteFrame = ReturnType<typeof sliceFrame>;

export type XpOrbTier = 'small' | 'medium' | 'large';

/** Plain visual snapshot consumed by `XpOrbView.sync` (room tile coordinates, top-left y-down). */
export interface XpOrbVisual {
  /** Core `XpOrb.id` — the stable identity the view keys its pool slot on. */
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly tier: XpOrbTier;
  readonly vacuuming: boolean;
}

export const XP_ORB_POOL_SIZE = 128;

export const XP_ORB_TIERS: readonly XpOrbTier[] = ['small', 'medium', 'large'];

export const XP_ORB_MANIFEST_KEYS: Readonly<Record<XpOrbTier, string>> = {
  small: 'fx.xp-orb-small',
  medium: 'fx.xp-orb-medium',
  large: 'fx.xp-orb-large',
};

/** Sheet paths relative to `game/assets/` for chapter preload lists. */
export const XP_ORB_SHEETS: readonly string[] = [
  'resources/art/fx/xp-orb/xp-orb-small.png',
  'resources/art/fx/xp-orb/xp-orb-medium.png',
  'resources/art/fx/xp-orb/xp-orb-large.png',
];

/**
 * M17 compact crystal scale factors relative to `ACTOR_SCALE` (`1/16` world unit per texture pixel).
 * `small` = 6 px, `medium` = 7.5 px, `large` = 9 px — crisp tiny crystals with pulsing pixel halos
 * that never compete visually with 16 px bullets or telegraphs.
 */
export const XP_ORB_TIER_PIXEL_RATIO: Readonly<Record<XpOrbTier, number>> = {
  small: 6 / 16,
  medium: 7.5 / 16,
  large: 9 / 16,
};

const HALO_COLORS: Readonly<Record<XpOrbTier, Color>> = {
  small: new CocosColor(72, 224, 255, 110),
  medium: new CocosColor(196, 128, 255, 120),
  large: new CocosColor(255, 218, 96, 130),
};
/** Orb-local radius of the halo, in the crystal's texture pixels. */
const HALO_RADIUS_PX = 10.5;
const HALO_PULSE_SPEED = 4.6;

const BOB_AMPLITUDE_TILES = 0.05;
const BOB_SPEED_RAD_PER_SEC = 3.8;
const BOB_PHASE_STEP = 0.9;

/** Area-preserving stretch (`0.9 * 1.12 = 1.008 ≈ 1.0`) when pulled by magnet / room-clear vacuum. */
const VACUUM_SCALE_X = 0.9;
const VACUUM_SCALE_Y = 1.12;

const IDLE_TINTS: Readonly<Record<XpOrbTier, Color>> = {
  small: new CocosColor(245, 252, 255, 245),
  medium: new CocosColor(250, 245, 255, 250),
  large: new CocosColor(255, 250, 252, 255),
};

const VACUUM_TINTS: Readonly<Record<XpOrbTier, Color>> = {
  small: new CocosColor(255, 255, 255, 255),
  medium: new CocosColor(255, 255, 255, 255),
  large: new CocosColor(255, 255, 255, 255),
};

export interface XpOrbTransform {
  readonly bobOffsetTiles: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

/** Map an XP orb's XP value to its visual crystal tier (`small` / `medium` / `large`). */
export function xpOrbTierForValue(value: number): XpOrbTier {
  if (value >= 25) return 'large';
  if (value >= 16) return 'medium';
  return 'small';
}

/** Pure visual transform per orb slot — zero engine state, directly unit-testable. */
export function xpOrbTransform(
  orb: XpOrbVisual,
  slotIndex: number,
  elapsedSec: number,
): XpOrbTransform {
  const safeSec = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
  const baseScale = ACTOR_SCALE * XP_ORB_TIER_PIXEL_RATIO[orb.tier];
  if (orb.vacuuming) {
    return {
      bobOffsetTiles: 0,
      scaleX: baseScale * VACUUM_SCALE_X,
      scaleY: baseScale * VACUUM_SCALE_Y,
    };
  }
  return {
    bobOffsetTiles:
      Math.sin(safeSec * BOB_SPEED_RAD_PER_SEC + slotIndex * BOB_PHASE_STEP) * BOB_AMPLITUDE_TILES,
    scaleX: baseScale,
    scaleY: baseScale,
  };
}

interface TierFrameData {
  readonly frame: SpriteFrame;
  readonly width: number;
  readonly height: number;
}

interface OrbSlot {
  readonly halo: ShapeSprite;
  readonly crystalNode: Node;
  readonly sprite: Sprite;
  readonly transform: UITransform | null;
  lastTier: XpOrbTier | null;
  lastVacuuming: boolean | null;
}

export class XpOrbView {
  private readonly maxSlots: number;
  private readonly slots: OrbSlot[] = [];
  private readonly stable: StableSlots;
  private readonly syncIds: number[] = [];
  private readonly tierFrames = new Map<XpOrbTier, TierFrameData>();
  private container: Node | null = null;
  private activeSlots = 0;
  private effectsMode: EffectsMode = 'full';
  /** Reused mutable tile point passed to `tileToWorld` so `sync` creates no input object per orb. */
  private readonly scratchTile = { x: 0, y: 0 };

  constructor(capacity = XP_ORB_POOL_SIZE) {
    this.maxSlots = Math.max(1, Math.floor(capacity));
    this.stable = new StableSlots(this.maxSlots);
  }

  get capacity(): number {
    return this.maxSlots;
  }

  get activeCount(): number {
    return this.activeSlots;
  }

  setEffectsMode(mode: EffectsMode): void {
    this.effectsMode = mode;
  }

  /** Slice nearest-filtered tier frames and pre-allocate every pooled orb node under `parent`. */
  async init(parent: Node): Promise<void> {
    const manifest = await loadAnimationManifest();
    await Promise.all(
      XP_ORB_TIERS.map(async (tier) => {
        const entry = resolve(manifest, XP_ORB_MANIFEST_KEYS[tier]);
        const texture = await loadPixelTexture(entry.sheet);
        const rect = frameRect(entry, 'down', 0);
        this.tierFrames.set(tier, {
          frame: sliceFrame(texture, rect),
          width: rect.width,
          height: rect.height,
        });
      }),
    );

    const container = new CocosNode('xp-orbs');
    container.parent = parent;
    this.container = container;

    // Halos first: children draw in creation order, so every halo batches behind every crystal.
    const haloLayer = new CocosNode('halos');
    haloLayer.parent = container;
    const crystalLayer = new CocosNode('crystals');
    crystalLayer.parent = container;

    const defaultFrame = this.tierFrames.get('small');
    const fallbackWidth = defaultFrame?.width ?? 16;
    const fallbackHeight = defaultFrame?.height ?? 16;

    for (let index = 0; index < this.maxSlots; index += 1) {
      this.slots.push(this.createSlot(haloLayer, crystalLayer, index, fallbackWidth, fallbackHeight));
    }
    this.activeSlots = 0;
  }

  /**
   * Synchronise pooled sprite nodes with active XP orbs.
   * Zero `new` allocations: orbs past `capacity` are silently skipped (they get no slot).
   */
  sync(orbs: readonly XpOrbVisual[], elapsedSec: number): void {
    if (this.slots.length === 0) return;

    const ids = this.syncIds;
    ids.length = 0;
    for (const orb of orbs) ids.push(orb.id);
    this.stable.sync(ids);

    const shapes = tintedShapes();
    const reduced = this.effectsMode === 'reduced';
    let drawn = 0;

    for (const orb of orbs) {
      const slotIndex = this.stable.slotOf(orb.id);
      if (slotIndex === undefined) continue;
      const slot = this.slots[slotIndex];
      if (slot === undefined || !slot.crystalNode.isValid) continue;

      const data = this.tierFrames.get(orb.tier);
      if (data === undefined) continue;

      if (slot.lastTier !== orb.tier) {
        slot.sprite.spriteFrame = data.frame;
        if (slot.transform !== null) {
          slot.transform.setContentSize(data.width, data.height);
        }
        slot.halo.sprite.color = HALO_COLORS[orb.tier];
        slot.lastTier = orb.tier;
      }
      if (slot.lastVacuuming !== orb.vacuuming) {
        slot.sprite.color = orb.vacuuming ? VACUUM_TINTS[orb.tier] : IDLE_TINTS[orb.tier];
        slot.lastVacuuming = orb.vacuuming;
      }

      const motion = xpOrbTransform(orb, slotIndex, reduced ? 0 : elapsedSec);
      this.scratchTile.x = orb.x;
      this.scratchTile.y = orb.y;
      const world = tileToWorld(this.scratchTile);
      const y = world.y + (reduced ? 0 : motion.bobOffsetTiles);

      slot.crystalNode.setPosition(world.x, y, 0);
      slot.crystalNode.setScale(motion.scaleX, motion.scaleY, 1);
      if (!slot.crystalNode.active) slot.crystalNode.active = true;

      const haloScale = reduced
        ? 0.92
        : 0.85 + 0.28 * (0.5 + 0.5 * Math.sin(elapsedSec * HALO_PULSE_SPEED + slotIndex * 1.1));
      slot.halo.node.setPosition(world.x, y, 0);
      slot.halo.node.setScale(
        shapeScaleX(shapes.disc, HALO_RADIUS_PX * motion.scaleX * haloScale),
        shapeScaleY(shapes.disc, HALO_RADIUS_PX * motion.scaleY * haloScale),
        1,
      );
      if (!slot.halo.node.active) slot.halo.node.active = true;
      drawn += 1;
    }

    for (const released of this.stable.releasedSlots) {
      const slot = this.slots[released];
      if (slot === undefined) continue;
      if (slot.crystalNode.isValid && slot.crystalNode.active) slot.crystalNode.active = false;
      if (slot.halo.node.isValid && slot.halo.node.active) slot.halo.node.active = false;
    }

    this.activeSlots = drawn;
  }

  /** Hide every active orb node immediately (e.g. on room transition). */
  clear(): void {
    for (const slotIndex of this.stable.activeSlots) {
      const slot = this.slots[slotIndex];
      if (slot === undefined) continue;
      if (slot.crystalNode.isValid) slot.crystalNode.active = false;
      if (slot.halo.node.isValid) slot.halo.node.active = false;
    }
    this.stable.clear();
    this.activeSlots = 0;
  }

  /** Destroy all pooled nodes and release cached tier frames. */
  destroy(): void {
    if (this.container !== null && this.container.isValid) {
      this.container.destroy();
    }
    this.container = null;
    this.slots.length = 0;
    this.tierFrames.clear();
    this.stable.clear();
    this.activeSlots = 0;
  }

  private createSlot(
    haloLayer: Node,
    crystalLayer: Node,
    index: number,
    width: number,
    height: number,
  ): OrbSlot {
    const halo = createShapeSprite(
      `xp-orb-halo-${index}`,
      tintedShapes().disc,
      HALO_COLORS.small,
    );
    halo.node.parent = haloLayer;

    const crystalNode = new CocosNode(`xp-orb-${index}`);
    crystalNode.parent = crystalLayer;
    const sprite: Sprite = crystalNode.addComponent(CocosSprite);
    sprite.type = CocosSprite.Type.SIMPLE;
    sprite.sizeMode = CocosSprite.SizeMode.CUSTOM;
    sprite.trim = false;

    const transform: UITransform | null = crystalNode.getComponent(CocosUITransform);
    if (transform !== null) {
      transform.setContentSize(width, height);
    }

    crystalNode.setScale(ACTOR_SCALE, ACTOR_SCALE, 1);
    crystalNode.active = false;
    return {
      halo,
      crystalNode,
      sprite,
      transform,
      lastTier: null,
      lastVacuuming: null,
    };
  }
}

/** Convenience factory matching `createFxPool(parent)`. */
export async function createXpOrbView(
  parent: Node,
  capacity = XP_ORB_POOL_SIZE,
): Promise<XpOrbView> {
  const view = new XpOrbView(capacity);
  await view.init(parent);
  return view;
}
