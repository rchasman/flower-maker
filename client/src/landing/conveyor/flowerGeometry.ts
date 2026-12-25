import type { Archetype } from "./conveyorTimeline.ts";
import { clamp01, lerp, type Vec3 } from "./ik.ts";

export interface PlantMeshData {
  pos0: Float32Array;
  posHalf: Float32Array;
  pos1: Float32Array;
  nrm0: Float32Array;
  nrmHalf: Float32Array;
  nrm1: Float32Array;
  partId: Float32Array;
  inkRow: Float32Array;
  petalDelay: Float32Array;
  colorHeight: Float32Array;
  indices: Uint16Array;
  budRadius: number;
  openRadius: number;
  height: number;
}
const tau = 2 * Math.PI;
const rad = (degrees: number) => (degrees * Math.PI) / 180;
const polar = (r: number, y: number, angle: number, side = 0): Vec3 => [
  r * Math.sin(angle) + side * Math.cos(angle),
  y,
  r * Math.cos(angle) - side * Math.sin(angle),
];
type Surface = (u: number, v: number, bloom: number) => Vec3;

/** Each patch owns its edges so adjacent petals can overlap without smoothing into one another. */
class Mesh {
  private poses: [number[], number[], number[]] = [[], [], []];
  private parts: number[] = [];
  private inks: number[] = [];
  private delays: number[] = [];
  private heights: number[] = [];
  private triangles: number[] = [];
  patch(
    cols: number,
    rows: number,
    part: number,
    ink: number,
    delay: number,
    surface: Surface,
  ) {
    const base = this.parts.length;
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const index = base + j * (cols + 1) + i;
        this.parts.push(part);
        this.inks.push(ink);
        this.delays.push(delay);
        for (const [pose, positions] of this.poses.entries()) {
          const point = surface(i / cols, j / rows, pose / 2);
          positions.push(...point);
          if (pose === 2) this.heights.push(clamp01(point[1] / 1.15));
        }
        if (i < cols && j < rows) {
          const next = index + cols + 1;
          this.triangles.push(
            index,
            index + 1,
            next,
            next,
            index + 1,
            next + 1,
          );
        }
      }
  }
  finish(): PlantMeshData {
    const [bud, half, open] = this.poses;
    const indices = new Uint16Array(this.triangles);
    const metrics = (points: number[]) => {
      let radius = 0,
        height = 0;
      for (let i = 0; i < points.length; i += 3) {
        radius = Math.max(radius, Math.hypot(points[i]!, points[i + 2]!));
        height = Math.max(height, points[i + 1]!);
      }
      return { radius, height };
    };
    const { radius: openRadius, height } = metrics(open!);
    return {
      pos0: new Float32Array(bud!),
      posHalf: new Float32Array(half!),
      pos1: new Float32Array(open!),
      nrm0: normals(bud!, indices),
      nrmHalf: normals(half!, indices),
      nrm1: normals(open!, indices),
      partId: new Float32Array(this.parts),
      inkRow: new Float32Array(this.inks),
      petalDelay: new Float32Array(this.delays),
      colorHeight: new Float32Array(this.heights),
      indices,
      budRadius: metrics(bud!).radius,
      openRadius,
      height,
    };
  }
}
function normals(p: number[], indices: Uint16Array) {
  const n = new Float32Array(p.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3,
      b = indices[i + 1]! * 3,
      c = indices[i + 2]! * 3;
    const ax = p[b]! - p[a]!,
      ay = p[b + 1]! - p[a + 1]!,
      az = p[b + 2]! - p[a + 2]!;
    const bx = p[c]! - p[a]!,
      by = p[c + 1]! - p[a + 1]!,
      bz = p[c + 2]! - p[a + 2]!;
    for (const v of [a, b, c]) {
      n[v] = n[v]! + ay * bz - az * by;
      n[v + 1] = n[v + 1]! + az * bx - ax * bz;
      n[v + 2] = n[v + 2]! + ax * by - ay * bx;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const length = Math.hypot(n[i]!, n[i + 1]!, n[i + 2]!);
    if (!length) throw new Error("Degenerate botanical surface");
    for (let j = i; j < i + 3; j++) n[j] = n[j]! / length;
  }
  return n;
}

interface Petal {
  angle: number;
  length: number;
  width: number;
  cup: number;
  radius: number;
  ink: number;
  bud: [number, number];
  open: [number, number];
  delay: number;
  lift?: number;
}
const heads: Record<Archetype, { height: number; nod: number; curve: number }> =
  {
    tulip: { height: 0.79, nod: 12, curve: 0.055 },
    ranunculus: { height: 0.9, nod: 35, curve: -0.055 },
    daisy: { height: 0.88, nod: 55, curve: 0.035 },
    iris: { height: 0.81, nod: 10, curve: 0.012 },
  };
export function buildFlowerGeometry(kind: Archetype): PlantMeshData {
  const mesh = new Mesh();
  const { height, nod, curve } = heads[kind];
  const stemX = (v: number) =>
    curve * Math.sin(v * Math.PI) * Math.sin((v * height - 0.42) * 4);
  mesh.patch(9, 12, 1, 0, 0, (u, v) => {
    const [x, y, z] = polar(
      (kind === "daisy" ? 0.021 : 0.028) * (1 - 0.4 * v),
      height * v,
      u * tau,
    );
    return [x + stemX(v), y, z];
  });
  const leaves = kind === "ranunculus" ? 3 : 2;
  for (let i = 0; i < leaves; i++) {
    const base = 0.16 + 0.22 * i;
    const angle = 1.3 + i * 2.8;
    const tall = kind === "iris" || kind === "tulip";
    const length = tall ? 0.67 : 0.36;
    mesh.patch(4, 20, 2 + i, 0, 0, (s, v) => {
      const u = 2 * s - 1;
      let contour = 1;
      if (kind === "daisy") contour = 0.78 + 0.22 * Math.cos(v * 20 * Math.PI);
      if (kind === "ranunculus")
        contour = 0.64 + 0.36 * Math.cos(v * 8 * Math.PI);
      const width =
        (kind === "iris" ? 0.049 : 0.105) *
        contour *
        (0.03 + Math.sin(Math.PI * v) ** 0.7);
      const r = tall ? 0.22 * v + 0.045 * Math.sin(Math.PI * v) : 0.31 * v;
      const [x, y, z] = polar(
        r - width * u * u * 0.4,
        base * height + length * v * (1 - 0.44 * v * Number(!tall)),
        angle,
        u * width,
      );
      return [x + stemX(base), y, z];
    });
  }
  const head = ([x, y, z]: Vec3, b: number): Vec3 => {
    const a = rad(nod) * b;
    return [
      x,
      height + y * Math.cos(a) - z * Math.sin(a),
      y * Math.sin(a) + z * Math.cos(a),
    ];
  };
  let id = 0;
  function petal(p: Petal) {
    mesh.patch(6, 8, 5 + (id++ % 9), p.ink, p.delay, (s, v, b) => {
      const u = 2 * s - 1;
      const theta0 = rad(lerp(p.bud[0], p.open[0], b)),
        kappa = rad(lerp(p.bud[1], p.open[1], b));
      const th = theta0 + kappa * v;
      const r0 = p.radius * lerp(0.72, 1, b);
      const r =
        Math.abs(kappa) < 1e-4
          ? r0 + p.length * v * Math.sin(theta0)
          : r0 + (p.length * (Math.cos(theta0) - Math.cos(th))) / kappa;
      const y =
        Math.abs(kappa) < 1e-4
          ? p.length * v * Math.cos(theta0)
          : (p.length * (Math.sin(th) - Math.sin(theta0))) / kappa;
      const width =
        p.width *
        (0.07 + Math.sin(Math.PI * v ** 1.33) ** 0.55) *
        lerp(0.65, 1, b);
      const curl = p.cup * u * u * width;
      return head(
        polar(
          r - curl * Math.cos(th),
          y + curl * Math.sin(th) + (p.lift ?? 0),
          p.angle,
          u * width,
        ),
        b,
      );
    });
  }
  switch (kind) {
    case "tulip":
      for (let i = 0; i < 6; i++)
        petal({
          angle: (i * Math.PI) / 3,
          length: 0.44,
          width: 0.17,
          cup: 0.52,
          radius: i % 2 === 0 ? 0.166 : 0.125,
          ink: 2,
          bud: [22, -40],
          open: [50, -40],
          delay: (i % 2) * 0.16,
        });
      break;
    case "ranunculus":
      for (let i = 0; i < 32; i++) {
        const layer = i / 31;
        petal({
          angle: rad(i * 137.5),
          length: lerp(0.34, 0.14, layer),
          width: lerp(0.119, 0.055, layer),
          cup: 0.37,
          radius: lerp(0.174, 0.032, layer),
          ink: 3,
          bud: [10, -45],
          open: [78 - layer * 70, -50],
          delay: 0.35 * layer,
          lift: 0.11 * layer,
        });
      }
      break;
    case "daisy":
      for (let i = 0; i < 21; i++)
        petal({
          angle: (tau * i) / 21,
          length: 0.36,
          width: 0.052,
          cup: 0.24,
          radius: 0.103,
          ink: 1,
          bud: [4, -10],
          open: [84, 14],
          delay: (i % 3) * 0.045,
        });
      break;
    case "iris":
      for (let i = 0; i < 3; i++) {
        const angle = (tau * i) / 3;
        petal({
          angle: angle + Math.PI / 3,
          length: 0.38,
          width: 0.13,
          cup: 0.46,
          radius: 0.12,
          ink: 4,
          bud: [13, -32],
          open: [20, -50],
          delay: 0.21,
        });
        petal({
          angle,
          length: 0.4,
          width: 0.128,
          cup: 0.38,
          radius: 0.102,
          ink: 4,
          bud: [12, -22],
          open: [60, 95],
          delay: 0,
        });
        petal({
          angle,
          length: 0.22,
          width: 0.027,
          cup: 0.16,
          radius: 0.102,
          ink: 1,
          bud: [12, -12],
          open: [60, 52.25],
          delay: 0,
          lift: 0.012,
        });
      }
      break;
  }
  if (kind === "daisy" || kind === "tulip") {
    const disc = kind === "daisy";
    mesh.patch(24, 7, 15, 1, 0, (u, v, b) => {
      const a = v * 1.55;
      const r =
        (disc ? 0.135 : 0.065) *
        Math.cos(a) *
        (1 + 0.04 * Math.sin(u * tau * 12));
      return head(polar(r, (disc ? 0.09 : 0.21) * Math.sin(a), tau * u), b);
    });
  }
  return mesh.finish();
}

/** A pleated back sheet curls around the stems, overlapping its two front edges. */
export function buildKraftWrapGeometry(): PlantMeshData {
  const mesh = new Mesh();
  mesh.patch(48, 10, 1, 1, 0, (u, v, b) => {
    const a = Math.PI + (u - 0.5) * lerp(2.8, tau + 0.56, b);
    const r =
      0.145 +
      0.034 * Math.abs(v - 0.44) +
      v * v * lerp(0.15, 0.27, b) +
      0.012 * Math.cos(u * 12 * tau) +
      0.02 * u;
    const y =
      0.035 +
      v * (0.62 + 0.076 * Math.sin(3 * Math.PI * u) + 0.065 * Math.cos(a));
    return polar(r, y, a);
  });
  return mesh.finish();
}

export function buildRibbonGeometry(): PlantMeshData {
  const mesh = new Mesh();
  mesh.patch(32, 3, 1, 2, 0, (u, v, b) =>
    polar(
      0.212 + v * 0.02,
      0.235 + v * 0.082,
      Math.PI + (u - 0.5) * lerp(2.7, tau, b),
    ),
  );
  for (const side of [-1, 1]) {
    mesh.patch(5, 16, side + 3, 2, 0, (u, v, b) => {
      const angle = tau * v;
      const width = 0.04 * (u - 0.5);
      return [
        side *
          (0.02 + 0.11 * b * (1 - Math.cos(angle)) + width * Math.cos(angle)),
        0.29 +
          0.054 * Math.sin(angle) +
          0.075 * b * v +
          width * Math.sin(angle),
        0.226 + 0.058 * Math.sin(Math.PI * v),
      ];
    });
    mesh.patch(4, 8, side + 6, 2, 0, (u, v, b) => [
      side * (0.015 + b * 0.16 * v + 0.06 * (u - 0.5)),
      0.275 - 0.21 * v + 0.035 * v * Math.abs(2 * u - 1),
      0.23 + 0.038 * Math.sin(v * tau),
    ]);
  }
  return mesh.finish();
}
