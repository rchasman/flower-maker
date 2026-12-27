import type {
  CompositionPlan,
  StemPlacement,
} from "../spacetime/arrangements.ts";
import { PLANT_KEY } from "./emitters.ts";
import { generateSoilBed } from "./bed.ts";
import { expect, test } from "bun:test";
import { NOISE } from "./noise.ts";
import { foliageRamp, inkRamp, packRgba, unpackRgb, oklch } from "./inks.ts";
import { parsePlantTraits, traitsCacheKey } from "./traits.ts";
import { bakePlant, ROOT_X, ROOT_Y, TILE_W, TILE_H } from "./bake.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { PlateCache } from "./plates.ts";
import { expandInstances, pickInstance, texelAt } from "./placement.ts";
import { composeFrame } from "./canvasPress.ts";
import { PALETTE, SOIL_INKS } from "./inks.ts";
import { mixInk } from "./lighting.ts";
import { windBend, swayOffset, WindState } from "./wind.ts";
import { buildMarks, unpackMarks } from "./marks.ts";
import { grainAt } from "./noise.ts";

test("blue noise balances every threshold and suppresses low frequencies", () => {
  expect(NOISE.length).toBe(4096);
  const histogram = new Uint16Array(256);
  for (const byte of NOISE) histogram[byte]!++;
  expect(histogram.every(n => n === 16)).toBeTrue();
  for (let u = 0; u <= 3; u++)
    for (let v = -3; v <= 3; v++) {
      let real = 0,
        imaginary = 0;
      NOISE.forEach((value, i) => {
        const angle = (Math.PI / 32) * (u * (i % 64) + v * (i >> 6));
        real += (value - 127.5) * Math.cos(angle);
        imaginary += (value - 127.5) * Math.sin(angle);
      });
      expect(Math.hypot(real, imaginary) / NOISE.length).toBeLessThan(0.5);
    }
});

test("inks keep their anchor and lift black velvet off obsidian", () => {
  expect(packRgba(1, 2, 3)).toBe(0xff030201);
  for (const [r, g, b, anchor] of [
    [255, 255, 255, 0],
    [0, 235, 216, 1],
    [255, 228, 50, 0],
  ]) {
    const ramp = inkRamp({ r: r!, g: g!, b: b! });
    expect(ramp[anchor!]).toBe(packRgba(r!, g!, b!));
  }
  const black = inkRamp({ r: 8, g: 2, b: 10 });
  expect(oklch(unpackRgb(black[2]!)).l).toBeCloseTo(0.22, 1);
  const green = { r: 45, g: 137, b: 52 };
  expect(foliageRamp(green)).not.toEqual(inkRamp(green));
  const crimson = { r: 215, g: 36, b: 50 };
  expect(foliageRamp(crimson)).toEqual(inkRamp(crimson));
});

test("streamed fragments retain nested traits until replacements arrive", () => {
  const original = parsePlantTraits(
    "petals: {layers: [{count: 17, color: {stops: [{color: {r: 1, g: 0, b: 0}}]}}]}",
    42,
  );
  expect(original.head.layers[0]?.count).toBe(17);
  expect(parsePlantTraits("petals: [", 42, original)).toBe(original);
  const next = parsePlantTraits(
    "petals: {layers: [{color: {stops: [{color: {r: 0}}]}}]}",
    42,
    original,
  );
  expect(traitsCacheKey(next, 1, 0, false)).toBe(
    traitsCacheKey(original, 1, 0, false),
  );
});

const path = `${import.meta.dir}/../../.harness/specs`;
const specs = (existsSync(path) ? readdirSync(path) : [])
  .filter(name => name.endsWith(".yaml"))
  .sort()
  .map(name => readFileSync(`${path}/${name}`, "utf8"));
