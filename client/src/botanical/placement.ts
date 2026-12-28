import type {
  AdornmentSpec,
  CompositionPlan,
  StemPlacement,
  StemTier,
} from "../spacetime/arrangements.ts";
import type { StructureLayout } from "./structures.ts";
import { traitsCacheKey, type PlantTraits } from "./traits.ts";
import {
  bakePlant,
  ROOT_X,
  ROOT_Y,
  TILE_W,
  TILE_H,
  type Plate,
} from "./bake.ts";
import type { PlateCache, SlottedPlate } from "./plates.ts";
import { bakeVesselPlates, vesselLayout } from "./vessel.ts";
import { swayOffset } from "./wind.ts";
import { grainAt } from "./noise.ts";
import { clamp } from "./raster.ts";

export interface Instance extends SlottedPlate {
  id: string;
  footX: number;
  footY: number; // Plate root, lifted to the vase mouth for bouquet stems.
  groundX: number;
  baseR?: number;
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
  composition?: CompositionPlan | null;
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
const SPAN = { back: 0.92, middle: 1, front: 0.96 };
const CEILING = { back: 1.05, middle: 0.92, front: 0.76 };

function seatStem(l: StructureLayout, slot: StemPlacement) {
  const { tier, x, index } = slot;
  let dx = l.mouth * (l.type === "parterre" ? 0.94 : 0.86) * SPAN[tier] * x;
  let y = l.top + l.lipDrop(dx);
  let lean = clamp(slot.lean, -26, 26);
  let fit = 1;
  if (l.type === "arch" || (l.type === "trough" && l.grand)) {
    dx = (tier === "back" ? 45 : 40) * x;
    y = l.top;
    lean = 0.25 * slot.lean - 6 * x ** 3;
    fit = 0.85;
  } else if (l.type === "parterre") {
    lean = clamp(slot.lean, -14, 14);
  } else if (l.type === "fountain") {
    const upper = tier === "back" || index === 0;
    let bowl = upper ? l.bowls.at(-1) : undefined;
    if (!upper && l.grand && tier === "middle") bowl = l.bowls[0];
    if (bowl) {
      dx = bowl.half * 0.76 * x;
      y = bowl.y + bowl.ry * Math.sqrt(Math.max(0, 1 - (dx / bowl.half) ** 2));
      fit = 0.9;
    } else {
      const side = Math.sign(x) || (index % 2 ? 1 : -1);
      const inner = l.bowls[0]!.half + 4;
      dx = side * (inner + Math.abs(x) * (0.86 * l.mouth - inner));
      y = l.top + l.lipDrop(dx);
    }
  }
  const height = Math.max(0.62, Math.min(slot.height, CEILING[tier]) * fit);
  return {
    dx,
    y: y + 2,
    lean: 2 * Math.round(lean / 2),
    height: Math.round(height * 50) / 50,
  };
}

export interface PreparedPlacement {
  instances: Instance[];
  amplitudes: number[];
  offsetsX: number[];
  offsetsY: number[];
  scale: number;
  baseHalf: number;
}

// A reused stem must stay hot in the LRU until its replacement is ready.
// Remember the original key without retaining plates after eviction.
const stemKeys = new WeakMap<Plate, string>();

export function preparePlacement(
  item: Placement,
  cache: PlateCache,
): PreparedPlacement {
  return preparePlacementProgressive(item, cache, { remaining: Infinity })
    .prepared;
}

// Stems without a resident fallback bake immediately to prevent pop-in.
// If cache.capacity < constituents.length, handle overflow without fallbacks.
export function preparePlacementProgressive(
  item: Placement,
  cache: PlateCache,
  budget: { remaining: number },
  fallbackBySeed?: ReadonlyMap<number, SlottedPlate>,
): { prepared: PreparedPlacement; complete: boolean } {
  let complete = true;
  const instances: Instance[] = [];
  const amplitudes = [1],
    offsetsX = [0],
    offsetsY = [0];
  const {
    id,
    traits,
    scale = 1,
    growth = 1,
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
    groundX: footX,
    groundY: footY,
    growth,
    bend: 1,
    seed,
    alpha,
    glow,
    pulse: item.pulse ?? 0,
    onto: traits.onto,
  };
  if (!constituents?.length) {
    instances.push({
      ...cache.plant(traits, scale),
      ...common,
      part: "single",
      ambience: traits.ambience,
    });
    return {
      prepared: {
        instances,
        amplitudes,
        offsetsX,
        offsetsY,
        scale,
        baseHalf: 0,
      },
      complete,
    };
  }
  const edits = traits.ambience;
  const count = constituents.length,
    key = JSON.stringify([adornment, count, seed, scale]);
  let vessel: ReturnType<typeof bakeVesselPlates> | undefined;
  const getVessel = () =>
    (vessel ??= bakeVesselPlates(adornment, count, seed, scale));
  const back = cache.get("back" + key, () => getVessel().back);
  const front = cache.get("front" + key, () => getVessel().front);
  const { mouth, baseHalf, tie, wrap, top, lipDrop, structure } = vesselLayout(
    adornment,
    count,
    scale,
    seed,
  );
  const bouquet = { ...common, baseR: baseHalf * scale * growth };
  let spread = 0.72;
  if (tie) spread = 0.35;
  else if (wrap) spread = 0.55;
  const bury = tie ? 0 : 2;
  amplitudes[0] = 0;
  instances.push({ ...back, ...bouquet, bend: 0, part: "back" });
  const slots = stemSlots(count, item.composition);
  if (structure || item.composition) slots.sort(drawOrder);
  // Newly added stems need their plates now, even if they draw last.
  const work = slots.map((slot, index) => {
    const prior = fallbackBySeed?.get(constituents[slot.index]!.seed);
    const fallback = prior && cache.isResident(prior) ? prior : undefined;
    return { slot, drawIndex: index + 1, fallback };
  });
  if (fallbackBySeed)
    work.sort((a, b) => Number(!!a.fallback) - Number(!!b.fallback));
  for (const { slot, drawIndex, fallback } of work) {
    const { index: i, tier, x } = slot;
    const plant = constituents[i]!;
    let { height, lean } = slot;
    let dx: number, y: number;
    if (structure) {
      ({ dx, y, height, lean } = seatStem(structure, slot));
    } else {
      const span = count < 12 && !item.composition ? 1 : rows[tier].span;
      dx = mouth * spread * span * x;
      y = top + lipDrop(dx) + bury;
    }
    const lead = i === 0;
    const ambience =
      (lead && (edits.aura || edits.particles.length)) ||
      edits.bioPattern ||
      edits.iridescence
        ? {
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
          }
        : plant.ambience;
    const amplitude = 0.94 + 0.12 * ((plant.seed & 255) / 255);
    amplitudes[drawIndex] = amplitude;
    offsetsX[drawIndex] = dx;
    offsetsY[drawIndex] = y;
    const effective =
      ambience === plant.ambience ? plant : { ...plant, ambience };
    const stemScale = scale * height;
    const key = traitsCacheKey(effective, stemScale, lean, true);
    let slotted: SlottedPlate;
    if (budget.remaining <= 0 && fallback && cache.isResident(fallback)) {
      const priorKey = stemKeys.get(fallback.plate);
      slotted = priorKey ? cache.get(priorKey, () => fallback.plate) : fallback;
      if (priorKey !== key) complete = false;
    } else {
      slotted = cache.get(key, () => {
        budget.remaining--;
        return bakePlant(effective, {
          scale: stemScale,
          fanLean: lean,
          suppressBasal: true,
        });
      });
      stemKeys.set(slotted.plate, key);
    }
    instances[drawIndex] = {
      ...bouquet,
      tile: slotted.tile,
      plate: slotted.plate,
      seed: plant.seed,
      footX: footX + roundFoot(dx * scale * growth),
      footY: footY + roundFoot(y * scale * growth),
      bend: amplitude,
      part: tier === "front" ? "front" : "rear",
      ambience,
    };
  }
  instances.push({ ...front, ...bouquet, bend: 0, part: "vessel" });
  amplitudes.push(0);
  offsetsX.push(0);
  offsetsY.push(0);
  return {
    prepared: { instances, amplitudes, offsetsX, offsetsY, scale, baseHalf },
    complete,
  };
}

export function updatePreparedTransform(
  prepared: PreparedPlacement,
  x: number,
  y: number,
  growth: number,
  alpha: number,
) {
  const { instances, offsetsX, offsetsY, scale, baseHalf } = prepared;
  const footX = roundFoot(x),
    footY = roundFoot(y);
  const baseR = baseHalf * scale * growth;
  for (let i = 0; i < instances.length; i++) {
    const p = instances[i]!;
    p.groundX = footX;
    p.groundY = footY;
    p.footX = footX + roundFoot(offsetsX[i]! * scale * growth);
    p.footY = footY + roundFoot(offsetsY[i]! * scale * growth);
    p.growth = growth;
    p.alpha = alpha;
    if (p.part !== "single") p.baseR = baseR;
  }
}

export function isPreparedResident(
  prepared: PreparedPlacement,
  cache: PlateCache,
) {
  for (const instance of prepared.instances)
    if (!cache.isResident(instance)) return false;
  return true;
}

export function expandInstances(
  items: readonly Placement[],
  cache: PlateCache,
) {
  const output: Instance[] = [];
  for (const item of items.toSorted((a, b) => a.y - b.y)) {
    const { instances } = preparePlacement(item, cache);
    for (const p of instances) {
      if (p.part === "single") p.bend = item.bend ?? 0;
      else if (p.part === "rear" || p.part === "front")
        p.bend *= item.bend ?? 0;
      output.push(p);
    }
  }
  if (output.length > cache.capacity)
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
    const p = instances[i]!;
    const hit = pickSingleInstance(
      p,
      vx,
      vy,
      shakeX,
      shakeY,
      padded ? 0 : padPx,
    );
    if (hit === "exact") return p;
    if (hit === "padded") padded = p;
  }
  return padded;
}

