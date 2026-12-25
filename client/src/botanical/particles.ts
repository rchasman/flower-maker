import { PARTICLE_KINDS, type ParticleKind } from "../data/flower-enums.ts";
import { appendMistMarks, tinted } from "./auras.ts";
import { discharge, onPlate, type Ramp } from "./fields.ts";
import { PALETTE } from "./inks.ts";
import type { Plot } from "./marks.ts";
import type { Instance } from "./placement.ts";
import { clamp, dna01, fract, hash, ROOT_X, ROOT_Y, tau } from "./raster.ts";
import { getSilhouette } from "./silhouette.ts";
import { swayOffset } from "./wind.ts";

type Kind = ParticleKind | "Ash" | "Mist" | "Dew";
const kinds: readonly Kind[] = [...PARTICLE_KINDS, "Ash", "Mist", "Dew"];
interface Motion {
  count: number;
  period: number;
  response: number;
  inks: Ramp;
}
const motions: Record<
  Exclude<Kind, "Lightning" | "Mist" | "FallingPetals">,
  Motion
> = {
  Butterflies: { count: 2, period: 8, response: 0.8, inks: [13, 20, 22, 23] },
  Firefly: { count: 4, period: 3.5, response: 0.8, inks: [12, 13, 8, 11] },
  Embers: { count: 6, period: 2.9, response: 1.3, inks: [13, 14, 17, 19] },
  Snowflakes: { count: 7, period: 11.5, response: 1.4, inks: [12, 24, 25, 26] },
  Bubbles: { count: 3, period: 5, response: 1.2, inks: [12, 24, 25, 7] },
  Sparkle: { count: 5, period: 2.4, response: 1, inks: [12, 13, 14, 15] },
  Stardust: { count: 8, period: 7, response: 0.7, inks: [12, 24, 25, 27] },
  Pollen: { count: 8, period: 4.3, response: 1.5, inks: [13, 14, 15, 19] },
  Spores: { count: 8, period: 8, response: 1.5, inks: [8, 9, 10, 11] },
  Motes: { count: 6, period: 10, response: 0.7, inks: [5, 4, 3, 2] },
  Raindrops: { count: 5, period: 1.65, response: 0.8, inks: [24, 25, 26, 27] },
  Seeds: { count: 5, period: 5.6, response: 1.6, inks: [13, 14, 15, 3] },
  Ash: { count: 6, period: 7, response: 1.4, inks: [5, 4, 3, 2] },
  Dew: { count: 4, period: 6, response: 1, inks: [12, 24, 25, 7] },
};
const gold = PALETTE[13]!,
  green = PALETTE[8]!;
