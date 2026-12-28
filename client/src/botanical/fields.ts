import type { BloodContext } from "./bloodWasm.ts";
import { AURA_KINDS, type AuraKind } from "../data/flower-enums.ts";
import { dischargeSlots } from "./auraLight.ts";
import { PALETTE } from "./inks.ts";
import type { Plot } from "./marks.ts";
import { NOISE, grainAt } from "./noise.ts";
import type { Instance } from "./placement.ts";
import { clamp, dna01, fract, ROOT_X, ROOT_Y, smooth, tau } from "./raster.ts";
import { DIST_SIZE, type Silhouette } from "./silhouette.ts";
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
  detail: number;
  fall: number;
  hueGrain: number;
}
export interface Field {
  kind: AuraKind;
  shape: Silhouette;
  p: Instance;
  R: number;
  T: number;
  ramp: Ramp;
  hues: readonly Ramp[];
  normal: [number, number];
  grid?: HeatGrid;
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

export interface HeatGrid {
  left: number;
  top: number;
  width: number;
  height: number;
  bucket: number;
  speed: number;
  heat: Float32Array;
  source: Float32Array;
  wisp: Float32Array;
  gap: Float32Array;
}
interface Pose {
  x: number;
  y: number;
  growth: number;
  rows: {
    origin: number;
    y: number;
    ly: number;
    data: Float64Array;
    end: number;
  }[];
}
interface Samples {
  last?: { footX: number; footY: number; growth: number; bend: number };
  R: number;
  poses: Pose[];
  grid?: HeatGrid;
}
// Plates can be shared by multiple plants. Bound the number of poses held by a live plate.
const samples = new WeakMap<Instance["plate"], Map<string, Samples>>();
function plantSamples({ p, kind, R }: Field, strength: number) {
  let plants = samples.get(p.plate);
  if (!plants) {
    plants = new Map();
    samples.set(p.plate, plants);
  }
  const key = `${kind}:${p.seed}:${strength}`;
  let entry = plants.get(key);
  if (!entry || entry.R !== R) {
    if (!entry && plants.size >= 32) plants.delete(plants.keys().next().value!);
    entry = { R, poses: [] };
    plants.set(key, entry);
  }
  return entry;
}

// Conservative density ceilings reject dots that cannot survive even at peak energy.
function ceiling(
  kind: AuraKind,
  d: number,
  R: number,
  y: number,
  crownY: number,
  detail: number,
) {
  const u = d / R;
  switch (kind) {
    case "Shadow":
    case "Flame":
    case "Ethereal": {
      const source =
        kind === "Shadow" ? 1 : 1 - 0.78 * smooth(crownY, crownY + R, y - 2);
      const pool = kind === "Shadow" ? 0.38 * detail : 0;
      return pool + 0.6 * source * (1 - Math.max(0, d - 5) / (2.4 * R)) ** 1.5;
    }
    case "Mist":
      return (
        0.36 *
        Math.exp(-u / 0.64) *
        S((y - ROOT_Y + R) / (0.8 * R)) *
        S((ROOT_Y + 6 - y) / 6)
      );
    case "Aurora":
      return 0.54 * detail;
    case "Frost":
      return detail + 0.162 * Math.exp(-u / 0.64);
    case "Nebula":
      return 0.54 * Math.exp(-u / 0.6);
    case "Solar":
      return 0.663 * Math.exp(-u / 0.6);
    case "Moonlight":
      return 0.65 * detail * Math.exp(-u / 0.6);
    case "Rainbow":
      return 0.528 * detail * (1 - u * 0.55);
    case "Prismatic":
      return 0.42 * Math.exp(-u / 0.6);
    case "Crystal":
      return 0.8 * Math.exp(-u / 0.45);
    case "Void":
      return u < 0.35 ? 0.6 : 0.55 * Math.exp(-(u - 0.35) * 5);
    case "Sparkle":
      return 0.1 * Math.exp(-u / 0.6);
    case "Electric":
      return 0.08 * Math.exp(-u / 0.6);
    default:
      return 1;
  }
}
// Static detail is sampled at full resolution, even when the plume grid is coarse.
function detailAt(f: Field, x: number, y: number, d: number) {
  switch (f.kind) {
    case "Moonlight":
    case "Rainbow":
      return moon(f, x, y);
    case "Shadow":
      return Math.exp(-Math.abs(y - ROOT_Y) / 4 - d / (0.55 * f.R));
    case "Aurora": {
      const c = f.shape.crown,
        v = (c.maxY - y) / (c.height + 1.3 * f.R);
      const sides = 1 - smooth(c.halfW, c.halfW + f.R, Math.abs(x - c.cx));
      return S(v * 6) * (1 - smooth(0.52, 1, v)) * sides;
    }
    case "Frost":
      return 0.6 * Math.exp(-d / 1.6) * S(1.6 * n(x / 1.7, y / 1.7) - 0.3);
    case "Prismatic":
      return d / 5 + 0.6 * n(x / 18, y / 18);
    default:
      return 0;
  }
}
// Per candidate: screen x, plate x, distance, grain, fade, hue grain, detail, falloff.
const STRIDE = 8;
let scratch = new Float64Array(0);
export function stipple(put: Plot, f: Field, spec: FieldSpec, strength = 1) {
  const { shape, p, R, ramp, kind } = f,
    { growth, footX, footY, bend, plate } = p;
  const { bounds: b } = plate,
    reach = plate.reach * growth;
  const cache = plantSamples(f, strength);
  // A full native scan wins for a new or moving pose. On stationary rows the
  // existing sparse candidate cache avoids scanning thousands of empty pixels.
  if (put.stipple) {
    const last = cache.last;
    if (!last) cache.last = { footX, footY, growth, bend };
    else if (
      last.footX !== footX ||
      last.footY !== footY ||
      last.growth !== growth ||
      last.bend !== bend
    ) {
      last.footX = footX;
      last.footY = footY;
      last.growth = growth;
      last.bend = bend;
      return put.stipple(f, strength);
    }
    if (!last || kind === "Storm" || kind === "Aurora" || kind === "Mist")
      return put.stipple(f, strength);
  }
  // Two copies of the same seed can share heat without evicting each other's grain.
  let pose = cache.poses.find(q => q.x === footX && q.y === footY);
  if (!pose) {
    if (cache.poses.length >= 2) pose = cache.poses.shift();
    pose ??= { x: footX, y: footY, growth, rows: [] };
    pose.x = footX;
    pose.y = footY;
    cache.poses.push(pose);
  }
  if (pose.growth !== growth) {
    pose.growth = growth;
    pose.rows.length = 0;
  }
  const limit = spec.primitive === plume ? 1.5 * R : R;
  if (spec.primitive === plume) f.grid = heatGrid(f, cache, limit, put.heat);
  const out: Output = {
    density: 0,
    energy: 0,
    ramp,
    detail: 0,
    fall: 0,
    hueGrain: 0,
  };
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
    // Distance, fade and screen grain are invariant until this scanline moves.
    let row = pose.rows[y - top];
    if (!row || row.origin !== origin || row.y !== y || row.ly !== ly) {
      const left = Math.ceil(origin + (b.minX - ROOT_X - limit) * growth),
        right = Math.floor(origin + (b.maxX - ROOT_X + limit) * growth);
      const size = STRIDE * (right - left + 1);
      if (scratch.length < size) scratch = new Float64Array(size);
      const data = scratch;
      let end = 0;
      for (let x = left; x <= right; x++) {
        const g = grainAt(x, y, AURA_SEED);
        if (g >= cap) continue;
        const lx = ROOT_X + (x - origin) / growth,
          d = shape.at(lx, ly);
        if (d <= 0 || d >= limit) continue;
        const fade = 1 - smooth(0.68, 0.97, d / limit);
        const detail = detailAt(f, lx, ly, d);
        if (
          g >=
          ceiling(kind, d, R, ly, shape.crown.maxY, detail) * fade * strength
        )
          continue;
        data[end++] = x;
        data[end++] = lx;
        data[end++] = d;
        data[end++] = g;
        data[end++] = fade;
        data[end++] = f.hues.length ? grainAt(x, y, 923) : 0;
        data[end++] = detail;
        data[end++] = Math.exp(-d / R / 0.6);
      }
      const saved =
        row && row.data.length >= end
          ? row.data
          : new Float64Array(end + STRIDE * 4);
      saved.set(data.subarray(0, end));
      row = { origin, y, ly, data: saved, end };
      pose.rows[y - top] = row;
    }
    const { data, end } = row;
    for (let i = 0; i < end; i += STRIDE) {
      const g = data[i + 3]!,
        fade = data[i + 4]!;
      out.detail = data[i + 6]!;
      out.fall = data[i + 7]!;
      out.hueGrain = data[i + 5]!;
      out.ramp = ramp;
      out.density = 0;
      out.energy = 0;
      spec.primitive(f, data[i + 1]!, ly, data[i + 2]!, out);
      const density = Math.min(cap, out.density * strength * fade);
      if (g >= density) continue;
      const L = out.energy * fade * (1.15 - (0.6 * g) / density);
      let step = 3;
      if (L > 0.9) step = 0;
      else if (L > 0.56) step = 1;
      else if (L > 0.26) step = 2;
      put(data[i]!, y, out.ramp[step]!, true);
    }
  }
}

