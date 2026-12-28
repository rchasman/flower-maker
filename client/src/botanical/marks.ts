import { appendCritterShadows, appendCritters } from "./critterMarks.ts";
import { appendDebris, type Debris } from "./dyingDebris.ts";
import type { Critter } from "./ecology.ts";
import type { BloodContext } from "./bloodWasm.ts";
import { createBloodStipple, type Field, type FieldSpec } from "./fields.ts";
import type { MergeEffectState } from "../canvas/MergeEffect.ts";
import { getKernels } from "./bloodWasm.ts";
import { PALETTE, packRgba } from "./inks.ts";
import {
  appendBloomBursts,
  appendGrowthMotes,
  appendParticleMarks,
  type BloomBurst,
} from "./particles.ts";
import { ARCHIVAL_LIGHT, type LightUniform } from "./lighting.ts";
import { appendAuraMarks } from "./auras.ts";
import { NOISE, grainAt } from "./noise.ts";
import { dna01 } from "./raster.ts";
import type { Instance } from "./placement.ts";
import type { GpuAuraJob, PressView } from "./press.ts";
import { MARK_GROUND, MARK_YIELD_AURA } from "./pressConstants.ts";

export interface Plot {
  (x: number, y: number, color: number, groundOnly?: boolean): void;
  gpuAura?: (f: Field, strength: number) => void;
  stipple?: (f: Field, strength: number, spec: FieldSpec) => void;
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
      index: key & ~(MARK_GROUND | MARK_YIELD_AURA),
      groundOnly: (key & MARK_GROUND) !== 0,
      color: words[i * 2 + 1]!,
    };
  });
}
const gpuSplit = Symbol("GPU mark layers");
interface Layers {
  preMarks?: PackedMarks;
  auras: GpuAuraJob[];
}
export interface MarkOptions {
  [gpuSplit]?: Layers;
  critters?: readonly Critter[];
  uprooted?: { x: number; y: number; seed: number; sway?: number };
  soilBursts?: readonly {
    x: number;
    y: number;
    seed: number;
    age: number;
    intensity?: number;
  }[];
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
export function buildMarks(
  view: PressView,
  instances: readonly Instance[],
  options: MarkOptions = {},
): PackedMarks {
  const marks = getKernels().marks;
  if (!marks) throw new Error("Blood botanical kernels not initialized");
  return marks(view, instances, options);
}
export function buildGpuMarks(
  view: PressView,
  instances: readonly Instance[],
  options: MarkOptions = {},
) {
  const layers: Layers = { auras: [] };
  const postMarks = buildMarks(view, instances, {
    ...options,
    [gpuSplit]: layers,
  });
  if (!layers.preMarks) throw new Error("Blood GPU marks not initialized");
  return { preMarks: layers.preMarks, postMarks, auras: layers.auras };
}
export function ringColor(p: Instance, options: MarkOptions) {
  if (p.id === options.targetId) return 13;
  if (p.id === options.selectedId) return 8;
  return 0;
}

function hasEffects(p: Instance) {
  return (
    p.alpha > 0 && p.growth > 0 && p.part !== "back" && p.part !== "vessel"
  );
}

function appendUprootRoots(
  lit: Plot,
  { x, y, seed, sway = 0 }: NonNullable<MarkOptions["uprooted"]>,
) {
  const depth = 14 + Math.round(dna01(seed, 1) * 4);
  const lean = dna01(seed, 2) * 4 - 2;
  const count = 4 + Math.round(dna01(seed, 3) * 2);
  const crumbs = 3 + Math.round(dna01(seed, 4) * 2);
  // Trace half-pixel steps so even the steep shoulders stay connected.
  for (let i = 0; i <= count; i++) {
    const salt = 10 + i * 5;
    const side = i % 2 ? -1 : 1;
    const fork = i ? 2 + Math.floor(dna01(seed, salt) * 4) : 0;
    const end = i ? 9 + Math.round(6 * dna01(seed, salt + 1)) : depth;
    const spread = i ? side * (9 - i + dna01(seed, salt + 2) * 2) : 0;
    const curl = 2 * dna01(seed, salt + 3) - 1;
    const crumb =
      fork + Math.round((end - fork) * (0.35 + 0.5 * dna01(seed, salt + 4)));
    for (let row = fork; row <= end; row += 0.5) {
      const t = (row - fork) / (end - fork);
      const h = row / depth;
      const px =
        x +
        lean * h +
        sway * h * h +
        spread * t * (2 - t) +
        curl * Math.sin(6 * t);
      if (!i && t < 0.65) lit(px - 1, y + row, PALETTE[3]!);
      lit(px, y + row, PALETTE[4 + Number((row + i) % 4 < 1)]!);
      if (i < crumbs && row === crumb) lit(px + side, y + row, PALETTE[2]!);
    }
  }
  for (let dx = -4; dx <= 4; dx++) {
    const bottom = Math.round(4 - Math.abs(dx) * 0.7 + dna01(seed, 51 + dx));
    for (let dy = 1; dy <= bottom; dy++) {
      const shade =
        dy === bottom ? 2 : 3 + Number(dna01(seed, 80 + dx * 5 + dy) > 0.6);
      lit(x + dx, y + dy, PALETTE[shade]!);
    }
  }
}

function appendSoilBursts(
  put: Plot,
  lit: Plot,
  bursts: NonNullable<MarkOptions["soilBursts"]>,
) {
  for (const { x, y, seed, age, intensity = 1 } of bursts) {
    if (age < 0 || age >= 0.48 || intensity <= 0) continue;
    const count = Math.round((10 + 6 * dna01(seed, 100)) * intensity);
    const t = age / Math.sqrt(intensity);
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? -1 : 1;
      const flight = 0.23 + 0.25 * dna01(seed, 101 + i);
      if (t >= flight) continue;
      const vx = side * (12 + 48 * dna01(seed, 121 + i));
      const px = x + side * 2 + vx * t * intensity;
      // Gravity of 500 px/s², with launch velocity chosen to land at flight.
      const py = y - 250 * t * (flight - t) * intensity;
      lit(px, py, PALETTE[2 + (i % 3)]!);
      if (i % 3 === 0 && intensity > 0.5) {
        put(px, py + 1, PALETTE[1]!);
        lit(px + side, py, PALETTE[3]!);
      }
    }
  }
}

