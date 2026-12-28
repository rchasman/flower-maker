import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { instantiateBloodSync } from "../botanical/bloodWasm.ts";
import { createBloodGardenSim, type GardenSim } from "./loader.ts";

const blood = instantiateBloodSync(
  readFileSync(
    new URL("../botanical/wasm/botanical_blood.wasm", import.meta.url),
  ),
);
const spray = (heads: number) =>
  `inflorescence: {kind: Spray, head_count: ${heads}}`;

function render(sim: GardenSim) {
  const buf = new Float32Array(sim.render_buffer_size());
  const count = sim.write_to_buffer(buf);
  expect(buf[0]).toBe(count);
  return buf.subarray(2, 2 + count * 5);
}

const footRadius = (r: number) => (r <= 12 ? r : 12 + (r - 12) * 0.14);

function settle(sim: GardenSim, steps = 40) {
  for (let i = 0; i < steps; i++) sim.tick(0);
}

test("upserting a larger spray grows its collider without adding a second body", () => {
  const sim = createBloodGardenSim(blood);
  const gap = footRadius(20) * 2 + 1;
  sim.upsert_flower(7n, spray(1), 10, 20);
  sim.upsert_flower(8n, spray(1), 10 + gap, 20);
  settle(sim);
  expect(render(sim)[1]).toBe(10);
  sim.upsert_flower(7n, spray(7), 10, 20);
  expect(sim.tick(0)).toBe(2);
  settle(sim);
  const data = render(sim);
  expect(data[6]! - data[1]!).toBeCloseTo(footRadius(38) + footRadius(20), 1);
});

test("same-spec upsert moves the original body without restarting bloom", () => {
  const sim = createBloodGardenSim(blood);
  sim.upsert_flower(7n, spray(3), 0, 0);
  sim.tick(0.6);
  sim.upsert_flower(7n, spray(3), 5, 6);
  expect(sim.flower_count()).toBe(1);
  expect([...render(sim)]).toEqual([7, 5, 6, 1, 1]);
});

test("spec updates resize in place and report missing flowers", () => {
  const sim = createBloodGardenSim(blood);
  sim.upsert_flower(7n, spray(1), 10, 20);
  sim.set_body_position(7n, 40, 50);
  expect(sim.update_spec(7n, spray(7))).toBe(true);
  expect(sim.update_spec(8n, spray(7))).toBe(false);
  expect([...render(sim).subarray(0, 3)]).toEqual([7, 40, 50]);
  sim.upsert_flower(8n, spray(1), 67, 50);
  sim.tick(0);
  expect(render(sim)[1]).toBeLessThan(40);
});

test("invalid specs neither add nor move nor shrink a flower", () => {
  const sim = createBloodGardenSim(blood);
  sim.upsert_flower(1n, "[", 3, 4);
  expect(sim.flower_count()).toBe(0);
  sim.upsert_flower(1n, spray(7), 0, 0);
  sim.upsert_flower(1n, "{}", 100, 100);
  expect(sim.update_spec(1n, "[")).toBe(true);
  sim.upsert_flower(2n, spray(1), 27, 0);
  sim.tick(0);
  expect(render(sim)[1]).toBeLessThan(0);
});

test("a wilting flower stays intangible even after pointer release", () => {
  const sim = createBloodGardenSim(blood);
  sim.upsert_flower(1n, spray(1), 0, 0);
  sim.upsert_flower(2n, spray(1), 1, 0);
  sim.wilt_flower(1n);
  sim.hold(1n, false);
  for (let i = 0; i < 30; i++) sim.tick(1 / 60);
  expect([...render(sim).subarray(-5, -2)]).toEqual([2, 1, 0]);
});

test("a held plant crosses another without shoving until released", () => {
  const sim = createBloodGardenSim(blood);
  sim.upsert_flower(1n, spray(1), 0, 0);
  sim.upsert_flower(2n, spray(1), 200, 0);
  sim.tick(0.6);
  sim.tick(0);
  sim.hold(1n, true);
  for (let i = 0; i < 30; i++) {
    sim.set_body_position(1n, (200 * i) / 29, 0);
    sim.tick(1 / 60);
  }
  expect(render(sim)[6]).toBe(200);
  sim.hold(1n, false);
  for (let i = 0; i < 40; i++) sim.tick(1 / 60);
  const data = render(sim);
  expect(data.every(Number.isFinite)).toBe(true);
  expect([...data.subarray(6, 8)]).toEqual([200, 0]);
  expect(Math.hypot(data[6]! - data[1]!, data[7]! - data[2]!)).toBeCloseTo(
    footRadius(20) * 2,
    1,
  );
});

test("newly sprouting flowers nestle aside without shoving established planted flowers", () => {
  const sim = createBloodGardenSim(blood);
  sim.upsert_flower(1n, spray(1), 200, 200);
  sim.tick(0.6);
  sim.tick(0); // Let the fully bloomed flower take root.
  for (let i = 0; i < 12; i++) {
    sim.upsert_flower(BigInt(10 + i), spray(7), 200 + (i % 3) - 1, 200);
  }
  for (let t = 0; t < 120; t++) {
    expect(sim.tick(1 / 60)).toBe(13);
    expect([...render(sim).subarray(0, 5)]).toEqual([1, 200, 200, 1, 1]);
  }
  const data = render(sim);
  for (let i = 1; i < 13; i++) expect(data[i * 5 + 4]).toBe(1);
});

