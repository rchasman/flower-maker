import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import type { GrowthMeta } from "../ai/generateFlower.ts";
import { generateSoilBed } from "../botanical/bed.ts";
import { createCanvasPress } from "../botanical/canvasPress.ts";
import { crownOf } from "../botanical/crown.ts";
import {
  SHED_STAGES,
  spawnDebris,
  stepDebris,
  type Debris,
} from "../botanical/dyingDebris.ts";
import { GardenEcology } from "../botanical/ecology.ts";
import { packEmitters } from "../botanical/emitters.ts";
import { unpackRgb } from "../botanical/inks.ts";
import { packLightUniform, type LightMode } from "../botanical/lighting.ts";
import { clamp } from "../botanical/raster.ts";
import type { BloomBurst } from "../botanical/particles.ts";
import { buildGpuMarks, buildMarks } from "../botanical/marks.ts";
import {
  depthScale,
  isPreparedResident,
  pickSingleInstance,
  preparePlacement,
  preparePlacementProgressive,
  updatePreparedTransform,
  roundFoot,
  type PreparedPlacement,
  type Instance,
  type Placement,
} from "../botanical/placement.ts";
import { PlateCache, type SlottedPlate } from "../botanical/plates.ts";
import type { Press, PressFrame, PressView } from "../botanical/press.ts";
import {
  atOnto,
  parsePlantTraits,
  type PlantTraits,
} from "../botanical/traits.ts";
import {
  WILT_DURATION_MS,
  wiltKinematics,
  wiltTraits,
} from "../botanical/wilt.ts";
import { tryCreateWebGpuPress } from "../botanical/webgpuPress.ts";
import { WindState, segmentPointDistance } from "../botanical/wind.ts";
import { BED_TOP, bouquet, plantRadius } from "../canvas/garden.ts";
import {
  createMergeEffect,
  tickMergeEffect,
  type MergeEffectState,
} from "../canvas/MergeEffect.ts";
import type {
  ArrangementFlower,
  ArrangementMeta,
} from "../spacetime/arrangements.ts";
import { gardenBed, setCanvasViewport } from "../spacetime/bridge.ts";
import type { FlowerRenderData } from "../wasm/loop.ts";
import { createGrowthLabels } from "./growthLabels.ts";

type RenderFlower = FlowerRenderData;
export interface FlowerCanvasHandle {
  wiltOut(sid: number): void;
  updateFlowers(pool: readonly RenderFlower[], count: number): void;
  setOntogeny(targets: ReadonlyMap<number, number>): void;
  setGrowthMeta?(meta: ReadonlyMap<number, GrowthMeta>): void;
  setSpecMap(specs: Map<number, string>): void;
  setArrangement(
    sid: number,
    flowers: ArrangementFlower[] | null,
    meta?: ArrangementMeta | null,
  ): void;
}
export interface FlowerCanvasProps {
  selectedId: number | null;
  localGrowthSids?: ReadonlySet<number>;
  windSpeed?: number;
  lightMode?: LightMode;
  onBackgroundClick?: () => void;
  onFlowerClick?: (sid: number) => void;
  onFlowerDrag?: (sid: number, x: number, y: number) => void;
  onFlowerHold?: (sid: number, held: boolean) => void;
  onFlowerDragEnd?: (sid: number, x: number, y: number) => void;
  onMergeDrop?: (
    dragSid: number,
    targetSid: number,
    x: number,
    y: number,
  ) => void;
}

const DRAG_THRESHOLD = 8;
const HIT_PAD = 10;
const MERGE_RANGE = 1.2;
const MERGE_GLOW_DURATION = 2000;
const BLOOM_DURATION = 900;
const GUST_DURATION = 560;
const SHAKE_DURATION = 200;

type Drag = {
  pointer: number;
  touch: boolean;
  hitPad: number;
  dragThreshold: number;
  initialNearby: Map<number, number>;
  sid: number;
  started: boolean;
  rooted: boolean;
  uprooted: boolean;
  tugged: boolean;
  tugX: number;
  tugY: number;
  pullRatio: number;
  lastX: number;
  lastTime: number;
  vx: number;
  originX: number;
  originY: number;
  startX: number;
  startY: number;
  grabX: number;
  grabY: number;
};
type MountedPlacement = {
  placement: Placement;
  prepared?: PreparedPlacement;
  plateDirty: boolean;
  transformDirty: boolean;
};

type Plant = MountedPlacement & {
  base: PlantTraits;
  onto: number;
  bucket: number;
  resolved: boolean;
  foot: RenderFlower;
  wind: WindState;
  glowUntil: number;
  bloomStart: number;
  gustStart: number;
  seen: number;
};

type DyingPlant = MountedPlacement &
  Pick<Plant, "foot" | "base" | "bucket"> & {
    constituentsBase: Placement["constituents"];
    baseBend: number;
    initialGrowth: number;
    startedAt: number;
    shedCount: number;
  };

function petalColor(traits: PlantTraits) {
  const { r, g, b } = unpackRgb(traits.ramps[9]!);
  return (r << 16) | (g << 8) | b;
}

