import {
  containerForCount,
  type AdornmentSpec,
} from "../spacetime/arrangements.ts";
import { inkRamp, type RGB } from "./inks.ts";
import { Raster, ink, fract, oval, clamp, smooth } from "./raster.ts";

function dye(c: RGB) {
  const k = Math.max(c.r, c.g, c.b) <= 1 ? 255 : 1;
  return inkRamp({
    r: Math.round(c.r * k),
    g: Math.round(c.g * k),
    b: Math.round(c.b * k),
  });
}
function dimensions(type: string, base: string, count: number) {
  type Range = [number, number];
  function grow(
    tier: number,
    [start, end]: Range,
    width: Range,
    mouth: Range,
    height: Range,
    foot: Range = [0, 0],
    reach: Range = [0, 0],
  ) {
    const t = clamp((count - start) / (end - start));
    const atCount = ([lo, hi]: Range) => lo + (hi - lo) * t;
    return {
      tier,
      width: atCount(width),
      mouth: atCount(mouth),
      height: atCount(height),
      foot: atCount(foot),
      reach: atCount(reach),
    };
  }
  if (type === "tie") return grow(0, [2, 3], [7, 8], [5, 5.5], [12, 13]);
  if (type === "wrap") return grow(0, [4, 6], [20, 23], [20, 23], [31, 34]);
  if (type === "basket") return grow(1, [7, 9], [26, 29], [26, 29], [24, 27]);
  if (type === "vase") return grow(2, [10, 14], [31, 35], [29, 31], [42, 48]);
  if (base === "plinth")
    return grow(4, [24, 40], [47, 52], [46, 50], [46, 54], [22, 26], [11, 13]);
  return grow(3, [15, 23], [37, 44], [33, 40], [44, 50], [16, 18], [9, 10]);
}

function silhouette(type: string, tier: number, rim: number) {
  if (type === "tie") return (f: number) => 0.62 + 0.35 * f;
  if (type === "wrap") return (f: number) => 1 - 0.77 * f;
  if (type === "basket") return (f: number) => 1 - 0.23 * f;
  function turned(
    neck: number,
    narrow: number,
    belly: number,
    stem: number,
    waist: number,
    end: number,
  ) {
    return (f: number) => {
      if (f < neck) return rim + (narrow - rim) * smooth(0, neck, f);
      if (f < belly) return narrow + (1 - narrow) * smooth(neck, belly, f);
      if (f < stem) return 1 + (waist - 1) * smooth(belly, stem, f);
      return waist + (end - waist) * smooth(stem, 1, f);
    };
  }
  if (tier === 2) return turned(0.22, 0.58, 0.55, 0.93, 0.5, 0.56);
  if (tier === 3) return turned(0.24, 0.7, 0.5, 0.88, 0.3, 0.48);
  return turned(0.18, 0.86, 0.4, 0.84, 0.22, 0.5);
}

export function vesselLayout(
  adornment: AdornmentSpec | null | undefined,
  count: number,
  depthScale: number,
) {
  const rung = containerForCount(count);
  const type = rung?.container ?? adornment?.container.type ?? "tie";
  const base = rung?.base ?? adornment?.base?.type ?? "none";
  const color = adornment?.container.color ?? { r: 112, g: 129, b: 171 };
  const accent = adornment?.accent ?? {
    type: "twine",
    color: { r: 227, g: 176, b: 100 },
  };
  const dims = dimensions(type, base, count);
  const { width, mouth, height, tier } = dims;
  let material = adornment?.container.material ?? "ceramic";
  if (tier >= 2 && ["kraft", "tissue", "silk", "wicker"].includes(material))
    material = "ceramic";
  const profile = silhouette(type, tier, mouth / width);
  const foot = base === "saucer" ? 4 : dims.foot;
  const top = -height - foot;
  const tie = type === "tie";
  const ry = tie ? 3 : 3 + 0.1 * mouth;
  const lipDrop = (x: number) =>
    tie ? 0 : ry * Math.sqrt(Math.max(0, 1 - (x / mouth) ** 2));
  let baseHalf = width * profile(1);
  if (base === "pedestal") baseHalf = width * 0.72;
  else if (base === "plinth") baseHalf = width * 0.86;
  else if (base === "saucer") baseHalf = width + 3;
  return {
    ...dims,
    type,
    material,
    color,
    accent,
    base,
    tie,
    basket: type === "basket",
    wrap: type === "wrap",
    urn: type === "urn",
    foot,
    top,
    ry,
    lipH: tier >= 2 ? 5 : 3,
    lipDrop,
    profile,
    baseHalf,
    mouthY: Math.round(top * depthScale),
  };
}

