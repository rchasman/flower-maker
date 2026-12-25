const LEVEL_KEYS = [
  "",
  "stem",
  "group",
  "bunch",
  "arrangement",
  "bouquet",
  "centerpiece",
  "installation",
] as const;

const LEVEL_LABELS = [
  "",
  "Single stem",
  "Small group",
  "Bunch",
  "Arrangement",
  "Bouquet",
  "Centerpiece",
  "Installation",
] as const;

/** Lowercase API key sent to `/api/flower/order`. */
export function arrangementLevelKey(level: number): string {
  return LEVEL_KEYS[level] ?? "stem";
}

/** Readable label for the UI. */
export function arrangementLevelLabel(level: number): string {
  return LEVEL_LABELS[level] ?? "Arrangement";
}
