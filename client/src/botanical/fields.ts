import type { AuraKind } from "../data/flower-enums.ts";
import { dischargeSlots } from "./auraLight.ts";
import { PALETTE } from "./inks.ts";
import type { Plot } from "./marks.ts";
import { NOISE, grainAt } from "./noise.ts";
import type { Instance } from "./placement.ts";
import { clamp, dna01, fract, ROOT_X, ROOT_Y, smooth, tau } from "./raster.ts";
import type { Silhouette } from "./silhouette.ts";
import { swayOffset } from "./wind.ts";

const AURA_SEED = 0x51a7;
function lattice(x: number, y: number) {
  return NOISE[(x & 63) + 64 * (y & 63)]! / 255;
}
function S(v: number) {
  return smooth(0, 1, v);
}
export function n(x: number, y: number) {
  const i = Math.floor(x),
    j = Math.floor(y),
    u = S(x - i),
    v = S(y - j);
  return (
    (1 - v) * ((1 - u) * lattice(i, j) + u * lattice(i + 1, j)) +
    v * ((1 - u) * lattice(i, j + 1) + u * lattice(i + 1, j + 1))
  );
}
function fbm(x: number, y: number) {
  return (
    (n(x, y) + 0.5 * n(2 * x + 17, 2 * y) + 0.25 * n(4 * x + 41, 4 * y)) / 1.75
  );
}
export type Ramp = readonly [number, number, number, number];
interface Output {
  density: number;
  energy: number;
  ramp: Ramp;
  grain: number;
  hueGrain: number;
}
interface Field {
  kind: AuraKind;
  shape: Silhouette;
  p: Instance;
  R: number;
  T: number;
  ramp: Ramp;
  hues: readonly Ramp[];
  normal: [number, number];
}
export type Primitive = (
  f: Field,
  x: number,
  y: number,
  d: number,
  out: Output,
) => void;
export interface FieldSpec {
  primitive: Primitive;
  cap: number;
  inks: Ramp;
}

export function stipple(put: Plot, f: Field, spec: FieldSpec, strength = 1) {
  const { shape, p, R, ramp, kind } = f,
    { growth, footX, footY, bend, plate } = p;
  const { bounds: b } = plate,
    reach = plate.reach * growth;
  const limit = spec.primitive === plume ? 1.5 * R : R;
  const out: Output = { density: 0, energy: 0, ramp, grain: 0, hueGrain: 0 };
  const cap = Math.min(0.6, spec.cap) * strength;
  const top = Math.ceil(footY + (b.minY - ROOT_Y - limit) * growth);
  const bottom = Math.floor(footY + (b.maxY - ROOT_Y + limit) * growth);
  for (let y = top; y <= bottom; y++) {
    const up = clamp(footY - y, 0, reach),
      origin = footX + swayOffset(bend, reach, up);
    const ly = ROOT_Y + (y - footY) / growth;
    if (kind === "Mist" && (ly < ROOT_Y - R || ly > ROOT_Y + 6)) continue;
    if (kind === "Storm" && ly > b.minY - 4) continue;
    if (kind === "Aurora" && ly > shape.crown.maxY) continue;
    const left = Math.ceil(origin + (b.minX - ROOT_X - limit) * growth),
      right = Math.floor(origin + (b.maxX - ROOT_X + limit) * growth);
    for (let x = left; x <= right; x++) {
      const g = grainAt(x, y, AURA_SEED);
      if (g >= cap) continue;
      const lx = ROOT_X + (x - origin) / growth,
        d = shape.at(lx, ly);
      if (d <= 0 || d >= limit) continue;
      out.grain = g;
      if (f.hues.length) out.hueGrain = grainAt(x, y, 923);
      out.ramp = ramp;
      out.density = 0;
      out.energy = 0;
      spec.primitive(f, lx, ly, d, out);
      const fade = 1 - smooth(0.68, 0.97, d / limit);
      const density = Math.min(cap, out.density * strength * fade);
      if (g >= density) continue;
      const L = out.energy * fade * (1.15 - (0.6 * g) / density);
      let step = 3;
      if (L > 0.9) step = 0;
      else if (L > 0.56) step = 1;
      else if (L > 0.26) step = 2;
      put(x, y, out.ramp[step]!, true);
    }
  }
}

