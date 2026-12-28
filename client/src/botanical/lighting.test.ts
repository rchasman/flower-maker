import { composeReference, lightToneDelta } from "./referenceOracle.ts";
import { PLANT_KEY } from "./emitters.ts";
import { expect, spyOn, test } from "bun:test";
import { BIO_PATTERNS } from "../data/flower-enums.ts";
import { ROOT_X, ROOT_Y, TILE_W } from "./bake.ts";
import { getKernels } from "./bloodWasm.ts";
import { composeFrame } from "./canvasPress.ts";
import { PALETTE } from "./inks.ts";
import {
  LIGHT_MODES,
  mixInk,
  packLightUniform,
  type LightMode,
} from "./lighting.ts";
import { buildMarks, unpackMarks } from "./marks.ts";
import { expandInstances } from "./placement.ts";
import { CAPACITY, PlateCache } from "./plates.ts";
import { parsePlantTraits, traitsCacheKey } from "./traits.ts";

const view = { width: 192, height: 192 };
const ground = new Uint32Array(view.width * view.height).fill(PALETTE[2]!);
const cache = new PlateCache();
const instances = expandInstances(
  [{ id: "rose", x: 100, y: 176, traits: parsePlantTraits(undefined, 47) }],
  cache,
);
const marks = {
  count: 2,
  words: Uint32Array.of(
    0x80000000,
    0xff010203,
    176 * view.width + 100,
    0xff102030,
  ),
};
function uniform(mode: LightMode, time = 0) {
  return packLightUniform({ mode, time, pointerX: 20, pointerY: 24, ...view });
}
function render(mode?: LightMode, time = 0, flowers = instances) {
  const pixels = new Uint32Array(ground.length);
  const visibility = new Uint32Array(ground.length);
  composeFrame(pixels, visibility, view, ground, cache.plates, {
    instances: flowers,
    time,
    marks,
    light: mode && uniform(mode, time),
  });
  return { pixels, visibility };
}
test("the packed lantern and opaque ink mix preserve channel order and integer precision", () => {
  expect([...uniform("lantern", 1)]).toEqual([
    3, 18, 20, 24, 2916, 63, 192, 192,
  ]);
  expect(mixInk(0x001020ff, 0x80ff8000, 0)).toBe(0xff1020ff);
  expect(mixInk(0x001020ff, 0x80ff8000, 128)).toBe(0xff87507f);
  expect(mixInk(0x001020ff, 0x80ff8000, 256)).toBe(0xffff8000);
});
test("archival preserves the original frame and the other five lights change plant inks without lighting marks", () => {
  const original = render();
  expect(render("archival").pixels).toEqual(original.pixels);
  const frames: Uint32Array[] = [];
  for (const mode of LIGHT_MODES) {
    const { pixels, visibility } = render(mode);
    expect(
      visibility.every(
        (v, i) =>
          v === original.visibility[i] ||
          (v < PLANT_KEY && original.visibility[i]! < PLANT_KEY),
      ),
    ).toBeTrue();
    expect(pixels.every(c => c >>> 24 === 255)).toBeTrue();
    for (const mark of unpackMarks(marks))
      expect(pixels[mark.index]).toBe(mark.color);
    for (const other of frames)
      expect(
        pixels.some((c, i) => visibility[i]! >= PLANT_KEY && c !== other[i]),
      ).toBeTrue();
    frames.push(pixels);
  }
});
test("lantern warms nearby soil while distant soil stays dark", () => {
  const { pixels } = render("lantern");
  expect(pixels[24 * view.width + 20]! & 255).toBeGreaterThan(
    pixels[180]! & 255,
  );
});
test("diagonal shafts drift over the ground with time", () => {
  const { pixels, visibility } = render("sunbeams");
  const later = render("sunbeams", 4).pixels;
  expect(pixels.some((c, i) => !visibility[i] && c !== later[i])).toBeTrue();
});

