import { EMITTER_WORDS, NO_EMITTERS } from "./emitters.ts";
import type { BloodContext } from "./bloodWasm.ts";
import { packDrawList, PLANT_WORDS } from "./drawList.ts";
import { ARCHIVAL_LIGHT } from "./lighting.ts";
import { TILE_W, TILE_H, type Plate } from "./bake.ts";
import { makeSilhouette, DIST_SIZE } from "./silhouette.ts";
import { NOISE } from "./noise.ts";
import { PALETTE } from "./inks.ts";
import {
  PERP_X,
  PERP_Y,
  FACE_TABLE,
  patterns,
  engravedPlate,
  composeReference,
} from "./canvasPress.ts";
import { createBloodMarks } from "./marks.ts";
import {
  ABI,
  fetchBlood,
  instantiateBloodSync,
  setKernels,
} from "./bloodWasm.ts";

import type { composeFrame } from "./canvasPress.ts";
import type { buildMarks } from "./marks.ts";
import type { getSilhouette } from "./silhouette.ts";

// Absent hooks leave the reference paths in use.
export interface BotanicalKernels {
  readonly blood?: ReturnType<typeof instantiateBloodSync>;
  readonly silhouette?: typeof getSilhouette;
  readonly engrave?: typeof engravedPlate;

  readonly marks?: typeof buildMarks;
  readonly compose?: typeof composeFrame;
}

export { getKernels } from "./bloodWasm.ts";
let ready: Promise<void> | undefined;

export async function loadKernels(
  load = fetchBlood,
): Promise<BotanicalKernels> {
  try {
    return createBloodKernels(await load());
  } catch (error) {
    console.warn(
      "Blood unavailable, using TypeScript botanical kernels",
      error,
    );
    return {};
  }
}

export function initKernels(): Promise<void> {
  ready ??= loadKernels().then(kernels => {
    setKernels(kernels);
  });
  return ready;
}

export function installBloodSync(bytes: BufferSource) {
  if (ready) throw new Error("Botanical kernels already initialized");
  setKernels(createBloodKernels(instantiateBloodSync(bytes)));
  ready = Promise.resolve();
}

export function createBloodKernels(
  blood: ReturnType<typeof instantiateBloodSync>,
): BotanicalKernels {
  if (blood.bk_abi() !== ABI)
    throw new Error("Unsupported botanical Blood ABI");
  const mem = blood.memory;
  const noise = mem.alloc(NOISE.byteLength),
    palette = mem.alloc(PALETTE.byteLength),
    perpX = mem.alloc(PERP_X.byteLength),
    perpY = mem.alloc(PERP_Y.byteLength),
    face = mem.alloc(FACE_TABLE.byteLength);
  mem.u8(noise, NOISE.length).set(NOISE);
  mem.u32(palette, PALETTE.length).set(PALETTE);
  mem.f32(perpX, PERP_X.length).set(PERP_X);
  mem.f32(perpY, PERP_Y.length).set(PERP_Y);
  mem.u8(face, FACE_TABLE.length).set(FACE_TABLE);
  const size = TILE_W * TILE_H,
    texels = mem.alloc(size * 4),
    dist = mem.alloc(DIST_SIZE * 2),
    words = mem.alloc(size * 4),
    fields = mem.alloc(size * 4),
    scratch = mem.alloc(size * 4),
    edges = mem.alloc(128),
    crown = mem.alloc(32),
    cfg = mem.alloc(64);
  function upload(
    { texels: materials, bounds: b }: Plate,
    seed = 0,
    pattern = 0,
  ) {
    mem.u32(texels, size).set(materials);
    mem.i32(cfg, 6).set([b.minX, b.minY, b.maxX, b.maxY, seed, pattern]);
  }
  const context = {
    blood,
    noise,
    palette,
    light: mem.alloc(32),
    marks: mem.buffer(),
  };
  return {
    blood,
    silhouette(plate) {
      upload(plate);
      const count = blood.bk_silhouette(
        texels,
        size,
        cfg,
        4,
        dist,
        DIST_SIZE,
        scratch,
        size,
        edges,
        32,
        crown,
        4,
      );
      const c = mem.i32(crown, 4);
      const points = Array.from(mem.u32(edges, count), word => ({
        x: word & 255,
        y: word >>> 8,
      }));
      return makeSilhouette(
        mem.u16(dist, DIST_SIZE).slice(),
        { minX: c[0]!, minY: c[1]!, maxX: c[2]!, maxY: c[3]! },
        points,
      );
    },
    engrave(plate, seed, bioPattern = "") {
      upload(plate, seed, Math.max(0, patterns.indexOf(bioPattern)));
      blood.bk_engrave(
        texels,
        size,
        noise,
        NOISE.length,
        perpX,
        PERP_X.length,
        perpY,
        PERP_Y.length,
        face,
        FACE_TABLE.length,
        cfg,
        6,
        words,
        size,
        fields,
        size,
        scratch,
        size,
        crown,
        2,
      );
      const c = mem.i32(crown, 2);
      return {
        seed,
        bioPattern,
        words: mem.u32(words, size).slice(),
        fields: mem.u32(fields, size).slice(),
        crownX: c[0]! / 1000,
        crownY: c[1]! / 1000,
      };
    },
    marks: createBloodMarks(context),
    compose: createBloodCompose(context),
  };
}