// Trace against the flow. Once travel alone costs more than the best source, stop.
export const plume: Primitive = ({ kind, shape, R, T }, x, y, d, out) => {
  const { crown: c } = shape,
    H = 1.5 * R,
    dir = kind === "Shadow" ? -1 : 1;
  let qx = x,
    travel = 0,
    best = 1,
    source = 0,
    wisp = 0;
  // Curl moves at most 1.025 px sideways per vertical pixel. Even a
  // perfectly aimed trace cannot reach a hotter source than this bound.
  const pool =
    dir < 0 ? Math.exp(-Math.abs(y - ROOT_Y) / 4 - d / (0.55 * R)) : 0;
  const maxSource =
    dir < 0 ? 1 : 0.22 + 0.78 * (1 - smooth(c.maxY, c.maxY + R, y));
  const required = (out.grain - 0.38 * pool) / (0.6 * maxSource);
  if (required > 0) {
    const closest = Math.max(0, d - 2) / (1.6 * H);
    if (required >= 1 - closest) return;
    best = 1 - required;
  }
  while (travel / H < best && travel < H) {
    const qy = y + dir * travel;
    const gap = travel ? shape.at(qx, qy) : d;
    const cost = travel / H + gap / (0.34 * R);
    if (cost < best) {
      best = cost;
      source = 0.22 + 0.78 * (1 - smooth(c.maxY, c.maxY + R, qy));
      wisp = n(qx / 5, qy / 16 + dir * T);
    }
    const v = (qy + dir * T * 15) / 21;
    const curl =
      n(qx / 21, v) +
      0.7 * n(qx / 9 + 17, v * 2) +
      0.35 * n(qx / 4.5 + 41, v * 4) -
      1.025;
    const step = clamp(gap * 0.55, 2.5, 7);
    qx += step * curl;
    travel += step;
  }
  const heat = (1 - best) ** 1.5 * source * (1 - best * S(1.2 - 1.6 * wisp));
  out.energy = 1.35 * heat;
  out.density = 0.6 * heat;
  if (dir < 0) {
    out.density += 0.38 * pool;
    out.energy += 0.4 * pool;
  }
};

function hue(f: Field, out: Output, t: number) {
  const i = Math.floor(t + out.hueGrain);
  return f.hues[((i % f.hues.length) + f.hues.length) % f.hues.length]!;
}
export const veil: Primitive = (f, x, y, d, out) => {
  const { kind, R, T, shape, p } = f,
    c = shape.crown;
  if (kind === "Aurora") {
    const v = (c.maxY - y) / (c.height + 1.3 * R);
    const ribbon = n(
      x / 6 + 2 * n(x / 32, y / 54 + T * 0.2),
      T * 0.32 + y / 110,
    );
    const sides = 1 - smooth(c.halfW, c.halfW + R, Math.abs(x - c.cx));
    out.energy =
      S(v * 6) * (1 - smooth(0.52, 1, v)) * sides * (0.3 + 0.9 * ribbon);
    out.density = 0.45 * ribbon * out.energy;
    out.ramp = hue(f, out, clamp(v * 1.2) * 3);
  } else if (kind === "Storm") {
    const h = (p.plate.bounds.minY - y) / R;
    const billow = fbm(x / 17 + T * 0.28, y / 12);
    out.energy =
      S((h - 0.12) * 6) * S((0.52 + 0.52 * billow - h) * 6) * (0.38 + billow);
    out.density = 0.48 * out.energy;
  } else {
    const frost = kind === "Frost";
    const level = frost ? y - T * 4 : y;
    const strata = fbm(x / 29 - T * 0.43, level / 4.8);
    let strength = S(strata * 1.8 - 0.32) * Math.exp(-d / (0.64 * R));
    if (frost) {
      const rime =
        0.6 * Math.exp(-d / 1.6) * S(1.6 * n(x / 1.7, y / 1.7) - 0.3);
      strength *= 0.45 * S((y - c.minY + 4) / 10);
      out.density = rime + 0.36 * strength;
      out.energy = 2.8 * rime + strength;
    } else {
      strength *= S((y - ROOT_Y + R) / (0.8 * R)) * S((ROOT_Y + 6 - y) / 6);
      out.energy = strength;
      out.density = 0.36 * strength;
    }
  }
};
function moon(f: Field, x: number, y: number) {
  const normal = f.shape.gradient(x, y, f.normal);
  return Math.max(0, -0.6 * normal[0] - 0.8 * normal[1]);
}
const black: Ramp = [PALETTE[6]!, PALETTE[6]!, PALETTE[6]!, PALETTE[6]!];
export const halo: Primitive = (f, x, y, d, out) => {
  const { kind, R, T, shape } = f,
    u = d / R,
    c = shape.crown;
  const dx = x - c.cx,
    dy = y - c.cy,
    len = Math.sqrt(dx * dx + dy * dy) || 1;
  const fall = Math.exp(-u / 0.6);
  out.energy = fall;
  switch (kind) {
    case "Solar": {
      const corona = n((5 * dx) / len + T * 0.2, (5 * dy) / len);
      out.energy = fall * (1 + 0.44 * corona);
      out.density = 0.46 * out.energy;
      break;
    }
    case "Moonlight":
      out.energy =
        fall * moon(f, x, y) * (1.1 + 0.2 * n(x / 22 + T * 0.2, y / 19));
      out.density = 0.5 * out.energy;
      break;
    case "Void": {
      if (u < 0.35) {
        out.ramp = black;
        out.density = 0.6;
        break;
      }
      const fringe = n((8 * dx) / len + u * 6 + T, (8 * dy) / len + u * 5 + T);
      out.energy = S(1.8 * fringe - 0.34) * Math.exp(-(u - 0.35) * 5);
      out.density = 0.55 * out.energy;
      break;
    }
    case "Nebula": {
      const warp = fbm(x / 26, y / 26 + T * 0.2);
      const gas = fbm(x / 16 + warp * 2 + T * 0.16, y / 14 - warp * 2);
      if (warp < 0.5) out.ramp = f.hues[0]!;
      out.energy = fall * S(1.9 * gas - 0.34) * 1.35;
      out.density = 0.4 * out.energy;
      break;
    }
    case "Sparkle":
      out.density = 0.1 * fall;
      break;
    case "Electric":
      out.density = 0.08 * fall;
      break;
  }
};

