import { clamp, smooth } from "./raster.ts";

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
  const bloom = targetBloom * smooth(0.64, 0.98, onto);
  const cotyledon = smooth(0.13, 0.2, onto) * (1 - smooth(0.22, 0.34, onto));
  const cupScale = 0.56 + 0.44 * smooth(0.62, 0.96, onto);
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
      const start = 0.62 + (0.14 * rank) / denom;
      return clamp((onto - start) / 0.24);
    },
  };
}
