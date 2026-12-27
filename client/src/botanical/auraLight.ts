import { PALETTE } from "./inks.ts";
import { mixInk } from "./lighting.ts";
import { dna01 } from "./raster.ts";

export interface AuraPlantLight {
  readonly ink: number;
  readonly strength: number;
  readonly dir: number;
  readonly lift: number;
  readonly dim: number;
}

export const NO_AURA_LIGHT: AuraPlantLight = {
  ink: PALETTE[13]!,
  strength: 0,
  dir: 16,
  lift: 0,
  dim: 0,
};

export interface DischargeSlot {
  readonly cycle: number;
  readonly salt: number;
  readonly age: number;
  readonly active: boolean;
  readonly afterglow: boolean;
}

/** Shared deterministic timing for Electric and Storm arcs so drawn strikes and plant rim flashes match. */
export function dischargeSlots(
  seed: number,
  time: number,
  storm: boolean,
): readonly DischargeSlot[] {
  const count = storm ? 1 : 2;
  const slots: DischargeSlot[] = [];
  for (let i = 0; i < count; i++) {
    const base = storm ? 3.4 : 1.45;
    const span = storm ? 2.4 : 1.15;
    const period = base + dna01(seed, 601 + i) * span;
    const offset = dna01(seed, 611 + i) * period;
    const shifted = Math.max(0, time + offset);
    const cycle = Math.floor(shifted / period);
    const age = shifted - cycle * period;
    const active = age < 0.12;
    const afterglow = !active && age < 0.32;
    slots.push({
      cycle,
      salt: (seed ^ Math.imul(cycle + 1, 2654435761) ^ (i * 747796405)) >>> 0,
      age,
      active,
      afterglow,
    });
  }
  return slots;
}

export function dischargeFlash(
  time: number,
  seed: number,
  speed: number,
  storm = false,
) {
  let flash = 0;
  for (const slot of dischargeSlots(seed, time * speed, storm)) {
    if (slot.active) return 255;
    if (slot.afterglow)
      flash = Math.max(flash, Math.round((255 * (0.32 - slot.age)) / 0.2));
  }
  return flash;
}

export const PRISM_INKS = [
  PALETTE[20]!,
  PALETTE[13]!,
  PALETTE[8]!,
  PALETTE[24]!,
  PALETTE[28]!,
];

export function auraPlantLight(
  kind: string,
  auraColor: number,
  seed: number,
  time: number,
  speed = 0.6,
): AuraPlantLight {
  if (!kind) return NO_AURA_LIGHT;
  const t = time * speed;
  const flicker = Math.round(
    18 * Math.sin(t * 7.3 + dna01(seed, 630) * 6.28) +
      10 * Math.cos(t * 13.1 + dna01(seed, 631) * 6.28),
  );
  switch (kind) {
    case "Flame":
      return {
        ink: mixInk(PALETTE[14]!, auraColor, 64),
        strength: Math.max(96, Math.min(220, 170 + flicker)),
        dir: 12,
        lift: 200,
        dim: 0,
      };
    case "Frost":
      return {
        ink: mixInk(0xfff4e8c4, auraColor, 56),
        strength: 190,
        dir: 12,
        lift: 220,
        dim: 0,
      };
    case "Electric": {
      const slots = dischargeSlots(seed, t, false);
      const firing = slots.some(s => s.active);
      return {
        ink: mixInk(PALETTE[24]!, auraColor, 48),
        strength: firing ? 220 : 110,
        dir: 16,
        lift: 180,
        dim: 20,
      };
    }
    case "Storm": {
      const slots = dischargeSlots(seed, t, true);
      const firing = slots.some(s => s.active);
      return {
        ink: mixInk(PALETTE[25]!, auraColor, 48),
        strength: firing ? 200 : 90,
        dir: 12,
        lift: 140,
        dim: 50,
      };
    }
    case "Moonlight":
      return {
        ink: mixInk(PALETTE[24]!, auraColor, 48),
        strength: 170,
        dir: 10,
        lift: 200,
        dim: 40,
      };
    case "Solar":
      return {
        ink: mixInk(PALETTE[13]!, auraColor, 48),
        strength: 160,
        dir: 12,
        lift: 200,
        dim: 0,
      };
    case "Prismatic":
    case "Rainbow": {
      const idx = Math.floor(Math.max(0, t * 0.45 + dna01(seed, 640) * 5)) % 5;
      const next = (idx + 1) % 5;
      const frac = Math.floor(((t * 0.45 + dna01(seed, 640) * 5) % 1) * 256);
      return {
        ink: mixInk(PRISM_INKS[idx]!, PRISM_INKS[next]!, Math.max(0, frac)),
        strength: kind === "Prismatic" ? 130 : 105,
        dir: kind === "Prismatic" ? 16 : 10,
        lift: 140,
        dim: 0,
      };
    }
    case "Void":
      return {
        ink: mixInk(PALETTE[25]!, auraColor, 64),
        strength: 120,
        dir: 16,
        lift: 120,
        dim: 110,
      };
    case "Shadow":
      return {
        ink: mixInk(PALETTE[26]!, auraColor, 48),
        strength: 50,
        dir: 12,
        lift: 60,
        dim: 130,
      };
    default:
      return {
        ink: auraColor,
        strength: 80,
        dir: 16,
        lift: 110,
        dim: 0,
      };
  }
}
