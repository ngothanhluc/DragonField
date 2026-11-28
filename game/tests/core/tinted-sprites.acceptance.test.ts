/**
 * Acceptance (#139): enemy bullet halo/rim/core, enemy ground shadows + elite rings, XP orb halos
 * and pickup halos/sparkles are small tinted sprites grouped under per-layer containers, not one
 * `Graphics` node per entity. Orbs and pickups keep a stable slot, so collecting one does not
 * redraw the others.
 *
 * The views run against a recording `cc` mock: `MockGraphics` counts every Graphics component
 * built, `MockSprite` counts `spriteFrame` / `color` writes, and nodes keep a real child order so
 * draw order (depth-first, children in order) can be read back.
 *
 * Batching is approximated the way the 2D renderer batches: consecutive drawn sprites that share a
 * texture form one run; every texture change between drawn sprites starts a new run.
 *
 * If the implementation needs a `cc` API the mock lacks, extend the mock section only; the
 * assertions below are the contract.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const cc = vi.hoisted(() => {
  let graphicsBuilt = 0;
  let spriteFrameWrites = 0;
  let colorWrites = 0;

  class MockColor {
    constructor(
      public r = 255,
      public g = 255,
      public b = 255,
      public a = 255,
    ) {}
    set(r = 255, g = 255, b = 255, a = 255): this {
      this.r = r;
      this.g = g;
      this.b = b;
      this.a = a;
      return this;
    }
    clone(): MockColor {
      return new MockColor(this.r, this.g, this.b, this.a);
    }
    equals(other: MockColor): boolean {
      return this.r === other.r && this.g === other.g && this.b === other.b && this.a === other.a;
    }
  }

  class MockRect {
    constructor(
      public x = 0,
      public y = 0,
      public width = 0,
      public height = 0,
    ) {}
  }

  class MockSize {
    constructor(
      public width = 0,
      public height = 0,
    ) {}
  }

  class MockVec2 {
    constructor(
      public x = 0,
      public y = 0,
    ) {}
  }

  class MockVec3 {
    constructor(
      public x = 0,
      public y = 0,
      public z = 0,
    ) {}
  }

  class MockImageAsset {
    width = 0;
    height = 0;
    constructor(public readonly source: unknown = null) {
      const info = source as { width?: number; height?: number } | null;
      this.width = info?.width ?? 0;
      this.height = info?.height ?? 0;
    }
  }

  class MockTexture2D {
    static Filter = { NONE: 0, LINEAR: 1, NEAREST: 2 };
    static WrapMode = { REPEAT: 0, CLAMP_TO_EDGE: 1, MIRRORED_REPEAT: 2 };
    static PixelFormat = { RGBA8888: 35, RGB888: 26, A8: 1 };
    minFilter = MockTexture2D.Filter.LINEAR;
    magFilter = MockTexture2D.Filter.LINEAR;
    width = 0;
    height = 0;
    private imageAsset: MockImageAsset | null = null;
    constructor(public readonly path = '') {}
    get image(): MockImageAsset | null {
      return this.imageAsset;
    }
    set image(value: MockImageAsset | null) {
      this.imageAsset = value;
      this.width = value?.width ?? 0;
      this.height = value?.height ?? 0;
    }
    reset(info: { width?: number; height?: number } = {}): void {
      this.width = info.width ?? 0;
      this.height = info.height ?? 0;
    }
    uploadData(): void {}
    setFilters(min: number, mag: number): void {
      this.minFilter = min;
      this.magFilter = mag;
    }
    setWrapMode(): void {}
    setMipFilter(): void {}
    addRef(): this {
      return this;
    }
    decRef(): this {
      return this;
    }
    destroy(): boolean {
      return true;
    }
  }

  class MockSpriteFrame {
    static createWithImage(image: MockImageAsset): MockSpriteFrame {
      const frame = new MockSpriteFrame();
      const texture = new MockTexture2D('image');
      texture.image = image;
      frame.texture = texture;
      frame.rect = new MockRect(0, 0, image.width, image.height);
      frame.originalSize = new MockSize(image.width, image.height);
      return frame;
    }
    texture: MockTexture2D | null = null;
    rect = new MockRect();
    originalSize = new MockSize();
    offset = new MockVec2();
    packable = true;
    insetLeft = 0;
    insetRight = 0;
    insetTop = 0;
    insetBottom = 0;
    addRef(): this {
      return this;
    }
    decRef(): this {
      return this;
    }
    destroy(): boolean {
      return true;
    }
  }

  class MockJsonAsset {
    constructor(public json: unknown) {}
  }

  /** Base for engine components; `MockNode.addComponent` binds `node`. */
  class MockComponent {
    node!: MockNode;
    enabled = true;
    get isValid(): boolean {
      return this.node?.isValid ?? true;
    }
    getComponent<T>(Ctor: new () => T): T | null {
      return this.node.getComponent(Ctor);
    }
    addComponent<T>(Ctor: new () => T): T {
      return this.node.addComponent(Ctor);
    }
    scheduleOnce(): void {}
    unschedule(): void {}
    unscheduleAllCallbacks(): void {}
  }

  class MockUITransform extends MockComponent {
    contentWidth = 100;
    contentHeight = 100;
    anchorX = 0.5;
    anchorY = 0.5;
    get width(): number {
      return this.contentWidth;
    }
    get height(): number {
      return this.contentHeight;
    }
    get contentSize(): MockSize {
      return new MockSize(this.contentWidth, this.contentHeight);
    }
    setContentSize(w: number | MockSize, h?: number): void {
      if (typeof w === 'number') {
        this.contentWidth = w;
        this.contentHeight = h ?? w;
      } else {
        this.contentWidth = w.width;
        this.contentHeight = w.height;
      }
    }
    setAnchorPoint(x: number, y: number): void {
      this.anchorX = x;
      this.anchorY = y;
    }
  }

  class MockSprite extends MockComponent {
    static Type = { SIMPLE: 0, SLICED: 1, TILED: 2, FILLED: 3 };
    static SizeMode = { CUSTOM: 0, TRIMMED: 1, RAW: 2 };
    type = MockSprite.Type.SIMPLE;
    sizeMode = MockSprite.SizeMode.TRIMMED;
    trim = true;
    grayscale = false;
    customMaterial: unknown = null;
    private frame: MockSpriteFrame | null = null;
    private tint = new MockColor();
    get spriteFrame(): MockSpriteFrame | null {
      return this.frame;
    }
    set spriteFrame(value: MockSpriteFrame | null) {
      spriteFrameWrites += 1;
      this.frame = value;
    }
    get color(): MockColor {
      return this.tint;
    }
    set color(value: MockColor) {
      colorWrites += 1;
      this.tint = new MockColor(value.r, value.g, value.b, value.a);
    }
  }

  class MockGraphics extends MockComponent {
    lineWidth = 1;
    strokeColor = new MockColor();
    fillColor = new MockColor();
    constructor() {
      super();
      graphicsBuilt += 1;
    }
    clear(): void {}
    moveTo(): void {}
    lineTo(): void {}
    circle(): void {}
    ellipse(): void {}
    rect(): void {}
    roundRect(): void {}
    arc(): void {}
    close(): void {}
    fill(): void {}
    stroke(): void {}
  }

  class MockUIOpacity extends MockComponent {
    opacity = 255;
  }

  class MockNode {
    private parentNode: MockNode | null = null;
    readonly children: MockNode[] = [];
    active = true;
    isValid = true;
    layer = 1;
    angle = 0;
    position = new MockVec3();
    scale = new MockVec3(1, 1, 1);
    private readonly components = new Map<unknown, unknown>();

    constructor(public name = '') {
      this.addComponent(MockUITransform);
    }

    get parent(): MockNode | null {
      return this.parentNode;
    }
    set parent(value: MockNode | null) {
      this.setParent(value);
    }
    setParent(value: MockNode | null): void {
      if (this.parentNode !== null) {
        const siblings = this.parentNode.children;
        const index = siblings.indexOf(this);
        if (index >= 0) siblings.splice(index, 1);
      }
      this.parentNode = value;
      if (value !== null) value.children.push(this);
    }
    addChild(child: MockNode): void {
      child.setParent(this);
    }
    insertChild(child: MockNode, index: number): void {
      child.setParent(this);
      child.setSiblingIndex(index);
    }
    removeChild(child: MockNode): void {
      if (child.parentNode === this) child.setParent(null);
    }
    removeFromParent(): void {
      this.setParent(null);
    }
    removeAllChildren(): void {
      for (const child of [...this.children]) child.setParent(null);
    }
    getChildByName(name: string): MockNode | null {
      return this.children.find((child) => child.name === name) ?? null;
    }
    getSiblingIndex(): number {
      return this.parentNode === null ? 0 : this.parentNode.children.indexOf(this);
    }
    setSiblingIndex(index: number): void {
      const parent = this.parentNode;
      if (parent === null) return;
      const siblings = parent.children;
      const current = siblings.indexOf(this);
      if (current >= 0) siblings.splice(current, 1);
      const clamped = Math.max(0, Math.min(index, siblings.length));
      siblings.splice(clamped, 0, this);
    }
    get activeInHierarchy(): boolean {
      return this.active && (this.parentNode === null || this.parentNode.activeInHierarchy);
    }
    get childrenCount(): number {
      return this.children.length;
    }
    addComponent<T>(Ctor: new () => T): T {
      const instance = new Ctor();
      if (instance instanceof MockComponent) instance.node = this;
      this.components.set(Ctor, instance);
      return instance;
    }
    getComponent<T>(Ctor: new () => T): T | null {
      const direct = this.components.get(Ctor) as T | undefined;
      if (direct !== undefined) return direct;
      for (const component of this.components.values()) {
        if (component instanceof (Ctor as unknown as new () => object)) return component as T;
      }
      return null;
    }
    getComponents(): unknown[] {
      return [...this.components.values()];
    }
    allComponents(): unknown[] {
      return [...this.components.values()];
    }
    setPosition(x: number | MockVec3, y = 0, z = 0): void {
      this.position =
        typeof x === 'number' ? new MockVec3(x, y, z) : new MockVec3(x.x, x.y, x.z);
    }
    getPosition(): MockVec3 {
      return new MockVec3(this.position.x, this.position.y, this.position.z);
    }
    setScale(x: number | MockVec3, y?: number, z = 1): void {
      this.scale =
        typeof x === 'number' ? new MockVec3(x, y ?? x, z) : new MockVec3(x.x, x.y, x.z);
    }
    getScale(): MockVec3 {
      return new MockVec3(this.scale.x, this.scale.y, this.scale.z);
    }
    setRotationFromEuler(): void {}
    get worldPosition(): MockVec3 {
      return this.getPosition();
    }
    setWorldPosition(x: number | MockVec3, y = 0, z = 0): void {
      this.setPosition(x, y, z);
    }
    on(): void {}
    off(): void {}
    destroy(): boolean {
      this.isValid = false;
      this.active = false;
      for (const child of [...this.children]) child.destroy();
      return true;
    }
    destroyAllChildren(): void {
      for (const child of [...this.children]) child.destroy();
    }
  }

  return {
    MockColor,
    MockRect,
    MockSize,
    MockVec2,
    MockVec3,
    MockImageAsset,
    MockTexture2D,
    MockSpriteFrame,
    MockJsonAsset,
    MockComponent,
    MockUITransform,
    MockSprite,
    MockGraphics,
    MockUIOpacity,
    MockNode,
    graphicsBuilt: () => graphicsBuilt,
    spriteFrameWrites: () => spriteFrameWrites,
    colorWrites: () => colorWrites,
    resetCounters: () => {
      graphicsBuilt = 0;
      spriteFrameWrites = 0;
      colorWrites = 0;
    },
  };
});

