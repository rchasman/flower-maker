import { composeReference } from "./referenceOracle.ts";
import { expect, test } from "bun:test";
import { AURA_KINDS } from "../data/flower-enums.ts";
import { dischargeFlash, dischargeSlots, PRISM_INKS } from "./auraLight.ts";
import { ROOT_X, ROOT_Y, TILE_W } from "./bake.ts";
import { packDrawList, PLANT_WORDS } from "./drawList.ts";
import { composeFrame, engravedPlate } from "./canvasPress.ts";
import {
  emitGround,
  emitInk,
  emitPlant,
  NO_EMITTERS,
  packEmitters,
  plantCasts,
  PLANT_KEY,
} from "./emitters.ts";
import { PALETTE } from "./inks.ts";
import { getKernels } from "./kernels.ts";
import { LIGHT_MODES, mixInk, packLightUniform } from "./lighting.ts";
import { expandInstances, roundFoot, type Instance } from "./placement.ts";
import { vesselLayout } from "./vessel.ts";
import { PlateCache } from "./plates.ts";
import { parsePlantTraits } from "./traits.ts";

const view = { width: 384, height: 320 };
const soil = 0xff775533,
  ground = new Uint32Array(view.width * view.height).fill(soil);
const traits = parsePlantTraits("name: Rose", 43);
const [rose] = expandInstances(
  [{ id: "rose", x: 192, y: 225, traits }],
  new PlateCache(),
);
function flower(aura = "", footX = 192): Instance {
  return {
    ...rose!,
    id: `${aura}:${footX}`,
    footX,
    ambience: { ...traits.ambience, aura },
  };
}
function render(
  instances: Instance[],
  emitters = packEmitters(instances, 2.1),
  compose = composeReference,
) {
  const pixels = new Uint32Array(ground.length),
    visibility = new Uint32Array(ground.length);
  compose(pixels, visibility, view, ground, [], {
    instances,
    emitters,
    time: 2.1,
  });
  return { pixels, visibility };
}
function center(visibility: Uint32Array) {
  let total = 0,
    count = 0;
  visibility.forEach((v, i) => {
    if (v < PLANT_KEY && v & 2) {
      total += i % view.width;
      count++;
    }
  });
  expect(count).toBeGreaterThan(50);
  return total / count;
}

test("archival casts without emitters match the six lighting reference frames", () => {
  expect(plantCasts(0, "receiver", 192, 225)).toEqual([0x008e96b8, 0, 0, 0]);
  // CRC32 of the ABI 6 reference frames, in LIGHT_MODES order.
  const checksums = [
    2089141419, 540423186, 1391338660, 3036681434, 4130692359, 446911737,
  ];
  for (const [i, mode] of LIGHT_MODES.entries()) {
    const pixels = new Uint32Array(ground.length);
    const light = packLightUniform({
      ...view,
      mode,
      time: 2.1,
      pointerX: 170,
      pointerY: 115,
    });
    composeReference(pixels, new Uint32Array(ground.length), view, ground, [], {
      instances: [flower()],
      time: 2.1,
      light,
    });
    expect(Bun.hash.crc32(pixels), mode).toBe(checksums[i]!);
  }
});

test("key zero preserves the ABI 5 Solar and Rainbow ground bytes", () => {
  const receiver = flower("", 245);
  const E = packEmitters([receiver, flower("Solar"), flower("Rainbow")], 0);
  const baseline = render([], E).pixels;
  expect(Bun.hash.crc32(baseline)).toBe(1279659652);
  const { pixels, visibility } = render([receiver], E);
  expect(visibility.includes(0)).toBeTrue();
  expect(visibility.includes(0x200 * 6)).toBeTrue();
  expect(visibility.includes(0x201 * 6)).toBeTrue();
  expect(
    pixels.every((c, i) => visibility[i] !== 0 || c === baseline[i]),
  ).toBeTrue();
});

test("all eighteen shadow bits fit below the first plant", () => {
  expect(0x3ffff).toBeLessThan(PLANT_KEY);
  expect(PLANT_KEY).toBe(0x40000);
});

