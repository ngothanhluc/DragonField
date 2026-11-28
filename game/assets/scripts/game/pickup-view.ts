/**
 * Pooled world renderer for M17 Gold Coins & Health Potions (*Bình Hồi Máu*).
 *
 * - Pre-allocates every slot up front (zero runtime `new` per kill/frame).
 * - Gold Coin (`6.5 px` = `6.5/16` tiles): warm gold pulsing pixel halo + sparkle twinkle.
 * - Health Potion (`8.5 px` = `8.5/16` tiles using staged `fx.health-potion`): pulsing emerald/ruby
 *   halo that makes rare recovery drops immediately legible on every biome floor.
 * - Halos and sparkles are tinted sprites over the shared white shapes (#139) in their own layer
 *   containers, so a full floor of drops batches instead of costing two draw calls each.
 * - Each pickup keeps a **stable slot** keyed by `WorldPickup.id`, so a collected coin never
 *   rewrites the frame/tint of the drops the pool compacted forward.
 * - Respects `Effects: Reduced` (static soft ring, zero bob/sparkle) and mounts strictly below
 *   actors, bullets, and telegraphs.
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
import type { WorldPickup, WorldPickupKind } from '../core/xp/pickups';
import { loadAnimationManifest } from './anim/sprite-animator';
import { loadPixelTexture } from './assets/texture-cache';
import { ACTOR_SCALE, sliceFrame, tileToWorld } from './level-view';
import {
  createShapeSprite,
  shapeScaleX,
  shapeScaleY,
  tintedShapes,
  type ShapeSprite,
  type TintedShape,
} from './tinted-shapes';

type Node = InstanceType<typeof CocosNode>;
type Sprite = InstanceType<typeof CocosSprite>;
type UITransform = InstanceType<typeof CocosUITransform>;
type SpriteFrame = ReturnType<typeof sliceFrame>;

const GOLD_COIN_PICKUP_SHEET = 'resources/art/ui/coin/GoldCoin.png';
const HEALTH_POTION_MANIFEST_KEY = 'fx.health-potion';
const HEALTH_POTION_PICKUP_SHEET = 'resources/art/generated/fx/health-potion.png';

/** Sheets to include in chapter preload lists so pickups never pop in. */
export const WORLD_PICKUP_SHEETS: readonly string[] = [
  GOLD_COIN_PICKUP_SHEET,
  HEALTH_POTION_PICKUP_SHEET,
];

/** Compact world display sizes (in source pixels at 16 px = 1 tile): 6.5 px coin, 8.5 px potion. */
const PICKUP_DISPLAY_PX: Readonly<Record<WorldPickupKind, number>> = {
  gold: 6.5,
  'health-potion': 8.5,
};

const GOLD_HALO_COLOR = new CocosColor(255, 214, 72, 115);
const GOLD_SPARKLE_COLOR = new CocosColor(255, 250, 200, 220);
const POTION_HALO_COLOR = new CocosColor(72, 232, 148, 130);
const POTION_SPARKLE_COLOR = new CocosColor(255, 118, 138, 220);

/** Pickup-local halo radius and sparkle arm half-length, in the item's texture pixels. */
const GOLD_HALO_RADIUS_PX = 6.5;
const POTION_HALO_RADIUS_PX = 11.5;
/** Half the plus sign's full length: 4 px (gold) / 6 px (potion) across, 1.5 px thick. */
const GOLD_SPARKLE_ARM_PX = 2;
const POTION_SPARKLE_ARM_PX = 3;
/** Sparkle offset from the item centre, in the item's texture pixels. */
const SPARKLE_OFFSET_PX = 3.5;

const BOB_AMPLITUDE_TILES = 0.045;
const BOB_SPEED_RAD = 4.2;
const HALO_PULSE_SPEED = 4.8;
const VACUUM_SCALE_X = 0.9;
const VACUUM_SCALE_Y = 1.12;

interface PickupFrameData {
  readonly frame: SpriteFrame;
  readonly width: number;
  readonly height: number;
}

interface PickupSlot {
  readonly halo: ShapeSprite;
  readonly itemNode: Node;
  readonly sprite: Sprite;
  readonly transform: UITransform | null;
  readonly sparkle: ShapeSprite;
  lastKind: WorldPickupKind | null;
}