function createBloodCompose({
  blood,
  noise,
  palette,
  light,
  marks,
}: BloodContext): typeof composeFrame {
  const mem = blood.memory,
    groundBuffer = mem.buffer(),
    pixelBuffer = mem.buffer(),
    visibilityBuffer = mem.buffer(),
    drawBuffer = mem.buffer(),
    emitters = mem.alloc(EMITTER_WORDS * 4),
    ramps = mem.alloc(128);
  const size = TILE_W * TILE_H;
  const resident = mem.resident<ReturnType<typeof engravedPlate>>(
    size * 8,
    (ptr, plate) => {
      mem.u32(ptr, size).set(plate.words);
      mem.u32(ptr + size * 4, size).set(plate.fields);
    },
  );
  let storage = new Int32Array(0);
  return (out, visibility, view, ground, plates, frame) => {
    const { width, height } = view,
      n = width * height;
    const { words, cursor, overflow } = packDrawList(frame, storage);
    storage = words;
    // The GPU atlas has no tile for evicted instances. Keep their original plates.
    if (overflow)
      return composeReference(out, visibility, view, ground, plates, frame);
    const bed = groundBuffer(n * 4),
      pixels = pixelBuffer(n * 4),
      vis = visibilityBuffer(n * 4),
      draw = drawBuffer(storage.byteLength),
      count = frame.marks?.count ?? 0,
      stamp = marks(Math.max(n, count) * 8);
    mem.u32(bed, n).set(ground);
    mem.u32(vis, n).fill(0);
    mem.i32(emitters, EMITTER_WORDS).set((frame.emitters ?? NO_EMITTERS).words);
    mem.i32(light, 8).set(frame.light ?? ARCHIVAL_LIGHT);
    mem.i32(draw, cursor).set(words.subarray(0, cursor));
    if (frame.marks)
      mem.u32(stamp, count * 2).set(frame.marks.words.subarray(0, count * 2));
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < frame.instances.length; i++) {
        if (!words[i * PLANT_WORDS + 6]) continue;
        const p = frame.instances[i]!,
          plate = plates[p.tile] ?? p.plate;
        const ptr = resident(
          engravedPlate(plate, p.seed, p.ambience?.bioPattern),
        );
        if (pass === 0)
          blood.bk_shadow(
            draw,
            cursor,
            i,
            ptr,
            size,
            ptr + size * 4,
            size,
            noise,
            NOISE.length,
            width,
            height,
            vis,
            n,
          );
        else {
          mem.u32(ramps, 32).set(plate.ramps);
          blood.bk_splat(
            draw,
            cursor,
            i,
            ptr,
            size,
            ptr + size * 4,
            size,
            ramps,
            32,
            noise,
            NOISE.length,
            light,
            8,
            palette,
            PALETTE.length,
            emitters,
            EMITTER_WORDS,
            width,
            height,
            pixels,
            n,
            vis,
            n,
          );
        }
      }
    }
    blood.bk_ground_stamp(
      bed,
      n,
      noise,
      NOISE.length,
      light,
      8,
      palette,
      PALETTE.length,
      emitters,
      EMITTER_WORDS,
      stamp,
      count * 2,
      count,
      width,
      height,
      vis,
      n,
      pixels,
      n,
    );
    out.set(mem.u32(pixels, n));
    visibility.set(mem.u32(vis, n));
  };
}