export const contour: Primitive = (f, x, y, d, out) => {
  const { kind, R, T } = f,
    u = d / R;
  if (kind === "Prismatic") {
    const phi = d / 5 + 0.6 * n(x / 18, y / 18) - 0.1 * T;
    const band = (0.5 + 0.5 * Math.cos(tau * phi)) ** 3;
    out.energy = Math.exp(-u / 0.6);
    out.density = 0.42 * out.energy * band;
    out.ramp = hue(f, out, phi);
  } else if (kind === "Rainbow") {
    out.energy =
      moon(f, x, y) *
      (1 - u * 0.55) *
      (0.95 + 0.15 * n(x / 18, y / 18 + T * 0.2));
    out.density = 0.48 * out.energy;
    out.ramp = hue(f, out, clamp(u * 1.18) * (f.hues.length - 1));
  } else {
    const i = Math.floor(x / 14 + 0.52 * n(x / 13, y / 12)),
      j = Math.floor(y / 14 + 0.5 * n(x / 11 + 21, y / 15));
    const angle = Math.floor(lattice(i, j) * 2.999),
      tone = 0.38 + 0.62 * lattice(i + 27, j);
    let axis = y;
    if (angle) axis = 0.5 * y + (angle === 1 ? 0.866 : -0.866) * x;
    if (fract(axis / 4) >= 0.25) return;
    out.energy = Math.exp(-u / 0.45) * tone;
    out.density = 0.8 * out.energy;
    out.energy *= 1.25 + 0.32 * Math.sin(T + i * 3 + j);
  }
};

// Forward map only the few independent dots and short engraved strokes.
export function onPlate(put: Plot, p: Instance): Plot {
  const { growth, footX, footY, bend, plate } = p,
    reach = plate.reach * growth;
  return (x, y, ink, groundOnly = true) => {
    const up = (ROOT_Y - y) * growth;
    put(
      footX +
        (x - ROOT_X) * growth +
        swayOffset(bend, reach, clamp(up, 0, reach)),
      footY - up,
      ink,
      groundOnly,
    );
  };
}
export function discharge(
  put: Plot,
  shape: Silhouette,
  seed: number,
  T: number,
  mode: "Storm" | "Electric" | "Lightning",
  behind = true,
) {
  const short = mode === "Lightning";
  const slots = dischargeSlots(seed, short ? T * 0.96 : T, mode === "Storm");
  for (const slot of short ? slots.slice(0, 1) : slots) {
    if (!slot.active && !slot.afterglow) continue;
    const { salt } = slot,
      edge = shape.crownEdge[salt % shape.crownEdge.length];
    if (!edge) continue;
    const normal = shape.gradient(edge.x, edge.y);
    let x = edge.x + normal[0] * 2,
      y = edge.y + normal[1] * 2;
    const sign = salt & 1 ? 1 : -1;
    const length = short ? 10 + 6 * dna01(salt, 74) : 18 + 16 * dna01(salt, 74);
    const fading = slot.afterglow;
    for (let j = 0; j * 1.4 < length; j++) {
      const d = shape.at(x, y),
        target = 2 + 3.2 * dna01(salt, Math.floor(j / 3));
      shape.gradient(x, y, normal);
      const nx = normal[0],
        ny = normal[1],
        pull = (target - d) * 0.5;
      const threshold = fading ? (0.46 * (0.32 - slot.age)) / 0.2 : 0.88;
      if (d > 0 && dna01(salt, j + 87) < threshold) {
        put(x, y, PALETTE[fading ? 26 : 12]!, behind);
        if (!fading && j % 3 === 0 && Math.abs(pull) > 0.45)
          put(x + nx, y + ny, PALETTE[j % 2 ? 24 : 26]!, behind);
      }
      x += nx * pull - sign * ny * 1.4;
      y += ny * pull + sign * nx * 1.4;
    }
    if (slot.active && !short)
      for (let k = 0; k < 3; k++) {
        const a = tau * dna01(salt, k + 270);
        put(x + Math.cos(a) * 3, y + Math.sin(a) * 3, PALETTE[24]!, behind);
      }
  }
}
