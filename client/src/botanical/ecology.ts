import { BED_TOP } from "../canvas/garden.ts";
import type { GardenAmbience } from "../sound/ambienceTypes.ts";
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
  | "kite";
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
  };
}

const colors: Record<Species, readonly number[]> = {
  bee: [14, 19, 12],
  butterfly: [17, 13, 19],
  moth: [12, 5, 15],
  songbird: [12, 14, 19],
  swallow: [24, 12, 7],
  frog: [9, 10, 13],
  dragonfly: [24, 8, 25],
  kite: [14, 12, 15],
};
function sprite(species: Species, x: number, y: number, dir: -1 | 1): Critter {
  return {
    species,
    x,
    y,
    dir,
    pose: 0,
    behind: false,
    inks: colors[species].map(i => PALETTE[i]!),
  };
}
type State = "arriving" | "resting" | "travelling" | "leaving" | "crossing";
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
  wanted: boolean;
  since: number;
  next: number;
  agent?: Agent;
}
function bird(s: Species) {
  return s === "songbird" || s === "swallow" || s === "kite";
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
  ];
  const maximum = targetPopulations({ ...censusOf([]), richness: 12 });
  maximum.moth = 1;
  for (let rank = 1; rank <= 4; rank++)
    for (const species of order) {
      if (rank <= maximum[species])
        result.push({ species, rank, wanted: false, since: 0, next: 0 });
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
      if (!a || a.species === "frog" || a.state === "leaving") continue;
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
      if (wanted && bird(slot.species))
        slot.next = Math.max(slot.next, time + 3 + this.random() * 15);
    }
  }
  private enter(species: Species): Agent {
    const dir = this.random() < 0.5 ? 1 : -1;
    const x = dir === 1 ? -10 : this.width + 10;
    let y = this.height * (0.12 + this.random() * 0.18);
    if (species === "frog")
      y = (this.height - 1) * (0.56 + this.random() * 0.4);
    const a: Agent = {
      ...sprite(species, x, y, dir),
      state: "arriving",
      elapsed: 0,
      duration: 0,
      vx: 0,
      vy: 0,
      originX: x,
      originY: y,
      distance: 0,
    };
    if (bird(species)) {
      a.state = "crossing";
      a.behind = species !== "swallow" || this.random() > 0.2;
      a.shadowY = Math.max(
        Math.floor(this.height * BED_TOP),
        (this.height - 1) * (0.48 + 0.44 * this.random()),
      );
      a.duration = (this.width + 20) / (species === "swallow" ? 95 : 56);
      if (species === "kite") a.duration = 25 + 15 * this.random();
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
  private fly(a: Agent, plants: readonly Instance[], dt: number, time: number) {
    if (!plants.length) {
      a.state = "travelling";
      a.y -= dt * 6;
      return;
    }
    let p = plants.find(
      item => item.id === a.target?.id && item.seed === a.target.seed,
    );
    if (!p || (a.state === "resting" && a.elapsed >= a.duration)) {
      const previous = p;
      p = plants[Math.floor(this.random() * plants.length)]!;
      if (previous && previous === p && plants.length > 1)
        p = plants[(plants.indexOf(previous) + 1) % plants.length]!;
      a.target = { id: p.id, seed: p.seed };
      if (a.state !== "arriving") a.state = "travelling";
      a.elapsed = 0;
    }
    const point = crownOf(p);
    if (!Number.isFinite(point.x + point.y)) return;
    // With just one crown, loop above it between visits instead of sticking to it.
    if (plants.length === 1 && a.state === "travelling" && a.elapsed < 1.5) {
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
      a.state = "resting";
      a.duration = 2 + this.random() * 4;
      a.elapsed = 0;
    }
    if (a.state === "resting") {
      a.x += dx;
      a.y += dy;
      a.pose = 0;
      return;
    }
    const step = Math.min(1, (dt * 48) / Math.max(1, distance));
    if (Math.abs(dx) > 1 && (plants.length > 1 || a.elapsed >= 1.5))
      a.dir = dx < 0 ? -1 : 1;
    a.x += step * dx;
    a.y +=
      step * dy +
      dt * 12 * Math.sin(time * 6 + a.originX) * clamp(distance / 16);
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
    a.pose = Math.floor(time * 10 + a.originX) & 1;
    if (a.state === "crossing") {
      a.x += (dt * a.dir * (this.width + 20)) / a.duration;
      a.y += dt * 8 * Math.cos(a.elapsed * 2);
    } else if (a.state === "leaving") a.x += dt * a.dir * 60;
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
        if (!bird(species)) {
          if (time < since + 2 || time < this.admitAt) continue;
          this.admitAt = time + 1.5 + 2.5 * this.random();
        }
        a = this.enter(species);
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
          if (bird(species))
            slot.next =
              time +
              (species === "kite"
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
  ambience(windSpeed: number): GardenAmbience {
    const count = (species: Species) =>
      this.frame.filter(
        c =>
          c.species === species &&
          c.x >= 0 &&
          c.x < this.width &&
          c.y >= 0 &&
          c.y < this.height,
      ).length;
    return {
      wind: Number.isFinite(windSpeed) ? clamp(windSpeed / 1.5) : 0,
      birds: count("songbird") / 3,
      frogs: count("frog") / 2,
      bees: count("bee") / 4,
      blooms: clamp(this.census.stems / 10),
      ember: this.census.ember,
    };
  }
}
