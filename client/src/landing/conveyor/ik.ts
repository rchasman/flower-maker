export type Vec3 = [number, number, number];
export interface ArmSpec {
  base: Readonly<Vec3>;
  upper: number;
  fore: number;
  tool: number;
}
export interface ToolTarget {
  yaw: number;
  r: number;
  y: number;
  pitch: number;
  grip: number;
}
export interface ArmPose {
  yaw: number;
  shoulder: number;
  elbow: number;
  wrist: number;
  grip: number;
  reachable: boolean;
  extension: number;
}

export function worldToArmTarget(
  base: Readonly<Vec3>,
  world: Readonly<Vec3>,
  pitch: number,
  grip: number,
): ToolTarget {
  const dx = world[0] - base[0],
    dz = world[2] - base[2];
  return {
    yaw: Math.atan2(dx, dz),
    r: Math.hypot(dx, dz),
    y: world[1],
    pitch,
    grip,
  };
}

export function solveArm(
  { base, upper, fore, tool }: ArmSpec,
  t: ToolTarget,
): ArmPose {
  const wr = t.r - tool * Math.cos(t.pitch),
    wy = t.y - base[1] - tool * Math.sin(t.pitch);
  const c = (wr * wr + wy * wy - upper ** 2 - fore ** 2) / (2 * upper * fore);
  const elbow = -Math.acos(Math.min(1, Math.max(-1, c)));
  const shoulder =
    Math.atan2(wy, wr) -
    Math.atan2(fore * Math.sin(elbow), upper + fore * Math.cos(elbow));
  return {
    yaw: t.yaw,
    shoulder,
    elbow,
    wrist: t.pitch - shoulder - elbow,
    grip: t.grip,
    reachable: Math.abs(c) <= 1,
    extension: Math.hypot(wr, wy) / (upper + fore),
  };
}

/** The turret rotates around Y. Each subsequent local X rotation is the negative joint angle. */
export function armFK(arm: ArmSpec, pose: ArmPose) {
  const { yaw, shoulder, elbow, wrist } = pose;
  const shoulderPos: Vec3 = [...arm.base];
  const step = ([x, y, z]: Vec3, length: number, angle: number): Vec3 => {
    const r = length * Math.cos(angle);
    return [
      x + r * Math.sin(yaw),
      y + length * Math.sin(angle),
      z + r * Math.cos(yaw),
    ];
  };
  const elbowPos = step(shoulderPos, arm.upper, shoulder);
  const wristPos = step(elbowPos, arm.fore, shoulder + elbow);
  const toolPitch = shoulder + elbow + wrist;
  return {
    shoulderPos,
    elbowPos,
    wristPos,
    tipPos: step(wristPos, arm.tool, toolPitch),
    toolPitch,
    yaw,
  };
}
export const clamp01 = (u: number) => Math.min(1, Math.max(0, u));
export function smoothstep(value: number) {
  const u = clamp01(value);
  return u * u * (3 - 2 * u);
}
export function smootherstep(value: number) {
  const u = clamp01(value);
  return clamp01(u * u * u * (u * (6 * u - 15) + 10));
}
export const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
export function lerpArmTarget(
  a: ToolTarget,
  b: ToolTarget,
  u: number,
): ToolTarget {
  const delta = b.yaw - a.yaw;
  return {
    yaw: a.yaw + u * Math.atan2(Math.sin(delta), Math.cos(delta)),
    r: lerp(a.r, b.r, u),
    y: lerp(a.y, b.y, u),
    pitch: lerp(a.pitch, b.pitch, u),
    grip: lerp(a.grip, b.grip, u),
  };
}
