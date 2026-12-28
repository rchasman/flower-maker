import type {
  AdornmentSpec,
  CompositionPlan,
  StemTier,
  StructureType,
  StemPlacement,
} from "../spacetime/arrangements.ts";
import { PLANT_KEY } from "./emitters.ts";
import { generateSoilBed } from "./bed.ts";
import { expect, spyOn, test } from "bun:test";
import { NOISE } from "./noise.ts";
import { foliageRamp, inkRamp, packRgba, unpackRgb, oklch } from "./inks.ts";
import { parsePlantTraits, traitsCacheKey } from "./traits.ts";
import { bakePlant, ROOT_X, ROOT_Y, TILE_W, TILE_H } from "./bake.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { PlateCache } from "./plates.ts";
import { vesselLayout } from "./vessel.ts";
import {
  expandInstances,
  materialAt,
  pickInstance,
  preparePlacement,
  preparePlacementProgressive,
  updatePreparedTransform,
  texelAt,
} from "./placement.ts";
import { composeFrame } from "./canvasPress.ts";
import { PALETTE, SOIL_INKS } from "./inks.ts";
import { mixInk } from "./lighting.ts";
import { windBend, swayOffset, WindState } from "./wind.ts";
import { buildGpuMarks, buildMarks, unpackMarks } from "./marks.ts";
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

function installation(count: number, type: StructureType) {
  const color = { r: 150, g: 126, b: 100 };
  const adornment: AdornmentSpec = {
    container: { type, material: "stone", color },
    accent: { type: "none", color },
    mood: "calm",
  };
  return { ...arrangement(count), adornment };
}

const structures: StructureType[] = ["trough", "parterre", "fountain", "arch"];
const tiers: StemTier[] = ["back", "middle", "front"];

test("progressive installation keeps every stem visible while baking ten per frame", () => {
  // Hold the active installation, but not both generations of plates.
  const cache = new PlateCache(70);
  const parent = preparePlacement(installation(49, "arch"), cache);
  const fallback = new Map(parent.instances.slice(1, -1).map(p => [p.seed, p]));
  const composition: CompositionPlan = {
    style: "fan",
    height_arc: "even",
    asymmetry: 0,
    placements: [
      { index: 27, tier: "front", x: 0.1, lean: 2, height: 1 },
      { index: 49, tier: "front", x: 0, lean: 0, height: 1 },
    ],
  };
  const item = { ...installation(50, "arch"), composition, scale: 0.93 };
  const expected = preparePlacement(item, new PlateCache());
  expect(expected.instances.at(-2)?.seed).toBe(49);
  for (let frame = 0; frame < 5; frame++) {
    const before = cache.plates.length + cache.evictions;
    const budget = { remaining: 10 };
    const { prepared, complete } = preparePlacementProgressive(
      item,
      cache,
      budget,
      fallback,
    );
    const baked =
      cache.plates.length + cache.evictions - before - (frame === 0 ? 2 : 0);
    expect(baked).toBeLessThanOrEqual(10);
    expect(budget.remaining).toBe(10 - baked);
    expect(prepared.instances).toHaveLength(52);
    expect(prepared.instances.every(p => cache.isResident(p))).toBeTrue();
    if (frame === 0) {
      expect(complete).toBeFalse();
      expect(prepared.instances.at(-2)?.plate).toEqual(
        expected.instances.at(-2)?.plate,
      );
      expect(
        prepared.instances.some(p => fallback.get(p.seed)?.plate === p.plate),
      ).toBeTrue();
    }
    if (!complete) {
      for (const stem of prepared.instances.slice(1, -1))
        fallback.set(stem.seed, stem);
      continue;
    }
    for (const [i, instance] of prepared.instances.entries()) {
      expect(instance).toEqual({
        ...expected.instances[i]!,
        tile: instance.tile,
      });
    }
    return;
  }
  throw new Error("Installation did not converge within five frames");
});

