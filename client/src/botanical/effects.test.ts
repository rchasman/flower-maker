import { markLight } from "./referenceOracle.ts";
import { expect, test } from "bun:test";
import { AURA_KINDS, PARTICLE_KINDS } from "../data/flower-enums.ts";
import { dischargeSlots } from "./auraLight.ts";
import { ROOT_X, ROOT_Y, TILE_W } from "./bake.ts";
import {
  ARCHIVAL_LIGHT,
  packLightUniform,
  type LightMode,
} from "./lighting.ts";
import { grainAt } from "./noise.ts";
import { dna01 } from "./raster.ts";
import { getSilhouette } from "./silhouette.ts";
import { segmentPointDistance, swayOffset, WindState } from "./wind.ts";
import { packRgba, PALETTE } from "./inks.ts";
import { buildMarks, unpackMarks } from "./marks.ts";
import { expandInstances, type Instance } from "./placement.ts";
import { PlateCache } from "./plates.ts";
import { parsePlantTraits } from "./traits.ts";

const view = { width: 320, height: 320 };
const traits = parsePlantTraits("name: Rose", 43);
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
type MarkPixel = ReturnType<typeof unpackMarks>[number];
function readMarks(...args: Parameters<typeof buildMarks>) {
  return unpackMarks(buildMarks(...args));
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
const lily = expandInstances(
  [
    {
      id: "lily",
      x: 160,
      y: 245,
      traits: parsePlantTraits("name: Water Lily", 43),
    },
  ],
  new PlateCache(),
)[0]!;
test("cached chamfer measurements follow real petal edges and fall back to foliage", () => {
  for (const p of [plant, lily]) {
    const shape = getSilhouette(p.plate);
    expect(getSilhouette(p.plate)).toBe(shape);
    expect(shape.crownEdge.length).toBe(32);
    for (const { x, y } of shape.crownEdge) {
      expect((p.plate.texels[x + y * TILE_W]! >>> 12) & 15).toBe(4);
      expect(shape.at(x, y)).toBe(0);
      expect(Math.hypot(...shape.gradient(x, y))).toBeCloseTo(1);
    }
    expect(shape.at(shape.crown.cx, -110)).toBeGreaterThan(110);
  }
  const fern = expandInstances(
    [{ id: "fern", x: 0, y: 0, traits: parsePlantTraits("name: Fern", 43) }],
    new PlateCache(),
  )[0]!;
  expect(getSilhouette(fern.plate).crown).toMatchObject(fern.plate.bounds);
});
function peakCoverage(marks: MarkPixel[]) {
  // Each pixel contributes to every 8 by 8 window containing it.
  const windows = new Uint8Array(view.width * view.height);
  let peak = 0;
  for (const { index } of marks)
    for (let dy = 0; dy < 8; dy++)
      for (let dx = 0; dx < 8; dx++) {
        const i = index - dy * view.width - dx;
        peak = Math.max(peak, ++windows[i]!);
      }
  return peak / 64;
}
function distances(p: Instance) {
  const { width, height } = view,
    shape = getSilhouette(p.plate),
    reach = p.plate.reach * p.growth;
  const values = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const shift = swayOffset(p.bend, reach, Math.min(reach, p.footY - y));
    for (let x = 0; x < width; x++)
      values[x + y * width] = shape.at(
        ROOT_X + (x - p.footX - shift) / p.growth,
        ROOT_Y + (y - p.footY) / p.growth,
      );
  }
  return values;
}
for (const specimen of [plant, lily])
  test(`${specimen.id}: all 16 engraved auras are distinct, porous, silhouette-bound and fade before clipping`, () => {
    const base = { ...specimen, bend: -5, growth: 0.93 };
    const distance = distances(base),
      frames = new Set<string>();
    for (const aura of AURA_KINDS) {
      const p = {
        ...flower(aura),
        plate: base.plate,
        bend: base.bend,
        growth: base.growth,
      };
      let time = 0;
      while (
        dischargeSlots(
          p.seed,
          time * p.ambience!.auraSpeed,
          aura === "Storm",
        ).some(s => s.active || s.afterglow)
      )
        time += 0.25;
      const marks = readMarks(view, [p], { time });
      checkFrame(marks);
      expect(marks.every(m => m.groundOnly)).toBeTrue();
      expect(peakCoverage(marks), aura).toBeLessThanOrEqual(0.7);
      expect(readMarks(view, [p], { time })).toEqual(marks);
      frames.add(pixels(marks));
      const plume = ["Shadow", "Flame", "Ethereal"].includes(aura);
      const limit = (19 + 25 * p.ambience!.auraRadius) * (plume ? 1.5 : 1);
      const outer = (d: number) => d >= limit * 0.9 && d <= limit;
      const bin = distance.reduce((sum, d) => sum + Number(outer(d)), 0);
      expect(bin).toBeGreaterThan(100);
      expect(
        marks.filter(m => outer(distance[m.index]!)).length / bin,
        aura,
      ).toBeLessThan(0.03);
      expect(
        marks.filter(m => distance[m.index]! <= limit).length / marks.length,
        aura,
      ).toBeGreaterThanOrEqual(plume ? 1 : 0.95);
      expect(
        marks.every(
          ({ index }) =>
            index % view.width > 0 &&
            index % view.width < view.width - 1 &&
            index >= view.width &&
            index < (view.height - 1) * view.width,
        ),
      ).toBeTrue();
    }
    expect(frames.size).toBe(16);
  });
