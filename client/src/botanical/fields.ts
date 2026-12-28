import type { GpuAuraJob } from "./press.ts";
import type { BloodContext } from "./bloodWasm.ts";
import { AURA_KINDS, type AuraKind } from "../data/flower-enums.ts";
import { dischargeSlots } from "./auraLight.ts";
import { PALETTE } from "./inks.ts";
import type { Plot } from "./marks.ts";
import { NOISE } from "./noise.ts";
import type { Instance } from "./placement.ts";
import { clamp, dna01, ROOT_X, ROOT_Y, tau } from "./raster.ts";
import { DIST_SIZE, type Silhouette } from "./silhouette.ts";
import { swayOffset } from "./wind.ts";
export type Ramp = readonly [number, number, number, number];
export interface Field {
  kind: AuraKind;
  shape: Silhouette;
  p: Instance;
  R: number;
  T: number;
  ramp: Ramp;
  hues: readonly Ramp[];
  normal: [number, number];
}
export const plume = "plume",
  veil = "veil",
  halo = "halo",
  contour = "contour";
export interface FieldSpec {
  primitive: typeof plume | typeof veil | typeof halo | typeof contour;
  cap: number;
  inks: Ramp;
}

export function stipple(put: Plot, f: Field, spec: FieldSpec, strength = 1) {
  if (put.gpuAura) return put.gpuAura(f, strength);
  if (!put.stipple) throw new Error("Blood botanical kernels not initialized");
  put.stipple(f, strength, spec);
}
// Forward map only the few independent dots and short engraved strokes.
export function onPlate(put: Plot, p: Instance): Plot {
  const { growth, footX, footY, bend, plate } = p,
    reach = plate.reach * growth;
  return (x, y, ink, groundOnly = true) => {
    const up = (ROOT_Y - y) * growth;
    put(
      footX +
        (x - ROOT_X) * growth +
        swayOffset(bend, reach, clamp(up, 0, reach)),
      footY - up,
      ink,
      groundOnly,
    );
  };
}
export function discharge(
  put: Plot,
  shape: Silhouette,
  seed: number,
  T: number,
  mode: "Storm" | "Electric" | "Lightning",
  behind = true,
) {
  const short = mode === "Lightning";
  const slots = dischargeSlots(seed, short ? T * 0.96 : T, mode === "Storm");
  for (const slot of short ? slots.slice(0, 1) : slots) {
    if (!slot.active && !slot.afterglow) continue;
    const { salt } = slot,
      edge = shape.crownEdge[salt % shape.crownEdge.length];
    if (!edge) continue;
    const normal = shape.gradient(edge.x, edge.y);
    let x = edge.x + normal[0] * 2,
      y = edge.y + normal[1] * 2;
    const sign = salt & 1 ? 1 : -1;
    const length = short ? 10 + 6 * dna01(salt, 74) : 18 + 16 * dna01(salt, 74);
    const fading = slot.afterglow;
    for (let j = 0; j * 1.4 < length; j++) {
      const d = shape.at(x, y),
        target = 2 + 3.2 * dna01(salt, Math.floor(j / 3));
      shape.gradient(x, y, normal);
      const nx = normal[0],
        ny = normal[1],
        pull = (target - d) * 0.5;
      const threshold = fading ? (0.46 * (0.32 - slot.age)) / 0.2 : 0.88;
      if (d > 0 && dna01(salt, j + 87) < threshold) {
        put(x, y, PALETTE[fading ? 26 : 12]!, behind);
        if (!fading && j % 3 === 0 && Math.abs(pull) > 0.45)
          put(x + nx, y + ny, PALETTE[j % 2 ? 24 : 26]!, behind);
      }
      x += nx * pull - sign * ny * 1.4;
      y += ny * pull + sign * nx * 1.4;
    }
    if (slot.active && !short)
      for (let k = 0; k < 3; k++) {
        const a = tau * dna01(salt, k + 270);
        put(x + Math.cos(a) * 3, y + Math.sin(a) * 3, PALETTE[24]!, behind);
      }
  }
}

