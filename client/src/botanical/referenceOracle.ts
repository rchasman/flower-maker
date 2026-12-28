// Test-only pixel oracle. Production rendering requires the Blood kernels.
import {
  emitGround,
  emitPlant,
  NO_EMITTERS,
  plantCasts,
  PLANT_KEY,
  type Incident,
} from "./projection.ts";
import { ROOT_X, ROOT_Y, TILE_H, TILE_W, type Plate } from "./bake.ts";
import { PALETTE } from "./inks.ts";
import { ARCHIVAL_LIGHT, mixInk, type LightUniform } from "./lighting.ts";
import { NOISE, grainAt, noiseByte } from "./noise.ts";
import { instanceBounds, materialAt, type Instance } from "./placement.ts";
import { clamp, dna01, fract, smooth, tau } from "./raster.ts";
import { swayOffset } from "./wind.ts";
import type { PressView, PressFrame } from "./press.ts";
import {
  PERP_X,
  PERP_Y,
  FACE_TABLE,
  engravedPlate,
  plantEffects,
} from "./canvasPress.ts";
import {
  makeSilhouette,
  type EdgePoint,
  type Silhouette,
} from "./silhouette.ts";
import {
  appendEffects,
  ringColor,
  type MarkOptions,
  type PackedMarks,
  type Plot,
} from "./marks.ts";
import type { Field, FieldSpec, Ramp } from "./fields.ts";
import type { AuraKind } from "../data/flower-enums.ts";
import type { BotanicalKernels } from "./kernels.ts";

export function createReferenceKernels(): BotanicalKernels {
  return {
    engrave: engraveReference,
    compose: composeReference,
    silhouette: computeSilhouette,
    marks: buildMarksReference,
  };
}

type EngravedPlate = ReturnType<typeof engravedPlate>;
// Keep range reduction and Horner evaluation identical to num.blood.
function dsin(angle: number) {
  let x = angle - tau * Math.floor((angle + Math.PI) / tau);
  if (x > Math.PI * 0.5) x = Math.PI - x;
  if (x < -Math.PI * 0.5) x = -Math.PI - x;
  const z = x * x;
  let p = -1 / 1307674368000;
  p = 1 / 6227020800 + z * p;
  p = -1 / 39916800 + z * p;
  p = 1 / 362880 + z * p;
  p = -1 / 5040 + z * p;
  p = 1 / 120 + z * p;
  p = -1 / 6 + z * p;
  return x * (1 + z * p);
}
// Freeze the original engraving once per plate. WGSL transcendental functions
// need not round like JS. Store the signed Q10 distance from the dither
// threshold, the exact archival step, and the organ/ramp in one word.
function engrave(
  m: number,
  qx: number,
  qy: number,
  seed: number,
  grain: number,
) {
  const organ = (m >>> 12) & 15,
    ramp = (m >>> 8) & 7,
    angle = (m >>> 16) & 255;
  const x = PERP_X[angle]!,
    y = PERP_Y[angle]!,
    sun = -0.6 * x - 0.8 * y;
  let tone = (m & 255) / 255 - 0.072 * sun + 0.05 * (qy / 192 - 0.5);
  const outline = organ === 2 && tone > 0.84;
  if (organ === 1) tone *= 0.62;
  else if (tone < 0.65) tone *= 0.8;
  tone -= ((m >>> 24) / 255) * 0.42;
  const threshold =
    organ <= 3
      ? 0.5 + 0.46 * dsin((qx * x + qy * y) * 2.37 + (seed & 7))
      : grain;
  const shade = clamp(tone) * 3,
    step = Math.floor(shade);
  const archival = step + Number(shade - step > threshold);
  const distance = Math.ceil((3 * tone - threshold) * 1024);
  return (
    (distance << 16) |
    (organ << 12) |
    (ramp << 8) |
    (Number(outline) << 2) |
    archival |
    8
  );
}
const cardinal: [number, number][] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

