import { Raster, clamp, fract, ink, tau } from "./raster.ts";
import { flower } from "./corolla.ts";
import type { PlantTraits } from "./traits.ts";

export function inflorescence(
  r: Raster,
  t: PlantTraits,
  axis: (up: number) => number,
  end: number,
) {
  const { kind, heads, spread, compound, grass } = t.inflorescence,
    { radius, form } = t.head,
    h = t.stem.height;
  const phase = ((t.seed & 255) / 255) * tau,
    top = axis(h),
    root = axis(end);
  for (const bud of t.buds) {
    const up = bud.position * end,
      x = axis(up),
      tip = x + bud.side * (12 + bud.size),
      y = -up - 10;
    r.branch(x, -up, tip, y, 3);
    flower(r, t, tip, y, bud.size, bud.side, bud.openness);
  }
  if (kind === "Solitary" || kind === "Capitulum") {
    if (t.stem.branches !== "None")
      for (let i = 0; i < 3; i++) {
        const dir = i % 2 ? -1 : 1,
          up = end * (0.3 + 0.16 * i),
          x = axis(up),
          bx = x + dir * (21 + 5 * Math.cos(phase + i)),
          by = -up - 16;
        r.branch(x, -up, bx, by, 4, 0.95);
        flower(r, t, bx, by, radius * 0.31, dir, 0.1);
      }
    if (form === "fused") {
      const x = root + (phase < 3 ? -1 : 1) * radius * 0.66;
      r.branch(root, -end, x, -end - radius * 0.33, radius * 0.44, 1);
      r.twig(x, -end - radius * 0.33, x, -end - radius * 0.23, 1.2, 141, 7);
      flower(
        r,
        t,
        x,
        -end +
          radius *
            (0.87 * (0.51 + 0.49 * t.bloom) * Math.cos(t.head.tilt) - 0.33),
        radius,
      );
    } else flower(r, t, root, -end, radius);
    return;
  }
  if (kind === "Umbel" || kind === "CompoundUmbel") {
    for (let i = 0; i < 11; i++) {
      const f = (i - 5) * 0.2,
        x = top + f * (23 + 16 * spread),
        y = -h + 11 * f * f + 3 * (i % 2);
      r.twig(root, -end, x, y, r.pen, 135 + 42 * f);
      if (!compound) {
        flower(r, t, x, y, 6, 1, t.bloom, f);
        continue;
      }
      for (let j = -2; j <= 2; j++) {
        const a = j * 0.56 + f * 0.42,
          len = 6 + Math.abs(j % 2) * 2,
          bx = x + Math.sin(a) * len,
          by = y - Math.cos(a) * len;
        r.twig(x, y, bx, by, r.pen * 0.74, 105);
        r.box(bx, by, 3, 3, (u, v) => {
          const d = Math.hypot(u, v);
          if (d >= 1.2 + 1.65 * t.bloom) return 0;
          if (i === 5 && j === 0 && t.bloom > 0.5) return ink(4, 7, 224);
          return d < 0.86 && t.bloom > 0.5
            ? ink(5, 5, 128)
            : ink(4, 2, d > 2 ? 158 : 28);
        });
      }
    }
    return;
  }
  if (kind === "Panicle") {
    for (let i = 0; i < heads; i++) {
      const f = i / (heads - 1),
        dir = i % 2 ? -1 : 1,
        up = end - 49 * f,
        x = axis(up),
        ex = x + dir * (5 + 23 * f * spread),
        ey = -up - 14 - 6 * Math.sin(phase + i * 2),
        bx = ex + dir * (4 + 9 * f),
        by = ey + 6;
      r.branch(x, -up, ex, ey, 1.5);
      if (grass) {
        r.branch(ex, ey, bx, by, 2);
        r.box(bx, by, 6, 12, (dx, dy) => {
          const scale = 0.76 + t.bloom * 0.28,
            u = dx / scale,
            v = dy / scale;
          const w = 5.4 * Math.sqrt(Math.max(0, 1 - Math.abs(v - 3) / 8));
          if (v < -0.52 * Math.abs(u) || v > 11 || Math.abs(u) > w) return 0;
          const stripe = fract(
            (v - 0.66 * Math.abs(u)) * 0.31 + (u > 0 ? 0.38 : 0),
          );
          return ink(
            4,
            t.bloom > 0.45 && stripe > 0.25 ? 5 : 0,
            85 + 105 * stripe + 7 * u,
          );
        });
      } else
        for (let j = -1; j <= 1; j++) {
          const tx = ex + dir * (6 + j * 6),
            ty = ey - 8 + 4 * j * j;
          r.twig(ex, ey, tx, ty);
          flower(r, t, tx, ty, radius * 0.58, dir, t.bloom, j * 0.25);
        }
    }
    return;
  }
  // Lay stems first, then overprint the heads, so no branch cuts a face.
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < heads; i++) {
      const f = i / (heads - 1),
        dir = i % 2 && form !== "pea" ? -1 : 1,
        az = phase + i * 2.399963;
      let up = h - 43 * f,
        x = axis(up),
        bx = x + dir * (8 + 7 * f),
        by = -up - 4,
        rad = radius,
        opening = t.bloom;
      switch (kind) {
        case "Raceme":
        case "Spike": {
          const spike = kind === "Spike";
          if (form === "orchid") {
            bx = x + dir * (spike ? 6 : 10);
            by = -up - 3;
          } else if (form === "pea") {
            bx = x + 9 + 13 * f + 5 * (i % 2);
            by = -up + 4;
          } else {
            bx = x + dir * (spike ? 3 : 6 + 11 * f * spread);
            by = -up - (spike ? 0 : 4);
            rad *= spike ? 0.72 : 0.93;
          }
          if (heads > 4 && i < Math.ceil(heads * 0.14) && form !== "pea")
            opening = 0.08;
          else opening = clamp(1.4 * t.bloom + 0.4 * f - 0.4);
          break;
        }
        case "Corymb":
        case "Cyme":
          up = end - 19 * f;
          x = axis(up);
          bx = top + dir * (20 + 16 * spread) * f;
          by = -h + (kind === "Cyme" ? 14 * f * f : Math.sin(az) * 4);
          break;
        case "Globose":
          up = end;
          x = root;
          bx = top + Math.cos(az) * Math.sqrt(f) * 17;
          by = -h + Math.sin(az) * Math.sqrt(f) * 17;
          break;
        default:
          up = end * (1 - 0.57 * f);
          x = axis(up);
          bx = x + dir * (7 + spread * 29 * Math.sqrt(f));
          by = -up - 12 + 9 * Math.sin(az);
          rad *= 0.86 + 0.14 * Math.cos(az);
      }
      if (!pass) {
        let bend = 3;
        if (kind === "Spray") bend = 10;
        else if (kind === "Spike") bend = 0;
        r.branch(x, -up, bx, by, bend);
        if (kind === "Spray" && i % 3 === 1) {
          r.twig(bx, by, bx + dir * 10, by - 7);
          flower(r, t, bx + dir * 10, by - 7, rad * 0.6, dir, 0.08);
        }
      } else if (grass) {
        r.box(bx, by, 9, 14, (dx, dy) => {
          const d = dx * dir * 0.48 - dy * 0.88,
            rib = Math.abs(dx * dir * 0.88 + dy * 0.48);
          return d > 0 &&
            d < 13 &&
            rib < Math.max(r.pen, 2.5 * Math.sin(0.39 * d))
            ? ink(3, t.bloom > 0.42 ? 5 : 0, 90 + rib * 54, dir > 0 ? 212 : 171)
            : 0;
        });
      } else flower(r, t, bx, by, rad, dir, opening, az);
    }
}
