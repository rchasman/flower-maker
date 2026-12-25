import { ROOT_X, ROOT_Y, TILE_W, type Plate } from "./bake.ts";
import { PALETTE } from "./inks.ts";
import { grainAt } from "./noise.ts";
import { clamp } from "./raster.ts";
import { swayOffset } from "./wind.ts";
import type { Press, PressView, PressFrame } from "./press.ts";
const perpX = Float32Array.from(
  { length: 256 },
  (_, i) => -Math.sin((i * 6.2831853) / 255),
);
const perpY = Float32Array.from({ length: 256 }, (_, i) =>
  Math.cos((i * 6.2831853) / 255),
);
function resolve(
  m: number,
  qx: number,
  qy: number,
  seed: number,
  grain: number,
  glow: number,
  ramps: Uint32Array,
) {
  const organ = (m >>> 12) & 15,
    ramp = (m >>> 8) & 7,
    angle = (m >>> 16) & 255;
  const x = perpX[angle]!,
    y = perpY[angle]!,
    sun = -0.6 * x - 0.8 * y;
  let tone = (m & 255) / 255 - 0.072 * sun + 0.05 * (qy / 192 - 0.5);
  if (grain < glow * 0.38) return PALETTE[13]!;
  if (organ === 2 && tone > 0.84) return PALETTE[6]!;
  if (organ === 1) tone *= 0.62;
  else if (tone < 0.65) tone *= 0.8;
  tone -= ((m >>> 24) / 255) * 0.42;
  const threshold =
    organ <= 3
      ? 0.5 + 0.46 * Math.sin((qx * x + qy * y) * 2.37 + (seed & 7))
      : grain;
  const shade = clamp(tone) * 3,
    step = Math.floor(shade);
  return ramps[4 * ramp + step + Number(shade - step > threshold)]!;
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
  const { width, height } = view,
    sx = Math.round(frame.shakeX ?? 0),
    sy = Math.round(frame.shakeY ?? 0);
  for (let i = 0; i < frame.instances.length; i++) {
    const p = frame.instances[i]!,
      plate = plates[p.tile] ?? p.plate,
      { growth, alpha, seed } = p;
    if (growth <= 0 || alpha <= 0) continue;
    const { bounds: b, texels, ramps } = plate;
    const left = Math.ceil((b.minX - ROOT_X - 0.5) * growth),
      right = Math.ceil((b.maxX - ROOT_X + 0.5) * growth);
    const top = Math.ceil((b.minY - ROOT_Y - 0.5) * growth),
      bottom = Math.ceil((b.maxY - ROOT_Y + 0.5) * growth);
    for (let v = top; v < bottom; v++) {
      const y = p.footY + sy + v;
      if (y < 0 || y >= height) continue;
      const qy = ROOT_Y + Math.floor(v / growth + 0.5),
        x0 = p.footX + sx + swayOffset(p.bend, plate.reach * growth, -v);
      for (let u = Math.max(left, -x0); u < Math.min(right, width - x0); u++) {
        const qx = ROOT_X + Math.floor(u / growth + 0.5),
          m = texels[qy * TILE_W + qx]!;
        if (!m) continue;
        const grain = grainAt(qx, qy, seed);
        if (grain >= alpha) continue;
        const index = y * width + x0 + u;
        visibility[index] = i + 1;
        outPixels[index] = resolve(m, qx, qy, seed, grain, p.glow, ramps);
      }
    }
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
