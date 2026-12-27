import {
  emitGround,
  emitPlant,
  NO_EMITTERS,
  plantCasts,
  PLANT_KEY,
  type Incident,
} from "./projection.ts";
import { ROOT_X, ROOT_Y, TILE_H, TILE_W, type Plate } from "./bake.ts";
import { auraPlantLight, NO_AURA_LIGHT } from "./auraLight.ts";
import { getKernels } from "./bloodWasm.ts";
import { inkRamp, unpackRgb, PALETTE } from "./inks.ts";
import {
  ARCHIVAL_LIGHT,
  groundLight,
  lightToneDelta,
  plantLight,
  mixInk,
  type LightUniform,
} from "./lighting.ts";
import { grainAt, noiseByte } from "./noise.ts";
import { instanceBounds, materialAt, type Instance } from "./placement.ts";
import { clamp, smooth, tau } from "./raster.ts";
import { swayOffset } from "./wind.ts";
import type { Press, PressView, PressFrame } from "./press.ts";
export const PERP_X = Float32Array.from(
  { length: 256 },
  (_, i) => -Math.sin((i * 6.2831853) / 255),
);
export const PERP_Y = Float32Array.from({ length: 256 }, (_, i) =>
  Math.cos((i * 6.2831853) / 255),
);
// round(atan2(ny, nx) * 8 / pi) mod 16 for normals in [-3, 3].
// prettier-ignore
export const FACE_TABLE = Uint8Array.of(
  10, 11, 11, 12, 13, 13, 14,
  9, 10, 11, 12, 13, 14, 15,
  9, 9, 10, 12, 14, 15, 15,
  8, 8, 8, 0, 0, 0, 0,
  7, 7, 6, 4, 2, 1, 1,
  7, 6, 5, 4, 3, 2, 1,
  6, 5, 5, 4, 3, 3, 2,
);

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
interface EngravedPlate {
  seed: number;
  bioPattern: string;
  words: Uint32Array<ArrayBuffer>;
  fields: Uint32Array<ArrayBuffer>;
  crownX: number;
  crownY: number;
}
const engravings = new WeakMap<Plate, EngravedPlate>();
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
export function engravedPlate(
  plate: Plate,
  seed: number,
  bioPattern = "",
): EngravedPlate {
  const hit = engravings.get(plate);
  if (hit?.seed === seed && hit.bioPattern === bioPattern) return hit;
  const accelerated = getKernels().engrave;
  const engraving = (accelerated ?? engraveReference)(plate, seed, bioPattern);
  engravings.set(plate, engraving);
  return engraving;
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
export const patterns = [
  "",
  "Whole",
  "Pulse",
  "Veins",
  "Spots",
  "Edges",
  "Rings",
  "Stripes",
  "Constellation",
  "Fractal",
];
const PEARLS = [0xffc4acff, 0xffda9bff, 0xffffc6b9, 0xff96e6c1];

// Quantize once per instance, before the CPU and GPU paths diverge.
export function plantEffects(p: Instance, light?: LightUniform, time?: number) {
  const a = p.ambience;
  const pattern = Math.max(0, patterns.indexOf(a?.bioPattern ?? ""));
  const pulse = Math.round(clamp(p.pulse ?? 0) * 255);
  const glow = Math.round(clamp(p.glow) * 255);
  const color = a?.bioColor ?? PALETTE[13]!;
  const bioCore = pattern && pulse ? inkRamp(unpackRgb(color))[0]! : color;
  // Untimed plate previews retain their original palette.
  const aura =
    a && (light || time !== undefined)
      ? auraPlantLight(a.aura, a.auraColor, p.seed, time ?? 0, a.auraSpeed)
      : NO_AURA_LIGHT;
  const auraParams =
    aura.strength | (aura.dir << 8) | (aura.lift << 16) | (aura.dim << 24);
  const strength = light ? Math.round(clamp(a?.iridescence ?? 0) * 255) : 0;
  const phase =
    strength && light ? (light[1]! + Math.round(p.bend * 2)) & 255 : 0;
  return {
    pattern,
    pulse,
    glow,
    color,
    bioCore,
    strength,
    phase,
    auraInk: aura.ink,
    auraParams,
  };
}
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
export function composeFrame(
  outPixels: Uint32Array,
  visibility: Uint32Array,
  view: PressView,
  ground: Uint32Array,
  plates: readonly Plate[],
  frame: PressFrame,
): void {
  const compose = getKernels().compose;
  if (compose)
    return compose(outPixels, visibility, view, ground, plates, frame);
  composeReference(outPixels, visibility, view, ground, plates, frame);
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
export function createCanvasPress(): Press {
  const canvas = document.createElement("canvas"),
    surface = document.createElement("canvas");
  canvas.style.imageRendering = "pixelated";
  const context = canvas.getContext("2d", { alpha: false }),
    ctx = surface.getContext("2d", { alpha: false });
  if (!context || !ctx) throw new Error("Canvas 2D unavailable");
  const plates: Plate[] = [];
  let view: PressView,
    image: ImageData,
    out: Uint32Array,
    vis: Uint32Array,
    ground: Uint32Array;
  return {
    kind: "canvas",
    canvas,
    resize(next, bed) {
      view = next;
      ground = bed;
      const { width, height } = view,
        scale = Math.max(1, Math.round(view.scale ?? 1));
      surface.width = width;
      surface.height = height;
      canvas.width = width * scale;
      canvas.height = height * scale;
      context.imageSmoothingEnabled = false;
      image = ctx.createImageData(width, height);
      out = new Uint32Array(image.data.buffer);
      vis = new Uint32Array(width * height);
    },
    upload(tile, plate) {
      plates[tile] = plate;
    },
    draw(frame) {
      composeFrame(out, vis, view, ground, plates, frame);
      ctx.putImageData(image, 0, 0);
      context.drawImage(surface, 0, 0, canvas.width, canvas.height);
    },
    destroy() {
      plates.length = 0;
      canvas.width = surface.width = 0;
      canvas.remove();
    },
  };
}
