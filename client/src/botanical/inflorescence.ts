import type { Pose } from "./ontogeny.ts";
import { Raster, dna01, organJitter, fract, ink, tau } from "./raster.ts";
import { flower } from "./corolla.ts";
import type { PlantTraits } from "./traits.ts";

export function inflorescence(
  r: Raster,
  t: PlantTraits,
  pose: Pose,
  axis: (up: number) => number,
  end: number,
) {
  const { kind, heads, spread, compound, grass } = t.inflorescence,
    { form } = t.head,
    { height: h, fan, bloom } = pose,
    radius = t.head.radius * fan,
    sign = t.dna & 1 ? 1 : -1;
  const phase = dna01(t.dna, 2) * tau,
    top = axis(h),
    root = axis(end);
  for (const bud of t.buds) {
    const up = bud.position * end,
      x = axis(up),
      tip = x + bud.side * (12 + bud.size) * fan,
      y = -up - 10 * fan;
    r.branch(x, -up, tip, y, 3 * fan);
    flower(
      r,
      t,
      pose,
      tip,
      y,
      bud.size * fan,
      bud.side,
      bud.openness * pose.opening(0, 1),
    );
  }
  if (kind === "Solitary" || kind === "Capitulum") {
    if (t.stem.branches !== "None")
      for (let i = 0; i < 3; i++) {
        const dir = i % 2 ? -1 : 1,
          up = end * (0.3 + 0.16 * i),
          x = axis(up),
          bx = x + dir * (21 + 5 * Math.cos(phase + i)) * fan,
          by = -up - 16 * fan;
        r.branch(x, -up, bx, by, 4 * fan, 0.95);
        flower(r, t, pose, bx, by, radius * 0.31, dir, 0.1 * bloom);
      }
    if (form === "fused") {
      const x = root + (phase < 3 ? -1 : 1) * radius * 0.66;
      r.branch(root, -end, x, -end - radius * 0.33, radius * 0.44, 1);
      r.twig(x, -end - radius * 0.33, x, -end - radius * 0.23, 1.2, 141, 7);
      flower(
        r,
        t,
        pose,
        x,
        -end +
          radius *
            (0.87 * (0.51 + 0.49 * bloom) * Math.cos(t.head.tilt) - 0.33),
        radius,
      );
    } else flower(r, t, pose, root, -end, radius, sign);
    return;
  }
  if (kind === "Umbel" || kind === "CompoundUmbel") {
    for (let i = 0; i < 11; i++) {
      const f = (i - 5) * 0.2,
        x = top + f * (23 + 16 * spread) * fan,
        y = -h + (11 * f * f + 3 * (i % 2)) * fan;
      r.twig(root, -end, x, y, r.pen, 135 + 42 * f);
      if (!compound) {
        flower(r, t, pose, x, y, 6 * fan, 1, bloom, f);
        continue;
      }
      for (let j = -2; j <= 2; j++) {
        const a = j * 0.56 + f * 0.42,
          len = (6 + Math.abs(j % 2) * 2) * fan,
          bx = x + Math.sin(a) * len,
          by = y - Math.cos(a) * len;
        r.twig(x, y, bx, by, r.pen * 0.74, 105);
        r.box(bx, by, 3, 3, (u, v) => {
          const d = Math.hypot(u, v);
          if (d >= (1.2 + 1.65 * bloom) * fan) return 0;
          if (!bloom) return ink(3, 0, 132 + u * 26);
          if (i === 5 && j === 0 && bloom > 0.5) return ink(4, 7, 224);
          if (d < 0.86 && bloom > 0.5) return ink(5, 5, 128);
          return ink(4, 2, d > 2 ? 158 : 28);
        });
      }
    }
    return;
  }
  if (kind === "Panicle") {
    for (let i = 0; i < heads; i++) {
      const f = i / (heads - 1),
        dir = i % 2 ? -1 : 1,
        up = end - 49 * f * fan,
        x = axis(up),
        ex = x + dir * (5 + 23 * f * spread) * fan,
        ey = -up - (14 + 6 * Math.sin(phase + i * 2)) * fan,
        bx = ex + dir * (4 + 9 * f) * fan,
        by = ey + 6 * fan;
      r.branch(x, -up, ex, ey, 1.5 * fan);
      if (grass) {
        r.branch(ex, ey, bx, by, 2 * fan);
        r.box(bx, by, 6, 12, (dx, dy) => {
          const scale = (0.76 + bloom * 0.28) * fan,
            u = dx / scale,
            v = dy / scale;
          const w = 5.4 * Math.sqrt(Math.max(0, 1 - Math.abs(v - 3) / 8));
          if (v < -0.52 * Math.abs(u) || v > 11 || Math.abs(u) > w) return 0;
          const stripe = fract(
            (v - 0.66 * Math.abs(u)) * 0.31 + (u > 0 ? 0.38 : 0),
          );
          return ink(
            bloom ? 4 : 3,
            bloom > 0.45 && stripe > 0.25 ? 5 : 0,
            85 + 105 * stripe + 7 * u,
          );
        });
      } else
        for (let j = -1; j <= 1; j++) {
          const tx = ex + dir * (6 + j * 6) * fan,
            ty = ey + (-8 + 4 * j * j) * fan;
          r.twig(ex, ey, tx, ty);
          flower(r, t, pose, tx, ty, radius * 0.58, dir, bloom, j * 0.25);
        }
    }
    return;
  }
  if (form === "bleeding_heart") {
    // One arch carries every pendant. Its terminal flower is the youngest.
    let px = root,
      py = -end;
    for (let i = heads - 1; i >= 0; i--) {
      const u = (heads - i) / heads,
        bx = root + sign * 58 * fan * u,
        by = -end + fan * u * (49 * u - 39);
      r.twig(px, py, bx, by, 0.94 - 0.3 * u);
      const drop = fan * (10 + 4 * dna01(t.dna, i + 23));
      r.twig(bx, by, bx, by + drop + radius * 0.38);
      flower(
        r,
        t,
        pose,
        bx,
        by + drop,
        radius * (1.09 - 0.32 * u),
        sign,
        bloom * pose.opening(heads - 1 - i, heads),
      );
      px = bx;
      py = by;
    }
    return;
  }
  // Lay stems first, then overprint the heads, so no branch cuts a face.
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < heads; i++) {
      const f = i / (heads - 1),
        [jx, jy, jz] = organJitter(t.dna, i + 53),
        dir = i % 2 && form !== "pea" && form !== "foxglove" ? -sign : sign,
        az = phase + i * 2.399963,
        rank = kind === "Cyme" ? i : heads - 1 - i,
        opening = bloom * pose.opening(rank, heads);
      let up = h - 43 * f * fan,
        bx: number,
        by: number,
        rad = radius * (1 + 0.16 * jx);
      switch (kind) {
        case "Raceme":
        case "Spike": {
          const spike = kind === "Spike";
          if (form === "foxglove") {
            up = h - Math.min(75, h * 0.63) * f * fan;
            bx = axis(up) + dir * (6 + 11 * f + 6 * jy + 5 * (i % 2)) * fan;
            by = -up + (-3 + 3 * jz) * fan;
            rad *= 0.7 + 0.42 * f;
          } else if (form === "orchid") {
            bx = axis(up) + dir * (spike ? 6 : 10) * fan;
            by = -up - 3 * fan;
          } else if (form === "pea") {
            bx = axis(up) + dir * (9 + 13 * f + 5 * (i % 2)) * fan;
            by = -up + 4 * fan;
          } else {
            bx = axis(up) + dir * (spike ? 3 : 6 + 11 * f * spread) * fan;
            by = -up - (spike ? 0 : 4) * fan;
            rad *= spike ? 0.72 : 0.93;
          }
          break;
        }
        case "Corymb":
        case "Cyme":
          up = end - 19 * f * fan;
          bx = top + dir * (20 + 16 * spread) * f * fan;
          by = -h + (kind === "Cyme" ? 14 * f * f : Math.sin(az) * 4) * fan;
          break;
        case "Globose":
          up = end;
          bx = top + Math.cos(az) * Math.sqrt(f) * 17 * fan;
          by = -h + Math.sin(az) * Math.sqrt(f) * 17 * fan;
          break;
        default:
          up = end * (1 - 0.57 * f * fan);
          bx = axis(up) + dir * (7 + spread * 29 * Math.sqrt(f)) * fan;
          by = -up + (-12 + 9 * Math.sin(az)) * fan;
          rad *= 0.86 + 0.14 * Math.cos(az);
      }
      if (!pass) {
        let bend = 3;
        if (kind === "Spray") bend = 10;
        else if (kind === "Spike") bend = 0;
        r.branch(axis(up), -up, bx, by, bend * fan);
        if (kind === "Spray" && i % 3 === 1) {
          r.twig(bx, by, bx + dir * 10 * fan, by - 7 * fan);
          flower(
            r,
            t,
            pose,
            bx + dir * 10 * fan,
            by - 7 * fan,
            rad * 0.6,
            dir,
            0.08 * opening,
          );
        }
      } else if (grass) {
        r.box(bx, by, 9, 14, (dx, dy) => {
          const d = (dx * dir * 0.48 - dy * 0.88) / fan,
            rib = Math.abs(dx * dir * 0.88 + dy * 0.48);
          if (
            d <= 0 ||
            d >= 13 ||
            rib >= Math.max(r.pen, 2.5 * fan * Math.sin(0.39 * d))
          )
            return 0;
          return ink(
            3,
            bloom > 0.42 ? 5 : 0,
            90 + rib * 54,
            dir > 0 ? 212 : 171,
          );
        });
      } else flower(r, t, pose, bx, by, rad, dir, opening, az);
    }
}
