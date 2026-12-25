import {
  Raster,
  angleByte,
  dna01,
  fract,
  ink,
  organJitter,
  oval,
  smooth,
  tau,
} from "./raster.ts";
import { grainAt } from "./noise.ts";
import { drawExotic } from "./habitsExotic.ts";
import type { Pose } from "./ontogeny.ts";
import type { PlantTraits } from "./traits.ts";

// Trace the outer turn from the rachis inward, keeping the initial tangent vertical.
function crozier(r: Raster, x: number, y: number, radius: number, dir: number) {
  let px = x,
    py = y;
  for (let i = 1; i <= 64; i++) {
    const u = i / 64,
      a = 2 * tau * u,
      d = radius * (1 - u * 0.97),
      bx = x + dir * (radius - d * Math.cos(a)),
      by = y - d * Math.sin(a);
    r.twig(px, py, bx, by, 1.2 - 0.45 * u, 103 + 63 * u, 0);
    px = bx;
    py = by;
  }
}
function fern(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  const front = smooth(0.15, 0.88, p.onto),
    h = t.stem.height,
    bend = dir * (26 + 14 * dna01(t.dna, 9)),
    count = 9 + (t.dna % 6);
  const x = (u: number) => bend * u * u * u,
    y = (u: number) => -4 - h * u * (1.16 - 0.16 * u ** 4);
  let px = 0,
    py = 0;
  for (let i = 0; i <= 32; i++) {
    const u = (front * i) / 32;
    r.twig(px, py, x(u), y(u), 1.5 - 0.8 * u, 112 + 36 * u);
    px = x(u);
    py = y(u);
  }
  const coil =
    (4 + 7 * smooth(0.18, 0.42, p.onto)) * (1 - smooth(0.62, 0.88, p.onto));
  if (coil > 0.25) crozier(r, px, py, coil, dir);
  for (let i = 0; i < count; i++)
    for (const side of [-1, 1]) {
      const [jx, jy, jz] = organJitter(t.dna, 2 * i + Number(side > 0));
      const u = 0.13 + (0.8 * i) / (count - 1) + side * 0.018,
        age = smooth(u, Math.min(1, u + 0.17), front);
      if (!age) continue;
      const span = (7 + 34 * (1 - u * u) + 9 * jx) * age,
        slope =
          0.19 + 0.41 * u + 0.22 * jy - side * dir * u ** 2 * 0.56 + 1 - age;
      r.box(x(u), y(u), span, span * Math.abs(slope) + 8, (dx, dy) => {
        const v = (dx * side) / span;
        if (v < 0 || v > 1) return 0;
        const d = dy + v * span * slope + (12 + 7 * jz) * v * (1 - v),
          lobe = fract(v * 9 - Math.abs(d) * 0.29);
        const w =
          (2.5 + 3 * (1 - u)) * (1 - 0.64 * v) * age * (1 - 0.64 * lobe);
        if (Math.abs(d) > Math.max(r.pen, w)) return 0;
        if (p.onto > 0.72 && d > 0.45 && d < 1.8 && fract(v * 7 + jx) < 0.24)
          return ink(5, 5, 184);
        return ink(
          2,
          0,
          94 + d * 18 + (Math.abs(d) < 0.55 || lobe < 0.14 ? 76 : 0),
          side > 0 ? 233 : 151,
        );
      });
    }
}

