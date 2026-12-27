import { expect, test } from "bun:test";
import { censusOf, targetPopulations, GardenEcology } from "./ecology.ts";
import { expandInstances } from "./placement.ts";
import { PlateCache } from "./plates.ts";
import { parsePlantTraits } from "./traits.ts";
import {
  appendDebris,
  DEBRIS_CAP,
  SHED_STAGES,
  spawnDebris,
  stepDebris,
  type Debris,
} from "./dyingDebris.ts";
import { PALETTE } from "./inks.ts";
import { buildMarks, buildMarksReference, unpackMarks } from "./marks.ts";
import { getKernels } from "./bloodWasm.ts";
import { LIGHT_MODES, packLightUniform } from "./lighting.ts";
import type { Critter, Species } from "./ecology.ts";
import { crownOf } from "./crown.ts";
import { appendCritterShadows } from "./critterMarks.ts";
import { BED_TOP } from "../canvas/garden.ts";

const traits = parsePlantTraits("name: Rose", 23);
const cache = new PlateCache();
const placement = { id: "rose", x: 160, y: 245, traits };
const plants = expandInstances([placement], cache);
const rose = plants[0]!;

test("bouquet stems retain richness through a merge and only visible mature stems count", () => {
  const other = parsePlantTraits("name: Iris", 47);
  other.ramps[9] = 0xff00ff00;
  const singles = expandInstances(
    [placement, { ...placement, id: "iris", traits: other }],
    cache,
  );
  const bouquet = expandInstances(
    [{ ...placement, constituents: [traits, other] }],
    cache,
  );
  expect(censusOf(singles)).toMatchObject({ stems: 2, hues: 2, richness: 3 });
  expect(censusOf(bouquet)).toEqual(censusOf(singles));
  expect(
    censusOf([
      { ...rose, onto: 0.98 },
      { ...rose, alpha: 0 },
      { ...rose, growth: 0 },
    ]).richness,
  ).toBe(0);
});

test("every richness threshold and competition for butterfly visits", () => {
  const empty = censusOf([]);
  const tables = {
    bee: "0122223333334",
    butterfly: "0001122222333",
    moth: "0000000000000",
    songbird: "0000011122223",
    swallow: "0000001112222",
    frog: "0000000011122",
    dragonfly: "0000000001112",
    kite: "0000000000001",
  };
  for (let richness = 0; richness <= 12; richness++) {
    expect(targetPopulations({ ...empty, richness })).toMatchObject(
      Object.fromEntries(
        Object.entries(tables).map(([key, row]) => [
          key,
          Number(row[richness]),
        ]),
      ),
    );
  }
  const glowing = censusOf([
    {
      ...rose,
      ambience: {
        ...traits.ambience,
        aura: "Solar",
        particles: ["Butterflies"],
      },
    },
  ]);
  expect(glowing).toMatchObject({
    luminous: 1,
    ember: true,
    hasButterflies: true,
  });
  expect(targetPopulations({ ...glowing, richness: 10 })).toMatchObject({
    butterfly: 1,
    moth: 1,
  });
  expect(targetPopulations({ ...glowing, richness: 3 })).toMatchObject({
    butterfly: 0,
    moth: 1,
  });
});

const garden = Array.from({ length: 12 }, (_, i) => ({
  ...rose,
  id: `rose${i}`,
  footX: 40 + i * 20,
}));
test("bees enter from outside after stable demand and leave only beyond the edge", () => {
  const ecology = new GardenEcology();
  expect(ecology.active).toBeFalse();
  const frame = (i: number) =>
    ecology.update(i < 120 ? plants : [], 320, 320, 0.1, i / 10, false);
  for (let i = 0; i < 20; i++) expect(frame(i)).toHaveLength(0);
  const first = frame(20)[0]!;
  expect(first.x < 0 || first.x >= 320).toBeTrue();
  expect(ecology.active).toBeTrue();
  for (let i = 21; i < 119; i++) frame(i);
  const bee = frame(119)[0]!;
  expect(ecology.ambience(3)).toMatchObject({
    wind: 1,
    bees: 0.25,
    blooms: 0.1,
  });
  const lost = frame(120)[0]!;
  expect(Math.hypot(bee.x - lost.x, bee.y - lost.y)).toBeLessThan(10);
  for (let i = 121; i < 160; i++) expect(frame(i)).toHaveLength(1);
  let last = lost;
  for (let i = 160; i < 260; i++) last = frame(i)[0] ?? last;
  expect(last.x < 0 || last.x >= 320).toBeTrue();
  expect(ecology.active).toBeFalse();
});