type Layout = ReturnType<typeof vesselLayout>;

function drawBase(front: Raster, { base, foot, baseHalf }: Layout) {
  if (!foot) return;
  front.box(0, 0, baseHalf, foot, (x, y) => {
    const h = -y,
      u = Math.abs(x);
    if (h < 0) return 0;
    function course(bottom: number, top: number, ratio: number, tone: number) {
      if (u > ratio * baseHalf) return 0;
      if (h > top - 1) return ink(6, 5, 30);
      if (h < bottom + 1) return ink(6, 5, 225);
      return ink(6, 5, tone);
    }
    if (base === "plinth") {
      if (h < 4) return course(0, 4, 1, 142);
      if (h < 7) return course(4, 7, 0.92, 112);
      if (h >= foot - 5) return course(foot - 5, foot, 0.94, 92);
      const edge = 0.8 * baseHalf - u;
      if (edge < 0) return 0;
      const bevel = Math.min(edge - 3, h - 9, foot - 7 - h);
      if (bevel < 0) return course(7, foot - 5, 0.8, 108);
      if (bevel < 1.5)
        return ink(6, 5, h < 10.5 || (x > 0 && edge < 4.5) ? 36 : 210);
      return ink(6, 5, 150);
    }
    const tone = 76 + 83 * (x / baseHalf + 0.24) ** 2;
    if (base === "saucer") return course(0, foot, 1, tone);
    if (h < 4) return course(0, 4, 1, tone);
    if (h >= foot - 4) return course(foot - 4, foot, 0.9, tone);
    const flute = 7 * Math.PI * (1 + x / (baseHalf * 0.62));
    return course(4, foot - 4, 0.62, tone + 38 + 55 * Math.sin(flute));
  });
}