test("Solar grain stays locked to screen pixels under opposite bends", () => {
  for (const bend of [-7, 8]) {
    const marks = readMarks(view, [{ ...flower("Solar"), bend }]);
    checkFrame(marks);
    expect(
      marks.every(
        ({ index }) =>
          grainAt(index % view.width, Math.floor(index / view.width), 0x51a7) <
          0.6,
      ),
    ).toBeTrue();
  }
});
test("plume refresh is staggered, deterministic and independent of screen-space wind", () => {
  for (const aura of ["Shadow", "Ethereal"]) {
    const p = flower(aura);
    p.ambience!.auraSpeed = 2;
    const phase = dna01(p.seed, 711);
    const start = (5 - phase) / 15;
    const render = (dt: number, bend = p.bend) =>
      readMarks(view, [{ ...p, bend }], { time: start + dt });
    const initial = render(0.001);
    checkFrame(initial);
    expect(render(0.065)).toEqual(initial);
    const bent = render(0.035, -8);
    expect(pixels(bent)).not.toBe(pixels(initial));
    const cap = aura === "Shadow" ? 0.56 : 0.42;
    expect(
      bent.every(
        ({ index }) =>
          grainAt(index % view.width, Math.floor(index / view.width), 0x51a7) <
          cap,
      ),
    ).toBeTrue();
    expect(render(0.068)).not.toEqual(initial);
    expect(render(0.04)).toEqual(initial);
  }
});
test("strike locations change at most three times per second and hold while frozen", () => {
  for (const aura of ["Electric", "Storm"]) {
    const p = flower(aura);
    p.ambience!.auraSpeed = 1;
    let previous = "",
      events = 0;
    for (let second = 0; second < 6; second++) {
      let changes = 0;
      for (let tick = 0; tick < 20; tick++) {
        const time = second + tick / 20,
          marks = readMarks(view, [p], { time });
        const strike = pixels(marks.filter(m => m.color === PALETTE[12]));
        expect(Boolean(strike)).toBe(
          dischargeSlots(p.seed, time, aura === "Storm").some(
            slot => slot.active,
          ),
        );
        if (strike && strike !== previous) {
          changes++;
          events++;
          expect(readMarks(view, [p], { time })).toEqual(marks);
        }
        previous = strike;
      }
      expect(changes).toBeLessThanOrEqual(3);
    }
    expect(events).toBeGreaterThan(0);
  }
});
test("a second contact shadow cannot punch through the first aura", () => {
  const a = flower("Solar"),
    b = { ...plant, id: "shade", ambience: undefined };
  const aura = readMarks(view, [a]),
    shadow = new Set(readMarks(view, [b]).map(m => m.index));
  const overlap = aura.filter(m => shadow.has(m.index));
  expect(overlap.length).toBeGreaterThan(5);
  const both = new Map(readMarks(view, [a, b]).map(m => [m.index, m.color]));
  expect(overlap.every(m => both.get(m.index) === m.color)).toBeTrue();
});
test("archive preserves inks, moon and eclipse tint marks but not selection rings", () => {
  const p = flower("Solar", ["Pollen"]),
    ring = { ...plant, footX: 42, groundX: 42, ambience: undefined };
  const options = { selectedId: ring.id, time: 0.7 },
    plants = [p, ring];
  const raw = readMarks(view, plants, options);
  expect(
    readMarks(view, plants, { ...options, light: ARCHIVAL_LIGHT }),
  ).toEqual(raw);
  const ui = raw.filter(
    m => m.index % view.width < 65 && m.color === PALETTE[8],
  );
  expect(ui.length).toBeGreaterThan(0);
  const modes: LightMode[] = ["moon", "eclipse"];
  for (const mode of modes) {
    const light = packLightUniform({
      ...view,
      mode,
      time: 0.7,
      pointerX: 0,
      pointerY: 0,
    });
    const lit = new Map(
      readMarks(view, plants, { ...options, light }).map(m => [
        m.index,
        m.color,
      ]),
    );
    expect(ui.every(m => lit.get(m.index) === m.color)).toBeTrue();
    const effects = raw.filter(m => m.index % view.width > 70);
    expect(effects.some(m => !m.groundOnly)).toBeTrue();
    expect(
      effects.every(
        ({ index, color }) =>
          lit.get(index) ===
          markLight(
            color,
            index % view.width,
            Math.floor(index / view.width),
            light,
          ),
      ),
    ).toBeTrue();
  }
});
test("all catalog and botanical particles animate, including dark intervals", () => {
  for (const kind of [...PARTICLE_KINDS, "Ash", "Mist", "Dew"]) {
    const p = flower("", [kind]),
      frames = new Set<string>();
    let darkFrames = 0,
      lastStrike = -2,
      firing = false;
    for (let i = 0; i < 100; i++) {
      const time = i / 20,
        marks = readMarks(view, [p], { time });
      if (marks.length) {
        checkFrame(marks);
        frames.add(pixels(marks));
      }
      if (kind === "Lightning") {
        if (!marks.length) darkFrames++;
        const active = marks.some(m => m.color === PALETTE[12]);
        if (active && !firing) {
          expect(time - lastStrike).toBeGreaterThanOrEqual(1.5);
          lastStrike = time;
        }
        firing = active;
      }
      if (kind !== "Lightning" && frames.size >= 2) break;
    }
    if (kind === "Lightning") {
      expect(lastStrike).toBeGreaterThan(0);
      expect(darkFrames).toBeGreaterThan(60);
    }
    expect(frames.size, kind).toBeGreaterThan(1);
  }
});
test("one-pixel particle slots share a 14-particle budget and both depth planes", () => {
  const p = flower("", ["Pollen", "Spores", "Motes", "Stardust"]);
  let peak = 0;
  for (let i = 0; i < 30; i++) {
    const frame = readMarks(view, [p], { time: i / 10 });
    peak = Math.max(peak, frame.length);
    expect(frame.some(m => m.groundOnly)).toBeTrue();
    expect(frame.some(m => !m.groundOnly)).toBeTrue();
  }
  expect(peak).toBe(14);
});
test("a growing shoot has green and gold motes only until completion", () => {
  const p = { ...flower(), onto: 0.52, ambience: undefined };
  const marks = readMarks(view, [p]);
  checkFrame(marks);
  expect(new Set(marks.map(m => m.color))).toEqual(
    new Set([PALETTE[8]!, PALETTE[13]!]),
  );
  expect(pixels(readMarks(view, [p], { time: 0.4 }))).not.toEqual(
    pixels(marks),
  );
  for (const onto of [0.99, 1, undefined])
    expect(readMarks(view, [{ ...p, onto }])).toEqual([]);
});