test("prepared transforms match fresh expansion without touching plate storage", () => {
  for (const item of [
    arrangement(0),
    arrangement(7),
    ...structures.map(type => installation(36, type)),
  ]) {
    const cache = new PlateCache();
    const placement = { ...item, scale: 0.93, bend: 1 };
    const prepared = preparePlacement(placement, cache);
    const originals = prepared.instances.slice();
    const plant = spyOn(cache, "plant");
    const get = spyOn(cache, "get");
    for (const transform of [
      { x: 15.51, y: 88.23, growth: 0.784, alpha: 0.61 },
      { x: -2.5, y: 195.5, growth: 0.33, alpha: 0.12 },
    ]) {
      const { x, y, growth, alpha } = transform;
      updatePreparedTransform(prepared, x, y, growth, alpha);
      const expected = expandInstances(
        [{ ...placement, ...transform }],
        new PlateCache(),
      );
      expect(prepared.instances).toHaveLength(expected.length);
      for (const [i, instance] of prepared.instances.entries()) {
        expect(instance).toBe(originals[i]!);
        const { plate: _plate, ...fields } = expected[i]!;
        expect(instance).toMatchObject(fields);
        expect(prepared.amplitudes[i]).toBe(fields.bend);
      }
    }
    expect(plant).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  }
});

test("structure lips cover each seated foot and its neighboring pixels", () => {
  for (const type of structures) {
    for (const count of [28, 36]) {
      const item = installation(count, type);
      const layout = vesselLayout(
        item.adornment,
        count,
        1,
        item.traits.seed,
      ).structure!;
      expect(layout).toMatchObject({ type, grand: count === 36 });
      const cache = new PlateCache();
      for (const tier of tiers) {
        for (let step = -20; step <= 20; step++) {
          const x = step / 20;
          const composition: CompositionPlan = {
            style: "fan",
            height_arc: "even",
            asymmetry: 0,
            placements: [0, 1].map(index => ({
              index,
              tier,
              x,
              lean: 0,
              height: 1,
            })),
          };
          const parts = expandInstances([{ ...item, composition }], cache);
          const front = parts.at(-1)!;
          for (const index of [0, 1]) {
            const stem = parts.slice(1, -1).find(p => p.seed === index)!;
            if (type === "fountain") {
              const inPool =
                index === 1 &&
                (tier === "front" || (tier === "middle" && !layout.grand));
              expect(stem.footY > item.y + layout.top).toBe(inPool);
            } else {
              expect(stem.footY).toBe(item.y + Math.round(layout.top + 2));
            }
            for (const offset of [-1, 0, 1]) {
              const qx = ROOT_X + stem.footX - front.footX + offset;
              const qy = ROOT_Y + stem.footY - front.footY;
              expect(
                materialAt(front.plate, qx, qy),
                `${type} ${count} ${tier} x=${x} index=${index} offset=${offset}`,
              ).not.toBe(0);
            }
          }
        }
      }
    }
  }
});

test("seeded fountain seating scales the lead with the upper bowl and shares ground contact", () => {
  const item = arrangement(36);
  const seed = 2,
    scale = 0.8,
    growth = 0.75;
  const { structure } = vesselLayout(
    undefined,
    item.constituents.length,
    scale,
    seed,
  );
  expect(structure?.type).toBe("fountain");
  const upper = structure!.bowls.at(-1)!;
  const parts = expandInstances(
    [{ ...item, traits: { ...item.traits, seed }, scale, growth }],
    new PlateCache(),
  );
  const lead = parts.slice(1, -1).find(p => p.seed === 0)!;
  expect(lead.footX).toBe(item.x);
  expect(lead.footY).toBe(
    item.y + Math.round((upper.y + upper.ry + 2) * scale * growth),
  );
  expect(pickInstance(parts, lead.footX, lead.footY)).toBe(parts.at(-1)!);
  for (const part of parts) {
    expect([part.groundX, part.groundY]).toEqual([item.x, item.y]);
    expect(part.baseR).toBeCloseTo(structure!.baseHalf * scale * growth);
  }
});

test("stems leave at least 45% of the arch and temple backdrops visible", () => {
  for (const item of [installation(28, "arch"), installation(36, "trough")]) {
    const parts = expandInstances([item], new PlateCache());
    const back = parts[0]!;
    const stems = parts.slice(1, -1);
    const { top } = vesselLayout(
      item.adornment,
      stems.length,
      1,
      item.traits.seed,
    );
    let architecture = 0,
      visible = 0;
    for (let y = 0; y < ROOT_Y + top; y++) {
      for (let x = 0; x < TILE_W; x++) {
        if (!materialAt(back.plate, x, y)) continue;
        architecture++;
        if (
          !pickInstance(stems, back.footX + x - ROOT_X, back.footY + y - ROOT_Y)
        )
          visible++;
      }
    }
    expect(architecture).toBeGreaterThan(0);
    expect(visible / architecture).toBeGreaterThanOrEqual(0.45);
  }
});

