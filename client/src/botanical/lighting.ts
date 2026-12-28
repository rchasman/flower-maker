export { LIGHT_INKS } from "./pressConstants.ts";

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
