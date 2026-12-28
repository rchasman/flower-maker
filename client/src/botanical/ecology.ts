import { BED_TOP } from "../canvas/garden.ts";
import { crownOf } from "./crown.ts";
import { oklch, PALETTE, unpackRgb } from "./inks.ts";
import type { Instance } from "./placement.ts";
import { clamp, dna01, tau } from "./raster.ts";

export type Species =
  | "bee"
  | "butterfly"
  | "moth"
  | "songbird"
  | "swallow"
  | "frog"
  | "dragonfly"
  | "kite"
  | "ladybug"
  | "bumblebee"
  | "firefly"
  | "snail"
  | "beetle"
  | "hummingbird"
  | "damselfly"
  | "heron";
export interface Critter {
  species: Species;
  x: number;
  y: number;
  dir: -1 | 1;
  pose: number;
  inks: readonly number[];
  behind: boolean;
  shadowY?: number;
}
export interface Census {
  stems: number;
  hues: number;
  luminous: number;
  ember: boolean;
  hasButterflies: boolean;
  richness: number;
}

function mature(p: Instance) {
  return (
    p.part !== "back" &&
    p.part !== "vessel" &&
    (p.onto ?? 0) >= 0.99 &&
    p.alpha > 0 &&
    p.growth > 0
  );
}
export function censusOf(instances: readonly Instance[]): Census {
  const sectors = new Set<number>();
  let stems = 0,
    luminous = 0,
    ember = false,
    hasButterflies = false;
  for (const p of instances) {
    if (!mature(p)) continue;
    stems++;
    const { c, h } = oklch(unpackRgb(p.plate.ramps[9]!));
    sectors.add(c < 0.035 ? -1 : Math.floor((6 * (h + tau)) / tau) % 6);
    const a = p.ambience;
    if (!a) continue;
    if ((a.aura && a.aura !== "None") || a.bioIntensity > 0) luminous++;
    ember ||=
      a.aura === "Flame" ||
      a.aura === "Solar" ||
      a.particles.includes("Embers");
    hasButterflies ||= a.particles.includes("Butterflies");
  }
  const hues = sectors.size;
  return {
    stems,
    hues,
    luminous,
    ember,
    hasButterflies,
    richness: stems + clamp(hues - 1, 0, 2),
  };
}
export function targetPopulations(c: Census): Record<Species, number> {
  const count = (...levels: number[]) =>
    levels.filter(n => c.richness >= n).length;
  const moth = Number(c.luminous > 0 && c.richness >= 3);
  return {
    bee: count(1, 2, 6, 12),
    butterfly: Math.max(0, count(3, 5, 10) - Number(c.hasButterflies) - moth),
    moth,
    songbird: count(5, 8, 12),
    swallow: count(6, 9),
    frog: count(8, 11),
    dragonfly: count(9, 12),
    kite: count(12),
    ladybug: count(2, 7, 15),
    bumblebee: count(4, 10, 18),
    firefly: count(11, 18) + Number(c.luminous > 0 && c.richness >= 4),
    snail: count(6, 14),
    beetle: count(7, 15),
    hummingbird: count(7, 13, 20),
    damselfly: count(10, 17),
    heron: count(16, 24),
  };
}

