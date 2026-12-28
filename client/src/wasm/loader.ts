import type { BloodContext } from "../botanical/bloodWasm.ts";
import { getKernels, initKernels } from "../botanical/kernels.ts";
import { getNestedValue, parseSpec } from "../lib/utils.ts";
import { FLOATS_PER_FLOWER, HEADER_FLOATS } from "./loop.ts";

export interface GardenSim {
  upsert_flower(
    session_id: bigint,
    spec_yaml: string,
    x: number,
    y: number,
  ): void;
  /** New spec where the flower stands; false when the flower is not in the simulation yet. */
  update_spec(session_id: bigint, spec_yaml: string): boolean;
  wilt_flower(session_id: bigint): void;
  remove_flower(session_id: bigint): void;
  tick(dt: number): number;
  /** Write render data to a Float32Array (SharedArrayBuffer-backed). Returns the flower count. */
  write_to_buffer(buf: Float32Array): number;
  /** Required Float32Array length for render buffer allocation. */
  render_buffer_size(): number;
  /** The rectangle, canvas px, every plant's foot stays inside. */
  set_bed(left: number, top: number, right: number, bottom: number): void;
  /** A held plant passes through the others until it is let go. */
  hold(session_id: bigint, held: boolean): void;
  /** Set the physics body position for a flower (drag interaction). */
  set_body_position(session_id: bigint, x: number, y: number): void;
  flower_count(): number;
}

let simulation: GardenSim | undefined;

export async function loadWasm(): Promise<GardenSim> {
  await initKernels();
  const { blood } = getKernels();
  if (!blood) throw new Error("Garden simulation requires Blood WASM");
  simulation ??= createBloodGardenSim(blood);
  return simulation;
}

// blood/botanical/src/sim.blood: x, y, vx, vy, radius, mass, state, progress, ghost, active.
const SIM_BODY_STRIDE = 10;
const SIM_RENDER_STRIDE = 5;
const ALIVE = 1;
const WILTING = 2;
const ROOTED = 4;

