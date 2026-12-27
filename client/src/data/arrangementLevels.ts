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

/** Readable label for the UI. */
export function arrangementLevelLabel(level: number): string {
  return LEVEL_LABELS[level] ?? "Arrangement";
}
