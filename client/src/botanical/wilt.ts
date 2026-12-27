import { packRgba } from "./inks.ts";
import { mixInk } from "./lighting.ts";
import { clamp } from "./raster.ts";
import type { PlantTraits } from "./traits.ts";

export const DRIED_INK = packRgba(87, 55, 32);

export function wiltTraits(
  base: PlantTraits,
  wiltProgress: number,
): PlantTraits {
  const w = clamp(wiltProgress);
  const ramps = base.ramps.slice();
  const amount = Math.round(w * 118);
  // Keep the darkest outline of each foliage and petal ramp intact.
  for (let i = 0; i < 16; i++) {
    if (i % 4 !== 3) ramps[i] = mixInk(ramps[i]!, DRIED_INK, amount);
  }
  return {
    ...base,
    wilt: clamp(base.wilt + (1 - base.wilt) * w),
    bloom: Math.max(0.25, base.bloom * (1 - 0.35 * w)),
    head: {
      ...base.head,
      droop: base.head.droop + 0.55 * w,
      tilt: base.head.tilt + 0.42 * w,
    },
    leaves: { ...base.leaves, droop: base.leaves.droop + 0.52 * w },
    ramps,
    ambience: {
      ...base.ambience,
      bioIntensity: base.ambience.bioIntensity * (1 - w),
      glow: base.ambience.glow * (1 - w),
      iridescence: base.ambience.iridescence * (1 - w),
    },
  };
}

export const WILT_DURATION_MS = 1350;

export function wiltKinematics(progress: number, seed: number) {
  const p = clamp(progress, 0, 1);
  const t = clamp(p / 0.72, 0, 1);
  const wilt = t * t * (3 - 2 * t);
  const fade = Math.max(0, 2 * p - 1);
  return {
    wilt,
    alpha: 1 - fade * fade,
    growth: 1 - 0.14 * p * p,
    sag: (seed & 1 ? 1 : -1) * (12 + (seed % 7)) * (1 - (1 - wilt) ** 3),
  };
}
