import { angleByte, dna01, ink, oval, tau } from "./raster.ts";
import type { Anthesis } from "./ontogeny.ts";
import type { PlantTraits } from "./traits.ts";

function tulip(x: number, y: number, stage: Anthesis) {
  if (y < -1.06 || y > 0.88) return 0;
  const f = (0.88 - y) / 1.94;
  for (let i = 0; i < 6; i++) {
    if (
      i === 3 &&
      stage.pollen &&
      oval(x, y + 0.45, 0.24 * stage.pollen, 0.17 * stage.pollen)
    ) {
      if (
        Math.abs(x) < 0.045 * stage.pollen ||
        Math.abs(Math.abs(x) - 0.13 * stage.pollen) < 0.032 * stage.pollen
      )
        return ink(5, 5, 76 + 84 * x);
      return ink(6, 6, 228);
    }
    const side = ((i + 1) % 3) - 1,
      rear = i >= 3,
      open = rear ? stage.layer(Math.abs(side), 2) : stage.outer,
      spread = 0.18 + open * 0.39,
      length = rear
        ? 1 - 0.09 * Math.abs(side)
        : 0.94 - open * (0.27 - 0.16 * Math.abs(side)),
      h = f / length;
    if (h > 1) continue;
    const axis =
        side * spread * h * (1.5 - 0.46 * h) + 0.07 * Math.sin(4 * h + i),
      width =
        (0.33 + 0.13 * open) * Math.sqrt(4 * h * (1 - h)) * (1.2 - 0.46 * h),
      d = x - axis;
    if (Math.abs(d) >= width) continue;
    const seam = Math.abs(d) / width;
    let tone = 102 + 72 * x + 71 * y + 66 * seam + (rear ? 44 : 0);
    if (Math.abs(d) < 0.022) tone -= 58;
    if (width - Math.abs(d) < 0.038 && h > 0.38) tone = 24;
    return ink(4, h < 0.2 ? 3 : 2, tone, angleByte(-1.57 + side * 0.45));
  }
  return 0;
}

function spathe(x: number, y: number, grain: number, pollen: number) {
  const f = (0.97 - y) / 1.99;
  if (f < 0 || f > 1) return 0;
  const axis = 0.44 * f * f * f - 0.06,
    d = x - axis,
    w = 0.7 * Math.sin(Math.PI * f) * (0.52 + f),
    lip = y - 0.12 + 0.67 * x + 0.48 * x * x;
  if (
    pollen &&
    lip < 0 &&
    oval(x + 0.09 - 0.12 * y, y + 0.36 * pollen, 0.105 * pollen, 0.51 * pollen)
  )
    return ink(5, 5, 98 + 450 * (x + 0.09 - 0.12 * y) + 106 * (grain - 0.5));
  if (Math.abs(d) > w) return 0;
  if (lip >= 0)
    return ink(
      4,
      2,
      lip < 0.054 ? 21 : 115 + 76 * d + 75 * Math.cos(8 * d + 3 * y),
      99,
    );
  const rim = w - Math.abs(d);
  return ink(
    4,
    2,
    rim < 0.045 ? 32 : 209 + 134 * y - 78 * d + 30 * Math.sin(10 * d - 5 * y),
    53,
  );
}

function lily(
  x: number,
  y: number,
  rotation: number,
  grain: number,
  stage: Anthesis,
) {
  const r = Math.sqrt(x * x + y * y);
  if (r > 1.11) return 0;
  const axis = Math.atan2(x, -y) - rotation;
  // Bend the filaments independently of the tepals and finish each with a crossbar.
  if (r < 0.69 * stage.pollen) {
    const length = r / stage.pollen,
      a = axis - 0.58 * length,
      k = Math.round((a * 6) / tau),
      tip = 0.49 + 0.08 * (k % 2 === 0 ? 1 : -1),
      d = (a - (k * tau) / 6) * length;
    if (oval(d, length - tip, 0.108, 0.045)) return ink(5, 5, 119 + 780 * d);
    if (length < tip && Math.abs(d) < 0.019) return ink(5, 5, 34);
  }
  for (let i = 0; i < 2; i++) {
    const relax = i ? stage.middle : stage.outer,
      h = r / ((1.09 - 0.12 * i) * (0.69 + 0.31 * relax)),
      sector =
        ((axis - (0.32 + 0.53 * (1 - relax)) * h * h) * 3) / tau + i * 0.5,
      d = ((sector - Math.round(sector)) * r * tau) / 3,
      width = (0.26 + 0.04 * i) * (1 - h) * (0.56 + 2.45 * h);
    if (Math.abs(d) > width) continue;
    if (r < 0.6 && grain < 0.15) return ink(4, 4, 204);
    let tone =
      79 + 56 * y + (89 * Math.abs(d)) / Math.max(width, 0.001) + i * 32;
    if (Math.abs(d) < 0.025) tone = 19;
    else if (h > 0.78) tone += 61;
    return ink(4, r < 0.36 ? 3 : 2, tone, angleByte(axis + rotation - 1.57));
  }
  return 0;
}

