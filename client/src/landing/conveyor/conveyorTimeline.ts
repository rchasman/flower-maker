import {
  armFK,
  lerp,
  lerpArmTarget,
  solveArm,
  smootherstep,
  worldToArmTarget,
  type ArmPose,
  type ArmSpec,
  type ToolTarget,
  type Vec3,
} from "./ik.ts";

export const LOOP_SECONDS = 16;
export const TAKT = 3.2;
export const TAKTS_PER_LOOP = 5;
export const MOVE_DURATION = 1.3;
export const PITCH = 1.2;
export const SLAT_PITCH = 0.15;
export const HERO_TIME = 1.85;
export const GRIP_HEIGHT = 0.42;
export const ROLLER_RADIUS = 0.2;
export const ARM1: ArmSpec = {
  base: [-4.05, 0.45, -1.15],
  upper: 1,
  fore: 0.95,
  tool: 0.28,
};
export const ARM3: ArmSpec = { ...ARM1, base: [4.05, 0.45, -1.15] };
export const RISER: Vec3 = [-4.35, 0, 0.75];
export const CRADLE: Vec3 = [4.35, 0, 0.75];
export type Archetype = "tulip" | "ranunculus" | "daisy" | "iris";
export const ARCHETYPES: readonly Archetype[] = [
  "tulip",
  "ranunculus",
  "daisy",
  "iris",
];
export const ORDER: readonly (Archetype | "gap")[] = [...ARCHETYPES, "gap"];
const mod = (x: number, n: number) => x - n * Math.floor(x / n);
const ease = (t: number, a: number, b: number) =>
  smootherstep((t - a) / (b - a));
export function beltTravel(t: number) {
  const n = Math.floor(t / TAKT);
  return PITCH * (n - 1 + smootherstep((t - n * TAKT) / MOVE_DURATION));
}
export function stopKick(local: number) {
  const dt = Math.max(0, local - MOVE_DURATION);
  return (
    0.055 * Math.sin(dt * 14) * Math.exp(-dt * 5) * (1 - ease(local, 1.9, 2.1))
  );
}

type Key = [time: number, target: ToolTarget];
function sample(keys: Key[], local: number) {
  for (let i = 1; i < keys.length; i++) {
    const [end, b] = keys[i]!;
    if (local <= end) {
      const [start, a] = keys[i - 1]!;
      return lerpArmTarget(a, b, ease(local, start, end));
    }
  }
  return keys[keys.length - 1]![1];
}
const target = (
  arm: ArmSpec,
  x: number,
  y: number,
  z: number,
  grip = 0,
  pitch = 0,
) => worldToArmTarget(arm.base, [x, y, z], pitch, grip);
const raised = (point: ToolTarget, y: number) => ({ ...point, y, grip: 1 });
const back = (point: ToolTarget) => ({ ...point, r: 0.58, grip: 0 });
const feeder = target(ARM1, -3.6, GRIP_HEIGHT, 0);
const riser = target(ARM1, RISER[0], GRIP_HEIGHT, RISER[2]);
const binder = target(ARM3, 3.6, GRIP_HEIGHT, 0);
const cradle = target(ARM3, CRADLE[0], GRIP_HEIGHT, CRADLE[2]);
const offer = target(ARM3, 4, 0.95, 0.85, 1, -Math.PI / 10);
const feederKeys: Key[] = [
  [0, { ...back(feeder), y: 1.05 }],
  [0.15, { ...riser, y: 1.05 }],
  [0.26, riser],
  [0.3, { ...riser, grip: 1 }],
  [0.8, raised(riser, 1.1)],
  [1.5, raised(feeder, 1.1)],
  [2, raised(feeder, GRIP_HEIGHT)],
  [2.1, feeder],
  [2.5, back(feeder)],
  [TAKT, { ...back(feeder), y: 1.05 }],
];
const offerKeys: Key[] = [
  [0, cradle],
  [0.2, { ...cradle, grip: 1 }],
  [0.9, raised(cradle, 0.95)],
  [1.5, offer],
  [2.2, offer],
  [2.62, raised(binder, 1.02)],
  [2.9, { ...binder, grip: 1 }],
  [3, binder],
  [TAKT, back(binder)],
];

