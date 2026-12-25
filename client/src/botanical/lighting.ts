import { PALETTE } from "./inks.ts";
import { NOISE } from "./noise.ts";

export type LightMode =
  | "archival"
  | "backlight"
  | "sunbeams"
  | "lantern"
  | "moon"
  | "eclipse";

export const LIGHT_MODES: readonly LightMode[] = [
  "archival",
  "backlight",
  "sunbeams",
  "lantern",
  "moon",
  "eclipse",
];

export const LIGHT_LABELS: Readonly<Record<LightMode, string>> = {
  archival: "Archival",
  backlight: "Backlight",
  sunbeams: "Sunbeams",
  lantern: "Lantern",
  moon: "Moon",
  eclipse: "Eclipse",
};

export const LIGHT_MODE_INDEX: Readonly<Record<LightMode, number>> = {
  archival: 0,
  backlight: 1,
  sunbeams: 2,
  lantern: 3,
  moon: 4,
  eclipse: 5,
};

/** 8 packed i32 values shared verbatim by CPU canvasPress and WGSL press.wgsl. */
export type LightUniform = Int32Array;

export interface LightInput {
  mode: LightMode;
  time: number;
  pointerX: number;
  pointerY: number;
  width: number;
  height: number;
}

export function packLightUniform(input: LightInput): LightUniform {
  const out = new Int32Array(8);
  const modeIndex = LIGHT_MODE_INDEX[input.mode];
  const radius = Math.max(
    24,
    Math.round(Math.min(input.width, input.height) * 0.28),
  );
  out[0] = modeIndex;
  out[1] = Math.floor(input.time * 18) & 255;
  out[2] = input.pointerX;
  out[3] = input.pointerY;
  out[4] = radius * radius;
  out[5] = Math.round(Math.sin(input.time * 1.4) * 64);
  out[6] = input.width;
  out[7] = input.height;
  return out;
}

export const ARCHIVAL_LIGHT: LightUniform = packLightUniform({
  mode: "archival",
  time: 0,
  pointerX: 0,
  pointerY: 0,
  width: 1,
  height: 1,
});

const STORAGE_KEY = "flower-maker:light";

export function isLightMode(v: unknown): v is LightMode {
  return LIGHT_MODES.some(mode => mode === v);
}

export function loadLightMode(): LightMode {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (isLightMode(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return "archival";
}

export function saveLightMode(mode: LightMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

// Keep the integer operations and palette literals in sync with press.wgsl.
export function mixInk(c: number, ink: number, a: number): number {
  const rb = ((c & 0xff00ff) * (256 - a) + (ink & 0xff00ff) * a) >>> 8;
  const g = ((c & 0xff00) * (256 - a) + (ink & 0xff00) * a) >>> 8;
  return (0xff000000 | (rb & 0xff00ff) | (g & 0xff00)) >>> 0;
}
function beamAt(x: number, y: number, light: LightUniform) {
  const phase = (2 * x + y + light[1]!) & 255;
  const wave = 256 - 2 * Math.abs(phase - 128);
  return (wave * (256 - Math.trunc((128 * y) / light[7]!))) >> 8;
}
function lanternAt(x: number, y: number, light: LightUniform) {
  const dx = x - light[2]!,
    dy = y - light[3]!,
    r2 = light[4]!;
  const d2 = dx * dx + dy * dy;
  return d2 < r2 ? Math.trunc(((r2 - d2) * 256) / r2) : 0;
}
function shimmer(y: number, light: LightUniform) {
  return Math.max(0, 24 - Math.abs(((y + light[1]!) & 127) - 64));
}
export function lightToneDelta(
  mode: number,
  x: number,
  y: number,
  organ: number,
  ramp: number,
  isRim: boolean,
  light: LightUniform,
): number {
  if (mode === 1) {
    if (organ === 4) return isRim ? -430 : -240;
    return isRim ? -190 : 95;
  }
  if (mode === 2) return -((260 * beamAt(x, y, light)) >> 8);
  if (mode === 3) return 260 - ((420 * lanternAt(x, y, light)) >> 8);
  if (mode === 4)
    return (
      140 -
      (isRim ? 210 : 0) -
      (ramp === 4 || ramp === 5 ? 240 : 0) -
      shimmer(y, light)
    );
  if (mode === 5) return isRim ? -420 : 380;
  return 0;
}
export function plantLight(
  c: number,
  x: number,
  y: number,
  organ: number,
  ramp: number,
  isRim: boolean,
  grain: number,
  light: LightUniform,
) {
  const mode = light[0]!;
  if (mode === 1 && organ === 4 && isRim && grain < 96) return PALETTE[13]!;
  if (mode === 3) {
    const fall = lanternAt(x, y, light);
    if (organ === 2 && grain < fall >> 3) return PALETTE[13]!;
    return mixInk(c, PALETTE[13]!, fall >> 2);
  }
  if (mode === 4) {
    const bright = isRim || ramp === 4 || ramp === 5;
    return mixInk(
      c,
      bright ? PALETTE[24]! : PALETTE[25]!,
      88 + shimmer(y, light),
    );
  }
  if (mode === 5 && isRim)
    return mixInk(c, grain < 48 ? PALETTE[13]! : PALETTE[17]!, 212);
  return c;
}
export function groundLight(
  c: number,
  x: number,
  y: number,
  light: LightUniform,
) {
  const mode = light[0]!;
  const grain = NOISE[(x & 63) + 64 * (y & 63)]!;
  if (mode === 2) {
    const beam = beamAt(x, y, light);
    if (grain < beam)
      return mixInk(c, grain < 48 ? PALETTE[13]! : PALETTE[14]!, beam >> 2);
  }
  if (mode === 3) {
    const fall = lanternAt(x, y, light);
    return mixInk(c, PALETTE[13]!, (fall * (96 + (light[5]! >> 3))) >> 8);
  }
  if (mode === 4) {
    const night = mixInk(c, PALETTE[7]!, 144);
    return mixInk(night, PALETTE[25]!, 14 + shimmer(y, light));
  }
  if (mode === 5) {
    const dx = x - ((light[6]! * 3) >> 2),
      dy = y - (light[7]! >> 2);
    const radius = Math.max(5, Math.min(light[6]!, light[7]!) >> 3);
    const band = Math.trunc(
      Math.abs(dx * dx + dy * dy - radius * radius) / radius,
    );
    return mixInk(
      c,
      PALETTE[17]!,
      Math.max(0, 70 + (light[5]! >> 3) - band * 3),
    );
  }
  return c;
}
/** Tint aura and particle marks under atmospheric light modes without altering UI rings or tethers. */
export function markLight(
  c: number,
  x: number,
  y: number,
  light?: LightUniform,
): number {
  if (!light) return c;
  const mode = light[0]!;
  if (mode === 0) return c;
  if (mode === 1) return mixInk(c, PALETTE[13]!, 28);
  if (mode === 2) {
    const beam = beamAt(x, y, light);
    return mixInk(c, PALETTE[13]!, beam >> 2);
  }
  if (mode === 3) {
    const fall = lanternAt(x, y, light);
    const darkened = mixInk(c, PALETTE[0]!, Math.max(0, 128 - (fall >> 1)));
    return mixInk(darkened, PALETTE[13]!, fall >> 2);
  }
  if (mode === 4) {
    return mixInk(c, PALETTE[25]!, 96 + (shimmer(y, light) >> 1));
  }
  if (mode === 5) {
    const dimmed = mixInk(c, PALETTE[0]!, 96);
    return mixInk(dimmed, PALETTE[17]!, 72);
  }
  return c;
}
