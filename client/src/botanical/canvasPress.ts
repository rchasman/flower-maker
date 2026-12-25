import { ROOT_X, ROOT_Y, TILE_H, TILE_W, type Plate } from "./bake.ts";
import { PALETTE } from "./inks.ts";
import {
  ARCHIVAL_LIGHT,
  groundLight,
  lightToneDelta,
  plantLight,
  mixInk,
  type LightUniform,
} from "./lighting.ts";
import { grainAt } from "./noise.ts";
import { instanceBounds, type Instance } from "./placement.ts";
import { clamp, hash } from "./raster.ts";
import { swayOffset } from "./wind.ts";
import type { Press, PressView, PressFrame } from "./press.ts";
const perpX = Float32Array.from(
  { length: 256 },
  (_, i) => -Math.sin((i * 6.2831853) / 255),
);
const perpY = Float32Array.from({ length: 256 }, (_, i) =>
  Math.cos((i * 6.2831853) / 255),
);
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
  const x = perpX[angle]!,
    y = perpY[angle]!,
    sun = -0.6 * x - 0.8 * y;
  let tone = (m & 255) / 255 - 0.072 * sun + 0.05 * (qy / 192 - 0.5);
  const outline = organ === 2 && tone > 0.84;
  if (organ === 1) tone *= 0.62;
  else if (tone < 0.65) tone *= 0.8;
  tone -= ((m >>> 24) / 255) * 0.42;
  const threshold =
    organ <= 3
      ? 0.5 + 0.46 * Math.sin((qx * x + qy * y) * 2.37 + (seed & 7))
      : grain;
  const shade = clamp(tone) * 3,
    step = Math.floor(shade);
  const archival = step + Number(shade - step > threshold);
  const distance = Math.ceil((3 * tone - threshold) * 1024);
  return (
    (distance << 16) |
    (organ << 12) |
    (ramp << 8) |
    (Number(m >>> 24 > 190 || Math.abs(qx - ROOT_X) < 3) << 4) |
    (Number(outline) << 2) |
    archival |
    8
  );
}
const engravings = new WeakMap<
  Plate,
  {
    seed: number;
    words: Uint32Array<ArrayBuffer>;
    crownX: number;
    crownY: number;
  }
