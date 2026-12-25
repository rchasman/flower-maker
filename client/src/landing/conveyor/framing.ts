import type { Vec3 } from "./ik.ts";

export const VISIBLE_HEIGHT = 3.1;
export const CAMERA_DISTANCE = 22;
export const VERTICAL_FOV_DEG =
  (2 * Math.atan(VISIBLE_HEIGHT / 2 / CAMERA_DISTANCE) * 180) / Math.PI;
export const BASE_AZIMUTH_DEG = 14;
export const BASE_ELEVATION_DEG = 15;
export const CAMERA_TARGET: Vec3 = [0, 0.62, 0];
export const CAMERA_NEAR = 14;
export const CAMERA_FAR = 32;
export const STAGE_TOP = 34 / 42;
export const MAX_PARALLAX_AZIMUTH_DEG = 1.2;
export const MAX_PARALLAX_ELEVATION_DEG = 0.6;

export function computeCellGrid(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
) {
  const cellCss = Math.max(1, Math.round(2 * dpr)) / dpr;
  const cols = Math.max(1, Math.floor(cssWidth / cellCss)),
    rows = Math.max(1, Math.floor(cssHeight / cellCss));
  return {
    cellCss,
    cols,
    rows,
    snapWidth: cols * cellCss,
    snapHeight: rows * cellCss,
  };
}
export function cameraTransform(parallaxX = 0, parallaxY = 0) {
  const az =
    ((BASE_AZIMUTH_DEG + parallaxX * MAX_PARALLAX_AZIMUTH_DEG) * Math.PI) / 180;
  const el =
    ((BASE_ELEVATION_DEG + parallaxY * MAX_PARALLAX_ELEVATION_DEG) * Math.PI) /
    180;
  const radius = CAMERA_DISTANCE * Math.cos(el);
  const position: Vec3 = [
    CAMERA_TARGET[0] + radius * Math.sin(az),
    CAMERA_TARGET[1] + CAMERA_DISTANCE * Math.sin(el),
    CAMERA_TARGET[2] + radius * Math.cos(az),
  ];
  return {
    position,
    target: CAMERA_TARGET,
    fovDeg: VERTICAL_FOV_DEG,
    near: CAMERA_NEAR,
    far: CAMERA_FAR,
  };
}
export type CameraTransform = ReturnType<typeof cameraTransform>;

/** Look-at basis with world Y up, followed by perspective divide. UV origin is bottom left. */
export function projectWorldPoint(
  world: Readonly<Vec3>,
  camera: CameraTransform,
  aspect: number,
) {
  const { position: p, target: t } = camera;
  const dx = p[0] - t[0],
    dy = p[1] - t[1],
    dz = p[2] - t[2];
  const horizontal = Math.hypot(dx, dz),
    length = Math.hypot(dx, dy, dz);
  const x = world[0] - p[0],
    y = world[1] - p[1],
    z = world[2] - p[2];
  const right = (x * dz - z * dx) / horizontal;
  const up = (y * horizontal - ((x * dx + z * dz) * dy) / horizontal) / length;
  const depth = -(x * dx + y * dy + z * dz) / length;
  const halfHeight = depth * Math.tan((camera.fovDeg * Math.PI) / 360);
  const ndcX = right / (aspect * halfHeight),
    ndcY = up / halfHeight;
  return { ndcX, ndcY, uvX: (ndcX + 1) / 2, uvY: (ndcY + 1) / 2 };
}
export const bayerAnchor = (px: number, py: number) =>
  (px & 7) | ((py & 7) << 3);
export function computeFadeBounds(
  cssWidth: number,
  cssHeight: number,
  rootFontPx: number,
  aspect = cssWidth / cssHeight,
) {
  const copyHalf =
    cssWidth < 560 ? 1 : Math.min(1, (31 * rootFontPx) / cssWidth);
  const sideHalf = Math.min(
    1,
    projectWorldPoint([6.6, 0, 0], cameraTransform(), aspect).ndcX,
  );
  return { copyHalf, sideHalf };
}
