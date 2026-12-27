import { expect, test } from "bun:test";
import type { AdornmentSpec, AccentType } from "../spacetime/arrangements.ts";
import { vesselLayout, bakeVesselPlates } from "./vessel.ts";
import { ROOT_Y } from "./raster.ts";

const inherited: AdornmentSpec = {
  container: {
    type: "vase",
    material: "wicker",
    color: { r: 190, g: 30, b: 42 },
  },
  base: { type: "saucer", color: { r: 70, g: 110, b: 134 } },
  accent: { type: "bow", color: { r: 220, g: 210, b: 100 } },
  mood: "grand",
};

test("installation upgrades inherited vase and saucer but preserves dye", () => {
  expect(vesselLayout(inherited, 24, 1)).toMatchObject({
    urn: true,
    base: "plinth",
    tier: 4,
    material: "ceramic",
    color: inherited.container.color,
    width: 47,
    mouth: 46,
    height: 46,
    foot: 22,
  });
});

test("vessels widen continuously, grow taller within each rung, then plateau at forty", () => {
  let previous = vesselLayout(undefined, 2, 1);
  for (let count = 3; count <= 60; count++) {
    const current = vesselLayout(undefined, count, 1);
    if (count <= 40) {
      expect(current.width).toBeGreaterThan(previous.width);
      expect(current.mouth).toBeGreaterThanOrEqual(previous.mouth);
      if (current.type === previous.type && current.base === previous.base)
        expect(current.height).toBeGreaterThan(previous.height);
    } else
      expect(current).toMatchObject({
        width: 52,
        mouth: 50,
        height: 54,
        foot: 26,
      });
    previous = current;
  }
});

test("both plates stay inside clean tile margins at every depth and accent", () => {
  const accents: AccentType[] = [
    "none",
    "bow",
    "ribbon",
    "trim",
    "twine",
    "band",
  ];
  for (let count = 2; count <= 60; count++)
    for (const scale of [0.8, 0.865, 0.93, 0.995, 1.06])
      for (const type of accents) {
        const { back, front } = bakeVesselPlates(
          { ...inherited, accent: { ...inherited.accent, type } },
          count,
          42,
          scale,
        );
        if (count >= 40) {
          // Check that the scrolls actually extend beyond the 104 px basin.
          expect(front.bounds.maxX - front.bounds.minX).toBeGreaterThan(
            120 * scale,
          );
        }
        for (const { bounds } of [back, front]) {
          expect(bounds.minX).toBeGreaterThanOrEqual(8);
          expect(bounds.maxX).toBeLessThanOrEqual(151);
          expect(bounds.minY).toBeGreaterThanOrEqual(8);
          expect(bounds.maxY).toBeLessThanOrEqual(ROOT_Y + 1);
        }
      }
});
