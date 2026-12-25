import { inkRamp, packRgba } from "./inks.ts";
import { grainAt } from "./noise.ts";
import type { Pose } from "./ontogeny.ts";
import {
  angleByte,
  clamp,
  dna01,
  fract,
  ink,
  organJitter,
  oval,
  type Raster,
  smooth,
  tau,
} from "./raster.ts";
import type { PlantTraits } from "./traits.ts";

// Botanical pigments belong to this impression, not to the cached source traits.
function pigment(
  r: Raster,
  ramp: number,
  red: number,
  green: number,
  blue: number,
) {
  r.plate.ramps.set(inkRamp({ r: red, g: green, b: blue }), ramp * 4);
}

// Work in the blade's own frame. Bow displaces the midrib, not its endpoints.
function blade(
  r: Raster,
  x: number,
  y: number,
  vx: number,
  vy: number,
  width: number,
  bow = 0,
  ramp = 0,
  serrated = false,
) {
  const len = Math.hypot(vx, vy);
  if (len < 0.5) return;
  const sx = vx / len,
    sy = vy / len,
    pad = width + Math.abs(bow),
    vein = angleByte(Math.atan2(vy, vx));
  r.box(
    x + vx / 2,
    y + vy / 2,
    Math.abs(vx / 2) + pad,
    Math.abs(vy / 2) + pad,
    (dx, dy) => {
      const u = 0.5 + (dx * sx + dy * sy) / len;
      if (u < 0 || u > 1) return 0;
      const arch = 4 * u * (1 - u),
        d = dy * sx - dx * sy - bow * arch;
      const w =
        width *
        arch *
        (1.2 - 0.4 * u) *
        (serrated ? 1 - 0.3 * fract(u * 9) : 1);
      if (Math.abs(d) > Math.max(0.48, w)) return 0;
      const ridge = Math.abs(d) < 0.55 || w - Math.abs(d) < 0.55;
      return ink(
        2,
        ramp,
        137 + (49 * d) / width - (ridge ? 80 : 0) + 19 * Math.cos(4 * d),
        vein,
      );
    },
  );
}

function pitcher(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  pigment(r, 3, 255, 178, 63);
  const hung = !!(t.dna & 2),
    n = 2 + (t.dna % 2),
    inflate = smooth(0.45, 0.82, p.onto),
    open = smooth(0.75, 1, p.onto);
  for (let i = 0; i < 7; i++) {
    const age = p.leafAge(i, 7),
      side = i % 2 ? dir : -dir;
    blade(
      r,
      0,
      0,
      side * (19 + 7 * i) * age,
      -(83 - 9 * i) * age,
      7 * age,
      -side * 10 * age,
    );
  }
  for (let i = 0; i < n; i++) {
    const [jx, jy] = organJitter(t.dna, i),
      side = i % 2 ? dir : -dir;
    const age = smooth(0.15 + 0.055 * i, 0.6 + 0.055 * i, p.onto);
    if (!age) continue;
    const x = ((i / (n - 1) - 0.5) * 79 + 8 * jx) * age,
      y = -(111 + 23 * jy + 21 * (1 - (i % 2))) * age;
    const h = (hung ? 64 : 86) * smooth(0.32 + 0.04 * i, 0.75, p.onto);
    const foot = y + h;
    if (hung) {
      const hook = x - side * 17 * age;
      blade(r, 0, 0, hook, y - 12 * age, 6 * age, side * 9 * age);
      r.branch(0, 0, hook, y - 12 * age, 4 * age, 1);
      r.branch(hook, y - 12 * age, x - side * 7 * age, foot, 24 * age);
      r.branch(x - side * 7 * age, foot, x, foot, -4 * age);
    } else r.branch(0, 0, x, foot, 10 * age, 1.6);
    if (h < 1) continue;
    const width = (3 + 10 * inflate) * age;
    r.box(x, y + h / 2, 20, h / 2, (dx, dy, qx, qy) => {
      const u = dy / h + 0.5,
        belly = Math.sin(Math.PI * u);
      const w =
        width *
        (0.65 + 0.43 * belly ** 2 + 0.3 * Math.exp(-u * 15)) *
        Math.sqrt(clamp((1 - u) * 7));
      if (Math.abs(dx) > w || w <= 0) return 0;
      const v = dx / w,
        rib = Math.cos(19 * v + 2 * u),
        grain = grainAt(qx, qy, t.dna);
      const vein = fract(u * 9 + Math.abs(v) * 1.6 + 0.15 * rib);
      const blush = inflate * (1 - u * 0.73);
      const red =
        rib > 1 - 0.18 * blush ||
        vein < 0.11 * blush ||
        grain > 1 - 0.24 * blush;
      return ink(2, red ? 2 : 0, 122 + 62 * v + 39 * rib + 32 * grain, 64);
    });
    const rim = width * 1.19,
      lift = 17 * open;
    r.twig(
      x - side * rim * 0.75,
      y,
      x - side * rim * 0.75,
      y - lift,
      1,
      104,
      0,
    );
    r.box(x - side * rim * 0.32, y - lift, rim, 9, (dx, dy) => {
      const d = dy + open * (5 - 0.04 * dx * dx);
      return oval(dx, d, rim, 2 + 3 * open)
        ? ink(2, open > 0.4 ? 2 : 0, 104 + 17 * d + 39 * Math.sin(dx * 1.5))
        : 0;
    });
    r.box(x, y, rim, 7, (dx, dy) => {
      const u = dx / rim,
        v = dy / (1 + 5 * open),
        d = Math.hypot(u, v);
      if (d > 1) return 0;
      if (d < 0.68 * open) return ink(3, 2, 254);
      const flute = Math.cos(26 * Math.atan2(v, u));
      if (open < 0.05) return ink(2, 0, 82 + 37 * flute);
      return ink(3, flute > 1 - 0.65 * open ? 3 : 2, 95 + 59 * flute + 45 * v);
    });
  }
}