export function pickSingleInstance(
  p: Instance,
  vx: number,
  vy: number,
  shakeX = 0,
  shakeY = 0,
  padPx = 0,
) {
  const { plate, growth, alpha } = p;
  if (growth <= 0 || alpha <= 0) return null;
  const y = Math.floor(vy) - roundFoot(shakeY) - p.footY,
    x =
      Math.floor(vx) -
      roundFoot(shakeX) -
      p.footX -
      swayOffset(p.bend, plate.reach * growth, -y);
  const { qx, qy } = texelAt(x, y, growth);
  if (materialAt(plate, qx, qy) && grainAt(qx, qy, p.seed) < alpha)
    return "exact";
  const b = plate.bounds;
  if (
    padPx > 0 &&
    x >= (b.minX - ROOT_X) * growth - padPx &&
    x <= (b.maxX - ROOT_X) * growth + padPx &&
    y >= (b.minY - ROOT_Y) * growth - padPx &&
    y <= (b.maxY - ROOT_Y) * growth + padPx
  )
    return "padded";
  return null;
}

const rows = {
  back: { order: 0, span: 0.78, fan: 24, height: 1, drop: 0.14 },
  middle: { order: 1, span: 1, fan: 32, height: 0.88, drop: 0.12 },
  front: { order: 2, span: 0.88, fan: 36, height: 0.68, drop: 0.1 },
};