vi.mock('cc', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const manifestJson: unknown = JSON.parse(
    readFileSync(join(here, '..', '..', 'assets', 'resources', 'data', 'animations.json'), 'utf8'),
  );
  /** One texture object per resource path, like the engine's asset cache. */
  const loaded = new Map<string, unknown>();

  return {
    Color: cc.MockColor,
    Rect: cc.MockRect,
    Size: cc.MockSize,
    Vec2: cc.MockVec2,
    Vec3: cc.MockVec3,
    ImageAsset: cc.MockImageAsset,
    Texture2D: cc.MockTexture2D,
    SpriteFrame: cc.MockSpriteFrame,
    JsonAsset: cc.MockJsonAsset,
    Component: cc.MockComponent,
    UITransform: cc.MockUITransform,
    UIOpacity: cc.MockUIOpacity,
    Sprite: cc.MockSprite,
    Graphics: cc.MockGraphics,
    Node: cc.MockNode,
    TiledMap: class {},
    TiledMapAsset: class {},
    Layers: { Enum: { DEFAULT: 1, UI_2D: 1 << 25 } },
    _decorator: {
      ccclass: () => (target: unknown) => target,
      property: () => () => undefined,
    },
    warn: () => undefined,
    log: () => undefined,
    error: () => undefined,
    resources: {
      load: (path: string, _type: unknown, cb: (err: Error | null, asset: unknown) => void) => {
        if (path === 'data/animations') {
          cb(null, new cc.MockJsonAsset(manifestJson));
          return;
        }
        if (path.endsWith('/texture') || path.endsWith('/spriteFrame')) {
          let asset = loaded.get(path);
          if (asset === undefined) {
            asset = path.endsWith('/texture')
              ? new cc.MockTexture2D(path)
              : Object.assign(new cc.MockSpriteFrame(), { texture: new cc.MockTexture2D(path) });
            loaded.set(path, asset);
          }
          cb(null, asset);
          return;
        }
        cb(new Error(`Unexpected resource load in test: ${path}`), null);
      },
    },
  };
});

