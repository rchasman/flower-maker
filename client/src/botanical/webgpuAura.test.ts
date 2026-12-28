import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { installBloodSync } from "./kernels.ts";
import { create, globals } from "webgpu";
import { AURA_KINDS } from "../data/flower-enums.ts";
import { composeFrame } from "./canvasPress.ts";
import { packEmitters } from "./emitters.ts";
import { LIGHT_MODES, packLightUniform, type LightMode } from "./lighting.ts";
import { buildGpuMarks, buildMarks, unpackMarks } from "./marks.ts";
import { expandInstances, type Instance } from "./placement.ts";
import { PlateCache } from "./plates.ts";
import {
  LIGHT_INKS,
  MARK_GROUND,
  MARK_YIELD_AURA,
  PEARLS,
  PLANT_KEY,
  PLANT_WORDS,
} from "./pressConstants.ts";
import type { PressFrame } from "./press.ts";
import { parsePlantTraits } from "./traits.ts";
import { createHeadlessWebGpuPress } from "./webgpuPress.ts";

const atlasAllocations: string[] = [];
const checks = new Map<string, () => Promise<void>>();
const view = { width: 351, height: 311 };
const ground = new Uint32Array(view.width * view.height).fill(0xff775533);
let press: Awaited<ReturnType<typeof createHeadlessWebGpuPress>>;
const traits = parsePlantTraits("name: Rose", 43);
const rose = expandInstances(
  [{ id: "rose", x: 166, y: 248, bend: -5, traits }],
  new PlateCache(),
)[0]!;
function flower(aura: string): Instance {
  return {
    ...rose,
    part: "front",
    ambience: {
      ...rose.ambience!,
      aura,
      auraSpeed: 1.3,
      auraRadius: 0.82,
      particles: [],
    },
  };
}
function frameFor(instances: Instance[], mode: LightMode, time = 1.13) {
  const shakeX = 3,
    shakeY = -2;
  const light = packLightUniform({
    mode,
    time,
    ...view,
    pointerX: 130,
    pointerY: 155,
  });
  return {
    instances,
    light,
    time,
    shakeX,
    shakeY,
    emitters: packEmitters(instances, time, shakeX, shakeY),
  };
}
function blood(frame: PressFrame) {
  const pixels = new Uint32Array(ground.length);
  composeFrame(pixels, new Uint32Array(ground.length), view, ground, [], frame);
  return pixels;
}
async function draw(frame: PressFrame) {
  press.draw(frame);
  return press.readPixels();
}

checks.set(
  "Dawn bouquet, contacts and signed shadows match Blood exactly in all light modes",
  async () => {
    const instances = expandInstances(
      [
        {
          id: "bouquet",
          x: 164,
          y: 263,
          bend: 4,
          traits,
          constituents: [
            traits,
            parsePlantTraits("name: Iris", 47),
            parsePlantTraits("name: Sunflower", 65),
          ],
        },
      ],
      new PlateCache(),
    );
    for (const p of instances) press.upload(p.tile, p.plate);
    for (const mode of LIGHT_MODES) {
      const frame = frameFor(instances, mode);
      const options = { ...frame, selectedId: "bouquet" };
      const marks = buildMarks(view, instances, options);
      const expected = blood({ ...frame, marks });
      assert.deepEqual(
        await draw({ ...frame, ...buildGpuMarks(view, instances, options) }),
        expected,
        mode,
      );
      assert.deepEqual(await draw({ ...frame, marks }), expected, mode);
    }
  },
);

checks.set(
  "Dawn splats every swaying aura and lights its visible dots like Blood",
  async () => {
    press.upload(rose.tile, rose.plate);
    for (const kind of AURA_KINDS) {
      const instances = [flower(kind)];
      let mismatches = 0,
        active = 0;
      for (const [i, mode] of LIGHT_MODES.entries()) {
        const frame = frameFor(instances, mode, 1.13 + i / 60);
        const layers = buildGpuMarks(view, instances, frame);
        assert.equal(layers.auras.length, 1);
        const marks = buildMarks(view, instances, frame);
        const expected = blood({ ...frame, marks });
        const actual = await draw({ ...frame, ...layers });
        const withoutAura = blood({ ...frame, marks: layers.postMarks });
        let changed = 0,
          wrong = 0;
        for (let k = 0; k < actual.length; k++) {
          if (expected[k] !== withoutAura[k]) changed++;
          if (expected[k] !== actual[k]) wrong++;
        }
        assert.ok(changed > 0, kind);
        assert.ok(
          wrong < changed * 0.01,
          `${kind} ${mode}: ${wrong}/${changed} visible dots`,
        );
        active += changed;
        mismatches += wrong;
      }
      console.info(
        `${kind}: ${mismatches} differing pixels, ${active} visible aura dots, ${(100 * (1 - mismatches / (ground.length * LIGHT_MODES.length))).toFixed(6)}% frame agreement`,
      );
    }
  },
);