test("far Solar casts beyond its local light pool and grows continuously", () => {
  const source = { ...flower("Solar", 60), footY: 200, groundY: 200 };
  let previous = [142, 0];
  for (let step = 0; step <= 256; step++) {
    const E = packEmitters([{ ...source, growth: step / 256 }], 0);
    const casts = plantCasts(1, "receiver", 410, 200, undefined, E);
    if (!step) expect(casts).toEqual([0x008e96b8, 0, 0, 0]);
    if (step === 256) expect(casts).toEqual([0, 0x01be8ceb, 0, 0x10100]);
    const densities = casts.slice(0, 2).map(word => (word >> 16) & 255);
    for (const [i, d] of densities.entries())
      expect(Math.abs(d - previous[i]!)).toBeLessThanOrEqual(10);
    previous = densities;
  }
});

test("a foreground Solar projects backward but stops at the soil horizon", () => {
  const source = { ...flower("Solar", 200), footY: 260, groundY: 260 };
  for (const footY of [180, 124]) {
    const plants = [source, { ...flower("", 260), footY, groundY: footY }];
    const E = packEmitters(plants, 0);
    if (footY === 180)
      expect(plantCasts(1, "receiver", 260, footY, undefined, E)[1]).toBe(
        0x01be609c,
      );
    const { visibility } = render(plants, E);
    const horizon = Math.trunc(view.height * 0.34);
    const shadow = (key: number) => key < PLANT_KEY && (key & 2) !== 0;
    expect(
      visibility.subarray(0, horizon * view.width).some(shadow),
    ).toBeFalse();
    expect(
      visibility
        .subarray(horizon * view.width, (footY - 3) * view.width)
        .some(shadow),
    ).toBeTrue();
  }
});

test("three or eight equal Solars retain a dense shared cast on every receiver", () => {
  for (const count of [3, 8]) {
    const E = packEmitters(
      Array.from({ length: count }, () => flower("Solar", 192)),
      0,
    );
    for (const x of [35, 155, 225, 350]) {
      const casts = plantCasts(count, "receiver", x, 225, undefined, E);
      expect(
        casts.slice(0, 3).some(word => ((word >> 16) & 255) >= 100),
      ).toBeTrue();
    }
  }
});

test("Flame flicker and Storm flashes change live strength but not projected casts", () => {
  for (const kind of ["Flame", "Storm"]) {
    const source = flower(kind, 100);
    const live = new Set<number>();
    const casts = new Set<string>();
    for (let frame = 0; frame < 600; frame++) {
      const E = packEmitters([source], frame / 60);
      live.add(E.words[13]! & 255);
      casts.add(plantCasts(1, "receiver", 192, 225, undefined, E).join());
    }
    expect(live.size, kind).toBeGreaterThan(1);
    expect(casts.size, kind).toBe(1);
  }
});

test("Void dims distant plants and ramps open soil without steering shadows", () => {
  const instances = [
    { ...flower("Void", 40), footY: 280, groundY: 280 },
    { ...flower("", 350), footY: 145, groundY: 145 },
  ];
  const E = packEmitters(instances, 0);
  const casts = plantCasts(1, "receiver", 350, 145, undefined, E);
  expect(casts).toEqual([0x008e96b8, 0, 0, 0]);
  const out = { key: 0, shade: 0, tint: 0 };
  emitPlant(out, 350, 130, 145, 0, 0, 15, 4, 0, casts[3]!, E.words);
  expect(out.shade).toBe(71);
  const { pixels } = render(instances, E);
  const index = Math.trunc(view.height * 0.34) * view.width + 225;
  expect(pixels[index]).toBe(soil);
  expect(pixels[index + 8 * view.width]).toBe(mixInk(soil, PALETTE[6]!, 35));
  expect(pixels[index + 16 * view.width]).toBe(mixInk(soil, PALETTE[6]!, 71));
});

