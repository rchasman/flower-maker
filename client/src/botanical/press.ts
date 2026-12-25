import type { Plate } from "./bake.ts";
import type { LightUniform } from "./lighting.ts";
import type { MarkPixel } from "./marks.ts";
import type { Instance } from "./placement.ts";
export interface PressView {
  width: number;
  height: number;
  scale?: number;
}
export interface PressFrame {
  instances: readonly Instance[];
  marks?: readonly MarkPixel[];
  shakeX?: number;
  shakeY?: number;
  light?: LightUniform;
  time?: number;
}
export interface Press {
  readonly kind: "webgpu" | "canvas";
  readonly canvas: HTMLCanvasElement;
  resize(view: PressView, ground: Uint32Array): void;
  upload(tile: number, plate: Plate): void;
  draw(frame: PressFrame): void;
  destroy(): void;
}