checks.set(
  "foreground pre-marks and aura pixels survive gusts; overflow alone rebuilds CPU marks",
  async () => {
    const instances = [flower("Solar")];
    press.upload(rose.tile, rose.plate);
    const frame = frameFor(instances, "archival");
    const layers = buildGpuMarks(view, instances, frame);
    const baseline = await draw({ ...frame, ...layers });
    const bare = blood(frame);
    const first = baseline.findIndex((color, i) => color !== bare[i]);
    const second = baseline.findIndex(
      (color, i) => i > first && color !== bare[i],
    );
    assert.ok(first > 0);
    assert.ok(second > first);
    const gusts = buildGpuMarks(view, [], {
      gustBursts: [{ x: 100, y: 100, seed: 99, color: 0xffabcdef, age: 0.25 }],
    }).postMarks;
    assert.ok(gusts.count > 0);
    const yieldBit = gusts.words[0]! & MARK_YIELD_AURA;
    assert.equal(yieldBit, MARK_YIELD_AURA);
    assert.ok(unpackMarks(gusts).every(mark => mark.index < ground.length));
    let fallbacks = 0;
    const fallbackMarks = () => {
      fallbacks++;
      return buildMarks(view, instances, frame);
    };
    const composed = await draw({
      ...frame,
      ...layers,
      fallbackMarks,
      preMarks: { count: 1, words: Uint32Array.of(first, 0xff010203) },
      postMarks: {
        count: 2,
        words: Uint32Array.of(
          second | yieldBit,
          0xff010203,
          0 | yieldBit,
          0xff010203,
        ),
      },
    });
    assert.equal(composed[first], 0xff010203);
    assert.equal(composed[second], baseline[second]);
    assert.equal(composed[0], 0xff010203);
    assert.equal(fallbacks, 0);
    const overflow = await draw({
      ...frame,
      ...layers,
      instances: [{ ...instances[0]!, tile: -1 }],
      fallbackMarks,
    });
    assert.equal(fallbacks, 1);
    assert.deepEqual(
      overflow,
      blood({ ...frame, marks: buildMarks(view, instances, frame) }),
    );
  },
);

checks.set(
  "Dawn preserves overlapping pose order and cached heat while growing aura atlases",
  async () => {
    const cache = new PlateCache();
    const plants = Array.from({ length: 38 }, (_, i) => {
      const p = flower(i % 3 === 0 ? "Shadow" : "Solar");
      const slot = cache.plant(parsePlantTraits("name: Rose", 100 + i));
      press.upload(slot.tile, slot.plate);
      return {
        ...p,
        ...slot,
        seed: 100 + i,
        footX: 25 + (i % 8) * 42,
        footY: 110 + Math.floor(i / 8) * 43,
        ambience: { ...p.ambience!, particles: i === 0 ? ["Mist"] : [] },
      };
    });
    const warm = buildGpuMarks(view, plants.slice(0, 1), { time: 0 });
    assert.equal(warm.auras.length, 2);
    await draw({ instances: [], ...warm });
    // Upload each frame before the next bucket refreshes its shared heat snapshot.
    // Hide the plants so every contested mark remains observable.
    for (const time of [0, 0.1]) {
      const layers = buildGpuMarks(view, plants, { time });
      assert.equal(layers.auras.length, 39);
      const plume = layers.auras[0]!;
      assert.ok(plume.heat === warm.auras[0]!.heat, "reused heat snapshot");
      assert.equal(
        plume.heatVersion,
        warm.auras[0]!.heatVersion! + Number(time > 0),
      );
      const expected = blood({
        instances: [],
        marks: buildMarks(view, plants, { time }),
      });
      const actual = await draw({ instances: [], ...layers });
      let wrong = 0;
      for (let i = 0; i < expected.length; i++)
        if (actual[i] !== expected[i]) wrong++;
      assert.ok(
        wrong < expected.length * 0.001,
        `${wrong} differing multi-aura pixels`,
      );
    }
  },
);

