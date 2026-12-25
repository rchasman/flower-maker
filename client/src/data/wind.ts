export type WindPreset = "still" | "gentle" | "breezy";

export const WIND_PRESETS: readonly WindPreset[] = [
  "still",
  "gentle",
  "breezy",
];

export const WIND_SPEEDS: Readonly<Record<WindPreset, number>> = {
  still: 0,
  gentle: 0.6,
  breezy: 1.2,
};

export const WIND_LABELS: Readonly<Record<WindPreset, string>> = {
  still: "Still",
  gentle: "Gentle",
  breezy: "Breezy",
};

const STORAGE_KEY = "flower-maker:wind";

function isWindPreset(v: unknown): v is WindPreset {
  return v === "still" || v === "gentle" || v === "breezy";
}

export function prefersReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function loadWindPreset(): WindPreset {
  if (prefersReducedMotion()) return "still";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (isWindPreset(saved)) return saved;
  } catch {
    // ignore storage failures
  }
  return "gentle";
}

export function saveWindPreset(preset: WindPreset): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, preset);
  } catch {
    // ignore storage failures
  }
}