function goldenStep(count: number) {
  let step = Math.round(count * 0.61803398875);
  for (; ; step++) {
    let a = count,
      b = step;
    while (b) [a, b] = [b, a % b];
    if (a === 1) return step;
  }
}

function botanicalSlots(count: number): StemPlacement[] {
  const slots: StemPlacement[] = [];
  if (count < 12) {
    for (let row = 0; row < 2; row++)
      for (let index = row; index < count; index += 2) {
        const x = count === 1 ? 0 : (2 * index) / (count - 1) - 1;
        const lean = x * Math.min(37, 12 + count * 5);
        slots.push({
          index,
          x,
          lean,
          tier: row ? "front" : "middle",
          height: (row ? 0.93 : 1) * (1 - (0.04 * Math.abs(lean)) / 37),
        });
      }
    return slots;
  }
  const back = Math.round(count * 0.3),
    middle = Math.round(count * 0.4);
  const step = goldenStep(count);
  // Start the permutation on the lead, then walk all slots exactly once.
  const center = back + Math.floor(middle / 2);
  function row(tier: StemTier, n: number) {
    const { height, drop, fan } = rows[tier];
    for (let j = 0; j < n; j++) {
      const index = ((slots.length - center + count) * step) % count;
      const x = index === 0 ? 0 : (2 * j) / (n - 1) - 1;
      slots.push({
        index,
        tier,
        x,
        lean: 2 * Math.round((fan * x) / 2),
        height: Math.round(50 * height * (1 - drop * x * x)) / 50,
      });
    }
  }
  row("back", back);
  row("middle", middle);
  row("front", count - back - middle);
  return slots;
}