// Grow two inward shells from the exact four-neighbor silhouette. Each shell
// points back toward its exterior neighbors, including empty space off tile.
function silhouette(
  plate: Plate,
  pixels: number[],
  fields: Uint32Array,
  edges: boolean,
) {
  for (const edge of [15, 8, 3]) {
    for (const i of pixels) {
      if (fields[i]! >>> 28) continue;
      const x = i % TILE_W,
        y = Math.floor(i / TILE_W);
      let nx = 0,
        ny = 0,
        boundary = false;
      for (const [dx, dy] of cardinal) {
        const j = i + dy * TILE_W + dx;
        if (edge === 15) {
          const neighbor = materialAt(plate, x + dx, y + dy);
          if (edges && (plate.texels[i]! ^ neighbor) & 0xf000) fields[i] = 255;
          if (neighbor) continue;
        } else if (x + dx < 0 || x + dx >= TILE_W || fields[j]! >>> 28 <= edge)
          continue;
        boundary = true;
        nx += dx;
        ny += dy;
      }
      if (boundary) {
        // Diagonals refine the normal to 16 sectors without widening the rim.
        for (const dx of [-1, 1])
          for (const dy of [-1, 1]) {
            const outside =
              edge === 15
                ? !materialAt(plate, x + dx, y + dy)
                : x + dx >= 0 &&
                  x + dx < TILE_W &&
                  fields[i + dy * TILE_W + dx]! >>> 28 > edge;
            if (outside) {
              nx += dx;
              ny += dy;
            }
          }
        const face = FACE_TABLE[(ny + 3) * 7 + nx + 3]!;
        fields[i] = fields[i]! | (edge << 28) | (face << 24);
      }
    }
  }
}
function ridge(plate: Plate, x: number, y: number, m: number, angle: number) {
  const dx = Math.round(PERP_X[angle]!),
    dy = Math.round(PERP_Y[angle]!);
  const a = materialAt(plate, x - dx, y - dy),
    b = materialAt(plate, x + dx, y + dy);
  if (((a ^ m) | (b ^ m)) & 0xf000) return false;
  const tone = m & 255,
    left = a & 255,
    right = b & 255;
  return tone >= left && tone > right && 2 * tone - left - right >= 12;
}
function pruneRidges(pixels: number[], fields: Uint32Array) {
  const seen = new Uint8Array(fields.length);
  for (const i of pixels) {
    if (seen[i] || !(fields[i]! & 255)) continue;
    const component = [i];
    seen[i] = 1;
    for (const j of component) {
      const x = j % TILE_W;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const k = j + dy * TILE_W + dx;
          if (x + dx < 0 || x + dx >= TILE_W || seen[k] || !(fields[k]! & 255))
            continue;
          component.push(k);
          seen[k] = 1;
        }
    }
    if (component.length < 5)
      for (const j of component) fields[j] = fields[j]! & ~255;
  }
}
function halo(
  plate: Plate,
  pixels: number[],
  fields: Uint32Array,
  near: number,
  far: number,
) {
  for (const i of pixels) {
    if ((fields[i]! & 255) !== 255) continue;
    const x = i % TILE_W;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const j = i + dy * TILE_W + dx,
          d2 = dx * dx + dy * dy;
        if (x + dx < 0 || x + dx >= TILE_W || !plate.texels[j] || d2 > 5)
          continue;
        const value = d2 <= 2 ? near : far;
        if ((fields[j]! & 255) < value) fields[j] = (fields[j]! & ~255) | value;
      }
  }
}
function photophores(
  plate: Plate,
  fields: Uint32Array,
  points: number[],
  stars: boolean,
) {
  function paint(x: number, y: number, value: number) {
    if (!materialAt(plate, x, y)) return;
    const i = y * TILE_W + x;
    if ((fields[i]! & 255) < value) fields[i] = (fields[i]! & ~255) | value;
  }
  for (const i of points) {
    const x = i % TILE_W,
      y = Math.floor(i / TILE_W);
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const d = Math.sqrt(dx * dx + dy * dy);
        paint(
          x + dx,
          y + dy,
          Math.round(175 * smooth(1.6, 0, d) + 80 * smooth(2.8, 0, d)),
        );
      }
    if (!stars) continue;
    for (const j of points) {
      if (j >= i) break;
      const dx = (j % TILE_W) - x,
        dy = Math.floor(j / TILE_W) - y;
      if (dx * dx + dy * dy >= 18 * 18) continue;
      const steps = Math.max(Math.abs(dx), Math.abs(dy));
      for (let k = 1; k < steps; k++)
        paint(
          x + Math.round((dx * k) / steps),
          y + Math.round((dy * k) / steps),
          72,
        );
    }
  }
}
function dendrites(x: number, y: number, seed: number) {
  let ridges = 0;
  for (const scale of [16, 8, 4]) {
    const u = Math.floor(x / scale),
      v = Math.floor(y / scale);
    const fx = smooth(0, 1, x / scale - u),
      fy = smooth(0, 1, y / scale - v);
    const row = (j: number) =>
      grainAt(u, j, seed) * (1 - fx) + grainAt(u + 1, j, seed) * fx;
    ridges += scale * Math.abs(row(v) * (1 - fy) + row(v + 1) * fy - 0.5);
  }
  return Math.round(255 * smooth(5, 1.5, ridges));
}
export function engraveReference(
  plate: Plate,
  seed: number,
  bioPattern = "",
): EngravedPlate {
  const words = new Uint32Array(TILE_W * TILE_H),
    fields = new Uint32Array(words.length);
  const { bounds: b, texels } = plate;
  const pixels: number[] = [],
    points: number[] = [];
  let sumX = 0,
    sumY = 0,
    petals = 0;
  for (let y = b.minY; y <= b.maxY; y++)
    for (let x = b.minX; x <= b.maxX; x++) {
      const i = y * TILE_W + x,
        m = texels[i]!;
      if (!m) continue;
      pixels.push(i);
      if (((m >>> 12) & 15) === 4) {
        sumX += x;
        sumY += y;
        petals++;
      }
      words[i] = engrave(m, x, y, seed, grainAt(x, y, seed));
    }
  const crownX = petals ? Math.round(sumX / petals) : ROOT_X,
    crownY = petals ? Math.round(sumY / petals) : b.minY;
  silhouette(plate, pixels, fields, bioPattern === "Edges");
  for (const i of pixels) {
    const x = i % TILE_W,
      y = Math.floor(i / TILE_W),
      m = texels[i]!,
      organ = (m >>> 12) & 15;
    const dx = x - crownX,
      dy = y - crownY,
      d = Math.sqrt(dx * dx + dy * dy),
      angle = (m >>> 16) & 255;
    const film = Math.round(2 * angle + 5 * d + (m & 255) / 2) & 255,
      wave = Math.round(d * 7) & 255;
    let bio = 0;
    switch (bioPattern) {
      case "Whole":
      case "Pulse":
        bio = organ >= 4 ? 210 : 85;
        break;
      case "Veins":
        if (ridge(plate, x, y, m, angle)) bio = 255;
        break;
      case "Spots":
        if (organ >= 2 && grainAt(x, y, seed) * 256 < 3) points.push(i);
        break;
      case "Constellation":
        if (organ === 4 && grainAt(x, y, seed) * 256 < 1) points.push(i);
        break;
      case "Rings":
        bio = Math.round(
          255 * smooth(2, 0, Math.abs(d - 9 * Math.round(d / 9))),
        );
        break;
      case "Stripes": {
        const rays = 6 + (seed % 5);
        const ux = d ? dx / d : 1,
          uy = d ? dy / d : 0;
        let re = 1,
          im = 0;
        for (let j = 0; j < rays; j++) {
          const next = re * ux - im * uy;
          im = re * uy + im * ux;
          re = next;
        }
        bio = Math.round(255 * smooth(0.3, 1, re));
        break;
      }
      case "Fractal":
        bio = dendrites(x, y, seed);
        break;
    }
    fields[i] = fields[i]! | (film << 16) | (wave << 8) | bio;
  }
  if (bioPattern === "Veins") {
    pruneRidges(pixels, fields);
    halo(plate, pixels, fields, 96, 32);
  }
  if (bioPattern === "Edges") halo(plate, pixels, fields, 110, 40);
  if (points.length)
    photophores(plate, fields, points, bioPattern === "Constellation");
  return { seed, bioPattern, words, fields, crownX, crownY };
}
const PEARLS = [0xffc4acff, 0xffda9bff, 0xffffc6b9, 0xff96e6c1];