export function appendEffects(
  height: number,
  instances: readonly Instance[],
  options: MarkOptions,
  put: Plot,
  lit: Plot,
  occupied: (x: number, y: number) => boolean,
  layers?: { afterRear(): void; beforeGusts(): void },
) {
  const { time = 0 } = options;
  if (options.critters) {
    appendCritterShadows(put, options.critters, occupied, height);
    appendCritters(put, lit, options.critters, true);
  }
  layers?.afterRear();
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
  if (options.soilBursts) appendSoilBursts(put, lit, options.soilBursts);
  if (options.uprooted) appendUprootRoots(lit, options.uprooted);
  layers?.beforeGusts();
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
    cfg = mem.alloc(8 * 4),
    radii = mem.alloc(4 * 8),
    stageSize = 4096,
    stage = mem.alloc(stageSize * 4);
  const stipple = createBloodStipple(context);
  let capacity = 0;
  return ({ width, height }, instances, rawOptions) => {
    const options: MarkOptions = rawOptions ?? {};
    const n = width * height,
      slots = slotBuffer(n * 4);
    if (n > capacity) {
      mem.u32(slots, n).fill(0);
      capacity = n;
    }
    const output = marks(n * 8);
    try {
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
        if (p.part !== "single" && p.part !== "vessel") continue;
        const base = p.part === "single" ? 17 : 28,
          radius = p.baseR ?? 0;
        const shadowRx = Math.max(base, radius + 3),
          shadowRy = Math.max(5, Math.min(10, shadowRx * 0.22));
        const ringRx = Math.max(base, radius + 6),
          ringRy = Math.max(5, Math.min(14, ringRx * 0.26));
        mem
          .i32(cfg, 8)
          .set([
            p.groundX,
            p.groundY,
            width,
            height,
            dx,
            dy,
            ringColor(p, options),
            p.seed,
          ]);
        mem.f64(radii, 4).set([shadowRx, shadowRy, ringRx, ringRy]);
        count = blood.bk_marks_contact(
          cfg,
          8,
          radii,
          4,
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
      const layers = options[gpuSplit];
      let gustStart = Infinity;
      function finish() {
        flush();
        mem.i32(light, 8).set(options.light ?? ARCHIVAL_LIGHT);
        blood.bk_marks_finish(light, 8, width, slots, n, output, n * 2, count);
        const packed = { count, words: mem.u32(output, count * 2).slice() };
        count = 0;
        return packed;
      }
      const field = (f: Field, strength: number) => {
        flush();
        count = stipple(
          f,
          strength,
          width,
          height,
          dx,
          dy,
          slots,
          output,
          count,
          layers?.auras,
        );
        data = mem.i32(stage, stageSize);
      };
      if (layers) lit.gpuAura = field;
      else lit.stipple = field;
      appendEffects(
        height,
        instances,
        options,
        ground,
        lit,
        (x, y) => {
          flush();
          return !!mem.u32(slots, n)[x + dx + (y + dy) * width];
        },
        layers && {
          afterRear() {
            layers.preMarks = finish();
          },
          beforeGusts() {
            flush();
            gustStart = count;
          },
        },
      );
      const packed = finish();
      // Gusts only append to empty slots. Reuse the transient lighting bit
      // after Blood has finished lighting to yield to earlier GPU layers.
      for (let i = gustStart; i < packed.count; i++)
        packed.words[2 * i]! |= MARK_YIELD_AURA;
      return packed;
    } catch (err) {
      mem.u32(slots, n).fill(0);
      throw err;
    }
  };
}
