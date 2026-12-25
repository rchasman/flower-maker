import type { MergeEffectState } from "../canvas/MergeEffect.ts";
import { PALETTE, packRgba } from "./inks.ts";
import {
  appendBloomBursts,
  appendGrowthMotes,
  appendParticleMarks,
  type BloomBurst,
} from "./particles.ts";
import { markLight, type LightUniform } from "./lighting.ts";
import { appendAuraMarks } from "./auras.ts";
import { grainAt } from "./noise.ts";
import type { Instance } from "./placement.ts";
import type { PressView } from "./press.ts";
export type Plot = (
  x: number,
  y: number,
  color: number,
  groundOnly?: boolean,
) => void;
export interface MarkPixel {
  index: number;
  color: number;
  groundOnly: boolean;
}
export interface MarkOptions {
  light?: LightUniform;
  selectedId?: string | null;
  targetId?: string | null;
  time?: number;
  shakeX?: number;
  shakeY?: number;
  tether?: { x1: number; y1: number; x2: number; y2: number };
  bloomBursts?: readonly BloomBurst[];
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
    const { footX: x, footY: y, id, seed } = p;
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
  }
  // Deposit every shadow first. A later plant must not erase earlier stipple.
  const plants = instances.filter(
    p =>
      p.alpha > 0 && p.growth > 0 && p.part !== "back" && p.part !== "vessel",
  );
  const lit: Plot = (x, y, color, behind) =>
    put(
      x,
      y,
      markLight(
        color,
        Math.round(x) + Math.round(shakeX),
        Math.round(y) + Math.round(shakeY),
        options.light,
      ),
      behind,
    );
  for (const p of plants) appendAuraMarks(lit, p, time);
  for (const p of plants) {
    appendParticleMarks(lit, p, time);
    appendGrowthMotes(lit, p, time);
  }
  if (options.bloomBursts) appendBloomBursts(lit, options.bloomBursts);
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