test("three rows retain each seed once and center the lead in the middle row", () => {
  const item = installation(40, "arch");
  const stems = expandInstances([item], new PlateCache()).slice(1, -1);
  expect(stems.map(p => p.seed).sort((a, b) => a - b)).toEqual(
    item.constituents.map(t => t.seed),
  );
  expect(stems.filter(p => p.part === "front")).toHaveLength(12);
  const lead = stems.findIndex(p => p.seed === 0);
  expect(lead).toBeGreaterThanOrEqual(12);
  expect(lead).toBeLessThan(28);
  expect(stems[lead]?.footX).toBe(120);
  for (const [row, radius] of [
    [stems.slice(0, 12), 45],
    [stems.slice(12, 28), 40],
    [stems.slice(28), 40],
  ] satisfies [typeof stems, number][]) {
    const distances = row.map(p => Math.abs(p.footX - item.x));
    expect(distances).toEqual(distances.toSorted((a, b) => b - a));
    expect(distances[0]).toBe(radius);
  }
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

test("installation base edges pick, and the selection clears the base", () => {
  const item = installation(40, "trough");
  const parts = expandInstances([item], new PlateCache()),
    vessel = parts.at(-1)!;
  for (const side of [-1, 1]) {
    expect(
      pickInstance(
        parts,
        item.x + side * Math.floor(vessel.baseR! - 1),
        item.y - 1,
      ),
    ).toBe(vessel);
  }
  const view = { width: 240, height: 230 };
  const marks = (list: typeof parts) =>
    unpackMarks(buildMarks(view, list, { selectedId: "grand" })).filter(
      m => m.groundOnly,
    );
  const contact = marks([vessel]);
  expect(marks(parts)).toEqual(contact);
  expect(vessel.baseR).toBe(
    vesselLayout(item.adornment, 40, 1, item.traits.seed).baseHalf,
  );
  const xs = contact
    .filter(m => m.color === PALETTE[8])
    .map(m => m.index % view.width);
  expect(Math.max(...xs) - 120).toBeGreaterThan(vessel.baseR!);
  expect(120 - Math.min(...xs)).toBeGreaterThan(vessel.baseR!);
});

test("woodcut roots hang from a fixed crown and sway in both foreground passes", () => {
  const view = { width: 64, height: 64 };
  function roots(sway: number, seed = 73) {
    const options = { uprooted: { x: 32, y: 24, seed, sway } };
    const marks = buildMarks(view, [], options);
    const gpu = buildGpuMarks(view, [], options);
    expect(gpu.preMarks.count).toBe(0);
    expect(gpu.postMarks).toEqual(marks);
    const pixels = unpackMarks(marks);
    expect(pixels.some(p => p.index === 25 * view.width + 32)).toBeTrue();
    expect(
      pixels.every(p => !p.groundOnly && p.index >= 24 * view.width),
    ).toBeTrue();
    return pixels
      .filter(p => p.index >= 36 * view.width)
      .map(p => p.index % view.width);
  }
  const still = roots(0);
  expect(still.length).toBeGreaterThan(0);
  expect(roots(0)).toEqual(still);
  expect(roots(0, 97)).not.toEqual(still);
  expect(Math.max(...roots(4))).toBeGreaterThan(Math.max(...roots(-4)));
});

test("soil clods spread, arc back to the bed and clear after landing", () => {
  const view = { width: 96, height: 64 };
  function burst(age: number) {
    const options = { soilBursts: [{ x: 48, y: 44, seed: 21, age }] };
    const marks = buildMarks(view, [], options);
    expect(buildGpuMarks(view, [], options).postMarks).toEqual(marks);
    return unpackMarks(marks).map(({ index }) => ({
      x: index % view.width,
      y: Math.floor(index / view.width),
    }));
  }
  const peak = burst(0.2);
  expect(peak.some(p => p.x < 44 && p.y < 40)).toBeTrue();
  expect(peak.some(p => p.x > 52 && p.y < 40)).toBeTrue();
  const top = (age: number) => Math.min(...burst(age).map(p => p.y));
  expect(top(0.2)).toBeLessThan(top(0.04));
  expect(burst(0.38).length).toBeGreaterThan(0);
  expect(top(0.38)).toBeGreaterThan(top(0.2));
  expect(burst(0.5)).toEqual([]);
});
