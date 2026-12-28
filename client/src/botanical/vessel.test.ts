import { expect, test } from "bun:test";
import type {
  AdornmentSpec,
  AccentType,
  StructureType,
} from "../spacetime/arrangements.ts";
import { vesselLayout, bakeVesselPlates } from "./vessel.ts";
import { ROOT_X, ROOT_Y, type Plate } from "./raster.ts";
import { generateSoilBed } from "./bed.ts";
import { PALETTE } from "./inks.ts";
import { expandInstances, materialAt } from "./placement.ts";
import { PlateCache } from "./plates.ts";
import { parsePlantTraits } from "./traits.ts";

test("brook has deep water, shallow ripples, flowering pads and bank sedges", () => {
  const width = 640;
  const pixels = generateSoilBed(width, 320);
  const colors = new Set(pixels);
  for (const color of colors) expect(PALETTE.includes(color)).toBeTrue();
  for (const index of [1, 7, 25, 24, 12, 9, 10, 11, 20])
    expect(colors.has(PALETTE[index]!), `ink ${index}`).toBeTrue();
  expect(
    pixels.some(
      (c, i) =>
        c === PALETTE[10] &&
        pixels[i - width] === PALETTE[11] &&
        pixels[i + width] === PALETTE[25],
    ),
  ).toBeTrue();
  expect(
    pixels.some(
      (c, i) => c === PALETTE[20] && pixels[i + width] === PALETTE[10],
    ),
  ).toBeTrue();
  expect(
    pixels.some(
      (c, i) =>
        c === PALETTE[5] &&
        pixels[i + width] === PALETTE[4] &&
        pixels[i + 2 * width] === PALETTE[7],
    ),
  ).toBeTrue();
});

test("four fountain cuts keep every planted foot behind the lip at both depths", () => {
  const adornment = adorned("fountain");
  const cache = new PlateCache();
  for (const count of [28, 36, 40]) {
    const constituents = Array.from({ length: count }, (_, i) =>
      parsePlantTraits(undefined, i),
    );
    for (const scale of [0.8, 1.06]) {
      const hashes = new Map<number, bigint>();
      for (const seed of [0, 1, 2, 3, -1, -2, -3]) {
        // Trait parsing normally coerces seeds to unsigned integers.
        const traits = { ...parsePlantTraits(undefined, seed), seed };
        const [back, ...parts] = expandInstances(
          [
            {
              id: "pool",
              x: 120,
              y: 200,
              traits,
              constituents,
              adornment,
              scale,
            },
          ],
          cache,
        );
        const front = parts.pop()!;
        checkMargins(back!.plate, front.plate);
        const hash = Bun.hash(front.plate.texels, Bun.hash(back!.plate.texels));
        if (seed < 0) expect(hashes.get(-seed)).toBe(hash);
        else hashes.set(seed, hash);
        expect(parts).toHaveLength(count);
        for (const stem of parts) {
          const qx = ROOT_X + stem.footX - front.footX;
          const qy = ROOT_Y + stem.footY - front.footY;
          expect(materialAt(front.plate, qx, qy)).not.toBe(0);
        }
      }
      expect(new Set(hashes.values()).size).toBe(4);
    }
  }
});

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

const types: StructureType[] = ["trough", "arch", "fountain", "parterre"];
function adorned(type: AdornmentSpec["container"]["type"]): AdornmentSpec {
  return { ...inherited, container: { ...inherited.container, type } };
}

test("legacy installations resolve by seed and legal structures override it", () => {
  for (const [seed, type] of types.entries()) {
    expect(vesselLayout(adorned("urn"), 24, 1, seed)).toMatchObject({
      type,
      tier: 4,
      urn: false,
      material: "stone",
      structure: { type, grand: false },
    });
    expect(vesselLayout(adorned(type), 24, 1, seed + 1).type).toBe(type);
  }
});

test("vessels widen continuously, grow taller within each rung, then plateau at forty", () => {
  let previous = vesselLayout(undefined, 2, 1);
  for (let count = 3; count <= 60; count++) {
    const current = vesselLayout(undefined, count, 1);
    if (count <= 40) {
      expect(current.width).toBeGreaterThan(previous.width);
      expect(current.mouth).toBeGreaterThanOrEqual(previous.mouth);
      if (current.type === previous.type && current.tier === previous.tier)
        expect(current.height).toBeGreaterThan(previous.height);
    } else
      expect(current).toMatchObject({
        width: 62,
        mouth: 59,
        top: -46,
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
  for (let count = 2; count <= 23; count++)
    for (const scale of [0.8, 0.865, 0.93, 0.995, 1.06])
      for (const type of accents) {
        const { back, front } = bakeVesselPlates(
          { ...inherited, accent: { ...inherited.accent, type } },
          count,
          42,
          scale,
        );
        checkMargins(back, front);
      }
});

function checkMargins(back: Plate, front: Plate) {
  for (const { bounds } of [back, front]) {
    expect(bounds.maxX).toBeGreaterThan(bounds.minX);
    expect(bounds.minX).toBeGreaterThanOrEqual(8);
    expect(bounds.maxX).toBeLessThanOrEqual(151);
    expect(bounds.minY).toBeGreaterThanOrEqual(8);
    expect(bounds.maxY).toBeLessThanOrEqual(ROOT_Y + 1);
  }
}

test("structure plates fit at every depth and gain their full backdrops at 36", () => {
  const heights = { trough: 167, arch: 167, fountain: 83, parterre: 124 };
  for (const type of types) {
    for (const count of [15, 23, 24, 35, 36, 40]) {
      if (count < 24 && type !== "trough") continue;
      for (const scale of [0.8, 0.865, 0.93, 0.995, 1.06]) {
        const { back, front } = bakeVesselPlates(
          adorned(type),
          count,
          42,
          scale,
        );
        checkMargins(back, front);
        const reach = heights[type] * scale;
        if (count >= 36) expect(Math.abs(back.reach - reach)).toBeLessThan(1.5);
        else expect(back.reach).toBeLessThan(reach - 2);
      }
    }
  }
});

test("grand parterre finials sit only on the paired obelisks and bollards", () => {
  const { back, front } = bakeVesselPlates(adorned("parterre"), 40, 42, 1);
  function checkPair(plate: Plate, h: number, half: number) {
    const center = (ROOT_Y - h) * plate.width + ROOT_X;
    expect(plate.texels[center]).toBe(0);
    expect(plate.texels[center - half]).not.toBe(0);
    expect(plate.texels[center + half]).not.toBe(0);
  }
  checkPair(back, 122, 57);
  checkPair(front, 38, 59);
});
