import type { MergeEffectState } from "../canvas/MergeEffect.ts";
import { PALETTE, packRgba } from "./inks.ts";
import { fract, hash, tau } from "./raster.ts";
import { grainAt } from "./noise.ts";
import type { Instance } from "./placement.ts";
import type { PressView } from "./press.ts";
export interface MarkPixel {
  index: number;
  color: number;
  groundOnly: boolean;
}
export interface MarkOptions {
  selectedId?: string | null;
  targetId?: string | null;
  time?: number;
  shakeX?: number;
  shakeY?: number;
  tether?: { x1: number; y1: number; x2: number; y2: number };
  effects?: readonly MergeEffectState[];
}
export function buildMarks(
  view: PressView,
  instances: readonly Instance[],
  options: MarkOptions = {},
) {
  const { width, height } = view,
    { time = 0, shakeX = 0, shakeY = 0 } = options;
  const marks = new Map<number, MarkPixel>();
  function put(x: number, y: number, color: number, groundOnly = false) {
    x = Math.round(x) + Math.round(shakeX);
    y = Math.round(y) + Math.round(shakeY);
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const index = x + y * width;
    if (groundOnly && marks.get(index)?.groundOnly === false) return;
    marks.set(index, { index, color, groundOnly });
  }
  for (const p of instances) {
    const { footX: x, footY: y, id, seed, ambience } = p;
    if (p.part === "back" || p.part === "single") {
      const w = p.part === "back" ? 28 : 17;
      let ring = 0;
      if (id === options.targetId) ring = 13;
      else if (id === options.selectedId) ring = 8;
      for (let j = -6; j <= 6; j++)
        for (let i = -w; i <= w; i++) {
          const f = (i / w) ** 2 + (j / 5) ** 2;
          if (ring && Math.abs(f - 0.86) < 0.17)
            put(x + i, y + j, PALETTE[ring]!, true);
          else if (grainAt(i, j, seed) < 0.85 - f)
            put(x + i, y + j, PALETTE[6]!, true);
        }
    }
    if (!ambience || !p.alpha) continue;
    let kinds = ambience.particles;
    if (!kinds.length && ambience.aura) kinds = [ambience.aura];
    for (let i = 0; i < Math.min(10, kinds.length * 5); i++) {
      const kind = kinds[i % kinds.length],
        n = hash(seed + i) / 4294967296,
        a = n * tau + time * 0.67;
      const reach = p.plate.reach * p.growth,
        cy = y - reach * 0.8;
      let u = x + Math.sin(a) * 26,
        v = cy + Math.cos(a) * 20;
      if (kind === "Firefly" || kind === "Butterflies") {
        u += p.bend;
        v += 4 * Math.sin(a * 3);
      } else if (kind === "Sparkle" || kind === "Stardust") {
        if (Math.sin(3 * time + i) < 0.55) continue;
        u = x + Math.cos(n * tau) * 31;
        v = cy + Math.sin(n * tau) * 25;
      } else
        v =
          cy +
          (fract(n + time * 0.18) - 0.5) *
            45 *
            (kind === "FallingPetals" || kind === "Snowflakes" ? 1 : -1);
      const c = kind === "Firefly" ? PALETTE[8]! : p.plate.ramps[20]!;
      put(u, v, c);
      if (i % 4 === 0 && Math.sin(a) > 0.5) {
        put(u + 1, v, c);
        put(u, v + 1, c);
        put(u + 1, v + 1, c);
      }
    }
  }
  if (options.tether) {
    const { x1, y1, x2, y2 } = options.tether,
      len = Math.ceil(Math.hypot(x2 - x1, y2 - y1));
    for (let i = 0; i < len; i++)
      if (i % 7 < 4)
        put(
          x1 + ((x2 - x1) * i) / len,
          y1 + ((y2 - y1) * i) / len,
          PALETTE[13]!,
        );
  }
  for (const effect of options.effects ?? [])
    for (const p of effect.particles) {
      if (p.life <= 0 || grainAt(p.x, p.y, 787) > p.life) continue;
      const color = packRgba(
        (p.color >>> 16) & 255,
        (p.color >>> 8) & 255,
        p.color & 255,
      );
      put(p.x, p.y, color);
      if (p.scale > 0.75) put(p.x + 1, p.y, color);
    }
  return [...marks.values()];
}