function hibiscus(x: number, y: number, rotation: number, stage: Anthesis) {
  const h = stage.pollen ? -y / stage.pollen : -1,
    d = x / (stage.pollen || 1) - h * (0.29 + 0.29 * h);
  if (h > 0.49 && h < 0.9 && Math.abs(d) < 0.2) {
    const row = Math.round((h - 0.57) * 13),
      u = d - 0.038 * Math.sin(row * 4);
    if (oval(Math.abs(u) - 0.081, h - 0.57 - row / 13, 0.058, 0.044))
      return ink(5, 5, 52 + 70 * u + 18 * row);
  }
  if (h >= 0 && h < 0.84 && Math.abs(d) < 0.048)
    return ink(5, 2, 85 + 1040 * d);
  const r = Math.sqrt(x * x + y * y);
  if (r > 1.1) return 0;
  const a = Math.atan2(y, x) - rotation,
    sector = ((a - (0.62 + 0.4 * (1 - stage.outer)) * r) * 5) / tau,
    s = 2 * (sector - Math.round(sector)),
    margin = 1 - 0.21 * s * s + 0.051 * Math.sin(19 * s + 4 * a);
  if (r > margin) return 0;
  if (r < 0.33 * stage.inner + 0.043 * Math.sin(5 * a))
    return ink(4, 3, 244 - 166 * r);
  const pleat = Math.cos(21 * s + 1.7 * r);
  return ink(
    4,
    2,
    96 + 41 * y + 54 * s + 33 * pleat + (margin - r < 0.04 ? -58 : 0),
    angleByte(a + rotation),
  );
}

// Spatial bins keep the number of candidate florets independent of dome density.
function domeLayout(count: number, spacing: number) {
  const bins = Array.from({ length: 12 * 12 }, () => new Array<number>());
  const centers = new Float32Array(4 * count);
  for (let i = 0; i < count; i++) {
    const radius = spacing * Math.sqrt(i),
      a = i * 2.399963,
      c = Math.cos(a),
      s = Math.sin(a),
      x = radius * c,
      y = radius * s;
    centers.set([x, y, c, s], 4 * i);
    for (
      let j = Math.floor(6 + 5 * (y - 0.24));
      j <= Math.floor(6 + 5 * (y + 0.24));
      j++
    )
      for (
        let k = Math.floor(6 + 5 * (x - 0.24));
        k <= Math.floor(6 + 5 * (x + 0.24));
        k++
      )
        bins[12 * j + k]!.push(4 * i);
  }
  return { bins, centers };
}
const umbel = domeLayout(34, 0.146),
  pom = domeLayout(44, 0.125);
function dome(x: number, y: number, allium: boolean, stage: Anthesis) {
  const r2 = x * x + y * y;
  if (r2 > 1.14) return 0;
  const { centers, bins } = allium ? umbel : pom,
    bin = bins[Math.floor(6 + 5 * x) + 12 * Math.floor(6 + 5 * y)]!;
  for (let j = 0; j < bin.length; j++) {
    const k = bin[j]!,
      dx = x - centers[k]!,
      dy = y - centers[k + 1]!,
      c = centers[k + 2]!,
      s = centers[k + 3]!,
      along = dx * c + dy * s,
      across = dy * c - dx * s,
      light = 107 + 55 * x + 80 * y + 28 * r2;
    if (allium) {
      const d2 = dx * dx + dy * dy;
      if (d2 > 0.034) continue;
      if (d2 < 0.0016 * stage.pollen * stage.pollen)
        return ink(5, 5, 64 + 80 * y);
      const arm = (Math.atan2(across, along) * 5) / tau,
        span = 0.18 - 0.23 * Math.abs(arm - Math.round(arm));
      if (d2 < span * span)
        return ink(4, k % 12 === 0 ? 3 : 2, light + 49 - 2900 * d2);
    } else {
      const relax = stage.layer(Number(k >= 24) + Number(k >= 92), 2),
        scale = 0.54 + 0.46 * relax,
        v = along / (0.206 * scale),
        u = across / (0.141 * scale),
        curl = v * v + u * u * (1 + 0.33 * v);
      if (curl > 1) continue;
      const rim = curl > 0.65 && v > -0.65;
      return ink(
        4,
        k < 24 ? 3 : 2,
        rim ? 24 + 32 * y : light + 81 * v - 53 * u * u + 41,
        angleByte(Math.atan2(s, c)),
      );
    }
  }
  if (allium) {
    const spoke = (Math.atan2(y, x) * 29) / tau;
    if (r2 < 0.69 && Math.abs(spoke - Math.round(spoke)) < 0.099)
      return ink(3, 0, 172);
  } else if (r2 < 0.56) return ink(4, 3, 234);
  return 0;
}

