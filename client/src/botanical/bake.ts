import { Raster, angleByte, clamp, ink, fract } from "./raster.ts";
import { foliage } from "./foliage.ts";
import { inflorescence } from "./inflorescence.ts";
import type { PlantTraits } from "./traits.ts";
export { TILE_W, TILE_H, ROOT_X, ROOT_Y, type Plate } from "./raster.ts";
export function bakePlant(
  t: PlantTraits,
  options: { scale: number; fanLean?: number; suppressBasal?: boolean },
) {
  const r = new Raster(t.ramps, options.scale),
    { stem, head, inflorescence: info } = t;
  const phase = (t.seed & 255) / 255,
    sign = phase < 0.5 ? -1 : 1,
    h = stem.height;
  const ribbed = info.kind === "Umbel" || info.compound;
  let clearance = 0;
  if (ribbed) clearance = 32;
  else if (info.kind === "Panicle") clearance = 12;
  else if (info.kind === "Corymb" || info.kind === "Cyme") clearance = 22;
  else if (info.kind === "Globose") clearance = 13;
  const end = h - clearance;
  const lean = clamp(options.fanLean ?? 0, -40, 40);
  function axis(up: number) {
    const f = up / h;
    let wave: number;
    if (stem.style === "Twining") wave = Math.sin(f * 16);
    else if (stem.style === "Sinuous") wave = Math.sin(f * 7);
    else if (stem.style === "Zigzag")
      wave = Math.abs(fract(f * 4 + 0.5) - 0.5) * 2;
    else wave = 4 * f * (1 - f);
    const bend =
      sign *
      (stem.curve * wave * 10 + f ** 5 * (head.radius / 12 + head.droop * 5));
    return (phase - 0.5) * 14 * f + bend + lean * f * (0.65 + 0.35 * f);
  }
  foliage(r, t, axis, !!options.suppressBasal);
  for (let i = 0; i < Math.round(stem.thorns * 16); i++) {
    const y = h * (0.13 + 0.64 * fract(i * 0.618 + phase)),
      x = axis(y),
      dir = i % 2 ? 1 : -1;
    r.twig(x, -y, x + dir * 4, -y - 3, 0.68, 193, 7);
  }
  const thick = stem.style === "Succulent";
  r.box(0, -end / 2, 68, end / 2 + 1, (x, y) => {
    const up = end / 2 - y,
      off = x - axis(up);
    let width: number;
    if (ribbed) width = 2.35;
    else if (thick)
      width = 4.2 * (0.7 + 0.3 * Math.sin(fract(up / 10) * Math.PI));
    else width = stem.width * (1 - (0.38 * up) / h);
    if (Math.abs(off) > Math.max(width, r.pen)) return 0;
    const angle = angleByte(Math.atan2(-1, axis(up + 1) - axis(up)));
    return ink(
      1,
      1,
      145 + off * 34 + (ribbed ? 49 * Math.cos(off * 3.2) : 0),
      angle,
    );
  });
  inflorescence(r, t, axis, end);
  return r.plate;
}
