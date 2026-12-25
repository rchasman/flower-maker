import { getGpu } from "../gpu/gpu.ts";
import { ARCHIVAL_LIGHT } from "./lighting.ts";
import { composeFrame, engravedPlate, plantEffects } from "./canvasPress.ts";
import { instanceBounds } from "./placement.ts";
import { swayOffset } from "./wind.ts";
import { NOISE } from "./noise.ts";
import { CAPACITY } from "./plates.ts";
import { TILE_W, TILE_H, ROOT_X, ROOT_Y } from "./bake.ts";
import type { Press, PressView } from "./press.ts";
import pressSource from "./shaders/press.wgsl?raw";
import blitSource from "./shaders/blit.wgsl?raw";

const PLANT_WORDS = 15;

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
    usage = GPUBufferUsage.STORAGE,
  ) =>
    device.createBuffer({
      label,
      size,
      usage: usage | GPUBufferUsage.COPY_DST,
    });
  const { params, light, plates, fields, ramps, noise, initialPlants } =
    allocate(() => {
      context.configure({ device, format, alphaMode: "opaque" });
      const params = buffer("View", 16, GPUBufferUsage.UNIFORM);
      const plates = buffer("Material plates", CAPACITY * TILE_W * TILE_H * 4),
        ramps = buffer("Pigments", CAPACITY * 32 * 4);
      const noise = buffer("Stipple", 4096 * 4);
      device.queue.writeBuffer(noise, 0, Uint32Array.from(NOISE));
      return {
        params,
        light: buffer("Light", 32, GPUBufferUsage.UNIFORM),
        plates,
        fields: buffer("Engraved fields", CAPACITY * TILE_W * TILE_H * 4),
        ramps,
        noise,
        initialPlants: buffer("Plants", 1024 * CAPACITY),
      };
    });
  let plants = initialPlants,
    words = new Int32Array(plants.size / 4);
  let soil: Uint32Array;
  const uploadedEngravings: (ReturnType<typeof engravedPlate> | undefined)[] =
    [];
  let marks: GPUBuffer,
    ground: GPUBuffer,
    visibility: GPUBuffer,
    resolved: GPUTexture;
  let markData: Uint32Array<ArrayBuffer>;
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
    bindings.push(image, { buffer: light }, { buffer: fields });
    const group = (pipeline: GPUComputePipeline, indices: number[]) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: indices.map(binding => ({
          binding,
          resource: bindings[binding]!,
        })),
      });
    shadowGroup = group(shadowPipeline, [0, 1, 3, 4, 6, 9]);
    splatGroup = group(splat, [0, 1, 3, 4, 6]);
    resolveGroup = group(resolve, [0, 1, 2, 3, 4, 5, 6, 8, 9, 10]);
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
        soil = bed;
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
            GPUTextureUsage.STORAGE_BINDING |
            GPUTextureUsage.TEXTURE_BINDING |
            GPUTextureUsage.COPY_DST,
        });
        bind();
      });
    },
    upload(tile, plate) {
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
        { instances, marks: points = [], shakeX = 0, shakeY = 0 } = frame;
      const uniform = frame.light ?? ARCHIVAL_LIGHT;
      device.queue.writeBuffer(
        light,
        0,
        uniform.buffer,
        uniform.byteOffset,
        uniform.byteLength,
      );
      // Geometry is sampled on the CPU once per column and row, not per pixel.
      // This preserves the same half-pixel decisions for scale and wind on all GPUs.
      const headers = PLANT_WORDS * instances.length;
      const bounds = instances.map(instanceBounds);
      let size = headers,
        maxWidth = 1,
        maxHeight = 1;
      for (const { left, top, right, bottom } of bounds) {
        size += Math.max(0, right - left) + 2 * Math.max(0, bottom - top);
        maxWidth = Math.max(maxWidth, right - left);
        maxHeight = Math.max(maxHeight, bottom - top);
      }
      if (size > words.length)
        allocate(() => {
          plants.destroy();
          words = new Int32Array(size * 2);
          plants = buffer("Plants", words.byteLength);
          bind();
        });
      const overflow = instances.some(p => p.tile < 0);
      let cursor = headers;
      for (let i = 0; !overflow && i < instances.length; i++) {
        const p = instances[i]!,
          k = PLANT_WORDS * i;
        const { left, top, right, bottom } = bounds[i]!;
        const { tile, seed, growth, plate } = p;
        words[k + 6] = 0;
        if (growth <= 0 || p.alpha <= 0 || right <= left || bottom <= top)
          continue;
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
        words[k] = p.footX + Math.round(shakeX);
        words[k + 1] = p.footY + Math.round(shakeY);
        words[k + 2] = tile;
        words[k + 3] = seed;
        words[k + 4] = left;
        words[k + 5] = top;
        words[k + 6] = right - left;
        words[k + 7] = bottom - top;
        words[k + 8] = cursor;
        // Alpha can reach 256. Keep it in the low half of the threshold word.
        const alpha = Math.ceil(p.alpha * 256 - 0.5);
        const {
          pattern,
          pulse,
          color,
          strength,
          phase,
          glow,
          bioCore,
          auraInk,
          auraParams,
        } = plantEffects(p, frame.light, frame.time);
        words[k + 9] = alpha | (glow << 16);
        words[k + 10] =
          pulse | (pattern << 8) | (phase << 16) | (strength << 24);
        words[k + 11] = color;
        words[k + 12] = bioCore;
        words[k + 13] = auraInk;
        words[k + 14] = auraParams;
        for (let u = left; u < right; u++)
          words[cursor++] = ROOT_X + Math.floor(u / growth + 0.5);
        for (let v = top; v < bottom; v++) {
          words[cursor++] = ROOT_Y + Math.floor(v / growth + 0.5);
          words[cursor++] = swayOffset(p.bend, plate.reach * growth, -v);
        }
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
      if (instances.length && !overflow)
        device.queue.writeBuffer(plants, 0, words, 0, cursor);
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
      if (overflow) {
        // A frame with more unique plates than GPU slots still renders in full.
        const pixels = new Uint32Array(width * height);
        composeFrame(
          pixels,
          new Uint32Array(pixels.length),
          view,
          soil,
          [],
          frame,
        );
        device.queue.writeTexture(
          { texture: resolved },
          pixels,
          { bytesPerRow: width * 4 },
          [width, height],
        );
      } else {
        if (instances.length) {
          const x = Math.ceil(maxWidth / 8),
            y = Math.ceil(maxHeight / 8);
          run(shadowPipeline, shadowGroup, x, y, instances.length);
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
      for (const b of [params, light, plates, fields, ramps, noise, plants])
        b.destroy();
      context.unconfigure();
      canvas.remove();
    },
  };
}