test("all four bed edges clamp feet, not radii, on the next tick", () => {
  const sim = createBloodGardenSim(blood);
  sim.set_bed(0, 100, 400, 300);
  sim.upsert_flower(1n, spray(1), -50, 90);
  sim.upsert_flower(2n, spray(1), 410, 320);
  sim.tick(0.6);
  expect([...render(sim)]).toEqual([1, 0, 100, 1, 1, 2, 400, 300, 1, 1]);
});

test("bloom eases out over 600ms and wilt eases in over 500ms before removal", () => {
  const sim = createBloodGardenSim(blood);
  sim.upsert_flower(0n, spray(1), 10, 20);
  const initial = render(sim);
  expect(initial[3]).toBeCloseTo(0.85);
  expect(initial[4]).toBe(0);
  sim.tick(0.3);
  const bloom = render(sim);
  expect(bloom[3]).toBeCloseTo(0.98125, 5);
  expect(bloom[4]).toBeCloseTo(0.875);
  sim.tick(0.3);
  expect([...render(sim)]).toEqual([0, 10, 20, 1, 1]);
  sim.wilt_flower(0n);
  sim.tick(0.25);
  expect(render(sim)).toEqual(bloom);
  expect(sim.tick(0.25)).toBe(0);
  expect(sim.flower_count()).toBe(0);
  expect(render(sim).length).toBe(0);
  sim.upsert_flower(0n, spray(1), 10, 20);
  expect(render(sim)).toEqual(initial);
});

test("extra heads cap at 2.5x radius and 3x mass against a default plant", () => {
  const sim = createBloodGardenSim(blood);
  const target = footRadius(50) + footRadius(20);
  const startX = target - 4;
  sim.upsert_flower(1n, spray(100), 0, 0);
  sim.upsert_flower(2n, "name: default", startX, 0);
  settle(sim);
  const data = render(sim);
  expect(data[6]! - data[1]!).toBeCloseTo(target, 1);
  // 3:1 mass ratio (1.5 vs 0.5) shifts the lighter plant 3x farther than the heavier one.
  expect(Math.abs((data[6]! - startX) / data[1]!)).toBeCloseTo(3, 1);
});

test("stem thickness and height select a sturdy collider and mass", () => {
  const sim = createBloodGardenSim(blood);
  const target = footRadius(39) + footRadius(20);
  const startX = target - 4;
  sim.upsert_flower(
    1n,
    "structure: {stem: {thickness: 0.6, height: 0.9}}",
    0,
    0,
  );
  sim.upsert_flower(2n, spray(1), startX, 0);
  settle(sim);
  const data = render(sim);
  expect(data[6]! - data[1]!).toBeCloseTo(target, 1);
  // 4:1 mass ratio (2.0 vs 0.5) shifts the delicate plant 4x farther than the sturdy one.
  expect(Math.abs((data[6]! - startX) / data[1]!)).toBeCloseTo(4, 1);
});

test("writes complete records only, with a monotonic frame independent of destination", () => {
  const sim = createBloodGardenSim(blood);
  sim.upsert_flower(7n, spray(1), 10, 20);
  sim.upsert_flower(9n, spray(1), 100, 200);
  const buf = new Float32Array(10).fill(-1);
  expect(sim.write_to_buffer(buf.subarray(0, 9))).toBe(1);
  expect([...buf.subarray(0, 5)]).toEqual([1, 0, 7, 10, 20]);
  expect([...buf.subarray(7)]).toEqual([-1, -1, -1]);
  const header = new Float32Array(2);
  expect(sim.write_to_buffer(header)).toBe(0);
  expect([...header]).toEqual([0, 1]);
  expect(sim.write_to_buffer(new Float32Array(1))).toBe(0);
  sim.remove_flower(7n);
  sim.tick(0.6);
  expect([...render(sim)]).toEqual([9, 100, 200, 1, 1]);
});

test("resizing and detached views preserve live slots, bed and compact animation records", () => {
  const sim = createBloodGardenSim(blood);
  sim.set_bed(0, 0, 10000, 100);
  sim.upsert_flower(1n, spray(1), 0, -10);
  sim.upsert_flower(2n, spray(1), 100, 20);
  sim.tick(0.6);
  sim.remove_flower(1n);
  sim.tick(0);
  for (let i = 3; i <= 70; i++)
    sim.upsert_flower(BigInt(i), spray(1), 100 * i, -5);
  blood.memory.memory.grow(1);
  expect([...render(sim).subarray(0, 5)]).toEqual([2, 100, 20, 1, 1]);
  expect(sim.tick(0.3)).toBe(69);
  const data = render(sim);
  expect(data.length).toBe(69 * 5);
  expect([...data.subarray(0, 5)]).toEqual([2, 100, 20, 1, 1]);
  expect([...data.subarray(-5, -2)]).toEqual([70, 7000, 0]);
  expect(data.at(-1)).toBeCloseTo(0.875);
});
