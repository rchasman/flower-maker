import { getKernels } from "./bloodWasm.ts";
import { TILE_W, TILE_H, type Plate } from "./bake.ts";
import { clamp } from "./raster.ts";

const PAD = 56,
  W = TILE_W + 2 * PAD,
  H = TILE_H + 2 * PAD;
export const DIST_SIZE = W * H;
export interface EdgePoint {
  x: number;
  y: number;
}
export type CrownBox = Plate["bounds"] & {
  cx: number;
  cy: number;
  halfW: number;
  height: number;
};
export interface Silhouette {
  readonly dist: Uint16Array;
  crown: CrownBox;
  crownEdge: EdgePoint[];
  at(x: number, y: number): number;
  gradient(x: number, y: number, out?: [number, number]): [number, number];
}
const cache = new WeakMap<Plate, Silhouette>();
export function getSilhouette(plate: Plate): Silhouette {
  const silhouette = getKernels().silhouette;
  if (!silhouette) throw new Error("Blood botanical kernels not initialized");
  const cached = cache.get(plate);
  if (cached) return cached;
  const shape = silhouette(plate);
  cache.set(plate, shape);
  return shape;
}
export function makeSilhouette(
  dist: Uint16Array,
  { minX, minY, maxX, maxY }: Plate["bounds"],
  crownEdge: EdgePoint[],
): Silhouette {
  const crown = {
    minX,
    minY,
    maxX,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    halfW: (maxX - minX + 1) / 2,
    height: maxY - minY + 1,
  };
  function at(x: number, y: number) {
    const a = Math.round(x) + PAD,
      b = Math.round(y) + PAD;
    if (a >= 0 && a < W && b >= 0 && b < H) return dist[b * W + a]! / 5;
    const u = clamp(a, 0, W - 1),
      v = clamp(b, 0, H - 1);
    return dist[v * W + u]! / 5 + Math.hypot(x + PAD - u, y + PAD - v);
  }
  return {
    dist,
    crown,
    crownEdge,
    at,
    gradient(x, y, out = [0, 0]) {
      const dx = at(x + 1, y) - at(x - 1, y),
        dy = at(x, y + 1) - at(x, y - 1),
        len = Math.hypot(dx, dy);
      out[0] = len ? dx / len : 0;
      out[1] = len ? dy / len : -1;
      return out;
    },
  };
}
