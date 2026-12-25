export const INKS = [
  "#090909",
  "#131513",
  "#1D211B",
  "#2C3129",
  "#464B41",
  "#6A6B5D",
  "#040404",
  "#1A3642",
  "#C1E696",
  "#81AD58",
  "#47783C",
  "#234829",
  "#FFFDF0",
  "#FFE47A",
  "#E9AB2E",
  "#B5701A",
  "#FF9675",
  "#F05336",
  "#B82F21",
  "#6B1C18",
  "#FFACC4",
  "#E65B89",
  "#A72D58",
  "#571832",
  "#B9C6FF",
  "#7987E4",
  "#454DA8",
  "#232557",
  "#FF9BDA",
  "#DF4C9D",
  "#982668",
  "#4C1034",
];
export interface RGB {
  r: number;
  g: number;
  b: number;
}
export function packRgba(r: number, g: number, b: number, a = 255) {
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}
export function unpackRgb(value: number): RGB {
  return { r: value & 255, g: (value >>> 8) & 255, b: (value >>> 16) & 255 };
}
export const PALETTE = Uint32Array.from(INKS, hex => {
  const c = parseInt(hex.slice(1), 16);
  return packRgba(c >>> 16, (c >>> 8) & 255, c & 255);
});
export const SOIL_INKS = PALETTE.slice(0, 8);
export const HOUSE_GREEN = PALETTE.slice(8, 12);
function linear(byte: number) {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function srgb(c: number) {
  return Math.round(
    255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055),
  );
}
export function oklch(rgb: RGB) {
  const r = linear(rgb.r),
    g = linear(rgb.g),
    b = linear(rgb.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    c: Math.hypot(x, y),
    h: Math.atan2(y, x),
  };
}
// At constant lightness and hue, find the most saturated printable color.
function printable(L: number, C: number, h: number) {
  let low = 0,
    high = C,
    result = 0;
  for (let i = 0; i < 15; i++) {
    const c = i === 0 ? C : (low + high) / 2,
      a = c * Math.cos(h),
      b = c * Math.sin(h);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const red = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const green = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const blue = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
    if (Math.min(red, green, blue) < 0 || Math.max(red, green, blue) > 1)
      high = c;
    else {
      result = packRgba(srgb(red), srgb(green), srgb(blue));
      if (!i) break;
      low = c;
    }
  }
  return result;
}
export function inkRamp(rgb: RGB) {
  const { l, c, h } = oklch(rgb);
  let anchor: number;
  let light: number[];
  if (l > 0.86) {
    anchor = 0;
    light = [l, l - 0.14, l - 0.32, l - 0.5];
  } else if (l >= 0.42) {
    anchor = 1;
    light = [l + 0.6 * (0.93 - l), l, l - 0.17, l - 0.33];
  } else {
    anchor = 2;
    light = [0.46, 0.32, Math.max(l, 0.22), 0.13];
  }
  const chroma = [0.62, 1, 0.92, 0.6];
  return Uint32Array.from(light, (L, i) =>
    i === anchor && l >= 0.22
      ? packRgba(rgb.r, rgb.g, rgb.b)
      : printable(L, (c * chroma[i]!) / chroma[anchor]!, h),
  );
}
export function foliageRamp(rgb: RGB) {
  const { h, c } = oklch(rgb),
    hue = (h * 180) / Math.PI;
  const ramp = inkRamp(rgb);
  if (hue < 115 || hue > 165 || c < 0.042 || c > 0.215) return ramp;
  return ramp.map((ink, i) => {
    const a = unpackRgb(ink),
      b = unpackRgb(HOUSE_GREEN[i]!);
    return packRgba((a.r + b.r) >> 1, (a.g + b.g) >> 1, (a.b + b.b) >> 1);
  });
}