function flytrap(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  const n = 5 + (t.dna % 3);
  for (let i = 0; i < n; i++) {
    const rank = i % 2 ? -(i + 1) / 2 : i / 2,
      age = p.leafAge(i, n);
    if (!age) continue;
    const [jx, jy] = organJitter(t.dna, i);
    const a =
      dir * (((rank + (n % 2 ? 0 : 0.5)) * 2.16) / (n - 1) + 0.1 * jx) * age;
    const sx = Math.sin(a),
      sy = -Math.cos(a),
      length = (35 + 49 * sy * sy + 6 * jy) * age;
    const x = sx * length,
      y = sy * length;
    blade(r, 0, 0, x, y, 6 * age, 5 * jx * age);
    r.twig(0, 0, x, y, 0.78, 72, 0);
    const size = smooth(0.2, 1, age),
      open = smooth(0.6, 1, p.onto) * size;
    if (size < 0.01) continue;
    const span = 14 * size,
      depth = (4 + 7 * open) * size;
    const cx = x + sx * depth,
      cy = y + sy * depth;
    r.box(cx, cy, 19, 19, (dx, dy) => {
      const u = (dy * sx - dx * sy) / span,
        v = (dx * sx + dy * sy) / depth;
      const d = u * u + v * v;
      if (d > 1) return 0;
      const lining = d < 0.83 * open && Math.abs(v) > 0.07;
      return ink(
        2,
        lining ? 2 : 0,
        93 +
          67 * d +
          40 * Math.cos(22 * u + 4 * Math.abs(v)) +
          (Math.abs(v) < 0.08 ? 63 : 0),
        angleByte(a),
      );
    });
    for (const side of [-1, 1])
      for (let k = 0; k < 11; k++) {
        const u = (k - 5 + 0.24 * side) / 5.6,
          v = side * Math.sqrt(1 - u * u);
        const bx = cx - sy * u * span + sx * v * depth,
          by = cy + sx * u * span + sy * v * depth;
        const tooth = 5 * open;
        r.twig(
          bx,
          by,
          bx + tooth * (sx * v - sy * (u + side * 0.32)),
          by + tooth * (sy * v + sx * (u + side * 0.32)),
          r.pen,
          42,
          0,
        );
      }
  }
}

