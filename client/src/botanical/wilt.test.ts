import { expect, test } from "bun:test";
import { ROOT_X, ROOT_Y, TILE_H, TILE_W, bakePlant } from "./bake.ts";
import { oklch, unpackRgb } from "./inks.ts";
import { parsePlantTraits } from "./traits.ts";
import { wiltKinematics, wiltTraits } from "./wilt.ts";

test("drying a luminous flower leaves its source intact and its plates unclipped", () => {
  const base = parsePlantTraits("taxonomy: {family: Rosaceae}", 365);
  Object.assign(base.ambience, {
    bioIntensity: 0.8,
    glow: 0.6,
    iridescence: 1,
  });
  const original = structuredClone(base);
  for (const w of [0.25, 0.6, 1]) {
    const dry = wiltTraits(base, w);
    expect(base).toEqual(original);
    expect(dry.wilt).toBeGreaterThan(base.wilt);
    expect(dry.bloom).toBeLessThan(base.bloom);
    expect(dry.head.droop).toBeGreaterThan(base.head.droop);
    expect(dry.head.tilt).toBeGreaterThan(base.head.tilt);
    expect(dry.leaves.droop).toBeGreaterThan(base.leaves.droop);
    const luminous: ("bioIntensity" | "glow" | "iridescence")[] = [
      "bioIntensity",
      "glow",
      "iridescence",
    ];
    for (const key of luminous) {
      expect(dry.ambience[key]).toBeLessThan(base.ambience[key]);
      if (w === 1) expect(dry.ambience[key]).toBe(0);
    }
    for (const index of [1, 5, 9, 13]) {
      expect(oklch(unpackRgb(dry.ramps[index]!)).l).toBeLessThan(
        oklch(unpackRgb(base.ramps[index]!)).l,
      );
      expect(dry.ramps[index + 2]).toBe(base.ramps[index + 2]);
    }
    const { bounds, texels } = bakePlant(dry, { scale: 1.06 });
    expect(texels[ROOT_Y * TILE_W + ROOT_X]).toBeTruthy();
    expect(bounds.minX).toBeGreaterThan(0);
    expect(bounds.minY).toBeGreaterThan(0);
    expect(bounds.maxX).toBeLessThan(TILE_W - 1);
    expect(bounds.maxY).toBeLessThan(TILE_H - 1);
  }
});

test("the stem bows before it dissolves, without reversing or overshooting", () => {
  let previous = wiltKinematics(0, 7);
  expect(previous).toEqual({ wilt: 0, growth: 1, sag: 0, alpha: 1 });
  expect(wiltKinematics(-1, 7)).toEqual(previous);
  for (let i = 1; i <= 100; i++) {
    const next = wiltKinematics(i / 100, 7);
    expect(next.wilt).toBeGreaterThanOrEqual(previous.wilt);
    expect(next.sag).toBeGreaterThanOrEqual(previous.sag);
    expect(next.growth).toBeLessThanOrEqual(previous.growth);
    expect(next.alpha).toBeLessThanOrEqual(previous.alpha);
    if (i <= 50) expect(next.alpha).toBe(1);
    if (i >= 72) expect(next.wilt).toBe(1);
    previous = next;
  }
  expect(previous).toEqual({ wilt: 1, growth: 0.86, sag: 12, alpha: 0 });
  expect(wiltKinematics(2, 7)).toEqual(previous);
  expect(wiltKinematics(1, 8).sag).toBe(-13);
});
