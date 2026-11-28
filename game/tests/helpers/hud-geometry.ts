import {
  HUD_DESIGN_HEIGHT,
  HUD_DESIGN_WIDTH,
  makeHudRect,
  type HudRect,
} from '../../assets/scripts/core/view/hud-layout';
import { letterboxRect, worldToUiScale } from '../../assets/scripts/core/view/letterbox';

/** Minimum gap between two simultaneously active or reserved HUD regions, design px. */
export const HUD_MIN_SEPARATION_PX = 4;

/** Heart icon size, design px. */
export const HUD_HEART_SIZE_PX = 16;

/** Skill strip height with one action row (and with the `MAX` two-row layout), design px. */
export const HUD_SKILL_STRIP_HEIGHT_PX = 32;
export const HUD_SKILL_STRIP_MAX_HEIGHT_PX = 60;

/** Scale a HUD local rect by `hudScale` into the UI Canvas's `SHOW_ALL` coordinate space. */
export function scaleHudRectToUi(rect: HudRect, hudScale: number): HudRect {
  const s = Number.isFinite(hudScale) && hudScale > 0 ? hudScale : 1;
  return makeHudRect(rect.left * s, rect.bottom * s, rect.width * s, rect.height * s);
}

/**
 * Project a HUD design rect onto actual canvas pixels (`0..canvasWidth`, `0..canvasHeight`,
 * bottom-left origin) using the exact `letterboxRect` + `worldToUiScale` chain the runtime uses.
 */
export function hudRectOnCanvas(
  rect: HudRect,
  canvasWidth: number,
  canvasHeight: number,
  designWidth = HUD_DESIGN_WIDTH,
  designHeight = HUD_DESIGN_HEIGHT,
): HudRect {
  const hudScale = worldToUiScale(canvasWidth, canvasHeight, designWidth, designHeight);
  const scaled = scaleHudRectToUi(rect, hudScale);
  const uiBand = letterboxRect(canvasWidth, canvasHeight, designWidth, designHeight);

  const bandLeftPx = uiBand.x * canvasWidth;
  const bandBottomPx = uiBand.y * canvasHeight;
  const pxPerDesignX = (uiBand.width * canvasWidth) / designWidth;
  const pxPerDesignY = (uiBand.height * canvasHeight) / designHeight;

  return makeHudRect(
    bandLeftPx + (scaled.left + designWidth / 2) * pxPerDesignX,
    bandBottomPx + (scaled.bottom + designHeight / 2) * pxPerDesignY,
    scaled.width * pxPerDesignX,
    scaled.height * pxPerDesignY,
  );
}

/** True when `a` and `b` overlap (or come closer than `minGapPx` when `minGapPx > 0`). */
export function hudRectsOverlap(a: HudRect, b: HudRect, minGapPx = 0): boolean {
  const gap = Math.max(0, minGapPx);
  return (
    a.left < b.right + gap &&
    a.right + gap > b.left &&
    a.bottom < b.top + gap &&
    a.top + gap > b.bottom
  );
}

/** True when `inner` fits completely within `outer` (up to floating-point epsilon). */
export function hudRectInside(inner: HudRect, outer: HudRect, epsilon = 1e-6): boolean {
  return (
    inner.left >= outer.left - epsilon &&
    inner.right <= outer.right + epsilon &&
    inner.bottom >= outer.bottom - epsilon &&
    inner.top <= outer.top + epsilon
  );
}