function resolve(
  m: number,
  f: number,
  plate: Plate,
  x: number,
  y: number,
  grain: number,
  light: LightUniform,
  effects: ReturnType<typeof plantEffects>,
  incident: Incident,
  groundY: number,
  u: number,
  receiver: number,
  E: Int32Array,
) {
  const organ = (m >>> 12) & 15,
    ramp = (m >>> 8) & 7;
  const {
    pattern,
    pulse,
    glow,
    color,
    bioCore,
    strength,
    phase,
    auraInk,
    auraParams,
  } = effects;
  const edge = f >>> 28,
    face = (f >>> 24) & 15,
    rim = edge === 15;
  const auraStrength = auraParams & 255,
    auraDir = (auraParams >>> 8) & 255,
    auraLift = (auraParams >>> 16) & 255,
    auraDim = auraParams >>> 24;
  const turn = auraDir > 15 ? 0 : Math.abs(((face - auraDir + 8) & 15) - 8);
  const rimLight =
    ((auraStrength * edge * (256 - 28 * turn)) >> 12) >> Number(organ < 4);
  const active = pattern !== 0 && pulse > 0;
  const clock = pattern === 2 ? (light[1]! * 3) & 255 : light[1]!,
    waveFloor = pattern === 2 ? 64 : 160;
  const wave = Math.abs((((f >>> 8) - clock) & 255) - 128);
  const gain = waveFloor + ((wave * (256 - waveFloor)) >> 7);
  let e = active ? ((((f & 255) * pulse) >> 8) * gain) >> 8 : 0;
  e = Math.min(255, (e + (grain >> 3)) & ~31);
  const delta0 =
    lightToneDelta(light[0]!, x, y, organ, ramp, rim, light) -
    glow * 3 +
    ((auraDim * (15 - edge)) >> 3) -
    ((rimLight * auraLift) >> 7) +
    (active ? (pulse * 72) >> 8 : 0) -
    ((e * 300) >> 8);
  const outlined = (m & 4) !== 0 && delta0 >= 0;
  if (E[0]!)
    emitPlant(
      incident,
      x,
      y,
      groundY,
      u,
      face,
      edge,
      organ,
      grain,
      receiver,
      E,
    );
  const { key, shade, tint } = incident;
  const delta = delta0 + ((shade * 220) >> 8) - ((key * 300) >> 8);
  const step =
    delta === 0 ? m & 3 : clamp(((m >> 16) + 3 * delta + 1023) >> 10, 0, 3);
  const c = outlined ? PALETTE[6]! : plate.ramps[4 * ramp + step]!;
  let ink = plantLight(c, x, y, organ, ramp, rim, grain, light);
  if (rimLight) ink = mixInk(ink, auraInk, (rimLight * 176) >> 8);
  if (key && !outlined) {
    let w = Math.min(128, (key * (40 + 24 * (3 - step) + 2 * edge)) >> 8);
    if (grain >= key) w >>= 1;
    ink = mixInk(ink, tint, w);
  }
  if (strength && organ === 4) {
    const film = (((f >>> 16) & 255) + phase + (grain >> 4)) & 255;
    const index = film >> 6;
    const pearl = mixInk(
      PEARLS[index]!,
      PEARLS[(index + 1) & 3]!,
      (film & 63) << 2,
    );
    ink = mixInk(
      ink,
      pearl,
      (strength * (36 + 6 * edge + 22 * (3 - step))) >> 8,
    );
  }
  if (e) ink = mixInk(ink, color, Math.min(224, e + (e >> 1)));
  if (e > 191) ink = mixInk(ink, bioCore, (e - 191) * 2);
  return ink;
}
function splatShadow(
  visibility: Uint32Array,
  view: PressView,
  p: Instance,
  plate: Plate,
  casts: number[],
  footX: number,
  groundY: number,
) {
  const { width, height } = view,
    { growth, seed } = p;
  const alpha = Math.ceil(p.alpha * 256 - 0.5);
  const lift = p.groundY - p.footY;
  const horizon = Math.trunc((height * 34) / 100);
  const { left, top, right, bottom } = instanceBounds(p);
  const { words, fields } = engravedPlate(plate, seed, p.ambience?.bioPattern);
  for (let slot = 0; slot < 3; slot++) {
    const word = casts[slot]!,
      density = (word >> 16) & 255;
    if (!density) continue;
    const shX = (word & 255) - 128,
      shY = ((word >> 8) & 255) - 128,
      bit = (word >> 24) & 15,
      strength = Math.min(256, 2 * density);
    for (let v = top; v < bottom; v++) {
      const up = Math.max(0, lift - v);
      const soft = Math.min(64, up);
      const y = groundY + Math.trunc((up * shY) / 100);
      if (y < horizon || y >= height) continue;
      const x0 =
        footX +
        swayOffset(p.bend, plate.reach * growth, -v) +
        Math.trunc((up * shX) / 100);
      const qy = ROOT_Y + Math.floor(v / growth + 0.5);
      for (let u = Math.max(left, -x0); u < Math.min(right, width - x0); u++) {
        const x = x0 + u,
          index = y * width + x;
        const qx = ROOT_X + Math.floor(u / growth + 0.5);
        const q = qy * TILE_W + qx;
        if (!words[q] || noiseByte(qx, qy, seed) >= alpha) continue;
        const edge = fields[q]! >>> 28;
        const s = strength - ((strength * edge * soft) >> 11);
        const level = (2 * s + noiseByte(x, y, 0x54ad)) >> 8;
        if (level)
          visibility[index] =
            visibility[index]! | ((level === 2 ? 0x201 : 0x200) << bit);
      }
    }
  }
}
export function composeReference(
  outPixels: Uint32Array,
  visibility: Uint32Array,
  view: PressView,
  ground: Uint32Array,
  plates: readonly Plate[],
  frame: PressFrame,
) {
  const E = (frame.emitters ?? NO_EMITTERS).words,
    receivers = new Int32Array(frame.instances.length);
  visibility.fill(0);
  const light = frame.light ?? ARCHIVAL_LIGHT;
  const { width, height } = view,
    sx = Math.round(frame.shakeX ?? 0),
    sy = Math.round(frame.shakeY ?? 0);
  for (const [i, p] of frame.instances.entries()) {
    if (p.growth <= 0 || p.alpha <= 0) continue;
    const casts = plantCasts(
      i,
      p.id,
      p.footX + sx,
      p.groundY + sy,
      light,
      frame.emitters,
    );
    receivers[i] = casts[3]!;
    splatShadow(
      visibility,
      view,
      p,
      plates[p.tile] ?? p.plate,
      casts,
      p.footX + sx,
      p.groundY + sy,
    );
  }
  for (let i = 0; i < frame.instances.length; i++) {
    const p = frame.instances[i]!,
      plate = plates[p.tile] ?? p.plate,
      { growth, alpha, seed } = p;
    if (growth <= 0 || alpha <= 0) continue;
    const engraving = engravedPlate(plate, seed, p.ambience?.bioPattern);
    const incident = { key: 0, shade: 0, tint: 0 };
    const effects = plantEffects(p, frame.light, frame.time);
    const { left, top, right, bottom } = instanceBounds(p);
    for (let v = top; v < bottom; v++) {
      const y = p.footY + sy + v;
      if (y < 0 || y >= height) continue;
      const qy = ROOT_Y + Math.floor(v / growth + 0.5),
        x0 = p.footX + sx + swayOffset(p.bend, plate.reach * growth, -v);
      for (let u = Math.max(left, -x0); u < Math.min(right, width - x0); u++) {
        const qx = ROOT_X + Math.floor(u / growth + 0.5),
          m = engraving.words[qy * TILE_W + qx]!;
        if (!m) continue;
        const grain = grainAt(qx, qy, seed);
        if (grain >= alpha) continue;
        const index = y * width + x0 + u;
        visibility[index] = i + PLANT_KEY;
        outPixels[index] = resolve(
          m,
          engraving.fields[qy * TILE_W + qx]!,
          plate,
          x0 + u,
          y,
          Math.floor(grain * 256),
          light,
          effects,
          incident,
          p.groundY + sy,
          u,
          receivers[i]!,
          E,
        );
      }
    }
  }
  const horizon = Math.trunc((height * 34) / 100);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = y * width + x,
        key = visibility[index]!;
      if (key >= PLANT_KEY) continue;
      let cover = 0;
      if (key & 0x1ff) cover = 2;
      else if (key) cover = 1;
      let c = ground[index]!;
      if (cover) c = mixInk(c, PALETTE[6]!, 56 * cover);
      if (light[0]! >= 2) c = groundLight(c, x, y, light);
      if (y >= horizon && E[0]!) {
        const ambient = (E[7]! >>> 24) & 255;
        if (ambient) {
          const w = (ambient * Math.min(16, y - horizon)) >> 4;
          c = mixInk(c, E[7]! >>> 0, (w * (4 - cover)) >> 2);
        }
        c = emitGround(c, x, y, key, E);
      }
      outPixels[index] = c;
    }
  if (!frame.marks) return;
  const { count, words } = frame.marks;
  for (let i = 0; i < count * 2; i += 2) {
    const key = words[i]!,
      index = key & 0x7fffffff;
    if (!(key & 0x80000000) || visibility[index]! < PLANT_KEY)
      outPixels[index] = words[i + 1]!;
  }
}
const PAD = 56,
  W = TILE_W + 2 * PAD,
  H = TILE_H + 2 * PAD;
