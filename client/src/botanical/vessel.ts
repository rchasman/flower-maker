import {
  containerForCount,
  type AdornmentSpec,
} from "../spacetime/arrangements.ts";
import { inkRamp, type RGB } from "./inks.ts";
import { Raster, ink, fract, oval, clamp } from "./raster.ts";

function dye(c: RGB) {
  const k = Math.max(c.r, c.g, c.b) <= 1 ? 255 : 1;
  return inkRamp({
    r: Math.round(c.r * k),
    g: Math.round(c.g * k),
    b: Math.round(c.b * k),
  });
}
function vesselDimensions(type: string) {
  if (type === "tie") return { height: 12, width: 6, mouthRatio: 0.68 };
  if (type === "basket") return { height: 23, width: 24, mouthRatio: 1 };
  if (type === "wrap") return { height: 31, width: 19, mouthRatio: 1 };
  if (type === "urn") return { height: 44, width: 22, mouthRatio: 0.52 };
  return { height: 37, width: 17, mouthRatio: 0.52 };
}

export function vesselLayout(
  adornment: AdornmentSpec | null | undefined,
  count: number,
  depthScale: number,
) {
  const rung = containerForCount(count);
  const { type, material, color } = adornment?.container ?? {
    type: rung?.container ?? "tie",
    material: "ceramic",
    color: { r: 112, g: 129, b: 171 },
  };
  const accent = adornment?.accent ?? {
    type: "twine",
    color: { r: 227, g: 176, b: 100 },
  };
  const base = adornment?.base?.type ?? rung?.base ?? "none";
  const tie = type === "tie",
    basket = type === "basket",
    wrap = type === "wrap",
    urn = type === "urn";
  let foot = 17;
  if (base === "none") foot = 0;
  else if (base === "saucer") foot = 4;
  else if (base === "plinth") foot = 12;
  const { height, width: nominalWidth, mouthRatio } = vesselDimensions(type);
  const width = nominalWidth + Math.min(8, Math.sqrt(count));
  const mouth = width * mouthRatio;
  const top = -height - foot;
  return {
    material,
    color,
    accent,
    base,
    tie,
    basket,
    wrap,
    urn,
    foot,
    height,
    width,
    mouth,
    top,
    mouthY: Math.round(top * depthScale),
  };
}
export function bakeVesselPlates(
  adornment: AdornmentSpec | null | undefined,
  count: number,
  seed: number,
  depthScale: number,
) {
  const {
    material,
    color,
    accent,
    base,
    tie,
    basket,
    wrap,
    urn,
    foot,
    height,
    width,
    mouth,
    top,
    mouthY,
  } = vesselLayout(adornment, count, depthScale);
  const ramps = new Uint32Array(32);
  for (let i = 0; i < 8; i++) {
    let pigment = color;
    if (i === 6) pigment = accent.color;
    else if (i === 5) pigment = adornment?.base?.color ?? color;
    ramps.set(dye(pigment), 4 * i);
  }
  const back = new Raster(ramps, depthScale),
    front = new Raster(ramps, depthScale);
  back.box(0, top, mouth + 2, 5, (x, y) =>
    oval(x, y, mouth + 2, 5)
      ? ink(6, 7, oval(x, y, mouth, 3) ? 233 : 68 + y * 20, 0)
      : 0,
  );
  if (basket)
    back.box(0, top, width + 2, 36, (x, y) =>
      y < 0 && Math.abs((x / width) ** 2 + (y / 34) ** 2 - 1) < 0.12
        ? ink(6, 7, 135 + 65 * Math.sin(x * 3), 0)
        : 0,
    );
  if (foot)
    front.box(0, -foot / 2, width + 5, foot / 2, (x, y) => {
      const w =
        base === "pedestal"
          ? width * (0.44 + 0.6 * ((2 * y) / foot) ** 2)
          : width + 3;
      return Math.abs(x) <= w
        ? ink(
            6,
            5,
            115 + (65 * x) / w + (Math.abs(y) > foot / 2 - 2 ? 52 : 0),
            0,
          )
        : 0;
    });
  front.box(0, top + height / 2, width + 3, height / 2 + 3, (x, y) => {
    const f = y / height + 0.5,
      u = Math.abs(x);
    if (f < 0 || f > 1) return 0;
    let profile: number;
    if (tie) profile = 0.62 + 0.35 * f;
    else if (wrap) profile = 1 - 0.77 * f;
    else if (basket) profile = 1 - 0.23 * f;
    else if (urn)
      profile = 0.5 + 0.5 * Math.sin(Math.PI * clamp((f - 0.15) * 1.27));
    else profile = 0.52 + 0.45 * Math.sin(Math.PI * clamp((f - 0.2) * 1.06));
    const w = width * profile;
    if (u > w + (f < 0.08 ? 1.6 : 0)) return 0;
    const light = x / w;
    let tone = 77 + 118 * (light + 0.27) ** 2 + 26 * f;
    if (material === "wicker" || basket)
      tone +=
        46 * Math.sin(y * 1.8 + Math.floor(x / 3) * Math.PI) +
        32 * Math.cos(x * 2);
    else if (wrap || material === "kraft" || material === "silk")
      tone += 57 * Math.cos(x * 0.63 + y * 0.25 + (seed % 5));
    else if (material === "metal" || material === "glass")
      tone += 57 * Math.cos(light * 14);
    if (tie && u > 1 && fract((x + y * 0.27) / 3) < 0.26) return 0;
    if (f < 0.08 || f > 0.93) tone += 53;
    if (Math.abs(light + 0.52) < 0.072) tone = 24;
    return ink(6, 7, tone, Math.floor(64 + 29 * light));
  });
  if (accent.type !== "none") {
    let bandPosition = 0.25;
    if (accent.type === "trim") bandPosition = 0.09;
    else if (wrap) bandPosition = 0.64;
    else if (tie) bandPosition = 0.5;
    const bandY = top + height * bandPosition;
    let spanRatio = 0.71;
    if (basket) spanRatio = 1;
    else if (wrap) spanRatio = 0.55;
    else if (tie) spanRatio = 0.9;
    const span = width * spanRatio;
    const bow = accent.type === "bow" || accent.type === "ribbon";
    front.box(0, bandY, span + 14, 18, (x, y) => {
      const u = Math.abs(x),
        d = y - 1.4 * Math.cos(x / span);
      if (
        bow &&
        (oval(u - 6, d + 0.31 * u, 6, 3.6) ||
          (d > 0 && d < 15 && Math.abs(u - d * 0.47) < 2.5))
      )
        return ink(6, 6, 105 + 54 * Math.sin(u + d * 0.4), 30);
      if (u > span || Math.abs(d) > (accent.type === "twine" ? 1.4 : 3))
        return 0;
      return ink(
        6,
        6,
        116 + 19 * d + 42 * Math.sin(x * (accent.type === "twine" ? 2 : 0.31)),
        0,
      );
    });
  }
  return { back: back.plate, front: front.plate, mouthY };
}