// Offset morphs by rank, then cycle on return even for single-slot species.
type Morph = readonly [number, number, number];
const colors: Record<Species, readonly Morph[]> = {
  bee: [[14, 19, 12]],
  butterfly: [
    [17, 13, 19],
    [25, 24, 27],
    [13, 12, 15],
    [26, 16, 23],
  ],
  moth: [
    [12, 5, 15],
    [8, 10, 12],
    [14, 22, 20],
  ],
  songbird: [
    [12, 14, 19],
    [25, 24, 15],
    [4, 17, 12],
  ],
  swallow: [[24, 12, 7]],
  frog: [
    [9, 10, 13],
    [14, 15, 12],
  ],
  dragonfly: [
    [24, 25, 7],
    [8, 10, 11],
    [20, 18, 19],
  ],
  kite: [[14, 12, 15]],
  ladybug: [
    [17, 1, 12],
    [14, 2, 13],
  ],
  bumblebee: [[14, 2, 12]],
  firefly: [
    [14, 4, 13],
    [9, 7, 8],
  ],
  snail: [
    [15, 19, 13],
    [10, 11, 8],
  ],
  beetle: [
    [10, 7, 8],
    [26, 27, 24],
    [15, 19, 16],
  ],
  hummingbird: [
    [10, 18, 8],
    [26, 29, 24],
    [15, 17, 13],
  ],
  damselfly: [
    [8, 25, 7],
    [24, 30, 27],
  ],
  heron: [
    [12, 5, 14],
    [24, 7, 12],
  ],
};
function sprite(
  species: Species,
  x: number,
  y: number,
  dir: -1 | 1,
  morph = 0,
): Critter {
  const variants = colors[species];
  return {
    species,
    x,
    y,
    dir,
    pose: 0,
    behind: false,
    inks: variants[morph % variants.length]!.map(i => PALETTE[i]!),
  };
}
type State =
  | "climbing"
  | "descending"
  | "arriving"
  | "resting"
  | "travelling"
  | "leaving"
  | "crossing";
interface Agent extends Critter {
  state: State;
  elapsed: number;
  duration: number;
  vx: number;
  vy: number;
  originX: number;
  originY: number;
  distance: number;
  target?: Pick<Instance, "id" | "seed">;
}
interface Slot {
  species: Species;
  rank: number;
  morph: number;
  wanted: boolean;
  since: number;
  next: number;
  agent?: Agent;
}
function crossingBird(s: Species) {
  return s === "songbird" || s === "swallow" || s === "kite" || s === "heron";
}
function crawler(s: Species) {
  return s === "snail" || s === "beetle" || s === "ladybug";
}
const poseRate: Partial<Record<Species, number>> = {
  hummingbird: 26,
  heron: 1.3,
  snail: 1,
  beetle: 6,
  ladybug: 5,
  firefly: 1.6,
  bumblebee: 8,
  damselfly: 14,
};
function visitPoint(a: Agent, p: Instance, phase: number) {
  if (a.species === "ladybug") {
    if (a.state === "climbing" || a.state === "resting") {
      return {
        x: p.footX,
        y: p.footY - 5 - 2 * Math.sin(phase * 2),
        speed: 12,
        animated: true,
      };
    }
    // Bouquet mouths are raised. Approach and depart via the vessel base.
    const gap = Math.abs(a.x - p.groundX);
    const hop =
      a.state === "descending" ? 0 : 4 * Math.sin(Math.PI * clamp(gap / 10));
    return { x: p.groundX, y: p.groundY - hop, speed: 12, animated: true };
  }
  if (a.species === "damselfly") {
    return {
      x: p.groundX + 12 * Math.sin(phase * 1.6),
      y: p.groundY - 9 + 3 * Math.cos(phase * 2),
      speed: 40,
      animated: true,
    };
  }
  const { x, y } = crownOf(p);
  switch (a.species) {
    case "hummingbird":
      // Face the bloom, even when backing away to keep the bill clear.
      a.dir = x < a.x ? -1 : 1;
      return {
        x: x - a.dir * 6,
        y: y + Math.sin(phase * 5),
        speed: 116,
        animated: true,
      };
    case "bumblebee":
      return {
        x,
        y: y + 2.5 * Math.sin(phase * 3) - 2,
        speed: 29,
        animated: true,
      };
    case "firefly":
      return {
        x: x + 10 * Math.sin(phase),
        y: y + 5 * Math.cos(phase * 1.4) - 6,
        speed: 17,
        animated: true,
      };
    default:
      return { x, y, speed: 48, animated: false };
  }
}
function slots() {
  const result: Slot[] = [];
  const order: Species[] = [
    "bee",
    "butterfly",
    "moth",
    "frog",
    "dragonfly",
    "songbird",
    "swallow",
    "kite",
    "ladybug",
    "bumblebee",
    "firefly",
    "snail",
    "beetle",
    "hummingbird",
    "damselfly",
    "heron",
  ];
  // Luminous flowers unlock fireflies and moths but compete with butterflies.
  const full = { ...censusOf([]), richness: 24 };
  const maximum = targetPopulations({ ...full, luminous: 1 });
  maximum.butterfly = targetPopulations(full).butterfly;
  for (let rank = 1; rank <= 4; rank++)
    for (const species of order) {
      if (rank <= maximum[species])
        result.push({
          species,
          rank,
          morph: rank - 1,
          wanted: false,
          since: 0,
          next: 0,
        });
    }
  return result;
}
function dimension(n: number) {
  return Number.isFinite(n) ? Math.max(1, n) : 1;
}