import { BulletPool } from '../../assets/scripts/core/combat/bullets';
import type { EnemyState } from '../../assets/scripts/core/enemies/behaviours';
import type { LevelData } from '../../assets/scripts/core/level/level-data';
import type { WorldPickup } from '../../assets/scripts/core/xp/pickups';
import { clearFrameCache } from '../../assets/scripts/game/assets/sprite-frame-cache';
import { clearTextureCache } from '../../assets/scripts/game/assets/texture-cache';
import { BulletView } from '../../assets/scripts/game/bullet-view';
import { EnemyView } from '../../assets/scripts/game/enemy-view';
import { ACTOR_SCALE } from '../../assets/scripts/game/level-view';
import { createWorldPickupView } from '../../assets/scripts/game/pickup-view';
import { createXpOrbView, type XpOrbVisual } from '../../assets/scripts/game/xp-orb-view';

type MockNode = InstanceType<typeof cc.MockNode>;
type MockSprite = InstanceType<typeof cc.MockSprite>;
type Rgba = readonly [number, number, number, number];

// Colours are today's Graphics fill/stroke colours (bullet-view.ts, enemy-view.ts, xp-orb-view.ts,
// pickup-view.ts). The tinted sprites must keep them exactly.
const ENEMY_HALO: Rgba = [255, 62, 118, 92];
const ENEMY_RIM: Rgba = [20, 10, 22, 245];
const ENEMY_CORE: Rgba = [255, 252, 232, 250];
const SHADOW_FILL: Rgba = [12, 10, 18, 175];
const ELITE_RING: Rgba = [255, 198, 72, 220];
const ORB_HALO = {
  small: [72, 224, 255, 110],
  medium: [196, 128, 255, 120],
  large: [255, 218, 96, 130],
} as const satisfies Record<string, Rgba>;
const GOLD_HALO: Rgba = [255, 214, 72, 115];
const POTION_HALO: Rgba = [72, 232, 148, 130];

