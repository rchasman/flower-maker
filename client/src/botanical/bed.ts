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
  for (
    let y = Math.max(0, Math.floor(height * (bedTopFrac - 0.16)));
    y < height;
    y++
  ) {
    const fade = smooth(bedTopFrac - 0.16, bedTopFrac + 0.07, y / height);
    for (let x = 0; x < width; x++) {
      if (grainAt(x, y, 21) >= fade) continue;
      const elev = Math.floor(6.18 * field(x / 115, y / 45, 1938));
      const moist = Math.floor(7 * field(x / 62, y / 22, 810));
      const soil = Math.floor(6 * field(x / 32, y / 12, 58));
      const sun = Math.floor(4 * field(x / 85, y / 30, 731));
      const test = bayer[(x & 3) + 4 * (y & 3)]!,
        exposure = soil + sun - moist;
      let i: number;
      if (moist >= 6 && elev <= 1) i = test < 3 ? 1 : 7;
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
  return pixels;
}
