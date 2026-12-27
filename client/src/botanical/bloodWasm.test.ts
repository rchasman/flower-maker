import { PLANT_KEY } from "./emitters.ts";
import {
  AURA_KINDS,
  BIO_PATTERNS,
  PARTICLE_KINDS,
} from "../data/flower-enums.ts";
import { composeFrame, engraveReference } from "./canvasPress.ts";
import { LIGHT_MODES, packLightUniform } from "./lighting.ts";
import { buildMarks } from "./marks.ts";
import { expandInstances, type Instance } from "./placement.ts";
import { PlateCache } from "./plates.ts";
import { computeSilhouette } from "./silhouette.ts";
import { parsePlantTraits } from "./traits.ts";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { bloodHashes } from "../../../scripts/stamp-blood.ts";
import { instantiateBloodSync, setKernels } from "./bloodWasm.ts";
import { getKernels, initKernels, loadKernels } from "./kernels.ts";
import { mixInk } from "./lighting.ts";
import { hash } from "./raster.ts";
import stamp from "./wasm/botanical_blood.json";

const bytes = readFileSync(
  new URL("./wasm/botanical_blood.wasm", import.meta.url),
);

test("the bundled Blood library has no host dependencies and matches its sources", () => {
  expect(
    WebAssembly.Module.imports(new WebAssembly.Module(bytes)),
  ).toHaveLength(0);
  expect(stamp).toMatchObject(bloodHashes());
  expect(stamp.bloodVersion).toStartWith("blood ");
});

test("preload installs ABI 3 once and its mixer matches the TS oracle", async () => {
  const blood = getKernels().blood;
  if (!blood) throw new Error("Missing Blood preload");
  await initKernels();
  expect(getKernels().blood).toBe(blood);
  expect(blood.bk_abi()).toBe(3);
  for (let i = 0; i < 256; i++) {
    const c = hash(i + 1),
      ink = hash(i + 257),
      a = hash(i + 513) % 257;
    expect(blood.bk_mix_ink(c, ink, a)).toBe(mixInk(c, ink, a));
  }
});

test("scratch views follow the current memory after growth", () => {
  const { memory } = instantiateBloodSync(bytes);
  const p = memory.alloc(32);
  try {
    memory.u32(p, 1)[0] = 0xffffffff;
    memory.f64(p + 8, 1)[0] = 0.75;
    memory.f32(p + 16, 1)[0] = 1.25;
    memory.memory.grow(1);
    expect(memory.u8(p, 1)[0]).toBe(255);
    expect(memory.u16(p, 1)[0]).toBe(65535);
    expect(memory.i32(p, 1)[0]).toBe(-1);
    expect(memory.f64(p + 8, 1)[0]).toBe(0.75);
    expect(memory.f32(p + 16, 1)[0]).toBe(1.25);
  } finally {
    memory.free(p, 32);
  }
});

test("an incompatible module falls back to TS without replacing the installed backend", async () => {
  const active = getKernels();
  const empty = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
  const fallback = await loadKernels(async () => instantiateBloodSync(empty));
  expect(fallback).toEqual({});
  expect(getKernels()).toBe(active);
});

const view = { width: 320, height: 320 };
function flower(name: string, seed = 43) {
  const traits = parsePlantTraits(`name: ${name}`, seed);
  return expandInstances(
    [{ id: name, x: 160, y: 245, traits, bend: 4 }],
    new PlateCache(),
  )[0]!;
}
function reference<T>(
  run: () => T,
  kernels: ReturnType<typeof getKernels> = {},
) {
  const active = getKernels();
  setKernels(kernels);
  try {
    return run();
  } finally {
    setKernels(active);
  }
}

test("Blood chamfer distances, crowns and perimeter samples match TS on petals and foliage", () => {
  const { silhouette } = getKernels();
  if (!silhouette) throw new Error("Missing silhouette kernel");
  for (const name of ["Rose", "Water Lily", "Pitcher Plant", "Fern"]) {
    const { plate } = flower(name),
      expected = computeSilhouette(plate),
      actual = silhouette(plate);
    expect(actual.dist, name).toEqual(expected.dist);
    expect(actual.crown, name).toEqual(expected.crown);
    expect(actual.crownEdge, name).toEqual(expected.crownEdge);
  }
});

test("Blood engraving matches both TS planes and crown for every bio pattern", () => {
  const { engrave } = getKernels();
  if (!engrave) throw new Error("Missing engraving kernel");
  for (const name of ["Rose", "Iris", "Sunflower"]) {
    const { plate, seed } = flower(name, 0xf1234521);
    for (const pattern of ["", ...BIO_PATTERNS]) {
      expect(engrave(plate, seed, pattern), `${name}: ${pattern}`).toEqual(
        engraveReference(plate, seed, pattern),
      );
    }
  }
});