function desertFlower(
  r: Raster,
  x: number,
  y: number,
  size: number,
  open: number,
) {
  if (size < 0.01) return;
  for (let ring = 0; ring < 2; ring++) {
    const n = 11 - ring * 4;
    for (let i = 0; i < n; i++) {
      const a = (i / (n - 1) - 0.5) * (0.48 + 3.35 * open) * (1 - 0.24 * ring);
      const len = (10 + 14 * open) * (1 - 0.3 * ring) * size;
      const sx = Math.sin(a),
        sy = -Math.cos(a),
        w = (2 + 2.4 * open) * size;
      r.box(
        x + (sx * len) / 2,
        y + (sy * len) / 2,
        len / 2 + w,
        len / 2 + w,
        (dx, dy) => {
          const u = 0.5 + (dx * sx + dy * sy) / len,
            v = (dy * sx - dx * sy) / w;
          if (u < 0 || u > 1 || Math.abs(v) > 4 * u * (1 - u)) return 0;
          return ink(
            4,
            2 + ring,
            191 - 155 * u + 35 * v + 24 * Math.sin(v * 9),
            angleByte(a),
          );
        },
      );
    }
  }
  for (let k = 0; k < 13; k++) {
    const a = k * 2.4,
      l = (4 + 3 * fract(k * 0.38)) * open * size;
    const bx = x + Math.sin(a) * l,
      by = y - (1 + Math.cos(a)) * l;
    r.twig(x, y, bx, by, r.pen, 112, 5);
    r.box(bx, by, 1, 1, (dx, dy) =>
      dx * dx + dy * dy < open ? ink(5, 5, 30) : 0,
    );
  }
}

function cactus(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  pigment(r, 3, 255, 143, 64);
  const grow = smooth(0.13, 0.77, p.onto),
    main = 4 + (121 + 15 * dna01(t.dna, 3)) * grow;
  for (let i = 1 + (t.dna % 2); i >= 0; i--) {
    const side = i === 1 ? dir : -dir,
      age = i ? smooth(0.27 + 0.09 * i, 0.74 + 0.07 * i, p.onto) : 1;
    if (!age) continue;
    const x = i ? side * (34 + 8 * dna01(t.dna, i)) * age : 0;
    const base = i ? -main * (0.19 + 0.1 * i) : 0;
    const h = i ? (46 + 24 * dna01(t.dna, i + 5)) * age : main;
    const w = i ? 10 * age : 2 + 14 * smooth(0.13, 0.6, p.onto);
    if (i) {
      r.branch(0, base, x, base - 6 * age, -4 * age, w);
      r.twig(0, base, x, base, 0.74, 58, 0);
    }
    const top = base - h;
    r.box(x, base - h / 2, w, h / 2, (dx, dy) => {
      const up = h / 2 - dy;
      const cap = Math.sqrt(1 - clamp((up - h + w) / w) ** 2);
      const v = dx / (w * Math.max(0.01, cap));
      if (Math.abs(v) > 1) return 0;
      const ridge = Math.cos(v * 3 * Math.PI);
      return ink(2, 0, 128 + 53 * v - 59 * ridge + 17 * Math.sin(43 * v), 64);
    });
    for (let rib = -3; rib <= 3; rib++) {
      const bx = x + w * rib * 0.32;
      for (let up = 4 + Math.abs(rib % 2) * 4; up < h - w * 0.77; up += 10) {
        const y = base - up,
          length = 3.25 * smooth(0, 9, h - up);
        for (let k = 0; k < 3; k++) {
          const a = (k - 1) * 1.12 + rib * 0.21;
          r.twig(
            bx,
            y,
            bx + Math.sin(a) * length,
            y - Math.cos(a) * length,
            r.pen,
            43,
            5,
          );
        }
        r.box(bx, y, 1.5, 1.5, (dx, dy) =>
          dx * dx + dy * dy < 1.7 ? ink(3, 1, 232) : 0,
        );
      }
    }
    const bud = smooth(0.51 + 0.06 * i, 0.8 + 0.04 * i, p.onto);
    desertFlower(
      r,
      x,
      top + 1,
      bud * (i ? 0.62 : 1),
      smooth(0.65 + 0.05 * i, 1, p.onto),
    );
  }
}

