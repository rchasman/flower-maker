import type {
  PetalShape,
  LeafShape,
  LeafArrangement,
  PatternKind,
} from "../data/flower-enums.ts";

function profile(
  peak: number,
  belly: number,
  tip: number,
  claw: number,
  notch = 0,
) {
  return { peak, belly, tip, claw, notch };
}
export const profiles: Record<PetalShape, ReturnType<typeof profile>> = {
  Ovate: profile(0.52, 1.13, 0.22, 0.4),
  Lanceolate: profile(0.45, 0.76, 0.02, 0.26),
  Spatulate: profile(0.75, 1, 0.53, 0.16),
  Oblong: profile(0.56, 0.99, 0.69, 0.52),
  Orbicular: profile(0.62, 1.35, 0.45, 0.42),
  Cordate: profile(0.72, 1.36, 0.54, 0.28, 0.15),
  Deltoid: profile(0.32, 1.04, 0.04, 0.8),
  Falcate: profile(0.6, 0.72, 0.05, 0.29),
  Ligulate: profile(0.64, 0.96, 0.84, 0.36, 0.04),
  Tubular: profile(0.6, 0.55, 0.49, 0.45),
  Fimbriate: profile(0.8, 1.15, 0.74, 0.26, 0.09),
  Laciniate: profile(0.72, 1.05, 0.51, 0.18, 0.18),
  Runcinate: profile(0.55, 0.82, 0.12, 0.28, 0.08),
  Cuneate: profile(0.85, 1.04, 0.85, 0.12),
  Acuminate: profile(0.43, 1, 0.01, 0.28),
  Panduriform: profile(0.68, 1.02, 0.56, 0.46, 0.05),
  Unguiculate: profile(0.78, 1.02, 0.45, 0.08),
  Flabellate: profile(0.86, 1.43, 1, 0.15, 0.04),
  Obovate: profile(0.73, 1.21, 0.33, 0.26),
  Rhomboid: profile(0.56, 0.9, 0.03, 0.19),
  Filiform: profile(0.56, 0.25, 0.16, 0.17),
  Reniform: profile(0.69, 1.5, 0.67, 0.43, 0.13),
  Sagittate: profile(0.27, 1.07, 0.04, 0.61, 0.06),
};
export const blades: Record<LeafShape, number> = {
  Ovate: 2,
  Lanceolate: 1,
  Cordate: 8,
  Palmate: 6,
  Pinnate: 3,
  Linear: 0,
  Reniform: 8,
  Hastate: 4,
  Sagittate: 4,
  Peltate: 9,
  Acicular: 14,
  Obovate: 2,
  Elliptic: 2,
  Oblanceolate: 1,
  Deltoid: 2,
  Spatulate: 11,
  Orbicular: 9,
  Lyrate: 13,
  Cuneate: 1,
  Falcate: 10,
  Bipinnate: 5,
};
export const orders: Record<LeafArrangement, number> = {
  Alternate: 0,
  Distichous: 1,
  Opposite: 2,
  Decussate: 2,
  Whorled: 3,
  Rosette: 4,
  Basal: 4,
};
export const patterns: Record<PatternKind, number> & Record<string, number> = {
  None: 1,
  Spots: 7,
  Speckle: 8,
  Stripes: 6,
  Flame: 13,
  ThroatBlotch: 3,
  Picotee: 11,
  Band: 10,
  Eye: 3,
  Halo: 10,
  NectarGuides: 5,
  Veins: 6,
  Rim: 11,
  TipFlush: 12,
  Marbling: 13,
  Glaucous: 15,
};
export type Form =
  | "whorl"
  | "ray"
  | "pea"
  | "iris"
  | "orchid"
  | "hood"
  | "fused";
export function formFor(
  family: unknown,
  arrangement: unknown,
  shape: PetalShape,
  count: number,
  fusion: string,
): Form {
  if (arrangement === "Papilionaceous") return "pea";
  if (family === "Iridaceae") return "iris";
  if (family === "Orchidaceae") return "orchid";
  if (
    family === "Lamiaceae" ||
    arrangement === "Bilabiate" ||
    arrangement === "Hooded"
  )
    return "hood";
  if (fusion !== "Free" || shape === "Tubular") return "fused";
  if (arrangement === "Zygomorphic") return "orchid";
  if (family === "Asteraceae" || shape === "Ligulate" || count >= 20)
    return "ray";
  return "whorl";
}
