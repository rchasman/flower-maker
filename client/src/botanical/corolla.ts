import {
  Raster,
  dna01,
  hash,
  angleByte,
  clamp,
  fract,
  ink,
  oval,
  smooth,
  tau,
} from "./raster.ts";
import { anthesis, type Anthesis, type Pose } from "./ontogeny.ts";
import type { PlantTraits } from "./traits.ts";
import { profiles } from "./traitTables.ts";
import { exoticSampler } from "./corollaExotic.ts";
import { inkRamp } from "./inks.ts";
import { grainAt } from "./noise.ts";

const silk = inkRamp({ r: 255, g: 252, b: 232 });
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
  if (rays) {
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
  rolled = false,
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
      pattern =
        seam < 0.045 ||
        fract(seam * (2 + scale * 2) + 0.16 * r * r) < 0.065 + density * 0.12;
      if (pattern) tone += 94;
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
  if (rolled) {
    const lip = edge - r < 0.04;
    if (lip) tone = 26 + 13 * x;
    else if (t.darkPetal) tone = Math.max(136, tone + 52);
    else if (t.palePetal && tone < 205) tone *= 0.62;
    let ramp = 2;
    if (pattern || (lip && kind === 11)) ramp = 4;
    else if (t.twoTonePetal && !lip && tone > 117 + grain * 49) ramp = 3;
    return ink(
      4,
      ramp,
      tone + t.wilt * 29,
      vein,
      t.ambience.glow * (lip ? 255 : 64),
    );
  }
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
// A pitched cup: the back wall rises above the scroll, while the front
// petals wrap progressively lower and wider around it.
function rose(
  t: PlantTraits,
  x: number,
  y: number,
  stage: Anthesis,
  phase: number,
  grain: number,
) {
  const u = Math.abs(x);
  if (u > 0.94 || y < -1.13 || y > 1.04) return 0;
  const spread = stage.middle,
    flare = 0.38 + 0.62 * spread;
  if (y > 0.48 && stage.middle > 0) {
    const f = u / flare;
    // Two pairs of recurved sepals and a foreshortened central point.
    if (
      (f < 0.77 * stage.middle &&
        Math.abs(y - 0.68 + 0.34 * f - 0.66 * f * f) < 0.13 * (1 - f / 0.77)) ||
      (f < 0.47 * stage.middle &&
        Math.abs(y - 0.62 - 0.68 * f) < 0.14 * (1 - f / 0.47)) ||
      Math.abs(x + 0.13 * (y - 0.6)) < 0.35 * (0.98 - y)
    )
      return ink(
        3,
        0,
        83 + 99 * f + 54 * x,
        angleByte(Math.atan2(y - 0.62, x)),
      );
    if (oval(x, y - 0.78, 0.185, 0.25))
      return ink(3, 0, 138 + 320 * x + 72 * (y - 0.78));
  }
  const v = y + 0.22 + 0.04 * x + 0.22 * (1 - stage.inner),
    wide = 0.8 + 0.2 * stage.outer,
    dx = x / (wide * (1 + (1 - spread) * 0.46 * v)),
    dy = v / (v < 0 ? 0.83 : 1.04),
    r = Math.sqrt(dx * dx + dy * dy);
  if (r > 0.95) return 0;
  const a = Math.atan2(dy, dx),
    vein = angleByte(a),
    edge = t.head.layers[t.head.layers.length - 1]!.edge,
    ripple =
      edge === "Ruffled" ||
      edge === "Undulate" ||
      edge === "Crisped" ||
      edge === "Fringed";
  // Near guard folds across the cup, higher on one flank than the other.
  const fold =
    y -
    0.28 +
    0.51 * (1 - spread) +
    0.53 * dx * dx -
    0.21 * dx +
    0.045 * Math.sin(8 * dx + phase);
  if (fold >= 0 && oval(dx, y - 0.04, 0.66, 0.63)) {
    const shade = 71 + 322 * fold + 51 * dx + 42 * dx * dx;
    return petal(t, x, y, r, Math.abs(dx), r + fold, grain, vein, shade, true);
  }
  if (r < 0.14 + 0.115 * stage.inner + 0.028 * Math.sin(3 * a + phase)) {
    const scroll = fract(
      (1.38 + 0.55 * (1 - stage.inner)) * Math.log(r + 0.033) -
        a / tau +
        0.09 * Math.sin(3 * a + phase + 7 * r) +
        phase,
    );
    const shade = scroll < 0.49 ? 242 : 208 - 254 * (scroll - 0.49);
    return petal(
      t,
      x,
      y,
      r,
      scroll,
      r + 0.16 * scroll,
      grain,
      vein,
      shade,
      true,
    );
  }
  // Each tier hides the roots of the next. Offset the seams and sweep
  // them sideways so the exposed lobes read as overlapping crescents.
  for (let i = 0; i < 3; i++) {
    const relax = stage.layer(i, 2);
    const size = (0.45 + 0.21 * i) * (0.72 + 0.28 * relax);
    if (r > size + 0.1) continue;
    const count = 4 + i,
      sector = ((a + phase + i * 1.43 - 1.12 * r) * count) / tau,
      k = Math.round(sector),
      s = 2 * (sector - k),
      jitter =
        dna01(t.dna, 701 + 10 * i + (((k % count) + count) % count)) - 0.5;
    let lip =
      size -
      (0.108 + 0.024 * i) * s * s +
      0.045 * s +
      (0.078 + 0.48 * relax * (1 - relax)) * jitter -
      0.026 * Math.cos(7 * s);
    if (ripple) lip += 0.022 * Math.sin(15 * s + 11 * jitter);
    if (r > lip) continue;
    const depth = lip - r;
    let shade = 76 + 37 * x + 44 * y + 480 * depth + 57 * s * s;
    if (depth > 0.165 || Math.abs(s) > 0.92) shade = 226 + 18 * s;
    return petal(t, x, y, r, Math.abs(s), lip, grain, vein, shade, true);
  }
  return 0;
}
function radial(
  t: PlantTraits,
  x: number,
  y: number,
  grain: number,
  rotation: number,
  stage: Anthesis,
) {
  const r = Math.sqrt(x * x + y * y);
  if (r > 1.1) return 0;
  const rays = t.head.form === "ray",
    a = Math.atan2(x, -y + 0.00001);
  const disc = stage.pollen;
  if (r < (rays ? 0.345 : 0.19) * disc)
    return center(t, x / disc, y / disc, r / disc, a, rays);
  const layers = t.head.layers,
    longest = layers[layers.length - 1]!.length;
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i]!,
      n = layer.count,
      profile = profiles[layer.shape];
    const relax = stage.layer(i, layers.length - 1);
    const size =
      (0.68 + 0.32 * relax) *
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
    const sector =
      ((a - rotation - layer.angle - sweep - (1 - relax) * f * 0.46) * n) / tau;
    const nearest = Math.floor(sector + 0.5);
    for (let j = 0; j < 2; j++) {
      let k = nearest;
      if (j !== 0) k += sector < nearest ? -1 : 1;
      const jitter = hash(t.dna ^ (128 + 128 * i + (((k % n) + n) % n))),
        jx = (jitter & 255) / 255 - 0.5,
        jy = ((jitter >>> 8) & 255) / 255 - 0.5,
        jz = ((jitter >>> 16) & 255) / 255 - 0.5;
      const s = 2 * Math.abs(sector - k + 0.105 * jy + 0.12 * jz * f * f),
        variation = 2 * jx;
      let edge = 1 + 0.057 * variation - profile.notch * Math.cos(s * 8);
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
        width = 0.92 - 0.43 * Math.abs(f - 0.7) + (1 - disc) * (1 - f);
      } else edge -= 0.2 * s * s;
      if (
        layer.edge === "Ruffled" ||
        layer.edge === "Undulate" ||
        layer.edge === "Crisped" ||
        layer.edge === "Fringed"
      ) {
        const freq = layer.edge === "Fringed" ? 33 : 16;
        const ripple = Math.sin(freq * s + variation * 3 + f * 7);
        edge += 0.076 * f * f * ripple;
        width += 0.095 * f * s * Math.sin(freq * f + variation + s * 4);
      }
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
function lateral(
  t: PlantTraits,
  x: number,
  y: number,
  grain: number,
  stage: Anthesis,
) {
  const u = Math.abs(x),
    { form, fusion } = t.head,
    fx = t.ambience.nectary * 255;
  let tone = 0;
  if (form === "orchid") {
    if (
      stage.pollen &&
      oval(u - 0.11, y + 0.14, 0.074 * stage.pollen, 0.115 * stage.pollen)
    )
      return ink(5, 5, 90, 64, fx);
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
      if (
        y < 0.53 * stage.pollen &&
        (u < 0.065 * stage.pollen ||
          Math.abs(y - 0.46 * u) < 0.064 * stage.pollen)
      )
        return ink(5, 5, 106, 64, fx);
      tone = 157 + 63 * y;
    } else if (
      oval(u, y + 0.46, 0.24, 0.56) ||
      oval(u + 0.69 * stage.middle * y, y + 0.38, 0.27, 0.42)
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
    if (u < 0.07 * stage.pollen && y > 0.45 && y < 0.45 + 0.51 * stage.pollen)
      return ink(5, 5, 147, 64, fx);
    if (f < 0 || u > width || f > 0.95 + 0.095 * Math.cos(11 * x)) return 0;
    tone = 95 + 62 * x + (f > 0.82 ? 107 : 21 * Math.cos(13 * x));
  }
  if (!tone) return 0;
  return petal(t, x, y, Math.hypot(x, y), u, 1.05, grain, 64, tone);
}
function tepalWhorl(
  t: PlantTraits,
  x: number,
  y: number,
  rotation: number,
  stage: Anthesis,
) {
  const r = Math.hypot(x, y),
    a = Math.atan2(x, -y),
    form = t.head.form;
  if (r > 1.11) return 0;
  let n = 6;
  if (form === "corona") {
    const trumpet = 0.22 + 0.78 * stage.inner,
      u = x / trumpet - 0.09,
      v = y / trumpet + 0.19,
      phi = Math.atan2(v, u),
      rim = Math.hypot(u, v * 1.28) + 0.027 * Math.cos(10 * phi);
    if (rim < 0.38) {
      if (rim > 0.31) return ink(4, 5, 50 + 52 * Math.sin(phi * 10) + 49 * v);
      if (rim < 0.12 * stage.pollen && Math.cos(phi * 6) > 0.15)
        return ink(5, 5, 45);
      return ink(4, 5, 242 - 315 * rim + 29 * Math.cos(10 * phi));
    }
    if (oval(x, y, 0.31 * trumpet, 0.36 * trumpet))
      return ink(4, 5, 156 + 72 * y + 39 * Math.cos(27 * x));
  } else if (form === "passion") {
    n = 10;
    const heart = stage.pollen ? r / stage.pollen : Infinity,
      style = ((a - rotation) * 3) / tau,
      dist = Math.abs(style - Math.round(style));
    if (heart < 0.14 || (heart < 0.33 && dist < 0.054))
      return ink(5, 0, 98 + 128 * r);
    if (Math.hypot(heart - 0.32, dist * 0.72) < 0.075) return ink(6, 3, 171);
    if (heart < 0.24 && Math.cos(a * 5) > 0.05) return ink(5, 5, 61);
    if (
      r < 0.71 * stage.middle + 0.046 * Math.cos(11 * a) &&
      Math.sin(a * 39 + 4 * r) > 0.02
    ) {
      const band = Math.cos(30 * r + Math.sin(9 * a));
      return ink(
        4,
        band > 0 ? 3 : 4,
        103 + 53 * band,
        angleByte(a - Math.PI / 2),
      );
    }
  } else n = 5;
  const sector = ((a - rotation) * n) / tau,
    k = Math.round(sector),
    jitter = hash(t.dna ^ (64 + (((k % n) + n) % n))),
    jx = (jitter & 255) / 255 - 0.5,
    jy = ((jitter >>> 8) & 255) / 255 - 0.5,
    seam = 2 * Math.abs(sector - k + 0.083 * jy);
  if (form === "spur") {
    const v = clamp((r - 0.36) / 0.71),
      d = Math.abs(fract(sector + 0.5 - 0.33 * v * v) - 0.5),
      w = 0.19 - 0.15 * v;
    if (r > 0.36 && d < w && r < 1.07)
      return ink(4, 2, 184 - (113 * d) / w + 47 * v, angleByte(a - 0.7));
    if (r < 0.17 * stage.pollen)
      return center(t, x, y, r / stage.pollen, a, false);
    if (r < 0.61 * (0.55 + 0.45 * stage.middle) - 0.24 * seam * seam)
      return ink(4, 4, 39 + 123 * seam);
    if (r < 0.92 - 0.78 * Math.abs(1 - seam))
      return ink(4, 2, 80 + 128 * Math.abs(1 - seam));
    return 0;
  }
  const edge = 1 + 0.1 * jx - 0.58 * seam ** 1.6;
  if (r > edge) return 0;
  return ink(
    4,
    2,
    64 +
      44 * y +
      62 * seam +
      23 * Math.sin(seam * 16) +
      (edge - r < 0.04 ? 57 : 0),
    angleByte(a - Math.PI / 2),
  );
}
function protea(x: number, y: number, grain: number, stage: Anthesis) {
  const cone = Math.hypot(x, (y + 0.21) * 1.08);
  if (cone < 0.56 * stage.pollen && y < 0.14 + 0.26 * x * x)
    return ink(5, 5, 46 + 122 * grain + 62 * cone + 41 * y);
  for (let row = 0; row < 3; row++) {
    const relax = stage.layer(row, 2),
      spread = (0.62 + 0.18 * row) * (0.67 + 0.33 * relax),
      u = x / spread;
    if (Math.abs(u) > 1) continue;
    const v = (0.72 - 0.17 * row - y - 0.39 * u * u) / (0.91 + 0.16 * row);
    const sector = u * (1 - 0.25 * v) * 3.6 + 0.5 * row,
      d = Math.abs(sector - Math.round(sector));
    if (v >= 0 && v <= 1 && d < 0.67 * (1 - v * v))
      return ink(
        4,
        2,
        147 - 92 * v + 105 * d + 22 * Math.cos(sector * 13) + 18 * row,
        angleByte(-Math.PI / 2 + u * 0.66),
      );
  }
  return 0;
}
function bird(x: number, y: number) {
  const keel = y + 0.19 * x - 0.09;
  if (
    x > -0.55 &&
    x < 1.15 &&
    Math.abs(keel) < 0.19 * (1 - ((x - 0.3) / 0.85) ** 2)
  )
    return ink(3, 0, 138 + 386 * keel, 244);
  if (x > -0.18 && x < 1.06 && Math.abs(y + 0.27 + 0.23 * x) < 0.13 * (1 - x))
    return ink(4, 3, 147 + 71 * Math.sin(y * 25));
  for (let i = 0; i < 5; i++) {
    const u = (0.09 - y) / (1.13 - 0.14 * i),
      d = x + 0.17 - u * (i * 0.33 - 0.39) - u * u * 0.12;
    if (u >= 0 && u < 1 && Math.abs(d) < 0.43 * u * (1 - u) + 0.038 * (1 - u))
      return ink(4, 2, 89 + 462 * d + 18 * i, angleByte(-1.96 + i * 0.33));
  }
  return 0;
}
function pendant(x: number, y: number, foxglove: boolean, grain: number) {
  if (foxglove) {
    const v = y / 1.89,
      u = x - v * (1.22 - 0.54 * v),
      width = 0.21 + 0.49 * v;
    if (v < 0 || v > 0.96 + 0.06 * Math.cos(12 * u) || Math.abs(u) > width)
      return 0;
    if (oval(u, v - 0.79, 0.54, 0.21)) {
      if (grain < 0.24) return ink(6, 2, 246);
      return ink(4, 4, 89 + 83 * u + 48 * Math.cos(14 * v));
    }
    return ink(
      4,
      2,
      122 + 132 * u + 24 * Math.cos(16 * u) + (v > 0.9 ? 43 : 0),
    );
  }
  const u = Math.abs(x),
    v = y - 0.57;
  if (oval(x, v - 0.65, 0.14, 0.52)) return ink(4, 4, 48 + 193 * u);
  if (
    oval(u - 0.33, v, 0.41, 0.49) ||
    (u < 0.74 - 0.92 * v && v >= 0 && v < 0.78)
  ) {
    const seam = u - 0.24 * Math.sin(v * 3);
    if (v > 0.23 && seam < -0.05) return 0;
    return ink(4, 2, 65 + 112 * u + 78 * v + (Math.abs(seam) < 0.06 ? 67 : 0));
  }
  return 0;
}
// Project five bowed blades onto the face of the bud. Each has its own
// hinge delay and azimuth; in the local blade frame h runs from base to tip.
function calyx(open: number) {
  const reach = 1 - smooth(0.54, 0.73, open);
  const blades = [0.08, -0.54, 0.61, -1, 1].map((side, i) => {
    const peel = smooth(0.16 + (4 - i) * 0.02, 0.55, open) ** 1.3,
      angle = peel * ((115 * Math.PI) / 180),
      length = (1.56 - 0.13 * Math.abs(side) - 0.69 * peel) * reach,
      dx = side * Math.sin(angle) * length,
      dy = -Math.cos(angle) * length,
      inv = 1 / (dx * dx + dy * dy);
    return {
      side,
      dx,
      dy,
      inv,
      normal: Math.sqrt(inv),
      peel,
      vein: angleByte(Math.atan2(dy, dx)),
    };
  });
  return (x: number, y: number) => {
    for (const b of blades) {
      const h = (x * b.dx + (y - 0.72) * b.dy) * b.inv;
      if (h <= 0 || h >= 1) continue;
      const bow = 4 * h * (1 - h),
        d =
          ((y - 0.72) * b.dx - x * b.dy) * b.normal -
          b.side * bow * (0.22 - 0.12 * b.peel) * reach,
        w =
          (0.1 + 0.22 * Math.sqrt(h)) *
          (1 - h) *
          (1.45 - 0.46 * b.peel) *
          reach;
      if (Math.abs(d) > w) continue;
      const rib = d / w;
      return ink(
        3,
        0,
        138 +
          55 * rib +
          44 * x -
          49 * h +
          (Math.abs(rib) > 0.86 ? 60 : 0) -
          (Math.abs(rib) < 0.1 ? 60 : 0),
        b.vein,
      );
    }
    return 0;
  };
}

export function flower(
  r: Raster,
  t: PlantTraits,
  pose: Pose,
  x: number,
  y: number,
  radius: number,
  dir = 1,
  opening = pose.bloom,
  angle = 0,
) {
  const { form } = t.head,
    pendulous =
      form === "foxglove" || form === "bleeding_heart" || form === "fuchsia",
    crown = 0.9 + 0.2 * dna01(t.dna, 5),
    size = radius * crown,
    squash = Math.cos(t.head.tilt),
    stage = anthesis(opening),
    rotation = angle + dna01(t.dna, 8) * 0.54 + stage.twist;
  // The fused trumpet's stem attachment uses this same length in inflorescence.
  const rad =
      size *
      (form === "fused"
        ? 0.51 + 0.49 * stage.open
        : 0.54 + 0.46 * smooth(0, 1, stage.open)),
    width = rad * stage.flare;
  if (rad <= 0) return;
  const height = pendulous ? 2.05 : 1.22,
    exotic = exoticSampler(t, stage, rotation),
    sepals = stage.open < 0.73 ? calyx(stage.open) : undefined,
    folded = 1 - stage.middle,
    wrap = 1 - smooth(0.14, 0.46, stage.open),
    cone = form === "ray" ? 1 - smooth(0.32, 0.87, stage.open) : 0,
    hip = (1 - smooth(0.51, 0.73, stage.open)) * smooth(0.28, 0.43, stage.open),
    dew = t.ambience.nectary > 0.25 || t.ambience.glow > 0.2;
  if (
    (t.stage === "SeedHead" || form === "dandelion") &&
    r.plate.ramps === t.ramps
  ) {
    r.plate.ramps = t.ramps.slice();
    r.plate.ramps.set(silk, 16);
  }
  r.box(x, y, rad * 1.4, rad * height, (dx, dy, qx, qy) => {
    const bx = (dx * dir) / rad,
      by = dy / (rad * squash),
      budY = pendulous ? 0.72 - by : by;
    if (sepals) {
      const green = sepals(bx, budY);
      if (green) return green;
    }
    // Lift the furled crown above its receptacle and pinch the apex.
    const v = pendulous
        ? by / (1 - 0.25 * wrap)
        : (by + 0.21 * folded - 0.15 * cone) / (1 - 0.19 * folded),
      u =
        ((dx * dir) / width - stage.twist * 0.13 * v) /
        (1 - folded * 0.46 * clamp(-v) - cone * 0.67 * clamp(v + 0.18)),
      grain = grainAt(qx, qy, t.dna);
    let mark = exotic
      ? exotic(u, v, grain)
      : classic(t, u, v, grain, rotation, stage);
    if (!mark && hip && oval(bx, budY - 0.49, 0.23 * hip, 0.33))
      return ink(3, 0, 137 + 210 * bx + 42 * budY);
    if (wrap && !pendulous) {
      // The overlapping inner folds fill the gaps between still-upright petals.
      const h = (0.72 - by) / 1.74,
        w = 0.27 * Math.sqrt(Math.max(0, 4 * h * (1 - h))) * wrap;
      if (Math.abs(bx) < w) {
        const seam = fract((1.6 * bx) / w + 2.2 * h);
        mark = ink(4, 2, 86 + 132 * seam + 36 * h, 188);
      }
    }
    if (stage.open < 1 && ((mark >>> 12) & 15) === 4) {
      const fresh = 48 * (1 - stage.inner) * clamp(v + 0.66);
      mark = (mark & ~255) | Math.max(0, (mark & 255) - fresh);
    }
    return finish(mark, grain, dew);
  });
}
function finish(mark: number, grain: number, dew: boolean) {
  if (dew && grain < 0.014 && ((mark >>> 12) & 15) === 4)
    return ((mark & 0x00ffff00) | 0xff000008) >>> 0;
  return mark;
}
function classic(
  t: PlantTraits,
  u: number,
  v: number,
  grain: number,
  rotation: number,
  stage: Anthesis,
) {
  const { form } = t.head;
  switch (form) {
    case "rose":
      return rose(t, u, v, stage, rotation, grain);
    case "whorl":
    case "ray":
      return radial(
        t,
        u,
        v - t.head.droop * u * u * 0.18,
        grain,
        rotation,
        stage,
      );
    case "corona":
    case "spur":
    case "passion":
      return tepalWhorl(t, u, v, rotation, stage);
    case "protea":
      return protea(u, v, grain, stage);
    case "bird":
      return bird(u, v);
    case "foxglove":
    case "bleeding_heart":
      return pendant(u, v, form === "foxglove", grain);
    default:
      return lateral(t, u, v, grain, stage);
  }
}
