import { PALETTE } from "./inks.ts";
import type { Plot } from "./marks.ts";
import { grainAt } from "./noise.ts";
import type { Instance } from "./placement.ts";
import { dna01, fract, ROOT_X, ROOT_Y, tau } from "./raster.ts";
import { swayOffset } from "./wind.ts";

const gold = PALETTE[13]!,
  green = PALETTE[8]!,
  white = PALETTE[12]!,
  silver = PALETTE[24]!;

function star(put: Plot, x: number, y: number, ink: number, size: number) {
  for (let k = 1; k <= size; k++) {
    put(x + k, y, ink);
    put(x - k, y, ink);
    put(x, y + k, ink);
    put(x, y - k, ink);
  }
  put(x, y, size ? white : ink);
}

// Find a droplet's attachment point on the outer edge of an occupied plate row.
function edge(p: Instance, height: number, side: number) {
  const { plate, growth } = p;
  const up = Math.round(height * plate.reach),
    row = (ROOT_Y - up) * plate.width;
  let col = side > 0 ? plate.bounds.maxX : plate.bounds.minX;
  while (
    col >= plate.bounds.minX &&
    col <= plate.bounds.maxX &&
    !plate.texels[row + col]
  )
    col -= side;
  if (col < plate.bounds.minX || col > plate.bounds.maxX) col = ROOT_X;
  return (
    p.footX +
    (col - ROOT_X) * growth +
    swayOffset(p.bend, plate.reach * growth, up * growth)
  );
}