function scene() {
  return ["Rose", "Iris", "Sunflower"].map((name, i) => {
    const p = flower(name, 43 + i);
    return {
      ...p,
      tile: i,
      footX: 60 + i * 90,
      footY: 230 + 7 * i,
      bend: 4.6 - i * 5,
      growth: 0.82 + i * 0.07,
      alpha: 0.68 + i * 0.1,
      pulse: 0.93,
      ambience: {
        ...p.ambience!,
        bioPattern: ["Pulse", "Spots", "Veins"][i]!,
        iridescence: 0.87,
        aura: ["Solar", "Flame", "Moonlight"][i]!,
      },
    };
  });
}
function render(
  instances: readonly Instance[],
  mode: (typeof LIGHT_MODES)[number],
) {
  const options = {
    shakeX: -2.7,
    shakeY: 3.3,
    time: 2.1,
    light: packLightUniform({
      mode,
      ...view,
      time: 2.1,
      pointerX: 170,
      pointerY: 115,
    }),
  };
  const ground = new Uint32Array(view.width * view.height).fill(0xff775533),
    pixels = new Uint32Array(ground.length),
    visibility = new Uint32Array(ground.length);
  const marks = buildMarks(view, instances, options);
  composeFrame(
    pixels,
    visibility,
    view,
    ground,
    instances.map(p => p.plate),
    { ...options, instances, marks },
  );
  return { pixels, visibility };
}
test("Blood and TS produce identical shaded pixels and visibility for all six lighting modes", () => {
  expect(getKernels().compose).toBeFunction();
  const actual = scene(),
    oracle = scene();
  for (const mode of LIGHT_MODES) {
    const expected = reference(() => render(oracle, mode));
    expect(expected.visibility.includes(1)).toBeTrue();
    expect(expected.visibility.includes(PLANT_KEY + 2)).toBeTrue();
    expect(render(actual, mode), mode).toEqual(expected);
  }
});

test("Blood marks clear slots, retain earlier frames and preserve TS ordering for every aura and particles", () => {
  expect(getKernels().marks).toBeFunction();
  const p = flower("Rose"),
    q = flower("Water Lily");
  const light = packLightUniform({
    mode: "moon",
    time: 1,
    pointerX: 30,
    pointerY: 50,
    ...view,
  });
  for (const aura of AURA_KINDS) {
    const plants = [
      {
        ...p,
        growth: 0.93,
        bend: -5,
        ambience: {
          ...p.ambience!,
          aura,
          particles: [...PARTICLE_KINDS, "Mist"],
        },
      },
      { ...q, footY: 205 },
    ];
    const options = {
      light,
      time: 1.13,
      shakeX: 3,
      shakeY: -2,
      selectedId: p.id,
      targetId: q.id,
      tether: { x1: 17, x2: 243, y1: 210, y2: 175 },
      gustBursts: [{ x: 140, y: 120, seed: 8, color: 0xff123456, age: 0.18 }],
    };
    const expected = reference(() => buildMarks(view, plants, options));
    const first = buildMarks(view, plants, options);
    expect(first, aura).toEqual(expected);
    buildMarks({ width: 160, height: 160 }, [q]);
    expect(first, aura).toEqual(expected);
    expect(buildMarks(view, plants, options), aura).toEqual(expected);
  }
});

test("blocked WASM renders the same frame with the TS fallback", async () => {
  const fallback = await loadKernels(() =>
    Promise.reject(new Error("blocked")),
  );
  expect(fallback).toEqual({});
  expect(getKernels().blood?.bk_abi()).toBe(3);
  const expected = reference(() => render(scene(), "lantern"), fallback);
  expect(expected.visibility.includes(PLANT_KEY + 1)).toBeTrue();
  expect(render(scene(), "lantern")).toEqual(expected);
});

// BLOOD_BENCH=1 bun test src/botanical/bloodWasm.test.ts
if (process.env.BLOOD_BENCH === "1") {
  test("median kernel timings on identical warmed scenes", () => {
    const { silhouette, engrave } = getKernels();
    if (!silhouette || !engrave || !getKernels().marks || !getKernels().compose)
      throw new Error("Missing Blood kernels");
    function median(fn: (i: number) => void) {
      const samples: number[] = [];
      for (let i = 0; i < 48; i++) {
        const start = performance.now();
        fn(i);
        if (i >= 16) samples.push(performance.now() - start);
      }
      samples.sort((a, b) => a - b);
      return ((samples[15]! + samples[16]!) / 2).toFixed(3);
    }
    const { plate, seed } = flower("Rose");
    console.info("ms: Blood / TS");
    console.info(
      "cold silhouette",
      median(() => silhouette(plate)),
      median(() => computeSilhouette(plate)),
    );
    console.info(
      "cold engrave Veins",
      median(() => engrave(plate, seed, "Veins")),
      median(() => engraveReference(plate, seed, "Veins")),
    );
    function marks(count: number) {
      const p = flower("Rose"),
        bed = { width: 960, height: 245 * Math.ceil(count / 6) + 20 };
      const plants: Instance[] = Array.from({ length: count }, (_, i) => ({
        ...p,
        part: "front",
        seed: p.seed + i,
        footX: 80 + 150 * (i % 6),
        footY: 220 + 245 * Math.floor(i / 6),
        ambience: { ...p.ambience!, aura: AURA_KINDS[i % AURA_KINDS.length]! },
      }));
      return median(i => buildMarks(bed, plants, { time: i / 60 }));
    }
    for (const count of [1, 8, 24, 50])
      console.info(
        `warm marks ${count}`,
        marks(count),
        reference(() => marks(count)),
      );
    function compose() {
      const instances = scene(),
        plates = instances.map(p => p.plate),
        ground = new Uint32Array(view.width * view.height).fill(0xff775533),
        pixels = new Uint32Array(ground.length),
        visibility = new Uint32Array(ground.length);
      const light = packLightUniform({
        ...view,
        mode: "lantern",
        pointerX: 170,
        pointerY: 115,
        time: 2.1,
      });
      const frame = {
        instances,
        light,
        time: 2.1,
        marks: buildMarks(view, instances, { light, time: 2.1 }),
      };
      return median(() =>
        composeFrame(pixels, visibility, view, ground, plates, frame),
      );
    }
    console.info("compose 320x320", compose(), reference(compose));
  }, 30000);
}
