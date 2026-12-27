import type { Answer } from "./generateFlower.ts";

export const CLAIMED_ONTO = 0.13;
export const STAGE_ONE_ONTO = 0.28;

const intervals = {
  stem: [STAGE_ONE_ONTO, 0.46],
  foliage: [0.46, 0.62],
  buds: [0.62, 0.72],
  corolla: [0.72, 0.92],
  ornament: [0.92, 0.96],
} satisfies Record<string, [number, number]>;

type OntogenyBand = keyof typeof intervals;

export const STAGE_TWO_BANDS: Readonly<Record<string, OntogenyBand>> = {
  stem_style: "stem",
  stem_height: "stem",
  stem_thickness: "stem",
  stem_color: "stem",
  stem_surface: "stem",
  has_thorns: "stem",
  thorn_shape: "stem",
  leaf_shape: "foliage",
  serration: "foliage",
  leaf_color: "foliage",
  leaf_variegation: "foliage",
  variegation_color: "foliage",
  leaf_count_class: "foliage",
  leaf_droop: "foliage",
  leaf_vein: "foliage",
  leaf_translucency: "foliage",
  inflorescence_kind: "buds",
  head_count_class: "buds",
  life_stage: "buds",
  bud_count_class: "buds",
  sepal_color: "buds",
  sepal_reflex: "buds",
  bracts: "buds",
  bract_color: "buds",
  outer_shape: "corolla",
  inner_shape: "corolla",
  petal_count_class: "corolla",
  layer_count: "corolla",
  pose: "corolla",
  width_class: "corolla",
  droop: "corolla",
  edge_style: "corolla",
  texture: "corolla",
  vein_pattern: "corolla",
  opacity: "corolla",
  outer_base_color: "corolla",
  outer_tip_color: "corolla",
  inner_base_color: "corolla",
  inner_tip_color: "corolla",
  gradient_direction: "corolla",
  pattern_kind: "corolla",
  pattern_color: "corolla",
  fusion_kind: "corolla",
  stamen_prominence: "corolla",
  filament_color: "corolla",
  anther_color: "corolla",
  stigma_shape: "corolla",
  pistil_color: "corolla",
  receptacle_color: "corolla",
  pollen_drift: "ornament",
  nectary_glow: "ornament",
  dewdrops: "ornament",
  aura_kind: "ornament",
  aura_color: "ornament",
  particle_kind: "ornament",
  particle_color: "ornament",
  iridescence: "ornament",
  bioluminescence: "ornament",
  name_noun: "ornament",
};

const bands = Object.values(STAGE_TWO_BANDS);
const totals = Object.groupBy(bands, band => band);

export function computeOntogenyTarget(
  stage: 1 | 2,
  answers: readonly Answer[],
  done: boolean,
  asked?: readonly string[],
): number {
  if (done) return 1;
  if (stage === 1) return STAGE_ONE_ONTO;
  const questions = asked?.length ? new Set(asked) : undefined;
  const sizes = questions
    ? Object.groupBy(
        Object.keys(STAGE_TWO_BANDS).filter(id => questions.has(id)),
        id => STAGE_TWO_BANDS[id]!,
      )
    : totals;
  const counts = { stem: 0, foliage: 0, buds: 0, corolla: 0, ornament: 0 };
  const ids = new Set(
    answers
      .map(answer => answer.id)
      .filter(
        id =>
          Object.hasOwn(STAGE_TWO_BANDS, id) &&
          (!questions || questions.has(id)),
      ),
  );
  for (const id of ids) counts[STAGE_TWO_BANDS[id]!]++;
  function progress(band: OntogenyBand) {
    const [start, end] = intervals[band];
    return start + ((end - start) * counts[band]) / (sizes[band]?.length ?? 1);
  }

  // The server can send color first, or omit single-option questions entirely.
  // Spend the first half on vegetative growth until both organs have evidence.
  const fraction = ids.size / bands.length;
  const vegetative =
    STAGE_ONE_ONTO + (0.62 - STAGE_ONE_ONTO) * Math.min(1, fraction * 2);
  if (!counts.stem || !counts.foliage) {
    if (fraction <= 0.5) return Math.max(progress("stem"), vegetative);
    return 0.62 + (0.96 - 0.62) * (fraction * 2 - 1);
  }
  if (counts.corolla && counts.ornament) return progress("ornament");
  if (counts.corolla) return progress("corolla");
  if (counts.buds) return progress("buds");
  return Math.max(vegetative, progress("foliage"));
}
