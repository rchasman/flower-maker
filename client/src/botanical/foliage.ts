import { Raster, angleByte, fract, ink, oval, tau } from "./raster.ts";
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
) {
  const { form, serration, variegation } = t.leaves;
  const len = Math.hypot(ax, ay),
    ux = ax / len,
    uy = ay / len,
    vein = angleByte(Math.atan2(uy, ux));
  const pad = len * (form === 6 || form === 7 ? 0.77 : 0.4);
  r.box(
    bx + ax / 2,
    by + ay / 2,
    Math.abs(ax / 2) + pad,
    Math.abs(ay / 2) + pad,
    (px, py, qx, qy) => {
      const x = 0.5 + (px * ux + py * uy) / len;
      if (x < 0 || x > 1) return 0;
      const y = py * ux - px * uy,
        d = Math.abs(y),
        arch = 4 * x * (1 - x),
        rib = d < r.pen;
      let w = 0.16 * len * arch,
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
          if (
            !rib &&
            !oval(
              sx * Math.cos(a) + sy * Math.sin(a) - 0.38,
              sy * Math.cos(a) - sx * Math.sin(a),
              0.39,
              0.13,
            )
          )
            return 0;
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
      if (rib) tone = shade - 48;
      else if (w - d < 0.8) tone += 50;
      else if (
        (form === 2 || form === 8 || form === 9) &&
        fract((x - (d * 0.68) / len) * 7) < 0.13
      )
        tone -= 40;
      const mark =
        (variegation === "Edge" && w - d < 1.5) ||
        (variegation === "Center" && d < w * 0.28) ||
        (variegation === "Stripe" && fract(d * 0.32) < 0.3) ||
        (variegation === "Splash" && grainAt(qx, qy, t.seed) < 0.22);
      return ink(2, mark ? 7 : 0, tone, vein);
    },
  );
}
export function foliage(
  r: Raster,
  t: PlantTraits,
  axis: (up: number) => number,
  suppress: boolean,
) {
  const phase = ((t.seed & 255) / 255) * tau,
    { order, form, count, size, droop } = t.leaves,
    h = t.stem.height;
  if (t.inflorescence.grass) {
    for (let i = 4; i >= 0; i--) {
      const dir = i % 2 ? 1 : -1,
        span = 46 - 5 * i,
        up = h * (0.04 + 0.093 * i),
        curl = 42 + 7 * Math.sin(phase + i);
      if (suppress && up < h * 0.18) continue;
      r.box(axis(up), -up, span, 32, (x, y) => {
        const f = (x * dir) / span;
        if (f < 0 || f > 1) return 0;
        const d = y + f * (58 - curl * f);
        return Math.abs(d) < Math.max(r.pen, 2.6 * (1 - f))
          ? ink(
              2,
              0,
              122 + d * 35,
              angleByte(Math.atan2(2 * curl * f - 58, dir * span)),
            )
          : 0;
      });
    }
    return;
  }
  const basal = order === 4,
    paired = order === 2 || order === 3,
    step = order === 0 || basal ? 2.399828 : Math.PI;
  let lengthScale = 1;
  if (form === 15) lengthScale = 0.26;
  else if (order === 5) lengthScale = 0.57;
  for (let i = count - 1; i >= 0; i--) {
    const level = paired ? i >> 1 : i,
      f = level / (paired ? Math.ceil(count / 2) : count);
    const up = h * (basal ? 0.025 + 0.065 * f : 0.05 + 0.62 * f);
    if (suppress && up < h * 0.17) continue;
    const az =
      phase +
      (paired
        ? level * (order === 3 ? 2.094395 : 1.570796) + (i % 2) * Math.PI
        : step * i);
    const side = Math.cos(az),
      spread = Math.sign(side) * (0.23 + 0.77 * Math.abs(side));
    const length =
      (basal ? size - 6 + 8 * Math.sin(az) : size * (1 - 0.52 * f)) *
      lengthScale;
    const rise = (basal ? 0.23 + 0.74 * f : 0.4 + 0.34 * f) - 0.32 * droop;
    const ax = length * spread,
      ay = -length * (form === 10 ? 1.12 : rise),
      bx = axis(up),
      by = -up;
    blade(r, t, bx, by, ax, ay, 109 + 32 * Math.sin(az) + 24 * f);
    if (t.head.form === "pea" && (form === 3 || form === 4)) {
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
    if (order === 3) blade(r, t, bx, by, ax * 0.5, -length * 0.83, 155);
  }
}