const cases = [
  ...specs,
  "taxonomy: {family: Orchidaceae}\npetals: {layers: [{color: {r: 0, g: 1, b: 0.9}}]}",
  "taxonomy: {family: Rosaceae}\npetals: {layers: [{color: {r: 0.05, g: 0, b: 0.03}}]}",
  "taxonomy: {family: Asteraceae}\npetals: {layers: [{count: 22, color: {r: 1, g: 1, b: 1}}]}",
  "taxonomy: {family: Asteraceae}\npetals: {layers: [{count: 34, color: {r: 1, g: 0.8, b: 0}}]}",
  "inflorescence: {kind: Spike, head_count: 22}\nstructure: {stem: {height: 1}}",
  "inflorescence: {kind: Umbel, compound: true}",
  "petals: {layers: [{fusion: {kind: Bell}}]}",
];
test("real and synthetic plates have a connected stem and clean margins", () => {
  if (existsSync(path)) expect(specs.length).toBe(6);
  for (const yaml of cases) {
    const plate = bakePlant(parsePlantTraits(yaml, 365), { scale: 1.06 });
    const { texels, bounds } = plate;
    expect(plate.ramps.length).toBe(32);
    expect(
      bounds.minX > 0 &&
        bounds.minY > 0 &&
        bounds.maxX < TILE_W - 1 &&
        bounds.maxY < TILE_H - 1,
    ).toBeTrue();
    expect(
      texels.every(
        v =>
          !v ||
          (((v >> 8) & 15) < 8 &&
            ((v >> 12) & 15) > 0 &&
            ((v >> 12) & 15) <= 6),
      ),
    ).toBeTrue();
    const root = ROOT_X + ROOT_Y * TILE_W;
    expect(texels[root]).toBeTruthy();
    const seen = new Set([root]);
    for (const q of seen)
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const p = q + i + TILE_W * j;
          if (texels[p]) seen.add(p);
        }
    expect(seen.size).toBeGreaterThan(250);
    expect([...seen].some(p => ((texels[p]! >> 12) & 15) === 4)).toBeTrue();
  }
});

test("a five-stem wrap encloses rear and front stems in depth order", () => {
  const traits = parsePlantTraits(cases[0], 78),
    cache = new PlateCache();
  const list = expandInstances(
    [
      {
        id: "a",
        x: 92,
        y: 182,
        traits,
        bend: 8,
        constituents: cases.slice(0, 5).map((s, i) => parsePlantTraits(s, i)),
        adornment: {
          container: {
            type: "vase",
            material: "ceramic",
            color: { r: 0.4, g: 0.7, b: 1 },
          },
          accent: { type: "bow", color: { r: 1, g: 0.3, b: 0.1 } },
          mood: "bright",
        },
      },
    ],
    cache,
  );
  expect(list.map(i => i.part)).toEqual([
    "back",
    "rear",
    "rear",
    "rear",
    "front",
    "front",
    "vessel",
  ]);
  expect(list[0]?.bend).toBe(0);
  expect(list[6]?.bend).toBe(0);
  expect(list.slice(1, 6).map(p => p.footY)).toEqual([156, 157, 156, 156, 156]);
  const solo = expandInstances(
    [{ id: "solo", x: 92, y: 182, traits: parsePlantTraits(cases[1], 1) }],
    cache,
  )[0]!;
  const front = list.find(p => p.part === "front" && p.seed === 1)!;
  expect(front.plate.reach).toBeGreaterThanOrEqual(solo.plate.reach * 0.88);
  expect(front.plate.bounds.minY).toBeGreaterThanOrEqual(0);
});
test("wind is reversible and held plants retain their wave coordinate", () => {
  const wind = new WindState(20);
  wind.update(160, 0.5, 0.03, true, 1);
  expect(wind.windX).toBe(20);
  expect(wind.update(160, 0.6, 0.03, false, 1, 1, true)).toBe(0);
  expect(wind.windX).toBeGreaterThan(20);
  const offsets = [1, 4].map(time =>
    swayOffset(windBend(time, 100, 1), 100, 88),
  );
  expect(offsets[0]).not.toBe(offsets[1]);
  for (const shift of offsets) {
    const screenX = 108 + shift,
      q = texelAt(screenX - 100 - shift, -88, 0.8);
    expect(q).toEqual({ qx: 90, qy: 78 });
    expect(grainAt(q.qx, q.qy, 77)).toBe(grainAt(90, 78, 77));
  }
});
test("all visible pixels match picking after shear, shake, growth and dissolve", () => {
  const view = { width: 210, height: 192 },
    count = view.width * view.height,
    cache = new PlateCache();
  const instances = expandInstances(
    [0, 1].map(i => ({
      id: String(i),
      x: 98 + i * 10,
      y: 174 + i * 6,
      traits: parsePlantTraits(cases[i], i + 55),
      growth: 0.83,
      bend: 8.4,
      alpha: 0.87,
    })),
    cache,
  );
  const packed = buildMarks(view, instances, {
    selectedId: "0",
    targetId: "1",
  });
  const marks = unpackMarks(packed);
  const out = new Uint32Array(count),
    vis = new Uint32Array(count);
  const palette = new Set([
    ...SOIL_INKS,
    mixInk(PALETTE[0]!, PALETTE[6]!, 56),
    mixInk(PALETTE[0]!, PALETTE[6]!, 112),
    ...cache.plates.flatMap(p => Array.from(p.ramps)),
    ...marks.map(m => m.color),
  ]);
  expect(new Set(marks.map(m => m.index)).size).toBe(marks.length);
  composeFrame(
    out,
    vis,
    view,
    new Uint32Array(count).fill(PALETTE[0]!),
    cache.plates,
    { instances, marks: packed, shakeX: 3, shakeY: -2 },
  );
  expect(vis.some(v => v === PLANT_KEY)).toBeTrue();
  expect(vis.some(v => v === PLANT_KEY + 1)).toBeTrue();
  expect(out.every(c => palette.has(c))).toBeTrue();
  expect(
    vis.every(
      (v, i) =>
        pickInstance(instances, i % view.width, i / view.width, 3, -2, 0) ===
        (v >= PLANT_KEY ? (instances[v - PLANT_KEY] ?? null) : null),
    ),
  ).toBeTrue();
});

