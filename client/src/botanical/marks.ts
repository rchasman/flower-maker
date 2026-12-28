import { appendCritterShadows, appendCritters } from "./critterMarks.ts";
import { appendDebris, type Debris } from "./dyingDebris.ts";
import type { Critter } from "./ecology.ts";
import type { BloodContext } from "./bloodWasm.ts";
import { createBloodStipple, type Field, type HeatGrid } from "./fields.ts";
import type { MergeEffectState } from "../canvas/MergeEffect.ts";
import { getKernels } from "./bloodWasm.ts";
import { PALETTE, packRgba } from "./inks.ts";
import {
  appendBloomBursts,
  appendGrowthMotes,
  appendParticleMarks,
  type BloomBurst,
} from "./particles.ts";
import { ARCHIVAL_LIGHT, markLight, type LightUniform } from "./lighting.ts";
import { appendAuraMarks } from "./auras.ts";
import { NOISE, grainAt } from "./noise.ts";
import type { Instance } from "./placement.ts";
import type { PressView } from "./press.ts";
export interface Plot {
  (x: number, y: number, color: number, groundOnly?: boolean): void;
  heat?: (f: Field, output: HeatGrid) => void;
  stipple?: (f: Field, strength: number) => void;
}
export interface PackedMarks {
  readonly count: number;
  // [pixel index with ground-only bit 31, packed RGBA] per mark.
  readonly words: Uint32Array;
}

export function unpackMarks({ count, words }: PackedMarks) {
  return Array.from({ length: count }, (_, i) => {
    const key = words[i * 2]!;
    return {
      index: key & 0x7fffffff,
      groundOnly: !!(key & 0x80000000),
      color: words[i * 2 + 1]!,
    };
  });
}
export interface MarkOptions {
  critters?: readonly Critter[];
  debris?: readonly Debris[];
  light?: LightUniform;
  selectedId?: string | null;
  targetId?: string | null;
  time?: number;
  shakeX?: number;
  shakeY?: number;
  tether?: { x1: number; y1: number; x2: number; y2: number };
  gustBursts?: readonly BloomBurst[];
  bloomBursts?: readonly BloomBurst[];
  effects?: readonly MergeEffectState[];
}
// Reuse the working planes, but never expose them to callers retaining a frame.
let slots = new Uint32Array(0),
  stamps = new Uint32Array(0),
  frameStamp = 0,
  lastWordsLen = 512;
export function buildMarks(
  view: PressView,
  instances: readonly Instance[],
  options: MarkOptions = {},
): PackedMarks {
  const kernels = getKernels();
  if (kernels.marks) return kernels.marks(view, instances, options);
  return buildMarksReference(view, instances, options);
}
export function buildMarksReference(
  view: PressView,
  instances: readonly Instance[],
  options: MarkOptions = {},
): PackedMarks {
  const { width, height } = view,
    { shakeX = 0, shakeY = 0 } = options;
  const size = width * height,
    dx = Math.round(shakeX),
    dy = Math.round(shakeY);
  if (size > stamps.length) {
    slots = new Uint32Array(size);
    stamps = new Uint32Array(size);
  }
  if (frameStamp === 0xffffffff) {
    stamps.fill(0);
    frameStamp = 0;
  }
  frameStamp++;
  let count = 0;
  let words = new Uint32Array(Math.min(size * 2, Math.max(512, lastWordsLen)));
  function put(x: number, y: number, color: number, groundOnly = false) {
    x = Math.round(x) + dx;
    y = Math.round(y) + dy;
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const index = x + y * width;
    if (stamps[index] !== frameStamp) {
      if (count * 2 === words.length) {
        const next = new Uint32Array(Math.min(size * 2, words.length * 2));
        next.set(words);
        words = next;
      }
      stamps[index] = frameStamp;
      slots[index] = count++ * 2;
    } else if (groundOnly && !(words[slots[index]!]! & 0x80000000)) return;
    const slot = slots[index]!;
    words[slot] = index | (groundOnly ? 0x80000000 : 0);
    words[slot + 1] = color;
  }
  for (const p of instances) {
    if (p.part === "single" || p.part === "vessel")
      contact(p, ringColor(p, options), put);
  }
  const lit: Plot = !options.light?.[0]
    ? put
    : (x, y, color, behind) =>
        put(
          x,
          y,
          markLight(
            color,
            Math.round(x) + dx,
            Math.round(y) + dy,
            options.light,
          ),
          behind,
        );
  appendEffects(
    height,
    instances,
    options,
    put,
    lit,
    (x, y) => stamps[x + dx + (y + dy) * width] === frameStamp,
  );
  const needed = count * 2;
  if (needed > lastWordsLen) lastWordsLen = Math.ceil(needed / 512) * 512;
  else if (needed < lastWordsLen / 2)
    // Keep complete index/color pairs so put() always reaches the growth threshold.
    lastWordsLen = Math.max(512, 2 * Math.floor((lastWordsLen * 0.75) / 2));
  return { count, words: words.subarray(0, needed) };
}
function ringColor(p: Instance, options: MarkOptions) {
  if (p.id === options.targetId) return 13;
  if (p.id === options.selectedId) return 8;
  return 0;
}