function ghostPipe(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  pigment(r, 3, 187, 203, 221);
  const n = 3 + (t.dna % 3),
    spread = smooth(0.13, 0.65, p.onto);
  for (let i = 0; i < n; i++) {
    const age = smooth(0.13 + 0.065 * i, 0.68 + 0.06 * i, p.onto);
    if (!age) continue;
    const [jx, jy] = organJitter(t.dna, i),
      rank = i / (n - 1) - 0.5;
    const x = (rank * 67 + 5 * jx) * age,
      h = (132 - 45 * Math.abs(rank) + 37 * jy) * age;
    const side = rank === 0 ? dir : Math.sign(rank),
      glow = 150 * smooth(0.45, 1, p.onto);
    const width = 0.8 + 2.9 * age;
    r.box(x / 2, -h / 2, Math.abs(x / 2) + width + 5, h / 2, (dx, dy) => {
      const u = 0.5 - dy / h,
        d = dx - x * (u - 0.5) - 4 * age * Math.sin(u * tau);
      if (Math.abs(d) > width) return 0;
      return ink(1, 2, 108 + 33 * d + 34 * Math.sin(3 * d), 64, glow * 0.42);
    });
    for (let k = 1; k <= 8; k++) {
      const u = k / 10,
        bx = x * u + 4 * age * Math.sin(u * tau);
      blade(r, bx, -h * u, (k % 2 ? 6 : -6) * age, -13 * age, 2.5 * age, 0, 3);
    }
    const straight = smooth(0.79, 1, p.onto),
      radius = 9 * age;
    let bx = x,
      by = -h;
    for (let k = 1; k <= 16; k++) {
      const a = ((k * Math.PI) / 16) * (1 - 0.16 * straight);
      const xx = x + side * radius * (1 - Math.cos(a)),
        yy = -h - radius * Math.sin(a);
      r.twig(bx, by, xx, yy, width, 91, 2);
      bx = xx;
      by = yy;
    }
    const bell = age * (0.3 + 0.7 * smooth(0.48 + 0.04 * i, 1, p.onto));
    const len = 24 * bell;
    r.box(bx, by + len / 2, 20, len / 2 + 3, (dx, dy) => {
      const u = dy / len + 0.5,
        d = dx - side * straight * 0.29 * len * u;
      const w = bell * (4 + 6 * u + 2 * Math.sin(Math.PI * u));
      if (u < 0 || u > 1 + 0.07 * Math.cos(d * 1.5) || Math.abs(d) > w)
        return 0;
      const flute = Math.cos((12 * d) / w);
      if (u > 0.87 && oval(d, u - 0.94, w * 0.85, 0.09))
        return ink(4, 3, 196 + 32 * flute);
      return ink(4, 2, 117 + 52 * flute + (57 * d) / w, 64, glow);
    });
  }
  for (let i = 0; i < 37; i++) {
    const x = (dna01(t.dna, i) - 0.5) * 62 * spread;
    r.twig(0, 0, x, -2, 1, 236, 0);
    r.twig(
      x,
      -2,
      x + 4 * Math.sin(i),
      -2 - 10 * spread * dna01(t.dna, 70 + i),
      1,
      166 + 70 * Math.cos(i),
      0,
    );
  }
}