checks.set(
  "Dawn reuses the initial atlas slots across 40 distinct single-plume frames",
  async () => {
    const cache = new PlateCache();
    const distances = new Set<Uint16Array>();
    const heatKeys = new Set<object>();
    for (let i = 0; i < 40; i++) {
      const slot = cache.plant(parsePlantTraits("name: Rose", i + 1));
      const plants = [{ ...flower("Shadow"), ...slot }];
      const layers = buildGpuMarks(view, plants);
      const job = layers.auras[0]!;
      assert.ok(job.heatKey);
      distances.add(job.dist);
      heatKeys.add(job.heatKey);
      const actual = await draw({ instances: [], ...layers });
      const expected = blood({
        instances: [],
        marks: buildMarks(view, plants),
      });
      let wrong = 0;
      for (let k = 0; k < expected.length; k++)
        if (expected[k] !== actual[k]) wrong++;
      assert.ok(wrong < 10, `stale plume on frame ${i}: ${wrong} mismatches`);
    }
    assert.equal(distances.size, 40);
    assert.equal(heatKeys.size, 40);
    assert.deepEqual(atlasAllocations, ["Aura silhouettes", "Plume heat"]);
  },
);

checks.set(
  "an oversized heat grid falls back before writing into another atlas slot",
  async () => {
    const plants = [flower("Shadow")];
    const layers = buildGpuMarks(view, plants);
    const marks = buildMarks(view, plants);
    layers.auras[0]!.heat = new Float32Array(256 * 256 * 4);
    let calls = 0;
    const actual = await draw({
      instances: [],
      ...layers,
      fallbackMarks: () => {
        calls++;
        return marks;
      },
    });
    assert.equal(calls, 1);
    assert.deepEqual(actual, blood({ instances: [], marks }));
  },
);

checks.set(
  "Dawn atlas growth preserves an engraved tile 0 and renders tile 265",
  async () => {
    const cache = new PlateCache();
    cache.setCapacity(512);
    for (let i = 0; i < 270; i++) {
      const slot = cache.plant(
        parsePlantTraits(`name: ${i % 2 ? "Iris" : "Rose"}`, i + 1),
      );
      assert.equal(slot.tile, i);
      press.upload(slot.tile, slot.plate);
      if (!i) {
        const frame = frameFor([{ ...rose, ...slot, seed: 1 }], "moon");
        assert.deepEqual(await draw(frame), blood(frame));
      }
    }
    const instances = [0, 265].map((tile, i) => ({
      ...rose,
      tile,
      plate: cache.plates[tile]!,
      seed: tile + 1,
      footX: 90 + i * 160,
      groundX: 90 + i * 160,
    }));
    const frame = frameFor(instances, "lantern");
    assert.deepEqual(await draw(frame), blood(frame));
  },
);