function shapeSlot(slot: StemPlacement, plan: CompositionPlan) {
  const { index, tier } = slot;
  const bias = clamp(plan.asymmetry, -1, 1),
    t = slot.x,
    u = Math.abs(t);
  let x = t + 0.25 * bias * (1 - u),
    height = slot.height,
    lean = slot.lean + 8 * bias;
  switch (plan.height_arc) {
    case "crowned":
      height -= 0.09 * t * t;
      break;
    case "even":
      height = 0.92;
      break;
    case "tiered":
      height = rows[tier].height;
      break;
    case "wild":
      height += 0.11 * Math.sin(index * 2.4);
      break;
  }
  switch (plan.style) {
    case "dome":
      height -= 0.13 * t * t;
      lean *= 0.7;
      break;
    case "fan":
      lean = 40 * x;
      break;
    case "cascade":
      height -= 0.23 * u;
      lean += 10 * t;
      break;
    case "asymmetric":
      x += 0.28 * (bias || 0.6);
      height += 0.2 * t * (bias || 0.6);
      break;
    case "pyramid":
      height += 0.12 - 0.32 * u;
      lean *= 0.45;
      break;
    case "meadow":
      lean = 9 * Math.sin(index * 2.4);
      height += 0.13 * Math.cos(index * 2.4);
      break;
    case "ikebana":
      x *= 0.6;
      lean = index % 3 === 0 ? 35 * t : 7 * t;
      height += index % 3 === 0 ? 0.16 : -0.18;
      break;
    case "crescent":
      height += 0.29 * t * t - 0.15;
      lean = 32 * x + 9;
      break;
  }
  return { index, tier, x, height, lean };
}

function drawOrder(a: StemPlacement, b: StemPlacement) {
  return (
    rows[a.tier].order - rows[b.tier].order || Math.abs(b.x) - Math.abs(a.x)
  );
}

function stemSlots(count: number, plan?: CompositionPlan | null) {
  const defaults = botanicalSlots(count);
  if (!plan) return defaults;
  const given = new Map<number, StemPlacement>();
  for (const slot of plan.placements ?? []) {
    if (
      !Number.isInteger(slot.index) ||
      slot.index < 0 ||
      slot.index >= count ||
      given.has(slot.index)
    )
      continue;
    if (
      !Object.hasOwn(rows, slot.tier) ||
      ![slot.x, slot.height, slot.lean].every(Number.isFinite)
    )
      continue;
    given.set(slot.index, slot);
  }
  return defaults.map(fallback => {
    const slot =
      given.get(fallback.index) ??
      (given.size ? fallback : shapeSlot(fallback, plan));
    return {
      ...slot,
      x: clamp(slot.x, -1, 1),
      height: clamp(slot.height, 0.65, 1.05),
      lean: clamp(slot.lean, -40, 40),
    };
  });
}