function monstera(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  pigment(r, 0, 44, 139, 87);
  const n = 3 + (t.dna % 2),
    base = 25 * smooth(0.13, 0.48, p.onto);
  r.twig(0, -base / 7, 0, -base, 1 + base / 7, 194);
  for (let i = 1; i <= 5; i++) {
    const y = (-base * i) / 5;
    r.twig(-3, y, 3, y - 2, 1, 72);
    if (i >= 4)
      r.branch(0, y, ((i % 2 ? 16 : -11) * base) / 25, 0, -base / 7, 0.8);
  }
  for (let i = 0; i < n; i++) {
    const age = p.leafAge(i, n);
    if (!age) continue;
    const [jx, jy] = organJitter(t.dna, i),
      side = i % 2 ? dir : -dir;
    const unfurl = smooth(0.28, 1, age),
      x = side * (18 + 3.6 * i + 5 * jx) * age;
    const y = -base - (113 - 24 * i + 12 * jy) * age;
    r.branch(0, -base, x, y, -9 * age, 1.8);
    r.branch(0, -base, x - 1, y, -9 * age, 0.62);
    const a = (0.26 + 0.23 * (i % 2) + 0.09 * jx) * unfurl;
    const sx = side * Math.sin(a),
      sy = Math.cos(a),
      len = (67 - 4 * i) * age;
    const width = (3 + 24 * unfurl) * age;
    // A sinus between the two basal lobes, then oblique cuts following the lateral veins.
    r.box(
      x + (sx * len) / 2,
      y + (sy * len) / 2,
      width + Math.abs((sx * len) / 2) + 8,
      len / 2 + 22,
      (dx, dy) => {
        const u = 0.5 + (dx * sx + dy * sy) / len,
          v = (dx * sy - dy * sx) / width;
        const d = Math.abs(v),
          edge = 1 - v * v - ((u - 0.29) / 0.72) ** 2;
        if (u > 1 || edge < 0 || u < -0.24 * Math.sin(d * Math.PI)) return 0;
        const lateral = u - d * 0.29 + 0.032 * v,
          row = fract((lateral + 0.08) * 5.7);
        if (lateral > 0 && d > 0.99 - 0.68 * unfurl && row < 0.45 * d * unfurl)
          return 0;
        if (
          lateral > 0 &&
          unfurl > 0 &&
          oval(d - 0.255, row - 0.63, 0.082 * unfurl, 0.29 * unfurl)
        )
          return 0;
        const vein = d * width < 0.92 || row < 0.055;
        const glint = Math.exp(-((d - 0.41) ** 2) * 38);
        return ink(
          2,
          0,
          149 +
            42 * v +
            26 * Math.sin(row * Math.PI) -
            58 * glint -
            (vein ? 85 : 0),
          angleByte(Math.atan2(sy, sx)),
        );
      },
    );
  }
}

function blossom(
  r: Raster,
  x: number,
  y: number,
  size: number,
  phase: number,
  ginkgo: boolean,
) {
  const radius = (ginkgo ? 10 : 5.1) * size;
  if (radius < 0.25) return;
  if (ginkgo) {
    r.box(x, y - radius / 2, radius, radius / 2, (dx, dy) => {
      const up = radius / 2 - dy,
        a = Math.atan2(dx, up) - phase * 0.55;
      const d = Math.hypot(dx, up) / radius;
      if (
        Math.abs(a) > 1.08 ||
        d > 1 - 0.25 * Math.exp(-a * a * 100) + 0.05 * Math.cos(18 * a)
      )
        return 0;
      return ink(2, 5, 159 - 92 * d + 37 * Math.sin(24 * a), angleByte(a));
    });
    return;
  }
  r.box(x, y, radius, radius, (dx, dy) => {
    const a = Math.atan2(dy, dx) + phase,
      d = Math.hypot(dx, dy) / radius;
    if (d > 0.82 + 0.18 * Math.cos(5 * a)) return 0;
    if (d < 0.25) return ink(5, 5, 79);
    return ink(
      4,
      Math.cos(a) > 0 ? 2 : 3,
      159 - 126 * d + 36 * Math.cos(10 * a),
      angleByte(a),
    );
  });
}