export function drawParticles(p: Instance, time: number, put: Plot) {
  const { ambience, seed, bend, footX, footY, plate } = p;
  const reach = plate.reach * p.growth,
    cx = footX + bend,
    cy = footY - reach * 0.78;
  if (p.onto !== undefined && p.onto < 0.99) {
    for (let i = 0; i < 8; i++) {
      const f = fract(time * 0.42 + i / 8 + dna01(seed, 12));
      const x =
        footX +
        swayOffset(bend, reach, f * reach) +
        Math.sin(f * 8 + i * 2.4) * 6;
      put(x, footY - reach * f, i % 3 ? green : gold);
    }
  }
  if (!ambience) return;
  for (const [slot, kind] of ambience.particles.entries()) {
    const tint = ambience.particleColors[slot],
      salt = seed + slot * 113;
    const offset = dna01(salt, 27);
    let count = 6;
    if (kind === "Butterflies") count = 3;
    if (kind === "Pollen" || kind === "Spores") count = 12;
    for (let i = 0; i < count; i++) {
      const n = dna01(salt, i),
        side = i % 2 ? 1 : -1;
      const a = (offset + i / count) * tau,
        wave = Math.sin(time * 2 + a);
      const f = fract(offset + i / count + time * 0.21);
      const drift = (n - 0.5) * 50 + bend * f * 1.4;
      switch (kind) {
        case "Butterflies": {
          const angle = a + time * 0.94;
          const x = cx + Math.sin(angle) * (26 + 10 * n),
            y = cy + Math.sin(2 * angle) * 13 - 11 + 4 * wave;
          const flap = Math.sin(time * 12 + i);
          for (const s of [-1, 1]) {
            put(x + s, y, tint ?? plate.ramps[8]!);
            put(x + s, y + 1, plate.ramps[10]!);
            if (flap > -0.4) {
              put(x + 2 * s, y, tint ?? plate.ramps[9]!);
              put(x + 2 * s, y - 1, flap > 0.4 ? gold : white);
            }
          }
          put(x, y, PALETTE[2]!);
          put(x, y - 1, gold);
          break;
        }
        case "Firefly": {
          const b = a + time * 0.6,
            x = cx + Math.cos(b) * (22 + 14 * n),
            y = cy + Math.sin(b * 2) * 18 + wave * 3;
          const pulse = Math.sin(time * 4 + a) > 0;
          put(x, y, tint ?? green);
          put(x + 1, y, pulse ? gold : green);
          put(x, y + 1, green);
          put(x + 1, y + 1, pulse ? white : (tint ?? green));
          put(x + 3 * Math.sin(b), y - 3 * Math.cos(2 * b), PALETTE[9]!);
          break;
        }
        case "FallingPetals": {
          const x = cx + drift + wave * 7,
            y = cy - 9 + f * (footY - cy + 8);
          const flip = wave > 0 ? 1 : -1;
          put(x - 1, y, plate.ramps[8]!);
          put(x, y, plate.ramps[9]!);
          put(x + 1, y + flip, plate.ramps[10]!);
          put(x, y + flip, plate.ramps[9]!);
          break;
        }
        case "Embers": {
          const x = cx + drift * 0.8 + wave * 4,
            y = cy + 12 - f * 51;
          let ink = PALETTE[17]!;
          if (f > 0.74) ink = PALETTE[18]!;
          else if (f > 0.26) ink = gold;
          put(x, y, ink);
          if (f < 0.7) put(x, y + 1, tint ?? PALETTE[14]!);
          if (wave > 0.4 && f < 0.44) put(x + side, y + 1, gold);
          break;
        }
        case "Snowflakes": {
          const x = cx + drift + wave * 6,
            y = cy - 35 + f * 70;
          star(put, x, y, tint ?? silver, 1);
          break;
        }
        case "Lightning": {
          const tick = Math.floor(time * 9);
          if (i !== tick % count) break;
          const h = 0.45 + 0.43 * dna01(salt, tick),
            x = edge(p, h, side),
            y = footY - reach * h;
          for (let j = 0; j < 5 + Math.floor(3 * n); j++) {
            const k = Math.floor(j / 3) + (j % 3);
            put(x + j * side, y - k, j % 2 ? (tint ?? silver) : white);
            if (j % 3 === 2) put(x + j * side, y - k + 1, PALETTE[25]!);
          }
          break;
        }
        case "Bubbles": {
          const x = cx + drift + 3 * wave,
            y = cy + 22 - f * 57;
          for (const j of [1, 2]) {
            put(x + j, y, tint ?? silver);
            put(x + j, y + 3, PALETTE[25]!);
            put(x, y + j, tint ?? silver);
            put(x + 3, y + j, tint ?? silver);
          }
          put(x + 1, y, white);
          break;
        }
        case "Sparkle":
        case "Stardust": {
          const dust = kind === "Stardust",
            r = (dust ? 31 : 21) + n * 9;
          const b = a + time * (dust ? -0.28 : 0.42);
          const size = wave > 0 ? 1 + Number(dust) : 0;
          star(
            put,
            cx + Math.cos(b) * r,
            cy + Math.sin(b) * r * 0.78,
            tint ?? gold,
            size,
          );
          break;
        }
        case "Pollen":
          put(
            cx + f * (Math.cos(a) * 23 + bend * 2),
            cy + f * (Math.sin(a) * 18 - 11) + 5 * f * f,
            tint ?? plate.ramps[20]!,
          );
          break;
        case "Spores": {
          const u = fract(
            time * 0.36 + offset + Math.floor(i / 4) / 3 + n * 0.09,
          );
          const x = cx + (n - 0.5) * (14 + 40 * u) + bend * u + 3 * wave,
            y = cy + 9 - u * 46;
          put(x, y, tint ?? green);
          if (u < 0.5) put(x, y + 1, i % 2 ? green : gold);
          break;
        }
        case "Motes":
          put(cx + drift + wave * 2, cy + 26 - f * 44, tint ?? gold);
          if (wave > 0.7)
            put(cx + drift + wave * 2 + 1, cy + 26 - f * 44, white);
          break;
        case "Seeds": {
          const x = cx + drift + f * side * 12,
            y = cy + f * 39 - 14 * Math.sin(f * Math.PI);
          put(x, y, tint ?? PALETTE[15]!);
          put(x + side, y - 1, gold);
          for (let j = 0; j < 3; j++) put(x + side * j, y - 2, white);
          break;
        }
        case "Mist": {
          const x = cx + (f - 0.5) * 59,
            y = cy + (n - 0.4) * 36 + wave * 2;
          for (let j = 0; j < 5; j++)
            if (j < 3 || grainAt(i, j, salt) < 0.6)
              put(x + j, y, tint ?? silver);
          break;
        }
        case "Ash": {
          const x = cx + drift + wave * 4,
            y = cy - 26 + f * 58;
          put(x, y, tint ?? PALETTE[5]!);
          put(x + side, y + Math.round(wave), PALETTE[3]!);
          break;
        }
        case "Dew":
        case "Raindrops": {
          const dew = kind === "Dew",
            h = 0.34 + n * 0.55;
          const x = edge(p, h, side);
          const fall = dew ? Math.max(0, (f - 0.48) / 0.52) ** 2 : f;
          const y = footY - (1 - fall) * reach * h;
          put(x, y, tint ?? silver);
          if (!dew || f > 0.21) put(x, y - 1, white);
          if (!dew) put(x, y - 2, PALETTE[25]!);
          break;
        }
      }
    }
  }
}

export interface BloomBurst {
  x: number;
  y: number;
  /** Seconds since the crown opened. */
  age: number;
  color: number;
  seed: number;
}
export function drawBurst({ x, y, age, color, seed }: BloomBurst, put: Plot) {
  if (age < 0 || age >= 0.9) return;
  const f = age / 0.9;
  for (let i = 0; i < 22; i++) {
    const n = dna01(seed, i);
    if (f > 0.65 + 0.35 * n) continue;
    const a = tau * (i / 22 + dna01(seed, 34)),
      d = 4 + (24 + 18 * n) * f * (2 - f);
    const size = Number(Math.sin(a * 5 + f * 15) > 0.5 && f < 0.8);
    star(
      put,
      x + d * Math.cos(a),
      y + d * Math.sin(a) + f * f * 8,
      i % 2 ? gold : color,
      size,
    );
  }
}
