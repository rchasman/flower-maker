import type { Plate } from "./bake.ts";
import type { Instance } from "./placement.ts";
import { clamp } from "./raster.ts";
import type { LightUniform } from "./lighting.ts";
import { auraPlantLight, NO_AURA_LIGHT } from "./auraLight.ts";
import { getKernels } from "./bloodWasm.ts";
import { inkRamp, unpackRgb, PALETTE } from "./inks.ts";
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

interface EngravedPlate {
  seed: number;
  bioPattern: string;
  words: Uint32Array<ArrayBuffer>;
  fields: Uint32Array<ArrayBuffer>;
  crownX: number;
  crownY: number;
}
const engravings = new WeakMap<Plate, EngravedPlate>();
export function engravedPlate(
  plate: Plate,
  seed: number,
  bioPattern = "",
): EngravedPlate {
  const engrave = getKernels().engrave;
  if (!engrave) throw new Error("Blood botanical kernels not initialized");
  const hit = engravings.get(plate);
  if (hit?.seed === seed && hit.bioPattern === bioPattern) return hit;
  const engraving = engrave(plate, seed, bioPattern);
  engravings.set(plate, engraving);
  return engraving;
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
export function composeFrame(
  outPixels: Uint32Array,
  visibility: Uint32Array,
  view: PressView,
  ground: Uint32Array,
  plates: readonly Plate[],
  frame: PressFrame,
): void {
  const compose = getKernels().compose;
  if (!compose) throw new Error("Blood botanical kernels not initialized");
  compose(outPixels, visibility, view, ground, plates, frame);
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