test("Q10 rim, beam and lantern adjustments use virtual pixel coordinates", () => {
  const light = uniform("lantern");
  expect(lightToneDelta(1, 0, 0, 4, 2, true, light)).toBe(-430);
  expect(lightToneDelta(1, 0, 0, 1, 1, false, light)).toBe(95);
  expect(lightToneDelta(2, 64, 0, 4, 2, false, light)).toBe(-260);
  expect(lightToneDelta(3, 20, 24, 2, 0, false, light)).toBe(-160);
  expect(lightToneDelta(3, 74, 24, 2, 0, false, light)).toBe(260);
  expect(lightToneDelta(4, 0, 0, 4, 4, true, light)).toBeLessThan(0);
  expect(lightToneDelta(5, 0, 0, 1, 1, true, light)).toBe(-420);
  expect(lightToneDelta(5, 0, 0, 1, 1, false, light)).toBe(380);
});

test("growing the plate cache preserves tiles and defers eviction until full", () => {
  const full = new PlateCache();
  const get = (i: number) =>
    full.get(String(i), () => ({ ...instances[0]!.plate }));
  const first = Array.from({ length: CAPACITY }, (_, i) => get(i));
  expect(full.capacity).toBe(256);
  full.setCapacity(512);
  expect(full.capacity).toBe(512);
  for (let i = CAPACITY; i < 512; i++) expect(get(i).tile).toBe(i);
  expect(first.every(slot => full.isResident(slot))).toBeTrue();
  expect(full.evictions).toBe(0);
  expect(get(0)).toBe(first[0]!);
  expect(get(512).tile).toBe(1);
  expect(full.isResident(first[1]!)).toBeFalse();
  expect(full.evictions).toBe(1);
});

test("a full frame retains the first flower when a later plate reuses its tile", () => {
  const full = new PlateCache();
  const base = parsePlantTraits(undefined, 47);
  const items = Array.from({ length: CAPACITY + 1 }, (_, i) => ({
    id: String(i),
    x: 100,
    y: 176,
    traits: {
      ...base,
      seed: base.seed + i,
      ramps: i === CAPACITY ? new Uint32Array(32).fill(0xff012345) : base.ramps,
    },
    alpha: i === 0 ? 1 : 0,
  }));
  // Share the same fixture for the first 256 slots; only the replacement is baked.
  for (const item of items.slice(0, CAPACITY))
    full.get(
      traitsCacheKey(item.traits, 1, 0, false),
      () => instances[0]!.plate,
    );
  const flowers = expandInstances(items, full);
  expect(full.plates).toHaveLength(CAPACITY);
  const pixels = new Uint32Array(ground.length);
  composeFrame(
    pixels,
    new Uint32Array(pixels.length),
    view,
    ground,
    full.plates,
    { instances: flowers, marks, light: uniform("eclipse") },
  );
  expect(pixels).toEqual(render("eclipse").pixels);
});

const flower = instances[0]!;
test("Blood composites over 256 overflow instances with reference pixels and visibility", () => {
  const blood = getKernels().blood;
  if (!blood) throw new Error("Missing Blood preload");
  const frame = {
    instances: Array.from({ length: CAPACITY + 1 }, (_, i) => ({
      ...flower,
      // Distinct engravings force LRU reuse between shadow and splat passes.
      plate: { ...flower.plate },
      seed: flower.seed + i,
      tile: -1,
      growth: 0.12,
      footX: 8 + (i % 17) * 11,
      footY: 20 + Math.floor(i / 17) * 11,
    })),
    light: uniform("eclipse"),
    marks,
  };
  const pixels = new Uint32Array(ground.length);
  const visibility = new Uint32Array(ground.length);
  const expected = new Uint32Array(ground.length);
  const expectedVis = new Uint32Array(ground.length);
  composeReference(expected, expectedVis, view, ground, [], frame);
  const stamp = spyOn(blood, "bk_ground_stamp");
  try {
    composeFrame(pixels, visibility, view, ground, [], frame);
    expect(stamp).toHaveBeenCalledTimes(1);
  } finally {
    stamp.mockRestore();
  }
  expect(visibility.some(v => v >= PLANT_KEY + CAPACITY)).toBeTrue();
  expect(visibility).toEqual(expectedVis);
  expect(pixels).toEqual(expected);
});