// Project fleshy leaves and tepals onto a tilted plane. The central ridge and
// curled margins catch light on opposite sides of the blade.
function lance(
  r: Raster,
  x: number,
  y: number,
  a: number,
  len: number,
  width: number,
  aspect: number,
  kind: "tepal" | "fleshy" | "blade",
) {
  if (len <= 0) return;
  const vx = Math.sin(a),
    vy = -Math.cos(a),
    vein = angleByte(a - Math.PI / 2);
  r.box(x, y, len + width, (len + width) * aspect, (dx, dy) => {
    const u = (dx * vx + (dy * vy) / aspect) / len,
      v = ((dy * vx) / aspect - dx * vy) / width;
    if (u < 0 || u > 1) return 0;
    const edge = 4 * u * (1 - u);
    if (Math.abs(v) > edge) return 0;
    const rim = Math.abs(v) > edge * 0.84;
    if (kind === "tepal")
      return ink(4, 2, 139 - 100 * u + 42 * v + (rim ? 54 : 0), vein);
    return ink(
      2,
      kind === "fleshy" && u > 0.84 ? 2 : 0,
      130 + 51 * v - 35 * u + (rim ? 57 : 0) - (u > 0.9 ? 65 : 0),
      vein,
    );
  });
}
function rosette(
  r: Raster,
  t: PlantTraits,
  p: Pose,
  crown: number,
  dir: number,
) {
  const count = 19 + (t.dna % 5),
    phase = tau * dna01(t.dna, 2),
    cy = -4 - 27 * crown * smooth(0.14, 0.84, p.onto);
  r.twig(0, 0, 0, cy, 1.4 + 2.4 * smooth(0.2, 0.5, p.onto));
  for (let i = count - 1; i >= 0; i--) {
    const age = p.leafAge(Math.floor(i / 3), Math.ceil(count / 3));
    const [jx, jy, jz] = organJitter(t.dna, i);
    const len = (12 + (43 * i) / count + 5 * jx) * age * crown;
    lance(
      r,
      0,
      cy,
      dir * (phase + i * 2.399963 + 0.16 * jy),
      len,
      len * (0.3 + 0.06 * jz),
      0.65,
      "fleshy",
    );
  }
  const bud = 1 - smooth(0.21, 0.34, p.onto);
  if (bud > 0)
    for (let i = -1; i <= 1; i++)
      lance(r, 0, cy, i * 0.72, 8 * bud, 3 * bud, 1, "fleshy");
}
function waterlily(r: Raster, t: PlantTraits, p: Pose, crown: number) {
  const age = Math.max(0.06, smooth(0.1, 0.58, p.onto)),
    cy = -17 * age,
    rx = 56 * crown * age,
    ry = 17 * age;
  r.twig(0, 0, 0, cy, r.pen, 120, 0);
  r.box(0, cy, rx, ry, (x, y) => {
    const u = x / rx,
      v = y / ry;
    if (u * u + v * v > 1 || v > Math.abs(u - 0.42 * v) * 3.2) return 0;
    const vein = fract(Math.atan2(v, u) * 2.55);
    return ink(
      2,
      0,
      105 + 57 * v + (vein < 0.08 ? 67 : 0),
      angleByte(Math.atan2(y, x)),
    );
  });
  if (p.fan <= 0.01) return;
  const y = cy - 9 * p.fan;
  r.twig(0, cy, 0, y, 1.6);
  for (let ring = 2; ring >= 0; ring--) {
    const n = 7 + ring * 2,
      open = p.bloom * p.opening(2 - ring, 3);
    if (!open) continue;
    for (let i = 0; i < n; i++) {
      const [jx, jy] = organJitter(t.dna, i + ring * 16);
      const a =
        ((i / (n - 1) - 0.5) * (4.35 - 0.62 * ring) +
          0.09 * (ring % 2) +
          0.12 * jy) *
        (0.18 + 0.82 * open);
      lance(
        r,
        0,
        y,
        a,
        (23 + ring * 11 + 5 * jx) * (0.32 + 0.68 * open) * crown,
        5.9 * (0.35 + 0.65 * open),
        0.74,
        "tepal",
      );
    }
  }
  const bud = 12 * p.fan * (1 - p.bloom);
  if (bud > 0)
    r.box(0, y, bud, bud, (x, v) =>
      oval(x, v, bud * 0.56, bud)
        ? ink(3, 0, 115 + 50 * Math.cos(x * 2) + 4 * v)
        : 0,
    );
  if (p.bloom > 0)
    r.box(0, y - 4 * p.bloom, 11, 7, (x, v, qx, qy) =>
      oval(x, v, 11 * p.bloom, 7 * p.bloom)
        ? ink(5, 5, 26 + 152 * grainAt(qx, qy, t.dna), 64, 128)
        : 0,
    );
}
function sundew(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  const count = 7 + (t.dna % 3),
    h = 4 + 0.83 * p.height * p.fan,
    x = dir * 8 * p.fan;
  r.branch(0, 0, x, -h, 0, 1.1);
  if (p.fan > 0.01) {
    crozier(r, x, -h, 8 * p.fan, dir);
    for (let i = 0; i < 4; i++) {
      const age = p.opening(i, 4),
        u = (0.63 + 0.09 * i) * age;
      if (!u) continue;
      const bx = x * (0.55 + 0.45 * u) * u,
        by = -h * u,
        tip = bx - dir * 8 * age;
      r.twig(bx, by, tip, by - 5 * age);
      r.box(tip, by - 5 * age, 5, 5, (dx, dy) => {
        const d = Math.hypot(dx, dy);
        if (d > age * (3.7 + Math.cos(5 * Math.atan2(dy, dx)))) return 0;
        return d < 1.3 ? ink(5, 5, 99) : ink(4, 4, 47);
      });
    }
  }
  for (let i = 0; i < count; i++) {
    const age = p.leafAge(i, count);
    if (!age) break;
    const [jx, jy, jz] = organJitter(t.dna, i),
      a =
        (i % 2 ? dir : -dir) *
        (0.35 +
          (1.07 * Math.floor(i / 2)) / Math.floor(count / 2) +
          0.19 * jy) *
        smooth(0, 1, age),
      vx = Math.sin(a),
      vy = -Math.cos(a),
      len = (39 + 14 * jx + 6 * (i % 2)) * age,
      bx = vx * len,
      by = vy * len;
    r.twig(0, 0, bx, by, 1.12, 170, 0);
    const n = 13 + ((t.dna + i) % 5);
    for (let k = 0; k < n; k++) {
      const theta = (k * tau) / n,
        l = age * (12 + 1.7 * Math.sin(k * 7 + jz)),
        u = Math.cos(theta) * 1.23,
        v = Math.sin(theta),
        dx = (vx * u - vy * v) * l,
        dy = (vy * u + vx * v) * l;
      r.twig(bx, by, bx + dx, by + dy, r.pen, 138, 2);
      r.box(bx + dx, by + dy, 1.5, 1.5, (s, z) =>
        s * s + z * z < 1.65 * age * age ? ink(6, 4, 5) : 0,
      );
    }
    r.box(bx, by, 10, 10, (u, v) => {
      const d = Math.hypot((u * vx + v * vy) * 0.79, v * vx - u * vy) / age;
      if (d > 7.5) return 0;
      return ink(2, d > 5.5 ? 2 : 0, 91 + 8 * d + v * 6);
    });
  }
}
function moss(r: Raster, t: PlantTraits, p: Pose, crown: number) {
  const spread = smooth(0.14, 0.54, p.onto),
    w = 5 + 43 * spread * crown,
    h = 4 + 22 * spread;
  if (p.fan > 0.01) {
    const n = 3 + (t.dna % 3);
    for (let i = 0; i < n; i++) {
      const [jx, jy, jz] = organJitter(t.dna, i),
        x = (i / (n - 1) - 0.5) * 62 * p.fan,
        y = -p.height * (0.68 + 0.34 * jx) * p.fan;
      r.branch(x * 0.5, 0, x, y, 5 + 6 * jz, 0.78);
      r.box(x, y, 10, 7, (u, v) => {
        const d = v - (0.4 + 0.3 * jy) * u;
        if (!oval(u - 3 * p.fan, d, 7 * p.fan, 3.4 * p.fan)) return 0;
        return ink(5, 3, 116 + 23 * d + (u > 6 ? 81 : 0));
      });
    }
  }
  r.box(0, 0, w * 1.2, h * 1.2, (x, y, qx, qy) => {
    const grain = grainAt(qx, qy, t.dna),
      d =
        Math.hypot(x / w, y / h) +
        0.025 * grain +
        0.07 * Math.sin(27 * Math.atan2(y, x));
    return y <= 1 && d < 1.08 ? ink(2, 0, 43 + grain * 129 + 65 * d) : 0;
  });
}
function reed(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  if (p.cotyledon > 0)
    lance(r, 0, 0, dir * 0.14, 21 * p.cotyledon, 3 * p.cotyledon, 1, "blade");
  const n = t.cattail ? 1 : 3 + (t.dna % 3);
  for (let i = 0; i < n; i++) {
    const [jx] = organJitter(t.dna, i),
      x = (i - (n - 1) / 2) * 17 * p.fan,
      y = -p.height * (0.89 + 0.21 * jx);
    r.twig(0, 0, x, y, 1.1);
    if (p.fan <= 0.01) continue;
    if (t.cattail) {
      r.twig(x, y, x, y - 12 * p.fan, 0.85, 155, 5);
      r.box(x, y, 6, 39, (dx, dy, qx, qy) => {
        const d = Math.hypot(dx, dy - Math.max(0, Math.min(dy, 32 * p.fan)));
        return d < 5.6 * p.fan
          ? ink(3, 3, 114 + 78 * grainAt(qx, qy, t.dna) + 10 * dx)
          : 0;
      });
    } else
      r.box(x, y, 10, 16, (u, v, qx, qy) => {
        const grain = grainAt(qx, qy, t.dna + i),
          size = p.fan * (0.5 + 0.22 * p.bloom + 0.28 * grain);
        return oval(u, v, 10 * size, 15 * size)
          ? ink(3, 5, 76 + 3 * v + 84 * grain)
          : 0;
      });
  }
  for (let i = 0; i < 6; i++) {
    const age = p.leafAge(i, 6),
      [jx, jy] = organJitter(t.dna, i);
    lance(
      r,
      0,
      0,
      (i % 2 ? dir : -dir) * (0.12 + 0.11 * i + 0.08 * jy) * age,
      (77 + 18 * jx) * age,
      3.6 * age,
      1,
      "blade",
    );
  }
}
function horsetail(r: Raster, t: PlantTraits, p: Pose) {
  const n = 6 + (t.dna % 4),
    h = p.height;
  for (let i = 0; i < n; i++) {
    const age = p.leafAge(i, n),
      u = (i + 1) / n;
    if (!age) break;
    for (const dir of [-1, 1]) {
      const [jx, jy, jz] = organJitter(t.dna, 2 * i + Number(dir > 0)),
        len = age * (34 - 17 * u + 6 * jx);
      for (let k = 0; k < 4; k++)
        r.branch(
          0,
          -u * h,
          dir * len * (1 - 0.22 * k) * age,
          -u * h - len * (0.14 + 0.22 * k + 0.16 * jz),
          age * (1 + 2 * jy),
        );
    }
  }
  r.box(0, -h / 2, 3, h / 2, (x, y) => {
    if (Math.abs(x) > 1 + 1.5 * smooth(0.15, 0.53, p.onto)) return 0;
    return ink(1, 1, fract((0.5 - y / h) * n) < 0.14 ? 231 : 106 + x * 26);
  });
}
function salicornia(r: Raster, p: Pose) {
  for (let i = 6; i >= 0; i--) {
    const level = (i + 1) >> 1,
      age = i ? p.leafAge(level - 1, 3) : 1;
    if (!age) continue;
    const base = p.height * level * 0.18,
      len = p.height * (i ? 0.62 - 0.08 * level : 1) * age,
      dir = i % 2 ? 1 : -1,
      slope = i ? dir * (0.85 - 0.14 * level) * age : 0;
    r.box(0, -base - len / 2, Math.abs(slope) * len + 5, len / 2, (x, y) => {
      const up = len / 2 - y,
        d = x - slope * up,
        joint = fract(up / 10),
        width = (i ? 3.1 : 4.2) * (0.7 + 0.3 * Math.sin(Math.PI * joint)) * age;
      if (Math.abs(d) > width) return 0;
      const tip = up > 0.73 * len && p.bloom > 0.15;
      return ink(
        tip ? 3 : 1,
        tip ? 2 : 0,
        112 + d * 19 + (joint < 0.12 ? 76 : 0),
        angleByte(Math.atan2(-1, slope)),
      );
    });
  }
}
export function drawHabit(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  const crown = 0.9 + 0.2 * dna01(t.dna, 5);
  switch (t.habit) {
    case "fern":
      return fern(r, t, p, dir);
    case "rosette":
      return rosette(r, t, p, crown, dir);
    case "sundew":
      return sundew(r, t, p, dir);
    case "waterlily":
      return waterlily(r, t, p, crown);
    case "moss":
      return moss(r, t, p, crown);
    case "reed":
      return reed(r, t, p, dir);
    case "horsetail":
      return horsetail(r, t, p);
    case "salicornia":
      return salicornia(r, p);
    case "flower":
      return;
    default:
      return drawExotic(r, t, p, dir);
  }
}
