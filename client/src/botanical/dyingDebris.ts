import { PALETTE } from "./inks.ts";
import { mixInk } from "./lighting.ts";
import type { Plot } from "./marks.ts";
import { grainAt } from "./noise.ts";
import { dna01, hash, tau } from "./raster.ts";
import { DRIED_INK } from "./wilt.ts";

export const DEBRIS_CAP = 160;
export const SHED_STAGES = [0.22, 0.38, 0.54, 0.7] as const;
export interface Debris {
  bornAt: number;
  x: number;
  y: number;
  landY: number;
  drift: number;
  fall: number;
  phase: number;
  leaf: boolean;
  seed: number;
  inks: readonly number[];
  landedAt?: number;
}

// One call per placement per stage, including bouquets (not one per stem).
export function spawnDebris(
  pool: Debris[],
  origin: { x: number; y: number; groundY: number },
  originalRamps: Uint32Array,
  group: number,
  time: number,
  windSpeed: number,
  seed: number,
  isBouquet: boolean,
): void {
  let pieces = 3 + Number(group > 0);
  if (isBouquet) pieces = 7;
  for (let i = 0; i < pieces && pool.length < DEBRIS_CAP; i++) {
    const key = hash(seed ^ (group * 8 + i)),
      u = dna01(key, 1),
      leaf = i % 4 === 3;
    const fresh = originalRamps[(leaf ? 0 : 8) + (key & 3)]!;
    const ochre = mixInk(fresh, PALETTE[14]!, 148);
    const drop = leaf ? 0.25 + 0.38 * dna01(key, 2) : 0;
    pool.push({
      bornAt: time,
      seed: key,
      leaf,
      x: origin.x + (dna01(key, 3) - 0.5) * 14,
      y:
        origin.y +
        drop * (origin.groundY - origin.y) +
        (dna01(key, 4) - 0.5) * 6,
      landY: origin.groundY + (dna01(key, 5) - 0.5) * 14,
      drift: (4 + 38 * Math.max(0, windSpeed)) * (0.75 + 0.5 * u),
      fall: 14 + 14 * u,
      phase: tau * dna01(key, 6),
      inks: [
        fresh,
        ochre,
        mixInk(ochre, DRIED_INK, 142),
        mixInk(DRIED_INK, PALETTE[5]!, 48),
      ],
    });
  }
}
function landingTime(d: Debris) {
  return Math.max(0.25, (d.landY - d.y) / Math.max(1, d.fall));
}
export function stepDebris(pool: Debris[], time: number): void {
  let count = 0;
  for (const d of pool) {
    const age = time - d.bornAt,
      landing = landingTime(d);
    if (age > landing + 1.2) continue;
    if (age >= landing) d.landedAt = d.bornAt + landing;
    pool[count++] = d;
  }
  pool.length = count;
}

type Pose = readonly [number, number][];
const petals: Pose[] = [
  [
    [0, 0],
    [1, 0],
    [0, 1],
  ],
  [
    [0, 0],
    [1, 1],
  ],
  [
    [0, 0],
    [0, 1],
    [-1, 1],
  ],
  [
    [0, 0],
    [1, -1],
  ],
];
const leaves: Pose[] = [
  [
    [0, 0],
    [-1, 0],
    [1, 0],
    [2, -1],
    [0, 1],
  ],
  [
    [0, 0],
    [-1, -1],
    [1, 1],
    [1, 2],
  ],
  [
    [0, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [-1, -2],
  ],
  [
    [0, 0],
    [-1, 1],
    [1, -1],
    [2, -1],
  ],
];
export function appendDebris(
  put: Plot,
  lit: Plot,
  pool: readonly Debris[],
  time: number,
): void {
  for (const d of pool) {
    const age = time - d.bornAt,
      landing = landingTime(d),
      a = Math.min(age, landing);
    if (age < 0 || age > landing + 1.2) continue;
    const x = Math.round(
      d.x + d.drift * a + 4 * (Math.sin(d.phase + 5 * a) - Math.sin(d.phase)),
    );
    const y = Math.round(d.y + d.fall * a);
    if (!Number.isFinite(x + y)) continue;
    const progress = (3 * a) / landing,
      step = Math.min(2, Math.floor(progress));
    const ink = mixInk(
      d.inks[step]!,
      d.inks[step + 1]!,
      Math.round((progress - step) * 256),
    );
    const pose = (d.leaf ? leaves : petals)[Math.floor(d.phase + 7 * a) & 3]!;
    for (const [dx, dy] of pose) {
      if (age < landing) lit(x + dx, y + dy, ink);
      else if (age - landing < 0.8 + 0.4 * grainAt(x + dx, y + dy, d.seed))
        put(x + dx, y + dy, ink, true);
    }
  }
}
