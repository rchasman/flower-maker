import { expect, test } from "bun:test";
import { AURA_KINDS, PARTICLE_KINDS } from "../data/flower-enums.ts";
import { packRgba, PALETTE } from "./inks.ts";
import { buildMarks, type MarkPixel } from "./marks.ts";
import { expandInstances, type Instance } from "./placement.ts";
import { PlateCache } from "./plates.ts";
import { parsePlantTraits } from "./traits.ts";

const view = { width: 320, height: 320 };
const traits = parsePlantTraits(undefined, 43);
const plant = expandInstances(
  [{ id: "rose", x: 160, y: 245, traits, bend: 4 }],
  new PlateCache(),
)[0]!;
const tint = packRgba(23, 180, 191);
function flower(aura = "", particles: string[] = []): Instance {
  // A bouquet constituent has no soil shadow to mask missing effects.
  return {
    ...plant,
    part: "front",
    ambience: {
      ...traits.ambience,
      aura,
      auraColor: tint,
      particles,
      particleColors: particles.map(() => tint),
    },
  };
}
function pixels(marks: MarkPixel[]) {
  return marks
    .map(m => m.index)
    .sort((a, b) => a - b)
    .join(",");
}
function checkFrame(marks: MarkPixel[], bounds = view) {
  expect(marks.length).toBeGreaterThan(0);
  expect(new Set(marks.map(m => m.index)).size).toBe(marks.length);
  expect(
    marks.every(
      m =>
        Number.isInteger(m.index) &&
        m.index >= 0 &&
        m.index < bounds.width * bounds.height &&
        m.color >>> 24 === 255,
    ),
  ).toBeTrue();
}
test("every aura has a distinct animated silhouette behind the plant and takes its ink", () => {
  const frames = new Set<string>();
  for (const aura of AURA_KINDS) {
    const p = flower(aura);
    const marks = buildMarks(view, [p]);
    checkFrame(marks);
    expect(marks.every(m => m.groundOnly)).toBeTrue();
    expect(marks.some(m => m.color === tint)).toBeTrue();
    frames.add(pixels(marks));
    expect(buildMarks(view, [p], { time: 1.3 })).not.toEqual(marks);
  }
  expect(frames.size).toBe(AURA_KINDS.length);
});

test("all catalog particles and extra botanical sprites move in front of the flower", () => {
  const kinds = [...PARTICLE_KINDS, "Ash", "Mist", "Dew"];
  const silhouettes = new Set<string>();
  for (const kind of kinds) {
    const p = flower("", [kind]);
    const marks = buildMarks(view, [p]);
    checkFrame(marks);
    expect(marks.every(m => !m.groundOnly)).toBeTrue();
    if (kind === "FallingPetals")
      expect(
        marks.every(m => p.plate.ramps.slice(8, 11).includes(m.color)),
      ).toBeTrue();
    else expect(marks.some(m => m.color === tint)).toBeTrue();
    silhouettes.add(pixels(marks));
    expect(pixels(buildMarks(view, [p], { time: 1.3 }))).not.toEqual(
      pixels(marks),
    );
    expect(pixels(buildMarks(view, [{ ...p, bend: -5 }]))).not.toEqual(
      pixels(marks),
    );
  }
  expect(silhouettes.size).toBe(kinds.length);
});

test("a growing shoot has green and gold motes only until completion", () => {
  const p = { ...flower(), onto: 0.52, ambience: undefined };
  const marks = buildMarks(view, [p]);
  checkFrame(marks);
  expect(new Set(marks.map(m => m.color))).toEqual(
    new Set([PALETTE[8]!, PALETTE[13]!]),
  );
  expect(pixels(buildMarks(view, [p], { time: 0.4 }))).not.toEqual(
    pixels(marks),
  );
  for (const onto of [0.99, 1, undefined])
    expect(buildMarks(view, [{ ...p, onto }])).toEqual([]);
});

test("a crown burst expands in petal and gold inks and expires at 0.9 seconds", () => {
  const frame = (age: number) =>
    buildMarks(view, [], {
      bloomBursts: [{ x: 160, y: 160, color: tint, seed: 25, age }],
    });
  const early = frame(0.08),
    late = frame(0.55);
  checkFrame(early);
  checkFrame(late);
  expect(early.some(m => m.color === tint)).toBeTrue();
  expect(early.some(m => m.color === PALETTE[13])).toBeTrue();
  const radius = (marks: MarkPixel[]) =>
    Math.max(
      ...marks.map(m =>
        Math.hypot(
          (m.index % view.width) - 160,
          Math.floor(m.index / view.width) - 160,
        ),
      ),
    );
  expect(radius(late)).toBeGreaterThan(radius(early));
  for (const age of [0.9, 1, 2]) expect(frame(age)).toEqual([]);
});

test("clipped, shaken, overlapping effects keep unique indices and preserve foreground sparks", () => {
  const tiny = { width: 32, height: 32 };
  const plants = AURA_KINDS.map(aura => ({
    ...flower(aura, [...PARTICLE_KINDS]),
    footX: 3,
    footY: plant.plate.reach * 0.78 + 3,
  }));
  const options = {
    time: 0.33,
    shakeX: -3,
    shakeY: 1,
    bloomBursts: [{ x: 12, y: 12, age: 0.1, color: tint, seed: 9 }],
  };
  const marks = buildMarks(tiny, plants, options);
  checkFrame(marks, tiny);
  expect(marks.some(m => m.groundOnly)).toBeTrue();
  for (const spark of buildMarks(tiny, [], options))
    expect(marks).toContainEqual(spark);
  expect(buildMarks(tiny, [], options).length).toBeGreaterThan(0);
});