const near: [number, number][] = [
  [-1, 5],
  [-W, 5],
  [-W - 1, 7],
  [-W + 1, 7],
  [-2 * W - 1, 11],
  [-2 * W + 1, 11],
  [-W - 2, 11],
  [-W + 2, 11],
];
export function computeSilhouette(plate: Plate): Silhouette {
  const dist = new Uint16Array(W * H).fill(60000);
  const { texels, bounds } = plate;
  let minX = TILE_W,
    minY = TILE_H,
    maxX = -1,
    maxY = -1;
  const perimeter: EdgePoint[] = [],
    petals: EdgePoint[] = [];
  for (let y = bounds.minY; y <= bounds.maxY; y++)
    for (let x = bounds.minX; x <= bounds.maxX; x++) {
      const i = y * TILE_W + x,
        m = texels[i]!;
      if (!m) continue;
      dist[(y + PAD) * W + x + PAD] = 0;
      const petal = ((m >>> 12) & 15) === 4;
      if (petal) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
      if (
        !x ||
        x === TILE_W - 1 ||
        !texels[i - 1] ||
        !texels[i + 1] ||
        !texels[i - TILE_W] ||
        !texels[i + TILE_W]
      ) {
        const point = { x, y };
        perimeter.push(point);
        if (petal) petals.push(point);
      }
    }
  if (maxX < 0) ({ minX, minY, maxX, maxY } = bounds);
  const edge = petals.length ? petals : perimeter;
  const count = Math.min(32, edge.length);
  const crownEdge = Array.from(
    { length: count },
    (_, i) => edge[Math.floor((i * edge.length) / count)]!,
  );
  // Sweep in fifths of a pixel. Reject wraparound neighbors on the outer two columns.
  for (const sign of [1, -1]) {
    for (
      let i = sign === 1 ? 0 : dist.length - 1;
      i >= 0 && i < dist.length;
      i += sign
    ) {
      let best = dist[i]!;
      if (!best) continue;
      const col = i % W;
      for (let k = 0; k < near.length; k++) {
        const pair = near[k]!,
          j = i + sign * pair[0];
        if (
          j < 0 ||
          j >= dist.length ||
          ((col < 2 || col >= W - 2) && Math.abs((j % W) - col) > 2)
        )
          continue;
        const candidate = dist[j]! + pair[1];
        if (candidate < best) best = candidate;
      }
      dist[i] = best;
    }
  }
  return makeSilhouette(dist, { minX, minY, maxX, maxY }, crownEdge);
}
function beamAt(x: number, y: number, light: LightUniform) {
  const phase = (2 * x + y + light[1]!) & 255;
  const wave = 256 - 2 * Math.abs(phase - 128);
  return (wave * (256 - Math.trunc((128 * y) / light[7]!))) >> 8;
}
function lanternAt(x: number, y: number, light: LightUniform) {
  const dx = x - light[2]!,
    dy = y - light[3]!,
    r2 = light[4]!;
  const d2 = dx * dx + dy * dy;
  return d2 < r2 ? Math.trunc(((r2 - d2) * 256) / r2) : 0;
}
function shimmer(y: number, light: LightUniform) {
  return Math.max(0, 24 - Math.abs(((y + light[1]!) & 127) - 64));
}
export function lightToneDelta(
  mode: number,
  x: number,
  y: number,
  organ: number,
  ramp: number,
  isRim: boolean,
  light: LightUniform,
): number {
  if (mode === 1) {
    if (organ === 4) return isRim ? -430 : -240;
    return isRim ? -190 : 95;
  }
  if (mode === 2) return -((260 * beamAt(x, y, light)) >> 8);
  if (mode === 3) return 260 - ((420 * lanternAt(x, y, light)) >> 8);
  if (mode === 4)
    return (
      140 -
      (isRim ? 210 : 0) -
      (ramp === 4 || ramp === 5 ? 240 : 0) -
      shimmer(y, light)
    );
  if (mode === 5) return isRim ? -420 : 380;
  return 0;
}
export function plantLight(
  c: number,
  x: number,
  y: number,
  organ: number,
  ramp: number,
  isRim: boolean,
  grain: number,
  light: LightUniform,
) {
  const mode = light[0]!;
  if (mode === 1 && organ === 4 && isRim && grain < 96) return PALETTE[13]!;
  if (mode === 3) {
    const fall = lanternAt(x, y, light);
    if (organ === 2 && grain < fall >> 3) return PALETTE[13]!;
    return mixInk(c, PALETTE[13]!, fall >> 2);
  }
  if (mode === 4) {
    const bright = isRim || ramp === 4 || ramp === 5;
    return mixInk(
      c,
      bright ? PALETTE[24]! : PALETTE[25]!,
      88 + shimmer(y, light),
    );
  }
  if (mode === 5 && isRim)
    return mixInk(c, grain < 48 ? PALETTE[13]! : PALETTE[17]!, 212);
  return c;
}
export function groundLight(
  c: number,
  x: number,
  y: number,
  light: LightUniform,
) {
  const mode = light[0]!;
  const grain = NOISE[(x & 63) + 64 * (y & 63)]!;
  if (mode === 2) {
    const beam = beamAt(x, y, light);
    if (grain < beam)
      return mixInk(c, grain < 48 ? PALETTE[13]! : PALETTE[14]!, beam >> 2);
  }
  if (mode === 3) {
    const fall = lanternAt(x, y, light);
    return mixInk(c, PALETTE[13]!, (fall * (96 + (light[5]! >> 3))) >> 8);
  }
  if (mode === 4) {
    const night = mixInk(c, PALETTE[7]!, 144);
    return mixInk(night, PALETTE[25]!, 14 + shimmer(y, light));
  }
  if (mode === 5) {
    const dx = x - ((light[6]! * 3) >> 2),
      dy = y - (light[7]! >> 2);
    const radius = Math.max(5, Math.min(light[6]!, light[7]!) >> 3);
    const band = Math.trunc(
      Math.abs(dx * dx + dy * dy - radius * radius) / radius,
    );
    return mixInk(
      c,
      PALETTE[17]!,
      Math.max(0, 70 + (light[5]! >> 3) - band * 3),
    );
  }
  return c;
}
/** Tint aura and particle marks under atmospheric light modes without altering UI rings or tethers. */
export function markLight(
  c: number,
  x: number,
  y: number,
  light?: LightUniform,
): number {
  if (!light) return c;
  const mode = light[0]!;
  if (mode === 0) return c;
  if (mode === 1) return mixInk(c, PALETTE[13]!, 28);
  if (mode === 2) {
    const beam = beamAt(x, y, light);
    return mixInk(c, PALETTE[13]!, beam >> 2);
  }
  if (mode === 3) {
    const fall = lanternAt(x, y, light);
    const darkened = mixInk(c, PALETTE[0]!, Math.max(0, 128 - (fall >> 1)));
    return mixInk(darkened, PALETTE[13]!, fall >> 2);
  }
  if (mode === 4) {
    return mixInk(c, PALETTE[25]!, 96 + (shimmer(y, light) >> 1));
  }
  if (mode === 5) {
    const dimmed = mixInk(c, PALETTE[0]!, 96);
    return mixInk(dimmed, PALETTE[17]!, 72);
  }
  return c;
}
// Reuse the working planes, but never expose them to callers retaining a frame.
let slots = new Uint32Array(0),
  stamps = new Uint32Array(0),
  frameStamp = 0,
  lastWordsLen = 512;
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
  lit.stipple = (field, strength, spec) =>
    stippleReference(lit, field, spec, strength);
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

