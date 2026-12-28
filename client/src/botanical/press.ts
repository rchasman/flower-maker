import type { Plate } from "./bake.ts";
import type { EmitterSet } from "./emitters.ts";
import type { LightUniform } from "./lighting.ts";
import type { PackedMarks } from "./marks.ts";
import type { Instance } from "./placement.ts";
export interface PressView {
  width: number;
  height: number;
  scale?: number;
}
export interface PressFrame {
  instances: readonly Instance[];
  marks?: PackedMarks;
  shakeX?: number;
  shakeY?: number;
  light?: LightUniform;
  emitters?: EmitterSet;
  time?: number;
}
export interface Press {
  readonly kind: "webgpu" | "canvas";
  readonly canvas: HTMLCanvasElement;
  readonly maxPlates?: number;
  resize(view: PressView, ground: Uint32Array): void;
  upload(tile: number, plate: Plate): void;
  draw(frame: PressFrame): void;
  destroy(): void;
}