function mountStage(stage: HTMLDivElement, props: () => FlowerCanvasProps) {
  const cache = new PlateCache();
  const recentStemPlates = new Map<number, SlottedPlate>();
  const ecology = new GardenEcology();
  const debris: Debris[] = [];
  const plants = new Map<number, Plant>();
  const dying = new Map<number, DyingPlant>();
  const arrangements = new Map<
    number,
    NonNullable<ReturnType<typeof bouquet>>
  >();
  const effects: MergeEffectState[] = [];
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let targets: ReadonlyMap<number, number> = new Map();
  let lightMode = props().lightMode ?? "archival";
  let pointer: { x: number; y: number } | undefined;
  let pendingSweep:
    | { x0: number; y0: number; x1: number; y1: number }
    | undefined;
  const pending = new Set<Plant>();
  let growthMeta = new Map<number, GrowthMeta>();
  let specs = new Map<number, string>();
  let drag: Drag | null = null;
  let backgroundTap:
    | { pointer: number; x: number; y: number; dragThreshold: number }
    | undefined;
  let dirty = true,
    lastReduced = reduced.matches,
    lastProps = props();
  let revision = 0,
    orderDirty = true,
    lastEvictions = 0,
    overflow = false,
    destroyed = false;
  let press: Press = createCanvasPress();
  let view: PressView = { width: 1, height: 1 },
    ground = new Uint32Array(1);
  let frame: PressFrame = { instances: [] };
  const ordered: MountedPlacement[] = [];
  const instances: Instance[] = [],
    liveInstances: Instance[] = [];
  const amplitudes: number[] = [];
  const bloomBursts: BloomBurst[] = [],
    gustBursts: BloomBurst[] = [];
  let cssW = 0,
    cssH = 0,
    dpr = 0,
    ratioX = 1,
    ratioY = 1;
  let windSpeed = props().windSpeed ?? 0.6,
    time = 0,
    last = performance.now(),
    shakeStart = -Infinity;
  let animation = 0;

  const soilBursts: {
    x: number;
    y: number;
    seed: number;
    startedAt: number;
    intensity: number;
  }[] = [];
  function scatterSoil(x: number, y: number, seed: number, intensity: number) {
    if (reduced.matches) return;
    if (soilBursts.length >= 8) soilBursts.shift();
    soilBursts.push({
      x: x * ratioX,
      y: y * ratioY,
      seed,
      startedAt: performance.now(),
      intensity,
    });
    dirty = true;
  }

  function cancelDrag() {
    const active = drag;
    if (!active) return;
    dirty = true;
    drag = null;
    if (stage.hasPointerCapture(active.pointer))
      stage.releasePointerCapture(active.pointer);
    if (!active.started) return;
    const foot = plants.get(active.sid)?.foot;
    if (foot) {
      foot.x = active.startX;
      foot.y = active.startY;
      props().onFlowerDrag?.(active.sid, foot.x, foot.y);
    }
    props().onFlowerHold?.(active.sid, false);
  }

  const handle: FlowerCanvasHandle = {
    wiltOut(sid) {
      const plant = plants.get(sid);
      if (drag?.sid === sid) cancelDrag();
      if (!plant || reduced.matches) return;
      const { foot, placement } = plant;
      const startedAt = performance.now();
      const constituentsBase = placement.constituents?.slice();
      dying.set(sid, {
        foot: { ...foot },
        prepared: plant.prepared,
        plateDirty: plant.plateDirty,
        transformDirty: true,
        base: placement.traits,
        placement: {
          ...placement,
          constituents: constituentsBase,
          adornment: structuredClone(placement.adornment),
          glow: 0,
        },
        constituentsBase,
        baseBend: placement.bend ?? 0,
        initialGrowth: placement.growth ?? foot.scale,
        startedAt,
        bucket: 0,
        shedCount: 0,
      });
      plants.delete(sid);
      pending.delete(plant);
      arrangements.delete(sid);
      orderDirty = true;
    },
    updateFlowers(pool, count) {
      // The simulation reuses its slots. Only the active prefix belongs to this tick.
      revision++;
      for (let i = 0; i < count; i++) {
        const f = pool[i]!,
          sid = f.sid,
          existing = plants.get(sid);
        if (dying.has(sid)) continue;
        if (existing) {
          const { x, y, scale, alpha } = existing.foot;
          if (
            x !== f.x ||
            y !== f.y ||
            scale !== f.scale ||
            alpha !== f.alpha
          ) {
            Object.assign(existing.foot, f);
            dirty = true;
          }
          existing.seen = revision;
          continue;
        }
        const base = parsePlantTraits(specs.get(sid), sid);
        const target = targets.get(sid);
        const resolved = target !== undefined || specs.has(sid);
        const onto = target === undefined && specs.has(sid) ? 1 : 0.04;
        const bucket = Math.round(onto * 128);
        plants.set(sid, {
          base,
          onto,
          bucket,
          resolved,
          foot: { ...f },
          plateDirty: true,
          transformDirty: true,
          placement: {
            id: String(sid),
            x: roundFoot(f.x * ratioX),
            y: roundFoot(f.y * ratioY),
            traits: atOnto(base, bucket / 128),
            ...arrangements.get(sid),
          },
          wind: new WindState(f.x),
          glowUntil: 0,
          bloomStart: -Infinity,
          gustStart: -Infinity,
          seen: revision,
        });
        orderDirty = true;
      }
      for (const [sid, p] of plants) {
        if (p.seen === revision) continue;
        pending.delete(p);
        plants.delete(sid);
        if (drag?.sid === sid) cancelDrag();
        arrangements.delete(sid);
        orderDirty = true;
      }
    },
    setOntogeny(next) {
      dirty = true;
      targets = next;
      for (const sid of targets.keys()) {
        const p = plants.get(sid);
        if (p) p.resolved = true;
      }
    },
    setGrowthMeta(meta) {
      dirty = true;
      growthMeta = new Map(meta);
    },
    setSpecMap(next) {
      for (const [sid, p] of plants) {
        const spec = next.get(sid);
        if (spec === specs.get(sid)) continue;
        const streaming = targets.has(sid);
        p.base = streaming
          ? parsePlantTraits(spec, sid, p.base)
          : parsePlantTraits(spec, sid);
        if (!streaming && spec !== undefined) {
          pending.delete(p);
          p.onto = 1;
          p.resolved = true;
          p.bucket = 128;
          p.placement.traits = atOnto(p.base, 1);
          p.plateDirty = true;
        } else pending.add(p);
      }
      dirty = true;
      specs = new Map(next);
    },
    setArrangement(sid, flowers, meta) {
      const previous = arrangements.get(sid);
      const group = bouquet(flowers, meta, previous?.constituents);
      if (
        group === previous ||
        (group &&
          previous &&
          group.constituents.length === previous.constituents.length &&
          group.constituents.every(
            (stem, i) => stem === previous.constituents[i],
          ) &&
          JSON.stringify(group.adornment) ===
            JSON.stringify(previous.adornment) &&
          JSON.stringify(group.composition) ===
            JSON.stringify(previous.composition))
      )
        return;
      dirty = true;
      if (group) arrangements.set(sid, group);
      else arrangements.delete(sid);
      const p = plants.get(sid);
      if (p) {
        if (
          drag?.sid === sid &&
          drag.rooted === Boolean(group?.constituents.length)
        )
          cancelDrag();
        p.placement.constituents = group?.constituents;
        p.placement.adornment = group?.adornment;
        p.placement.composition = group?.composition;
        p.plateDirty = true;
      }
    },
  };

  function mergeLimit(extraPad: number) {
    return MERGE_RANGE * plantRadius(cssH) + extraPad;
  }

  function mergeDistance(source: Plant, other: Plant) {
    if (
      other === source ||
      other.onto < 0.99 ||
      other.foot.alpha <= 0 ||
      other.foot.scale <= 0
    )
      return Infinity;
    return Math.hypot(
      other.foot.x - source.foot.x,
      other.foot.y - source.foot.y,
    );
  }

  function nearest(
    source: Plant,
    extraPad: number,
    initialNearby?: Map<number, number>,
  ) {
    if (source.onto < 0.99) return;
    const limit = mergeLimit(extraPad);
    let best = limit;
    let target: Plant | undefined;
    for (const other of plants.values()) {
      const distance = mergeDistance(source, other);
      const sid = other.foot.sid;
      if (distance >= limit) {
        initialNearby?.delete(sid);
        continue;
      }
      const initial = initialNearby?.get(sid);
      if (initial !== undefined && distance >= initial * 0.5) continue;
      if (distance < best) {
        best = distance;
        target = other;
      }
    }
    return target;
  }

  function updateTransform(
    plant: MountedPlacement,
    foot: RenderFlower,
    scale: number,
    growth: number,
    alpha: number,
    lift = 0,
  ) {
    const p = plant.placement;
    const x = roundFoot(foot.x * ratioX, p.x),
      y = roundFoot(foot.y * ratioY - lift, p.y);
    if (scale !== p.scale) {
      p.scale = scale;
      plant.plateDirty = true;
    }
    if (x === p.x && y === p.y && growth === p.growth && alpha === p.alpha)
      return;
    if (y !== p.y) orderDirty = true;
    p.x = x;
    p.y = y;
    p.growth = growth;
    p.alpha = alpha;
    plant.transformDirty = true;
  }

  function rebuild(plant: MountedPlacement, budget: { remaining: number }) {
    const item = plant.placement;
    if ((item.constituents?.length ?? 0) >= 16) {
      const { prepared, complete } = preparePlacementProgressive(
        item,
        cache,
        budget,
        // Overflow frames need exact local plates: the atlas cannot retain
        // enough hits to make progress across successive frames.
        overflow ? undefined : recentStemPlates,
      );
      plant.prepared = prepared;
      plant.plateDirty = !complete;
    } else {
      plant.prepared = preparePlacement(item, cache);
      plant.plateDirty = false;
    }
    if (!dying.has(Number(item.id))) {
      for (const { part, seed, tile, plate } of plant.prepared.instances) {
        if (part !== "rear" && part !== "front") continue;
        recentStemPlates.delete(seed);
        recentStemPlates.set(seed, { tile, plate });
      }
    }
    plant.transformDirty = false;
    orderDirty = true;
  }

  function activePlatesFit(count: number) {
    if (count <= cache.capacity) return true;
    // Multiple placements can reference the same plate, even after its eviction.
    const distinct = new Set<Instance["plate"]>();
    for (const plant of ordered) {
      for (const instance of plant.prepared!.instances) {
        distinct.add(instance.plate);
        if (distinct.size > cache.capacity) return false;
      }
    }
    return true;
  }

  function refreshInstances() {
    if (orderDirty) {
      ordered.length = 0;
      for (const plant of plants.values()) ordered.push(plant);
      for (const plant of dying.values()) ordered.push(plant);
      ordered.sort((a, b) => a.placement.y - b.placement.y);
    }
    // Grow for the active garden, not for historical growth and wilt buckets.
    let count = 0;
    for (const plant of ordered) {
      const stems = plant.placement.constituents?.length ?? 0;
      count += stems ? stems + 2 : 1;
    }
    if (
      count > cache.capacity &&
      press.maxPlates &&
      cache.capacity < press.maxPlates
    ) {
      cache.setCapacity(
        Math.min(press.maxPlates, Math.max(count, cache.capacity * 2)),
      );
      if (overflow) orderDirty = true;
    }
    const bakeBudget = { remaining: 10 };
    let rebuilt = false;
    for (const plant of ordered) {
      if (plant.plateDirty || !plant.prepared) {
        rebuild(plant, bakeBudget);
        rebuilt = true;
      } else if (plant.transformDirty) {
        const { x, y, growth = 1, alpha = 1 } = plant.placement;
        updatePreparedTransform(plant.prepared, x, y, growth, alpha);
        plant.transformDirty = false;
      }
    }
    // Exact bakes can turn shared fallbacks into distinct plates. Recheck
    // capacity each pass and leave any remaining overflow local to this frame.
    if (lastEvictions !== cache.evictions || (overflow && orderDirty)) {
      let pass = 0;
      do {
        const fits = activePlatesFit(count);
        lastEvictions = cache.evictions;
        for (const plant of ordered) {
          if (isPreparedResident(plant.prepared!, cache)) continue;
          orderDirty = true;
          if (!fits) continue;
          rebuild(plant, bakeBudget);
          rebuilt = true;
        }
      } while (++pass < 2 && lastEvictions !== cache.evictions);
    }
    if (!orderDirty) return;
    instances.length = amplitudes.length = 0;
    overflow = false;
    for (const plant of ordered) {
      const prepared = plant.prepared!;
      for (let i = 0; i < prepared.instances.length; i++) {
        const instance = prepared.instances[i]!;
        if (count > cache.capacity && !cache.isResident(instance)) {
          instance.tile = -1;
          overflow = true;
        }
        instances.push(instance);
        amplitudes.push(prepared.amplitudes[i]!);
      }
    }
    if (rebuilt) {
      for (const [seed, stem] of recentStemPlates)
        if (!cache.isResident(stem)) recentStemPlates.delete(seed);
      cache.uploadDirty(press);
    }
    const limit = Math.max(512, instances.length);
    while (recentStemPlates.size > limit)
      recentStemPlates.delete(recentStemPlates.keys().next().value!);
    orderDirty = ordered.some(plant => plant.plateDirty);
  }

  function draw(now: number) {
    lastProps = props();
    lastReduced = reduced.matches;
    dirty = now - shakeStart < SHAKE_DURATION;
    liveInstances.length = bloomBursts.length = gustBursts.length = 0;
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = now;
    if (!reduced.matches) time += dt;
    const sweep = pendingSweep;
    pendingSweep = undefined;
    if (sweep && !reduced.matches) {
      const { x0, y0, x1, y1 } = sweep;
      const vx = clamp((x1 - x0) / Math.max(0.008, dt), -1400, 1400);
      ecology.scatter(
        x0 * ratioX,
        y0 * ratioY,
        x1 * ratioX,
        y1 * ratioY,
        vx * ratioX,
      );
      const radius = plantRadius(cssH);
      const influence = Math.max(52, radius * 1.15);
      for (const p of plants.values()) {
        const held = drag?.started && drag.sid === p.foot.sid;
        if (held || p.foot.alpha <= 0 || p.foot.scale <= 0) continue;
        const dist = segmentPointDistance(
          x0,
          y0,
          x1,
          y1,
          p.foot.x,
          p.foot.y - radius * 0.55,
        );
        if (dist >= influence) continue;
        const fall = (1 - dist / influence) ** 2;
        const deltaV = clamp(vx * 0.032, -26, 26) * fall * p.base.windResponse;
        if (p.wind.impulse(deltaV, time, held, reduced.matches))
          p.gustStart = now;
      }
    }
    const speed = props().windSpeed ?? 0.6;
    windSpeed += (speed - windSpeed) * (1 - Math.exp(-dt * 5));
    if (Math.abs(speed - windSpeed) < 0.001) windSpeed = speed;
    const bed = gardenBed();
    const streamingRate = 1 - Math.exp(-dt * 2.5);
    const bloomRate = 1 - Math.exp(-dt * 4);
    for (const [sid, plant] of plants) {
      const goal = targets.get(sid) ?? (plant.resolved ? 1 : 0.04);
      const previous = plant.onto;
      const gap = goal - previous;
      const finishing = goal >= 0.999;
      if (reduced.matches) plant.onto = goal;
      else {
        if (gap > 0) {
          const rate = finishing ? bloomRate : streamingRate;
          const cap = dt * (finishing ? 0.55 : 0.28);
          plant.onto += gap < 0.0001 ? gap : Math.min(gap * rate, cap);
        }
        // Never ease backwards against the creep while waiting for decisions.
        if (!finishing && targets.has(sid) && plant.onto >= goal - 0.015) {
          const limit = Math.min(goal + 0.06, 0.94);
          if (plant.onto < limit)
            plant.onto = Math.min(limit, plant.onto + dt * 0.018);
        }
      }
      if (!reduced.matches && previous < 0.99 && plant.onto >= 0.99)
        plant.bloomStart = now;
      // Keep easing between bucket changes, including the streaming creep.
      if (plant.onto !== previous || plant.onto < goal) dirty = true;
      if (Math.round(plant.onto * 128) !== plant.bucket) pending.add(plant);
    }
    // FIFO keeps later stems moving even when the first four stream continuously.
    let remaining = 4;
    for (const plant of pending) {
      pending.delete(plant);
      plant.bucket = Math.round(plant.onto * 128);
      plant.placement.traits = atOnto(plant.base, plant.bucket / 128);
      plant.plateDirty = true;
      if (--remaining === 0) break;
    }
    function breathing(seed: number, ambience: Instance["ambience"]) {
      if (!ambience?.bioPattern) return 0;
      const intensity = ambience.bioIntensity;
      if (reduced.matches) return intensity;
      return (
        intensity * (0.65 + 0.35 * Math.sin(time * 2.4 + (seed & 255) * 0.025))
      );
    }
    while (soilBursts.length && now - soilBursts[0]!.startedAt >= 500)
      soilBursts.shift();
    if (reduced.matches) soilBursts.length = 0;
    const soil = soilBursts.map(({ startedAt, ...burst }) => ({
      ...burst,
      age: Math.max(0, now - startedAt) / 1000,
    }));
    for (const plant of plants.values()) {
      const { foot, placement: p, wind, glowUntil, bloomStart, onto } = plant;
      const active = drag?.sid === foot.sid ? drag : undefined;
      updateTransform(
        plant,
        foot,
        depthScale(bed, foot.y, p.scale),
        foot.scale,
        foot.alpha,
        active?.uprooted ? 4 : 0,
      );
      const held = active?.started;
      const lead = p.constituents?.[0] ?? p.traits;
      p.bend = wind.update(
        foot.x,
        time,
        dt,
        !!held,
        windSpeed,
        lead.windResponse,
        reduced.matches,
      );
      p.bend *= 0.15 + 0.85 * onto;
      if (active?.rooted && !active.started && active.pullRatio > 0) {
        const strain = clamp(active.tugX * 0.55, -16, 16);
        const shiver =
          active.pullRatio > 0.5 && !reduced.matches
            ? Math.sin(time * 62) * active.pullRatio
            : 0;
        p.bend = clamp(p.bend + strain + shiver, -16, 16);
        if (!reduced.matches)
          soil.push({
            x: p.x,
            y: p.y,
            seed: plant.base.seed,
            intensity: 0.2,
            age: 0.055 + 0.025 * Math.sin(time * 42),
          });
      }
      p.pulse = breathing(lead.seed, lead.ambience);
      const age = (now - bloomStart) / BLOOM_DURATION;
      const burst =
        !reduced.matches && age < 1 ? 0.45 * Math.sin(Math.PI * age) ** 2 : 0;
      p.glow = Math.max(burst, (glowUntil - now) / MERGE_GLOW_DURATION);
      // Draw once more after expiration to clear the final glow or burst.
      if (age < 1 || now < glowUntil || now - plant.gustStart < GUST_DURATION)
        dirty = true;
    }
    if (reduced.matches && debris.length > 0) debris.length = 0;
    stepDebris(debris, time);
    for (const [sid, d] of dying) {
      const progress = (now - d.startedAt) / WILT_DURATION_MS;
      if (
        reduced.matches ||
        (progress >= 1 && d.shedCount === SHED_STAGES.length)
      ) {
        dying.delete(sid);
        orderDirty = true;
        continue;
      }
      const { wilt, alpha, growth, sag } = wiltKinematics(
        progress,
        d.base.seed,
      );
      const count = d.constituentsBase?.length ?? 0;
      let steps = 16;
      if (count > 24) steps = 4;
      else if (count > 12) steps = 8;
      const bucket = Math.round(wilt * steps);
      const p = d.placement;
      if (bucket !== d.bucket) {
        d.bucket = bucket;
        p.traits = wiltTraits(d.base, bucket / steps);
        p.constituents = d.constituentsBase?.map(c =>
          wiltTraits(c, bucket / steps),
        );
        d.plateDirty = true;
      }
      updateTransform(
        d,
        d.foot,
        depthScale(bed, d.foot.y, p.scale),
        d.initialGrowth * growth,
        alpha,
      );
      p.bend = d.baseBend + sag;
      p.pulse = breathing(p.traits.seed, p.traits.ambience);
    }
    refreshInstances();
    for (let i = 0; i < instances.length; i++) {
      const instance = instances[i]!;
      const sid = Number(instance.id);
      const live = plants.get(sid);
      const fading = dying.get(sid);
      const p = live?.placement ?? fading?.placement;
      if (!p) continue;
      instance.pulse = p.constituents?.length
        ? breathing(instance.seed, instance.ambience)
        : p.pulse;
      instance.glow = p.glow ?? 0;
      instance.bend = (p.bend ?? 0) * amplitudes[i]!;
      const lead =
        instance.part === "single" || instances[i - 1]?.part === "back";
      if (fading) {
        if (!lead) continue;
        const progress = (now - fading.startedAt) / WILT_DURATION_MS;
        while (
          fading.shedCount < SHED_STAGES.length &&
          progress >= SHED_STAGES[fading.shedCount]!
        ) {
          const original = fading.constituentsBase?.[0] ?? fading.base;
          spawnDebris(
            debris,
            { ...crownOf(instance), groundY: instance.groundY },
            original.ramps,
            fading.shedCount,
            time,
            windSpeed,
            instance.seed,
            instance.part !== "single",
          );
          fading.shedCount++;
        }
        continue;
      }
      if (!live) continue;
      liveInstances.push(instance);
      const age = now - live.bloomStart;
      const gustAge = now - live.gustStart;
      const gust = lead && gustAge >= 0 && gustAge < GUST_DURATION;
      if (
        !reduced.matches &&
        (age < BLOOM_DURATION || gust) &&
        instance.ambience &&
        instance.alpha > 0 &&
        instance.growth > 0
      ) {
        const crown = crownOf(instance);
        if (age < BLOOM_DURATION)
          bloomBursts.push({ ...crown, age: age / 1000 });
        if (gust)
          gustBursts.push({
            ...crown,
            age: gustAge / 1000,
            seed: crown.seed ^ 0x54ad,
          });
      }
    }
    for (let i = effects.length - 1; i >= 0; i--) {
      const effect = effects[i]!;
      tickMergeEffect(effect, dt);
      if (!effect.active) effects.splice(i, 1);
    }
    const held = drag?.started ? plants.get(drag.sid) : undefined;
    const extraPad = drag?.touch ? drag.hitPad : 0;
    const target = held
      ? nearest(held, extraPad, drag?.initialNearby)
      : undefined;
    const shake = reduced.matches
      ? 0
      : 2 * Math.max(0, 1 - (now - shakeStart) / SHAKE_DURATION);
    const shakeX = Math.round(shake * Math.sin(now * 0.16)),
      shakeY = Math.round(shake * Math.cos(now * 0.13));
    lightMode = props().lightMode ?? "archival";
    const { width, height } = view;
    const light = packLightUniform({
      mode: lightMode,
      time,
      width,
      height,
      pointerX: Math.round(pointer ? pointer.x * ratioX : width / 2),
      pointerY: Math.round(pointer ? pointer.y * ratioY : height / 2),
    });
    const critters = ecology.update(
      liveInstances,
      view.width,
      view.height,
      dt,
      time,
      reduced.matches,
    );
    let uprooted;
    if (held && drag?.uprooted) {
      const lag = drag.vx * Math.exp(-Math.max(0, now - drag.lastTime) / 115);
      const sway = reduced.matches
        ? 0
        : clamp(-lag * 0.009 + 0.7 * Math.sin(time * 5), -5, 5);
      uprooted = {
        x: held.placement.x,
        y: held.placement.y,
        seed: held.base.seed,
        sway,
      };
    }
    const markOptions = {
      uprooted,
      soilBursts: soil,
      critters,
      debris,
      time,
      light,
      shakeX,
      shakeY,
      effects,
      bloomBursts,
      gustBursts,
      selectedId: props().selectedId?.toString(),
      targetId: target?.placement.id,
      tether:
        held && target
          ? {
              x1: held.placement.x,
              y1: held.placement.y,
              x2: target.placement.x,
              y2: target.placement.y,
            }
          : undefined,
    };
    const emitters = packEmitters(
      instances,
      time,
      shakeX,
      shakeY,
      reduced.matches,
    );
    const fallbackMarks = () => buildMarks(view, instances, markOptions);
    const marks =
      press.kind === "webgpu"
        ? { ...buildGpuMarks(view, instances, markOptions), fallbackMarks }
        : { marks: fallbackMarks() };
    frame = { instances, ...marks, shakeX, shakeY, light, emitters, time };
    press.draw(frame);
    labels.update({
      plants,
      targets,
      specs,
      growthMeta,
      now,
      dt,
      cssW,
      cssH,
      dpr,
      heldSid: held?.foot.sid,
      localSids: props().localGrowthSids,
      reduced: reduced.matches,
    });
  }

  function resize() {
    const w = Math.max(1, stage.clientWidth),
      h = Math.max(1, stage.clientHeight);
    if (cssW === w && cssH === h && dpr === window.devicePixelRatio) return;
    cssW = w;
    cssH = h;
    dpr = window.devicePixelRatio || 1;
    setCanvasViewport(cssW, cssH);
    const scale = Math.max(1, Math.round((dpr * plantRadius(cssH)) / 48));
    const backingW = Math.max(1, Math.round(cssW * dpr)),
      backingH = Math.max(1, Math.round(cssH * dpr));
    const width = Math.max(1, Math.ceil(backingW / scale)),
      height = Math.max(1, Math.ceil(backingH / scale));
    ratioX = width / cssW;
    ratioY = height / cssH;
    view = { width, height, scale };
    ecology.resize(view.width, view.height);
    ground = generateSoilBed(width, height, BED_TOP);
    press.resize(view, ground);
    draw(performance.now());
  }

  function swap(next: Press) {
    const old = press;
    next.canvas.className = "flower-canvas-el";
    next.resize(view, ground);
    if (
      next.maxPlates &&
      next.maxPlates > cache.capacity &&
      instances.length > cache.capacity
    )
      orderDirty = true;
    cache.uploadDirty(next);
    if (next.kind === "canvas" && frame.fallbackMarks) {
      try {
        frame = { ...frame, marks: frame.fallbackMarks() };
      } catch (error) {
        console.warn("Canvas fallback could not rebuild marks", error);
        frame = { ...frame, marks: undefined };
      }
    }
    next.draw(frame);
    old.canvas.replaceWith(next.canvas);
    press = next;
    dirty = true;
    old.destroy();
  }
  async function upgrade(retry: boolean) {
    let candidate: Press | null = null;
    let lost = false;
    try {
      candidate = await tryCreateWebGpuPress(() => {
        lost = true;
        if (destroyed || candidate !== press) return;
        try {
          swap(createCanvasPress());
        } finally {
          if (retry) void upgrade(false);
        }
      });
      if (!candidate) return;
      if (destroyed || lost) {
        candidate.destroy();
        if (retry && !destroyed) void upgrade(false);
        return;
      }
      swap(candidate);
    } catch (error) {
      candidate?.destroy();
      if (!destroyed) {
        cache.uploadDirty(press);
        console.warn("WebGPU press unavailable, keeping Canvas 2D", error);
      }
    }
  }

  function position(e: PointerEvent) {
    const rect = stage.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * cssW) / (rect.width || 1),
      y: ((e.clientY - rect.top) * cssH) / (rect.height || 1),
    };
  }
  function pick(x: number, y: number, hitPad: number) {
    const vx = x * ratioX,
      vy = y * ratioY;
    const { shakeX, shakeY } = frame;
    // Exact hits win over padding; nearest padded foot wins ties in reverse draw order.
    let closest: RenderFlower | undefined;
    let limit = Infinity;
    for (let i = instances.length - 1; i >= 0; i--) {
      const instance = instances[i]!;
      const foot = plants.get(Number(instance.id))?.foot;
      if (!foot) continue;
      const hit = pickSingleInstance(
        instance,
        vx,
        vy,
        shakeX,
        shakeY,
        hitPad * ratioX,
      );
      if (hit === "exact") return foot;
      if (!hit) continue;
      const distance = Math.hypot(x - foot.x, y - foot.y);
      if (distance >= limit) continue;
      closest = foot;
      limit = distance;
    }
    return closest;
  }
  function down(e: PointerEvent) {
    if (!e.isPrimary) return;
    if (drag || backgroundTap || e.button !== 0) return;
    dirty = true;
    pendingSweep = undefined;
    pointer = position(e);
    const { x, y } = pointer;
    const touch = e.pointerType === "touch";
    const hitPad = touch ? Math.max(HIT_PAD, 14) : HIT_PAD;
    const dragThreshold = touch ? Math.max(DRAG_THRESHOLD, 10) : DRAG_THRESHOLD;
    const foot = pick(x, y, hitPad);
    stage.setPointerCapture(e.pointerId);
    if (!foot) {
      backgroundTap = { pointer: e.pointerId, x, y, dragThreshold };
      return;
    }
    const rooted = !plants.get(foot.sid)?.placement.constituents?.length;
    drag = {
      pointer: e.pointerId,
      touch,
      hitPad,
      dragThreshold,
      initialNearby: new Map(),
      rooted,
      uprooted: false,
      tugged: false,
      tugX: 0,
      tugY: 0,
      pullRatio: 0,
      lastX: x,
      lastTime: performance.now(),
      vx: 0,
      sid: foot.sid,
      started: false,
      originX: x,
      originY: y,
      startX: foot.x,
      startY: foot.y,
      grabX: x - foot.x,
      grabY: y - foot.y,
    };
    e.preventDefault();
  }
  function leave() {
    dirty = true;
    pointer = undefined;
  }
  function move(e: PointerEvent) {
    if (!e.isPrimary) return;
    dirty = true;
    const previous = pointer;
    pointer = position(e);
    const { x, y } = pointer;
    if (!drag) {
      if (
        backgroundTap?.pointer === e.pointerId &&
        Math.hypot(x - backgroundTap.x, y - backgroundTap.y) >=
          backgroundTap.dragThreshold
      )
        backgroundTap = undefined;
      if (previous && !reduced.matches && plants.size) {
        pendingSweep ??= { x0: previous.x, y0: previous.y, x1: x, y1: y };
        pendingSweep.x1 = x;
        pendingSweep.y1 = y;
      }
      return;
    }
    if (e.pointerId !== drag.pointer) return;
    const plant = plants.get(drag.sid);
    if (!plant) return cancelDrag();
    const now = performance.now();
    if (drag.rooted) {
      const speed =
        ((x - drag.lastX) * ratioX * 1000) / Math.max(8, now - drag.lastTime);
      drag.vx = 0.45 * drag.vx + 0.55 * speed;
      drag.lastX = x;
      drag.lastTime = now;
    }
    if (!drag.started) {
      drag.tugX = x - drag.originX;
      drag.tugY = y - drag.originY;
      const dist = Math.hypot(drag.tugX, drag.tugY);
      if (dist < drag.dragThreshold) {
        drag.pullRatio = 0;
        return;
      }
      if (drag.rooted) {
        const ripThreshold = drag.touch ? 34 : 28;
        drag.tugged = true;
        drag.pullRatio = clamp(dist / ripThreshold);
        if (dist < ripThreshold) return;
        drag.uprooted = true;
        shakeStart = now;
        scatterSoil(drag.startX, drag.startY, plant.base.seed, 1);
      }
      const limit = mergeLimit(drag.touch ? drag.hitPad : 0);
      for (const other of plants.values()) {
        const distance = mergeDistance(plant, other);
        if (distance < limit) drag.initialNearby.set(other.foot.sid, distance);
      }
      drag.started = true;
      props().onFlowerHold?.(drag.sid, true);
    }
    const { foot } = plant;
    // Keep the local foot current even when pointerup beats the next simulation tick.
    foot.x = x - drag.grabX;
    foot.y = y - drag.grabY;
    // A pointer can leave and re-enter range between preview frames.
    const limit = mergeLimit(drag.touch ? drag.hitPad : 0);
    for (const sid of drag.initialNearby.keys()) {
      const other = plants.get(sid);
      if (!other || mergeDistance(plant, other) >= limit)
        drag.initialNearby.delete(sid);
    }
    props().onFlowerDrag?.(drag.sid, foot.x, foot.y);
  }
  function up(e: PointerEvent) {
    dirty = true;
    if (backgroundTap?.pointer === e.pointerId) {
      const tap = backgroundTap;
      backgroundTap = undefined;
      if (e.type !== "pointerup" || !e.isPrimary) return;
      const { x, y } = position(e);
      if (Math.hypot(x - tap.x, y - tap.y) < tap.dragThreshold)
        props().onBackgroundClick?.();
      return;
    }
    if (!drag || e.pointerId !== drag.pointer) return;
    if (e.type !== "pointerup") {
      cancelDrag();
      return;
    }
    // A quick flick can end before the browser delivers its final move.
    const release = position(e);
    if (release.x !== pointer?.x || release.y !== pointer?.y) move(e);
    if (!drag) return;
    const { sid, started, touch, hitPad, tugged, tugX, tugY, uprooted } = drag;
    const initialNearby = drag.initialNearby;
    drag = null;
    if (stage.hasPointerCapture(e.pointerId))
      stage.releasePointerCapture(e.pointerId);
    if (!started) {
      if (tugged) {
        const impulse = Math.abs(tugX) > 1 ? -2 * tugX : -tugY;
        plants.get(sid)?.wind.impulse(impulse, time, false, reduced.matches);
      } else props().onFlowerClick?.(sid);
      return;
    }
    const source = plants.get(sid);
    if (!source) return;
    const target = nearest(source, touch ? hitPad : 0, initialNearby),
      merge = props().onMergeDrop;
    if (!target || !merge) {
      if (uprooted)
        scatterSoil(source.foot.x, source.foot.y, source.base.seed, 0.4);
      props().onFlowerHold?.(sid, false);
      props().onFlowerDragEnd?.(sid, source.foot.x, source.foot.y);
      return;
    }
    const { x, y } = target.foot;
    shakeStart = performance.now();
    target.glowUntil = shakeStart + MERGE_GLOW_DURATION;
    if (!reduced.matches) {
      const tint = (p: Plant) =>
        petalColor(p.placement.constituents?.[0] ?? p.placement.traits);
      const reach =
        instances.find(p => p.id === target.placement.id && p.part !== "back")
          ?.plate.reach ?? 80;
      effects.push(
        createMergeEffect(
          x * ratioX,
          y * ratioY - reach * 0.75,
          tint(source),
          tint(target),
        ),
      );
    }
    // Merging bodies stay held until the simulation removes them or the merge fails.
    merge(sid, target.foot.sid, x, y);
  }

  press.canvas.className = "flower-canvas-el";
  stage.appendChild(press.canvas);
  const labels = createGrowthLabels(stage);
  resize();
  void upgrade(true);
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  stage.addEventListener("pointerdown", down);
  stage.addEventListener("pointermove", move);
  stage.addEventListener("pointerleave", leave);
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);
  stage.addEventListener("lostpointercapture", up);
  function tick(now: number) {
    animation = requestAnimationFrame(tick);
    if (dpr !== window.devicePixelRatio) resize();
    else if (
      dirty ||
      orderDirty ||
      pending.size > 0 ||
      drag?.started ||
      pendingSweep ||
      lastProps !== props() ||
      lastReduced !== reduced.matches ||
      // Ecology needs time to spawn critters even when the wind is still.
      (!reduced.matches && (plants.size > 0 || ecology.active)) ||
      dying.size > 0 ||
      debris.length > 0 ||
      soilBursts.length > 0 ||
      labels.size > 0 ||
      effects.length ||
      lightMode !== (props().lightMode ?? "archival") ||
      (lightMode !== "archival" && lightMode !== "backlight")
    )
      draw(now);
    else last = now;
  }
  animation = requestAnimationFrame(tick);
  return {
    handle,
    destroy() {
      destroyed = true;
      cancelAnimationFrame(animation);
      observer.disconnect();
      cancelDrag();
      stage.removeEventListener("pointerdown", down);
      stage.removeEventListener("pointermove", move);
      stage.removeEventListener("pointerleave", leave);
      stage.removeEventListener("pointerup", up);
      stage.removeEventListener("pointercancel", up);
      stage.removeEventListener("lostpointercapture", up);
      dying.clear();
      debris.length = 0;
      labels.destroy();
      press.destroy();
    },
  };
}

export const FlowerCanvas = forwardRef<FlowerCanvasHandle, FlowerCanvasProps>(
  function FlowerCanvas(props, ref) {
    const container = useRef<HTMLDivElement>(null);
    const current = useRef(props);
    const runtime = useRef<ReturnType<typeof mountStage> | null>(null);
    useLayoutEffect(() => {
      current.current = props;
    });
    useLayoutEffect(() => {
      const stage = mountStage(container.current!, () => current.current);
      runtime.current = stage;
      return () => {
        runtime.current = null;
        stage.destroy();
      };
    }, []);
    useImperativeHandle(ref, () => runtime.current!.handle, []);
    return (
      <div
        className="flower-canvas-stage"
        role="region"
        aria-label="Flower garden bed. Use the Stems panel to inspect, combine, or remove flowers with a keyboard."
        ref={container}
      />
    );
  },
);
