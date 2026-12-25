import { expect, test } from "bun:test";
import {
  armFK,
  solveArm,
  worldToArmTarget,
  lerpArmTarget,
  type ArmSpec,
  type Vec3,
} from "./ik.ts";
import {
  cameraTransform,
  computeCellGrid,
  computeFadeBounds,
  projectWorldPoint,
  STAGE_TOP,
  bayerAnchor,
} from "./framing.ts";
import {
  ARM1,
  ARM3,
  beltTravel,
  conveyorState,
  GRIP_HEIGHT,
  HERO_TIME,
  TAKT,
} from "./conveyorTimeline.ts";
import { ARCHETYPES } from "./conveyorTimeline.ts";
import {
  buildFlowerGeometry,
  buildKraftWrapGeometry,
  buildRibbonGeometry,
} from "./flowerGeometry.ts";

const distance = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test("elbow-up FK reconstructs world targets across quadrants and pitches", () => {
  const arm: ArmSpec = { base: [2, 0.4, -1], upper: 1, fore: 0.95, tool: 0.28 };
  for (const dx of [-1, -0.4, 0.4, 1])
    for (const dz of [-1, -0.5, 0, 0.5, 1])
      for (const y of [0, 0.4, 1.1])
        for (const pitch of [-0.3, 0, 0.6]) {
          const world: Vec3 = [2 + dx, y, -1 + dz];
          const target = worldToArmTarget(arm.base, world, pitch, 1);
          const pose = solveArm(arm, target);
          expect(pose.reachable).toBe(true);
          expect(pose.elbow).toBeLessThan(0);
          const fk = armFK(arm, pose);
          expect(distance(fk.tipPos, world)).toBeLessThan(1e-6);
          expect(fk.toolPitch).toBeCloseTo(pitch, 8);
        }
  const a = worldToArmTarget(arm.base, [2.01, 0, -2], 0, 0);
  expect(lerpArmTarget(a, { ...a, yaw: -a.yaw }, 0.5).yaw).toBeCloseTo(
    Math.PI,
    8,
  );
  expect(solveArm(arm, { ...a, r: 3 }).reachable).toBe(false);
});
test("portal clears the copy strip at viewport and parallax extremes", () => {
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [1024, 768],
    [390, 844],
    [2560, 1080],
  ] satisfies [number, number][]) {
    const aspect = width / (height * 0.42);
    for (const x of [-1, 0, 1])
      for (const y of [-1, 0, 1]) {
        const camera = cameraTransform(x, y);
        expect(
          projectWorldPoint([0, 1.3, -0.5], camera, aspect).uvY,
        ).toBeLessThan(STAGE_TOP);
        expect(
          projectWorldPoint(camera.target, camera, aspect).uvX,
        ).toBeCloseTo(0.5, 9);
      }
    const bounds = computeFadeBounds(width, height * 0.42, 16, aspect);
    expect(bounds.copyHalf).toBeCloseTo(width < 560 ? 1 : 496 / width);
    if (width === 2560) expect(bounds.sideHalf).toBeLessThan(1);
  }
  expect(computeCellGrid(101, 45, 1.5)).toEqual({
    cols: 50,
    rows: 22,
    cellCss: 2,
    snapWidth: 100,
    snapHeight: 44,
  });
  expect(bayerAnchor(11, 13)).toBe(43);
});
test("the gap takt offers a finished bouquet while a daisy opens", () => {
  const s = conveyorState(HERO_TIME);
  expect(distance(armFK(ARM3, s.arm3).tipPos, [4, 0.95, 0.85])).toBeLessThan(
    1e-6,
  );
  expect(s.plants.filter(p => p.phase === "offer")).toHaveLength(4);
  const daisy = s.plants.find(
    p => p.phase === "belt" && Math.abs(p.position[0]) < 1e-6,
  )!;
  expect(daisy.archetype).toBe("daisy");
  expect(daisy.bloom).toBeGreaterThan(0.15);
  expect(daisy.bloom).toBeLessThan(0.9);
  expect(s.motes).toHaveLength(48);
  expect(s.plants).toHaveLength(12);
  expect(
    s.bouquets.some(b => b.wrap === 1 && b.ribbon === 1 && b.visible),
  ).toBe(true);
});