test("a crown burst expands in petal and gold inks and expires at 0.9 seconds", () => {
  const frame = (age: number) =>
    readMarks(view, [], {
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
    groundX: 3,
    footY: ROOT_Y - getSilhouette(plant.plate).crown.cy + 3,
    groundY: ROOT_Y - getSilhouette(plant.plate).crown.cy + 3,
  }));
  const options = {
    time: 0.33,
    shakeX: -3,
    shakeY: 1,
    bloomBursts: [{ x: 12, y: 12, age: 0.1, color: tint, seed: 9 }],
  };
  const marks = readMarks(tiny, plants, options);
  checkFrame(marks, tiny);
  expect(marks.some(m => m.groundOnly)).toBeTrue();
  for (const spark of readMarks(tiny, [], options))
    expect(marks).toContainEqual(spark);
  expect(readMarks(tiny, [], options).length).toBeGreaterThan(0);
});

test("benchmark warm buildMarks for 1, 8 and 24 aura plants", () => {
  for (const count of [1, 8, 24]) {
    const plants = Array.from({ length: count }, (_, i) => ({
      ...flower(AURA_KINDS[i % AURA_KINDS.length]),
      seed: plant.seed + i,
      footX: 80 + 150 * (i % 6),
      groundX: 80 + 150 * (i % 6),
      footY: 220 + 245 * Math.floor(i / 6),
      groundY: 220 + 245 * Math.floor(i / 6),
    }));
    const bed = { width: 960, height: 1000 };
    const samples: number[] = [];
    let packed: ReturnType<typeof buildMarks> | undefined;
    for (let frame = 0; frame < 48; frame++) {
      const start = performance.now();
      packed = buildMarks(bed, plants, { time: frame / 60 });
      if (frame >= 16) samples.push(performance.now() - start);
    }
    const mean = samples.reduce((sum, ms) => sum + ms, 0) / samples.length;
    console.info(`buildMarks ${count}: ${mean.toFixed(2)} ms`);
    if (count === 24) expect(mean).toBeLessThanOrEqual(4);
    const marks = unpackMarks(packed!);
    checkFrame(marks, bed);
    expect(marks.every(m => m.groundOnly && m.color !== tint)).toBeTrue();
  }
});

