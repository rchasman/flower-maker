import { AURA_KINDS, type AuraKind } from "../data/flower-enums.ts";
import {
  contour,
  discharge,
  halo,
  onPlate,
  plume,
  stipple,
  veil,
  type FieldSpec,
  type Ramp,
} from "./fields.ts";
import { PALETTE } from "./inks.ts";
import { mixInk } from "./lighting.ts";
import type { Plot } from "./marks.ts";
import type { Instance } from "./placement.ts";
import { dna01, fract, ROOT_Y, tau } from "./raster.ts";
import { getSilhouette } from "./silhouette.ts";

const specs: Record<AuraKind, FieldSpec> = {
  Flame: { primitive: plume, cap: 0.6, inks: [13, 14, 17, 19] },
  Ethereal: { primitive: plume, cap: 0.42, inks: [12, 24, 25, 27] },
  Shadow: { primitive: plume, cap: 0.56, inks: [26, 27, 2, 0] },
  Mist: { primitive: veil, cap: 0.36, inks: [24, 5, 4, 3] },
  Frost: { primitive: veil, cap: 0.6, inks: [12, 24, 25, 7] },
  Aurora: { primitive: veil, cap: 0.46, inks: [8, 9, 7, 3] },
  Storm: { primitive: veil, cap: 0.5, inks: [24, 25, 26, 27] },
  Solar: { primitive: halo, cap: 0.6, inks: [12, 13, 14, 15] },
  Moonlight: { primitive: halo, cap: 0.58, inks: [12, 24, 25, 27] },
  Void: { primitive: halo, cap: 0.6, inks: [28, 25, 26, 27] },
  Nebula: { primitive: halo, cap: 0.5, inks: [20, 28, 30, 31] },
  Sparkle: { primitive: halo, cap: 0.1, inks: [12, 13, 14, 15] },
  Prismatic: { primitive: contour, cap: 0.42, inks: [28, 29, 30, 31] },
  Rainbow: { primitive: contour, cap: 0.55, inks: [28, 29, 30, 31] },
  Crystal: { primitive: contour, cap: 0.6, inks: [12, 24, 25, 26] },
  Electric: { primitive: halo, cap: 0.08, inks: [12, 24, 25, 26] },
};
export function tinted(inks: Ramp, tint: number): Ramp {
  const ink = (i: number) => mixInk(PALETTE[i]!, tint, 72);
  return [ink(inks[0]), ink(inks[1]), ink(inks[2]), ink(inks[3])];
}
function colors(kind: AuraKind, tint: number, base: Ramp): Ramp[] {
  if (kind === "Aurora")
    return [
      base,
      tinted([8, 24, 7, 3], mixInk(PALETTE[8]!, PALETTE[7]!, 124)),
      tinted([24, 25, 26, 27], tint),
      tinted([28, 29, 30, 31], tint),
    ];
  if (kind === "Rainbow" || kind === "Prismatic")
    return [
      base,
      tinted([24, 25, 26, 27], tint),
      tinted([8, 9, 10, 11], tint),
      tinted([13, 14, 15, 19], tint),
      tinted([16, 17, 18, 19], tint),
    ];
  if (kind === "Nebula") return [tinted([24, 25, 26, 27], tint)];
  return [];
}
export function appendMistMarks(
  put: Plot,
  p: Instance,
  T: number,
  tint: number,
) {
  const spec = specs.Mist,
    ramp = tinted(spec.inks, tint);
  stipple(
    put,
    {
      kind: "Mist",
      p,
      shape: getSilhouette(p.plate),
      R: 24,
      T,
      ramp,
      hues: [],
      normal: [0, 0],
    },
    spec,
    0.28,
  );
}
export function appendAuraMarks(put: Plot, p: Instance, time: number) {
  const { ambience, plate, seed } = p;
  if (!ambience?.aura) return;
  const kind = AURA_KINDS.find(name => name === ambience.aura);
  if (!kind) return;
  const shape = getSilhouette(plate),
    spec = specs[kind],
    tint = ambience.auraColor;
  const R = 19 + 25 * ambience.auraRadius,
    T = time * ambience.auraSpeed;
  const ramp = tinted(spec.inks, tint),
    hues = colors(kind, tint, ramp);
  stipple(put, { kind, p, shape, R, T, ramp, hues, normal: [0, 0] }, spec);
  const dot = onPlate(put, p);
  if (kind === "Electric" || kind === "Storm")
    discharge(dot, shape, seed, T, kind);
  if (kind === "Storm") {
    const { minX, maxX, minY } = plate.bounds;
    for (let i = 0; i < 14; i++) {
      const f = fract(T * (0.54 + 0.35 * dna01(seed, i)) + dna01(seed, 79 + i));
      const x = minX + dna01(seed, 210 + i) * (maxX - minX) - f * 13,
        y = minY - 6 + f * (ROOT_Y - minY);
      if (shape.at(x, y) > 0.76 * R) continue;
      dot(x, y, ramp[3]);
      dot(x, y + 1, ramp[2]);
      dot(x - 1, y + 2, ramp[3]);
    }
  }
  let count = 0;
  if (kind === "Flame") count = 5;
  if (kind === "Frost") count = 6;
  if (kind === "Nebula") count = 4;
  if (kind === "Sparkle") count = 7;
  for (let i = 0; i < count; i++) {
    const edge =
      shape.crownEdge[
        Math.floor(dna01(seed, 912 + i) * shape.crownEdge.length) %
          shape.crownEdge.length
      ];
    if (!edge) continue;
    const f = fract(
      T * (0.24 + 0.28 * dna01(seed, 531 + i)) + dna01(seed, 341 + i),
    );
    const [nx, ny] = shape.gradient(edge.x, edge.y);
    let x = edge.x + nx * 2,
      y = edge.y + ny * 2;
    let tone = Math.floor(f * 4);
    if (kind === "Flame" || kind === "Frost") {
      x += Math.sin(f * tau + i) * f * 6;
      y += f * R * (kind === "Flame" ? -1.15 : 0.64);
    } else {
      tone = Math.floor(Math.abs(f - 0.5) * 7);
      if (kind === "Nebula") {
        x += nx * 0.46 * R;
        y += ny * 0.46 * R;
      } else if (Math.abs(f - 0.5) < 0.045) {
        dot(x - 1, y, ramp[1]);
        dot(x + 1, y, ramp[1]);
        dot(x, y - 1, ramp[1]);
        dot(x, y + 1, ramp[1]);
      }
    }
    dot(x, y, ramp[tone]!);
  }
}
