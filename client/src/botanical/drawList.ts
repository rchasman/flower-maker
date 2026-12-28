import { plantCasts } from "./emitters.ts";
import { ROOT_X, ROOT_Y } from "./bake.ts";
import { plantEffects } from "./canvasPress.ts";
import type { Instance } from "./placement.ts";
import type { PressFrame } from "./press.ts";
import { swayOffset } from "./wind.ts";

// Plant headers precede all column indices and interleaved (row, sway) pairs.
// Word offsets are shared by press.wgsl and the Blood compositor.
export const PLANT_WORDS = 20;
let bounds = new Int32Array(0);

export function packDrawList(
  frame: PressFrame,
  storage: Int32Array<ArrayBuffer>,
  visit?: (p: Instance) => void,
  packOnOverflow = false,
) {
  const { instances, shakeX = 0, shakeY = 0 } = frame;
  // Geometry is sampled on the CPU once per column and row, not per pixel.
  // This preserves the same half-pixel decisions for scale and wind on all GPUs.
  const headers = PLANT_WORDS * instances.length;
  if (bounds.length < instances.length * 4)
    bounds = new Int32Array(instances.length * 8);
  let size = headers,
    maxWidth = 1,
    maxHeight = 1,
    maxCasts = 0;
  for (let i = 0; i < instances.length; i++) {
    const { plate, growth, alpha } = instances[i]!,
      b = plate.bounds,
      j = 4 * i;
    // Same half-pixel bounds as placement.instanceBounds, without temporary objects.
    const left = Math.ceil((b.minX - ROOT_X - 0.5) * growth),
      top = Math.ceil((b.minY - ROOT_Y - 0.5) * growth),
      right = Math.ceil((b.maxX - ROOT_X + 0.5) * growth),
      bottom = Math.ceil((b.maxY - ROOT_Y + 0.5) * growth);
    bounds[j] = left;
    bounds[j + 1] = top;
    bounds[j + 2] = right;
    bounds[j + 3] = bottom;
    if (growth <= 0 || alpha <= 0 || right <= left || bottom <= top) continue;
    size += right - left + 2 * (bottom - top);
    maxWidth = Math.max(maxWidth, right - left);
    maxHeight = Math.max(maxHeight, bottom - top);
  }
  const words = size > storage.length ? new Int32Array(size * 2) : storage;
  const overflow = instances.some(p => p.tile < 0);
  let cursor = headers;
  for (let i = 0; (packOnOverflow || !overflow) && i < instances.length; i++) {
    const p = instances[i]!,
      k = PLANT_WORDS * i;
    const j = 4 * i,
      left = bounds[j]!,
      top = bounds[j + 1]!,
      right = bounds[j + 2]!,
      bottom = bounds[j + 3]!;
    const { tile, seed, growth, plate } = p;
    words[k + 6] = 0;
    if (growth <= 0 || p.alpha <= 0 || right <= left || bottom <= top) continue;
    visit?.(p);
    words[k] = p.footX + Math.round(shakeX);
    words[k + 1] = p.footY + Math.round(shakeY);
    words[k + 2] = tile;
    words[k + 3] = seed;
    words[k + 4] = left;
    words[k + 5] = top;
    words[k + 6] = right - left;
    words[k + 7] = bottom - top;
    words[k + 8] = cursor;
    // Alpha can reach 256. Keep it in the low half of the threshold word.
    const alpha = Math.ceil(p.alpha * 256 - 0.5);
    const {
      pattern,
      pulse,
      color,
      strength,
      phase,
      glow,
      bioCore,
      auraInk,
      auraParams,
    } = plantEffects(p, frame.light, frame.time);
    words[k + 9] = alpha | (glow << 16);
    words[k + 10] = pulse | (pattern << 8) | (phase << 16) | (strength << 24);
    words[k + 11] = color;
    words[k + 12] = bioCore;
    words[k + 13] = auraInk;
    words[k + 14] = auraParams;
    const groundY = p.groundY + Math.round(shakeY);
    words[k + 19] = groundY;
    words.set(
      plantCasts(i, p.id, words[k]!, groundY, frame.light, frame.emitters),
      k + 15,
    );
    if (maxCasts < 3) {
      let casts = 0;
      for (let slot = 0; slot < 3; slot++)
        if ((words[k + 15 + slot]! >>> 16) & 255) casts++;
      maxCasts = Math.max(maxCasts, casts);
    }
    for (let u = left; u < right; u++)
      words[cursor++] = ROOT_X + Math.floor(u / growth + 0.5);
    for (let v = top; v < bottom; v++) {
      words[cursor++] = ROOT_Y + Math.floor(v / growth + 0.5);
      words[cursor++] = swayOffset(p.bend, plate.reach * growth, -v);
    }
  }
  return { words, cursor, maxWidth, maxHeight, maxCasts, overflow };
}