function bonsai(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  pigment(r, 3, 255, 231, 219);
  // For name-only specimens the parser retains the Ginkgo gold anchor, not the name.
  const ginkgo =
      /ginkgo/i.test(t.genus) || t.ramps[9] === packRgba(255, 193, 31),
    n = 3 + (t.dna % 2);
  const trunk = smooth(0.13, 0.63, p.onto);
  const axis = (u: number) =>
    dir * (12 * Math.sin(8 * u) + 7 * u + 5 * Math.sin(u * 16));
  for (let k = 0; k < 40; k++) {
    const a = (k * trunk) / 40,
      b = ((k + 1) * trunk) / 40,
      w = (8 - 6 * b) * (0.2 + 0.8 * trunk);
    const x = axis(a),
      y = -6 * trunk - 123 * a,
      xx = axis(b),
      yy = -6 * trunk - 123 * b;
    r.twig(x, y, xx, yy, w, 236);
    for (let j = -2; j <= 2; j++) {
      const groove = w * (0.31 * j + 0.09 * Math.sin(19 * a + j));
      r.twig(
        x + groove,
        y,
        xx + groove,
        yy,
        r.pen,
        135 + 67 * Math.cos(11 * a + 2 * j),
      );
    }
  }
  for (let i = 0; i < n; i++) {
    const level = 0.37 + (0.6 * i) / (n - 1),
      age =
        smooth(level - 0.04, level + 0.03, trunk) *
        smooth(0.28 + i * 0.085, 0.64 + i * 0.08, p.onto);
    if (!age) continue;
    const side = i % 2 ? dir : -dir,
      x = axis(level),
      y = -6 * trunk - 123 * level;
    const length = (side * (43 + 5 * dna01(t.dna, i)) - x) * age;
    let bx = x,
      by = y;
    for (let j = 1; j <= 9; j++) {
      const u = j / 9,
        xx = x + u * length,
        yy = y - age * (u * 13 + 4 * Math.sin(8 * u) + 2 * Math.cos(14 * u));
      r.twig(bx, by, xx, yy, (3.5 - 2.7 * u) * age, 202);
      r.twig(bx, by - 1, xx, yy - 1, r.pen, 106);
      bx = xx;
      by = yy;
      const [jx, jy, jz] = organJitter(t.dna, i * 10 + j);
      const twig =
        age * smooth(0.37 + 0.1 * u + 0.035 * i, 0.78 + 0.05 * i, p.onto);
      const vx = side * (5 + 8 * jx) * twig,
        vy = (j % 3 ? -1 : 0.63) * (13 + 14 * jy) * twig;
      r.branch(bx, by, bx + vx, by + vy, 2 * twig, 0.91);
      blade(
        r,
        bx,
        by,
        side * 9 * twig,
        (-5 + 9 * jz) * twig,
        2.8 * twig,
        0,
        0,
        true,
      );
      for (let k = 0; k < 5; k++) {
        const a = k * 2.4 + jz,
          spread = (k ? 6 : 0) * twig;
        const tx = bx + vx + Math.sin(a) * spread,
          ty = by + vy + Math.cos(a) * spread;
        const open = smooth(0.62 + 0.11 * (jx + 0.5) + 0.014 * k, 1, p.onto);
        const size = twig * (0.24 + 0.76 * open);
        if (size < 0.06) continue;
        r.twig(bx + vx, by + vy, tx, ty, r.pen, 156);
        blossom(r, tx, ty, size, jy + 0.19 * k, ginkgo);
      }
    }
  }
}

function agave(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  const n = 11 + (t.dna % 5),
    spike = smooth(0.7, 1, p.onto);
  if (spike > 0) {
    r.twig(0, 0, 0, -158 * spike, 1.7, 119, 0);
    for (let i = 0; i < 19; i++) {
      const side = i % 2 ? dir : -dir,
        y = -(104 + 3 * i) * spike;
      const span = side * (18 - i * 0.84) * spike;
      r.branch(0, y, span, y - 6 * spike, 0, 1);
      for (let j = -1; j <= 1; j++)
        blade(
          r,
          span,
          y - 6 * spike,
          j * 3 * spike,
          -7 * spike,
          1.2 * spike,
          0,
          5,
        );
    }
  }
  r.twig(0, 0, 0, -5 * p.leafAge(0, n), 1.2, 135, 0);
  for (let i = 0; i < n; i++) {
    const age = p.leafAge(i, n);
    if (!age) continue;
    const [jx, jy] = organJitter(t.dna, i),
      side = i % 2 ? dir : -dir;
    const a =
      side * (0.04 + (1.31 * i) / (n - 1) + jx * 0.09) * smooth(0.12, 1, age);
    const sx = Math.sin(a),
      sy = -Math.cos(a),
      len = (96 - 32 * Math.abs(sx) + 11 * jy) * age;
    const w = (6 + (3 * i) / n) * age,
      bow = -side * 4 * age;
    r.box(
      (sx * len) / 2,
      (sy * len) / 2 - 5 * age,
      Math.abs((sx * len) / 2) + 16,
      Math.abs((sy * len) / 2) + 16,
      (dx, dy) => {
        const u = 0.5 + (dx * sx + dy * sy) / len;
        if (u < 0 || u > 1) return 0;
        const d = dy * sx - dx * sy - 4 * bow * u * (1 - u),
          edge = w * (1 - u) * (0.34 + 3.55 * u);
        const tooth = fract((u * len) / 5);
        if (Math.abs(d) > edge + 2.4 * age * Math.max(0, 1 - 4 * tooth))
          return 0;
        if (Math.abs(d) > edge) return ink(2, 7, 242);
        const rim = edge - Math.abs(d) < 0.81;
        return ink(
          2,
          0,
          135 +
            (48 * d) / w +
            32 * Math.cos(d * 3) -
            (rim || Math.abs(d) < 0.6 ? 77 : 0),
          angleByte(a - Math.PI / 2),
        );
      },
    );
    r.twig(
      sx * (len - 1),
      sy * (len - 1) - 5 * age,
      sx * (len + 4 * age),
      sy * (len + 4 * age) - 5 * age,
      0.71,
      251,
      7,
    );
  }
}