test("selection glow cannot project, and the archival shadow still darkens soil exactly once", () => {
  const p = { ...flower(), glow: 1 };
  expect(packEmitters([p], 4)).toBe(NO_EMITTERS);
  const { pixels, visibility } = render([p, p]);
  expect(visibility.includes(PLANT_KEY + 1)).toBeTrue();
  expect(visibility.includes(0x201)).toBeTrue();
  expect(
    pixels.every(
      (c, i) => visibility[i] !== 0x201 || c === mixInk(soil, PALETTE[6]!, 112),
    ),
  ).toBeTrue();
});
test("Solar lights the facing edge and casts the silhouette away from its source", () => {
  const E = packEmitters([flower("Solar", 100)], 0).words;
  function edge(face: number) {
    const out = { key: 0, shade: 0, tint: 0 };
    emitPlant(out, 192, E[9]!, 225, 0, face, 15, 4, 0, 0x100, E);
    return out;
  }
  expect(edge(8).key).toBeGreaterThan(edge(0).key);
  expect(edge(0).shade).toBeGreaterThan(edge(8).shade);
  const right = center(render([flower("Solar", 100), flower()]).visibility),
    left = center(render([flower("Solar", 284), flower()]).visibility);
  expect(right).toBeGreaterThan(220);
  expect(left).toBeLessThan(164);
  expect(Math.abs(right + left - 384)).toBeLessThan(30);
});
test("second and third casts fade to zero at a swap without changing the dominant cast", () => {
  function casts(x: number) {
    const E = packEmitters(
      [flower("Solar", 158), flower("Moonlight", 100), flower("Moonlight", x)],
      0,
    );
    return plantCasts(3, "receiver", 192, 225, undefined, E);
  }
  const before = casts(282),
    tie = casts(284),
    after = casts(286);
  const density = (word: number) => (word >> 16) & 255;
  expect(density(tie[0]!)).toBe(190);
  expect(density(tie[1]!)).toBe(38);
  expect(density(tie[2]!)).toBe(0);
  expect(before[2]! >> 24).not.toBe(after[2]! >> 24);
  for (const side of [before, after]) {
    expect(density(side[2]!)).toBeLessThan(4);
    expect(Math.abs(density(side[1]!) - density(tie[1]!))).toBeLessThan(4);
  }
});
test("Rainbow can light soil shadowed by Solar without leaking Solar through it", () => {
  const instances = [flower("Solar", 122), flower("Rainbow", 250), flower()];
  const { visibility, pixels } = render(instances);
  const dark = mixInk(soil, PALETTE[6]!, 112);
  expect(
    pixels.some((c, i) => visibility[i] === 0x201 << 1 && c !== dark),
  ).toBeTrue();
  expect(
    emitGround(dark, 192, 225, 0x201 * 6, packEmitters(instances, 0).words),
  ).toBe(dark);
});
test("Rainbow cycles through exactly five spectral inks", () => {
  const rainbow = packEmitters([flower("Rainbow")], 0);
  const E = rainbow.words;
  const inks = new Set<number>();
  for (let dx = -160; dx <= 160; dx++)
    inks.add(emitInk(E, 8, dx, 1 + Math.abs(dx - 60), 150, 0));
  for (let dy = -160; dy <= 160; dy++) inks.add(emitInk(E, 8, 10, dy, 150, 0));
  expect(inks).toEqual(new Set(PRISM_INKS));
  expect(
    plantCasts(1, "receiver", 260, 225, undefined, rainbow)[1]! >>> 24,
  ).toBe(1);
});
test("a brighter spectral ink dims monotonically from open soil to penumbra to umbra", () => {
  const E = packEmitters([flower("Rainbow")], 0).words;
  const luma = (c: number) =>
    (54 * (c & 255) + 183 * ((c >> 8) & 255) + 19 * ((c >> 16) & 255)) / 256;
  for (let x = 0; x < view.width; x++) {
    const light = (key: number) => luma(emitGround(soil, x, 225, key, E));
    const lit = light(0),
      half = light(0x400),
      full = light(0x402);
    expect(full).toBeLessThanOrEqual(half + 1);
    expect(half).toBeLessThanOrEqual(lit + 1);
    if (x === 192) {
      expect(half).toBeGreaterThan(full);
      expect(lit).toBeGreaterThan(half);
    }
  }
});
test("blocked Solar still spends its budget before Rainbow", () => {
  const E = packEmitters([flower("Solar"), flower("Rainbow")], 0).words;
  // Isolate Rainbow in the red channel. Solar spends budget but mixes black into black.
  E[12] = 0xff000000;
  E.fill(0xff0000ff, 2, 7);
  const red = (key: number) => emitGround(0xff000000, 193, 225, key, E) & 255;
  const lit = red(0);
  expect(lit).toBeGreaterThan(0);
  expect(red(0x402)).toBe(lit);
  E[13] = 0;
  expect(red(0)).toBeGreaterThan(lit);
});
test("Void sink weight ignores both pooled and individual shadow levels", () => {
  const E = packEmitters([flower("Void")], 0).words;
  const shade = (key: number) => emitGround(soil, 192, 225, key, E);
  expect(shade(0)).not.toBe(soil);
  for (const key of [0x200, 0x201, 0x400, 0x402])
    expect(shade(key)).toBe(shade(0));
});
test("projected light changes the plant but preserves every archival outline", () => {
  const instances = [flower("Solar", 102), flower()];
  const base = render(instances, NO_EMITTERS),
    lit = render(instances);
  let outlines = 0,
    changed = 0;
  for (const [i, c] of base.pixels.entries())
    if (base.visibility[i] === PLANT_KEY + 1) {
      if (c === PALETTE[6]) {
        outlines++;
        expect(lit.pixels[i]).toBe(c);
      } else if (lit.pixels[i] !== c) changed++;
    }
  expect(outlines).toBeGreaterThan(10);
  expect(changed).toBeGreaterThan(100);
});
test("moving a source refreshes unoccluded soil and the receiver's shadow", () => {
  const a = render([flower("Solar", 100), flower()]),
    b = render([flower("Solar", 280), flower()]);
  expect(
    a.pixels.some(
      (c, i) => !a.visibility[i] && !b.visibility[i] && c !== b.pixels[i],
    ),
  ).toBeTrue();
  expect(
    a.visibility.some((v, i) => v === 0x201 << 1 && b.visibility[i] === 0),
  ).toBeTrue();
});
test("all aura modes match the Blood compositor byte for byte", () => {
  expect(getKernels().compose).toBeFunction();
  for (const kind of AURA_KINDS) {
    const instances = [flower(kind, 115), flower()],
      emitters = packEmitters(instances, 2.1);
    expect(emitters.words[0], kind).toBe(1);
    expect(render(instances, emitters, composeFrame), kind).toEqual(
      render(instances, emitters),
    );
  }
});
test("eight-emitter CPU frame stays bounded and ignores animated flicker when picking winners", () => {
  const instances = Array.from({ length: 9 }, (_, i) => ({
    ...flower(i === 0 ? "Flame" : "Moonlight", 48 + 36 * i),
    seed: 100 - i,
  }));
  const emitters = packEmitters(instances, 0);
  expect(emitters.words.byteLength).toBe(288);
  expect(emitters.words[0]).toBe(8);
  expect([...emitters.owners]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(packEmitters(instances, 3.8).owners).toEqual(emitters.owners);
  const selected = instances.slice(1).map(p => ({ ...p, seed: 43 }));
  const E = packEmitters(selected, 0);
  render(selected, E);
  const samples = Array.from({ length: 5 }, () => {
    const start = performance.now();
    render(selected, E);
    return performance.now() - start;
  }).sort((a, b) => a - b);
  console.info(`8 emitters, 384x320 TS median: ${samples[2]!.toFixed(2)} ms`);
  expect(samples[2]!).toBeLessThan(100);
});
test("discharges fade, respect reduced motion and keep a scene below three flashes per second", () => {
  const p = flower("Electric"),
    storm = flower("Storm");
  const instances = [
    p,
    {
      ...storm,
      seed: 48,
      plate: new PlateCache().plant(parsePlantTraits("name: Iris", 48)).plate,
    },
  ];
  let previous = -1,
    peaks = 0,
    wasBright = false;
  for (let frame = 0; frame < 1200; frame++) {
    const time = frame / 60,
      slots = dischargeSlots(p.seed, time * 0.6, false),
      flash = dischargeFlash(time, p.seed, 0.6);
    if (slots.some(s => s.active)) expect(flash).toBe(255);
    else if (slots.some(s => s.afterglow)) {
      const age = Math.min(...slots.map(s => s.age));
      if (age > 0.21 && age < 0.23) expect(flash).toBeWithin(114, 142);
      if (age > 0.3) expect(flash).toBeLessThan(26);
    } else expect(flash).toBe(0);
    const E = packEmitters(instances, time).words,
      bright = (E[13]! & 255) === 250 || (E[21]! & 255) === 250;
    if (bright && !wasBright) {
      expect(time - previous).toBeGreaterThan(0.48);
      previous = time;
      peaks++;
    }
    wasBright = bright;
  }
  expect(peaks).toBeGreaterThan(2);
  const reduced = packEmitters(instances, 3, 0, 0, true).words;
  expect([reduced[1], reduced[13]! & 255, reduced[21]! & 255]).toEqual([
    0, 60, 40,
  ]);
});
test("pattern-only bioluminescence glows and merged effects override only populated channels", () => {
  const edited = parsePlantTraits(
    `aura: {kind: Solar}
ornamentation:
  bioluminescence: {pattern: Whole}
  particles: [{kind: Sparkle}]
  iridescence: {intensity: 0.8}`,
    12,
  );
  expect(edited.ambience.bioIntensity).toBe(0.65);
  const [, plant] = expandInstances(
    [{ id: "bouquet", x: 100, y: 200, traits: edited, constituents: [traits] }],
    new PlateCache(),
  );
  expect(plant!.ambience).toMatchObject({
    aura: "Solar",
    bioPattern: "Whole",
    bioIntensity: 0.65,
    particles: ["Sparkle"],
    iridescence: 0.8,
  });
  const bio = {
    ...flower(),
    pulse: 1,
    ambience: { ...edited.ambience, aura: "" },
  };
  const E = packEmitters([bio], 0).words;
  expect(E[13]).toBe(150 | (150 << 16));
  expect(E[12]! >>> 0).toBe(edited.ambience.bioColor);
});

test("merging luminous flowers into a bouquet keeps a single emitter instead of stacking", () => {
  const solar = parsePlantTraits("aura: {kind: Solar}", 40);
  const plain = parsePlantTraits("name: Plain", 41);
  const instances = expandInstances(
    [
      {
        id: "merged",
        x: 160,
        y: 220,
        traits: solar,
        constituents: [
          solar,
          { ...solar, seed: 42 },
          plain,
          { ...plain, seed: 43 },
        ],
      },
    ],
    new PlateCache(),
  );
  const stems = instances.filter(p => p.part === "rear" || p.part === "front");
  expect(stems.filter(p => p.ambience?.aura === "Solar")).toHaveLength(2);
  const solo = packEmitters(
    expandInstances(
      [{ id: "solo", x: 160, y: 220, traits: solar }],
      new PlateCache(),
    ),
    1,
  ).words;
  const merged = packEmitters(instances, 1).words;
  expect(merged[0]).toBe(1);
  expect(merged[7]).toBe(solo[7]);
  expect(merged[13]).toBe(solo[13]);
});

function bouquet(growth = 1, glowing = false) {
  const constituents = Array.from({ length: 13 }, (_, i) => ({
    ...traits,
    seed: 50 + i,
    ambience: { ...traits.ambience, aura: glowing && i === 2 ? "Solar" : "" },
  }));
  return expandInstances(
    [{ id: "vase", x: 192, y: 225, traits, growth, constituents }],
    new PlateCache(),
  );
}

test("all 15 bouquet parts share ground while the stem roots follow the growing mouth", () => {
  const { top, lipDrop } = vesselLayout(undefined, 13, 1);
  for (const growth of [1, 0.63]) {
    const parts = bouquet(growth);
    expect(parts).toHaveLength(15);
    for (const p of parts) {
      expect(p.groundY).toBe(225);
      const stem = p.part === "front" || p.part === "rear";
      expect(p.groundX).toBe(192);
      const offset = (p.footX - 192) / growth;
      const root = roundFoot((top + lipDrop(offset) + 2) * growth);
      expect(Math.abs(p.footY - 225 - (stem ? root : 0))).toBeLessThanOrEqual(
        1,
      );
    }
  }
});

function headers(instances: Instance[]) {
  const emitters = packEmitters(instances, 0, 2.7, -1.8);
  const { words } = packDrawList(
    { instances, emitters, shakeX: 2.7, shakeY: -1.8 },
    new Int32Array(),
  );
  return instances.map((_, i) =>
    words.slice(i * PLANT_WORDS + 15, i * PLANT_WORDS + 20),
  );
}

test("an external Solar casts from the common ground plane at each spread stem", () => {
  const parts = bouquet();
  const y = Math.floor((parts[1]!.footY + 225) / 2);
  const scene = [...parts, { ...flower("Solar", 70), footY: y, groundY: y }];
  const casts = headers(scene);
  const emitters = packEmitters(scene, 0, 2.7, -1.8);
  for (const [i, part] of parts.entries()) {
    const header = casts[i]!;
    expect(header[1]).not.toBe(0);
    expect([...header]).toEqual([
      ...plantCasts(i, part.id, part.footX + 3, 223, undefined, emitters),
      223,
    ]);
  }
  expect(casts[0]).toEqual(casts[14]!);
  expect(casts[0]).not.toEqual(casts[1]!);
});

test("a bouquet light fills every part without self-casts and only masks its own stem", () => {
  const parts = bouquet(1, true);
  const casts = headers(parts);
  expect(parts.filter(p => p.ambience?.aura === "Solar")).toHaveLength(1);
  for (const [i, p] of parts.entries()) {
    expect([...casts[i]!]).toEqual([
      0x000f96b8,
      0,
      0,
      p.ambience?.aura === "Solar" ? 257 : 256,
      223,
    ]);
  }
});

test("bouquet emitters anchor at shaken ground but shine from the lifted crown", () => {
  const parts = bouquet(0.63, true);
  const E = packEmitters(parts, 0, 2.7, -1.8);
  const p = parts.find(part => part.ambience?.aura === "Solar")!;
  const { crownY } = engravedPlate(p.plate, p.seed, p.ambience?.bioPattern);
  expect(E.words[11]).toBe(223);
  expect(E.words[9]).toBe(
    p.footY - 2 - Math.round((ROOT_Y - crownY) * p.growth),
  );
  expect(E.ownerIds).toEqual(["vase"]);
});

test("vertical shear stays continuous across the emitter ground plane", () => {
  const E = packEmitters([flower("Solar", 96)], 0);
  function shear(delta: number) {
    const word = plantCasts(1, "receiver", 192, 225 + delta, undefined, E)[1]!;
    return ((word >> 8) & 255) - 128;
  }
  // With dx = 96 these depths give t = 0, -1, -4, -10, -11, -12.
  expect([0, -2, -6, -14, -16, -17].map(shear)).toEqual([
    12, 9, 0, -18, -21, -22,
  ]);
  expect(shear(-180)).toBe(-32);
  expect(shear(180)).toBe(48);
  for (let d = -180; d < 180; d++)
    expect(Math.abs(shear(d + 1) - shear(d))).toBeLessThanOrEqual(3);
});

function strip(v: number, lift = 40): Instance {
  const p = flower();
  const texels = new Uint32Array(p.plate.texels.length);
  const y = ROOT_Y + v;
  texels.fill(8, y * TILE_W + ROOT_X, y * TILE_W + ROOT_X + 32);
  return {
    ...p,
    footY: 225 - lift,
    bend: 8,
    plate: {
      ...p.plate,
      reach: 20,
      texels,
      bounds: { minX: ROOT_X, maxX: ROOT_X + 31, minY: y, maxY: y },
    },
  };
}
function shadowPixels(instances: Instance[], source?: Instance) {
  const visibility = new Uint32Array(ground.length);
  const emitters = packEmitters(
    source ? [...instances, source] : instances,
    0,
    2.6,
    -1.7,
  );
  composeReference(
    new Uint32Array(ground.length),
    visibility,
    view,
    ground,
    [],
    { instances, emitters, shakeX: 2.6, shakeY: -1.7 },
  );
  const points: number[] = [];
  visibility.forEach((key, i) => {
    if (key && key < PLANT_KEY) points.push(i);
  });
  return { points, visibility };
}

test("opaque strips project from shaken ground with signed shear, root sway and clamped lift", () => {
  const source = { ...flower("Solar", 192), footY: 305, groundY: 305 };
  for (const [p, x, y, light] of [
    [strip(0), 217, 231, undefined],
    [strip(-20), 236, 236, undefined],
    [strip(3, 1), 195, 223, undefined],
    [strip(0), 195, 211, source],
  ] satisfies [Instance, number, number, Instance | undefined][]) {
    const { points, visibility } = shadowPixels([p], light);
    const expected = Array.from(
      { length: 32 },
      (_, i) => y * view.width + x + i,
    );
    expect(points).toEqual(expected);
    const half = light ? 0x400 : 0x200;
    expect(points.every(i => visibility[i]! & half)).toBeTrue();
    if (p.footY + p.plate.bounds.minY - ROOT_Y >= p.groundY)
      expect(points.every(i => visibility[i] === 0x201)).toBeTrue();
  }
});

test("13 fully opaque stems with different seeds preserve one screen-space shadow mask", () => {
  const p = strip(0);
  const one = shadowPixels([p]);
  expect(one.points).toHaveLength(32);
  expect(Math.floor(one.points[0]! / view.width)).toBe(231);
  const many = shadowPixels(
    Array.from({ length: 13 }, (_, seed) => ({ ...p, seed })),
  );
  expect(many.points).toEqual(one.points);
  expect(
    one.points.every(i => many.visibility[i] === one.visibility[i]),
  ).toBeTrue();
});
