import type { AdornmentSpec } from "../spacetime/arrangements.ts";
import type { PlantTraits } from "./traits.ts";
import { ROOT_X, ROOT_Y, TILE_W, TILE_H, type Plate } from "./bake.ts";
import { CAPACITY, PlateCache, type SlottedPlate } from "./plates.ts";
import { bakeVesselPlates, vesselLayout } from "./vessel.ts";
import { swayOffset } from "./wind.ts";
import { grainAt } from "./noise.ts";
import { clamp } from "./raster.ts";

export interface Instance extends SlottedPlate {
  id: string;
  footX: number;
  footY: number; // Plate root, lifted to the vase mouth for bouquet stems.
  groundY: number; // Ground contact shared by all parts of a placement.
  bend: number;
  growth: number;
  seed: number;
  alpha: number;
  glow: number;
  pulse?: number;
  onto?: number;
  part: "single" | "back" | "rear" | "front" | "vessel";
  ambience?: PlantTraits["ambience"];
}
export interface Placement {
  id: string;
  x: number;
  y: number;
  traits: PlantTraits;
  scale?: number;
  growth?: number;
  bend?: number;
  alpha?: number;
  glow?: number;
  pulse?: number;
  constituents?: readonly PlantTraits[];
  adornment?: AdornmentSpec | null;
}
export function roundFoot(n: number, previous?: number) {
  return previous !== undefined && Math.abs(n - previous) < 0.6
    ? previous
    : Math.floor(n + 0.5);
}
export function depthScale(
  bed: { top: number; bottom: number },
  y: number,
  previous?: number,
) {
  const z = clamp((y - bed.top) / Math.max(1, bed.bottom - bed.top)) * 4;
  if (previous !== undefined && Math.abs(z - (previous - 0.8) / 0.065) < 0.61)
    return previous;
  return 0.8 + 0.065 * Math.round(z);
}
export function expandInstances(
  items: readonly Placement[],
  cache: PlateCache,
) {
  const output: Instance[] = [];
  for (const item of items.toSorted((a, b) => a.y - b.y)) {
    const {
      id,
      traits,
      scale = 1,
      growth = 1,
      bend = 0,
      alpha = 1,
      glow = 0,
      constituents,
      adornment,
    } = item;
    const footX = roundFoot(item.x),
      footY = roundFoot(item.y),
      seed = traits.seed;
    const common = {
      id,
      footX,
      footY,
      groundY: footY,
      growth,
      bend,
      seed,
      alpha,
      glow,
      pulse: item.pulse ?? 0,
      onto: traits.onto,
    };
    if (!constituents?.length) {
      output.push({
        ...cache.plant(traits, scale),
        ...common,
        part: "single",
        ambience: traits.ambience,
      });
      continue;
    }
    const edits = traits.ambience;
    const count = constituents.length,
      key = JSON.stringify([adornment, count, seed, scale]);
    let vessel: ReturnType<typeof bakeVesselPlates> | undefined;
    const getVessel = () =>
      (vessel ??= bakeVesselPlates(adornment, count, seed, scale));
    const back = cache.get("back" + key, () => getVessel().back);
    const front = cache.get("front" + key, () => getVessel().front);
    const { mouthY } = vesselLayout(adornment, count, scale);
    output.push({ ...back, ...common, bend: 0, part: "back" });
    for (let row = 0; row < 2; row++)
      for (let i = row; i < count; i += 2) {
        const plant = constituents[i]!,
          fan =
            count === 1
              ? 0
              : (i / (count - 1) - 0.5) * Math.min(74, 24 + count * 10);
        const size =
          scale * (row ? 0.93 : 1) * (1 - (0.04 * Math.abs(fan)) / 37);
        const lead = i === 0;
        const ambience = {
          ...plant.ambience,
          ...(lead &&
            edits.aura && {
              aura: edits.aura,
              auraColor: edits.auraColor,
              auraRadius: edits.auraRadius,
              auraSpeed: edits.auraSpeed,
            }),
          ...(edits.bioPattern && {
            bioPattern: edits.bioPattern,
            bioColor: edits.bioColor,
            bioIntensity: edits.bioIntensity,
          }),
          ...(lead &&
            edits.particles.length && {
              particles: edits.particles,
              particleColors: edits.particleColors,
            }),
          iridescence: edits.iridescence || plant.ambience.iridescence,
        };
        output.push({
          ...common,
          ...cache.plant({ ...plant, ambience }, size, fan, true),
          seed: plant.seed,
          footY: footY + roundFoot(mouthY * growth),
          bend: bend * (0.94 + 0.12 * ((plant.seed & 255) / 255)),
          part: row ? "front" : "rear",
          ambience,
        });
      }
    output.push({ ...front, ...common, bend: 0, part: "vessel" });
  }
  if (output.length > CAPACITY)
    for (const instance of output) {
      if (!cache.isResident(instance)) instance.tile = -1;
    }
  return output;
}
export function instanceBounds({ plate, growth }: Instance) {
  const b = plate.bounds;
  const left = Math.ceil((b.minX - ROOT_X - 0.5) * growth);
  const top = Math.ceil((b.minY - ROOT_Y - 0.5) * growth);
  const right = Math.ceil((b.maxX - ROOT_X + 0.5) * growth);
  const bottom = Math.ceil((b.maxY - ROOT_Y + 0.5) * growth);
  return { left, top, right, bottom };
}
export function texelAt(localX: number, localY: number, growth: number) {
  return {
    qx: ROOT_X + Math.floor(localX / growth + 0.5),
    qy: ROOT_Y + Math.floor(localY / growth + 0.5),
  };
}
export function materialAt(plate: Plate, qx: number, qy: number) {
  return qx < 0 || qy < 0 || qx >= TILE_W || qy >= TILE_H
    ? 0
    : plate.texels[qy * TILE_W + qx]!;
}
export function pickInstance(
  instances: readonly Instance[],
  vx: number,
  vy: number,
  shakeX = 0,
  shakeY = 0,
  padPx = 0,
): Instance | null {
  let padded: Instance | null = null;
  for (let i = instances.length - 1; i >= 0; i--) {
    const p = instances[i]!,
      { plate, growth, alpha } = p;
    if (growth <= 0 || alpha <= 0) continue;
    const y = Math.floor(vy) - roundFoot(shakeY) - p.footY,
      x =
        Math.floor(vx) -
        roundFoot(shakeX) -
        p.footX -
        swayOffset(p.bend, plate.reach * growth, -y);
    const { qx, qy } = texelAt(x, y, growth);
    if (materialAt(plate, qx, qy) && grainAt(qx, qy, p.seed) < alpha) return p;
    const b = plate.bounds;
    if (
      padPx > 0 &&
      !padded &&
      x >= (b.minX - ROOT_X) * growth - padPx &&
      x <= (b.maxX - ROOT_X) * growth + padPx &&
      y >= (b.minY - ROOT_Y) * growth - padPx &&
      y <= (b.maxY - ROOT_Y) * growth + padPx
    )
      padded = p;
  }
  return padded;
}