// Bun 1.5 crashes in dawn.node's native completion callback when mapping a
// submitted buffer. Run just the readback checks in Dawn's Node runtime. Bundle
// the actual press and its raw WGSL in memory, with no second renderer or mocks.
if (typeof Bun !== "undefined") {
  const { test, expect } = await import("bun:test");
  test("press ABI, light inks and pearls match TypeScript, WGSL and Blood", () => {
    const source = (path: string) =>
      readFileSync(resolve(import.meta.dir, path), "utf8")
        .replace(/\/\/.*$/gm, "")
        .replace(/[ \t]+/g, " ");
    const shader = source("shaders/press.wgsl");
    const compose = source("../../../blood/botanical/src/compose.blood");
    const ink = source("../../../blood/botanical/src/ink.blood");
    const marks = source("../../../blood/botanical/src/marks.blood");

    function capture(text: string, pattern: RegExp) {
      const value = pattern.exec(text)?.[1];
      assert.ok(value, `Missing press value: ${pattern}`);
      return value;
    }
    function constant(text: string, name: string) {
      const pattern = new RegExp(
        `^\\s*(?:priv\\s+)?const\\s+${name}\\s*(?::\\s*u32)?\\s*=\\s*(0x[\\da-f]+|\\d+)u?;?\\s*$`,
        "m",
      );
      return Number(capture(text, pattern));
    }
    const abi = { PLANT_WORDS, PLANT_KEY, MARK_GROUND, MARK_YIELD_AURA };
    for (const [name, value] of Object.entries({ ...abi, ...LIGHT_INKS })) {
      assert.equal(constant(shader, name), value, `press.wgsl: ${name}`);
    }
    assert.deepEqual(
      {
        PLANT_WORDS: Number(
          capture(compose, /let k = instance\.to_u64\(\)\s*\*\s*(\d+)\s*$/m),
        ),
        PLANT_KEY: constant(compose, "PLANT_KEY"),
        MARK_GROUND: constant(marks, "MARK_GROUND"),
        MARK_YIELD_AURA: constant(marks, "MARK_LIT"),
      },
      abi,
    );
    // The shadow pass indexes the draw list separately from press_plant.
    assert.equal(
      Number(capture(compose, /draw\[instance\.to_u64\(\)\s*\*\s*(\d+)\s*\+/)),
      PLANT_WORDS,
      "compose_shadow plant stride",
    );
    // Blood names two colors differently and inlines three at their use sites.
    const inlineInk = (pattern: RegExp) => Number(capture(ink, pattern));
    assert.deepEqual(
      {
        GOLD: constant(ink, "GOLD"),
        AMBER: inlineInk(
          /if grain\s*<\s*48\s*\{\s*GOLD\s*\}\s*else\s*\{\s*(0x[\da-f]+)\s*\}/,
        ),
        SCARLET: constant(ink, "CORAL"),
        MOON: inlineInk(
          /let ink\s*=\s*if rim [^{]+\{\s*(0x[\da-f]+)\s*\}\s*else\s*\{\s*MOON\s*\}/,
        ),
        INDIGO: constant(ink, "MOON"),
        NIGHT: inlineInk(/mix_ink\(c,\s*(0x[\da-f]+),\s*144\),\s*MOON/),
      },
      LIGHT_INKS,
    );
    const pearls = (values: string) =>
      values
        .split(",")
        .map(value => Number(value.trim().replace(/u(32)?$/, "")));
    assert.deepEqual(
      pearls(
        capture(shader, /const PEARLS\s*=\s*array<u32,\s*4>\s*\(([^)]+)\)/),
      ),
      PEARLS,
    );
    assert.deepEqual(
      pearls(capture(compose, /let pearls\s*=\s*\[([^\]]+)\]/)),
      PEARLS,
    );
  });
  const adapter = await create([]).requestAdapter();
  const bundle = await Bun.build({
    entrypoints: [import.meta.path],
    target: "node",
    external: ["webgpu", "bun:test"],
    loader: { ".wgsl": "text" },
    plugins: [
      {
        name: "raw-wgsl",
        setup(builder) {
          builder.onResolve({ filter: /\.wgsl\?raw$/ }, args => ({
            path: resolve(args.resolveDir, args.path.slice(0, -4)),
          }));
        },
      },
    ],
  });
  for (const name of checks.keys())
    test.skipIf(!adapter)(name, async () => {
      const child = Bun.spawn(["node", "--input-type=module", "-", name], {
        cwd: import.meta.dir,
        stdin: bundle.outputs[0]!,
        stdout: "inherit",
        stderr: "inherit",
      });
      expect(await child.exited).toBe(0);
    });
  test("GPU mark preparation stays below 2 ms for 260 stems with 38 swaying auras", () => {
    const bed = { width: 1280, height: 840 };
    const plants: Instance[] = Array.from({ length: 260 }, (_, i) => ({
      ...flower(i < 38 ? AURA_KINDS[i % AURA_KINDS.length]! : ""),
      part: "single",
      seed: 43 + i,
      footX: 45 + (i % 20) * 61,
      groundX: 45 + (i % 20) * 61,
      footY: 165 + Math.floor(i / 20) * 50,
      groundY: 165 + Math.floor(i / 20) * 50,
    }));
    let total = 0;
    for (let i = 0; i < 80; i++) {
      for (const p of plants) p.bend = 6 * Math.sin(i * 0.08 + p.seed);
      const start = performance.now();
      const layers = buildGpuMarks(bed, plants, { time: i / 60 });
      if (i >= 16) total += performance.now() - start;
      expect(layers.auras).toHaveLength(38);
      expect(layers.preMarks.count).toBeGreaterThan(0);
    }
    console.info(`GPU mark prep: ${(total / 64).toFixed(3)} ms`);
    expect(total / 64).toBeLessThan(2);
  });
} else {
  installBloodSync(readFileSync("./wasm/botanical_blood.wasm"));
  Object.assign(globalThis, globals);
  const gpu = create([]);
  const adapter = await gpu.requestAdapter();
  assert.ok(adapter);
  const device = await adapter.requestDevice();
  const errors: string[] = [];
  device.addEventListener("uncapturederror", event =>
    errors.push(event.error.message),
  );
  device.pushErrorScope("validation");
  const createBuffer = device.createBuffer.bind(device);
  device.createBuffer = descriptor => {
    if (
      descriptor.label === "Aura silhouettes" ||
      descriptor.label === "Plume heat"
    )
      atlasAllocations.push(descriptor.label);
    return createBuffer(descriptor);
  };
  press = await createHeadlessWebGpuPress(device);
  try {
    press.resize(view, ground);
    await checks.get(process.argv[2]!)!();
    const error = await device.popErrorScope();
    assert.equal(error?.message, undefined);
    assert.deepEqual(errors, []);
  } finally {
    press.destroy();
    device.destroy();
  }
}