>();
export function engravedPlate(plate: Plate, seed: number) {
  const hit = engravings.get(plate);
  if (hit?.seed === seed) return hit;
  const words = new Uint32Array(TILE_W * TILE_H);
  const { bounds: b, texels } = plate;
  let sumX = 0,
    sumY = 0,
    petals = 0;
  for (let y = b.minY; y <= b.maxY; y++)
    for (let x = b.minX; x <= b.maxX; x++) {
      const i = y * TILE_W + x,
        m = texels[i]!;
      if (((m >>> 12) & 15) === 4) {
        sumX += x;
        sumY += y;
        petals++;
      }
      if (m) words[i] = engrave(m, x, y, seed, grainAt(x, y, seed));
    }
  const engraving = {
    seed,
    words,
    crownX: petals ? Math.round(sumX / petals) : ROOT_X,
    crownY: petals ? Math.round(sumY / petals) : b.minY,
  };
  engravings.set(plate, engraving);
  return engraving;
}
const patterns = [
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
const pearls = [0xffc4acff, 0xff7ae4ff, 0xff96e6c1, 0xffffc6b9];

// Quantize once per instance, before the CPU and GPU paths diverge.
export function plantEffects(p: Instance, light?: LightUniform) {
  const a = p.ambience;
  const pattern = Math.max(0, patterns.indexOf(a?.bioPattern ?? ""));
  const pulse = Math.round(clamp(p.pulse ?? 0) * 255);
  // Untimed plate previews retain their original palette.
  const strength = light ? Math.round(clamp(a?.iridescence ?? 0) * 255) : 0;
  const phase =
    strength && light ? (light[1]! + Math.round(p.bend * 2)) & 255 : 0;
  return {
    pattern,
    pulse,
    color: a?.bioColor ?? PALETTE[13]!,
    strength,
    phase,
  };
}
function bioMask(
  pattern: number,
  pulse: number,
  organ: number,
  m: number,
  rim: boolean,
  qx: number,
  qy: number,
  engraving: ReturnType<typeof engravedPlate>,
  phase: number,
) {
  switch (pattern) {
    case 1:
    case 2:
      return organ < 4 ? pulse >> 1 : pulse;
    case 3:
      return m & 16 ? pulse : 0;
    case 4:
    case 8: {
      const cell =
        Math.imul(qx >> 1, 73856093) ^
        Math.imul(qy >> 1, 19349663) ^
        engraving.seed;
      return (hash(cell) & 255) < 28 ? pulse : 0;
    }
    case 5:
      return rim ? pulse : 0;
    case 6: {
      const dx = qx - engraving.crownX,
        dy = qy - engraving.crownY;
      return ((dx * dx + dy * dy - phase) & 63) < 16 ? pulse : 0;
    }
    case 7:
      return ((qx + qy + (phase >> 1)) & 15) < 5 ? pulse : 0;
    case 9:
      return (((qx ^ qy) + (phase >> 1)) & 15) < 5 ? pulse : 0;
    default:
      return 0;
  }
}
function resolve(
  m: number,
  qx: number,
  qy: number,
  plate: Plate,
  x: number,
  y: number,
  grain: number,
  light: LightUniform,
  effects: ReturnType<typeof plantEffects>,
  engraving: ReturnType<typeof engravedPlate>,
) {
  const mode = light[0]!,
    organ = (m >>> 12) & 15,
    ramp = (m >>> 8) & 7;
  const { texels, ramps } = plate;
  const i = qy * TILE_W + qx;
  const rim =
    (mode === 1 ||
      mode === 4 ||
      mode === 5 ||
      effects.pattern === 5 ||
      (effects.strength > 0 && organ === 4)) &&
    (qx === 0 ||
      qy === 0 ||
      qx === TILE_W - 1 ||
      qy === TILE_H - 1 ||
      !texels[i - 1] ||
      !texels[i + 1] ||
      !texels[i - TILE_W] ||
      !texels[i + TILE_W]);
  const { pattern, pulse, color, strength, phase } = effects;
  const mask =
    pattern && pulse && organ >= 2
      ? bioMask(pattern, pulse, organ, m, rim, qx, qy, engraving, light[1]!)
      : 0;
  const delta =
    lightToneDelta(mode, x, y, organ, ramp, rim, light) - ((mask * 320) >> 8);
  const step =
    delta === 0 ? m & 3 : clamp(((m >> 16) + 3 * delta + 1023) >> 10, 0, 3);
  const c = m & 4 && delta >= 0 ? PALETTE[6]! : ramps[4 * ramp + step]!;
  let ink = plantLight(c, x, y, organ, ramp, rim, grain, light);
  if (grain < (mask * 160) >> 8) ink = mixInk(ink, color, (mask * 190) >> 8);
  if (strength && organ === 4 && (rim || grain < (strength * 96) >> 8)) {
    const pearl = pearls[((qx + qy * 2 + phase) >> 3) & 3]!;
    ink = mixInk(ink, pearl, (strength * 140) >> 8);
  }
  return ink;
}
export function composeFrame(
  outPixels: Uint32Array,
  visibility: Uint32Array,
  view: PressView,
  ground: Uint32Array,
  plates: readonly Plate[],
  frame: PressFrame,
) {
  outPixels.set(ground);
  visibility.fill(0);
  const light = frame.light ?? ARCHIVAL_LIGHT;
  const { width, height } = view,
    sx = Math.round(frame.shakeX ?? 0),
    sy = Math.round(frame.shakeY ?? 0);
  for (let i = 0; i < frame.instances.length; i++) {
    const p = frame.instances[i]!,
      plate = plates[p.tile] ?? p.plate,
      { growth, alpha, seed } = p;
    if (growth <= 0 || alpha <= 0) continue;
    const engraving = engravedPlate(plate, seed);
    const effects = plantEffects(p, frame.light);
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
        visibility[index] = i + 1;
        outPixels[index] =
          grain < p.glow * 0.38
            ? PALETTE[13]!
            : resolve(
                m,
                qx,
                qy,
                plate,
                x0 + u,
                y,
                Math.floor(grain * 256),
                light,
                effects,
                engraving,
              );
      }
    }
  }
  if (light[0]! >= 2)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        if (!visibility[index])
          outPixels[index] = groundLight(ground[index]!, x, y, light);
      }
  for (const m of frame.marks ?? [])
    if (!m.groundOnly || !visibility[m.index]) outPixels[m.index] = m.color;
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
