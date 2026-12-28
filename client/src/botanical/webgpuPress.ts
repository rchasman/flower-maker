import { EMITTER_WORDS, NO_EMITTERS } from "./emitters.ts";
import { getGpu } from "../gpu/gpu.ts";
import { ARCHIVAL_LIGHT } from "./lighting.ts";
import { composeFrame, engravedPlate } from "./canvasPress.ts";
import { packDrawList } from "./drawList.ts";
import { NOISE } from "./noise.ts";
import { CAPACITY } from "./plates.ts";
import { TILE_W, TILE_H } from "./bake.ts";
import { DIST_SIZE } from "./silhouette.ts";
import type { GpuAuraJob, Press, PressView } from "./press.ts";
import pressSource from "./shaders/press.wgsl?raw";
import blitSource from "./shaders/blit.wgsl?raw";

async function compile(device: GPUDevice, format?: GPUTextureFormat) {
  device.pushErrorScope("validation");
  async function checkValidation() {
    const error = await device.popErrorScope();
    if (error) throw new Error(error.message);
  }
  let pipelines;
  try {
    const module = device.createShaderModule({
      code: pressSource,
      label: "Botanical press",
    });
    const compute = (entryPoint: string) => {
      const descriptor: GPUComputePipelineDescriptor = {
        layout: "auto",
        compute: { module, entryPoint },
      };
      return format
        ? device.createComputePipelineAsync(descriptor)
        : device.createComputePipeline(descriptor);
    };
    const blit =
      format &&
      device.createShaderModule({ code: blitSource, label: "Botanical blit" });
    pipelines = await Promise.all([
      compute("splatShadow"),
      compute("splat"),
      compute("resolve"),
      compute("stampMarks"),
      compute("stampPreMarks"),
      compute("splatAura"),
      compute("stampAura"),
      compute("stampPostMarks"),
      blit &&
        format &&
        device.createRenderPipelineAsync({
          layout: "auto",
          vertex: { module: blit, entryPoint: "vertexMain" },
          fragment: {
            module: blit,
            entryPoint: "fragmentMain",
            targets: [{ format }],
          },
        }),
    ]);
  } catch (error) {
    await checkValidation();
    throw error;
  }
  await checkValidation();
  return pipelines;
}
export async function tryCreateWebGpuPress(
  onLost?: () => void,
): Promise<Press | null> {
  if (!globalThis.navigator?.gpu) return null;
  const device = await getGpu()
    .then(g => g.gpu)
    .catch(() => null);
  if (!device) return null;
  const canvas = document.createElement("canvas"),
    context = canvas.getContext("webgpu");
  if (!context) return null;
  const format = navigator.gpu.getPreferredCanvasFormat();
  canvas.style.imageRendering = "pixelated";
  const engine = await createEngine(
    device,
    { canvas, context, format },
    onLost,
  );
  return { ...engine, canvas };
}

