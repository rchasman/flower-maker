import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  PlaneGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  type Object3D,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  ARM1,
  ARM3,
  CRADLE,
  PITCH,
  RISER,
  ROLLER_RADIUS,
  SLAT_PITCH,
  TWEEZER_LINK,
  type ConveyorState,
} from "./conveyorTimeline.ts";
import type { ArmPose, ArmSpec, Vec3 } from "./ik.ts";
import { machineMaterial } from "./gbufferMaterial.ts";

const halfTurn = Math.PI / 2;
function tagged(geometry: BufferGeometry, id: number) {
  const count = geometry.getAttribute("position").count;
  return geometry.setAttribute(
    "aPartId",
    new BufferAttribute(new Float32Array(count).fill(id), 1),
  );
}
const drum = (radius: number, height: number, bottom = radius) =>
  new CylinderGeometry(radius, bottom, height, 24);
const rim = (radius: number, tube: number) =>
  new TorusGeometry(radius, tube, 8, 40).rotateX(halfTurn);
const barrel = (radius: number, length: number, back = radius) =>
  drum(radius, length, back).rotateX(halfTurn);
const rounded = (x: number, y: number, z: number, r = 0.024) =>
  new RoundedBoxGeometry(x, y, z, 1, r);
const box = (x: number, y: number, z: number) => new BoxGeometry(x, y, z);
function node(parent: Object3D, x = 0, y = 0, z = 0) {
  const group = new Group();
  parent.add(group);
  group.position.set(x, y, z);
  return group;
}