function contact(p: Instance, ring: number, put: Plot) {
  const base = p.part === "single" ? 17 : 28;
  const radius = p.baseR ?? 0;
  const shadowRx = Math.max(base, radius + 3),
    shadowRy = Math.max(5, Math.min(10, shadowRx * 0.22));
  const ringRx = Math.max(base, radius + 6),
    ringRy = Math.max(5, Math.min(14, ringRx * 0.26));
  const w = Math.floor(ringRx),
    h = Math.ceil(ringRy);
  for (let j = -h; j <= h; j++)
    for (let i = -w; i <= w; i++) {
      if (ring && Math.abs((i / ringRx) ** 2 + (j / ringRy) ** 2 - 0.86) < 0.17)
        put(p.groundX + i, p.groundY + j, PALETTE[ring]!, true);
      else if (
        grainAt(i, j, p.seed) <
        0.85 - ((i / shadowRx) ** 2 + (j / shadowRy) ** 2)
      )
        put(p.groundX + i, p.groundY + j, PALETTE[6]!, true);
    }
}

function hasEffects(p: Instance) {
  return (
    p.alpha > 0 && p.growth > 0 && p.part !== "back" && p.part !== "vessel"
  );
}

function appendEffects(
  height: number,
  instances: readonly Instance[],
  options: MarkOptions,
  put: Plot,
  lit: Plot,
  occupied: (x: number, y: number) => boolean,
) {
  const { time = 0 } = options;
  if (options.critters) {
    appendCritterShadows(put, options.critters, occupied, height);
    appendCritters(put, lit, options.critters, true);
  }
  for (const p of instances) {
    if (!hasEffects(p)) continue;
    appendAuraMarks(lit, p, time);
  }
  for (const p of instances) {
    if (!hasEffects(p)) continue;
    appendParticleMarks(lit, p, time);
    appendGrowthMotes(lit, p, time);
  }
  if (options.bloomBursts) appendBloomBursts(lit, options.bloomBursts);
  if (options.debris) appendDebris(put, lit, options.debris, time);
  if (options.critters) appendCritters(put, lit, options.critters, false);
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
  // Gusts take every fifth ray, but never displace another mark.
  for (const burst of options.gustBursts ?? []) {
    let ray = 0;
    appendBloomBursts(
      (px, py, ink) => {
        if (ray++ % 5 !== 0) return;
        const x = Math.round(burst.x + (px - burst.x) * 0.5);
        const y = Math.round(burst.y + (py - burst.y) * 0.5);
        if (!occupied(x, y)) lit(x, y, ink);
      },
      [burst],
    );
  }
}

export function createBloodMarks(context: BloodContext): typeof buildMarks {
  const { blood, noise, palette, light, marks } = context,
    mem = blood.memory;
  const slotBuffer = mem.buffer(),
    cfg = mem.alloc(9 * 4),
    stageSize = 4096,
    stage = mem.alloc(stageSize * 4);
  const { stipple, heat } = createBloodStipple(context);
  let capacity = 0;
  return ({ width, height }, instances, rawOptions) => {
    const options: MarkOptions = rawOptions ?? {};
    const n = width * height,
      slots = slotBuffer(n * 4),
      output = marks(n * 8);
    if (n > capacity) {
      mem.u32(slots, n).fill(0);
      capacity = n;
    }
    const dx = Math.round(options.shakeX ?? 0),
      dy = Math.round(options.shakeY ?? 0);
    let count = 0,
      used = 0;
    function flush() {
      if (!used) return;
      count = blood.bk_marks_plot(
        stage,
        used,
        width,
        height,
        slots,
        n,
        output,
        n * 2,
        count,
      );
      used = 0;
    }
    let data = mem.i32(stage, stageSize);
    function plot(flags: number): Plot {
      return (x, y, color, groundOnly) => {
        if (used === stageSize) flush();

        data[used++] = Math.round(x) + dx;
        data[used++] = Math.round(y) + dy;
        data[used++] = color;
        data[used++] = flags | Number(!!groundOnly);
      };
    }
    const ground = plot(0);
    for (const p of instances) {
      // The fixed-size Blood contact kernel still handles single flowers.
      if (p.part === "vessel") {
        contact(p, ringColor(p, options), ground);
        flush();
        continue;
      }
      if (p.part !== "single") continue;
      mem
        .i32(cfg, 9)
        .set([
          p.groundX,
          p.groundY,
          width,
          height,
          dx,
          dy,
          17,
          ringColor(p, options),
          p.seed,
        ]);
      count = blood.bk_marks_contact(
        cfg,
        9,
        noise,
        NOISE.length,
        palette,
        PALETTE.length,
        slots,
        n,
        output,
        n * 2,
        count,
      );
    }
    const lit = plot(2);
    lit.heat = (f, grid) => {
      heat(f, grid);
      data = mem.i32(stage, stageSize);
    };
    lit.stipple = (f, strength) => {
      flush();
      count = stipple(f, strength, width, height, dx, dy, slots, output, count);
      data = mem.i32(stage, stageSize);
    };
    appendEffects(height, instances, options, ground, lit, (x, y) => {
      flush();
      return !!mem.u32(slots, n)[x + dx + (y + dy) * width];
    });
    flush();
    mem.i32(light, 8).set(options.light ?? ARCHIVAL_LIGHT);
    blood.bk_marks_finish(
      light,
      8,
      palette,
      PALETTE.length,
      width,
      slots,
      n,
      output,
      n * 2,
      count,
    );
    return { count, words: mem.u32(output, count * 2).slice() };
  };
}