function numeric(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function createBloodGardenSim(blood: BloodContext["blood"]): GardenSim {
  const mem = blood.memory;
  const renderOutBuf = mem.buffer();
  const bedBuf = mem.buffer();
  const paramsOutBuf = mem.buffer();
  const bedPtr = bedBuf(4 * 4);
  const paramsPtr = paramsOutBuf(2 * 4);
  let capacity = 64;
  let bodiesPtr = mem.alloc(capacity * SIM_BODY_STRIDE * 4);
  let renderPtr = 0;
  let renderOutLength = 0;
  let hasBed = 0;
  let frame = 0;
  const sids: bigint[] = [];
  const sidToSlot = new Map<bigint, number>();
  const freeSlots: number[] = [];
  const renderOffsets: number[] = [];
  let highWater = 0;

  function bodies() {
    return mem.f32(bodiesPtr, highWater * SIM_BODY_STRIDE);
  }

  function addSlot(sid: bigint) {
    if (!freeSlots.length && highWater === capacity) {
      const oldPtr = bodiesPtr;
      const oldBytes = capacity * SIM_BODY_STRIDE * 4;
      const next = mem.alloc(oldBytes * 2);
      // Allocation can grow WASM memory. Reacquire both views after it succeeds.
      try {
        mem.f32(next, capacity * SIM_BODY_STRIDE).set(bodies());
      } catch (error) {
        mem.free(next, oldBytes * 2);
        throw error;
      }
      bodiesPtr = next;
      capacity *= 2;
      mem.free(oldPtr, oldBytes);
    }
    const slot = freeSlots.pop() ?? highWater++;
    sids[slot] = sid;
    sidToSlot.set(sid, slot);
    renderOffsets[slot] = -1;
    const offset = slot * SIM_BODY_STRIDE;
    const data = bodies();
    data.fill(0, offset, offset + SIM_BODY_STRIDE);
    data[offset + 9] = 1;
    return slot;
  }

  function release(slot: number) {
    sidToSlot.delete(sids[slot]!);
    freeSlots.push(slot);
  }

  function applySpec(slot: number, spec: Record<string, unknown>) {
    const thickness = numeric(
      getNestedValue(spec, "structure.stem.thickness"),
      0.3,
    );
    const height = numeric(getNestedValue(spec, "structure.stem.height"), 0.5);
    const heads = numeric(getNestedValue(spec, "inflorescence.head_count"), 1);
    blood.bk_sim_body_params(
      thickness,
      height,
      Math.max(1, heads),
      paramsPtr,
      2,
    );
    bodies().set(mem.f32(paramsPtr, 2), slot * SIM_BODY_STRIDE + 4);
  }

  function move(slot: number, x: number, y: number) {
    const data = bodies();
    const offset = slot * SIM_BODY_STRIDE;
    data[offset] = x;
    data[offset + 1] = y;
    data[offset + 2] = 0;
    data[offset + 3] = 0;
  }

  return {
    upsert_flower(sid, yaml, x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const spec = parseSpec(yaml);
      if (!spec) return;
      const slot = sidToSlot.get(sid) ?? addSlot(sid);
      applySpec(slot, spec);
      move(slot, x, y);
    },
    update_spec(sid, yaml) {
      const slot = sidToSlot.get(sid);
      if (slot === undefined) return false;
      const spec = parseSpec(yaml);
      if (spec) applySpec(slot, spec);
      return true;
    },
    wilt_flower(sid) {
      const slot = sidToSlot.get(sid);
      if (slot === undefined) return;
      const offset = slot * SIM_BODY_STRIDE;
      const data = bodies();
      if (data[offset + 6] === WILTING) return;
      data[offset + 6] = WILTING;
      data[offset + 7] = 0;
      data[offset + 8] = 1;
    },
    remove_flower(sid) {
      const slot = sidToSlot.get(sid);
      if (slot === undefined) return;
      bodies()[slot * SIM_BODY_STRIDE + 9] = 0;
      release(slot);
    },
    hold(sid, held) {
      const slot = sidToSlot.get(sid);
      if (slot === undefined) return;
      const offset = slot * SIM_BODY_STRIDE;
      const data = bodies();
      if (held && data[offset + 6] === ROOTED) data[offset + 6] = ALIVE;
      data[offset + 8] = Number(held || data[offset + 6] === WILTING);
    },
    set_body_position(sid, x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const slot = sidToSlot.get(sid);
      if (slot !== undefined) move(slot, x, y);
    },
    set_bed(left, top, right, bottom) {
      const bounds = [left, top, right, bottom];
      if (!bounds.every(Number.isFinite)) return;
      mem.f32(bedPtr, 4).set(bounds);
      hasBed = 1;
    },
    tick(dt) {
      if (!sidToSlot.size) return 0;
      renderPtr = renderOutBuf(capacity * SIM_RENDER_STRIDE * 4);
      const count = blood.bk_sim_step(
        bodiesPtr,
        highWater * SIM_BODY_STRIDE,
        highWater,
        numeric(dt, 0),
        bedPtr,
        4,
        hasBed,
        renderPtr,
        capacity * SIM_RENDER_STRIDE,
      );
      renderOutLength = count * SIM_RENDER_STRIDE;
      const out = mem.f32(renderPtr, renderOutLength);
      for (let i = 0; i < out.length; i += SIM_RENDER_STRIDE) {
        renderOffsets[out[i]!] = i;
      }
      if (count < sidToSlot.size) {
        const data = bodies();
        for (const slot of sidToSlot.values()) {
          if (data[slot * SIM_BODY_STRIDE + 9] === 0) release(slot);
        }
      }
      return count;
    },
    write_to_buffer(buf) {
      if (buf.length < HEADER_FLOATS) return 0;
      const data = bodies();
      // Positions may change between ticks. Only animation comes from the last step.
      const out = mem.f32(renderPtr, renderOutLength);
      let cursor = HEADER_FLOATS;
      for (const [sid, slot] of sidToSlot) {
        if (cursor + FLOATS_PER_FLOWER > buf.length) break;
        const offset = slot * SIM_BODY_STRIDE;
        const record = renderOffsets[slot]!;
        buf[cursor++] = Number(sid);
        buf[cursor++] = data[offset]!;
        buf[cursor++] = data[offset + 1]!;
        buf[cursor++] = record < 0 ? 0.85 : out[record + 3]!;
        buf[cursor++] = record < 0 ? 0 : out[record + 4]!;
      }
      const count = (cursor - HEADER_FLOATS) / FLOATS_PER_FLOWER;
      buf[0] = count;
      buf[1] = frame++;
      return count;
    },
    render_buffer_size: () => HEADER_FLOATS + capacity * FLOATS_PER_FLOWER,
    flower_count: () => sidToSlot.size,
  };
}
