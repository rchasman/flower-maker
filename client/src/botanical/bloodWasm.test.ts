import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { bloodHashes } from "../../../scripts/stamp-blood.ts";
import { instantiateBloodSync } from "./bloodWasm.ts";
import { getKernels, initKernels, loadKernels } from "./kernels.ts";
import { mixInk } from "./lighting.ts";
import { hash } from "./raster.ts";
import stamp from "./wasm/botanical_blood.json";

const bytes = readFileSync(
  new URL("./wasm/botanical_blood.wasm", import.meta.url),
);

test("the bundled Blood library has no host dependencies and matches its sources", () => {
  expect(
    WebAssembly.Module.imports(new WebAssembly.Module(bytes)),
  ).toHaveLength(0);
  expect(stamp).toMatchObject(bloodHashes());
  expect(stamp.bloodVersion).toStartWith("blood ");
});

test("preload installs ABI 1 once and its mixer matches the TS oracle", async () => {
  const blood = getKernels().blood;
  if (!blood) throw new Error("Missing Blood preload");
  await initKernels();
  expect(getKernels().blood).toBe(blood);
  expect(blood.bk_abi()).toBe(1);
  for (let i = 0; i < 256; i++) {
    const c = hash(i + 1),
      ink = hash(i + 257),
      a = hash(i + 513) % 257;
    expect(blood.bk_mix_ink(c, ink, a)).toBe(mixInk(c, ink, a));
  }
});

test("scratch views follow the current memory after growth", () => {
  const { memory } = instantiateBloodSync(bytes);
  const p = memory.alloc(32);
  try {
    memory.u32(p, 1)[0] = 0xffffffff;
    memory.f64(p + 8, 1)[0] = 0.75;
    memory.f32(p + 16, 1)[0] = 1.25;
    memory.memory.grow(1);
    expect(memory.u8(p, 1)[0]).toBe(255);
    expect(memory.u16(p, 1)[0]).toBe(65535);
    expect(memory.i32(p, 1)[0]).toBe(-1);
    expect(memory.f64(p + 8, 1)[0]).toBe(0.75);
    expect(memory.f32(p + 16, 1)[0]).toBe(1.25);
  } finally {
    memory.free(p, 32);
  }
});

test("an incompatible module falls back to TS without replacing the installed backend", async () => {
  const active = getKernels();
  const empty = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
  const fallback = await loadKernels(async () => instantiateBloodSync(empty));
  expect(fallback).toEqual({});
  expect(getKernels()).toBe(active);
});