test("resize, scatter and dt clamp preserve continuous flight, even on a tiny view", () => {
  const ecology = new GardenEcology();
  for (let i = 0; i < 90; i++)
    ecology.update(plants, 320, 320, 0.1, i / 10, false);
  const bee = ecology.update(plants, 320, 320, 0, 9, false)[0]!;
  ecology.resize(640, 640);
  const scaled = ecology.update(plants, 640, 640, 0, 9, false)[0]!;
  expect(scaled.x).toBeCloseTo(bee.x * 2);
  expect(scaled.y).toBeCloseTo(bee.y * 2);
  ecology.scatter(scaled.x - 50, scaled.y, scaled.x + 50, scaled.y, 1);
  const moved = ecology.update(plants, 640, 640, 8, 9.1, false)[0]!;
  expect(Math.hypot(moved.x - scaled.x, moved.y - scaled.y)).toBeLessThan(20);
  expect(moved.y).toBeLessThan(scaled.y);
  const seen = new Set<string>();
  for (let i = 100; i < 1200; i++)
    for (const c of ecology.update(garden, 1, 1, 0.1, i / 10, false)) {
      if (!Number.isFinite(c.x + c.y + c.pose + (c.shadowY ?? 0)))
        throw new Error(c.species);
      seen.add(c.species);
    }
  expect(seen).toContain("frog");
  expect(seen).toContain("kite");
});
test("reduced motion sits still with only bees and one frog", () => {
  const ecology = new GardenEcology();
  const calm = ecology.update(garden, 320, 320, 0, 0, true);
  expect(calm.map(c => c.species)).toEqual(["bee", "bee", "frog"]);
  ecology.scatter(0, 0, 320, 320, 3);
  expect(ecology.update(garden, 320, 320, 0.1, 123, true)).toEqual(calm);
  expect(ecology.update([], 320, 320, 0.1, 124, true)).toEqual([]);
  expect(ecology.active).toBeFalse();
});

const origin = { x: 90, y: 40, groundY: 100 };
function shed(bouquet = false) {
  const pool: Debris[] = [];
  SHED_STAGES.forEach((stage, i) =>
    spawnDebris(pool, origin, PALETTE, i, stage * 1.35, 0.5, 42, bouquet),
  );
  return pool;
}
test("four wilt stages sample original petal and leaf pigments and never evict older debris", () => {
  expect(SHED_STAGES).toEqual([0.22, 0.38, 0.54, 0.7]);
  const pool = shed();
  expect(new Set(pool.map(d => d.bornAt)).size).toBe(4);
  expect(pool.filter(d => d.leaf)).toHaveLength(3);
  expect(pool.filter(d => !d.leaf)).toHaveLength(12);
  for (const d of pool) {
    expect(
      Array.from(d.leaf ? PALETTE.slice(0, 4) : PALETTE.slice(8, 12)),
    ).toContain(d.inks[0]!);
    expect(d.inks).toHaveLength(4);
  }
  expect(shed(true)).toHaveLength(28);
  const first = pool[0];
  for (let i = 0; i < 100; i++)
    spawnDebris(pool, origin, PALETTE, 0, 5, 1, i, false);
  expect(DEBRIS_CAP).toBe(160);
  expect(pool).toHaveLength(160);
  expect(pool[0]).toBe(first);
});
test("debris survives plant removal, lands unlit, rests and fades on fixed pixels", () => {
  const pool = [
    { ...shed()[0]!, bornAt: 0, x: 10, y: 10, fall: 20, landY: 30 },
  ];
  const pixels = (time: number) => {
    const marks: string[] = [];
    appendDebris(
      (x, y, _, ground) => marks.push(`${x},${y},${ground}`),
      () => marks.push("lit"),
      pool,
      time,
    );
    return marks;
  };
  expect(pixels(0.9)).toContain("lit");
  stepDebris(pool, 1.5);
  const landed = pixels(1);
  expect(landed.length).toBeGreaterThan(1);
  expect(landed.every(mark => mark.endsWith("true"))).toBeTrue();
  expect(pixels(1.79)).toEqual(landed);
  expect(pixels(2.1).every(mark => landed.includes(mark))).toBeTrue();
  stepDebris(pool, 2.21);
  expect(pool).toHaveLength(0);
});

