/**
 * White shape coverage masks (#139).
 *
 * The old per-entity `Graphics` circles are replaced by one small white texture whose alpha is the
 * shape and whose tint is the entity's `Sprite.color`. Generating the mask in core keeps the shape
 * maths testable without the engine; `tinted-shapes.ts` uploads the bytes to a `Texture2D`.
 *
 * Pixel (x, y) covers [x, x+1) × [y, y+1), row 0 is the **top** row — the same convention as the
 * frame rects in `core/art/manifest.ts`.
 */

export interface DiscMaskSpec {
  readonly kind: 'disc';
  readonly width: number;
  readonly height: number;
  readonly radiusPx: number;
}

export interface EllipseRingMaskSpec {
  readonly kind: 'ellipse-ring';
  readonly width: number;
  readonly height: number;
  readonly rxPx: number;
  readonly ryPx: number;
  readonly strokePx: number;
}

export interface PlusMaskSpec {
  readonly kind: 'plus';
  readonly width: number;
  readonly height: number;
  readonly halfArmPx: number;
  readonly halfThicknessPx: number;
}

export type ShapeMaskSpec = DiscMaskSpec | EllipseRingMaskSpec | PlusMaskSpec;

/** RGBA8888 bytes: white with the shape's 1 px anti-aliased coverage in alpha. */
export function shapeMaskPixels(spec: ShapeMaskSpec): Uint8Array {
  const { width, height } = spec;
  const pixels = new Uint8Array(width * height * 4);
  const cx = width * 0.5;
  const cy = height * 0.5;

  for (let y = 0; y < height; y += 1) {
    const dy = y + 0.5 - cy;
    for (let x = 0; x < width; x += 1) {
      const dx = x + 0.5 - cx;
      const distance = signedDistance(spec, dx, dy);
      const coverage = Math.min(1, Math.max(0, distance + 0.5));
      if (coverage <= 0) continue;
      const offset = (y * width + x) * 4;
      pixels[offset] = 255;
      pixels[offset + 1] = 255;
      pixels[offset + 2] = 255;
      pixels[offset + 3] = Math.round(coverage * 255);
    }
  }
  return pixels;
}

/** Distance from the centred point to the shape edge, in pixels; positive inside. */
function signedDistance(spec: ShapeMaskSpec, dx: number, dy: number): number {
  switch (spec.kind) {
    case 'disc':
      return spec.radiusPx - Math.hypot(dx, dy);
    case 'ellipse-ring': {
      const q = Math.hypot(dx / spec.rxPx, dy / spec.ryPx);
      // Approximate the stroke in pixels with the mean radius; the ellipse itself stays exact.
      const meanRadius = (spec.rxPx + spec.ryPx) * 0.5;
      const outer = (1 - q) * meanRadius;
      const inner = (q - (1 - spec.strokePx / meanRadius)) * meanRadius;
      return Math.min(outer, inner);
    }
    case 'plus': {
      const horizontal = boxDistance(dx, dy, spec.halfArmPx, spec.halfThicknessPx);
      const vertical = boxDistance(dx, dy, spec.halfThicknessPx, spec.halfArmPx);
      // Union of the two arms: inside either box.
      return Math.max(horizontal, vertical);
    }
  }
}

/** Signed distance to an axis-aligned box centred on the origin (positive inside). */
function boxDistance(dx: number, dy: number, halfWidth: number, halfHeight: number): number {
  const outsideX = Math.abs(dx) - halfWidth;
  const outsideY = Math.abs(dy) - halfHeight;
  const outside = Math.hypot(Math.max(outsideX, 0), Math.max(outsideY, 0));
  const inside = Math.min(Math.max(outsideX, outsideY), 0);
  return -(outside + inside);
}