test("sculpted meshes have indexed triangles, unit normals and three complete poses", () => {
  const flowers = ARCHETYPES.map(kind => buildFlowerGeometry(kind));
  expect(flowers.map(mesh => Math.max(...mesh.inkRow))).toEqual([2, 3, 1, 4]);
  for (const mesh of [
    ...flowers,
    buildKraftWrapGeometry(),
    buildRibbonGeometry(),
  ]) {
    const count = mesh.partId.length;
    expect(count).toBeGreaterThan(100);
    expect(mesh.budRadius).toBeLessThan(mesh.openRadius);
    expect(mesh.indices.length % 3).toBe(0);
    expect(mesh.indices.length).toBeGreaterThan(count);
    expect(mesh.indices.every(i => i < count)).toBe(true);
    for (const values of [
      mesh.pos0,
      mesh.posHalf,
      mesh.pos1,
      mesh.nrm0,
      mesh.nrmHalf,
      mesh.nrm1,
    ]) {
      expect(values.length).toBe(3 * count);
      expect(values.every(Number.isFinite)).toBe(true);
    }
    for (const normals of [mesh.nrm0, mesh.nrmHalf, mesh.nrm1]) {
      for (let i = 0; i < normals.length; i += 3)
        expect(
          Math.abs(
            1 - Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!),
          ),
        ).toBeLessThan(1e-4);
    }
    for (const [values, min, max] of [
      [mesh.inkRow, 0, 5],
      [mesh.partId, 1, 15],
      [mesh.petalDelay, 0, 0.350001],
      [mesh.colorHeight, 0, 1],
    ] satisfies [Float32Array, number, number][]) {
      expect(values.length).toBe(count);
      expect(values.every(x => x >= min && x <= max)).toBe(true);
    }
  }
});

function gripPoint({
  position: [x, y, z],
  rotation: [pitch, yaw, roll],
}: {
  position: Vec3;
  rotation: Vec3;
}): Vec3 {
  const side = -GRIP_HEIGHT * Math.sin(roll),
    up = GRIP_HEIGHT * Math.cos(roll);
  return [
    x + side * Math.cos(yaw) + up * Math.sin(pitch) * Math.sin(yaw),
    y + up * Math.cos(pitch),
    z - side * Math.sin(yaw) + up * Math.sin(pitch) * Math.cos(yaw),
  ];
}

test("120 Hz: both turrets keep extension reserve and clear moving pockets; tweezers preserve link lengths", () => {
  for (let i = 0; i < 1920; i++) {
    const s = conveyorState(i / 120);
    for (const [spec, pose] of [
      [ARM1, s.arm1],
      [ARM3, s.arm3],
    ] satisfies [ArmSpec, typeof s.arm1][]) {
      expect(pose.reachable).toBe(true);
      expect(pose.extension).toBeLessThanOrEqual(0.96);
      const [, y, z] = armFK(spec, pose).tipPos;
      if (i % 384 < 156) expect(Math.abs(z) >= 0.35 || y >= 0.95).toBe(true);
    }
    for (const tool of [s.portal.left, s.portal.right]) {
      expect(distance(tool.base, tool.elbow)).toBeCloseTo(0.38, 8);
      expect(distance(tool.elbow, tool.tip)).toBeCloseTo(0.38, 8);
    }
  }
});

