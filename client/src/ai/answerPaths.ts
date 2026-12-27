import type { YamlRow } from "../designer/yamlReadout.ts";
import type { Answer } from "./generateFlower.ts";

export const BAND_THRESHOLDS = [0, 0.26, 0.42, 0.58, 0.7, 0.86] as const;

// Use the first representative of repeated organs. A change to any other
// instance is still picked up by the snapshot diff.
const prefixesById: Readonly<Record<string, readonly string[]>> = {
  family: ["lineage.family"],
  template: ["lineage.template"],
  strangeness: ["lineage.strangeness"],
  mood: ["lineage.mood"],
  stem_style: ["structure.stem.style", "structure.stem.curvature"],
  stem_height: ["structure.stem.height"],
  stem_thickness: ["structure.stem.thickness"],
  stem_color: ["structure.stem.color"],
  stem_surface: ["structure.stem.surface"],
  has_thorns: ["structure.stem.thorns"],
  thorn_shape: ["structure.stem.thorns.shape"],
  leaf_shape: ["foliage.leaves.0.shape"],
  serration: ["foliage.leaves.0.serration"],
  leaf_color: ["foliage.leaves.0.color"],
  leaf_variegation: ["foliage.leaves.0.variegation.kind"],
  variegation_color: ["foliage.leaves.0.variegation.color"],
  leaf_count_class: ["foliage.leaf_density"],
  leaf_droop: ["foliage.leaves.0.droop"],
  leaf_vein: ["foliage.leaves.0.vein_pattern"],
  leaf_translucency: ["foliage.leaves.0.translucency"],
  inflorescence_kind: [
    "inflorescence.kind",
    "inflorescence.head_scale",
    "structure.stem.branching",
  ],
  head_count_class: ["inflorescence.head_count"],
  life_stage: ["petals.stage"],
  bud_count_class: ["structure.buds"],
  sepal_color: ["structure.sepals.0.color"],
  sepal_reflex: ["structure.sepals.0.reflex_angle"],
  bracts: ["foliage.bracts"],
  bract_color: ["foliage.bracts.0.color"],
  receptacle_color: ["structure.receptacle.color"],
  outer_shape: ["petals.layers.0.shape"],
  inner_shape: ["petals.layers.1.shape"],
  petal_count_class: ["petals.layers.0.count", "petals.symmetry_order"],
  layer_count: [
    "petals.layers.0.index",
    "petals.layers.1.index",
    "petals.layers.2.index",
  ],
  pose: ["petals.layers.0.curvature", "petals.layers.0.curl"],
  width_class: ["petals.layers.0.width"],
  droop: ["petals.layers.0.droop"],
  edge_style: ["petals.layers.0.edge_style"],
  texture: ["petals.layers.0.texture"],
  vein_pattern: ["petals.layers.0.vein_pattern"],
  opacity: ["petals.layers.0.opacity"],
  petal_base_color: ["petals.layers.0.color"],
  outer_base_color: ["petals.layers.0.color"],
  outer_tip_color: ["petals.layers.0.color"],
  inner_base_color: ["petals.layers.1.color"],
  inner_tip_color: ["petals.layers.1.color"],
  gradient_direction: ["petals.layers.0.color"],
  pattern_kind: ["petals.layers.0.pattern.kind"],
  pattern_color: ["petals.layers.0.pattern.color"],
  fusion_kind: ["petals.layers.0.fusion.kind"],
  stamen_prominence: ["reproductive.stamens.0.height"],
  filament_color: ["reproductive.stamens.0.filament_color"],
  anther_color: ["reproductive.stamens.0.anther_color"],
  stigma_shape: ["reproductive.pistil.stigma_shape"],
  pistil_color: ["reproductive.pistil.color"],
  pollen_drift: ["reproductive.pollen"],
  nectary_glow: ["reproductive.nectary"],
  dewdrops: ["ornamentation.dewdrops"],
  aura_kind: ["aura.kind"],
  aura_color: ["aura.color"],
  particle_kind: ["ornamentation.particles.0.kind"],
  particle_color: ["ornamentation.particles.0.color"],
  iridescence: ["ornamentation.iridescence"],
  bioluminescence: ["ornamentation.bioluminescence"],
  name_noun: ["name"],
};

export function pathBand(path: string): number {
  if (path.startsWith("lineage.")) return 0;
  if (path.startsWith("structure.stem.") && path !== "structure.stem.branching")
    return 1;
  if (path.startsWith("foliage.") && !path.startsWith("foliage.bracts"))
    return 2;
  if (
    path.startsWith("structure.") ||
    path.startsWith("foliage.bracts") ||
    path.startsWith("inflorescence.") ||
    path === "petals.stage"
  )
    return 3;
  if (
    path.startsWith("petals.") ||
    path.startsWith("reproductive.stamens") ||
    path.startsWith("reproductive.pistil")
  )
    return 4;
  return 5;
}

export function answerBandAndPaths(answerId: string): {
  band: number;
  prefixes: readonly string[];
} {
  const prefixes = Object.hasOwn(prefixesById, answerId)
    ? prefixesById[answerId]!
    : [];
  return { band: pathBand(prefixes[0] ?? ""), prefixes };
}

export function matchAnswerPaths(
  allRows: ReadonlyMap<string, YamlRow>,
  answers: readonly Answer[],
): { path: string; band: number }[] {
  const prefixes = new Map<string, number>();
  for (const { id } of answers) {
    const decision = answerBandAndPaths(id);
    for (const prefix of decision.prefixes) prefixes.set(prefix, decision.band);
  }
  const matches: { path: string; band: number }[] = [];
  for (const path of allRows.keys()) {
    let prefix = path;
    while (prefix) {
      const band = prefixes.get(prefix);
      if (band !== undefined) {
        matches.push({ path, band });
        break;
      }
      const dot = prefix.lastIndexOf(".");
      if (dot < 0) break;
      prefix = prefix.slice(0, dot);
    }
  }
  return matches.sort((a, b) => a.band - b.band);
}
