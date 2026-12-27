import { PALETTE } from "./inks.ts";
import { ARCHIVAL_LIGHT, mixInk, type LightUniform } from "./lighting.ts";
import { noiseByte } from "./noise.ts";
import { clamp } from "./raster.ts";
export const MAX_EMITTERS = 8;
export const EMITTER_WORDS = 8 + MAX_EMITTERS * 8;
export const PLANT_KEY = 1 << 17;
export interface EmitterSet {
  words: Int32Array;
  owners: Int32Array;
  ownerIds: readonly string[];
}
export const NO_EMITTERS: EmitterSet = {
  words: new Int32Array(EMITTER_WORDS),
  ownerIds: [],
  owners: new Int32Array(MAX_EMITTERS).fill(-1),
};
export const POINT = 0,
  RAYED = 1,
  SPECTRAL = 2,
  SINK = 3;
export function falloff(d2: number, r2: number, inv: number) {
  if (d2 >= r2) return 0;
  const q = ((r2 - d2) * inv) >> 16;
  return (q * q) >> 8;
}
export function reach(d2: number, r2: number): number {
  return Math.trunc((r2 * 512) / (2 * r2 + d2));
}
export function turnAt(dx: number, dy: number) {
  const p = Math.trunc((dy * 128) / Math.max(1, Math.abs(dx) + Math.abs(dy)));
  return dx >= 0 ? p : 256 - p;
}
export function emitInk(
  E: Int32Array,
  k: number,
  dx: number,
  dy: number,
  f: number,
  grain: number,
) {
  if (((E[k + 5]! >> 8) & 3) !== SPECTRAL) return E[k + 4]! >>> 0;
  const phase =
    (turnAt(dx, dy) + ((256 - f) >> 1) + E[1]! + (grain >> 3)) & 255;
  return E[2 + ((phase * 5) >> 8)]! >>> 0;
}
export function emitGround(
  c: number,
  x: number,
  y: number,
  key: number,
  E: Int32Array,
) {
  let budget = 144;
  for (let i = 0; i < E[0]! && budget; i++) {
    if ((key >> (1 + i)) & 1) continue;
    const k = 8 + i * 8,
      dx = x - E[k + 2]!,
      dz = 2 * (y - E[k + 3]!);
    const d2 = dx * dx + dz * dz,
      fringe = (key >> (9 + i)) & 1;
    const f = falloff(d2, E[k + 6]!, E[k + 7]!);
    if (!f && !fringe) continue;
    const params = E[k + 5]!,
      mode = (params >> 8) & 3,
      grain = noiseByte(x, y, i * 0x0b11);
    let lum = (f * (params & 255)) >> 8;
    if (mode === RAYED)
      lum = (lum * (256 - 8 * Math.abs((turnAt(dx, dz) & 31) - 16))) >> 8;
    if (key & 1) lum >>= 1;
    if (fringe)
      lum = Math.min(
        255,
        Math.max(lum * 2, (reach(d2, E[k + 6]!) * ((params >> 16) & 255)) >> 7),
      );
    const w = Math.min(budget, (lum * (grain < lum ? 144 : 88)) >> 8);
    if (!w) continue;
    c = mixInk(
      c,
      mode === SINK ? PALETTE[6]! : emitInk(E, k, dx, dz, f, grain),
      w,
    );
    budget -= w;
  }
  return c;
}
const FACE_X = Int32Array.of(
  64,
  59,
  45,
  24,
  0,
  -24,
  -45,
  -59,
  -64,
  -59,
  -45,
  -24,
  0,
  24,
  45,
  59,
);
export interface Incident {
  key: number;
  shade: number;
  tint: number;
}
export function emitPlant(
  out: Incident,
  x: number,
  y: number,
  groundY: number,
  u: number,
  face: number,
  edge: number,
  organ: number,
  grain: number,
  receiver: number,
  E: Int32Array,
) {
  const own = receiver & 255,
    mask = (receiver >> 8) & 255,
    far = (receiver >> 16) & 255;
  const nx = (FACE_X[face]! * edge + clamp(u, -48, 48) * (16 - edge)) >> 4,
    ny = (FACE_X[(face + 12) & 15]! * edge - 16 * (16 - edge)) >> 4,
    nz = 40 - 2 * edge;
  let key = 0,
    shade = E[1]! >> 8,
    r = 0,
    g = 0,
    b = 0;
  for (let i = 0; mask >> i; i++) {
    if (!((mask >> i) & 1)) continue;
    const k = 8 + i * 8,
      params = E[k + 5]!,
      mode = (params >> 8) & 3,
      mine = (own >> i) & 1;
    if (mine && (organ >= 4 || mode === SINK)) continue;
    const depth = E[k + 3]! - groundY,
      dz = 2 * depth,
      dx = E[k]! - x,
      dy = E[k + 1]! - y - depth;
    const d2 = dx * dx + dy * dy + dz * dz;
    const f = falloff(d2, E[k + 6]!, E[k + 7]!);
    let lum = (f * (params & 255)) >> 8;
    if ((far >> i) & 1)
      lum = Math.max(
        lum,
        (((reach(d2, E[k + 6]!) * 3) >> 2) * ((params >> 16) & 255)) >> 8,
      );
    lum >>= mine;
    if (!lum) continue;
    if (mode === SINK) {
      shade += lum;
      continue;
    }
    const ax = Math.abs(dx),
      ay = Math.abs(dy),
      az = Math.abs(dz),
      mx = Math.max(ax, ay, az);
    const length = Math.max(1, mx + (((ax + ay + az - mx) * 3) >> 3));
    const dot = clamp(
      Math.trunc((nx * dx + ny * dy + nz * dz) / length),
      -64,
      64,
    );
    const w = (lum * (64 + ((Math.max(0, dot) * 5) >> 1))) >> 8;
    shade += (lum * Math.max(0, -dot)) >> 6;
    const ink = emitInk(E, k, -dx, -dy, f, grain);
    key += w;
    r += w * (ink & 255);
    g += w * ((ink >> 8) & 255);
    b += w * ((ink >> 16) & 255);
  }
  out.key = Math.min(255, key);
  out.shade = Math.min(255, shade);
  out.tint = key
    ? (0xff000000 |
        Math.trunc(r / key) |
        (Math.trunc(g / key) << 8) |
        (Math.trunc(b / key) << 16)) >>>
      0
    : 0;
}
function packed(
  x: number,
  y: number,
  density: number,
  bit = 0,
  spectral = false,
) {
  return (
    ((x + 128) & 255) |
    (((y + 128) & 255) << 8) |
    ((density & 255) << 16) |
    ((bit & 15) << 24) |
    (spectral ? 1 << 28 : 0)
  );
}
// Receiver bytes: owner bit, active sources, then long-range sources.
export function plantCasts(
  index: number,
  id: string,
  footX: number,
  groundY: number,
  light: LightUniform = ARCHIVAL_LIGHT,
  emitters: EmitterSet = NO_EMITTERS,
) {
  let shX = 56,
    shY = 22;
  if (light[0] === 3) {
    const dx = footX - light[2]!,
      dy = groundY - light[3]!,
      dist = Math.max(24, Math.abs(dx) + Math.abs(dy));
    shX = clamp(Math.trunc((dx * 85) / dist), -85, 85);
    shY = clamp(14 + Math.trunc((dy * 32) / dist), 6, 38);
  } else if (light[0] === 5) {
    shX = -72;
    shY = 26;
  }
  const E = emitters.words,
    n = E[0]!;
  if (!n) return [packed(shX, shY, 142), 0, 0, 0];
  const inf = new Int32Array(n),
    vx = new Int32Array(n),
    vy = new Int32Array(n);
  let own = 0,
    mask = 0,
    fill = 0,
    sum = 0,
    a = 0,
    b = 0,
    c = 0,
    ia = -1,
    ib = -1;
  for (let i = 0; i < n; i++) {
    const k = 8 + i * 8,
      params = E[k + 5]!,
      mode = (params >> 8) & 3;
    const dx = footX - E[k + 2]!,
      dz = 2 * (groundY - E[k + 3]!),
      r2 = E[k + 6]!;
    if (dz * dz < r2) mask |= 1 << i;
    const sameOwner =
      emitters.ownerIds[i] === id || emitters.owners[i] === index;
    if (sameOwner) {
      if (emitters.owners[i] === index) own = 1 << i;
      if (mode !== SINK) fill = Math.max(fill, params & 255);
      continue;
    }
    if (mode === SINK) continue;
    const f = (reach(dx * dx + dz * dz, r2) * ((params >> 16) & 255)) >> 8;
    if (!f) continue;
    const ax = Math.abs(dx),
      az = Math.abs(dz);
    const dist = Math.max(24, Math.max(ax, az) + ((Math.min(ax, az) * 3) >> 3));
    const len = Math.min(120, 64 + (dist >> 3)),
      t = Math.trunc((dz * len) / (2 * dist));
    inf[i] = f;
    sum += f;
    vx[i] = Math.trunc((dx * len) / dist);
    vy[i] = t >= 0 ? Math.min(48, 12 + t) : Math.max(-32, t - 10, 12 + 3 * t);
    if (f > a) {
      c = b;
      b = a;
      a = f;
      ib = ia;
      ia = i;
    } else if (f > b) {
      c = b;
      b = f;
      ib = i;
    } else c = Math.max(c, f);
  }
  // Pool the common influence into the base cast so tied sources cannot erase it.
  const w0 = Math.max(0, 48 - sum),
    total = Math.max(48, sum),
    D = 142 + Math.min(48, sum >> 1);
  let rest = w0,
    rx = w0 * shX,
    ry = w0 * shY;
  for (let i = 0; i < n; i++) {
    const q = Math.min(inf[i]!, c);
    rest += q;
    rx += q * vx[i]!;
    ry += q * vy[i]!;
  }
  function share(w: number) {
    const d = Math.min(D, Math.trunc((3 * D * w) / (2 * total)));
    return d < 6 ? 0 : d;
  }
  function cast(i: number, w: number) {
    if (i < 0) return 0;
    const mode = (E[8 + i * 8 + 5]! >> 8) & 3;
    return packed(vx[i]!, vy[i]!, share(w), i + 1, mode === SPECTRAL);
  }
  let d0 = share(rest);
  d0 -= (d0 * fill) >> 8;
  const far = (ia < 0 ? 0 : 1 << ia) | (ib < 0 ? 0 : 1 << ib);
  mask |= far;
  return [
    rest ? packed(Math.trunc(rx / rest), Math.trunc(ry / rest), d0) : 0,
    cast(ia, a - c),
    cast(ib, b - c),
    own | (mask << 8) | (far << 16),
  ];
}