interface HeadlessPress extends Omit<Press, "canvas"> {
  readPixels(): Promise<Uint32Array>;
}
export function createHeadlessWebGpuPress(device: GPUDevice) {
  return createEngine(device);
}
async function createEngine(
  device: GPUDevice,
  presentation?: {
    canvas: HTMLCanvasElement;
    context: GPUCanvasContext;
    format: GPUTextureFormat;
  },
  onLost?: () => void,
): Promise<HeadlessPress> {
  const [
    shadowPipeline,
    splat,
    resolve,
    stamp,
    preStamp,
    auraSplat,
    auraStamp,
    postStamp,
    blit,
  ] = await compile(device, presentation?.format);
  let alive = true;
  function fail() {
    if (!alive) return;
    alive = false;
    onLost?.();
  }
  void device.lost.then(fail);

  // WebGPU can return an invalid resource without throwing. Pop all scopes
  // synchronously so other canvases using this device never inherit them.
  const scopes: GPUErrorFilter[] = ["validation", "out-of-memory", "internal"];
  const allocate = <T>(create: () => T): T => {
    // Headless callers own the validation scope and must see every error.
    if (!presentation) return create();
    for (const filter of scopes) device.pushErrorScope(filter);
    try {
      return create();
    } catch (error) {
      fail();
      throw error;
    } finally {
      for (let i = 0; i < scopes.length; i++) {
        void device.popErrorScope().then(error => {
          if (error) fail();
        }, fail);
      }
    }
  };
  const buffer = (
    label: string,
    size: number,
    usage: GPUBufferUsageFlags = GPUBufferUsage.STORAGE,
  ) =>
    device.createBuffer({
      label,
      size,
      usage: usage | GPUBufferUsage.COPY_DST,
    });
  const maxBinding = Math.min(
    device.limits.maxStorageBufferBindingSize,
    device.limits.maxBufferSize,
  );
  const maxPlates = Math.max(
    CAPACITY,
    Math.min(1024, Math.floor(maxBinding / (TILE_W * TILE_H * 4))),
  );
  let atlasCapacity = CAPACITY;
  const atlas = (capacity: number) => {
    const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC;
    const bytes = capacity * TILE_W * TILE_H * 4;
    return {
      plates: buffer("Material plates", bytes, usage),
      fields: buffer("Engraved fields", bytes, usage),
      ramps: buffer("Pigments", capacity * 32 * 4, usage),
    };
  };
  let { plates, fields, ramps } = allocate(() => atlas(atlasCapacity));
  const { params, light, emitters, noise, initialPlants } = allocate(() => {
    presentation?.context.configure({
      device,
      format: presentation.format,
      alphaMode: "opaque",
    });
    const params = buffer("View", 16, GPUBufferUsage.UNIFORM);
    const noise = buffer("Stipple", 4096 * 4);
    device.queue.writeBuffer(noise, 0, Uint32Array.from(NOISE));
    return {
      params,
      emitters: buffer("Emitters", EMITTER_WORDS * 4, GPUBufferUsage.UNIFORM),
      light: buffer("Light", 32, GPUBufferUsage.UNIFORM),
      noise,
      initialPlants: buffer("Plants", 1024 * CAPACITY),
    };
  });
  const retired: GPUBuffer[] = [];
  const postParams = allocate(() =>
    buffer("Post view", 16, GPUBufferUsage.UNIFORM),
  );
  const descriptorWords = 26;
  let descriptors = allocate(() =>
    buffer("Aura fields", 32 * descriptorWords * 4),
  );
  let rows = allocate(() => buffer("Aura sway", 32 * 256 * 4));
  let auraInks = allocate(() => buffer("Aura pigments", 32 * 20 * 4));
  let dirtyBindings = false;
  // Pin this frame's hits before eviction, so a miss can't displace a later job.
  function slotAtlas(label: string, bytes: number, initial: number) {
    const slots = new Map<object, { index: number; version: number }>();
    const make = (count: number) =>
      allocate(() =>
        buffer(
          label,
          bytes * count,
          GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
        ),
      );
    let store = make(initial);
    return {
      get buffer() {
        return store;
      },
      prepare(keys: Set<object>, encoder: GPUCommandEncoder) {
        for (const key of keys) {
          const hit = slots.get(key);
          if (!hit) continue;
          slots.delete(key);
          slots.set(key, hit);
        }
        const previous = store;
        let capacity = Math.floor(store.size / bytes);
        if (keys.size > capacity) {
          capacity = Math.min(128, Math.max(keys.size, capacity * 2));
          store = make(capacity);
          encoder.copyBufferToBuffer(previous, 0, store, 0, previous.size);
          retired.push(previous);
          dirtyBindings = true;
        }
        return (key: object, data: Uint16Array | Float32Array, version = 0) => {
          let slot = slots.get(key);
          if (slot?.version === version) return slot.index;
          if (!slot) {
            let index = slots.size;
            if (index >= capacity) {
              const oldest = slots.keys().next().value!;
              index = slots.get(oldest)!.index;
              slots.delete(oldest);
            }
            slot = { index, version };
            slots.set(key, slot);
          }
          slot.version = version;
          const offset = slot.index * bytes;
          // Writes precede submission. Update the source for slots that the
          // pending growth copy will transfer to the larger buffer.
          const target = offset < previous.size ? previous : store;
          device.queue.writeBuffer(
            target,
            offset,
            data.buffer,
            data.byteOffset,
            data.byteLength,
          );
          return slot.index;
        };
      },
    };
  }
  const distances = slotAtlas("Aura silhouettes", DIST_SIZE * 2, 32);
  // Radius <= 69, with a 1.5R border and half-resolution bilinear padding.
  const heatCells =
    (Math.ceil((TILE_W + 208) / 2) + 2) * (Math.ceil((TILE_H + 208) / 2) + 2);
  const HEAT_SLOT_BYTES = heatCells * 16;
  const heats = slotAtlas("Plume heat", HEAT_SLOT_BYTES, 1);
  function uploadAuras(
    jobs: readonly GpuAuraJob[],
    encoder: GPUCommandEncoder,
  ) {
    const distKeys = new Set<object>();
    const heatKeys = new Set<object>();
    let rowCount = 0,
      width = 0,
      height = 0;
    for (const job of jobs) {
      distKeys.add(job.dist);
      if (job.heat) heatKeys.add(job.heatKey ?? job.heat);
      rowCount += job.rowOffsets.length;
      width = Math.max(width, job.right - job.left + 1);
      height = Math.max(height, job.bottom - job.top + 1);
    }
    const distSlot = distances.prepare(distKeys, encoder);
    const heatSlot = heats.prepare(heatKeys, encoder);
    const data = new Float32Array(descriptorWords * jobs.length);
    const offsets = new Int32Array(rowCount);
    const inks = new Uint32Array(20 * jobs.length);
    let rowBase = 0;
    for (const [i, j] of jobs.entries()) {
      const heatBase = j.heat
        ? heatSlot(j.heatKey ?? j.heat, j.heat, j.heatVersion) * heatCells
        : 0;
      data.set(
        [
          j.kindIndex,
          j.left,
          j.right,
          j.top,
          j.bottom,
          j.footX,
          j.footY,
          j.growth,
          j.dx,
          j.dy,
          j.R,
          j.T,
          j.strength,
          j.plateMinY,
          j.crownMinY,
          j.crownMaxY,
          j.crownCx,
          j.crownCy,
          j.crownHalfW,
          j.gx,
          j.gy,
          j.gw,
          j.gh,
          rowBase,
          distSlot(j.dist, j.dist),
          heatBase,
        ],
        i * descriptorWords,
      );
      offsets.set(j.rowOffsets, rowBase);
      rowBase += j.rowOffsets.length;
      inks.set(j.inks, 20 * i);
    }
    function upload(
      target: GPUBuffer,
      source:
        | Float32Array<ArrayBuffer>
        | Int32Array<ArrayBuffer>
        | Uint32Array<ArrayBuffer>,
    ) {
      if (target.size < source.byteLength) {
        target.destroy();
        target = allocate(() => buffer(target.label, source.byteLength * 2));
        dirtyBindings = true;
      }
      device.queue.writeBuffer(target, 0, source);
      return target;
    }
    descriptors = upload(descriptors, data);
    rows = upload(rows, offsets);
    auraInks = upload(auraInks, inks);
    if (dirtyBindings) {
      allocate(bind);
      dirtyBindings = false;
    }
    return { width, height };
  }
  let plants = initialPlants,
    words = new Int32Array(plants.size / 4);
  let soil: Uint32Array;
  let fallbackPixels = new Uint32Array(0),
    fallbackVis = new Uint32Array(0);
  const uploadedEngravings: (ReturnType<typeof engravedPlate> | undefined)[] =
    [];
  let marks: GPUBuffer,
    postMarks: GPUBuffer,
    auraVis: GPUBuffer,
    ground: GPUBuffer,
    visibility: GPUBuffer,
    resolved: GPUTexture;
  let view: PressView,
    scale = 1;
  let shadowGroup: GPUBindGroup,
    splatGroup: GPUBindGroup,
    resolveGroup: GPUBindGroup,
    stampGroup: GPUBindGroup,
    preGroup: GPUBindGroup,
    postGroup: GPUBindGroup,
    auraGroup: GPUBindGroup,
    auraStampGroup: GPUBindGroup,
    blitGroup: GPUBindGroup;
  const bind = () => {
    const image = resolved.createView();
    const bindings: GPUBindingResource[] = [
      params,
      plates,
      ramps,
      plants,
      visibility,
      ground,
      noise,
      marks,
    ].map(buffer => ({ buffer }));
    bindings.push(
      image,
      { buffer: light },
      { buffer: fields },
      { buffer: emitters },
      { buffer: descriptors },
      { buffer: rows },
      { buffer: distances.buffer },
      { buffer: heats.buffer },
      { buffer: auraVis },
      { buffer: auraInks },
    );
    const group = (pipeline: GPUComputePipeline, indices: number[]) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: indices.map(binding => ({
          binding,
          resource: bindings[binding]!,
        })),
      });
    shadowGroup = group(shadowPipeline, [0, 1, 3, 4, 6, 10]);
    splatGroup = group(splat, [0, 1, 3, 4, 6]);
    resolveGroup = group(resolve, [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11]);
    stampGroup = group(stamp, [0, 4, 7, 8]);
    preGroup = group(preStamp, [0, 4, 7, 8, 16]);
    auraGroup = group(auraSplat, [0, 6, 12, 13, 14, 15, 16]);
    auraStampGroup = group(auraStamp, [0, 4, 8, 9, 16, 17]);
    bindings[0] = { buffer: postParams };
    bindings[7] = { buffer: postMarks };
    postGroup = group(postStamp, [0, 4, 7, 8, 16]);
    if (blit)
      blitGroup = device.createBindGroup({
        layout: blit.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: image },
          { binding: 1, resource: { buffer: params } },
        ],
      });
  };
  const ensureAtlasCapacity = (tile: number) => {
    if (tile < atlasCapacity || atlasCapacity === maxPlates) return;
    const next = Math.min(maxPlates, Math.max(atlasCapacity * 2, tile + 1));
    allocate(() => {
      const larger = atlas(next);
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(plates, 0, larger.plates, 0, plates.size);
      encoder.copyBufferToBuffer(fields, 0, larger.fields, 0, fields.size);
      encoder.copyBufferToBuffer(ramps, 0, larger.ramps, 0, ramps.size);
      device.queue.submit([encoder.finish()]);
      plates.destroy();
      fields.destroy();
      ramps.destroy();
      ({ plates, fields, ramps } = larger);
      atlasCapacity = next;
      if (resolved) bind();
    });
  };
  function releaseView() {
    marks?.destroy();
    postMarks?.destroy();
    auraVis?.destroy();
    ground?.destroy();
    visibility?.destroy();
    resolved?.destroy();
  }
  return {
    kind: "webgpu",
    maxPlates,
    resize(next, bed) {
      allocate(() => {
        releaseView();
        view = next;
        soil = bed;
        const { width, height } = view,
          n = width * height;
        scale = Math.max(1, Math.round(view.scale ?? 1));
        if (presentation) {
          presentation.canvas.width = width * scale;
          presentation.canvas.height = height * scale;
        }
        marks = buffer("Marks", 8 * n);
        postMarks = buffer("Post marks", 8 * n);
        auraVis = buffer("Aura ownership", 4 * n);
        visibility = buffer("Visibility", 4 * n);
        ground = buffer("Ground", 4 * n);
        device.queue.writeBuffer(
          ground,
          0,
          bed.buffer,
          bed.byteOffset,
          bed.byteLength,
        );
        resolved = device.createTexture({
          size: [width, height],
          format: "rgba8unorm",
          usage:
            GPUTextureUsage.STORAGE_BINDING |
            GPUTextureUsage.TEXTURE_BINDING |
            GPUTextureUsage.COPY_DST |
            GPUTextureUsage.COPY_SRC,
        });
        bind();
      });
    },
    upload(tile, plate) {
      ensureAtlasCapacity(tile);
      if (tile < 0 || tile >= atlasCapacity) return;
      // Engraving also needs the instance seed, supplied at draw time.
      uploadedEngravings[tile] = undefined;
      const inks = plate.ramps;
      device.queue.writeBuffer(
        ramps,
        tile * 128,
        inks.buffer,
        inks.byteOffset,
        inks.byteLength,
      );
    },
    draw(frame) {
      const { width, height } = view,
        { instances, postMarks: post, auras: jobs = [] } = frame;
      const points = frame.preMarks ?? frame.marks;
      const split = !!(frame.preMarks || post || jobs.length);
      const uniform = frame.light ?? ARCHIVAL_LIGHT;
      device.queue.writeBuffer(
        light,
        0,
        uniform.buffer,
        uniform.byteOffset,
        uniform.byteLength,
      );
      const E = (frame.emitters ?? NO_EMITTERS).words;
      device.queue.writeBuffer(
        emitters,
        0,
        E.buffer,
        E.byteOffset,
        E.byteLength,
      );
      let beyondAtlas = false;
      const list = packDrawList(frame, words, p => {
        const { plate, seed, tile } = p;
        ensureAtlasCapacity(tile);
        if (tile >= atlasCapacity) {
          beyondAtlas = true;
          return;
        }
        const engraving = engravedPlate(plate, seed, p.ambience?.bioPattern);
        if (uploadedEngravings[tile] !== engraving) {
          device.queue.writeBuffer(
            plates,
            tile * TILE_W * TILE_H * 4,
            engraving.words,
          );
          device.queue.writeBuffer(
            fields,
            tile * TILE_W * TILE_H * 4,
            engraving.fields,
          );
          uploadedEngravings[tile] = engraving;
        }
      });
      const { cursor, maxWidth, maxHeight } = list;
      const overflow =
        list.overflow ||
        beyondAtlas ||
        jobs.some(job => job.heat && job.heat.byteLength > HEAT_SLOT_BYTES) ||
        (jobs.length > 128 &&
          (new Set(jobs.map(j => j.dist)).size > 128 ||
            new Set(jobs.flatMap(j => (j.heat ? [j.heatKey ?? j.heat] : [])))
              .size > 128));
      if (list.words !== words)
        allocate(() => {
          plants.destroy();
          words = list.words;
          plants = buffer("Plants", words.byteLength);
          bind();
        });
      const markCount = Math.min(points?.count ?? 0, width * height);
      device.queue.writeBuffer(
        params,
        0,
        Uint32Array.of(width, height, markCount, scale),
      );
      if (instances.length && !overflow)
        device.queue.writeBuffer(plants, 0, words, 0, cursor);
      if (points && markCount)
        device.queue.writeBuffer(
          marks,
          0,
          points.words.buffer,
          points.words.byteOffset,
          markCount * 8,
        );
      const encoder = device.createCommandEncoder();
      encoder.clearBuffer(visibility);
      function run(
        pipeline: GPUComputePipeline,
        group: GPUBindGroup,
        x: number,
        y = 1,
        z = 1,
      ) {
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(x, y, z);
        pass.end();
      }
      if (overflow) {
        // A frame with more unique plates than GPU slots still renders in full.
        if (fallbackPixels.length !== width * height) {
          fallbackPixels = new Uint32Array(width * height);
          fallbackVis = new Uint32Array(width * height);
        }
        const fallback = frame.fallbackMarks
          ? { ...frame, marks: frame.fallbackMarks() }
          : frame;
        composeFrame(fallbackPixels, fallbackVis, view, soil, [], fallback);
        device.queue.writeTexture(
          { texture: resolved },
          fallbackPixels,
          { bytesPerRow: width * 4 },
          [width, height],
        );
      } else {
        if (instances.length) {
          const x = Math.ceil(maxWidth / 8),
            y = Math.ceil(maxHeight / 8);
          if (list.maxCasts > 0)
            run(shadowPipeline, shadowGroup, x, y, instances.length * 3);
          run(splat, splatGroup, x, y, instances.length);
        }
        run(resolve, resolveGroup, Math.ceil(width / 8), Math.ceil(height / 8));
        if (split) {
          encoder.clearBuffer(auraVis);
          if (markCount) run(preStamp, preGroup, Math.ceil(markCount / 64));
          if (jobs.length) {
            const extent = uploadAuras(jobs, encoder);
            run(
              auraSplat,
              auraGroup,
              Math.ceil(extent.width / 8),
              Math.ceil(extent.height / 8),
              jobs.length,
            );
            run(
              auraStamp,
              auraStampGroup,
              Math.ceil(width / 8),
              Math.ceil(height / 8),
            );
          }
          if (post?.count) {
            device.queue.writeBuffer(
              postParams,
              0,
              Uint32Array.of(width, height, post.count, scale),
            );
            device.queue.writeBuffer(
              postMarks,
              0,
              post.words.buffer,
              post.words.byteOffset,
              post.count * 8,
            );
            run(postStamp, postGroup, Math.ceil(post.count / 64));
          }
        } else if (markCount) run(stamp, stampGroup, Math.ceil(markCount / 64));
      }
      if (presentation && blit) {
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: presentation.context.getCurrentTexture().createView(),
              loadOp: "clear",
              storeOp: "store",
            },
          ],
        });
        pass.setPipeline(blit);
        pass.setBindGroup(0, blitGroup);
        pass.draw(3);
        pass.end();
      }
      device.queue.submit([encoder.finish()]);
      for (const old of retired) old.destroy();
      retired.length = 0;
    },
    async readPixels() {
      const { width, height } = view;
      const pitch = Math.ceil(width / 64) * 64;
      const read = buffer(
        "Press readback",
        pitch * height * 4,
        GPUBufferUsage.MAP_READ,
      );
      try {
        const encoder = device.createCommandEncoder();
        encoder.copyTextureToBuffer(
          { texture: resolved },
          { buffer: read, bytesPerRow: pitch * 4 },
          [width, height],
        );
        device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const data = new Uint32Array(read.getMappedRange());
        const pixels = new Uint32Array(width * height);
        for (let y = 0; y < height; y++)
          pixels.set(data.subarray(y * pitch, y * pitch + width), y * width);
        read.unmap();
        return pixels;
      } finally {
        read.destroy();
      }
    },
    destroy() {
      alive = false;
      releaseView();
      for (const b of [
        params,
        light,
        emitters,
        plates,
        fields,
        ramps,
        noise,
        plants,
        postParams,
        descriptors,
        rows,
        auraInks,
        distances.buffer,
        heats.buffer,
        ...retired,
      ])
        b.destroy();
      presentation?.context.unconfigure();
      presentation?.canvas.remove();
    },
  };
}