function bamboo(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  pigment(r, 3, 229, 208, 148);
  const n = 2 + (t.dna % 2);
  for (let i = 0; i < n; i++) {
    const [jx, jy] = organJitter(t.dna, i),
      side = i % 2 ? dir : -dir;
    const age = smooth(0.13 + i * 0.092, 0.72 + 0.08 * i, p.onto);
    if (!age) continue;
    const tilt = i === 2 ? 0.04 * jx : side * (0.14 + 0.06 * jx),
      internode = 22 - 2 * i + 1.5 * jy;
    const width = 2 + 2.4 * age;
    for (let k = 0; k < 7; k++) {
      const part = clamp(7 * age - k);
      if (!part) break;
      const h = internode * part,
        y = -internode * k,
        x = -tilt * y;
      r.box(x, y - h / 2, width + 6, h / 2 + 0.5, (dx, dy) => {
        const up = h / 2 - dy,
          d = dx - tilt * up;
        if (Math.abs(d) > width - 0.43 * Math.sin((Math.PI * up) / internode))
          return 0;
        const band = up < 1.7;
        return ink(
          1,
          i % 2,
          118 + 17 * d + 37 * Math.sin(d * 1.7) + (band ? 100 : 0),
          64,
        );
      });
      const hand = k % 2 ? side : -side;
      r.twig(x - width, y, x + width, y, 0.85, 232, 1);
      r.twig(x - width, y - 1, x + width, y - 1, r.pen, 53, 3);
      blade(
        r,
        x - hand * width,
        y,
        hand * (width + 4) * part,
        -10 * part,
        2 * part,
        0,
        3,
      );
      const fan =
        smooth(
          0.45 + 0.045 * k + 0.03 * i,
          0.83 + 0.02 * k + 0.02 * i,
          p.onto,
        ) * part;
      if (k < 3 || !fan) continue;
      const span = hand * (21 + 4 * jx) * fan;
      r.branch(x, y, x + span, y - 7 * fan, 4 * fan, 0.86);
      for (let j = 0; j < 7; j++) {
        const u = (j + 2) / 8,
          [a, b] = organJitter(t.dna, 100 * i + 10 * k + j);
        const bx = x + span * u * (0.55 + 0.45 * u),
          by = y - fan * (7 * u + 16 * u * (1 - u));
        blade(
          r,
          bx,
          by,
          hand * (15 + 7 * a) * fan,
          ((j % 2 ? 13 : -8) + 9 * b + 6 * u) * fan,
          2.25 * fan,
          -hand * 3.8 * fan,
        );
      }
    }
    const top = 7 * internode * age;
    blade(r, tilt * top, -top, side * 2, -(6 + 9 * age), width, 0, 3);
  }
}

export function drawExotic(r: Raster, t: PlantTraits, p: Pose, dir: number) {
  r.plate.ramps = t.ramps.slice();
  // The hook from the shared seedling stage becomes a short root collar.
  r.twig(0, 0, dir, -4, 0.92, 138, 0);
  switch (t.habit) {
    case "pitcher":
      return pitcher(r, t, p, dir);
    case "flytrap":
      return flytrap(r, t, p, dir);
    case "cactus":
      return cactus(r, t, p, dir);
    case "ghost_pipe":
      return ghostPipe(r, t, p, dir);
    case "monstera":
      return monstera(r, t, p, dir);
    case "bonsai":
      return bonsai(r, t, p, dir);
    case "agave":
      return agave(r, t, p, dir);
    case "bamboo":
      return bamboo(r, t, p, dir);
  }
}
