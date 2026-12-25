import { clamp, smooth } from "./raster.ts";

// Shared by the classic and exotic samplers. Compute once per head, since
// different ranks on the same plant can be several stages apart.
export function anthesis(opening: number) {
  const open = opening >= 0.999 ? 1 : clamp(opening);
  const outer = smooth(0.1, 0.72, open),
    middle = smooth(0.25, 0.86, open),
    inner = smooth(0.42, 0.98, open);
  return {
    open,
    outer,
    middle,
    inner,
    // Layers are stored shortest (innermost) first. A single layer is outer.
    layer(index: number, last: number) {
      if (index === last) return outer;
      return index === 0 ? inner : middle;
    },
    twist: (1 - smooth(0.15, 0.92, open)) ** 2 * 0.65,
    pollen: smooth(0.45, 0.92, open),
    flare: 0.34 + 0.66 * (0.68 * outer + 0.32 * middle),
  };
}
export type Anthesis = ReturnType<typeof anthesis>;

export interface Pose {
  readonly onto: number;
  readonly height: number;
  readonly fan: number;
  readonly bloom: number;
  readonly cotyledon: number;
  readonly shootOnly: boolean;
  readonly cupScale: number;
  leafAge(level: number, levels: number): number;
  opening(rank: number, total: number): number;
}

export function ontogenyPose(
  rawOnto: number,
  fullHeight: number,
  targetBloom: number,
): Pose {
  const onto = clamp(rawOnto);
  if (onto >= 0.999) {
    return {
      onto: 1,
      height: fullHeight,
      fan: 1,
      bloom: targetBloom,
      cotyledon: 0,
      shootOnly: false,
      cupScale: 1,
      leafAge: () => 1,
      opening: () => 1,
    };
  }
  const height = Math.max(4, fullHeight * smooth(0.06, 0.66, onto));
  const fan = smooth(0.46, 0.72, onto);
  const bloom = targetBloom * smooth(0.55, 1, onto);
  const cotyledon = smooth(0.13, 0.2, onto) * (1 - smooth(0.22, 0.34, onto));
  const cupScale = anthesis(bloom).flare;
  return {
    onto,
    height,
    fan,
    bloom,
    cotyledon,
    shootOnly: onto < 0.13,
    cupScale,
    leafAge(level: number, levels: number) {
      const denom = Math.max(1, levels - 1);
      const start = 0.14 + (0.5 * level) / denom;
      return clamp((onto - start) / 0.28);
    },
    opening(rank: number, total: number) {
      const denom = Math.max(1, total - 1);
      const start = 0.55 + (0.14 * rank) / denom;
      return smooth(start, start + 0.31, onto);
    },
  };
}
