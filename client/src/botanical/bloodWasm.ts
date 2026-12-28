import type { BotanicalKernels } from "./kernels.ts";
let active: BotanicalKernels = {};
export function getKernels() {
  return active;
}
export function setKernels(kernels: BotanicalKernels) {
  active = kernels;
}
export const ABI = 7;
type NumericExport = (...args: number[]) => number;

function isFunction(value: unknown): value is NumericExport {
  return typeof value === "function";
}

function required(exports: WebAssembly.Exports, name: string, arity: number) {
  const fn = exports[name];
  if (!isFunction(fn) || fn.length !== arity)
    throw new Error(`Invalid Blood export: ${name}`);
  return fn;
}

export class BloodMemory {
  constructor(
    readonly memory: WebAssembly.Memory,
    private readonly allocate: NumericExport,
    private readonly release: NumericExport,
  ) {}

  // A reusable high-water allocation. Only offsets survive a memory growth.
  buffer() {
    let ptr = 0,
      capacity = 0;
    return (bytes: number) => {
      if (bytes > capacity) {
        const next = this.alloc(bytes);
        if (ptr) this.free(ptr, capacity);
        ptr = next;
        capacity = bytes;
      }
      return ptr;
    };
  }
  // Fixed-size slots keep eviction independent of the WASM allocator.
  resident<Key>(
    bytes: number,
    upload: (ptr: number, key: Key) => void,
    capacity = 32,
  ) {
    const slots = new Map<Key, number>();
    return (key: Key) => {
      let ptr = slots.get(key);
      if (ptr !== undefined) slots.delete(key);
      else {
        if (slots.size < capacity) {
          try {
            ptr = this.alloc(bytes);
          } catch (error) {
            if (!slots.size) throw error;
            // Keep drawing with the slots that fit in this WASM memory.
            capacity = slots.size;
          }
        }
        if (ptr === undefined) {
          const oldest = slots.keys().next().value!;
          ptr = slots.get(oldest)!;
          slots.delete(oldest);
        }
        upload(ptr, key);
      }
      slots.set(key, ptr);
      return ptr;
    };
  }
  alloc(bytes: number) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 0xffffffff)
      throw new RangeError("Invalid Blood allocation size");
    const ptr = this.allocate(bytes, 16) >>> 0;
    if (!ptr) throw new RangeError("Blood allocation failed");
    return ptr;
  }
  free(ptr: number, bytes: number) {
    this.release(ptr, bytes);
  }
  // Any allocation can grow memory and detach all preceding views.
  u8(ptr: number, len: number) {
    return new Uint8Array(this.memory.buffer, ptr, len);
  }
  u16(ptr: number, len: number) {
    return new Uint16Array(this.memory.buffer, ptr, len);
  }
  u32(ptr: number, len: number) {
    return new Uint32Array(this.memory.buffer, ptr, len);
  }
  i32(ptr: number, len: number) {
    return new Int32Array(this.memory.buffer, ptr, len);
  }
  f32(ptr: number, len: number) {
    return new Float32Array(this.memory.buffer, ptr, len);
  }
  f64(ptr: number, len: number) {
    return new Float64Array(this.memory.buffer, ptr, len);
  }
}

function bindBlood({ exports }: WebAssembly.Instance) {
  if (!(exports.memory instanceof WebAssembly.Memory))
    throw new Error("Missing Blood memory");
  for (const [name, value] of Object.entries(exports))
    if (name.startsWith("bk_") && !isFunction(value))
      throw new Error(`Invalid Blood kernel: ${name}`);
  const memory = new BloodMemory(
    exports.memory,
    required(exports, "blood_alloc", 2),
    required(exports, "blood_free", 2),
  );
  const abi = required(exports, "bk_abi", 0);
  const mix = required(exports, "bk_mix_ink", 3);
  if (exports.__wasm_call_ctors !== undefined)
    required(exports, "__wasm_call_ctors", 0)();
  if (abi() !== ABI) throw new Error("Unsupported botanical Blood ABI");
  return {
    memory,
    bk_silhouette: required(exports, "bk_silhouette", 12),
    bk_engrave: required(exports, "bk_engrave", 20),
    bk_aura_heat: required(exports, "bk_aura_heat", 8),
    bk_aura_scan: required(exports, "bk_aura_scan", 10),
    bk_aura_eval: required(exports, "bk_aura_eval", 16),
    bk_aura_stipple: required(exports, "bk_aura_stipple", 17),
    bk_marks_contact: required(exports, "bk_marks_contact", 13),
    bk_marks_plot: required(exports, "bk_marks_plot", 9),
    bk_marks_finish: required(exports, "bk_marks_finish", 8),
    bk_sim_body_params: required(exports, "bk_sim_body_params", 5),
    bk_sim_step: required(exports, "bk_sim_step", 9),
    bk_shadow: required(exports, "bk_shadow", 13),
    bk_splat: required(exports, "bk_splat", 23),
    bk_ground_stamp: required(exports, "bk_ground_stamp", 19),
    bk_abi: () => abi(),
    bk_mix_ink: (c: number, ink: number, a: number) => mix(c, ink, a) >>> 0,
  };
}

export function instantiateBloodSync(bytes: BufferSource) {
  return bindBlood(new WebAssembly.Instance(new WebAssembly.Module(bytes)));
}

export async function fetchBlood() {
  const response = await fetch(
    new URL("./wasm/botanical_blood.wasm", import.meta.url),
  );
  if (!response.ok) throw new Error(`Blood fetch failed: ${response.status}`);
  const { instance } = await WebAssembly.instantiate(
    await response.arrayBuffer(),
  );
  return bindBlood(instance);
}

export interface BloodContext {
  blood: ReturnType<typeof instantiateBloodSync>;
  noise: number;
  palette: number;
  light: number;
  marks: (bytes: number) => number;
}