test("streamed changes take a fresh slot, while LRU eviction preserves hot plates", () => {
  const cache = new PlateCache(),
    data = parsePlantTraits(cases[0], 983);
  const first = cache.plant(data),
    second = cache.plant({ ...data, bloom: 0.5 });
  expect(first.tile).not.toBe(second.tile);
  expect(cache.plates[first.tile]).toBe(first.plate);
  for (let i = 0; i < 254; i++) cache.get(String(i), () => first.plate);
  expect(cache.plant(data)).toBe(first);
  expect(cache.get("replacement", () => first.plate).tile).toBe(second.tile);
  expect(cache.plates).toHaveLength(256);
});
test("scaled vessel attachment stays at the mouth on cache hits", () => {
  const cache = new PlateCache(),
    traits = parsePlantTraits(cases[0], 45);
  const item = {
    id: "tie",
    x: 20,
    y: 80,
    traits,
    scale: 0.865,
    constituents: [traits, traits],
  };
  for (let i = 0; i < 2; i++)
    expect(expandInstances([item], cache)[1]?.footY).toBe(70);
});

test("engraving and blue noise stay fixed to the same material through a gust", () => {
  const cache = new PlateCache(),
    traits = parsePlantTraits(cases[0], 751);
  const view = { width: 220, height: 210 },
    ground = new Uint32Array(220 * 210).fill(PALETTE[0]!);
  const frames = [1, 4].map(time => {
    const instances = expandInstances(
      [{ id: "flower", x: 110, y: 195, traits, bend: windBend(time, 110, 2) }],
      cache,
    );
    const pixels = new Uint32Array(ground.length),
      visible = new Uint32Array(ground.length);
    composeFrame(pixels, visible, view, ground, cache.plates, { instances });
    const samples = [];
    for (let i = 0; i < visible.length; i++)
      if (visible[i]! >= PLANT_KEY) samples.push(pixels[i]);
    return { samples, first: visible.indexOf(PLANT_KEY) };
  });
  expect(frames[0]!.first).not.toBe(frames[1]!.first);
  expect(frames[0]!.samples).toEqual(frames[1]!.samples);
});

test("soft green blades and soil fade out above the planting horizon", () => {
  const bed = generateSoilBed(320, 160, 0.4);
  expect(bed.slice(0, 320 * 34).every(c => c === PALETTE[0])).toBeTrue();
  expect(bed.includes(PALETTE[11]!)).toBeTrue();
  expect(bed.includes(SOIL_INKS[3]!)).toBeTrue();
  expect(bed).toEqual(generateSoilBed(320, 160, 0.4));
});

function arrangement(count: number) {
  const traits = parsePlantTraits(cases[0], 77);
  return {
    id: "grand",
    x: 120,
    y: 200,
    traits,
    constituents: Array.from({ length: count }, (_, seed) => ({
      ...traits,
      seed,
    })),
  };
}

