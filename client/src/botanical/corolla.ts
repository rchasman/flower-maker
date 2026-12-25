import {
  Raster,
  angleByte,
  clamp,
  fract,
  ink,
  oval,
  smooth,
  tau,
} from "./raster.ts";
import type { PlantTraits } from "./traits.ts";
import { profiles } from "./traitTables.ts";
import { grainAt } from "./noise.ts";

const discX = Float32Array.from(
  { length: 52 },
  (_, n) => 0.048 * Math.sqrt(n) * Math.cos(n * 2.399963),
);
const discY = Float32Array.from(
  { length: 52 },
  (_, n) => 0.048 * Math.sqrt(n) * Math.sin(n * 2.399963),
);
function center(
  t: PlantTraits,
  x: number,
  y: number,
  r: number,
  a: number,
  rays: boolean,
) {
  const fx = t.ambience.nectary * 255;
  if (rays || t.stage === "SeedHead") {
    const index = Math.floor((r * r) / (0.048 * 0.048));
    for (let i = Math.max(0, index - 7); i <= Math.min(51, index + 7); i++) {
      const d = Math.sqrt((x - discX[i]!) ** 2 + (y - discY[i]!) ** 2);
      if (d < 0.036) return ink(5, 5, 66 + d * 2370 + y * 93, 64, fx);
    }
    return ink(6, 6, 211 + y * 102, 64, fx);
  }
  const dots = Math.cos(a * t.head.center + r * 32) * Math.sin(r * 74);
  return ink(
    5,
    r < 0.072 ? 6 : 5,
    118 + y * 185 + dots * 53 + (r > 0.1596 ? 68 : 0),
    64,
    fx,
  );
}
function petal(
  t: PlantTraits,
  x: number,
  y: number,
  r: number,
  seam: number,
  edge: number,
  grain: number,
  vein: number,
  tone: number,
) {
  const { kind, density, scale } = t.pattern;
  let pattern = false;
  switch (kind) {
    case 0:
    case 14:
      tone -= 65;
      break;
    case 2:
      tone += 67;
      break;
    case 3:
      pattern = r < 0.46;
      if (pattern) tone += 118;
      break;
    case 4:
      if (r < 0.52) tone -= 90;
      break;
    case 5:
      pattern = seam < 0.16 && r < 0.78;
      if (pattern) tone += 106;
      break;
    case 6:
      pattern = fract(seam * (2 + scale * 2)) < 0.12 + density * 0.24;
      if (pattern) tone += 56;
      break;
    case 7: {
      const freq = 3 + 4 * scale;
      pattern =
        Math.hypot(fract(x * freq) - 0.5, fract(y * freq) - 0.5) <
        0.12 + 0.2 * density;
      if (pattern) tone += 108;
      break;
    }
    case 8:
      pattern = grain < density * 0.38;
      if (pattern) tone += 80;
      break;
    case 9:
      tone -= 54;
      break;
    case 10:
      pattern = Math.abs(r - 0.54) < 0.12;
      if (pattern) tone -= 86;
      break;
    case 11:
      pattern = r > 0.83;
      if (pattern) tone += 110;
      break;
    case 12:
      tone += 106 * r * r;
      pattern = r > 0.72;
      break;
    case 13: {
      const wave = Math.sin(24 * x + Math.sin(16 * y));
      tone += 58 * wave;
      pattern = wave > 0.8 - density;
      break;
    }
    case 15:
      tone -= 35 + 35 * Math.sin(32 * y);
      break;
  }
  const rays = t.head.form === "ray",
    rim = edge - r < 0.045 || seam > (rays ? 0.64 : 0.8);
  if (rim) tone = Math.max(229, tone + 84);
  if (rays && seam < 0.12) tone += 53;
  if (t.palePetal) {
    const v = tone / 255;
    tone = 255 * (0.19 * v + 0.49 * smooth(0.55, 0.93, v));
  }
  if (t.darkPetal) tone = rim ? 0 : Math.max(130, tone + 62);
  let ramp = 2;
  if (pattern) ramp = 4;
  else if (t.twoTonePetal && grain > smooth(0.19, 0.92, r)) ramp = 3;
  return ink(
    4,
    ramp,
    tone + 45 * t.wilt,
    vein,
    255 * t.ambience.glow * (rim ? 1 : 0.24),
  );
}
function radial(
  t: PlantTraits,
  x: number,
  y: number,
  grain: number,
  rotation: number,
) {
  const r = Math.sqrt(x * x + y * y);
  if (r > 1.1) return 0;
  const rays = t.head.form === "ray",
    a = Math.atan2(x, -y + 0.00001);
  if (r < (rays || t.stage === "SeedHead" ? 0.345 : 0.19))
    return center(t, x, y, r, a, rays);
  if (t.stage === "SeedHead") return 0;
  const layers = t.head.layers,
    longest = layers[layers.length - 1]!.length;
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i]!,
      n = layer.count,
      profile = profiles[layer.shape];
    const size =
      (layer.length / longest) *
      (1 - (0.13 * (layers.length - i - 1)) / layers.length);
    const f = r / size;
    if (f > 1.1) continue;
    const sweep =
      (layer.shape === "Falcate"
        ? 0.42
        : layer.curvature * 0.31 + layer.curl * 0.22) *
      f *
      f;
    const sector = ((a - rotation - layer.angle - sweep) * n) / tau;
    const nearest = Math.floor(sector + 0.5);
    for (let j = 0; j < 2; j++) {
      let k = nearest;
      if (j !== 0) k += sector < nearest ? -1 : 1;
      const s = 2 * Math.abs(sector - k);
      const variation = Math.sin((((k % n) + n) % n) * 17 + i * 11);
      let edge = 1 + 0.041 * variation - profile.notch * Math.cos(s * 8);
      if (layer.edge !== "Smooth" && layer.edge)
        edge += 0.042 * Math.sin(13 * s + variation * 3);
      const u =
        f < profile.peak ? f / profile.peak : (1 - f) / (1 - profile.peak);
      const end = f < profile.peak ? profile.claw : profile.tip;
      let width =
        (end + (profile.belly - end) * Math.sqrt(clamp(u))) *
        (0.62 + 0.48 * layer.width);
      if (layer.shape === "Panduriform")
        width *= 1 - 0.4 * Math.exp(-90 * (f - 0.48) ** 2);
      if (rays) {
        edge = 0.97 + 0.058 * variation - 0.043 * Math.cos(s * 8);
        width = 0.92 - 0.43 * Math.abs(f - 0.7);
      } else edge -= 0.2 * s * s;
      if (f > edge || s > width) continue;
      const seam = s / width;
      return petal(
        t,
        x,
        y,
        r,
        seam,
        edge * size,
        grain,
        angleByte(a - Math.PI / 2),
        110 +
          35 * y +
          46 * seam -
          42 * r +
          17 * variation +
          18 * (layers.length - i - 1),
      );
    }
  }
  return 0;
}
function lateral(t: PlantTraits, x: number, y: number, grain: number) {
  const u = Math.abs(x),
    { form, fusion } = t.head,
    fx = t.ambience.nectary * 255;
  let tone = 0;
  if (form === "orchid") {
    if (oval(u - 0.11, y + 0.14, 0.074, 0.115)) return ink(5, 5, 90, 64, fx);
    if (oval(u, y - 0.35, 0.46, 0.54) || oval(u - 0.42, y - 0.22, 0.22, 0.25)) {
      const spot = Math.hypot((u - 0.21) * 1.3, y - 0.32);
      if (Math.abs(spot - 0.21) < 0.066 && y < 0.46) return ink(6, 4, 24);
      if (y > 0.72 && u < 0.14) return ink(6, 5, 67);
      return ink(4, 3, 218 + 32 * Math.sin(u * 28));
    }
    const wing = y + 0.24 + 0.43 * (u - 0.58);
    if (oval(u, y + 0.53, 0.25, 0.5) || oval(u - 0.58, wing, 0.49, 0.25)) {
      let vein = 144;
      if (u < 0.25) vein = 191;
      else if (x > 0) vein = 240;
      return ink(3, 2, 54 + (u < 0.05 || Math.abs(wing) < 0.05 ? 82 : 0), vein);
    }
    if (oval(u - 0.31, y + 0.48, 0.12, 0.27)) tone = 118;
  } else if (form === "iris") {
    if (
      oval(u, y - 0.49, 0.28, 0.54) ||
      oval(u - 0.52, y - 0.46 * u, 0.51, 0.23)
    ) {
      if (y < 0.53 && (u < 0.065 || Math.abs(y - 0.46 * u) < 0.064))
        return ink(5, 5, 106, 64, fx);
      tone = 157 + 63 * y;
    } else if (
      oval(u, y + 0.46, 0.24, 0.56) ||
      oval(u + 0.69 * y, y + 0.38, 0.27, 0.42)
    )
      tone = 59 + 57 * u;
  } else if (form === "pea") {
    if (oval(x - 0.35, y - 0.44 + 0.48 * (x - 0.35) ** 2, 0.57, 0.18))
      tone = 204;
    else if (oval(x - 0.06, y - 0.12, 0.59, 0.22)) tone = 119;
    else if (oval(x - 0.36, y + 0.04, 0.43, 0.19)) tone = 160;
    else if (oval(x, y + 0.35 + 0.27 * x, 0.76, 0.43))
      tone = Math.abs(x + 0.2) < 0.09 ? 154 : 45;
  } else if (form === "hood") {
    if (oval(x + 0.12, y + 0.39, 0.63, 0.68) && y < 0.09 - 0.2 * x)
      tone = 113 + 89 * x + 52 * y;
    else if (oval(x - 0.2, y + 0.16, 0.67, 0.15)) tone = 209;
    else if (oval(x - 0.07, y - 0.32, 0.58, 0.25)) tone = 135;
  } else {
    const f = (y + 0.87) / 1.54;
    let width: number;
    if (fusion === "Trumpet") width = 0.17 + 0.76 * f * f;
    else if (fusion === "Tube") width = 0.23 + 0.08 * f;
    else if (fusion === "Urn") width = 0.25 + 0.4 * Math.sin(Math.PI * f);
    else if (fusion === "Funnel") width = 0.16 + 0.66 * f;
    else width = 0.56 * Math.sqrt(Math.max(0, f)) + 0.24;
    if (u < 0.07 && y > 0.45 && y < 0.96) return ink(5, 5, 147, 64, fx);
    if (f < 0 || u > width || f > 0.95 + 0.095 * Math.cos(11 * x)) return 0;
    tone = 95 + 62 * x + (f > 0.82 ? 107 : 21 * Math.cos(13 * x));
  }
  if (!tone) return 0;
  return petal(t, x, y, Math.hypot(x, y), u, 1.05, grain, 64, tone);
}
export function flower(
  r: Raster,
  t: PlantTraits,
  x: number,
  y: number,
  radius: number,
  dir = 1,
  opening = t.bloom,
  angle = 0,
) {
  const bud = opening < 0.15,
    rad =
      t.stage === "SeedHead" ? radius * 1.23 : radius * (0.51 + 0.49 * opening);
  const squash = Math.cos(t.head.tilt),
    form = t.head.form;
  const rotation = angle + (t.seed & 255) * 0.002;
  r.box(x, y, rad * 1.18, rad * 1.2, (dx, dy, qx, qy) => {
    const u = (dx * dir) / rad,
      v = dy / (rad * squash);
    if (bud)
      return oval(u, v, 0.56, 0.88)
        ? ink(3, v > 0.2 ? 0 : 2, 123 + u * 112)
        : 0;
    const grain = grainAt(qx, qy, t.seed);
    if (form === "whorl" || form === "ray" || t.stage === "SeedHead")
      return radial(t, u, v - t.head.droop * u * u * 0.18, grain, rotation);
    return lateral(t, u, v, grain);
  });
}
