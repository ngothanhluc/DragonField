import { describe, expect, it } from 'vitest';
import { shapeMaskPixels } from '../../assets/scripts/core/view/shape-mask';

const at = (pixels: Uint8Array, width: number, x: number, y: number): number =>
  pixels[(y * width + x) * 4 + 3] ?? -1;

describe('shapeMaskPixels', () => {
  it('fills a disc centre and leaves the corners transparent', () => {
    const width = 16;
    const pixels = shapeMaskPixels({ kind: 'disc', width, height: 16, radiusPx: 6 });

    expect(pixels).toHaveLength(16 * 16 * 4);
    expect(at(pixels, width, 8, 8)).toBe(255);
    expect(at(pixels, width, 0, 0)).toBe(0);
    // Coverage follows the circle: πr² ≈ 113 pixels are at least half covered.
    let covered = 0;
    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x < 16; x += 1) if (at(pixels, width, x, y) > 127) covered += 1;
    }
    expect(covered).toBeGreaterThan(100);
    expect(covered).toBeLessThan(130);
  });

  it('writes opaque white where the shape is', () => {
    const pixels = shapeMaskPixels({ kind: 'disc', width: 8, height: 8, radiusPx: 3 });
    const center = (4 * 8 + 4) * 4;
    expect(Array.from(pixels.slice(center, center + 4))).toEqual([255, 255, 255, 255]);
  });

  it('draws an ellipse ring hollow in the middle and through the band', () => {
    const width = 64;
    const pixels = shapeMaskPixels({
      kind: 'ellipse-ring',
      width,
      height: 64,
      rxPx: 31,
      ryPx: 15.5,
      strokePx: 3.8,
    });

    expect(at(pixels, width, 32, 32)).toBe(0);
    expect(at(pixels, width, 62, 32)).toBeGreaterThan(200);
    expect(at(pixels, width, 32, 46)).toBeGreaterThan(200);
    expect(at(pixels, width, 32, 18)).toBeGreaterThan(200);
    expect(at(pixels, width, 63, 63)).toBe(0);
  });

  it('draws a plus with both arms and an empty diagonal', () => {
    const width = 64;
    const pixels = shapeMaskPixels({
      kind: 'plus',
      width,
      height: 64,
      halfArmPx: 28,
      halfThicknessPx: 5.25,
    });

    expect(at(pixels, width, 32, 32)).toBe(255);
    expect(at(pixels, width, 52, 32)).toBe(255);
    expect(at(pixels, width, 32, 52)).toBe(255);
    expect(at(pixels, width, 52, 45)).toBe(0);
    expect(at(pixels, width, 0, 0)).toBe(0);
  });
});
