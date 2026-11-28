/**
 * One shared white-shape texture per shape, tinted per sprite (#139).
 *
 * A `Graphics` component is its own draw call and breaks 2D batching, so the per-entity circles
 * (enemy bullet halo/rim/core, ground shadows, elite rings, orb/pickup halos, sparkle plus) are
 * sprites over a tiny white mask instead: same picture, tinted by `Sprite.color`, batched because
 * every sprite of one layer samples the same texture.
 *
 * The masks are generated synchronously so a shadow exists on the enemy's first frame (a PNG load
 * is asynchronous); filtering is LINEAR because these replace smooth vector circles, not pixel art.
 */
import type { Color as CocosColor } from 'cc';
import {
  Node as CocosNode,
  Rect,
  Size,
  Sprite as CocosSprite,
  SpriteFrame as CocosSpriteFrame,
  Texture2D as CocosTexture2D,
  UITransform as CocosUITransform,
  Vec2,
} from 'cc';
import { shapeMaskPixels } from '../core/view/shape-mask';

type Color = InstanceType<typeof CocosColor>;
type Node = InstanceType<typeof CocosNode>;
type Sprite = InstanceType<typeof CocosSprite>;
type SpriteFrame = InstanceType<typeof CocosSpriteFrame>;
type UITransform = InstanceType<typeof CocosUITransform>;

/** Every shape is one whole square texture: 64 px keeps a downscaled circle smooth at 1080p. */
const FRAME_PX = 64;
const DISC_RADIUS_PX = 31;
/** Elite ring: 2:1 ellipse so anisotropic scaling keeps the stroke even on both axes. */
const RING_RX_PX = 31;
const RING_RY_PX = 15.5;
const RING_STROKE_PX = 3.8;
/**
 * Sparkle plus frames: the shape is 4 px long × 1.5 px thick (gold) and 6 × 1.5 (potion), so the
 * thickness/half-arm ratios below keep 1.5 px thick at both sizes.
 */
const PLUS_SMALL_ARM_PX = 28;
const PLUS_LARGE_ARM_PX = 30;
const PLUS_SMALL_HALF_THICKNESS_RATIO = 0.375;
const PLUS_LARGE_HALF_THICKNESS_RATIO = 0.25;

export interface TintedShape {
  readonly frame: SpriteFrame;
  /** Frame pixels from the centre to the outer edge, horizontally. */
  readonly halfWidthPx: number;
  /** Frame pixels from the centre to the outer edge, vertically. */
  readonly halfHeightPx: number;
}

export interface TintedShapes {
  readonly disc: TintedShape;
  readonly ring: TintedShape;
  readonly plusSmall: TintedShape;
  readonly plusLarge: TintedShape;
}

let shapes: TintedShapes | null = null;

/** The process-wide shape set, built on first use. */
export function tintedShapes(): TintedShapes {
  shapes ??= createShapes();
  return shapes;
}

export interface ShapeSprite {
  readonly node: Node;
  readonly sprite: Sprite;
  readonly transform: UITransform | null;
}

/**
 * A hidden sprite node sampling `shape`, tinted `color`, sized from its frame (Cocos defaults
 * `Sprite.SizeMode.CUSTOM` to a 100×100 box, so the content size must be set explicitly).
 */
export function createShapeSprite(name: string, shape: TintedShape, color: Color): ShapeSprite {
  const node = new CocosNode(name);
  const sprite: Sprite = node.addComponent(CocosSprite);
  sprite.type = CocosSprite.Type.SIMPLE;
  sprite.sizeMode = CocosSprite.SizeMode.CUSTOM;
  sprite.trim = false;
  sprite.spriteFrame = shape.frame;
  sprite.color = color;

  const transform: UITransform | null = node.getComponent(CocosUITransform);
  if (transform !== null) {
    const size = shape.frame.originalSize;
    transform.setContentSize(size.width, size.height);
  }
  node.active = false;
  return { node, sprite, transform };
}

/** Scale that makes a shape's visible half-extent `halfWidth` × `halfHeight` world units. */
export function shapeScaleX(shape: TintedShape, halfWidth: number): number {
  return halfWidth / shape.halfWidthPx;
}

export function shapeScaleY(shape: TintedShape, halfHeight: number): number {
  return halfHeight / shape.halfHeightPx;
}

function createShapes(): TintedShapes {
  return {
    disc: buildShape(
      shapeMaskPixels({
        kind: 'disc',
        width: FRAME_PX,
        height: FRAME_PX,
        radiusPx: DISC_RADIUS_PX,
      }),
      DISC_RADIUS_PX,
      DISC_RADIUS_PX,
    ),
    ring: buildShape(
      shapeMaskPixels({
        kind: 'ellipse-ring',
        width: FRAME_PX,
        height: FRAME_PX,
        rxPx: RING_RX_PX,
        ryPx: RING_RY_PX,
        strokePx: RING_STROKE_PX,
      }),
      RING_RX_PX,
      RING_RY_PX,
    ),
    plusSmall: buildShape(
      shapeMaskPixels({
        kind: 'plus',
        width: FRAME_PX,
        height: FRAME_PX,
        halfArmPx: PLUS_SMALL_ARM_PX,
        halfThicknessPx: PLUS_SMALL_ARM_PX * PLUS_SMALL_HALF_THICKNESS_RATIO,
      }),
      PLUS_SMALL_ARM_PX,
      PLUS_SMALL_ARM_PX,
    ),
    plusLarge: buildShape(
      shapeMaskPixels({
        kind: 'plus',
        width: FRAME_PX,
        height: FRAME_PX,
        halfArmPx: PLUS_LARGE_ARM_PX,
        halfThicknessPx: PLUS_LARGE_ARM_PX * PLUS_LARGE_HALF_THICKNESS_RATIO,
      }),
      PLUS_LARGE_ARM_PX,
      PLUS_LARGE_ARM_PX,
    ),
  };
}

function buildShape(pixels: Uint8Array, halfWidthPx: number, halfHeightPx: number): TintedShape {
  const texture = new CocosTexture2D();
  texture.reset({
    width: FRAME_PX,
    height: FRAME_PX,
    format: CocosTexture2D.PixelFormat.RGBA8888,
  });
  texture.uploadData(pixels);
  texture.setFilters(CocosTexture2D.Filter.LINEAR, CocosTexture2D.Filter.LINEAR);

  const frame = new CocosSpriteFrame();
  // Assign the texture first so the frame derives its size from it.
  frame.texture = texture;
  frame.rect = new Rect(0, 0, FRAME_PX, FRAME_PX);
  frame.originalSize = new Size(FRAME_PX, FRAME_PX);
  frame.offset = new Vec2(0, 0);
  frame.packable = false;
  return { frame, halfWidthPx, halfHeightPx };
}