function fuchsia(x: number, y: number, checkered: boolean, stage: Anthesis) {
  const { open, pollen } = stage;
  const u = Math.abs(x);
  if (y < 0 || y > 2) return 0;
  if (oval(x, y - 0.13, 0.115, 0.15)) return ink(3, 0, 104 + 352 * x);
  const sweep = u / (0.45 + 0.43 * open);
  if (sweep < 1) {
    const back = y - 0.24 - 1.14 * sweep + 1.24 * sweep * sweep;
    if (Math.abs(back) < 0.18 * (1 - sweep))
      return ink(4, 2, 109 + 381 * back + 44 * x);
    const front = y - 0.29 - 2.1 * sweep + 2.32 * sweep * sweep;
    if (sweep < 0.72 && Math.abs(front) < 0.21 * (1 - sweep / 0.72))
      return ink(4, 2, 76 + 389 * front + 39 * x);
  }
  if (y < 0.24) return 0;
  const width = 0.14 + (0.23 + 0.16 * open) * y,
    pleat = Math.cos((x * 8) / width);
  if (u < width && y < 1.29 + 0.084 * pleat) {
    const tile = Math.floor(x * 6 + y * 6) + Math.floor(x * 6 - y * 6);
    return ink(
      4,
      checkered && tile % 2 !== 0 ? 4 : 3,
      127 + 67 * x + 46 * pleat + 58 * (1 - y),
    );
  }
  if (!pollen || y < 1 || u > 0.44) return 0;
  const k = Math.round(x / (0.082 * y)),
    d = x - k * 0.082 * y,
    tip = 1.1 + pollen * (0.82 - 0.093 * Math.abs(k) + 0.045 * k);
  if (Math.abs(k) > 2) return 0;
  if (oval(d, y - tip, 0.044 * pollen, 0.071 * pollen))
    return ink(5, 5, 79 + 560 * d);
  if (y < tip && Math.abs(d) < 0.02 * pollen) return ink(5, 2, 66);
  return 0;
}

function slipper(x: number, y: number, grain: number) {
  const u = Math.abs(x);
  if (oval(x, y - 0.12, 0.34, 0.146)) {
    if (oval(x, y - 0.12, 0.29, 0.09)) return ink(6, 6, 229);
    return ink(4, 3, 28);
  }
  if (oval(x, y - 0.42, 0.45, 0.51)) {
    const gleam = oval(x + 0.21, y - 0.38, 0.082, 0.12);
    return ink(4, 3, gleam ? 24 : 68 + 89 * x + 139 * y + 87 * x * x);
  }
  if (oval(x, y + 0.52, 0.47, 0.55)) {
    const stripe = Math.sin((33 * x) / (1.1 - 0.45 * y));
    return ink(4, stripe > 0.68 ? 4 : 2, 117 + 74 * y + 41 * stripe);
  }
  if (u < 0.18 || u > 1.06) return 0;
  const fold = Math.sin(12 * u + 0.5 * x),
    d = y + 0.23 - 0.95 * u ** 4 + 0.07 * fold;
  if (Math.abs(d) < (0.135 + 0.054 * fold) * (1.21 - u * u * 0.48))
    return ink(4, grain < 0.16 ? 4 : 2, 139 + 76 * fold + 261 * d);
  return 0;
}