function heatGrid(f: Field, cache: Samples, H: number, native: Plot["heat"]) {
  const { p, shape, R, kind, T } = f,
    { bounds: b } = p.plate,
    c = shape.crown;
  const speed = p.ambience!.auraSpeed,
    phase = dna01(p.seed, 711);
  const bucket = Math.floor((speed ? T / speed : 0) * 15 + phase);
  let grid = cache.grid;
  if (!grid) {
    const left = Math.floor(b.minX - H),
      top = Math.floor(b.minY - H);
    const width = Math.ceil((b.maxX + H - left) / 2) + 2,
      height = Math.ceil((b.maxY + H - top) / 2) + 2;
    const plane = () => new Float32Array(width * height);
    grid = {
      left,
      top,
      width,
      height,
      bucket: NaN,
      speed,
      heat: plane(),
      source: plane(),
      wisp: plane(),
      gap: plane(),
    };
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++)
        grid.gap[j * width + i] = Math.max(
          0,
          shape.at(left + 2 * i, top + 2 * j),
        );
    cache.grid = grid;
  }
  if (grid.bucket === bucket && grid.speed === speed) return grid;
  grid.bucket = bucket;
  grid.speed = speed;
  if (native) {
    native(f, grid);
    return grid;
  }
  const { left, top, width, height, heat, source, wisp, gap } = grid;
  const dir = kind === "Shadow" ? -1 : 1,
    time = ((bucket - phase) * speed) / 15;
  // March against the flow in two-pixel steps. Each row reuses the traced
  // suffix in the downstream row, independent of the screen's grain threshold.
  for (let j = dir > 0 ? height - 1 : 0; j >= 0 && j < height; j -= dir) {
    const y = top + 2 * j,
      v = (y + dir * time * 15) / 21,
      localSource = 1 - 0.78 * smooth(c.maxY, c.maxY + R, y);
    for (let i = 0; i < width; i++) {
      const k = j * width + i,
        x = left + 2 * i,
        d = gap[k]!;
      heat[k] = 0;
      source[k] = 0;
      wisp[k] = 0;
      if (d >= H) continue;
      const local = 1 - d / (0.34 * R);
      if (d > 0 && j + dir >= 0 && j + dir < height) {
        const curl =
          n(x / 21, v) +
          0.7 * n(x / 9 + 17, v * 2) +
          0.35 * n(x / 4.5 + 41, v * 4) -
          1.025;
        const q = clamp(i + curl, 0, width - 1),
          a = Math.floor(q),
          u = q - a,
          l = k + dir * width + a - i,
          r = Math.min(l + 1, (j + dir + 1) * width - 1);
        const next = (1 - u) * heat[l]! + u * heat[r]! - 2 / H;
        if (next > local && next > 0) {
          heat[k] = next;
          source[k] = (1 - u) * source[l]! + u * source[r]!;
          wisp[k] = (1 - u) * wisp[l]! + u * wisp[r]!;
          continue;
        }
      }
      if (local <= 0) continue;
      heat[k] = local;
      source[k] = localSource;
      wisp[k] = n(x / 5, y / 16 + dir * time);
    }
  }
  return grid;
}
function bilinear(
  plane: Float32Array,
  k: number,
  width: number,
  u: number,
  v: number,
) {
  return (
    (1 - v) * ((1 - u) * plane[k]! + u * plane[k + 1]!) +
    v * ((1 - u) * plane[k + width]! + u * plane[k + width + 1]!)
  );
}
export const plume: Primitive = ({ grid, kind }, x, y, _d, out) => {
  const { left, top, width, heat, source, wisp } = grid!;
  const gx = (x - left) / 2,
    gy = (y - top) / 2,
    i = Math.floor(gx),
    j = Math.floor(gy),
    u = gx - i,
    v = gy - j,
    k = j * width + i;
  const h = bilinear(heat, k, width, u, v);
  const intensity = bilinear(source, k, width, u, v);
  const curl = bilinear(wisp, k, width, u, v);
  const value =
    h * Math.sqrt(h) * intensity * (1 - (1 - h) * S(1.2 - 1.6 * curl));
  out.energy = 1.35 * value;
  out.density = 0.6 * value;
  if (kind === "Shadow") {
    const pool = out.detail;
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
    out.energy = out.detail * (0.3 + 0.9 * ribbon);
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
      const rime = out.detail;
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
  const fall = out.fall;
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
        fall * out.detail * (1.1 + 0.2 * n(x / 22 + T * 0.2, y / 19));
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
    const phi = out.detail - 0.1 * T;
    const band = (0.5 + 0.5 * Math.cos(tau * phi)) ** 3;
    out.energy = out.fall;
    out.density = 0.42 * out.energy * band;
    out.ramp = hue(f, out, phi);
  } else if (kind === "Rainbow") {
    out.energy =
      out.detail * (1 - u * 0.55) * (0.95 + 0.15 * n(x / 18, y / 18 + T * 0.2));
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

// The maximum radius is 19 + 25 * 2. Reserve the whole padded half-resolution tile.
export function createBloodStipple({ blood, noise }: BloodContext) {
  const mem = blood.memory,
    cfg = mem.alloc(24 * 8),
    inks = mem.alloc(20 * 4),
    rowBuffer = mem.buffer();
  const gridBuffer = mem.buffer();
  gridBuffer(188 * 204 * 16);
  const resident = mem.resident<Uint16Array>(
    DIST_SIZE * 2,
    (ptr, dist) => mem.u16(ptr, DIST_SIZE).set(dist),
    128,
  );
  function heatGridNative(
    f: Field,
    gx: number,
    gy: number,
    gw: number,
    gh: number,
  ) {
    const { p, shape, R, kind, T } = f;
    const speed = p.ambience!.auraSpeed,
      phase = dna01(p.seed, 711),
      bucket = Math.floor((speed ? T / speed : 0) * 15 + phase);
    const length = gw * gh * 4,
      grid = gridBuffer(length * 4);
    mem
      .f64(cfg, 12)
      .set([
        gx,
        gy,
        gw,
        gh,
        1.5 * R,
        0.34 * R,
        1,
        speed,
        kind === "Shadow" ? -1 : 1,
        shape.crown.maxY,
        shape.crown.maxY + R,
        (bucket - phase) / 15,
      ]);
    blood.bk_aura_heat(
      resident(shape.dist),
      DIST_SIZE,
      noise,
      NOISE.length,
      cfg,
      12,
      grid,
      length,
    );
    return grid;
  }
  function heat(f: Field, output: HeatGrid) {
    const { left, top, width, height, heat, source, wisp } = output;
    const grid = heatGridNative(f, left, top, width, height);
    const cells = mem.f32(grid, width * height * 4);
    for (let i = 0; i < heat.length; i++) {
      heat[i] = cells[4 * i]!;
      source[i] = cells[4 * i + 1]!;
      wisp[i] = cells[4 * i + 2]!;
    }
  }
  const stipple = (
    f: Field,
    strength: number,
    width: number,
    height: number,
    dx: number,
    dy: number,
    slots: number,
    marks: number,
    count: number,
  ) => {
    const { kind, shape, p, R, T, ramp, hues } = f,
      { growth, footX, footY, bend, plate } = p,
      b = plate.bounds,
      c = shape.crown;
    const pluming =
        kind === "Flame" || kind === "Shadow" || kind === "Ethereal",
      limit = pluming ? 1.5 * R : R;
    const top = Math.max(
        -dy,
        Math.ceil(footY + (b.minY - ROOT_Y - limit) * growth),
      ),
      bottom = Math.min(
        height - 1 - dy,
        Math.floor(footY + (b.maxY - ROOT_Y + limit) * growth),
      );
    if (top > bottom) return count;
    const rows = rowBuffer(height * 4),
      offsets = mem.i32(rows, bottom - top + 1),
      reach = plate.reach * growth;
    let left = width - dx,
      right = -dx - 1;
    for (let y = top; y <= bottom; y++) {
      const sway = swayOffset(bend, reach, clamp(footY - y, 0, reach));
      offsets[y - top] = sway;
      left = Math.min(
        left,
        Math.ceil(footX + sway + (b.minX - ROOT_X - limit) * growth),
      );
      right = Math.max(
        right,
        Math.floor(footX + sway + (b.maxX - ROOT_X + limit) * growth),
      );
    }
    if (right < -dx || left >= width - dx) return count;
    const dist = resident(shape.dist);
    let gx = 0,
      gy = 0,
      gw = 0,
      grid = 0,
      length = 0;
    if (pluming) {
      gx = Math.floor(b.minX - limit);
      gy = Math.floor(b.minY - limit);
      gw = Math.ceil((b.maxX + limit - gx) / 2) + 2;
      const gh = Math.ceil((b.maxY + limit - gy) / 2) + 2;
      length = gw * gh * 4;
      grid = heatGridNative(f, gx, gy, gw, gh);
    }
    const colors = mem.u32(inks, 20);
    colors.set(ramp);
    let end = 4;
    for (const hue of hues)
      if (hue !== ramp) {
        colors.set(hue, end);
        end += 4;
      }
    mem
      .f64(cfg, 24)
      .set([
        AURA_KINDS.indexOf(kind),
        width,
        height,
        left,
        right,
        top,
        bottom,
        footX,
        footY,
        growth,
        dx,
        dy,
        R,
        T,
        strength,
        b.minY,
        c.minY,
        c.maxY,
        c.cx,
        c.cy,
        c.halfW,
        gx,
        gy,
        gw,
      ]);
    const n = width * height;
    return blood.bk_aura_stipple(
      cfg,
      24,
      rows,
      bottom - top + 1,
      inks,
      end,
      noise,
      NOISE.length,
      dist,
      DIST_SIZE,
      grid,
      length,
      slots,
      n,
      marks,
      n * 2,
      count,
    );
  };
  return { stipple, heat };
}