function drawHandles(
  front: Raster,
  { width, reach, tier, height, top, mouth }: Layout,
) {
  const grand = tier === 4,
    q = grand ? 2.4 : 1.8,
    X = width + reach - q,
    r = grand ? 5 : 4;
  const eye = X - r,
    lower = width * 0.85;
  for (const side of [-1, 1]) {
    let px = eye,
      py = 3;
    function curve(
      ax: number,
      ay: number,
      bx: number,
      by: number,
      cx: number,
      cy: number,
    ) {
      const startX = px,
        startY = py;
      for (let i = 1; i <= 20; i++) {
        const t = i / 20,
          s = 1 - t;
        const endX =
          s ** 3 * startX +
          3 * s * s * t * ax +
          3 * s * t * t * bx +
          t ** 3 * cx;
        const endY =
          s ** 3 * startY +
          3 * s * s * t * ay +
          3 * s * t * t * by +
          t ** 3 * cy;
        const vx = endX - px,
          vy = endY - py;
        front.box(
          side * (px + vx / 2),
          top + py + vy / 2,
          Math.abs(vx / 2) + q,
          Math.abs(vy / 2) + q,
          (x, y) => {
            const u = x * side,
              tangent = clamp(
                (u * vx + y * vy) / (vx * vx + vy * vy),
                -0.5,
                0.5,
              );
            const dx = u - vx * tangent,
              dy = y - vy * tangent;
            return dx * dx + dy * dy <= q * q
              ? ink(6, 7, 105 + (90 * (dx * side + dy)) / q)
              : 0;
          },
        );
        px = endX;
        py = endY;
      }
    }
    curve(eye - 5, -5, X, -5, X, 7);
    curve(X, 0.4 * height, lower - 7, 0.42 * height, lower, 0.68 * height);
    px = eye;
    py = 3;
    curve(eye, 10, mouth, 8, mouth - 5, 2);
    function volute(x: number, y: number, radius: number) {
      front.box(side * x, top + y, radius, radius, (dx, dy) => {
        const d = Math.hypot(dx, dy);
        if (d > radius) return 0;
        if (d < 1.2) return ink(6, 7, 18);
        if (Math.abs(d - 0.55 * radius) < 0.7) return ink(6, 7, 225);
        return ink(6, 7, 105 + (85 * (dx + dy)) / radius);
      });
    }
    volute(eye, 3, r);
    if (grand) volute(lower, height * 0.68, 4);
  }
}
function drawRelief(
  front: Raster,
  { mouth, top, ry, lipDrop, lipH, width, height, profile, tier }: Layout,
) {
  front.box(0, top, mouth, ry + lipH + 3, (x, y) => {
    const dx = x - 4 * Math.round(x / 4),
      dy = y - lipDrop(x) - lipH - 1.3;
    if (
      Math.abs(x) > width * profile(y / height) ||
      dx * dx + dy * dy > 1.3 ** 2
    )
      return 0;
    return ink(6, 6, 106 + 80 * (dx + dy));
  });
  if (tier !== 4) return;
  const center = top + 0.3 * height;
  front.box(0, center, width, 4.5, (x, y) => {
    const u = Math.abs(x);
    if (u < 9 || u > width * profile(0.3 + y / height)) return 0;
    const dx = ((u - 9) % 7) - 3.5,
      dy = Math.abs(y) - 2;
    if (!oval(dx, dy - 0.42 * dx, 3.5, 1.65)) return 0;
    return ink(6, 6, 115 + 85 * (dy - 0.42 * dx));
  });
  front.box(0, center, 7, 7, (x, y) => {
    const d = Math.hypot(x, y);
    if (d > 7) return 0;
    if (d >= 5.5) return ink(6, 6, 30);
    return ink(6, 6, 120 + 70 * Math.cos(6 * Math.atan2(y, x)));
  });
}

function drawAccent(
  front: Raster,
  { accent, tier, wrap, tie, basket, width, profile, height, top }: Layout,
) {
  if (accent.type === "none" || tier === 4) return;
  let position = 0.25;
  if (accent.type === "trim") position = 0.09;
  else if (wrap) position = 0.64;
  else if (tie) position = 0.5;
  const bandY = top + height * position;
  let ratio = profile(position);
  if (basket) ratio = 1;
  else if (wrap) ratio = 0.55;
  else if (tie) ratio = 0.9;
  const span = width * ratio;
  const bow = accent.type === "bow" || accent.type === "ribbon",
    scale = clamp(width / 20, 1, 1.8);
  front.box(0, bandY, Math.max(span, 12 * scale), 18 * scale, (x, y) => {
    if (y + bandY > 0) return 0;
    const u = Math.abs(x) / scale,
      d = y - 1.4 * Math.cos(x / span),
      v = d / scale;
    if (
      bow &&
      (oval(u - 6, v + 0.31 * u, 6, 3.6) ||
        (v > 0 && v < 15 && Math.abs(u - v * 0.47) < 2.5))
    )
      return ink(6, 6, 105 + 54 * Math.sin(u + v * 0.4), 30);
    if (Math.abs(x) > span || Math.abs(d) > (accent.type === "twine" ? 1.4 : 3))
      return 0;
    if (tier >= 2 && Math.abs(x) > width * profile(position + y / height))
      return 0;
    return ink(
      6,
      6,
      116 + 19 * d + 42 * Math.sin(x * (accent.type === "twine" ? 2 : 0.31)),
      0,
    );
  });
}

