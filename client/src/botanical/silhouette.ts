import { getKernels } from "./bloodWasm.ts";
import { TILE_W, TILE_H, type Plate } from "./bake.ts";
import { clamp } from "./raster.ts";

const PAD = 56,
  W = TILE_W + 2 * PAD,
  H = TILE_H + 2 * PAD;
export const DIST_SIZE = W * H;
const near: [number, number][] = [
  [-1, 5],
  [-W, 5],
  [-W - 1, 7],
  [-W + 1, 7],
  [-2 * W - 1, 11],
  [-2 * W + 1, 11],
  [-W - 2, 11],
  [-W + 2, 11],
];
interface Point {
  x: number;
  y: number;
}
export interface Silhouette {
  readonly dist: Uint16Array;
  crown: Plate["bounds"] & {
    cx: number;
    cy: number;
    halfW: number;
    height: number;
  };
  crownEdge: Point[];
  at(x: number, y: number): number;
  gradient(x: number, y: number, out?: [number, number]): [number, number];
}
const cache = new WeakMap<Plate, Silhouette>();
export function getSilhouette(plate: Plate): Silhouette {
  const cached = cache.get(plate);
  if (cached) return cached;
  const shape = (getKernels().silhouette ?? computeSilhouette)(plate);
  cache.set(plate, shape);
  return shape;
}
export function computeSilhouette(plate: Plate): Silhouette {
  const dist = new Uint16Array(W * H).fill(60000);
  const { texels, bounds } = plate;
  let minX = TILE_W,
    minY = TILE_H,
    maxX = -1,
    maxY = -1;
  const perimeter: Point[] = [],
    petals: Point[] = [];
  for (let y = bounds.minY; y <= bounds.maxY; y++)
    for (let x = bounds.minX; x <= bounds.maxX; x++) {
      const i = y * TILE_W + x,
        m = texels[i]!;
      if (!m) continue;
      dist[(y + PAD) * W + x + PAD] = 0;
      const petal = ((m >>> 12) & 15) === 4;
      if (petal) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
      if (
        !x ||
        x === TILE_W - 1 ||
        !texels[i - 1] ||
        !texels[i + 1] ||
        !texels[i - TILE_W] ||
        !texels[i + TILE_W]
      ) {
        const point = { x, y };
        perimeter.push(point);
        if (petal) petals.push(point);
      }
    }
  if (maxX < 0) ({ minX, minY, maxX, maxY } = bounds);
  const edge = petals.length ? petals : perimeter;
  const count = Math.min(32, edge.length);
  const crownEdge = Array.from(
    { length: count },
    (_, i) => edge[Math.floor((i * edge.length) / count)]!,
  );
  // Sweep in fifths of a pixel. Reject wraparound neighbors on the outer two columns.
  for (const sign of [1, -1]) {
    for (
      let i = sign === 1 ? 0 : dist.length - 1;
      i >= 0 && i < dist.length;
      i += sign
    ) {
      let best = dist[i]!;
      if (!best) continue;
      const col = i % W;
      for (let k = 0; k < near.length; k++) {
        const pair = near[k]!,
          j = i + sign * pair[0];
        if (
          j < 0 ||
          j >= dist.length ||
          ((col < 2 || col >= W - 2) && Math.abs((j % W) - col) > 2)
        )
          continue;
        const candidate = dist[j]! + pair[1];
        if (candidate < best) best = candidate;
      }
      dist[i] = best;
    }
  }
  return makeSilhouette(dist, { minX, minY, maxX, maxY }, crownEdge);
}
export function makeSilhouette(
  dist: Uint16Array,
  { minX, minY, maxX, maxY }: Plate["bounds"],
  crownEdge: Point[],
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
