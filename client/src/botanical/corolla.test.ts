import { expect, test } from "bun:test";
import { bakePlant } from "./bake.ts";
import { flower } from "./corolla.ts";
import { ontogenyPose } from "./ontogeny.ts";
import { Raster, ROOT_X, ROOT_Y, TILE_W } from "./raster.ts";
import { parsePlantTraits } from "./traits.ts";
import type { Form } from "./traitTables.ts";

function head(form: Form, onto = 1, seedHead = false, spec?: string) {
  const t = parsePlantTraits(spec, 47);
  t.head.form = form;
  if (seedHead) t.stage = "SeedHead";
  const raster = new Raster(t.ramps, 1);
  flower(raster, t, ontogenyPose(onto, 100, t.bloom), 0, -100, 32);
  return raster.plate;
}
const organ = (texel: number) => (texel >>> 12) & 15;
const middle = ROOT_Y - 100;

test("rose has a green hip under a petal cup and a closed, high-contrast scroll", () => {
  const { texels, bounds } = head("rose");
  const base = texels.slice((middle + 19) * TILE_W);
  expect(
    base.filter(m => organ(m) === 3 && ((m >>> 8) & 15) === 0).length,
  ).toBeGreaterThan(35);
  expect(texels.some(m => organ(m) === 5)).toBeFalse();
  const heart = [];
  for (let y = -11; y <= 0; y++)
    for (let x = -6; x <= 6; x++) {
      const m = texels[(middle + y) * TILE_W + ROOT_X + x]!;
      expect(organ(m)).toBe(4);
      heart.push(m & 255);
    }
  expect(Math.min(...heart)).toBeLessThan(46);
  expect(Math.max(...heart)).toBeGreaterThan(210);
  expect(bounds.maxY - bounds.minY).toBeGreaterThan(bounds.maxX - bounds.minX);
});

test("rosebud exposes petals above the calyx before its guards spread", () => {
  const bud = head("rose", 0.72),
    bloom = head("rose");
  expect(bud.texels.some(m => organ(m) === 4)).toBeTrue();
  expect(bud.texels.some(m => organ(m) === 3)).toBeTrue();
  expect(bud.bounds.maxX - bud.bounds.minX).toBeLessThan(
    (bloom.bounds.maxX - bloom.bounds.minX) * 0.5,
  );
  expect(organ(bloom.texels[(middle + 26) * TILE_W + ROOT_X]!)).toBe(3);
});

const forms: Form[] = [
  "rose",
  "tulip",
  "spathe",
  "lily",
  "hibiscus",
  "pompon",
  "fuchsia",
  "allium",
  "slipper",
  "banksia",
  "heliconia",
  "dandelion",
];
test("each corolla makes its own nonempty silhouette on a finite, unclipped plate", () => {
  const silhouettes = new Set<string>();
  for (const form of forms) {
    const t = parsePlantTraits(undefined, 47);
    t.head.form = form;
    const { texels, bounds, reach } = bakePlant(t, { scale: 1 });
    expect([reach, ...Object.values(bounds)].every(Number.isFinite)).toBeTrue();
    expect(
      bounds.minX > 0 &&
        bounds.maxX < 159 &&
        bounds.minY > 0 &&
        bounds.maxY < 191,
    ).toBeTrue();
    expect(texels.every(Number.isFinite)).toBeTrue();
    const face = texels.map(m => Number(organ(m) >= 3));
    expect(face.reduce((a, b) => a + b, 0)).toBeGreaterThan(150);
    const key = face.join("");
    expect(silhouettes.has(key), form).toBeFalse();
    silhouettes.add(key);
  }
});

test("seed heads replace the corolla with a dark receptacle and airy pappus", () => {
  const clock = head("rose", 1, true);
  expect(clock.texels).toEqual(head("dandelion").texels);
  expect(organ(clock.texels[middle * TILE_W + ROOT_X]!)).toBe(6);
  expect(clock.bounds.maxX - clock.bounds.minX).toBeGreaterThan(58);
  expect(clock.texels.filter(Boolean).length).toBeLessThan(1600);
});

test("pendant fuchsia keeps the anthers below its skirt", () => {
  const { texels } = head("fuchsia");
  expect(
    texels.slice((middle + 48) * TILE_W).some(m => organ(m) === 5),
  ).toBeTrue();
  expect(
    texels
      .slice(0, (middle + 48) * TILE_W)
      .some(m => organ(m) === 4 && ((m >>> 8) & 15) === 3),
  ).toBeTrue();
});