const caster = { ...flower, footX: 96, groundX: 96, footY: 130, groundY: 130 };
function cast(
  mode: LightMode,
  pointerX = 0,
  flowers = [caster],
  points?: ReturnType<typeof buildMarks>,
) {
  const pixels = new Uint32Array(ground.length);
  const visibility = new Uint32Array(ground.length);
  composeFrame(pixels, visibility, view, ground, cache.plates, {
    instances: flowers,
    marks: points,
    light: packLightUniform({
      mode,
      time: 0,
      pointerX,
      pointerY: 130,
      ...view,
    }),
  });
  const shadows = Array.from(visibility.keys()).filter(
    i => visibility[i] === 0x200 || visibility[i] === 0x201,
  );
  expect(shadows.length).toBeGreaterThan(0);
  return { pixels, visibility, shadows };
}
test("archival shadow darkens soil below and right, behind plants and selection rings", () => {
  const { pixels, shadows, visibility } = cast("archival");
  expect(visibility.includes(0x200)).toBeTrue();
  expect(visibility.includes(0x201)).toBeTrue();
  expect(
    shadows.every(
      i =>
        pixels[i] ===
          mixInk(ground[i]!, PALETTE[6]!, visibility[i] === 0x201 ? 112 : 56) &&
        i >= caster.footY * view.width,
    ),
  ).toBeTrue();
  expect(
    shadows.some(
      i =>
        i % view.width > caster.footX + 25 &&
        i >= (caster.footY + 10) * view.width,
    ),
  ).toBeTrue();
  const high = cast("archival", 0, [{ ...caster, footY: 58, groundY: 58 }]);
  expect(
    high.shadows.every(
      i => i >= Math.trunc((view.height * 34) / 100) * view.width,
    ),
  ).toBeTrue();
  const marks = buildMarks(view, [caster], { selectedId: caster.id });
  const ring = unpackMarks(marks).filter(
    m => m.groundOnly && m.color === PALETTE[8] && shadows.includes(m.index),
  );
  expect(ring.length).toBeGreaterThan(0);
  const marked = cast("archival", 0, [caster], marks);
  for (const m of ring) expect(marked.pixels[m.index]).toBe(m.color);
  const other = {
    ...caster,
    footX: 122,
    groundX: 122,
    footY: 166,
    groundY: 166,
  };
  const alone = cast("archival", 0, [other]);
  const together = cast("archival", 0, [other, caster]);
  const overlap = shadows.filter(i => alone.visibility[i] === PLANT_KEY);
  expect(overlap.length).toBeGreaterThan(0);
  expect(
    overlap.every(
      i =>
        together.visibility[i] === PLANT_KEY &&
        together.pixels[i] === alone.pixels[i],
    ),
  ).toBeTrue();
});
function shadowCenter(mode: LightMode, pointerX: number) {
  const { shadows } = cast(mode, pointerX);
  return shadows.reduce((sum, i) => sum + (i % view.width), 0) / shadows.length;
}
test("lantern shadows flip away from the pointer", () => {
  expect(shadowCenter("lantern", 0)).toBeGreaterThan(caster.footX + 15);
  expect(shadowCenter("lantern", view.width)).toBeLessThan(caster.footX - 15);
});
test("eclipse shadows extend below and left of the foot", () => {
  const { shadows } = cast("eclipse");
  expect(
    shadows.some(
      i =>
        i % view.width < caster.footX - 35 &&
        i >= (caster.footY + 15) * view.width,
    ),
  ).toBeTrue();
});