function banksia(x: number, y: number, grain: number) {
  const u = Math.abs(x);
  if (u > 0.64 || Math.abs(y) > 1.1) return 0;
  const row = (y + 0.38 * u + 0.09 * Math.sin(9 * u) + 0.021 * x) * 24,
    k = Math.round(row),
    d = row - k,
    length = 0.38 + 0.23 * dna01(213, k);
  if (Math.abs(k) < 22 && u < length * (1 - 0.33 * (k / 22) ** 4)) {
    const hook = d + 0.36 * Math.sin(14 * u + 0.46 * k);
    if (Math.abs(hook) < 0.33 || u < 0.32)
      return ink(
        4,
        y + grain * 0.29 < 0.36 ? 2 : 3,
        113 + 72 * y + 73 * x + 123 * hook - 69 * u,
      );
  }
  if (oval(x, y, 0.32, 1.02)) return ink(6, 6, 215 + 33 * grain);
  return 0;
}

function heliconia(x: number, y: number, open: number) {
  for (let i = 0; i < 7; i++) {
    const dir = i % 2 === 0 ? 1 : -1,
      v = 0.94 - i * 0.25 - y,
      f = (x * dir + 0.14) / (1.04 - 0.079 * i),
      lift = 0.19 * f + 0.38 * f * f + (1 - open) * 0.21 * f;
    if (f < 0 || f > 1) continue;
    const depth = lift + 1.32 * f * (1 - f) - v;
    if (depth < 0 || v < lift) continue;
    if (depth < 0.054) return ink(3, f < 0.72 ? 5 : 0, 47);
    return ink(3, 2, 65 + 476 * depth + 34 * x);
  }
  if (Math.abs(x) < 0.056 && y > -0.66 && y < 0.96)
    return ink(3, 0, 121 + 740 * x);
  return 0;
}

function clock(x: number, y: number, rotation: number, grain: number) {
  const r = Math.sqrt(x * x + y * y);
  if (r < 0.138) return ink(6, 6, 182 + 68 * grain);
  if (r > 1.02) {
    if (x < 0.42 || y > 0) return 0;
    for (let i = 0; i < 3; i++) {
      const dx = x - 0.63 - i * 0.32,
        dy = y + 1.05 - 0.23 * i;
      if (
        oval(dx, dy, 0.078, 0.032) ||
        (dy > 0 && dy < 0.16 && Math.abs(dx + dy * 0.48) < 0.018)
      )
        return ink(4, 4, 28);
    }
    return 0;
  }
  const ray = ((Math.atan2(y, x) - rotation) * 43) / tau,
    k = Math.round(ray),
    d = (ray - k) * r,
    tip = 0.89 + 0.087 * Math.sin((13 * k * tau) / 43),
    h = r - tip;
  if (
    oval(d, h, 0.29, 0.04) ||
    (h < 0 && h > -0.104 && Math.abs(Math.abs(d) + 3 * h) < 0.09)
  )
    return ink(4, 4, 13);
  if (h < 0 && Math.abs(d) < 0.121 && grain < 0.83)
    return ink(4, 4, 34 + 66 * grain);
  return 0;
}

export function exoticSampler(
  t: PlantTraits,
  stage: Anthesis,
  rotation: number,
) {
  const { open } = stage;
  switch (t.stage === "SeedHead" ? "dandelion" : t.head.form) {
    case "tulip":
      return (x: number, y: number) => tulip(x, y, stage);
    case "spathe":
      return (x: number, y: number, g: number) => spathe(x, y, g, stage.pollen);
    case "lily":
      return (x: number, y: number, g: number) =>
        lily(x, y, rotation, g, stage);
    case "hibiscus":
      return (x: number, y: number) => hibiscus(x, y, rotation, stage);
    case "pompon":
    case "allium": {
      const allium = t.head.form === "allium",
        c = Math.cos(rotation),
        s = Math.sin(rotation);
      return (x: number, y: number) =>
        dome(c * x + s * y, c * y - s * x, allium, stage);
    }
    case "fuchsia": {
      const checked =
        t.pattern.kind === 8 || /fritillar|checkered/i.test(t.genus);
      return (x: number, y: number) => fuchsia(x, y, checked, stage);
    }
    case "slipper":
      return slipper;
    case "banksia":
      return banksia;
    case "heliconia":
      return (x: number, y: number) => heliconia(x, y, open);
    case "dandelion":
      return (x: number, y: number, g: number) => clock(x, y, rotation, g);
  }
}