// ---------------------------------------------------------------------------
// Helpers: read the mock node tree back in draw order
// ---------------------------------------------------------------------------

/** Every sprite under `root` that would be drawn, in render order (depth-first, child order). */
function drawnSprites(root: MockNode): MockSprite[] {
  const out: MockSprite[] = [];
  const visit = (node: MockNode): void => {
    if (!node.active || !node.isValid) return;
    const sprite = node.getComponent(cc.MockSprite);
    if (sprite !== null && sprite.enabled && sprite.spriteFrame !== null) out.push(sprite);
    for (const child of node.children) visit(child);
  };
  visit(root);
  return out;
}

/** Every sprite under `root`, drawn or not. */
function allSprites(root: MockNode): MockSprite[] {
  const out: MockSprite[] = [];
  const visit = (node: MockNode): void => {
    const sprite = node.getComponent(cc.MockSprite);
    if (sprite !== null) out.push(sprite);
    for (const child of node.children) visit(child);
  };
  visit(root);
  return out;
}

function rgba(sprite: MockSprite): Rgba {
  const { r, g, b, a } = sprite.color;
  return [r, g, b, a];
}

function hasTint(sprite: MockSprite, tint: Rgba): boolean {
  const [r, g, b, a] = rgba(sprite);
  return r === tint[0] && g === tint[1] && b === tint[2] && a === tint[3];
}