function petalAt(index: number) {
  const x = ROOT_X + (index % view.width) - flower.footX;
  const y = ROOT_Y + Math.floor(index / view.width) - flower.footY;
  return ((flower.plate.texels[y * TILE_W + x]! >>> 12) & 15) === 4;
}
for (const bioPattern of [...BIO_PATTERNS, ""]) {
  test(`${bioPattern || "iridescence"} animates opaque petals but not marks`, () => {
    const ambience = {
      ...flower.ambience!,
      bioPattern,
      bioColor: 0xfffedd33,
      iridescence: bioPattern ? 0 : 1,
    };
    const draw = (time: number, pulse: number) =>
      render("archival", time, [{ ...flower, ambience, pulse }]);
    const original = render();
    const { pixels, visibility } = draw(0, 1);
    expect(
      pixels.some((c, i) => c !== original.pixels[i] && petalAt(i)),
    ).toBeTrue();
    expect(pixels).toEqual(draw(0, 1).pixels);
    expect(visibility).toEqual(original.visibility);
    expect(pixels.every(c => c >>> 24 === 255)).toBeTrue();
    for (const mark of unpackMarks(marks))
      expect(pixels[mark.index]).toBe(mark.color);
    const later = draw(1, 0.3).pixels;
    expect(pixels.some((c, i) => c !== later[i] && petalAt(i))).toBeTrue();
    if (bioPattern) expect(draw(0, 0).pixels).toEqual(original.pixels);
    else
      expect(
        pixels.every((c, i) => c === original.pixels[i] || petalAt(i)),
      ).toBeTrue();
  });
}

test("cyan emission and glow never add gold to crimson and blue pigments", () => {
  const ramps = Uint32Array.from({ length: 32 }, (_, i) =>
    i < 8 ? 0xffcc4422 : 0xff2814be,
  );
  const plate = { ...flower.plate, ramps };
  const ambience = {
    ...flower.ambience!,
    bioPattern: "Whole",
    bioColor: 0xffffff00,
  };
  const { pixels, visibility } = render("archival", 0, [
    { ...flower, tile: -1, plate, ambience, pulse: 1, glow: 1 },
  ]);
  expect(visibility.some(v => v >= PLANT_KEY)).toBeTrue();
  expect(
    pixels.some((c, i) => visibility[i]! >= PLANT_KEY && c === PALETTE[13]),
  ).toBeFalse();
});

test("switching only the pattern on a shared tile resolves distinct engravings and restores the first", () => {
  const draw = (bioPattern: string) =>
    render("archival", 1, [
      {
        ...flower,
        pulse: 1,
        ambience: { ...flower.ambience!, bioPattern, bioColor: 0xffffff00 },
      },
    ]).pixels;
  const frames: ReturnType<typeof draw>[] = [];
  for (const pattern of BIO_PATTERNS) {
    const pixels = draw(pattern);
    for (const other of frames)
      expect(pixels.some((c, i) => c !== other[i])).toBeTrue();
    frames.push(pixels);
  }
  expect(draw(BIO_PATTERNS[0])).toEqual(frames[0]!);
});

test("directional and all-around auras light the plant, not the background or marks", () => {
  const original = render("archival");
  const frames = [original.pixels];
  for (const aura of [
    "Flame",
    "Frost",
    "Electric",
    "Void",
    "Moonlight",
    "Prismatic",
  ]) {
    const draw = () =>
      render("archival", 17, [
        { ...flower, ambience: { ...flower.ambience!, aura } },
      ]).pixels;
    const pixels = draw();
    expect(pixels).toEqual(draw());
    expect(
      pixels.every(
        (c, i) =>
          c >>> 24 === 255 &&
          (original.visibility[i]! >= PLANT_KEY || c === original.pixels[i]),
      ),
    ).toBeTrue();
    for (const mark of unpackMarks(marks))
      expect(pixels[mark.index]).toBe(mark.color);
    for (const other of frames)
      expect(pixels.some((c, i) => petalAt(i) && c !== other[i])).toBeTrue();
    frames.push(pixels);
  }
});