export function createBloodStipple({ blood, noise }: BloodContext) {
  const mem = blood.memory,
    cfg = mem.alloc(24 * 8),
    inks = mem.alloc(20 * 4),
    rowBuffer = mem.buffer();
  interface Grid {
    ptr: number;
    bytes: number;
    bucket: number;
    hasGap: boolean;
    snapshotVersion: number;
    snapshotDirty?: boolean;
    snapshot?: Float32Array;
  }
  const grids = new Map<string, Grid>();
  const shapes = new WeakMap<Uint16Array, number>();
  let nextShape = 0;
  function shapeId(shape: Silhouette) {
    let id = shapes.get(shape.dist);
    if (id === undefined) {
      id = nextShape++;
      shapes.set(shape.dist, id);
    }
    return id;
  }

  // A moving plant uses the single-pass kernel until its pose repeats. The
  // sparse scan records clipped, pre-shake screen positions, not colors or time.
  const lastPose = new Map<string, string>();
  const poses = new Map<
    string,
    { ptr: number; count: number; bytes: number }
  >();
  const stride = 10;
  function candidates(
    key: string,
    rows: number,
    rowCount: number,
    dist: number,
  ) {
    const hit = poses.get(key);
    if (hit) {
      poses.delete(key);
      poses.set(key, hit);
      return hit;
    }
    function scan(ptr: number, capacity: number) {
      return blood.bk_aura_scan(
        cfg,
        24,
        rows,
        rowCount,
        noise,
        NOISE.length,
        dist,
        DIST_SIZE,
        ptr,
        capacity * stride,
      );
    }
    if (poses.size >= 128) evictPose();
    // Most poses fit in one scan. A larger field reports its exact size so
    // we can retry once without copying any candidates across the boundary.
    let capacity = 2048;
    for (;;) {
      const bytes = capacity * stride * 8;
      let ptr: number;
      try {
        ptr = mem.alloc(bytes);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        if (poses.size) evictPose();
        return;
      }
      let count: number;
      try {
        count = scan(ptr, capacity);
      } catch (error) {
        mem.free(ptr, bytes);
        throw error;
      }
      if (count <= capacity) {
        const entry = { ptr, count, bytes };
        poses.set(key, entry);
        return entry;
      }
      mem.free(ptr, bytes);
      capacity = count;
    }
  }
  function evictPose() {
    const oldest = poses.keys().next().value!;
    const entry = poses.get(oldest)!;
    poses.delete(oldest);
    mem.free(entry.ptr, entry.bytes);
  }
  function allocateGrid(bytes: number): Grid {
    for (;;) {
      if (grids.size < 128) {
        try {
          return {
            ptr: mem.alloc(bytes),
            bytes,
            bucket: NaN,
            hasGap: false,
            snapshotVersion: 0,
          };
        } catch (error) {
          if (!grids.size || !(error instanceof RangeError)) throw error;
        }
      }
      // Under memory pressure, recycle the oldest slot before retrying.
      const oldest = grids.keys().next().value!;
      const slot = grids.get(oldest)!;
      grids.delete(oldest);
      if (slot.bytes >= bytes) {
        return {
          ptr: slot.ptr,
          bytes: slot.bytes,
          bucket: NaN,
          hasGap: false,
          snapshotVersion: 0,
        };
      }
      mem.free(slot.ptr, slot.bytes);
    }
  }
  const resident = mem.resident<Uint16Array>(
    DIST_SIZE * 2,
    (ptr, dist) => mem.u16(ptr, DIST_SIZE).set(dist),
    128,
  );
  function heatGridNative(
    f: Field,
    gx: number,
    gy: number,
    gw: number,
    gh: number,
  ) {
    const { p, shape, R, kind, T } = f;
    const speed = p.ambience!.auraSpeed,
      phase = dna01(p.seed, 711),
      bucket = Math.floor((speed ? T / speed : 0) * 15 + phase);
    const id = shapeId(shape);
    const key = `${id}:${kind}:${p.seed}:${R}:${speed}:${gx}:${gy}:${gw}:${gh}`;
    const length = gw * gh * 4;
    const entry = grids.get(key) ?? allocateGrid(length * 4);
    grids.delete(key);
    grids.set(key, entry);
    if (entry.hasGap && entry.bucket === bucket) return entry;
    mem
      .f64(cfg, 13)
      .set([
        gx,
        gy,
        gw,
        gh,
        1.5 * R,
        0.34 * R,
        1,
        speed,
        kind === "Shadow" ? -1 : 1,
        shape.crown.maxY,
        shape.crown.maxY + R,
        (bucket - phase) / 15,
        entry.hasGap ? 1 : 0,
      ]);
    blood.bk_aura_heat(
      resident(shape.dist),
      DIST_SIZE,
      noise,
      NOISE.length,
      cfg,
      13,
      entry.ptr,
      length,
    );
    entry.bucket = bucket;
    entry.hasGap = true;
    entry.snapshotDirty = true;
    return entry;
  }
  const stipple = (
    f: Field,
    strength: number,
    width: number,
    height: number,
    dx: number,
    dy: number,
    slots: number,
    marks: number,
    count: number,
    jobs?: GpuAuraJob[],
  ) => {
    const { kind, shape, p, R, T, ramp, hues } = f,
      { growth, footX, footY, bend, plate } = p,
      b = plate.bounds,
      c = shape.crown;
    const pluming =
        kind === "Flame" || kind === "Shadow" || kind === "Ethereal",
      limit = pluming ? 1.5 * R : R;
    const top = Math.max(
        -dy,
        Math.ceil(footY + (b.minY - ROOT_Y - limit) * growth),
      ),
      bottom = Math.min(
        height - 1 - dy,
        Math.floor(footY + (b.maxY - ROOT_Y + limit) * growth),
      );
    if (top > bottom) return count;
    const rows = jobs ? 0 : rowBuffer(height * 4),
      offsets = jobs
        ? new Int32Array(bottom - top + 1)
        : mem.i32(rows, bottom - top + 1),
      reach = plate.reach * growth;
    let left = width - dx,
      right = -dx - 1;
    for (let y = top; y <= bottom; y++) {
      const sway = swayOffset(bend, reach, clamp(footY - y, 0, reach));
      offsets[y - top] = sway;
      left = Math.min(
        left,
        Math.ceil(footX + sway + (b.minX - ROOT_X - limit) * growth),
      );
      right = Math.max(
        right,
        Math.floor(footX + sway + (b.maxX - ROOT_X + limit) * growth),
      );
    }
    if (right < -dx || left >= width - dx) return count;
    const dist = jobs ? 0 : resident(shape.dist);
    let heat: Grid | undefined;
    let gx = 0,
      gy = 0,
      gw = 0,
      gh = 0,
      grid = 0,
      length = 0;
    if (pluming) {
      gx = Math.floor(b.minX - limit);
      gy = Math.floor(b.minY - limit);
      gw = Math.ceil((b.maxX + limit - gx) / 2) + 2;
      gh = Math.ceil((b.maxY + limit - gy) / 2) + 2;
      length = gw * gh * 4;
      heat = heatGridNative(f, gx, gy, gw, gh);
      grid = heat.ptr;
    }
    const colors = jobs ? new Uint32Array(20) : mem.u32(inks, 20);
    colors.set(ramp);
    let end = 4;
    for (const hue of hues)
      if (hue !== ramp) {
        colors.set(hue, end);
        end += 4;
      }
    const kindIndex = AURA_KINDS.indexOf(kind);
    if (jobs) {
      if (heat?.snapshotDirty) {
        if (!heat.snapshot || heat.snapshot.length < length)
          heat.snapshot = new Float32Array(length);
        // queue.writeBuffer copies synchronously, so the next bucket can reuse it.
        heat.snapshot.set(mem.f32(grid, length));
        heat.snapshotVersion++;
        heat.snapshotDirty = false;
      }
      jobs.push({
        kindIndex,
        left: Math.max(-dx, left),
        right: Math.min(width - 1 - dx, right),
        top,
        bottom,
        footX,
        footY,
        growth,
        dx,
        dy,
        R,
        T,
        strength,
        plateMinY: b.minY,
        crownMinY: c.minY,
        crownMaxY: c.maxY,
        crownCx: c.cx,
        crownCy: c.cy,
        crownHalfW: c.halfW,
        gx,
        gy,
        gw,
        gh,
        rowOffsets: offsets,
        dist: shape.dist,
        heat: heat?.snapshot,
        heatKey: heat,
        heatVersion: heat?.snapshotVersion,
        inks: colors,
      });
      return count;
    }
    mem
      .f64(cfg, 24)
      .set([
        kindIndex,
        width,
        height,
        left,
        right,
        top,
        bottom,
        footX,
        footY,
        growth,
        dx,
        dy,
        R,
        T,
        strength,
        b.minY,
        c.minY,
        c.maxY,
        c.cx,
        c.cy,
        c.halfW,
        gx,
        gy,
        gw,
      ]);
    const n = width * height;
    const plant = `${shapeId(shape)}:${kind}:${p.seed}:${R}:${strength}`;
    const pose = `${plant}:${footX}:${footY}:${growth}:${bend}:${width}:${height}:${dx}:${dy}`;
    if (lastPose.get(plant) === pose || poses.has(pose)) {
      const cached = candidates(pose, rows, bottom - top + 1, dist);
      if (cached) {
        if (!cached.count) return count;
        return blood.bk_aura_eval(
          cfg,
          24,
          cached.ptr,
          cached.count * stride,
          cached.count,
          inks,
          end,
          noise,
          NOISE.length,
          grid,
          length,
          slots,
          n,
          marks,
          n * 2,
          count,
        );
      }
    } else {
      lastPose.delete(plant);
      if (lastPose.size >= 128) lastPose.delete(lastPose.keys().next().value!);
      lastPose.set(plant, pose);
    }
    return blood.bk_aura_stipple(
      cfg,
      24,
      rows,
      bottom - top + 1,
      inks,
      end,
      noise,
      NOISE.length,
      dist,
      DIST_SIZE,
      grid,
      length,
      slots,
      n,
      marks,
      n * 2,
      count,
    );
  };
  return stipple;
}
