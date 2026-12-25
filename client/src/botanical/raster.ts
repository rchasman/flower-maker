export const TILE_W = 160,
  TILE_H = 192,
  ROOT_X = 80,
  ROOT_Y = 188;
export interface Plate {
  width: 160;
  height: 192;
  texels: Uint32Array;
  ramps: Uint32Array;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  reach: number;
}
export const tau = 2 * Math.PI;
export const clamp = (n: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, n));
export const fract = (n: number) => n - Math.floor(n);
export const angleByte = (a: number) => Math.floor(fract(a / tau) * 255);
export function hash(n: number) {
  let x = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}
export function dna01(dna: number, salt: number) {
  return (hash(dna ^ Math.imul(salt, 747796405)) & 65535) / 65535;
}
export function organJitter(
  dna: number,
  organIdx: number,
): [number, number, number] {
  const h = hash(dna ^ organIdx);
  return [
    (h & 255) / 255 - 0.5,
    ((h >>> 8) & 255) / 255 - 0.5,
    ((h >>> 16) & 255) / 255 - 0.5,
  ];
}
export function smooth(a: number, b: number, t: number) {
  const v = clamp((t - a) / (b - a));
  return v * v * (3 - 2 * v);
}
export function ink(
  organ: number,
  ramp: number,
  tone: number,
  vein = 64,
  fx = 0,
) {
  return (
    ((fx << 24) |
      (vein << 16) |
      (organ << 12) |
      (ramp << 8) |
      clamp(tone, 0, 255)) >>>
    0
  );
}
export function oval(x: number, y: number, w: number, h: number) {
  return (x * x) / (w * w) + (y * y) / (h * h) <= 1;
}
// Coordinates are relative to the root, with upward growth in negative y.
// A sampler is allocated once per organ, never once per texel.
export class Raster {
  readonly plate: Plate;
  readonly scale: number;
  readonly pen: number;
  constructor(
    ramps: Uint32Array,
    scale: number,
    readonly toneShift = 0,
  ) {
    this.scale = scale;
    this.pen = Math.max(0.58, 0.55 / scale);
    this.plate = {
      width: TILE_W,
      height: TILE_H,
      texels: new Uint32Array(TILE_W * TILE_H),
      ramps,
      bounds: { minX: TILE_W, minY: TILE_H, maxX: 0, maxY: 0 },
      reach: 0,
    };
  }
  box(
    x: number,
    y: number,
    rx: number,
    ry: number,
    sample: (dx: number, dy: number, qx: number, qy: number) => number,
  ) {
    const s = this.scale,
      { texels, bounds } = this.plate;
    const left = Math.max(0, Math.ceil(ROOT_X + (x - rx) * s)),
      right = Math.min(TILE_W - 1, Math.floor(ROOT_X + (x + rx) * s));
    const top = Math.max(0, Math.ceil(ROOT_Y + (y - ry) * s)),
      bottom = Math.min(TILE_H - 1, Math.floor(ROOT_Y + (y + ry) * s));
    for (let j = top; j <= bottom; j++) {
      const dy = (j - ROOT_Y) / s - y;
      for (let i = left; i <= right; i++) {
        const m = sample((i - ROOT_X) / s - x, dy, i, j);
        if (!m) continue;
        texels[i + j * TILE_W] =
          (m & ~255) | clamp((m & 255) + this.toneShift, 0, 255);
        bounds.minX = Math.min(bounds.minX, i);
        bounds.maxX = Math.max(bounds.maxX, i);
        bounds.minY = Math.min(bounds.minY, j);
        bounds.maxY = Math.max(bounds.maxY, j);
      }
    }
    this.plate.reach = ROOT_Y - bounds.minY;
  }
  twig(
    x: number,
    y: number,
    bx: number,
    by: number,
    width = this.pen,
    tone = 139,
    ramp = 1,
  ) {
    const vx = bx - x,
      vy = by - y,
      len2 = Math.max(0.001, vx * vx + vy * vy);
    const material = ink(1, ramp, tone, angleByte(Math.atan2(vy, vx)));
    width = Math.max(width, 0.56 / this.scale);
    this.box(
      x + vx / 2,
      y + vy / 2,
      Math.abs(vx / 2) + width,
      Math.abs(vy / 2) + width,
      (u, v) => {
        const t = clamp((u * vx + v * vy) / len2, -0.5, 0.5);
        return (u - vx * t) ** 2 + (v - vy * t) ** 2 <= width * width
          ? material
          : 0;
      },
    );
  }
  branch(
    x: number,
    y: number,
    bx: number,
    by: number,
    arch: number,
    width = this.pen,
  ) {
    let px = x,
      py = y;
    for (let i = 1; i <= 7; i++) {
      const t = i / 7,
        xx = x + (bx - x) * t * (0.55 + 0.45 * t),
        yy = y + (by - y) * t - 4 * t * (1 - t) * arch;
      this.twig(px, py, xx, yy, width * (1 - 0.22 * t));
      px = xx;
      py = yy;
    }
  }
}