export function buildMachine() {
  const root = new Group();
  const { material, uniforms } = machineMaterial();
  // Merge fittings in the same rigid frame, retaining individual IDs at the seams.
  const batches = new Map<Group, BufferGeometry[]>();
  function part(
    parent: Group,
    id: number,
    geo: BufferGeometry,
    x = 0,
    y = 0,
    z = 0,
  ) {
    const pieces = batches.get(parent) ?? [];
    const geometry = geo.index ? geo.toNonIndexed() : geo;
    pieces.push(tagged(geometry.translate(x, y, z), id));
    batches.set(parent, pieces);
  }
  function repeated(
    geometry: BufferGeometry,
    id: number,
    count: number,
    pitch: number,
    y: number,
    z: number,
  ) {
    const mesh = new InstancedMesh(tagged(geometry, id), material, count);
    const transform = new Matrix4();
    for (let i = 0; i < count; i++)
      mesh.setMatrixAt(
        i,
        transform.makeTranslation((i - Math.floor(count / 2)) * pitch, y, z),
      );
    root.add(mesh);
    return mesh;
  }
  const slats = repeated(
    rounded(SLAT_PITCH - 0.009, 0.074, 0.78, 0.013),
    1,
    94,
    SLAT_PITCH,
    -0.037,
    0,
  );
  const profile = [
    [0.025, 0],
    [0.062, 0.052],
    [0.097, 0.064],
    [0.115, 0.048],
    [0.13, 0],
  ].map(([r, y]) => new Vector2(r, y));
  const sockets = repeated(new LatheGeometry(profile, 24), 2, 13, PITCH, 0, 0);
  part(root, 0, new PlaneGeometry(17, 5).rotateX(-halfTurn), 0, -0.705);
  for (const side of [-1, 1]) {
    part(root, 3, rounded(14, 0.18, 0.065), 0, -0.148, side * 0.42);
    part(root, 4, box(14, 0.028, 0.08), 0, -0.245, side * 0.42);
    for (let i = -5; i <= 5; i++) {
      const x = i * PITCH;
      part(root, 5, box(0.072, 0.47, 0.084), x, -0.465, side * 0.32);
      part(root, 6, box(0.22, 0.05, 0.15), x, -0.675, side * 0.32);
      for (const tilt of [-1, 1])
        part(
          root,
          5,
          box(0.038, 0.55, 0.045).rotateZ(tilt * 0.82),
          x + tilt * 0.19,
          -0.443,
          side * 0.32,
        );
    }
  }
  repeated(box(0.016, 0.055, 0.014), 7, 47, 0.3, -0.107, 0.459);
  const rollers = [-1, 1].map(side => {
    const roller = node(root, side * 6.85, -ROLLER_RADIUS, 0);
    part(roller, 8, barrel(ROLLER_RADIUS, 0.89));
    part(roller, 9, barrel(0.083, 0.94));
    for (let i = 0; i < 24; i++) {
      const a = (i * Math.PI) / 12;
      part(
        roller,
        9,
        box(0.023, 0.018, 0.875).rotateZ(a),
        -ROLLER_RADIUS * Math.sin(a),
        ROLLER_RADIUS * Math.cos(a),
      );
    }
    return roller;
  });
  function arm(spec: ArmSpec, id: number) {
    const [x, y, z] = spec.base;
    part(root, id, drum(0.19, 0.89, 0.26), x, -0.245, z);
    part(root, id, drum(0.31, 0.072), x, -0.66, z);
    const turret = node(root, x, y, z);
    part(turret, id + 1, drum(0.22, 0.106), 0, -0.208);
    part(turret, id + 1, rounded(0.3, 0.22, 0.24), 0, -0.104);
    const upper = node(turret),
      fore = node(upper, 0, 0, spec.upper),
      wrist = node(fore, 0, 0, spec.fore);
    function hub(parent: Group, tag: number, r: number) {
      part(parent, tag, drum(r, 0.354).rotateZ(halfTurn));
      part(parent, tag + 1, drum(r * 0.64, 0.39).rotateZ(halfTurn));
      part(parent, tag, drum(r * 0.26, 0.404).rotateZ(halfTurn));
    }
    hub(upper, id + 2, 0.164);
    for (const side of [-1, 1]) {
      part(
        upper,
        id + 3,
        rounded(0.066, 0.168, spec.upper),
        side * 0.093,
        0,
        spec.upper / 2,
      );
      part(upper, id + 4, barrel(0.026, 0.8), side * 0.105, 0.115, 0.5);
    }
    for (const z of [0.2, 0.5, 0.8])
      part(upper, id + 3, rounded(0.18, 0.093, 0.06), 0, 0, z);
    hub(fore, id + 5, 0.14);
    part(fore, id + 6, barrel(0.068, spec.fore, 0.118), 0, 0, spec.fore / 2);
    part(fore, id + 7, barrel(0.113, 0.084), 0, 0, 0.22);
    part(fore, id + 7, barrel(0.089, 0.07), 0, 0, 0.77);
    part(wrist, id + 8, drum(0.093, 0.22).rotateZ(halfTurn));
    part(wrist, id + 8, rounded(0.225, 0.094, 0.09), 0, 0, 0.071);
    const jaws = [-1, 1].map(side => {
      const jaw = node(wrist, side * 0.084, 0, 0.11);
      part(
        jaw,
        id + 10 + side,
        rounded(0.036, 0.066, spec.tool - 0.085, 0.012),
        0,
        0,
        (spec.tool - 0.11) / 2,
      );
      part(
        jaw,
        id + 10 + side,
        rounded(0.075, 0.063, 0.05, 0.009),
        -side * 0.022,
        0,
        spec.tool - 0.11,
      );
      return { jaw, side };
    });
    return (pose: ArmPose) => {
      turret.rotation.y = pose.yaw;
      upper.rotation.x = -pose.shoulder;
      fore.rotation.x = -pose.elbow;
      wrist.rotation.x = -pose.wrist;
      for (const { jaw, side } of jaws)
        jaw.rotation.y = side * (1 - pose.grip) * 0.49;
    };
  }
  const feeder = arm(ARM1, 10),
    binder = arm(ARM3, 22);
  for (const [x, , z] of [RISER, CRADLE]) {
    const cradle = x > 0;
    const stand = node(root, x, 0, z);
    part(stand, 34, drum(0.235, 0.075), 0, -0.66);
    part(stand, 35, drum(cradle ? 0.124 : 0.154, 0.58), 0, -0.33);
    part(stand, 36, rim(0.148, 0.021), 0, -0.46);
    part(stand, 36, rim(0.148, 0.021), 0, -0.37);
    if (cradle) {
      part(
        stand,
        37,
        new CylinderGeometry(0.237, 0.12, 0.232, 24, 1, true),
        0,
        0.018,
      );
      part(stand, 38, rim(0.234, 0.022).rotateZ(-0.12), 0, 0.135);
    } else {
      part(stand, 37, drum(0.17, 0.092), 0, -0.035);
      part(stand, 38, rim(0.165, 0.028), 0, 0.035);
    }
  }
  for (const x of [-0.6, 0.6]) {
    part(root, 39, rounded(0.082, 1.94, 0.09), x, 0.3, -0.5);
    part(root, 40, rounded(0.168, 0.125, 0.138), x, 1.28, -0.5);
    part(root, 40, rounded(0.175, 0.115, 0.19), x, -0.02, -0.5);
  }
  part(root, 41, rounded(1.26, 0.065, 0.102), 0, 1.3, -0.5);
  part(root, 42, new TorusGeometry(0.48, 0.019, 8, 64), 0, 0.808, -0.41);
  function tweezer(id: number) {
    const upper = node(root),
      lower = node(root);
    part(upper, id, barrel(0.034, TWEEZER_LINK), 0, 0, TWEEZER_LINK / 2);
    part(
      lower,
      id + 1,
      barrel(0.016, TWEEZER_LINK, 0.036),
      0,
      0,
      TWEEZER_LINK / 2,
    );
    part(lower, id + 2, drum(0.057, 0.09).rotateZ(halfTurn));
    for (const sign of [-1, 1])
      part(lower, id + 3, barrel(0.009, 0.084), sign * 0.019, 0, TWEEZER_LINK);
    function orient(group: Group, a: Vec3, b: Vec3) {
      group.position.set(...a);
      group.lookAt(new Vector3(...b));
    }
    return ({ base, elbow, tip }: ConveyorState["portal"]["left"]) => {
      orient(upper, base, elbow);
      orient(lower, elbow, tip);
    };
  }
  const left = tweezer(43),
    right = tweezer(47);
  for (const [parent, pieces] of batches) {
    parent.add(new Mesh(mergeGeometries(pieces), material));
    for (const piece of pieces) piece.dispose();
  }
  batches.clear();
  function update(state: ConveyorState) {
    slats.position.x = state.slatOffset;
    sockets.position.x = ((state.travel % PITCH) + PITCH) % PITCH;
    for (const roller of rollers) roller.rotation.z = -state.rollerAngle;
    feeder(state.arm1);
    binder(state.arm3);
    left(state.portal.left);
    right(state.portal.right);
    uniforms.uShadowCount.value = Math.min(16, state.beltShadows.length);
    for (let i = 0; i < uniforms.uShadowCount.value; i++) {
      const { x, z, radius } = state.beltShadows[i]!;
      uniforms.uShadows.value[i]!.set(x, z, radius);
    }
  }
  return { root, update };
}