function withTint(sprites: readonly MockSprite[], tint: Rgba): MockSprite[] {
  return sprites.filter((sprite) => hasTint(sprite, tint));
}

/** Consecutive drawn sprites sharing a texture batch together; each texture change is a new run. */
function textureRuns(sprites: readonly MockSprite[]): number {
  let runs = 0;
  let last: unknown = Symbol('none');
  for (const sprite of sprites) {
    const texture = sprite.spriteFrame?.texture ?? null;
    if (texture !== last) {
      runs += 1;
      last = texture;
    }
  }
  return runs;
}

/** Number of contiguous blocks a predicate forms over `sprites` (1 = all matches are adjacent). */
function blocks(sprites: readonly MockSprite[], match: (sprite: MockSprite) => boolean): number {
  let count = 0;
  let inside = false;
  for (const sprite of sprites) {
    const hit = match(sprite);
    if (hit && !inside) count += 1;
    inside = hit;
  }
  return count;
}

function orb(id: number, x: number, tier: XpOrbVisual['tier']): XpOrbVisual {
  // `id` is the stable identity the view keys its slots on (the core `XpOrb.id`).
  return { id, x, y: 5, tier, vacuuming: false } as XpOrbVisual;
}

function pickup(id: number, kind: WorldPickup['kind'], x: number): WorldPickup {
  return {
    id,
    kind,
    position: { x, y: 6 },
    velocity: { x: 0, y: 0 },
    value: kind === 'gold' ? 3 : 0,
    scatterRemainingSec: 0,
    pullSpeed: 0,
    phase: 'idle',
  } as WorldPickup;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mock Node passed into Cocos adapters
const asNode = (node: MockNode): any => node;

beforeEach(() => {
  clearTextureCache();
  clearFrameCache();
  cc.resetCounters();
});

// ---------------------------------------------------------------------------
// XP orbs
// ---------------------------------------------------------------------------

describe('XpOrbView: tinted halo sprites, stable slots', () => {
  it('builds no Graphics and draws each halo as a sprite tinted with its tier colour', async () => {
    const root = new cc.MockNode('world');
    const view = await createXpOrbView(asNode(root), 16);
    view.sync([orb(1, 4, 'small'), orb(2, 6, 'medium'), orb(3, 8, 'large')], 0.5);

    expect(cc.graphicsBuilt()).toBe(0);
    const drawn = drawnSprites(root);
    expect(withTint(drawn, ORB_HALO.small)).toHaveLength(1);
    expect(withTint(drawn, ORB_HALO.medium)).toHaveLength(1);
    expect(withTint(drawn, ORB_HALO.large)).toHaveLength(1);
  });

  it('groups halos in their own layer, behind the crystals, so they batch', async () => {
    const root = new cc.MockNode('world');
    const view = await createXpOrbView(asNode(root), 16);
    view.sync([orb(1, 2, 'small'), orb(2, 4, 'small'), orb(3, 6, 'small'), orb(4, 8, 'small')], 0.5);

    const drawn = drawnSprites(root);
    expect(drawn).toHaveLength(8); // 4 halos + 4 crystals
    // Halo layer first (drawn behind), then the crystal layer: 2 batches, not 8.
    expect(hasTint(drawn[0]!, ORB_HALO.small)).toBe(true);
    expect(blocks(drawn, (sprite) => hasTint(sprite, ORB_HALO.small))).toBe(1);
    expect(textureRuns(drawn)).toBe(2);
  });

  it('collecting one orb does not touch the sprites of the others', async () => {
    const root = new cc.MockNode('world');
    const view = await createXpOrbView(asNode(root), 16);
    const a = orb(1, 4, 'small');
    const b = orb(2, 6, 'medium');
    const c = orb(3, 8, 'large');
    view.sync([a, b, c], 0.5);
    const mediumHaloBefore = withTint(drawnSprites(root), ORB_HALO.medium)[0];
    expect(mediumHaloBefore).toBeDefined();

    cc.resetCounters();
    view.sync([b, c], 0.55); // orb 1 collected; the pool compacts the survivors to the front

    expect(view.activeCount).toBe(2);
    expect(cc.spriteFrameWrites()).toBe(0);
    expect(cc.colorWrites()).toBe(0);
    const drawn = drawnSprites(root);
    expect(withTint(drawn, ORB_HALO.small)).toHaveLength(0);
    expect(withTint(drawn, ORB_HALO.medium)).toEqual([mediumHaloBefore]);
    expect(withTint(drawn, ORB_HALO.large)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Gold / potion pickups
// ---------------------------------------------------------------------------

describe('WorldPickupView: tinted halo/sparkle sprites, stable slots', () => {
  it('builds no Graphics (halo nor sparkle) and tints halos with the pickup colour', async () => {
    const root = new cc.MockNode('world');
    const view = await createWorldPickupView(asNode(root), 16);
    view.sync([pickup(10, 'gold', 4), pickup(11, 'health-potion', 6), pickup(12, 'gold', 8)], 0.5);

    expect(cc.graphicsBuilt()).toBe(0);
    const drawn = drawnSprites(root);
    expect(withTint(drawn, GOLD_HALO)).toHaveLength(2);
    expect(withTint(drawn, POTION_HALO)).toHaveLength(1);
  });

  it('groups halos, items and sparkles in per-layer containers so they batch', async () => {
    const root = new cc.MockNode('world');
    const view = await createWorldPickupView(asNode(root), 16);
    const coins = [10, 11, 12, 13].map((id, i) => pickup(id, 'gold', 2 + i * 2));
    view.sync(coins, 0.5);

    const drawn = drawnSprites(root);
    expect(hasTint(drawn[0]!, GOLD_HALO)).toBe(true); // halos behind the coins
    expect(blocks(drawn, (sprite) => hasTint(sprite, GOLD_HALO))).toBe(1);
    // Halo layer + coin layer (+ sparkle layer when any sparkle is lit): at most 3 batches.
    expect(textureRuns(drawn)).toBeLessThanOrEqual(3);
  });

  it('collecting one pickup does not touch the sprites of the others', async () => {
    const root = new cc.MockNode('world');
    const view = await createWorldPickupView(asNode(root), 16);
    const gold = pickup(10, 'gold', 4);
    const potion = pickup(11, 'health-potion', 6);
    const gold2 = pickup(12, 'gold', 8);
    view.sync([gold, potion, gold2], 0.5);
    const potionHaloBefore = withTint(drawnSprites(root), POTION_HALO)[0];
    expect(potionHaloBefore).toBeDefined();

    cc.resetCounters();
    view.sync([potion, gold2], 0.5); // the first coin is collected

    expect(view.activeCount).toBe(2);
    expect(cc.spriteFrameWrites()).toBe(0);
    expect(cc.colorWrites()).toBe(0);
    const drawn = drawnSprites(root);
    expect(withTint(drawn, POTION_HALO)).toEqual([potionHaloBefore]);
    expect(withTint(drawn, GOLD_HALO)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Enemy bullets
// ---------------------------------------------------------------------------

function enemyBullet(pool: BulletPool, x: number): void {
  pool.spawn({
    position: { x, y: 6 },
    velocity: { x: 1, y: 0 },
    radiusTiles: 0.15,
    damage: 1,
    owner: 'enemy',
    ttlMs: 10_000,
  });
}

async function bulletView(pool: BulletPool, root: MockNode): Promise<BulletView> {
  const node = new cc.MockNode('bullets');
  node.parent = root;
  const view = node.addComponent(BulletView) as unknown as BulletView;
  await view.init(pool, { chapter: () => 2 });
  return view;
}

describe('BulletView: enemy halo/rim/core as tinted sprites', () => {
  it('builds no Graphics for the pooled bullet nodes', async () => {
    const pool = new BulletPool(64);
    const root = new cc.MockNode('world');
    await bulletView(pool, root);

    expect(cc.graphicsBuilt()).toBe(0);
  });

  it('draws halo, rim and core with the M18 colours, each layer batched in order', async () => {
    const pool = new BulletPool(64);
    const root = new cc.MockNode('world');
    const view = await bulletView(pool, root);
    for (const x of [2, 4, 6, 8]) enemyBullet(pool, x);
    view.sync();

    const drawn = drawnSprites(root);
    const halos = withTint(drawn, ENEMY_HALO);
    const rims = withTint(drawn, ENEMY_RIM);
    const cores = withTint(drawn, ENEMY_CORE);
    expect(halos).toHaveLength(4);
    expect(rims).toHaveLength(4);
    expect(cores).toHaveLength(4);
    const balls = drawn.filter(
      (sprite) => !halos.includes(sprite) && !rims.includes(sprite) && !cores.includes(sprite),
    );
    expect(balls).toHaveLength(4);

    // Back to front: every halo, then every rim, then the ball art, then every core.
    const order = (sprite: MockSprite): number => drawn.indexOf(sprite);
    expect(Math.max(...halos.map(order))).toBeLessThan(Math.min(...rims.map(order)));
    expect(Math.max(...rims.map(order))).toBeLessThan(Math.min(...balls.map(order)));
    expect(Math.max(...balls.map(order))).toBeLessThan(Math.min(...cores.map(order)));
    // 4 layers → at most 4 batches for any number of bullets (16 sprites, not 16 draw calls).
    expect(textureRuns(drawn)).toBeLessThanOrEqual(4);
  });
});

// ---------------------------------------------------------------------------
// Enemy ground shadows + elite rings
// ---------------------------------------------------------------------------

const LEVEL = {
  id: 'test-room',
  columns: 32,
  rows: 18,
  obstacles: [],
} as unknown as LevelData;

function enemyState(id: string, x: number, elite: boolean): EnemyState {
  return {
    id,
    role: 'chaser',
    elite,
    position: { x, y: 9 },
    health: 10,
    maxHealth: 10,
    action: { kind: 'idle' },
    actionStartedMs: 0,
  };
}

function spawnEnemy(actorLayer: MockNode, state: EnemyState): EnemyView {
  const node = new cc.MockNode(`enemy-${state.id}`);
  node.parent = actorLayer;
  const sprite = node.addComponent(cc.MockSprite);
  sprite.spriteFrame = new cc.MockSpriteFrame();
  node.setScale(ACTOR_SCALE, ACTOR_SCALE, 1);
  const view = node.addComponent(EnemyView) as unknown as EnemyView;
  view.init({ state, monster: 'bluebat', level: LEVEL, baseScale: ACTOR_SCALE });
  return view;
}

describe('EnemyView: ground shadow and elite ring as tinted sprites', () => {
  it('builds no Graphics for shadows or rings and keeps their colours', () => {
    const world = new cc.MockNode('world');
    const actors = new cc.MockNode('actors');
    actors.parent = world;
    spawnEnemy(actors, enemyState('e1', 4, true));
    spawnEnemy(actors, enemyState('e2', 8, false));

    expect(cc.graphicsBuilt()).toBe(0);
    const outsideActors = drawnSprites(world).filter((sprite) => {
      for (let node: MockNode | null = sprite.node; node !== null; node = node.parent) {
        if (node === actors) return false;
      }
      return true;
    });
    expect(withTint(outsideActors, SHADOW_FILL)).toHaveLength(2);
    expect(withTint(outsideActors, ELITE_RING)).toHaveLength(1);
  });

  it('shadows and rings live in their own layers below the actors, so they batch', () => {
    const world = new cc.MockNode('world');
    const actors = new cc.MockNode('actors');
    actors.parent = world;
    spawnEnemy(actors, enemyState('e1', 4, true));
    spawnEnemy(actors, enemyState('e2', 8, false));
    spawnEnemy(actors, enemyState('e3', 12, true));
    spawnEnemy(actors, enemyState('e4', 16, false));

    const drawn = drawnSprites(world);
    const shadows = withTint(drawn, SHADOW_FILL);
    const rings = withTint(drawn, ELITE_RING);
    expect(shadows).toHaveLength(4);
    expect(rings).toHaveLength(2);
    const order = (sprite: MockSprite): number => drawn.indexOf(sprite);
    const firstActor = drawn.findIndex((sprite) => sprite.node.parent === actors);
    // Shadows, then rings, then actors: one block each instead of shadow/ring interleaving.
    expect(blocks(drawn, (sprite) => hasTint(sprite, SHADOW_FILL))).toBe(1);
    expect(blocks(drawn, (sprite) => hasTint(sprite, ELITE_RING))).toBe(1);
    expect(Math.max(...shadows.map(order))).toBeLessThan(Math.min(...rings.map(order)));
    expect(Math.max(...rings.map(order))).toBeLessThan(firstActor);
    // All shadows and rings of a room draw from at most 2 textures, in at most 2 batches.
    expect(textureRuns([...shadows, ...rings])).toBeLessThanOrEqual(2);
  });

  it('a killed enemy hides its shadow and ring without touching the others', () => {
    const world = new cc.MockNode('world');
    const actors = new cc.MockNode('actors');
    actors.parent = world;
    const doomed = spawnEnemy(actors, enemyState('e1', 4, true));
    spawnEnemy(actors, enemyState('e2', 8, true));

    doomed.node.destroy();
    (doomed as unknown as { onDestroy(): void }).onDestroy();

    const drawn = drawnSprites(world);
    expect(withTint(drawn, SHADOW_FILL)).toHaveLength(1);
    expect(withTint(drawn, ELITE_RING)).toHaveLength(1);
    expect(allSprites(world).length).toBeGreaterThan(0);
  });
});
