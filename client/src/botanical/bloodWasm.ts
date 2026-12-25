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
  if (abi() !== 1) throw new Error("Unsupported botanical Blood ABI");
  return {
    memory,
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