const AURA_SEED = 0x51a7;
function lattice(x: number, y: number) {
  return NOISE[(x & 63) + 64 * (y & 63)]! / 255;
}
function S(v: number) {
  return smooth(0, 1, v);
}
function n(x: number, y: number) {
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
interface Output {
  density: number;
  energy: number;
  ramp: Ramp;
  detail: number;
  fall: number;
  hueGrain: number;
}
interface ReferenceField extends Field {
  grid?: HeatGrid;
}
type Primitive = (
  f: ReferenceField,
  x: number,
  y: number,
  d: number,
  out: Output,
) => void;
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
export function stippleReference(
  put: Plot,
  f: ReferenceField,
  spec: FieldSpec,
  strength = 1,
) {
  const { shape, p, R, ramp, kind } = f,
    { growth, footX, footY, bend, plate } = p;
  const { bounds: b } = plate,
    reach = plate.reach * growth;
  const cache = plantSamples(f, strength);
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
  const primitive = primitives[spec.primitive];
  const limit = spec.primitive === "plume" ? 1.5 * R : R;
  if (spec.primitive === "plume") f.grid = heatGridReference(f, cache, limit);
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
      primitive(f, data[i + 1]!, ly, data[i + 2]!, out);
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

export function heatGridReference(f: Field, cache: Samples, H: number) {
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
const plume: Primitive = ({ grid, kind }, x, y, _d, out) => {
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
const veil: Primitive = (f, x, y, d, out) => {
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
const haloField: Primitive = (f, x, y, d, out) => {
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

const contour: Primitive = (f, x, y, d, out) => {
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

const primitives = { plume, veil, halo: haloField, contour };