/** YXZ Euler order. The fan is a local roll around the stem grip, not a translation of the tip. */
interface Transform {
  position: Vec3;
  rotation: Vec3;
}
export interface PlantState extends Transform {
  slot: number;
  archetype: Archetype;
  visible: boolean;
  opacity: number;
  bloom: number;
  colour: number;
  phase: "riser" | "load" | "belt" | "seat" | "cradle" | "offer" | "outgoing";
}
export interface BouquetState extends Transform {
  visible: boolean;
  opacity: number;
  wrap: number;
  ribbon: number;
}
export interface MoteState {
  position: Vec3;
  opacity: number;
  size: number;
}
const seats: Vec3[] = [
  [-0.105, 0, -0.03],
  [-0.035, 0, 0.04],
  [0.035, 0, -0.055],
  [0.105, 0, 0.025],
];
const fan = (i: number) => (1.5 - i) * 0.17;
const seatKeys = seats.map(([x, , z], i): Key[] => {
  const seat = target(
    ARM3,
    CRADLE[0] + x - GRIP_HEIGHT * Math.sin(fan(i)),
    GRIP_HEIGHT * Math.cos(fan(i)),
    CRADLE[2] + z,
  );
  return [
    [0, back(binder)],
    [1.3, back(binder)],
    [1.45, binder],
    [1.5, { ...binder, grip: 1 }],
    [1.9, raised(binder, 1.04)],
    [2.4, raised(seat, 1.04)],
    [2.6, { ...seat, grip: 1 }],
    [2.65, seat],
    [2.9, back(seat)],
    [TAKT, i === 3 ? cradle : back(binder)],
  ];
});
function rotate([x, y, z]: Vec3, [pitch, yaw, roll]: Vec3): Vec3 {
  const a = x * Math.cos(roll) - y * Math.sin(roll),
    b = x * Math.sin(roll) + y * Math.cos(roll);
  const d = b * Math.sin(pitch) + z * Math.cos(pitch);
  return [
    a * Math.cos(yaw) + d * Math.sin(yaw),
    b * Math.cos(pitch) - z * Math.sin(pitch),
    d * Math.cos(yaw) - a * Math.sin(yaw),
  ];
}
function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function held(arm: ArmSpec, pose: ArmPose, roll = 0): Transform {
  const { tipPos, toolPitch, yaw } = armFK(arm, pose);
  // A swivelling grip keeps the flower facing the viewer when the tool is level.
  const rotation: Vec3 = [
    -toolPitch,
    yaw * ease(-toolPitch, 0, Math.PI / 10),
    roll,
  ];
  return {
    rotation,
    position: add(tipPos, rotate([0, -GRIP_HEIGHT, 0], rotation)),
  };
}
function bouquetAt(age: number, arm3: ArmPose): BouquetState {
  const time = age - 2 * LOOP_SECONDS;
  const wrap = ease(time, -0.55, -0.2),
    ribbon = ease(time, -0.26, 0);
  const opacity = 1 - ease(time, 3 * TAKT + 0.35, 3 * TAKT + 1.3);
  let transform: Transform = { position: CRADLE, rotation: [0, 0, 0] };
  if (time >= 0.2 && time < 3) transform = held(ARM3, arm3);
  if (time >= 3)
    transform = {
      position: [3.6 + beltTravel(time), 0, 0],
      rotation: [0, 0, stopKick(mod(time, TAKT))],
    };
  return {
    ...transform,
    visible: wrap > 0 && opacity > 0,
    opacity,
    wrap,
    ribbon,
  };
}
function plantAt(
  age: number,
  slot: number,
  archetype: Archetype,
  arm1: ArmPose,
  arm3: ArmPose,
  bouquet: BouquetState,
): PlantState {
  const i = slot % 4,
    time = age - i * TAKT;
  const portal = time - 3 * TAKT,
    seat = time - 6 * TAKT;
  const colour = ease(portal, 1.6, 2.8);
  const bloom =
    0.15 + 0.75 * colour + 0.1 * ease(portal, TAKT, TAKT + MOVE_DURATION);
  let phase: PlantState["phase"];
  let transform: Transform;
  let opacity = bouquet.opacity;
  if (time < 0.3) {
    phase = "riser";
    opacity = ease(time, 0, 0.18);
    transform = {
      position: [RISER[0], lerp(-1.22, 0, ease(time, 0, 0.3)), RISER[2]],
      rotation: [0, 0, 0],
    };
  } else if (time < 2.1) {
    phase = "load";
    transform = held(ARM1, arm1);
  } else if (seat < 1.5) {
    phase = "belt";
    transform = {
      position: [-3.6 + beltTravel(time), 0, 0],
      rotation: [0, 0, stopKick(mod(time, TAKT)) * (1 - ease(seat, 1.3, 1.5))],
    };
  } else if (seat < 2.65) {
    phase = "seat";
    transform = held(ARM3, arm3, fan(i) * ease(seat, 1.9, 2.4));
  } else {
    phase = "cradle";
    if (age >= 2 * LOOP_SECONDS + 0.2) phase = "offer";
    if (age >= 2 * LOOP_SECONDS + 3) phase = "outgoing";
    const [x, y, z] = bouquet.rotation;
    transform = {
      position: add(bouquet.position, rotate(seats[i]!, bouquet.rotation)),
      rotation: [x, y, z + fan(i)],
    };
  }
  return {
    ...transform,
    slot,
    archetype,
    phase,
    bloom,
    colour,
    opacity,
    visible: opacity > 0,
  };
}

