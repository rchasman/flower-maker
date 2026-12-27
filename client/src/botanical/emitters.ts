import { AURA_KINDS, type AuraKind } from "../data/flower-enums.ts";
import {
  auraPlantLight,
  dischargeFlash,
  dischargeSlots,
  PRISM_INKS,
} from "./auraLight.ts";
import { ROOT_X, ROOT_Y } from "./bake.ts";
import { engravedPlate } from "./canvasPress.ts";
import {
  POINT,
  RAYED,
  SPECTRAL,
  SINK,
  MAX_EMITTERS,
  NO_EMITTERS,
  EMITTER_WORDS,
  type EmitterSet,
} from "./projection.ts";
import type { Instance } from "./placement.ts";
import { clamp } from "./raster.ts";
import { swayOffset } from "./wind.ts";

export {
  MAX_EMITTERS,
  NO_EMITTERS,
  EMITTER_WORDS,
  PLANT_KEY,
  falloff,
  reach,
  turnAt,
  emitInk,
  emitGround,
  emitPlant,
  plantCasts,
  type EmitterSet,
  type Incident,
} from "./projection.ts";

if (PRISM_INKS.length !== 5)
  throw new Error("Emitter ABI requires five prism inks");

// Use nominal strength for selection, never a momentary flash or flicker.
const sources: Record<AuraKind, [base: number, radius: number, mode: number]> =
  {
    Solar: [230, 232, RAYED],
    Flame: [170, 184, POINT],
    Sparkle: [130, 136, POINT],
    Ethereal: [130, 168, POINT],
    Moonlight: [170, 208, POINT],
    Frost: [150, 160, POINT],
    Crystal: [170, 176, POINT],
    Rainbow: [190, 216, SPECTRAL],
    Prismatic: [210, 216, SPECTRAL],
    Aurora: [180, 232, SPECTRAL],
    Nebula: [150, 192, SPECTRAL],
    Electric: [60, 208, POINT],
    Storm: [40, 240, POINT],
    Mist: [85, 148, POINT],
    Void: [190, 176, SINK],
    Shadow: [150, 152, SINK],
  };
interface Candidate {
  p: Instance;
  index: number;
  kind: AuraKind | undefined;
  score: number;
}
// Reject onsets within half a second of any previous discharge in this scene.
// Sampling just before the onset keeps this deterministic when seeking or pausing.
function flashAt(time: number, p: Instance, chosen: Candidate[]) {
  const speed = p.ambience!.auraSpeed,
    storm = p.ambience!.aura === "Storm";
  const flash = dischargeFlash(time, p.seed, speed, storm);
  if (!flash) return 0;
  const age = Math.min(
    ...dischargeSlots(p.seed, time * speed, storm).map(s => s.age),
  );
  const before = time - age / speed - 0.000001;
  for (const other of chosen) {
    if (other.kind !== "Electric" && other.kind !== "Storm") continue;
    const rate = other.p.ambience!.auraSpeed;
    if (
      dischargeSlots(other.p.seed, before * rate, other.kind === "Storm").some(
        s => s.age < 0.5 * rate,
      )
    )
      return 0;
  }
  return flash;
}
export function packEmitters(
  instances: readonly Instance[],
  time: number,
  shakeX = 0,
  shakeY = 0,
  reduced = false,
): EmitterSet {
  const candidates: Candidate[] = [];
  for (const [index, p] of instances.entries()) {
    const a = p.ambience;
    if (!a || p.alpha <= 0 || p.growth <= 0) continue;
    const kind = AURA_KINDS.find(k => k === a.aura);
    if (!kind && (a.aura || !a.bioPattern || !p.pulse)) continue;
    candidates.push({
      p,
      index,
      kind,
      score: (kind ? sources[kind][0] : 150) * p.growth * p.alpha,
    });
  }
  if (!candidates.length) return NO_EMITTERS;
  const byPlacement = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const prev = byPlacement.get(candidate.p.id);
    if (
      !prev ||
      candidate.score > prev.score ||
      (candidate.score === prev.score && candidate.p.seed < prev.p.seed)
    )
      byPlacement.set(candidate.p.id, candidate);
  }
  const chosen = [...byPlacement.values()]
    .sort((a, b) => b.score - a.score || a.p.seed - b.p.seed)
    .slice(0, MAX_EMITTERS)
    .sort((a, b) => a.index - b.index);
  const words = new Int32Array(EMITTER_WORDS),
    owners = new Int32Array(MAX_EMITTERS).fill(-1);
  const ownerIds: string[] = [];
  words[0] = chosen.length;
  words[1] = reduced ? 0 : Math.floor(time * 24) & 255;
  words.set(PRISM_INKS, 2);
  let T = 0,
    dark = 0,
    R = 0,
    G = 0,
    B = 0;
  for (const [i, { p, index, kind }] of chosen.entries()) {
    const a = p.ambience!,
      { growth, plate, seed } = p,
      k = 8 + i * 8;
    const [base, radius, mode] = kind ? sources[kind] : [150, 136, POINT];
    const gx = p.footX + Math.round(shakeX),
      footY = p.footY + Math.round(shakeY),
      groundY = p.groundY + Math.round(shakeY);
    const { crownX, crownY } = engravedPlate(plate, seed, a.bioPattern);
    const up = Math.round((ROOT_Y - crownY) * growth);
    words[k] =
      gx +
      Math.round((crownX - ROOT_X) * growth) +
      swayOffset(p.bend, plate.reach * growth, up);
    words[k + 1] = footY - up;
    words[k + 2] = gx;
    words[k + 3] = groundY;
    const light = auraPlantLight(a.aura, a.auraColor, seed, time, a.auraSpeed);
    words[k + 4] = kind ? light.ink : a.bioColor;
    let strength = base;
    if (!kind)
      strength = Math.trunc(
        (Math.max(0, Math.round(clamp(p.pulse ?? 0) * 255) - 64) * 150) / 191,
      );
    else if (kind === "Flame") strength = light.strength;
    else if (!reduced && (kind === "Electric" || kind === "Storm"))
      strength += Math.round(((250 - base) * flashAt(time, p, chosen)) / 255);
    const nominal = kind === "Electric" || kind === "Storm" ? 112 : base;
    const scale = growth * p.alpha;
    const live = clamp(Math.round(strength * scale), 0, 255);
    const steady = kind ? clamp(Math.round(nominal * scale), 0, 255) : live;
    words[k + 5] = live | (mode << 8) | (steady << 16);
    if (mode === SINK) dark += steady;
    else {
      const inks = mode === SPECTRAL ? PRISM_INKS : [words[k + 4]!];
      const weight = steady / inks.length;
      for (const ink of inks) {
        R += (ink & 255) * weight;
        G += ((ink >> 8) & 255) * weight;
        B += ((ink >> 16) & 255) * weight;
      }
      T += steady;
      if (kind === "Moonlight") dark += steady >> 1;
    }
    const r = clamp(Math.round(radius * (0.4 + 0.6 * growth)), 16, 320);
    words[k + 6] = r * r;
    words[k + 7] = Math.trunc(16777216 / (r * r));
    owners[i] = index;
    ownerIds.push(p.id);
  }
  const L = Math.min(56, T >> 2),
    K = Math.min(72, (dark * 3) >> 3),
    W = L + K;
  const ch = (sum: number) =>
    W ? Math.trunc((L * (T ? sum / T : 0) + K * 4) / W) : 0;
  words[1] = words[1]! | (K << 8);
  words[7] = (W << 24) | (ch(B) << 16) | (ch(G) << 8) | ch(R);
  return { words, owners, ownerIds };
}
