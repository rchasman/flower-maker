import { PALETTE } from "./inks.ts";
import { clamp, hash, smooth } from "./raster.ts";
import { grainAt } from "./noise.ts";
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
function field(x: number, y: number, salt: number) {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    a = smooth(0, 1, x - ix),
    b = smooth(0, 1, y - iy);
  const n = ix + iy * 173 + salt;
  return (
    ((hash(n) * (1 - a) + hash(n + 1) * a) * (1 - b) +
      (hash(n + 173) * (1 - a) + hash(n + 174) * a) * b) /
    4294967296
  );
}
export function generateSoilBed(
  width: number,
  height: number,
  bedTopFrac = 0.34,
) {
  const pixels = new Uint32Array(width * height).fill(PALETTE[0]!);
  const water = new Uint8Array(pixels.length);
  const span = height * (1 - bedTopFrac);
  const center = Float32Array.from(
    { length: width },
    (_, x) =>
      height -
      span * (0.44 + 0.13 * Math.sin(x / 87) + 0.05 * Math.sin(x / 33)),
  );
  const radius = Float32Array.from(
    center,
    (_, x) =>
      clamp(span / 35, 3, 7) +
      clamp(span / 14, 3, 18) * smooth(0.36, 0.9, field(x / 91, 0, 415)),
  );
  for (
    let y = Math.max(0, Math.floor(height * (bedTopFrac - 0.16)));
    y < height;
    y++
  ) {
    const fade = smooth(bedTopFrac - 0.16, bedTopFrac + 0.07, y / height);
    for (let x = 0; x < width; x++) {
      if (grainAt(x, y, 21) >= fade) continue;
      const terrain = 6.18 * field(x / 115, y / 45, 1938);
      const moisture = 7 * field(x / 62, y / 22, 810);
      const elev = Math.floor(terrain),
        moist = Math.floor(moisture);
      // Signed distance from the bank. Wet hollows merge into the channel.
      const channel = radius[x]! - Math.abs(y - center[x]!);
      const hollow = 10 * Math.min(moisture - 6, 2 - terrain);
      const depth = Math.min(
        Math.max(channel, hollow),
        y - height * bedTopFrac,
      );
      const soil = Math.floor(6 * field(x / 32, y / 12, 58));
      const sun = Math.floor(4 * field(x / 85, y / 30, 731));
      const test = bayer[(x & 3) + 4 * (y & 3)]!,
        exposure = soil + sun - moist;
      let i: number;
      if (depth > 0) {
        water[x + y * width] = depth > 3 ? 2 : 1;
        i = test < 11 - depth * 4 ? 25 : 7;
        // Break long reflections into staggered, hairline cuts.
        const phase = x + (hash(y) % 31);
        const wave = hash(y * 173 + Math.floor(phase / 31));
        if (wave % 7 === 0 && phase % 31 < 3 + (wave % 6)) {
          i = test < 2 ? 12 : 24;
        }
      } else if (depth > -1.5) i = 1;
      else if (elev >= 6)
        i = test < clamp(exposure + 1 + (elev - 6) * 5, 2, 14) ? 5 : 4;
      else if (elev === 5) i = test < exposure ? 3 : 2;
      else i = test < exposure + 3 ? 2 : 1;
      pixels[x + y * width] = PALETTE[i]!;
    }
  }
  for (let i = 0; i < (width * height) / 2600; i++) {
    const x = hash(i + 55) % width,
      y = Math.floor(
        height *
          (bedTopFrac +
            (1 - bedTopFrac) * Math.sqrt(hash(i + 931) / 4294967296)),
      );
    if (x < 4 || x >= width - 4 || y < 7 || y >= height) continue;
    const p = x + y * width;
    if (water[p] || water[p - width] || water[p + width]) continue;
    if (i % 5 === 0) {
      for (let j = 0; j < 5; j++)
        pixels[p - j * width + Math.floor((j * j) / 8)] = PALETTE[11]!;
      pixels[p - width - 1] = pixels[p - width * 2 - 2] = PALETTE[11]!;
    } else {
      pixels[p] = PALETTE[4]!;
      pixels[p + 1] = PALETTE[3]!;
      if (y + 1 < height) pixels[p + width - 2] = PALETTE[3]!;
    }
  }
  for (
    let y = Math.max(6, Math.ceil(height * bedTopFrac));
    y < height - 2;
    y++
  ) {
    for (let x = 3; x < width - 3; x++) {
      const p = x + y * width;
      if (!water[p]) continue;
      const n = hash(p);
      if (water[p] === 2 && n % 139 === 0) {
        // Leave the east edge open for the notch in each pad.
        if (
          !water[p - 2] ||
          !water[p + 2] ||
          !water[p - width] ||
          !water[p + width]
        )
          continue;
        pixels.fill(PALETTE[9]!, p - width - 1, p - width + 2);
        pixels.fill(PALETTE[10]!, p - 2, p + 1);
        pixels.fill(PALETTE[10]!, p + width - 1, p + width + 2);
        if (n % 4 === 0) pixels[p - width] = PALETTE[20]!;
      } else if (!water[p - width] && n % 17 === 0) {
        for (let j = 1; j <= 5; j++) {
          pixels[p - j * width - Math.floor(j / 3)] = PALETTE[11]!;
          if (j <= 3) pixels[p - j * width + j - 1] = PALETTE[10]!;
        }
      }
    }
  }
  // A staggered ford only where the stream narrows.
  for (let x = 37; x < width - 4; x += 197) {
    const r = Math.floor(radius[x]!);
    if (r > 9) continue;
    for (let dy = -r + 1; dy < r; dy += 4) {
      const y = Math.round(center[x]!) + dy;
      const p = x + y * width + (dy & 4) - 2;
      if (!water[p] || !water[p + width]) continue;
      pixels.fill(PALETTE[5]!, p - 1, p + 2);
      pixels.fill(PALETTE[4]!, p + width - 2, p + width + 3);
    }
  }
  return pixels;
}