function cross(put: Plot, x: number, y: number, ink: number, behind: boolean) {
  put(x - 1, y, ink, behind);
  put(x + 1, y, ink, behind);
  put(x, y - 1, ink, behind);
  put(x, y + 1, ink, behind);
}
export function appendParticleMarks(put: Plot, p: Instance, time: number) {
  const { ambience, plate, growth } = p;
  if (!ambience?.particles.length) return;
  const shape = getSilhouette(plate),
    { crown: c, crownEdge } = shape,
    b = plate.bounds;
  let emitted = 0;
  for (const [slot, name] of ambience.particles.entries()) {
    const kind = kinds.find(k => k === name);
    if (!kind) continue;
    const seed = hash(p.seed + slot * 113);
    const tint = ambience.particleColors[slot] ?? plate.ramps[8]!;
    if (kind === "Mist") {
      appendMistMarks(put, p, time, tint);
      emitted++;
    } else if (kind === "Lightning") {
      discharge(onPlate(put, p), shape, seed, time, kind, emitted % 2 === 1);
      emitted++;
    } else {
      const motion =
        kind === "FallingPetals"
          ? { count: 3, period: 6, response: 1.2 }
          : motions[kind];
      const ramp =
        kind === "FallingPetals"
          ? plate.ramps.subarray(8, 12)
          : tinted(motions[kind].inks, tint);
      let count = motion.count;
      if (kind === "Butterflies" && seed % 2) count = 1;
      for (let i = 0; i < count && emitted < 14; i++) {
        const behind = emitted++ % 2 === 1;
        const id = hash(seed + i),
          period = motion.period * (0.8 + 0.4 * dna01(id, 23));
        const phase = time / period + dna01(id, 41),
          life = fract(phase);
        const cycle = hash(id ^ Math.imul(Math.floor(phase), 2654435761));
        const random = dna01(cycle, 7),
          side = cycle & 1 ? 1 : -1;
        const edge = crownEdge[cycle % crownEdge.length];
        if (!edge) continue;
        const age = life * period,
          angle = tau * (random + life),
          wave = Math.sin(angle * 2);
        const fade = clamp(Math.min(life / 0.12, (1 - life) / 0.2));
        if (fade < 0.08) continue;
        let energy = fade,
          lx = edge.x,
          ly = edge.y;
        const span = b.maxX - b.minX + 24;
        const drift = b.minX - 12 + random * span;
        switch (kind) {
          case "Butterflies":
            lx = c.cx + (c.halfW + 12) * Math.cos(angle);
            ly = c.minY + 12 * wave + 3 * Math.sin(age * 4);
            break;
          case "Firefly": {
            const pulse = Math.abs(age - period / 2);
            if (pulse >= 0.25) continue;
            energy = 1 - pulse * 4;
            lx = c.cx + (c.halfW + 15) * Math.cos(angle * 0.55);
            ly = c.cy + wave * 18;
            break;
          }
          case "FallingPetals": {
            const fall = clamp(life / 0.85);
            lx += fall * (side * 14 + 9 * Math.sin(fall * 11 + random * tau));
            ly += (ROOT_Y - ly) * fall;
            break;
          }
          case "Embers":
            lx += life * (side * 12 + wave * 5);
            ly -= life * (28 + 23 * random);
            energy *= 1 - life;
            break;
          case "Snowflakes":
          case "Ash":
            lx = drift + wave * 6;
            ly = b.minY - 24 + life * (ROOT_Y - b.minY + 24);
            break;
          case "Bubbles":
            lx = drift + wave * 3;
            ly = ROOT_Y - life * (ROOT_Y - b.minY + 9);
            break;
          case "Sparkle":
          case "Dew": {
            const [nx, ny] = shape.gradient(lx, ly);
            lx += nx * 2;
            ly += ny * 2;
            if (kind === "Dew")
              ly += (ROOT_Y - ly) * clamp((life - 0.6) / 0.4) ** 2;
            else energy *= Math.sin(Math.PI * life);
            break;
          }
          case "Stardust":
            lx = c.cx + (c.halfW + 14) * Math.cos(angle);
            ly = c.cy + (c.height / 2 + 12) * Math.sin(angle);
            break;
          case "Pollen":
            lx +=
              life *
              ((clamp(p.bend / 3, -1, 1) + side * 0.24) * (10 + random * 21) +
                wave * 4);
            ly -= life * (7 + random * 14) + Math.sin(life * 5) * 3;
            break;
          case "Spores":
            lx = drift + wave * 4;
            ly = ROOT_Y - life * (35 + random * 22);
            break;
          case "Motes":
            lx = drift + wave * 3;
            ly = ROOT_Y - 8 - life * (ROOT_Y - b.minY);
            break;
          case "Raindrops":
            lx = drift - life * 13;
            ly = b.minY - 18 + clamp(life / 0.9) * (ROOT_Y - b.minY + 18);
            break;
          case "Seeds":
            lx += life * (side * 19 + wave * 4);
            ly += (ROOT_Y - ly) * life - 15 * Math.sin(life * Math.PI);
            break;
        }
        const heightFrac = clamp((ROOT_Y - ly) / Math.max(1, plate.reach));
        const x =
          p.footX +
          (lx - ROOT_X) * growth +
          p.bend * heightFrac * motion.response;
        const y = p.footY + (ly - ROOT_Y) * growth;
        const step = Math.min(3, Math.floor((1 - energy) * 4)),
          ink = ramp[step]!,
          dim = ramp[Math.min(3, step + 1)]!;
        const dot = (dx: number, dy: number, color = ink) =>
          put(x + dx, y + dy, color, behind);
        if (kind === "Bubbles") {
          if (life > 0.87) {
            dot(-2, -1);
            dot(0, -2);
            dot(2, 0);
          } else {
            const size = life > 0.46 ? 2 : 1;
            dot(-1, 0);
            dot(0, -1);
            dot(1, -1, dim);
            dot(size, 1, dim);
            dot(0, size, dim);
          }
          continue;
        }
        if (kind === "Raindrops" && life > 0.9) {
          dot(-1, 0);
          dot(1, -1);
          continue;
        }
        dot(0, 0);
        if (kind === "Butterflies") {
          const wing = 1 + Math.abs(2 - (Math.floor(age * 10) % 4));
          for (const s of [-1, 1]) {
            dot(s, 0, dim);
            dot(wing * s, -1);
            if (wing === 3) dot(s * 2, -1);
          }
        } else if (kind === "Firefly") {
          dot(-2, 1, dim);
          dot(1, -2, dim);
          if (energy > 0.75) dot(2, 1, dim);
        } else if (kind === "FallingPetals") {
          dot(-1, 0, dim);
          dot(1, Math.round(wave));
        } else if (kind === "Raindrops") {
          dot(0, -1, dim);
          if (random > 0.4) dot(1, -2, dim);
        } else if (kind === "Seeds") dot(side, -1, dim);
        else if (
          (kind === "Sparkle" && energy > 0.99) ||
          (kind === "Snowflakes" && i < 2)
        )
          cross(put, x, y, dim, behind);
      }
    }
    if (emitted >= 14) break;
  }
}
export function appendGrowthMotes(put: Plot, p: Instance, time: number) {
  if (p.onto === undefined || p.onto >= 0.99) return;
  const reach = p.plate.reach * p.growth;
  for (let i = 0; i < 8; i++) {
    const f = fract(time * 0.42 + i / 8 + dna01(p.seed, 12));
    const x =
      p.footX +
      swayOffset(p.bend, reach, f * reach) +
      Math.sin(f * 8 + i * 2.4) * 6;
    put(x, p.footY - reach * f, i % 3 ? green : gold, i % 2 === 1);
  }
}
export interface BloomBurst {
  x: number;
  y: number;
  age: number;
  color: number;
  seed: number;
}
export function appendBloomBursts(put: Plot, bursts: readonly BloomBurst[]) {
  for (const { x, y, age, color, seed } of bursts) {
    if (age < 0 || age >= 0.9) continue;
    const f = age / 0.9;
    for (let i = 0; i < 22; i++) {
      const n = dna01(seed, i);
      if (f > 0.65 + 0.35 * n) continue;
      const a = tau * (i / 22 + dna01(seed, 34)),
        d = 4 + (24 + 18 * n) * f * (2 - f);
      put(
        x + d * Math.cos(a),
        y + d * Math.sin(a) + f * f * 8,
        i % 2 ? gold : color,
      );
    }
  }
}
