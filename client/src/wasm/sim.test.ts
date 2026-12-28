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

test("upserting a larger spray grows its collider without adding a second body", () => {
  const sim = createBloodGardenSim(blood);
  sim.upsert_flower(7n, spray(1), 10, 20);
  sim.upsert_flower(8n, spray(1), 60, 20);
  sim.tick(0);
  expect(render(sim)[1]).toBe(10);
  sim.upsert_flower(7n, spray(7), 10, 20);
  expect(sim.tick(0)).toBe(2);
  const data = render(sim);
  expect(data[6]! - data[1]!).toBeCloseTo(58);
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
  sim.upsert_flower(8n, spray(1), 90, 50);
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
  sim.upsert_flower(2n, spray(1), 50, 0);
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
  sim.hold(1n, true);
  for (let i = 0; i < 30; i++) {
    sim.set_body_position(1n, (200 * i) / 29, 0);
    sim.tick(1 / 60);
  }
  expect(render(sim)[6]).toBe(200);
  sim.hold(1n, false);
  sim.tick(1 / 60);
  const data = render(sim);
  expect(data.every(Number.isFinite)).toBe(true);
  expect(Math.hypot(data[6]! - data[1]!, data[7]! - data[2]!)).toBeCloseTo(40);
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
  sim.upsert_flower(1n, spray(100), 0, 0);
  sim.upsert_flower(2n, "name: default", 30, 0);
  sim.tick(0);
  const data = render(sim);
  expect(data[1]).toBeCloseTo(-10);
  expect(data[6]).toBeCloseTo(60);
});

test("stem thickness and height select a sturdy collider and mass", () => {
  const sim = createBloodGardenSim(blood);
  sim.upsert_flower(
    1n,
    "structure: {stem: {thickness: 0.6, height: 0.9}}",
    0,
    0,
  );
  sim.upsert_flower(2n, spray(1), 9, 0);
  sim.tick(0);
  const data = render(sim);
  expect(data[1]).toBeCloseTo(-10);
  expect(data[6]).toBeCloseTo(49);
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
