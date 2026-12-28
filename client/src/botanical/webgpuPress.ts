import { EMITTER_WORDS, NO_EMITTERS } from "./emitters.ts";
import { getGpu } from "../gpu/gpu.ts";
import { ARCHIVAL_LIGHT } from "./lighting.ts";
import { composeFrame, engravedPlate } from "./canvasPress.ts";
import { packDrawList } from "./drawList.ts";
import { NOISE } from "./noise.ts";
import { CAPACITY } from "./plates.ts";
import { TILE_W, TILE_H } from "./bake.ts";
import type { Press, PressView } from "./press.ts";
import pressSource from "./shaders/press.wgsl?raw";
import blitSource from "./shaders/blit.wgsl?raw";

async function compile(device: GPUDevice, format: GPUTextureFormat) {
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
    const blit = device.createShaderModule({
      code: blitSource,
      label: "Botanical blit",
    });
    const compute = (entryPoint: string) =>
      device.createComputePipelineAsync({
        layout: "auto",
        compute: { module, entryPoint },
      });
    pipelines = await Promise.all([
      compute("splatShadow"),
      compute("splat"),
      compute("resolve"),
      compute("stampMarks"),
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
  const [shadowPipeline, splat, resolve, stamp, blit] = await compile(
    device,
    format,
  );
  canvas.style.imageRendering = "pixelated";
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
    context.configure({ device, format, alphaMode: "opaque" });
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
  let plants = initialPlants,
    words = new Int32Array(plants.size / 4);
  let soil: Uint32Array;
  let fallbackPixels = new Uint32Array(0),
    fallbackVis = new Uint32Array(0);
  const uploadedEngravings: (ReturnType<typeof engravedPlate> | undefined)[] =
    [];
  let marks: GPUBuffer,
    ground: GPUBuffer,
    visibility: GPUBuffer,
    resolved: GPUTexture;
  let view: PressView,
    scale = 1;
  let shadowGroup: GPUBindGroup,
    splatGroup: GPUBindGroup,
    resolveGroup: GPUBindGroup,
    stampGroup: GPUBindGroup,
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
    ground?.destroy();
    visibility?.destroy();
    resolved?.destroy();
  }
  return {
    kind: "webgpu",
    maxPlates,
    canvas,
    resize(next, bed) {
      allocate(() => {
        releaseView();
        view = next;
        soil = bed;
        const { width, height } = view,
          n = width * height;
        scale = Math.max(1, Math.round(view.scale ?? 1));
        canvas.width = width * scale;
        canvas.height = height * scale;
        marks = buffer("Marks", 8 * n);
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
            GPUTextureUsage.COPY_DST,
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
        { instances, marks: points } = frame;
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
      const overflow = list.overflow || beyondAtlas;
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
        composeFrame(fallbackPixels, fallbackVis, view, soil, [], frame);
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
        if (markCount) run(stamp, stampGroup, Math.ceil(markCount / 64));
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: context.getCurrentTexture().createView(),
            loadOp: "clear",
            storeOp: "store",
          },
        ],
      });
      pass.setPipeline(blit);
      pass.setBindGroup(0, blitGroup);
      pass.draw(3);
      pass.end();
      device.queue.submit([encoder.finish()]);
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
      ])
        b.destroy();
      context.unconfigure();
      canvas.remove();
    },
  };
}