export class WorldPickupView {
  private readonly maxSlots: number;
  private readonly slots: PickupSlot[] = [];
  private readonly stable: StableSlots;
  private readonly syncIds: number[] = [];
  private readonly frames = new Map<WorldPickupKind, PickupFrameData>();
  private container: Node | null = null;
  private activeSlots = 0;
  private effectsMode: EffectsMode = 'full';
  private readonly scratchTile = { x: 0, y: 0 };

  constructor(capacity = 160) {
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

  async init(parent: Node): Promise<void> {
    const manifest = await loadAnimationManifest();
    const potionEntry = resolve(manifest, HEALTH_POTION_MANIFEST_KEY);
    const [coinTex, potionTex] = await Promise.all([
      loadPixelTexture(GOLD_COIN_PICKUP_SHEET),
      loadPixelTexture(potionEntry.sheet),
    ]);

    const potionRect = frameRect(potionEntry, 'down', 0);
    this.frames.set('gold', {
      frame: sliceFrame(coinTex, { x: 0, y: 0, width: 7, height: 7 }),
      width: 7,
      height: 7,
    });
    this.frames.set('health-potion', {
      frame: sliceFrame(potionTex, potionRect),
      width: potionRect.width,
      height: potionRect.height,
    });

    const container = new CocosNode('world-pickups');
    container.parent = parent;
    this.container = container;

    // Halos behind the items, sparkles in front: children draw in creation order.
    const haloLayer = new CocosNode('halos');
    haloLayer.parent = container;
    const itemLayer = new CocosNode('items');
    itemLayer.parent = container;
    const sparkleLayer = new CocosNode('sparkles');
    sparkleLayer.parent = container;

    for (let index = 0; index < this.maxSlots; index += 1) {
      this.slots.push(this.createSlot(haloLayer, itemLayer, sparkleLayer, index));
    }
    this.activeSlots = 0;
  }

  /** Synchronise pooled pickups with active `WorldPickup` items (zero allocations). */
  sync(pickups: readonly WorldPickup[], elapsedSec: number): void {
    if (this.slots.length === 0) return;

    const ids = this.syncIds;
    ids.length = 0;
    for (const item of pickups) ids.push(item.id);
    this.stable.sync(ids);

    const shapes = tintedShapes();
    const reduced = this.effectsMode === 'reduced';
    const safeSec = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
    let drawn = 0;

    for (const item of pickups) {
      const slotIndex = this.stable.slotOf(item.id);
      if (slotIndex === undefined) continue;
      const slot = this.slots[slotIndex];
      if (slot === undefined || !slot.itemNode.isValid) continue;

      const data = this.frames.get(item.kind);
      if (data === undefined) continue;

      if (slot.lastKind !== item.kind) {
        slot.sprite.spriteFrame = data.frame;
        if (slot.transform !== null) {
          slot.transform.setContentSize(data.width, data.height);
        }
        const potion = item.kind === 'health-potion';
        slot.halo.sprite.color = potion ? POTION_HALO_COLOR : GOLD_HALO_COLOR;
        slot.sparkle.sprite.color = potion ? POTION_SPARKLE_COLOR : GOLD_SPARKLE_COLOR;
        slot.sparkle.sprite.spriteFrame = (potion ? shapes.plusLarge : shapes.plusSmall).frame;
        slot.lastKind = item.kind;
      }

      const displayPx = PICKUP_DISPLAY_PX[item.kind];
      const baseScale = (displayPx / Math.max(1, data.width)) * ACTOR_SCALE;
      const vacuuming = item.phase === 'vacuum' || item.phase === 'magnet';
      const bobY =
        reduced || vacuuming
          ? 0
          : Math.sin(safeSec * BOB_SPEED_RAD + slotIndex * 1.15) * BOB_AMPLITUDE_TILES;

      this.scratchTile.x = item.position.x;
      this.scratchTile.y = item.position.y;
      const world = tileToWorld(this.scratchTile);
      const x = world.x;
      const y = world.y + bobY;
      const scaleX = vacuuming ? baseScale * VACUUM_SCALE_X : baseScale;
      const scaleY = vacuuming ? baseScale * VACUUM_SCALE_Y : baseScale;

      slot.itemNode.setPosition(x, y, 0);
      slot.itemNode.setScale(scaleX, scaleY, 1);
      if (!slot.itemNode.active) slot.itemNode.active = true;

      const pulse = reduced
        ? 0.92
        : 0.85 + 0.3 * (0.5 + 0.5 * Math.sin(safeSec * HALO_PULSE_SPEED + slotIndex * 0.9));
      const haloRadiusPx =
        item.kind === 'health-potion' ? POTION_HALO_RADIUS_PX : GOLD_HALO_RADIUS_PX;
      slot.halo.node.setPosition(x, y, 0);
      slot.halo.node.setScale(
        shapeScaleX(shapes.disc, haloRadiusPx * scaleX * pulse),
        shapeScaleY(shapes.disc, haloRadiusPx * scaleY * pulse),
        1,
      );
      if (!slot.halo.node.active) slot.halo.node.active = true;

      const sparkleShape: TintedShape =
        item.kind === 'health-potion' ? shapes.plusLarge : shapes.plusSmall;
      const sparkleArmPx =
        item.kind === 'health-potion' ? POTION_SPARKLE_ARM_PX : GOLD_SPARKLE_ARM_PX;
      slot.sparkle.node.setPosition(
        x + SPARKLE_OFFSET_PX * scaleX,
        y + SPARKLE_OFFSET_PX * scaleY,
        0,
      );
      slot.sparkle.node.setScale(
        shapeScaleX(sparkleShape, sparkleArmPx * scaleX),
        shapeScaleY(sparkleShape, sparkleArmPx * scaleY),
        1,
      );
      const showSparkle = !reduced && Math.sin(safeSec * 7.5 + slotIndex * 2.1) > 0.35;
      if (slot.sparkle.node.active !== showSparkle) {
        slot.sparkle.node.active = showSparkle;
      }

      drawn += 1;
    }

    for (const released of this.stable.releasedSlots) {
      const slot = this.slots[released];
      if (slot === undefined) continue;
      if (slot.itemNode.isValid && slot.itemNode.active) slot.itemNode.active = false;
      if (slot.halo.node.isValid && slot.halo.node.active) slot.halo.node.active = false;
      if (slot.sparkle.node.isValid && slot.sparkle.node.active) slot.sparkle.node.active = false;
    }

    this.activeSlots = drawn;
  }

  clear(): void {
    for (const slotIndex of this.stable.activeSlots) {
      const slot = this.slots[slotIndex];
      if (slot === undefined) continue;
      if (slot.itemNode.isValid) slot.itemNode.active = false;
      if (slot.halo.node.isValid) slot.halo.node.active = false;
      if (slot.sparkle.node.isValid) slot.sparkle.node.active = false;
    }
    this.stable.clear();
    this.activeSlots = 0;
  }

  destroy(): void {
    if (this.container !== null && this.container.isValid) {
      this.container.destroy();
    }
    this.container = null;
    this.slots.length = 0;
    this.frames.clear();
    this.stable.clear();
    this.activeSlots = 0;
  }

  private createSlot(
    haloLayer: Node,
    itemLayer: Node,
    sparkleLayer: Node,
    index: number,
  ): PickupSlot {
    const halo = createShapeSprite(
      `pickup-halo-${index}`,
      tintedShapes().disc,
      GOLD_HALO_COLOR,
    );
    halo.node.parent = haloLayer;

    const itemNode = new CocosNode(`pickup-${index}`);
    itemNode.parent = itemLayer;
    const sprite: Sprite = itemNode.addComponent(CocosSprite);
    sprite.type = CocosSprite.Type.SIMPLE;
    sprite.sizeMode = CocosSprite.SizeMode.CUSTOM;
    sprite.trim = false;
    const transform: UITransform | null = itemNode.getComponent(CocosUITransform);
    if (transform !== null) {
      transform.setContentSize(16, 16);
    }

    const sparkle = createShapeSprite(
      `pickup-sparkle-${index}`,
      tintedShapes().plusSmall,
      GOLD_SPARKLE_COLOR,
    );
    sparkle.node.parent = sparkleLayer;

    itemNode.active = false;
    return {
      halo,
      itemNode,
      sprite,
      transform,
      sparkle,
      lastKind: null,
    };
  }
}

export async function createWorldPickupView(
  parent: Node,
  capacity = 160,
): Promise<WorldPickupView> {
  const view = new WorldPickupView(capacity);
  await view.init(parent);
  return view;
}