export class GardenEcology {
  private width = 1;
  private height = 1;
  private census = censusOf([]);
  private surveyAt = -Infinity;
  private admitAt = 0;
  private serial = 0;
  private slots = slots();
  private frame: readonly Critter[] = [];
  private calm = false;
  private random() {
    // dna01 includes 1; keep random array offsets strictly below the length.
    return Math.min(1 - Number.EPSILON, dna01(743, ++this.serial));
  }
  get active() {
    return this.frame.length > 0;
  }
  resize(width: number, height: number) {
    width = dimension(width);
    height = dimension(height);
    if (width === this.width && height === this.height) return;
    const sx = width / this.width,
      sy = height / this.height;
    for (const { agent: a } of this.slots) {
      if (!a) continue;
      a.x *= sx;
      a.y *= sy;
      a.originX *= sx;
      a.originY *= sy;
      a.distance *= sx;
      if (a.shadowY !== undefined)
        a.shadowY = Math.max(Math.floor(height * BED_TOP), a.shadowY * sy);
    }
    this.width = width;
    this.height = height;
  }
  scatter(x0: number, y0: number, x1: number, y1: number, vx: number) {
    if (![x0, y0, x1, y1, vx].every(Number.isFinite)) return;
    const dx = x1 - x0,
      dy = y1 - y0;
    for (const { agent: a } of this.slots) {
      if (
        !a ||
        a.species === "frog" ||
        crawler(a.species) ||
        a.state === "leaving"
      )
        continue;
      const t = clamp(
        ((a.x - x0) * dx + (a.y - y0) * dy) / Math.max(1, dx * dx + dy * dy),
      );
      const rx = a.x - x0 - t * dx,
        ry = a.y - y0 - t * dy;
      const impulse = clamp(1 - Math.hypot(rx, ry) / 44);
      if (!impulse) continue;
      a.vx = clamp(
        a.vx + impulse * (30 * (Math.sign(rx) || a.dir) + clamp(vx, -15, 15)),
        -55,
        55,
      );
      a.vy = Math.max(-65, a.vy - 50 * impulse);
      if (a.state === "resting") a.state = "travelling";
    }
  }
  private survey(instances: readonly Instance[], time: number) {
    this.census = censusOf(instances);
    this.surveyAt = time + 0.5;
    const targets = targetPopulations(this.census);
    for (const slot of this.slots) {
      const wanted = targets[slot.species] >= slot.rank;
      if (slot.wanted === wanted) continue;
      slot.wanted = wanted;
      slot.since = time;
      if (wanted && crossingBird(slot.species))
        slot.next = Math.max(slot.next, time + 3 + this.random() * 15);
    }
  }
  private enter(slot: Slot): Agent {
    const { species } = slot;
    const dir = this.random() < 0.5 ? 1 : -1;
    const x = dir === 1 ? -10 : this.width + 10;
    let y = this.height * (0.12 + this.random() * 0.18);
    if (species === "frog" || crawler(species) || species === "damselfly")
      y = (this.height - 1) * (0.56 + this.random() * 0.4);
    const a: Agent = {
      ...sprite(species, x, y, dir, slot.morph++),
      state: "arriving",
      elapsed: 0,
      duration: 0,
      vx: 0,
      vy: 0,
      originX: x,
      originY: y,
      distance: 0,
    };
    if (crossingBird(species)) {
      a.state = "crossing";
      a.behind = species !== "swallow" || this.random() > 0.2;
      a.shadowY = Math.max(
        Math.floor(this.height * BED_TOP),
        (this.height - 1) * (0.48 + 0.44 * this.random()),
      );
      a.duration = (this.width + 20) / (species === "swallow" ? 95 : 56);
      if (species === "kite") a.duration = 25 + 15 * this.random();
      if (species === "heron") a.duration = 35 + 15 * this.random();
    }
    return a;
  }
  private hop(a: Agent, plants: readonly Instance[]) {
    if (a.state === "resting" && a.elapsed < a.duration) return;
    if (!a.distance) {
      if (a.state !== "leaving") {
        a.state = "travelling";
        if (a.x < 26) a.dir = 1;
        else if (a.x > this.width - 26) a.dir = -1;
        else a.dir = this.random() < 0.5 ? 1 : -1;
      }
      a.originX = a.x;
      a.originY = a.y;
      a.elapsed = 0;
      a.distance = a.dir * (16 + 10 * this.random());
      a.behind = plants.some(
        p => Math.abs(p.footX - a.x - a.distance) < 22 && p.groundY >= a.y,
      );
    }
    const t = clamp(a.elapsed / 0.42);
    a.x = a.originX + t * a.distance;
    a.y = a.originY - 36 * t * (1 - t);
    a.pose = Number(t > 0 && t < 1);
    if (t === 1) {
      a.elapsed = 0;
      a.distance = 0;
      if (a.state !== "leaving") {
        a.state = "resting";
        a.duration = 2 + this.random() * 5;
      }
    }
  }
  private patrol(a: Agent, dt: number) {
    const snail = a.species === "snail";
    if (a.state !== "leaving") {
      if (a.x < 3) a.dir = 1;
      else if (a.x > this.width - 4) a.dir = -1;
    }
    let speed = 14 + 6 * Math.sin(a.elapsed * 3);
    if (snail) speed = a.state === "leaving" ? 7 : 3;
    else a.y = a.originY + 3 * Math.sin(a.elapsed * 1.4);
    a.x += dt * a.dir * speed;
  }
  private fly(a: Agent, plants: readonly Instance[], dt: number, time: number) {
    if (!plants.length) {
      a.state = "travelling";
      if (a.species !== "ladybug") a.y -= dt * 6;
      return;
    }
    let p = plants.find(
      item => item.id === a.target?.id && item.seed === a.target.seed,
    );
    if (
      p &&
      a.species === "ladybug" &&
      a.state === "resting" &&
      a.elapsed >= a.duration
    )
      a.state = "descending";
    if (!p || (a.state === "resting" && a.elapsed >= a.duration)) {
      const previous = p;
      p = plants[Math.floor(this.random() * plants.length)]!;
      if (previous && previous === p && plants.length > 1)
        p = plants[(plants.indexOf(previous) + 1) % plants.length]!;
      a.target = { id: p.id, seed: p.seed };
      if (a.state !== "arriving") a.state = "travelling";
      a.elapsed = 0;
    }
    const phase = time + a.originY;
    const point = visitPoint(a, p, phase);
    if (!Number.isFinite(point.x + point.y)) return;
    // With just one crown, loop above it between visits instead of sticking to it.
    if (
      !point.animated &&
      plants.length === 1 &&
      a.state === "travelling" &&
      a.elapsed < 1.5
    ) {
      point.x += a.dir * 10 * Math.sin((a.elapsed * tau) / 1.5);
      point.y -= 12 * Math.sin((Math.PI * a.elapsed) / 1.5);
    }
    const dx = clamp(point.x, 0, this.width - 1) - a.x,
      dy = clamp(point.y - 2, 0, this.height - 1) - a.y;
    const distance = Math.hypot(dx, dy);
    if (a.state === "resting" && distance > 6) a.state = "travelling";
    if (
      a.state !== "resting" &&
      a.elapsed >= 1.5 &&
      distance < 2 &&
      Math.abs(a.vy) < 2
    ) {
      if (a.species === "ladybug" && a.state !== "climbing") {
        if (a.state === "descending") {
          a.state = "travelling";
          delete a.target;
        } else a.state = "climbing";
        return;
      }
      a.state = "resting";
      a.duration = 2 + this.random() * 4;
      a.elapsed = 0;
    }
    if (a.state === "resting") {
      a.x += dx;
      a.y += dy;
      if (!point.animated) a.pose = 0;
      return;
    }
    const step = Math.min(1, (dt * point.speed) / Math.max(1, distance));
    if (
      a.species !== "hummingbird" &&
      Math.abs(dx) > 1 &&
      (plants.length > 1 || a.elapsed >= 1.5)
    )
      a.dir = dx < 0 ? -1 : 1;
    a.x += step * dx;
    a.y += step * dy;
    if (!point.animated)
      a.y += dt * 12 * Math.sin(time * 6 + a.originX) * clamp(distance / 16);
  }
  private move(
    a: Agent,
    plants: readonly Instance[],
    dt: number,
    time: number,
  ) {
    a.elapsed += dt;
    if (a.species === "frog") {
      this.hop(a, plants);
      return;
    }
    a.pose = Math.floor(time * (poseRate[a.species] ?? 10) + a.originY) & 1;
    if (a.species === "snail" || a.species === "beetle") {
      this.patrol(a, dt);
      return;
    }
    if (a.state === "crossing") {
      a.x += (dt * a.dir * (this.width + 20)) / a.duration;
      if (a.species === "heron") a.y += dt * 3 * Math.cos(a.elapsed * 0.6);
      else a.y += dt * 8 * Math.cos(a.elapsed * 2);
    } else if (a.state === "leaving")
      a.x += dt * a.dir * (a.species === "ladybug" ? 12 : 60);
    else this.fly(a, plants, dt, time);
    a.x += dt * a.vx;
    a.y += dt * a.vy;
    a.vx *= Math.exp(-4 * dt);
    a.vy *= Math.exp(-4 * dt);
  }
  private still(plants: readonly Instance[]) {
    const frame: Critter[] = [];
    for (const p of plants.slice(0, 2)) {
      const { x, y } = crownOf(p);
      if (!Number.isFinite(x + y)) continue;
      frame.push(
        sprite(
          "bee",
          clamp(x, 0, this.width - 1),
          clamp(y - 2, 0, this.height - 1),
          1,
        ),
      );
    }
    if (plants.length && this.census.richness >= 8)
      frame.push(
        sprite("frog", (this.width - 1) * 0.65, (this.height - 1) * 0.8, -1),
      );
    return frame;
  }
  update(
    instances: readonly Instance[],
    width: number,
    height: number,
    dt: number,
    time: number,
    reduced: boolean,
  ): readonly Critter[] {
    this.resize(width, height);
    dt = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0;
    if (!Number.isFinite(time)) time = 0;
    if (this.calm !== reduced) {
      this.calm = reduced;
      this.slots = slots();
      this.surveyAt = -Infinity;
      this.admitAt = time;
    }
    if (time >= this.surveyAt) this.survey(instances, time);
    const plants = instances.filter(mature);
    if (reduced) {
      this.frame = this.still(plants);
      return this.frame;
    }
    const frame: Critter[] = [];
    for (const slot of this.slots) {
      const { species, wanted, since } = slot;
      let a = slot.agent;
      if (!a) {
        if (!wanted || time < slot.next || !plants.length) continue;
        if (!crossingBird(species)) {
          if (time < since + 2 || time < this.admitAt) continue;
          this.admitAt = time + 1.5 + 2.5 * this.random();
        }
        a = this.enter(slot);
        slot.agent = a;
      } else {
        if (
          !wanted &&
          time >= since + 4 &&
          a.state !== "crossing" &&
          a.state !== "leaving"
        ) {
          a.state = "leaving";
          a.dir = a.x < this.width / 2 ? -1 : 1;
        }
        this.move(a, plants, dt, time);
        if (
          (a.state === "crossing" || a.state === "leaving") &&
          (a.dir === 1 ? a.x > this.width + 8 : a.x < -8)
        ) {
          delete slot.agent;
          if (crossingBird(species))
            slot.next =
              time +
              (species === "kite" || species === "heron"
                ? 60 + 90 * this.random()
                : 8 + 17 * this.random());
          continue;
        }
      }
      const { x, y, dir, pose, inks, behind, shadowY } = a;
      frame.push({ species, x, y, dir, pose, inks, behind, shadowY });
    }
    this.frame = frame;
    return frame;
  }
}