test("rose etching and dewdrops preserve the contrast of dark rolled lips", () => {
  const { texels } = head(
    "rose",
    1,
    false,
    `petals:
  layers:
    - color: {r: 10, g: 4, b: 19}
      pattern: {kind: Veins}
ornamentation: {glow: {intensity: 0.5}}`,
  );
  const petals = texels.filter(m => organ(m) === 4);
  expect(petals.some(m => ((m >>> 8) & 15) === 4)).toBeTrue();
  expect(petals.some(m => m >>> 24 === 255 && (m & 255) < 15)).toBeTrue();
  expect(
    petals.some(m => m >>> 24 > 100 && (m & 255) < 45 && (m & 255) > 15),
  ).toBeTrue();
  expect(petals.some(m => (m & 255) > 230)).toBeTrue();
});

test("distinctive organs retain their pigments at woodcut scale", () => {
  const materials: [Form, number, number][] = [
    ["tulip", 6, 6],
    ["spathe", 5, 5],
    ["lily", 4, 4],
    ["hibiscus", 5, 2],
    ["pompon", 4, 3],
    ["allium", 3, 0],
    ["slipper", 4, 3],
    ["banksia", 6, 6],
    ["heliconia", 3, 5],
  ];
  for (const [form, part, ramp] of materials) {
    const { texels } = head(form);
    expect(
      texels.filter(m => organ(m) === part && ((m >>> 8) & 15) === ramp).length,
      form,
    ).toBeGreaterThan(12);
  }
});

function openingHead(form: Form, opening: number) {
  const t = parsePlantTraits(undefined, 47);
  t.head.form = form;
  if (form === "ray") t.head.layers[0]!.count = 24;
  const r = new Raster(t.ramps, 1);
  flower(r, t, ontogenyPose(1, 100, 1), 0, -100, 48, 1, opening);
  return r.plate.texels;
}
function span(texels: Uint32Array, part: number) {
  let left = TILE_W,
    right = -1;
  texels.forEach((mark, i) => {
    if (organ(mark) !== part) return;
    left = Math.min(left, i % TILE_W);
    right = Math.max(right, i % TILE_W);
  });
  return Math.max(0, right - left + 1);
}

test("sepals swing clear of the bud and reflex below the receptacle", () => {
  const closed = openingHead("tulip", 0.1),
    peeled = openingHead("tulip", 0.5);
  expect(span(peeled, 3)).toBeGreaterThan(1.45 * span(closed, 3));
  expect(
    peeled.slice((middle + 28) * TILE_W).some(m => organ(m) === 3),
  ).toBeTrue();
});

test("crowns start with a narrow colored tip and expand without a jump", () => {
  for (const form of [
    "rose",
    "ray",
    "tulip",
    "lily",
    "iris",
  ] satisfies Form[]) {
    const widths = [0.15, 0.35, 0.55, 0.75, 0.95, 1].map(o =>
      span(openingHead(form, o), 4),
    );
    const full = widths[5]!;
    expect(widths[0]!, form).toBeGreaterThan(0);
    expect(widths[0]!, form).toBeLessThan(full * 0.23);
    for (let i = 1; i < widths.length; i++) {
      const delta = widths[i]! - widths[i - 1]!;
      expect(delta, `${form}: ${widths.join(",")}`).toBeGreaterThanOrEqual(0);
      expect(delta, `${form}: ${widths.join(",")}`).toBeLessThan(full * 0.5);
    }
    expect(widths[4]!, form).toBeGreaterThan(full * 0.94);
  }
});

test("pollen stays concealed until petals part, then expands to full size", () => {
  for (const form of [
    "ray",
    "lily",
    "tulip",
    "iris",
    "hibiscus",
    "corona",
    "spur",
    "passion",
    "protea",
  ] satisfies Form[]) {
    const pollen = (o: number) =>
      openingHead(form, o).filter(m => organ(m) === 5).length;
    expect(pollen(0.15), form).toBe(0);
    expect(pollen(0.44), form).toBe(0);
    expect(pollen(0.7), form).toBeGreaterThan(0);
    expect(pollen(1), form).toBeGreaterThan(pollen(0.7));
  }
});