test("all 12 fixed slots are continuous, open only once and remain attached to tool or pocket", () => {
  let previous = conveyorState(0);
  const loaded = new Set<number>(),
    seated = new Set<number>();
  for (let i = 1; i <= 3 * 1920; i++) {
    const t = i / 120,
      current = conveyorState(t);
    const delta = beltTravel(t) - beltTravel((i - 1) / 120);
    for (const p of current.plants) {
      const prev = previous.plants[p.slot]!;
      if (!p.visible) continue;
      if (prev.visible) {
        expect(distance(prev.position, p.position)).toBeLessThan(0.15);
        expect(p.bloom).toBeGreaterThanOrEqual(prev.bloom);
        expect(p.colour).toBeGreaterThanOrEqual(prev.colour);
        if (p.phase === "belt" && prev.phase === "belt")
          expect(p.position[0] - prev.position[0]).toBeCloseTo(delta, 7);
      }
      if (p.phase === "load") {
        loaded.add(p.slot);
        expect(
          distance(gripPoint(p), armFK(ARM1, current.arm1).tipPos),
        ).toBeLessThan(1e-6);
      }
      if (p.phase === "seat") {
        seated.add(p.slot);
        expect(
          distance(gripPoint(p), armFK(ARM3, current.arm3).tipPos),
        ).toBeLessThan(1e-6);
      }
      if (p.phase === "offer")
        expect(
          distance(
            gripPoint(current.bouquets[Math.floor(p.slot / 4)]!),
            armFK(ARM3, current.arm3).tipPos,
          ),
        ).toBeLessThan(1e-6);
    }
    previous = current;
  }
  expect(loaded.size).toBe(12);
  expect(seated.size).toBe(12);
});

test("every pickup, seat and release meets its stationary support exactly", () => {
  for (let i = 0; i < 4; i++) {
    for (const at of [
      i * TAKT + 0.3,
      i * TAKT + 2.1,
      (i + 6) * TAKT + 1.5,
      (i + 6) * TAKT + 2.65,
      32.2,
      35,
    ]) {
      const before = conveyorState(at - 1e-6).plants[i]!;
      const after = conveyorState(at + 1e-6).plants[i]!;
      expect(before.phase).not.toBe(after.phase);
      expect(distance(before.position, after.position)).toBeLessThan(1e-5);
      expect(distance(before.rotation, after.rotation)).toBeLessThan(1e-5);
    }
    for (const [offset, x] of [
      [0, -3.6],
      [1, -2.4],
      [2, -1.2],
      [3, 0],
      [4, 1.2],
      [5, 2.4],
      [6, 3.6],
    ] satisfies [number, number][]) {
      const p = conveyorState((i + offset) * TAKT + (offset === 0 ? 2.2 : 1.35))
        .plants[i]!;
      expect(distance(p.position, [x, 0, 0])).toBeLessThan(1e-6);
      expect(p.bloom).toBeCloseTo(offset < 4 ? 0.15 : 1, 7);
      expect(p.colour).toBe(offset < 4 ? 0 : 1);
    }
  }
});

test("a 16 second loop advances five pockets and permutes only the pooled generation IDs", () => {
  const canonical = (t: number) => {
    const { plants, bouquets, beltShadows, ...rest } = conveyorState(t);
    const sorted = <T>(items: T[]) =>
      items.map(item => JSON.stringify(item)).sort();
    return {
      ...rest,
      plants: sorted(
        plants.filter(p => p.visible).map(({ slot: _slot, ...p }) => p),
      ),
      bouquets: sorted(bouquets.filter(b => b.visible)),
      beltShadows: sorted(beltShadows),
    };
  };
  for (let i = 0; i < 1920; i++) {
    const t = i / 120;
    expect(beltTravel(t + 16) - beltTravel(t)).toBeCloseTo(6, 9);
    expect(canonical(t + 16)).toEqual(canonical(t));
  }
});

test("the binder seats the four varieties in order, wraps only the fourth, then dispatches the bouquet", () => {
  for (let i = 0; i < 4; i++) {
    const at = TAKT * (i + 6);
    const pick = conveyorState(at + 1.8);
    expect(
      pick.plants.filter(p => p.phase === "seat").map(p => p.archetype),
    ).toEqual([ARCHETYPES[i]!]);
    const after = conveyorState(at + 2.85);
    expect(
      after.plants.filter(p => p.phase === "cradle" && p.visible),
    ).toHaveLength(i + 1);
    expect(after.bouquets[0]!.wrap > 0).toBe(i === 3);
  }
  for (const [step, x] of [
    [1, 4.8],
    [2, 6],
    [3, 7.2],
  ] satisfies [number, number][]) {
    const bouquet = conveyorState(32 + step * TAKT + 1.4).bouquets[0]!;
    expect(bouquet.position[0]).toBeCloseTo(x, 8);
    expect(bouquet.visible).toBe(step !== 3);
  }
});
