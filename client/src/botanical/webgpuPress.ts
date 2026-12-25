import { getGpu } from "../gpu/gpu.ts";
import { NOISE } from "./noise.ts";
import { CAPACITY } from "./plates.ts";
import { TILE_W, TILE_H, ROOT_X, ROOT_Y } from "./bake.ts";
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
  const [splat, resolve, stamp, blit] = await compile(device, format);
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
    usage = GPUBufferUsage.STORAGE,
  ) =>
    device.createBuffer({
      label,
      size,
      usage: usage | GPUBufferUsage.COPY_DST,
    });
  const { params, plates, ramps, noise, initialPlants } = allocate(() => {
    context.configure({ device, format, alphaMode: "opaque" });
    const params = buffer("View", 16, GPUBufferUsage.UNIFORM);
    const plates = buffer("Material plates", CAPACITY * TILE_W * TILE_H * 4),
      ramps = buffer("Pigments", CAPACITY * 32 * 4);
    const noise = buffer("Stipple", 4096 * 4);
    device.queue.writeBuffer(noise, 0, Uint32Array.from(NOISE));
    return {
      params,
      plates,
      ramps,
      noise,
      initialPlants: buffer("Plants", 48 * CAPACITY),
    };
  });
  let plants = initialPlants,
    words = new ArrayBuffer(plants.size);
  let marks: GPUBuffer,
    ground: GPUBuffer,
    visibility: GPUBuffer,
    resolved: GPUTexture;
  let markData: Uint32Array<ArrayBuffer>;
  let view: PressView,
    scale = 1;
  let splatGroup: GPUBindGroup,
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
    bindings.push(image);
    const group = (pipeline: GPUComputePipeline, indices: number[]) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: indices.map(binding => ({
          binding,
          resource: bindings[binding]!,
        })),
      });
    splatGroup = group(splat, [0, 1, 3, 4, 6]);
    resolveGroup = group(resolve, [0, 1, 2, 3, 4, 5, 6, 8]);
    stampGroup = group(stamp, [0, 4, 7, 8]);
    blitGroup = device.createBindGroup({
      layout: blit.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: image },
        { binding: 1, resource: { buffer: params } },
      ],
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
    canvas,
    resize(next, bed) {
      allocate(() => {
        releaseView();
        view = next;
        const { width, height } = view,
          n = width * height;
        scale = Math.max(1, Math.round(view.scale ?? 1));
        canvas.width = width * scale;
        canvas.height = height * scale;
        marks = buffer("Marks", 8 * n);
        markData = new Uint32Array(n * 2);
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
            GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
        });
        bind();
      });
    },
    upload(tile, plate) {
      const { texels, ramps: inks } = plate;
      device.queue.writeBuffer(
        plates,
        tile * TILE_W * TILE_H * 4,
        texels.buffer,
        texels.byteOffset,
        texels.byteLength,
      );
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
        { instances, marks: points = [], shakeX = 0, shakeY = 0 } = frame;
      if (instances.length * 48 > plants.size) {
        allocate(() => {
          plants.destroy();
          plants = buffer("Plants", instances.length * 48);
          words = new ArrayBuffer(plants.size);
          bind();
        });
      }
      const integers = new Int32Array(words),
        floats = new Float32Array(words);
      let maxGrowth = 1;
      for (let i = 0; i < instances.length; i++) {
        const p = instances[i]!,
          k = 12 * i;
        integers[k] = p.footX + Math.round(shakeX);
        integers[k + 1] = p.footY + Math.round(shakeY);
        integers[k + 2] = p.tile;
        integers[k + 3] = p.seed;
        floats[k + 4] = p.growth;
        floats[k + 5] = p.bend;
        floats[k + 6] = p.plate.reach;
        floats[k + 7] = p.alpha;
        floats[k + 8] = p.glow;
        integers[k + 10] = Math.ceil((ROOT_X + 0.5) * p.growth);
        integers[k + 11] = Math.ceil((ROOT_Y + 0.5) * p.growth);
        maxGrowth = Math.max(maxGrowth, p.growth);
      }
      const markCount = Math.min(points.length, markData.length / 2);
      for (let i = 0; i < markCount; i++) {
        const m = points[i]!;
        markData[i * 2] = m.index | (m.groundOnly ? 0x80000000 : 0);
        markData[i * 2 + 1] = m.color;
      }
      device.queue.writeBuffer(
        params,
        0,
        Uint32Array.of(width, height, markCount, scale),
      );
      if (instances.length)
        device.queue.writeBuffer(plants, 0, words, 0, instances.length * 48);
      if (markCount)
        device.queue.writeBuffer(marks, 0, markData, 0, markCount * 2);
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
      if (instances.length)
        run(
          splat,
          splatGroup,
          Math.ceil((TILE_W * maxGrowth + 2) / 8),
          Math.ceil((TILE_H * maxGrowth + 2) / 8),
          instances.length,
        );
      run(resolve, resolveGroup, Math.ceil(width / 8), Math.ceil(height / 8));
      if (markCount) run(stamp, stampGroup, Math.ceil(markCount / 64));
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
      for (const b of [params, plates, ramps, noise, plants]) b.destroy();
      context.unconfigure();
      canvas.remove();
    },
  };
}
