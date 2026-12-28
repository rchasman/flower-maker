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
export interface GpuAuraJob {
  kindIndex: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  footX: number;
  footY: number;
  growth: number;
  dx: number;
  dy: number;
  R: number;
  T: number;
  strength: number;
  plateMinY: number;
  crownMinY: number;
  crownMaxY: number;
  crownCx: number;
  crownCy: number;
  crownHalfW: number;
  gx: number;
  gy: number;
  gw: number;
  gh: number;
  rowOffsets: Int32Array;
  dist: Uint16Array;
  heat?: Float32Array;
  heatKey?: object;
  heatVersion?: number;
  inks: Uint32Array;
}
export interface PressFrame {
  preMarks?: PackedMarks;
  postMarks?: PackedMarks;
  auras?: readonly GpuAuraJob[];
  fallbackMarks?: () => PackedMarks;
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