test("spread feet settle under the curved lip and share a single ground contact", () => {
  const cache = new PlateCache();
  for (const count of [4, 7, 10, 12, 15, 23, 24, 40, 60])
    for (const scale of [0.8, 1.06]) {
      const item = arrangement(count),
        parts = expandInstances([{ ...item, scale }], cache);
      const vessel = parts.at(-1)!;
      expect(new Set(parts.map(p => p.footX)).size).toBeGreaterThan(2);
      for (const p of parts.slice(1, -1)) {
        expect([p.groundX, p.groundY]).toEqual([120, 200]);
        expect(pickInstance(parts, p.footX, p.footY)).toBe(vessel);
      }
    }
});

test("three rows retain each seed once and center the lead in the middle row", () => {
  const item = arrangement(40);
  const stems = expandInstances([item], new PlateCache()).slice(1, -1);
  expect(stems.map(p => p.seed).sort((a, b) => a - b)).toEqual(
    item.constituents.map(t => t.seed),
  );
  expect(stems.filter(p => p.part === "front")).toHaveLength(12);
  const lead = stems.findIndex(p => p.seed === 0);
  expect(lead).toBeGreaterThanOrEqual(12);
  expect(lead).toBeLessThan(28);
  expect(stems[lead]?.footX).toBe(120);
  expect(Math.max(...stems.slice(0, 12).map(p => p.footX))).toBe(148);
  expect(Math.max(...stems.slice(12, 28).map(p => p.footX))).toBe(156);
});

test("AI placements are clamped, ordered, and completed without duplicating flowers", () => {
  const item = arrangement(5),
    cache = new PlateCache();
  const first = {
    index: 1,
    tier: "back",
    x: -3,
    height: 1.4,
    lean: -70,
  } satisfies StemPlacement;
  const composition: CompositionPlan = {
    style: "fan",
    height_arc: "even",
    asymmetry: 0,
    placements: [
      first,
      { ...first, x: 1 },
      { ...first, index: 99 },
      { ...first, index: 4, tier: "front", height: 0.2, lean: 80, x: 0 },
    ],
  };
  const stems = expandInstances([{ ...item, composition }], cache).slice(1, -1);
  expect(stems.map(p => p.seed).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
  expect(stems[0]).toMatchObject({ seed: 1, part: "rear", footX: 111 });
  expect(stems[0]?.plate).toBe(
    cache.plant(item.constituents[1]!, 1.05, -40, true).plate,
  );
  expect(stems.at(-1)?.plate).toBe(
    cache.plant(item.constituents[4]!, 0.65, 40, true).plate,
  );
});

test("style-only plans shape distinct arrangements without losing stems", () => {
  const item = arrangement(12),
    cache = new PlateCache();
  const styles: CompositionPlan["style"][] = [
    "dome",
    "fan",
    "cascade",
    "asymmetric",
    "pyramid",
    "meadow",
    "ikebana",
    "crescent",
  ];
  const shapes = styles.map(style => {
    const parts = expandInstances(
      [
        {
          ...item,
          composition: {
            style,
            asymmetry: 0.5,
            height_arc: "crowned",
            placements: [],
          },
        },
      ],
      cache,
    );
    expect(parts).toHaveLength(14);
    return parts.map(p => `${p.footX}:${p.plate.reach}`).join(",");
  });
  expect(new Set(shapes).size).toBe(8);
});

test("installation scrolls and plinth corners pick, and the selection clears the base", () => {
  const parts = expandInstances([arrangement(40)], new PlateCache()),
    vessel = parts.at(-1)!;
  for (const side of [-1, 1]) {
    expect(pickInstance(parts, 120 + side * 58, 123)).toBe(vessel);
    expect(pickInstance(parts, 120 + side * 44, 199)).toBe(vessel);
  }
  const view = { width: 240, height: 230 };
  const marks = (list: typeof parts) =>
    unpackMarks(buildMarks(view, list, { selectedId: "grand" })).filter(
      m => m.groundOnly,
    );
  const contact = marks([vessel]);
  expect(marks(parts)).toEqual(contact);
  expect(vessel.baseR).toBeCloseTo(44.72);
  const xs = contact
    .filter(m => m.color === PALETTE[8])
    .map(m => m.index % view.width);
  expect(Math.max(...xs) - 120).toBeGreaterThan(vessel.baseR!);
  expect(120 - Math.min(...xs)).toBeGreaterThan(vessel.baseR!);
});