test("cursor sweep uses the nearest point on the finite segment", () => {
  expect(segmentPointDistance(0, 0, 6, 8, 7, 1)).toBeCloseTo(5);
  expect(segmentPointDistance(0, 0, 6, 8, -3, -4)).toBe(5);
  expect(segmentPointDistance(0, 0, 6, 8, 9, 12)).toBe(5);
  expect(segmentPointDistance(3, 4, 3, 4, 0, 0)).toBe(5);
});

test("cursor wind oscillates and settles smoothly without ambient wind", () => {
  const state = new WindState(10);
  const tick = (i: number) => state.update(10, i / 60, 1 / 60, false, 0);
  expect(tick(0)).toBe(0);
  expect(state.impulse(36, 0)).toBeTrue();
  const bends = Array.from({ length: 300 }, (_, i) => tick(i + 1));
  expect(Math.max(...bends)).toBeGreaterThan(3);
  expect(Math.min(...bends)).toBeLessThan(-1);
  expect(Math.max(...bends.slice(60))).toBeGreaterThan(0.2);
  expect(
    bends.every((x, i) => Math.abs(x - (bends[i - 1] ?? 0)) < 0.61),
  ).toBeTrue();
  expect(Math.max(...bends.slice(-30).map(Math.abs))).toBeLessThan(0.002);
});

test("held and reduced-motion plants ignore sweeps without storing a delayed gust", () => {
  const state = new WindState(10);
  expect(state.impulse(30, 0, true)).toBeFalse();
  expect(state.impulse(30, 0, false, true)).toBeFalse();
  expect(state.update(10, 0.01, 0.01, false, 0)).toBe(0);
  expect(state.impulse(30, 0.02)).toBeTrue();
  expect(state.update(10, 0.03, 0.01, false, 1, 1, true)).toBe(0);
  expect(state.update(10, 0.04, 0.01, false, 0)).toBe(0);
});

test("gust bursts cool down per plant, not per sweep or direction", () => {
  const a = new WindState(0),
    b = new WindState(1);
  expect(a.impulse(7, 0)).toBeFalse();
  expect(a.impulse(-8, 0)).toBeTrue();
  expect(a.impulse(15, 0.64)).toBeFalse();
  expect(b.impulse(15, 0.64)).toBeTrue();
  expect(a.impulse(-15, 0.65)).toBeTrue();
  expect(b.impulse(15, 1)).toBeFalse();
});
