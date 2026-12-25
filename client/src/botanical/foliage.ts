import type { Pose } from "./ontogeny.ts";
import {
  organJitter,
  dna01,
  smooth,
  Raster,
  angleByte,
  fract,
  ink,
  tau,
} from "./raster.ts";
import type { PlantTraits } from "./traits.ts";
import { grainAt } from "./noise.ts";

function blade(
  r: Raster,
  t: PlantTraits,
  bx: number,
  by: number,
  ax: number,
  ay: number,
  shade: number,
  age: number,
  jz: number,
) {
  const { form, serration, variegation, veins } = t.leaves;
  const dew = t.ambience.nectary;
  const edge = variegation === "Edge" || variegation === "Edged";
  const striped = variegation === "Stripe" || variegation === "Striped";
  const spotted = variegation === "Splash" || variegation === "Spotted";
  const bow = ax * (0.35 + 0.3 * jz + 0.9 * (1 - age));
  const len = Math.hypot(ax, ay),
    ux = ax / len,
    uy = ay / len,
    vein = angleByte(Math.atan2(uy, ux));
  const pad = Math.abs(bow) / 4 + len * (form === 6 || form === 7 ? 0.77 : 0.4);
  r.box(
    bx + ax / 2,
    by + ay / 2,
    Math.abs(ax / 2) + pad,
    Math.abs(ay / 2) + pad,
    (px, py, qx, qy) => {
      const x = 0.5 + (px * ux + py * uy) / len;
      if (x < 0 || x > 1) return 0;
      const y = py * ux - px * uy + x * (1 - x) * bow,
        d = Math.abs(y),
        arch = 4 * x * (1 - x),
        rib = d < r.pen;
      let margin = Infinity,
        w = 0.16 * len * arch,
        tone = shade + (y * ux < 0 ? -22 : 32);
      switch (form) {
        case 0:
        case 10:
        case 14:
        case 15:
          w = (form === 10 ? 0.105 : 0.055) * len * (1 - x * x);
          break;
        case 2:
        case 8:
        case 9:
          w =
            len *
            Math.sqrt(arch) *
            (form === 2 ? 0.22 : 0.33) *
            (1.3 - 0.6 * x);
          w *=
            1 - (form === 9 ? 0.25 : 0.12) * fract(x * (form === 9 ? 5 : 11));
          break;
        case 3:
        case 4:
        case 5:
        case 12:
        case 13: {
          const pinna = form === 5,
            off = (x - (d * 0.62) / len) * (pinna ? 8 : 5),
            lobe = Math.abs(fract(off) - 0.5);
          w = len * (0.11 + 0.15 * arch) * (1 - x * x);
          if (form === 13) w *= 0.46 + x;
          if (form === 4 || form === 12) w *= 1 - 0.24 * fract(off * 4);
          if (!rib && (off < 0 || lobe > (pinna ? 0.17 : 0.41))) return 0;
          if (!rib && pinna && fract(d * 0.48 - lobe) < 0.36 && lobe > 0.07)
            return 0;
          tone += 90 * lobe;
          break;
        }
        case 6:
        case 7: {
          const sx = x - 0.22,
            sy = d / len,
            n = form === 7 ? 2 : 3,
            a = (Math.round((Math.atan2(sy, sx) * n) / 1.55) * 1.55) / n;
          const along = (sx * Math.cos(a) + sy * Math.sin(a) - 0.38) / 0.39;
          const across = (sy * Math.cos(a) - sx * Math.sin(a)) / 0.13;
          margin = (1 - along * along - across * across) * len * 0.065;
          if (!rib && margin < 0) return 0;
          w = len;
          break;
        }
        case 11:
          w = 0.125 * len * Math.sqrt(arch);
          tone += (40 * d) / Math.max(w, 1);
          break;
      }
      if (serration !== "None")
        w *= 1 - (serration === "Fine" ? 0.08 : 0.19) * fract(x * 13);
      if (d > Math.max(w, r.pen)) return 0;
      margin = Math.min(margin, w - d);
      const branch = (x - (d * 0.68) / len) * 7;
      const net = veins === "Reticulate" || veins === "Anastomosing";
      const veinLine =
        veins === "Parallel" ? fract(d * 0.37) < 0.15 : fract(branch) < 0.13;
      if (rib && veins !== "None") tone = shade - 48;
      else if (margin < 0.8) tone += 50;
      else if (
        veins !== "None" &&
        (veins || form === 2 || form === 8 || form === 9) &&
        (veinLine || (net && fract((x + d / len) * 9) < 0.1))
      )
        tone -= 40;
      if (
        dew > 0.3 &&
        margin < 1.5 &&
        age > 0.65 &&
        grainAt(qx, qy, t.seed) < dew * 0.14
      )
        return ink(2, 0, 255, vein, 255 * dew);
      const mark =
        (edge && margin < 1.5) ||
        (variegation === "Center" && d < w * 0.28) ||
        (striped && fract(d * 0.28 + 0.25 * x) < 0.34) ||
        (spotted &&
          (fract(branch) - 0.5) ** 2 + (fract(d * 0.21) - 0.5) ** 2 < 0.068) ||
        (variegation === "Marbled" &&
          fract(branch + 0.36 * Math.sin(y * 1.3 + x * 13)) < 0.32);
      return ink(2, mark ? 7 : 0, tone, vein);
    },
  );
}
export function foliage(
  r: Raster,
  t: PlantTraits,
  pose: Pose,
  axis: (up: number) => number,
  suppress: boolean,
) {
  const phase = tau * dna01(t.dna, 2),
    sign = t.dna & 1 ? 1 : -1,
    { order, form, count, size, droop } = t.leaves,
    h = pose.height;
  if (pose.cotyledon > 0 && !suppress) {
    const up = Math.min(h, 6),
      base = axis(up);
    if (t.monocot) {
      const len = 19 * pose.cotyledon;
      r.box(0, -len / 2, 9, len / 2, (x, y) => {
        const u = 0.5 - y / len,
          d = x - axis(Math.min(h, len * u)) - sign * 4 * u * u;
        return Math.abs(d) < (1 - u * u) * 3.2 * pose.cotyledon
          ? ink(2, 0, 117 + d * 33)
          : 0;
      });
    } else
      for (const dir of [-1, 1]) {
        const span = (13 + dir * sign * 2) * pose.cotyledon;
        r.box(base, -up, span, span, (x, y) => {
          const u = (x * dir) / span;
          if (u < 0 || u > 1) return 0;
          const d = y + span * u * (1.36 - 0.87 * u + 0.12 * dir * sign);
          return Math.abs(d) <= Math.max(r.pen, span * u * (1 - u))
            ? ink(2, 0, 105 + 30 * d)
            : 0;
        });
      }
  }
  if (t.inflorescence.grass) {
    for (let i = 4; i >= 0; i--) {
      const age = pose.leafAge(i, 5),
        up = h * (0.04 + 0.093 * i);
      if (age <= 0 || (suppress && up < h * 0.18)) continue;
      const [jx, jy, jz] = organJitter(t.dna, i),
        dir = i % 2 ? sign : -sign,
        span = (46 - 5 * i + 6 * jx) * (0.08 + 0.92 * smooth(0, 1, age)),
        curl = (42 + 12 * jz) * age,
        lift = (58 + 9 * jy) * age;
      r.box(axis(up), -up, span, 36, (x, y) => {
        const f = (x * dir) / span;
        if (f < 0 || f > 1) return 0;
        const d = y + f * (lift - curl * f);
        return Math.abs(d) < Math.max(r.pen, 2.6 * (1 - f) * age)
          ? ink(
              2,
              0,
              122 + d * 35,
              angleByte(Math.atan2(2 * curl * f - lift, dir * span)),
            )
          : 0;
      });
    }
    return;
  }
  const basal = order === 4,
    paired = order === 2 || order === 3,
    levels = paired ? Math.ceil(count / 2) : count,
    step = order === 0 || basal ? 2.399828 : Math.PI,
    pairedStep = order === 3 ? 2.094395 : 1.570796;
  let lengthScale = 1;
  if (form === 15) lengthScale = 0.26;
  else if (order === 5) lengthScale = 0.57;
  for (let i = count - 1; i >= 0; i--) {
    const level = paired ? i >> 1 : i,
      f = level / levels,
      age = pose.leafAge(level, levels);
    const up = h * (basal ? 0.025 + 0.065 * f : 0.05 + 0.62 * f);
    if (age <= 0 || (suppress && up < h * 0.17)) continue;
    const [jx, jy, jz] = organJitter(t.dna, i),
      az =
        phase +
        0.24 * jy +
        (paired ? level * pairedStep + (i % 2) * Math.PI : step * i),
      side = Math.cos(az),
      spread = sign * Math.sign(side) * (0.23 + 0.77 * Math.abs(side)),
      length =
        (basal ? size - 6 + 8 * Math.sin(az) : size * (1 - 0.52 * f)) *
        lengthScale *
        age *
        (1 + 0.22 * jx),
      rise = (basal ? 0.23 + 0.74 * f : 0.4 + 0.34 * f) - 0.32 * droop,
      relax = smooth(0, 1, age),
      ax = length * spread * (0.08 + 0.92 * relax),
      ay =
        length *
        (-0.85 + relax * (0.85 - (form === 10 ? 1.12 : rise) + 0.22 * jz)),
      bx = axis(up),
      by = -up;
    blade(r, t, bx, by, ax, ay, 109 + 32 * Math.sin(az) + 24 * f, age, jz);
    if (age > 0.8 && t.head.form === "pea" && (form === 3 || form === 4)) {
      const dir = Math.sign(ax),
        x = bx + ax,
        y = by + ay;
      r.twig(x, y, x + dir * 4, y - 6);
      r.box(x + dir * 7, y - 6, 4, 4, (u, v) =>
        Math.abs(Math.hypot(u, v) - 3) < r.pen && (u * dir > 0 || v < 0)
          ? ink(1, 0, 164)
          : 0,
      );
    }
    if (order === 3)
      blade(r, t, bx, by, ax * 0.5, -length * 0.83, 155, age, jz);
  }
}
