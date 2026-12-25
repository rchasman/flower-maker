import { expect, test } from "bun:test";
import { composeFrame } from "./canvasPress.ts";
import { PALETTE } from "./inks.ts";
import {
  LIGHT_MODES,
  lightToneDelta,
  mixInk,
  packLightUniform,
  type LightMode,
} from "./lighting.ts";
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
const marks = [
  { index: 0, color: 0xff010203, groundOnly: true },
  { index: 176 * view.width + 100, color: 0xff102030, groundOnly: false },
];
function uniform(mode: LightMode, time = 0) {
  return packLightUniform({ mode, time, pointerX: 20, pointerY: 24, ...view });
}
function render(mode?: LightMode, time = 0) {
  const pixels = new Uint32Array(ground.length);
  const visibility = new Uint32Array(ground.length);
  composeFrame(pixels, visibility, view, ground, cache.plates, {
    instances,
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
    expect(visibility).toEqual(original.visibility);
    expect(pixels.every(c => c >>> 24 === 255)).toBeTrue();
    for (const mark of marks) expect(pixels[mark.index]).toBe(mark.color);
    for (const other of frames)
      expect(pixels.some((c, i) => visibility[i] && c !== other[i])).toBeTrue();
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