export const TWEEZER_LINK = 0.38;
function tweezer(side: number, inset: number, opening: number) {
  const base: Vec3 = [side * 0.56, 1.3, -0.5];
  const tip: Vec3 = [
    side * lerp(0.67, 0.12 + 0.24 * opening, inset),
    lerp(1.11, 0.88, inset),
    lerp(-0.39, -0.06, inset),
  ];
  const dx = tip[0] - base[0],
    dy = tip[1] - base[1],
    dz = tip[2] - base[2];
  const height = Math.sqrt(
    TWEEZER_LINK ** 2 - (dx * dx + dy * dy + dz * dz) / 4,
  );
  const scale = (height * side) / Math.hypot(dx, dy);
  const elbow: Vec3 = [
    base[0] + dx / 2 - dy * scale,
    base[1] + dy / 2 + dx * scale,
    base[2] + dz / 2,
  ];
  return { base, elbow, tip };
}
function pollen(t: number): MoteState[] {
  return Array.from({ length: 48 }, (_, i) => {
    const start = 1.65 + 1.1 * mod(i * 0.618034, 1);
    const age = mod(t - start, LOOP_SECONDS);
    const u = mod(age, TAKT) / TAKT;
    const angle = i * 2.39996 + u * 1.6;
    const radius = 0.1 + 0.4 * u + 0.12 * Math.sin(i);
    const gap = Math.floor(age / TAKT) === 2;
    return {
      position: [
        Math.cos(angle) * radius,
        0.88 + u * (0.7 + 0.23 * Math.sin(i * 5)),
        Math.sin(angle) * radius,
      ],
      opacity: gap ? 0 : Math.sin(Math.PI * u) ** 2,
      size: 0.014 + 0.01 * mod(i * 0.317, 1),
    };
  });
}
export function conveyorState(t: number) {
  // Keep exact takt boundaries and identical floating point inputs on subsequent loops.
  const ticks = Math.round(t * 1e9);
  const loopTicks = mod(ticks, LOOP_SECONDS * 1e9);
  const time = loopTicks / 1e9,
    n = Math.floor(loopTicks / (TAKT * 1e9)),
    local = mod(loopTicks, TAKT * 1e9) / 1e9;
  const arm1 = solveArm(ARM1, sample(feederKeys, n === 4 ? 0 : local));
  const arm3 = solveArm(
    ARM3,
    sample(n === 0 ? offerKeys : seatKeys[n - 1]!, local),
  );
  const inset =
    n === 2 ? 0 : ease(local, 1.3, 1.6) * (1 - ease(local, 2.8, TAKT));
  const opening = ease(local, 1.6, 2.8);
  const portal = {
    left: tweezer(-1, inset, opening),
    right: tweezer(1, inset, opening),
    inset,
    opening: n === 2 ? 0 : opening,
  };
  const plants: PlantState[] = [],
    bouquets: BouquetState[] = [];
  const beltShadows: { x: number; z: number; radius: number }[] = [];
  for (let generation = 0; generation < 3; generation++) {
    // A slot is reused only after its previous bouquet has left the frame.
    const age =
      mod(ticks - generation * LOOP_SECONDS * 1e9, 3 * LOOP_SECONDS * 1e9) /
      1e9;
    const bouquet = bouquetAt(age, arm3);
    bouquets.push(bouquet);
    if (bouquet.visible)
      beltShadows.push({
        x: bouquet.position[0],
        z: bouquet.position[2],
        radius: 0.3 * bouquet.opacity,
      });
    for (const [i, kind] of ARCHETYPES.entries()) {
      const plant = plantAt(age, generation * 4 + i, kind, arm1, arm3, bouquet);
      plants.push(plant);
      const [x, y, z] = plant.position;
      if (
        plant.visible &&
        y > -0.1 &&
        y < 0.45 &&
        !(
          bouquet.visible &&
          ["cradle", "offer", "outgoing"].includes(plant.phase)
        )
      )
        beltShadows.push({
          x,
          z,
          radius: 0.16 * plant.opacity * (1 - ease(y, 0, 0.45)),
        });
    }
  }
  const travel = beltTravel(time);
  return {
    arm1,
    arm3,
    plants,
    bouquets,
    portal,
    beltShadows,
    motes: pollen(time),
    local,
    takt: n,
    travel,
    slatOffset: mod(travel, SLAT_PITCH),
    rollerAngle: travel / ROLLER_RADIUS,
  };
}
export type ConveyorState = ReturnType<typeof conveyorState>;
