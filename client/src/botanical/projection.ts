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
}
export const NO_EMITTERS: EmitterSet = {
  words: new Int32Array(EMITTER_WORDS),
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
  if (E[k + 5]! >> 8 !== SPECTRAL) return E[k + 4]! >>> 0;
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
    const f = falloff(dx * dx + dz * dz, E[k + 6]!, E[k + 7]!);
    if (!f) continue;
    const params = E[k + 5]!,
      mode = params >> 8,
      grain = noiseByte(x, y, i * 0x0b11);
    let lum = (f * (params & 255)) >> 8;
    if (mode === RAYED)
      lum = (lum * (256 - 8 * Math.abs((turnAt(dx, dz) & 31) - 16))) >> 8;
    if ((key >> (9 + i)) & 1) lum = Math.min(255, lum * 2);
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
  footY: number,
  u: number,
  face: number,
  edge: number,
  organ: number,
  grain: number,
  own: number,
  mask: number,
  E: Int32Array,
) {
  const nx = (FACE_X[face]! * edge + clamp(u, -48, 48) * (16 - edge)) >> 4,
    ny = (FACE_X[(face + 12) & 15]! * edge - 16 * (16 - edge)) >> 4,
    nz = 40 - 2 * edge;
  let key = 0,
    shade = 0,
    r = 0,
    g = 0,
    b = 0;
  for (let i = 0; mask >> i; i++) {
    if (!((mask >> i) & 1)) continue;
    const k = 8 + i * 8,
      params = E[k + 5]!,
      mode = params >> 8,
      mine = (own >> i) & 1;
    if (mine && (organ >= 4 || mode === SINK)) continue;
    const depth = E[k + 3]! - footY,
      dz = 2 * depth,
      dx = E[k]! - x,
      dy = E[k + 1]! - y - depth;
    const f = falloff(dx * dx + dy * dy + dz * dz, E[k + 6]!, E[k + 7]!);
    const lum = ((f * (params & 255)) >> 8) >> mine;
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
    const w = (lum * (96 + Math.max(0, dot) * 2)) >> 8;
    shade += (lum * Math.max(0, -dot)) >> 7;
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
    (x + 128) |
    (y << 8) |
    (density << 16) |
    (bit << 24) |
    (Number(spectral) << 28)
  );
}
// The low byte of the fourth word is a one-hot owner, the high byte a receiver mask.
export function plantCasts(
  index: number,
  footX: number,
  footY: number,
  light: LightUniform = ARCHIVAL_LIGHT,
  emitters: EmitterSet = NO_EMITTERS,
) {
  let shX = 56,
    shY = 22,
    dens = 142;
  if (light[0] === 3) {
    const dx = footX - light[2]!,
      dy = footY - light[3]!,
      dist = Math.max(24, Math.abs(dx) + Math.abs(dy));
    shX = clamp(Math.trunc((dx * 85) / dist), -85, 85);
    shY = clamp(14 + Math.trunc((dy * 32) / dist), 6, 38);
  } else if (light[0] === 5) {
    shX = -72;
    shY = 26;
  }
  const E = emitters.words;
  let own = 0,
    mask = 0,
    a = 0,
    b = 0,
    c = 0,
    first = 0,
    second = 0;
  for (let i = 0; i < E[0]!; i++) {
    const k = 8 + i * 8,
      params = E[k + 5]!,
      strength = params & 255,
      mode = params >> 8;
    const dx = footX - E[k + 2]!,
      dz = 2 * (footY - E[k + 3]!);
    if (dz * dz >= E[k + 6]!) continue;
    mask |= 1 << i;
    if (emitters.owners[i] === index) {
      own = 1 << i;
      if (mode !== SINK) dens -= (dens * strength) >> 8;
      continue;
    }
    if (mode === SINK) continue;
    const inf =
      (falloff(dx * dx + dz * dz, E[k + 6]!, E[k + 7]!) * strength) >> 8;
    if (inf <= c) continue;
    const dist = Math.max(24, Math.abs(dx) + Math.abs(dz));
    const word = packed(
      clamp(Math.trunc((dx * 96) / dist), -96, 96),
      clamp(20 + Math.trunc((dz * 24) / dist), 6, 44),
      0,
      i + 1,
      mode === SPECTRAL,
    );
    if (inf > a) {
      c = b;
      b = a;
      a = inf;
      second = first;
      first = word;
    } else if (inf > b) {
      c = b;
      b = inf;
      second = word;
    } else c = inf;
  }
  dens -= (dens * Math.min(192, a)) >> 8;
  return [
    packed(shX, shY, dens),
    first | (Math.min(142, a - c) << 16),
    second | (Math.min(142, b - c) << 16),
    own | (mask << 8),
  ];
}
