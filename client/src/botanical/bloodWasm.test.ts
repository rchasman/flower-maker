import { PLANT_KEY, packEmitters } from "./emitters.ts";
import {
  AURA_KINDS,
  BIO_PATTERNS,
  PARTICLE_KINDS,
} from "../data/flower-enums.ts";
import { composeFrame } from "./canvasPress.ts";
import { LIGHT_MODES, packLightUniform } from "./lighting.ts";
import { buildMarks } from "./marks.ts";
import { expandInstances, type Instance } from "./placement.ts";
import { PlateCache } from "./plates.ts";
import {
  computeSilhouette,
  engraveReference,
  createReferenceKernels,
} from "./referenceOracle.ts";
import { parsePlantTraits } from "./traits.ts";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { bloodHashes } from "../../../scripts/stamp-blood.ts";
import { instantiateBloodSync, setKernels } from "./bloodWasm.ts";
import {
  createBloodKernels,
  getKernels,
  initKernels,
  loadKernels,
} from "./kernels.ts";
import { mixInk } from "./lighting.ts";
import { dna01, hash } from "./raster.ts";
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

test("preload installs ABI 7 once and its mixer matches the TS oracle", async () => {
  const blood = getKernels().blood;
  if (!blood) throw new Error("Missing Blood preload");
  await initKernels();
  expect(getKernels().blood).toBe(blood);
  expect(blood.bk_abi()).toBe(7);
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

test("an incompatible module fails to load without replacing the installed backend", async () => {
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
  kernels: ReturnType<typeof getKernels> = createReferenceKernels(),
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
      groundX: 60 + i * 90,
      footY: 230 + 7 * i,
      groundY: 230 + 7 * i,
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
    expect(expected.visibility.includes(0x201)).toBeTrue();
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
      { ...q, footY: 205, groundY: 205 },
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

test("Blood caches each plume at 15 Hz and reuses its static gap across buckets", () => {
  const blood = instantiateBloodSync(bytes);
  const reuse: number[] = [];
  const native = createBloodKernels({
    ...blood,
    bk_aura_heat(...args) {
      reuse.push(blood.memory.f64(args[4]!, args[5]!)[12]!);
      return blood.bk_aura_heat(...args);
    },
  });
  const p = flower("Rose");
  const plants: Instance[] = ["Flame", "Shadow"].map(aura => ({
    ...p,
    part: "front",
    ambience: { ...p.ambience!, aura, auraSpeed: 1.3, particles: [] },
  }));
  for (const tick of [10.1, 10.9, 11.1, 11.9]) {
    const time = (tick - dna01(p.seed, 711)) / 15;
    const draw = () => buildMarks(view, plants, { time });
    const expected = reference(draw);
    expect(reference(draw, native)).toEqual(expected);
  }
  expect(reuse).toEqual([0, 0, 1, 1]);
});

test("stationary Blood poses reuse sparse samples but not stale clipping or sway", () => {
  const blood = instantiateBloodSync(bytes);
  let scans = 0,
    evaluations = 0;
  const native = createBloodKernels({
    ...blood,
    bk_aura_scan(...args) {
      scans++;
      return blood.bk_aura_scan(...args);
    },
    bk_aura_eval(...args) {
      evaluations++;
      return blood.bk_aura_eval(...args);
    },
  });
  const p = flower("Rose");
  const plant: Instance = {
    ...p,
    part: "front",
    footX: 8,
    growth: 0.45,
    ambience: { ...p.ambience!, aura: "Solar", particles: [] },
  };
  const draw = (time: number, shakeX: number, bend: number) => {
    const render = () =>
      buildMarks(view, [{ ...plant, bend }], { time, shakeX });
    expect(reference(render, native)).toEqual(reference(render));
  };
  draw(0, 0, 0);
  draw(1, 0, 0);
  draw(2, 0, 0);
  expect(scans).toBe(1);
  expect(evaluations).toBe(2);
  draw(3, 15, -7);
  draw(4, 15, -7);
  draw(5, 0, 0);
  expect(scans).toBe(2);
  expect(evaluations).toBe(4);
});

test("Blood contact renders wide vessel ellipses exactly and recovers after a trap", () => {
  const blood = instantiateBloodSync(bytes);
  let calls = 0;
  const native = createBloodKernels({
    ...blood,
    bk_marks_contact(...args) {
      const count = blood.bk_marks_contact(...args);
      if (++calls === 1) throw new WebAssembly.RuntimeError("contact trap");
      return count;
    },
  });
  const vessel: Instance = { ...flower("Rose"), part: "vessel", baseR: 64.75 };
  const draw = () =>
    buildMarks(view, [vessel], {
      selectedId: vessel.id,
      shakeX: 3,
      shakeY: -2,
    });
  const expected = reference(draw);
  expect(expected.count).toBeGreaterThan(0);
  expect(() => reference(draw, native)).toThrow("contact trap");
  expect(reference(draw, native)).toEqual(expected);
  expect(calls).toBe(2);
});

test("ABI 6 is rejected even when all kernel exports exist", async () => {
  const blood = getKernels().blood;
  if (!blood) throw new Error("Missing Blood preload");
  const fallback = await loadKernels(async () => ({
    ...blood,
    bk_abi: () => 6,
  }));
  expect(fallback).toEqual({});
  expect(() => reference(() => render(scene(), "lantern"), fallback)).toThrow(
    "Blood botanical kernels not initialized",
  );
  expect(getKernels().blood).toBe(blood);
});

test("blocked WASM cannot silently select a TS renderer", async () => {
  const fallback = await loadKernels(() =>
    Promise.reject(new Error("blocked")),
  );
  expect(fallback).toEqual({});
  expect(getKernels().blood?.bk_abi()).toBe(7);
  expect(() => reference(() => render(scene(), "lantern"), fallback)).toThrow(
    "Blood botanical kernels not initialized",
  );
});

// This function also runs in Chromium, so resolve its dependencies relative to the page.
async function compareGardenFrames(webgpu: boolean) {
  const kernels = await import("./kernels.ts");
  const canvas = await import("./referenceOracle.ts");
  const lighting = await import("./lighting.ts");
  const emitters = await import("./emitters.ts");
  const placement = await import("./placement.ts");
  const plates = await import("./plates.ts");
  const traits = await import("./traits.ts");
  await kernels.initKernels();
  const { blood, compose } = kernels.getKernels();
  if (!compose || blood?.bk_abi() !== 7)
    throw new Error("Expected Blood ABI 7");
  const press = webgpu
    ? await (await import("./webgpuPress.ts")).tryCreateWebGpuPress()
    : null;
  const ctx = webgpu
    ? document
        .createElement("canvas")
        .getContext("2d", { willReadFrequently: true })
    : null;
  if (webgpu && (!press || !ctx))
    throw new Error("WebGPU readback unavailable");
  const bed = { width: 480, height: 320 };
  const ground = new Uint32Array(bed.width * bed.height).fill(0xff775533);
  const ts = new Uint32Array(ground.length),
    wasm = ts.slice(),
    visibility = ts.slice(),
    expected = ts.slice();
  if (ctx) {
    ctx.canvas.width = bed.width;
    ctx.canvas.height = bed.height;
  }
  press?.resize(bed, ground);
  const rose = placement.expandInstances(
    [
      {
        id: "rose",
        x: 200,
        y: 260,
        traits: traits.parsePlantTraits("name: Rose", 43),
      },
    ],
    new plates.PlateCache(),
  )[0]!;
  const kindsByScene = [
    ["", ""],
    ["Solar", "Void", ""],
    ["Solar", ""],
    ["Rainbow", ""],
    ["Solar", "Rainbow", ""],
    [
      "Solar",
      "Void",
      "Rainbow",
      "Flame",
      "Moonlight",
      "Storm",
      "Prismatic",
      "Electric",
      "",
    ],
  ];
  const scenes: Instance[][] = kindsByScene.map(kinds =>
    kinds.map((aura, i) => ({
      ...rose,
      id: `plant-${i}`,
      tile: i,
      footX: [200, 260][i] ?? 30 + (i - 2) * 68,
      groundX: [200, 260][i] ?? 30 + (i - 2) * 68,
      footY: [260, 180][i] ?? 155 + (i % 3) * 60,
      groundY: [260, 180][i] ?? 155 + (i % 3) * 60,
      growth: i > 1 ? 0.54 + i * 0.05 : 1,
      alpha: i > 1 ? 0.81 : 1,
      ambience: { ...rose.ambience!, aura },
    })),
  );
  const tied = Array.from({ length: 3 }, (_, i) => ({
    ...rose,
    id: `tied-${i}`,
    footX: 120,
    groundX: 120,
    ambience: { ...rose.ambience!, aura: "Solar" },
  }));
  scenes.push([...tied, rose]);
  const stems = Array.from({ length: 13 }, (_, i) =>
    traits.parsePlantTraits(
      i === 2 ? "aura: {kind: Moonlight}" : "name: Rose",
      100 + i,
    ),
  );
  scenes.push(
    placement.expandInstances(
      [
        {
          id: "bouquet",
          x: 24,
          y: 250,
          traits: traits.parsePlantTraits("name: Rose", 43),
          constituents: stems,
          bend: 6,
          growth: 0.83,
          alpha: 0.79,
        },
        ...["Rainbow", "Solar", "Void"].map((aura, i) => ({
          id: aura,
          x: [110, 190, 2][i]!,
          y: [238, 280, 180][i]!,
          traits: traits.parsePlantTraits(`aura: {kind: ${aura}}`, 200 + i),
        })),
      ],
      new plates.PlateCache(),
    ),
  );
  let frames = 0;
  for (const instances of scenes) {
    for (const plant of instances) press?.upload(plant.tile, plant.plate);
    for (const mode of lighting.LIGHT_MODES) {
      const time = 2.1,
        shakeX = -2.7,
        shakeY = 3.3;
      const frame = {
        instances,
        time,
        shakeX,
        shakeY,
        light: lighting.packLightUniform({
          ...bed,
          mode,
          time,
          pointerX: 170,
          pointerY: 115,
        }),
        emitters: emitters.packEmitters(instances, time, shakeX, shakeY),
      };
      canvas.composeReference(ts, expected, bed, ground, [], frame);
      compose(wasm, visibility, bed, ground, [], frame);
      let gpu: Uint32Array | undefined;
      if (press && ctx) {
        press.draw(frame);
        ctx.drawImage(press.canvas, 0, 0);
        gpu = new Uint32Array(
          ctx.getImageData(0, 0, bed.width, bed.height).data.buffer,
        );
      }
      for (let i = 0; i < ts.length; i++) {
        if (
          wasm[i] !== ts[i] ||
          visibility[i] !== expected[i] ||
          (gpu && gpu[i] !== ts[i])
        )
          throw new Error(
            `${mode} ${instances.map(p => p.id).join(",")} at ${i}: TS ${ts[i]}, Blood ${wasm[i]}, GPU ${gpu?.[i]}`,
          );
      }
      frames++;
    }
  }
  press?.destroy();
  return frames;
}

test("ABI 7 and TS agree on bouquets, mixed emitters, signed shadows, shake and growth in every mode", async () => {
  expect(await compareGardenFrames(false)).toBe(48);
});

// WEBGPU_PARITY=1 bun test src/botanical/bloodWasm.test.ts (requires agent-browser)
if (process.env.WEBGPU_PARITY === "1") {
  test("headless Chromium WebGPU matches every TS and Blood pixel", async () => {
    const { createServer } = await import("vite");
    const server = await createServer({
      root: new URL("../../", import.meta.url).pathname,
      configFile: false,
      plugins: [
        {
          name: "parity-page",
          configureServer(vite) {
            vite.middlewares.use(
              "/src/botanical/parity.html",
              (_request, response) => {
                response.setHeader("Content-Type", "text/html");
                response.end("<!doctype html><title>WebGPU parity</title>");
              },
            );
          },
        },
      ],
      server: { host: "127.0.0.1", port: 0 },
      logLevel: "error",
    });
    const session = `garden-${process.pid}`;
    try {
      await server.listen();
      const url = new URL(
        "/src/botanical/parity.html",
        server.resolvedUrls!.local[0]!,
      );
      await Bun.$`agent-browser --session ${session} --args --enable-unsafe-webgpu,--ignore-gpu-blocklist open ${url.href}`.quiet();
      const script = `(${compareGardenFrames.toString()})(true)`;
      const result =
        await Bun.$`agent-browser --session ${session} eval ${script}`.text();
      expect(Number(result)).toBe(48);
    } finally {
      await Bun.$`agent-browser --session ${session} close`.quiet().nothrow();
      await server.close();
    }
  }, 30000);
}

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
        groundX: 80 + 150 * (i % 6),
        footY: 220 + 245 * Math.floor(i / 6),
        groundY: 220 + 245 * Math.floor(i / 6),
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
    const bed = { width: 960, height: 480 };
    const source = flower("Rose");
    const instances = Array.from({ length: 8 }, (_, i) => ({
      ...source,
      id: `solar-${i}`,
      footX: 90 + (i % 4) * 250,
      groundX: 90 + (i % 4) * 250,
      footY: 225 + 200 * (i >> 2),
      groundY: 225 + 200 * (i >> 2),
      ambience: { ...source.ambience!, aura: "Solar" },
    }));
    const frame = { instances, emitters: packEmitters(instances, 0) };
    const ground = new Uint32Array(bed.width * bed.height).fill(0xff775533);
    const pixels = new Uint32Array(ground.length),
      visibility = pixels.slice();
    const draw = () => composeFrame(pixels, visibility, bed, ground, [], frame);
    const blood = instantiateBloodSync(bytes);
    let elapsed = 0;
    const timed = createBloodKernels({
      ...blood,
      bk_shadow(...args) {
        const start = performance.now();
        const writes = blood.bk_shadow(...args);
        elapsed += performance.now() - start;
        return writes;
      },
    });
    const shadow: number[] = [];
    const ms = reference(
      () =>
        median(i => {
          elapsed = 0;
          draw();
          if (i >= 16) shadow.push(elapsed);
        }),
      timed,
    );
    shadow.sort((a, b) => a - b);
    console.info(
      "8 spread emitters 960x480",
      ms,
      reference(() => median(draw)),
      "Blood compose_shadow",
      ((shadow[15]! + shadow[16]!) / 2).toFixed(3),
    );
  }, 30000);
}