export function bakeVesselPlates(
  adornment: AdornmentSpec | null | undefined,
  count: number,
  seed: number,
  depthScale: number,
) {
  const layout = vesselLayout(adornment, count, depthScale);
  const {
    material,
    color,
    accent,
    tie,
    basket,
    wrap,
    height,
    width,
    mouth,
    top,
    mouthY,
    ry,
    lipH,
    lipDrop,
    profile,
    tier,
  } = layout;
  const ramps = new Uint32Array(32);
  for (let i = 0; i < 8; i++) {
    let pigment = color;
    if (i === 6) pigment = accent.color;
    else if (i === 5) pigment = adornment?.base?.color ?? color;
    ramps.set(dye(pigment), 4 * i);
  }
  const back = new Raster(ramps, depthScale),
    front = new Raster(ramps, depthScale);
  if (basket)
    back.box(0, top, width + 2, 36, (x, y) =>
      y < 0 && Math.abs((x / width) ** 2 + (y / 34) ** 2 - 1) < 0.12
        ? ink(6, 7, 135 + 65 * Math.sin(x * 3), 0)
        : 0,
    );
  back.box(0, top, mouth + 2, ry + 1.5, (x, y) => {
    if (!oval(x, y, mouth + 2, ry + 1.5)) return 0;
    return ink(6, 7, oval(x, y, mouth, ry) ? 233 : 68 + y * 12, 0);
  });
  drawBase(front, layout);
  if (tier >= 3) drawHandles(front, layout);
  front.box(0, top + height / 2, width, height / 2, (x, y) => {
    const drop = y + height / 2,
      f = drop / height;
    if (drop < lipDrop(x)) return 0;
    const w = width * profile(f);
    if (Math.abs(x) > w) return 0;
    const light = x / w;
    let tone =
      tier >= 2
        ? 70 + 75 * (light + 0.27) ** 2 + 20 * f
        : 77 + 118 * (light + 0.27) ** 2 + 26 * f;
    if (material === "wicker" || basket)
      tone +=
        46 * Math.sin(y * 1.8 + Math.floor(x / 3) * Math.PI) +
        32 * Math.cos(x * 2);
    else if (wrap || material === "kraft" || material === "silk")
      tone += 57 * Math.cos(x * 0.63 + y * 0.25 + (seed % 5));
    else if (material === "metal" || material === "glass")
      tone += 57 * Math.cos(light * 14);
    if (tie && Math.abs(x) > 1 && fract((x + y * 0.27) / 3) < 0.26) return 0;
    if (f > 0.93) tone += 53;
    const grand = tier === 4,
      g = fract(((light + 1) * (grand ? 15 : 11)) / 2);
    const start = grand
      ? 0.46 * height + 4 * Math.abs(Math.sin(Math.PI * g))
      : 0.3 * height;
    if (tier >= 3 && drop >= start && f <= 0.74) {
      const depth = grand ? -1 : 1;
      tone +=
        depth * (44 * Math.sin(Math.PI * g) + 52 * Math.sin(2 * Math.PI * g));
      if (grand && g < 0.12) tone = 30;
    } else if (Math.abs(x + 0.52 * w) < (tier >= 2 ? 1.3 : 0.072 * w))
      tone = 24;
    return ink(6, 7, tone, Math.floor(64 + 29 * light));
  });
  front.box(0, top, mouth + 2, ry + lipH, (x, y) => {
    const d = y - lipDrop(x);
    if (d < 0 || d > lipH) return 0;
    return ink(6, 7, 35 + (135 * d) / lipH + (35 * x) / mouth);
  });
  if (tier >= 3) drawRelief(front, layout);
  drawAccent(front, layout);
  return { back: back.plate, front: front.plate, mouthY };
}