const view = { width: 320, height: 320 };
const species: Species[] = [
  "bee",
  "butterfly",
  "moth",
  "frog",
  "dragonfly",
  "swallow",
  "songbird",
  "kite",
];
const critters: Critter[] = species.map((s, i) => ({
  species: s,
  x: 20 + 34 * i,
  y: 50,
  dir: i % 2 ? 1 : -1,
  pose: i % 2,
  inks: [PALETTE[12]!, PALETTE[13]!, PALETTE[14]!],
  behind: i > 4,
  shadowY: 160,
}));
test("bird shadow avoids the selected ring and stays on soil", () => {
  const options = { selectedId: rose.id, shakeX: 2, shakeY: -1 };
  const baseline = unpackMarks(buildMarks(view, plants, options));
  const ring = baseline.filter(p => p.color === PALETTE[8]);
  expect(ring.length).toBeGreaterThan(0);
  const bird = { ...critters[6]!, x: rose.footX + 16, shadowY: rose.footY };
  const withBird = unpackMarks(
    buildMarks(view, plants, { ...options, critters: [bird] }),
  );
  expect(withBird.filter(p => p.color === PALETTE[8])).toEqual(ring);
  expect(withBird.filter(p => p.groundOnly).length).toBeGreaterThan(
    baseline.filter(p => p.groundOnly).length,
  );
});
test("ground-only critters cannot displace foreground ink and UI goes last", () => {
  const bee = critters[0]!,
    frog = { ...critters[3]!, behind: true, x: bee.x, y: bee.y };
  const center = bee.x + bee.y * view.width;
  const sample = (
    list: Critter[],
    tether?: { x1: number; y1: number; x2: number; y2: number },
  ) =>
    unpackMarks(buildMarks(view, [], { critters: list, tether })).find(
      m => m.index === center,
    );
  expect(sample([frog])).toMatchObject({ groundOnly: true });
  expect(sample([bee, frog])).toMatchObject({
    groundOnly: false,
    color: bee.inks[0],
  });
  expect(
    sample([bee, frog], { x1: bee.x, y1: bee.y, x2: bee.x + 2, y2: bee.y }),
  ).toMatchObject({ color: PALETTE[13] });
});
test("all sprites, shadows and both debris layers match Blood word for word under light and shake", () => {
  expect(getKernels().marks).toBeDefined();
  const debris = shed();
  debris.push({ ...debris[0]!, bornAt: 0, landY: 41 });
  for (const c of critters)
    expect(
      buildMarks(view, [], { critters: [{ ...c, shadowY: undefined }] }).count,
      c.species,
    ).toBeGreaterThan(1);
  for (const mode of LIGHT_MODES) {
    const light = packLightUniform({
      ...view,
      time: 1,
      pointerX: 40,
      pointerY: 55,
      mode,
    });
    const options = {
      light,
      critters,
      debris,
      time: 1,
      shakeX: -2.7,
      shakeY: 1.2,
      selectedId: rose.id,
    };
    const packed = buildMarks(view, plants, options);
    expect(packed.count).toBeGreaterThan(
      buildMarks(view, plants, { ...options, debris: [] }).count,
    );
    expect(packed, mode).toEqual(buildMarksReference(view, plants, options));
  }
});
test("buildMarks benchmark: full pool and mixed wildlife fit a 60 Hz frame", () => {
  const debris = shed();
  while (debris.length < 160)
    spawnDebris(debris, origin, PALETTE, 1, 0, 0.5, debris.length, false);
  const options = { critters, debris, time: 1 };
  const start = performance.now();
  let total = 0;
  for (let i = 0; i < 120; i++)
    total += buildMarks(view, [], { ...options, time: 1 + i / 120 }).count;
  const mean = (performance.now() - start) / 120;
  expect(total / 120).toBeGreaterThan(150);
  expect(mean).toBeLessThan(1000 / 60);
});

test("a visitor follows the swaying crown by id and seed, then flies to a replacement", () => {
  const ecology = new GardenEcology();
  const sibling = { ...rose, footX: 40, seed: rose.seed + 1 };
  const sameSeed = { ...rose, id: "different", footX: 280 };
  const swaying = { ...rose, bend: 3 };
  const anchor = crownOf(rose);
  let tick = 0;
  for (; tick < 120; tick++) {
    const bee = ecology.update(plants, 320, 320, 0.1, tick / 10, false)[0];
    if (bee && bee.x === anchor.x && bee.y === anchor.y - 2) break;
  }
  expect(tick).toBeLessThan(120);
  const visitor = ecology.update(
    [sibling, sameSeed, swaying],
    320,
    320,
    0.1,
    ++tick / 10,
    false,
  )[0]!;
  expect(visitor.x).toBeCloseTo(crownOf(swaying).x);
  expect(visitor.x).not.toBeCloseTo(anchor.x);
  const replacement = ecology.update(
    [sibling],
    320,
    320,
    0.1,
    ++tick / 10,
    false,
  )[0]!;
  expect(Math.abs(visitor.x - replacement.x)).toBeLessThan(6);
  expect(replacement.x).toBeLessThan(visitor.x);
  for (let i = 0; i < 35; i++)
    ecology.update([sibling], 320, 320, 0.1, ++tick / 10, false);
  expect(
    ecology.update([sibling], 320, 320, 0.1, ++tick / 10, false)[0]!.x,
  ).toBeCloseTo(crownOf(sibling).x);
});

test("shadow occupancy is batched before any writes and clipped to soil", () => {
  const top = Math.floor(view.height * BED_TOP);
  const marks: number[] = [];
  appendCritterShadows(
    (x, y, ink, ground) => {
      expect(ground).toBeTrue();
      expect(ink).toBe(PALETTE[6]!);
      expect(y).toBeGreaterThanOrEqual(top);
      expect((x + y) & 1).toBe(0);
      marks.push(x);
    },
    critters.map(c => ({ ...c, shadowY: top })),
    x => {
      expect(marks).toHaveLength(0);
      return x === critters[6]!.x;
    },
    view.height,
  );
  expect(marks.length).toBeGreaterThan(0);
  expect(marks).not.toContain(critters[6]!.x);
});
