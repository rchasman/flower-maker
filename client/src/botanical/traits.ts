import { isRecord, parseSpec } from "../lib/utils.ts";
import {
  isVariant,
  LIFE_STAGES,
  LEAF_SHAPES,
  LEAF_ARRANGEMENTS,
  PETAL_SHAPES,
  FUSION_KINDS,
  STEM_STYLES,
  VARIEGATION_KINDS,
  VEIN_PATTERNS,
  SERRATIONS,
  BRANCH_PATTERNS,
  EDGE_STYLES,
  FLOWER_FAMILIES,
  PETAL_ARRANGEMENTS,
  INFLORESCENCE_KINDS,
  type LifeStage,
  type PetalShape,
} from "../data/flower-enums.ts";
import { hash } from "./raster.ts";
import {
  habitFor,
  type Habit,
  blades,
  orders,
  patterns,
  formFor,
  type Form,
} from "./traitTables.ts";
import {
  inkRamp,
  foliageRamp,
  oklch,
  PALETTE,
  packRgba,
  unpackRgb,
  type RGB,
} from "./inks.ts";

export interface Layer {
  shape: PetalShape;
  count: number;
  width: number;
  length: number;
  angle: number;
  curl: number;
  edge: string;
  curvature: number;
}
export interface PlantTraits {
  seed: number;
  dna: number;
  genus: string;
  habit: Habit;
  monocot: boolean;
  cattail: boolean;
  onto: number;
  stem: {
    height: number;
    width: number;
    curve: number;
    style: string;
    thorns: number;
    branches: string;
  };
  leaves: {
    form: number;
    order: number;
    count: number;
    size: number;
    droop: number;
    serration: string;
    variegation: string;
    veins: string;
  };
  inflorescence: {
    kind: string;
    heads: number;
    spread: number;
    grass: boolean;
    compound: boolean;
  };
  head: {
    form: Form;
    fusion: string;
    radius: number;
    tilt: number;
    droop: number;
    layers: Layer[];
    center: number;
  };
  pattern: { kind: number; scale: number; density: number };
  bloom: number;
  wilt: number;
  stage: LifeStage;
  buds: { position: number; side: number; size: number; openness: number }[];
  ramps: Uint32Array;
  palePetal: boolean;
  darkPetal: boolean;
  twoTonePetal: boolean;
  windResponse: number;
  ambience: {
    aura: string;
    auraColor: number;
    auraRadius: number;
    auraSpeed: number;
    particles: string[];
    particleColors: number[];
    bioPattern: string;
    bioColor: number;
    bioIntensity: number;
    iridescence: number;
    glow: number;
    nectary: number;
  };
}
type Fields = Record<string, unknown>;
const obj = (x: unknown): Fields => (isRecord(x) ? x : {});
const rows = (x: unknown): Fields[] =>
  Array.isArray(x) ? x.filter(isRecord) : [];
const num = (x: unknown, fallback: number, min = 0, max = 1) =>
  typeof x === "number" && Number.isFinite(x)
    ? Math.max(min, Math.min(max, x))
    : fallback;
const text = (x: unknown) => (typeof x === "string" ? x : "");
const kinds = [
  ...INFLORESCENCE_KINDS,
  "Capitulum",
  "CompoundUmbel",
  "Globose",
  "Cyme",
];
const variants: Record<string, readonly string[]> = {
  family: [...FLOWER_FAMILIES, "Poaceae"],
  stage: LIFE_STAGES,
  shape: [...LEAF_SHAPES, ...PETAL_SHAPES],
  arrangement: [
    ...PETAL_ARRANGEMENTS,
    ...LEAF_ARRANGEMENTS,
    "Hooded",
    "Bilabiate",
  ],
  style: STEM_STYLES,
  branching: BRANCH_PATTERNS,
  serration: SERRATIONS,
  vein_pattern: VEIN_PATTERNS,
  edge_style: EDGE_STYLES,
  kind: [
    ...kinds,
    ...FUSION_KINDS,
    ...VARIEGATION_KINDS,
    "Striped",
    "Spotted",
    "Edged",
    "Marbled",
    ...Object.keys(patterns),
  ],
};
function color(value: unknown): RGB | undefined {
  const { r, g, b } = obj(value);
  if (
    typeof r !== "number" ||
    typeof g !== "number" ||
    typeof b !== "number" ||
    ![r, g, b].every(Number.isFinite)
  )
    return;
  const factor = Math.max(r, g, b) <= 1 ? 255 : 1;
  const byte = (n: number) =>
    Math.round(Math.min(255, Math.max(0, n * factor)));
  return { r: byte(r), g: byte(g), b: byte(b) };
}
// Keep source fields separate from derived traits. Recomputing from an already
// load-adjusted stem would thicken the neck on every streaming update.
const snapshots = new WeakMap<PlantTraits, Fields>();
const sourceYaml = new WeakMap<PlantTraits, string>();
function merge(old: unknown, next: unknown, key = "", depth = 0): unknown {
  if (depth > 16 || next == null) return old;
  if (Array.isArray(next)) {
    const prior: unknown[] = Array.isArray(old) ? old : [];
    const result = next.length ? prior.slice() : [];
    next.forEach((v, i) => {
      result[i] = merge(prior[i], v, "", depth + 1);
    });
    return result;
  }
  if (isRecord(next)) {
    if (("r" in next || "g" in next || "b" in next) && !color(next)) return old;
    const fields = { ...obj(old) };
    for (const [name, value] of Object.entries(next))
      if (name !== "__proto__")
        fields[name] = merge(fields[name], value, name, depth + 1);
    return fields;
  }
  if (
    old !== undefined &&
    (typeof old !== typeof next ||
      (typeof next === "string" &&
        Object.hasOwn(variants, key) &&
        !variants[key]!.includes(next)))
  )
    return old;
  return next;
}
function stops(value: unknown) {
  return rows(obj(value).stops)
    .map(s => color(s.color))
    .filter(c => c !== undefined);
}
export function parsePlantTraits(
  yamlStr: string | undefined,
  seed: number,
  previous?: PlantTraits,
): PlantTraits {
  if (
    previous &&
    previous.seed === seed &&
    typeof yamlStr === "string" &&
    sourceYaml.get(previous) === yamlStr
  )
    return previous;
  const raw = parseSpec(yamlStr);
  if (previous && (!raw || Array.isArray(raw))) return previous;
  const spec = obj(merge(previous && snapshots.get(previous), raw));
  const petals = obj(spec.petals),
    taxonomy = obj(spec.taxonomy),
    family = taxonomy.family,
    genus = text(taxonomy.genus) || text(spec.species).split(" ")[0] || "",
    identity = [
      genus,
      spec.species,
      spec.name,
      taxonomy.species,
      taxonomy.species_name,
      taxonomy.common_name,
      family,
    ]
      .map(text)
      .join(" "),
    habit = habitFor(identity),
    structure = obj(spec.structure),
    stem = obj(structure.stem),
    foliage = obj(spec.foliage),
    info = obj(spec.inflorescence);
  const repro = obj(spec.reproductive),
    stamens = rows(repro.stamens),
    orn = obj(spec.ornamentation),
    bio = obj(orn.bioluminescence),
    bioPattern = text(bio.pattern);
  const leaves = rows(foliage.leaves),
    leaf = leaves[0] ?? {},
    variegation = obj(leaf.variegation);
  const layers = rows(petals.layers);
  if (!layers.length) layers.push({});
  const outer = layers[0]!,
    pattern = obj(outer.pattern),
    fusion = obj(outer.fusion).kind;
  const parsed: Layer[] = layers
    .slice(0, 10)
    .map((l, i) => ({
      count: Math.round(num(l.count, 7, 1, 96)),
      shape: isVariant(PETAL_SHAPES, l.shape) ? l.shape : "Ovate",
      width: num(l.width, 1, 0.1, 3),
      length: num(l.length, 1 - i * 0.06, 0.1, 5),
      angle: (num(l.angular_offset, i * 137.5, -3600, 3600) * Math.PI) / 180,
      curl: num(l.curl, 0.08),
      curvature: num(l.curvature, 0, -1, 1),
      edge: text(l.edge_style),
    }))
    .sort((a, b) => a.length - b.length);
  const largest = parsed.at(-1)!;
  const fused = isVariant(FUSION_KINDS, fusion) ? fusion : "Free";
  const form = formFor(
    identity,
    family,
    outer.arrangement,
    largest.shape,
    largest.count,
    fused,
    parsed.length,
  );
  const pendant = ["foxglove", "bleeding_heart", "fuchsia"].includes(form);
  let kind = isVariant(kinds, info.kind) ? info.kind : "Solitary";
  if (kind !== "Spray") {
    if (pendant) kind = "Raceme";
    else if (["allium", "banksia", "dandelion", "protea"].includes(form))
      kind = "Capitulum";
    else if (["spathe", "rose", "tulip"].includes(form)) kind = "Solitary";
  }
  const single = kind === "Solitary" || kind === "Capitulum";
  const defaultHeads = pendant ? 5 : 11;
  const heads = single
    ? 1
    : Math.round(num(info.head_count, defaultHeads, 2, 48));
  let radiusScale = 9;
  if (single) radiusScale = 16;
  else if (form === "orchid") radiusScale = 17;
  const radius = (single ? 18 : 4) + num(info.head_scale, 0.55) * radiusScale;
  const load = Math.min(1, (radius * Math.sqrt(heads)) / 32);
  const stage = isVariant(LIFE_STAGES, petals.stage) ? petals.stage : "Bloom";
  const wilt = Math.max(
    stage === "Fading" ? 0.55 : 0,
    num(petals.wilt_progress, 0),
  );
  const gradient = stops(outer.color);
  const pigments: Partial<Record<Form, number>> = {
    corona: 13,
    spur: 25,
    passion: 24,
  };
  const fallback = habit === "waterlily" ? 12 : 21;
  const tip =
    gradient.at(-1) ??
    color(outer.color) ??
    unpackRgb(PALETTE[pigments[form] ?? fallback]!);
  const inner = layers.length > 1 ? stops(layers.at(-1)?.color) : [];
  const base = inner[0] ?? gradient[0] ?? tip;
  const green = unpackRgb(PALETTE[9]!),
    gold = unpackRgb(PALETTE[13]!);
  const ramps = new Uint32Array(32);
  const colors: RGB[] = [
    stops(leaf.color).at(-1) ?? green,
    color(stem.color) ?? green,
    tip,
    base,
    color(pattern.color) ?? gold,
    color(stamens[0]?.anther_color) ?? gold,
    color(obj(repro.pistil).color) ?? unpackRgb(PALETTE[14]!),
    color(variegation.color) ??
      (text(variegation.kind) && variegation.kind !== "None"
        ? unpackRgb(PALETTE[12]!)
        : color(rows(structure.sepals)[0]?.color)) ??
      green,
  ];
  const contrast = (a: RGB, b: RGB) =>
    Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b) > 32;
  const twoTone = contrast(tip, base);
  const scarlet = { r: 226, g: 44, b: 54 },
    ivory = { r: 246, g: 248, b: 235 };
  const pollen = { r: 255, g: 193, b: 31 };
  if (!twoTone) {
    if (form === "hibiscus") colors[3] = { r: 88, g: 12, b: 47 };
    if (form === "fuchsia")
      colors[3] = tip.r > tip.b ? { r: 86, g: 44, b: 171 } : ivory;
    if (form === "heliconia") colors[2] = scarlet;
    if (form === "slipper") {
      colors[2] = { r: 224, g: 227, b: 148 };
      colors[3] = { r: 168, g: 51, b: 73 };
    }
    if (habit === "flytrap" || habit === "pitcher") colors[2] = scarlet;
    if (habit === "ghost_pipe") colors[2] = { r: 226, g: 239, b: 246 };
    if (habit === "cactus") colors[2] = { r: 254, g: 68, b: 121 };
    if (habit === "bonsai")
      colors[2] = /ginkgo/i.test(identity)
        ? pollen
        : { r: 255, g: 186, b: 211 };
  }
  if (form === "hibiscus" && (!pattern.kind || pattern.kind === "None"))
    colors[4] = { r: 76, g: 12, b: 40 };
  if (!color(stamens[0]?.anther_color)) {
    if (["spathe", "hibiscus"].includes(form) || habit === "cactus")
      colors[5] = pollen;
    if (form === "heliconia") colors[5] = { r: 229, g: 239, b: 56 };
  }
  if (habit === "flytrap" || habit === "pitcher" || habit === "cactus")
    colors[0] = { r: 28, g: 139, b: 83 };
  if (habit === "bonsai") colors[1] = { r: 94, g: 54, b: 37 };
  if (habit === "agave") {
    colors[0] = { r: 84, g: 158, b: 164 };
    if (!variegation.kind || variegation.kind === "None")
      colors[7] = { r: 52, g: 38, b: 37 };
  }
  colors.forEach((c, i) =>
    ramps.set(i < 2 ? foliageRamp(c) : inkRamp(c), 4 * i),
  );
  // Reserve secondary inks for the structures that have a distinct pigment.
  if (form === "bird") {
    ramps.set(inkRamp({ r: 255, g: 115, b: 14 }), 8);
    ramps.set(inkRamp({ r: 56, g: 72, b: 232 }), 12);
  }
  if (form === "corona") ramps.set(inkRamp({ r: 248, g: 154, b: 18 }), 20);
  if (form === "passion") ramps.set(inkRamp({ r: 100, g: 53, b: 173 }), 12);
  if (
    ["spur", "passion", "bleeding_heart", "foxglove"].includes(form) ||
    habit === "sundew"
  )
    ramps.set(inkRamp({ r: 255, g: 251, b: 239 }), 16);
  if (habit === "reed" || habit === "moss")
    ramps.set(inkRamp({ r: 155, g: 83, b: 46 }), 12);
  const L = oklch(colors[2]!).l;
  const drops = rows(orn.dewdrops).reduce(
    (total, drop) => total + num(drop.count, 0, 0, 12),
    0,
  );
  const veins = text(outer.vein_pattern);
  let marking = text(pattern.kind);
  if ((!marking || marking === "None") && veins && veins !== "None")
    marking = "Veins";
  const style = text(stem.style) || "Straight";
  const wind: Record<string, number> = {
    Rigid: 0.15,
    Gentle: 0.8,
    Dramatic: 1.45,
    Dancing: 1.55,
    Swirling: 1.6,
    Trembling: 1.85,
  };
  let leafForm = 1;
  const monocot =
    habit === "reed" ||
    form === "iris" ||
    form === "corona" ||
    form === "bird" ||
    taxonomy.botanical_class === "Monocot" ||
    /tulip|liliaceae|poaceae|irises|amaryllidaceae/i.test(identity);
  if (form === "iris" || form === "corona") leafForm = 10;
  else if (isVariant(LEAF_SHAPES, leaf.shape)) leafForm = blades[leaf.shape];
  else if (form === "bird" || form === "foxglove") leafForm = 2;
  else if (form === "bleeding_heart" || form === "spur") leafForm = 3;
  const defaultOrder = monocot || form === "foxglove" ? 4 : 0;
  let bloom: number;
  if (stage === "Bud") bloom = 0;
  else if (stage === "SeedHead") bloom = 1;
  else
    bloom = Math.min(
      stage === "Opening" ? 0.62 : 1,
      num(petals.bloom_progress, 1),
    );
  let defaultWind = 1;
  if (style === "Woody") defaultWind = 0.6;
  else if (family === "Poaceae") defaultWind = 1.7;
  const result: PlantTraits = {
    seed: seed >>> 0,
    dna: hash(seed ^ 0x9e3779b9),
    genus: genus || identity.match(/\b(?:ginkgo|fritillaria)\b/i)?.[0] || "",
    habit,
    monocot,
    cattail: /typha|cattail/i.test(identity),
    onto: 1,
    stem: {
      height: 72 + num(stem.height, form === "foxglove" ? 0.98 : 0.55) * 58,
      width: 0.63 + num(stem.thickness, 0.3) * 1.65 + load * 0.58,
      curve: num(stem.curvature, 0.16),
      style,
      thorns: num(obj(stem.thorns).density, 0),
      branches: text(stem.branching) || "None",
    },
    leaves: {
      form: leafForm,
      order: isVariant(LEAF_ARRANGEMENTS, leaf.arrangement)
        ? orders[leaf.arrangement]
        : defaultOrder,
      count: Array.isArray(foliage.leaves) ? Math.min(16, leaves.length) : 7,
      size: 24 + 34 * num(leaf.size, form === "bird" ? 1 : 0.55),
      droop: num(leaf.droop, 0.12),
      serration: text(leaf.serration) || "None",
      variegation: text(variegation.kind) || "None",
      veins: text(leaf.vein_pattern),
    },
    inflorescence: {
      kind,
      heads,
      spread: num(info.spread, 0.65),
      grass: family === "Poaceae",
      compound:
        kind === "CompoundUmbel" ||
        family === "Apiaceae" ||
        info.compound === true,
    },
    head: {
      form,
      fusion: fused,
      radius,
      tilt: 0.09 + load * 0.18 + wilt * 0.47,
      droop: num(outer.droop, 0.14) + wilt * 0.45,
      layers: parsed,
      center: Math.min(64, stamens.length || 5),
    },
    pattern: {
      kind: patterns[marking] ?? 1,
      scale: num(pattern.scale, 0.5),
      density: num(pattern.density, 0.5),
    },
    stage,
    bloom,
    wilt,
    buds: rows(structure.buds)
      .slice(0, 16)
      .map(b => ({
        position: num(b.position, 0.65),
        side: b.side === "Left" ? -1 : 1,
        size: 3 + 6 * num(b.size, 0.4),
        openness: num(b.openness, 0),
      })),
    ramps,
    palePetal: L > 0.86,
    darkPetal: L < 0.42,
    twoTonePetal: twoTone || colors[3] !== base,
    windResponse: wind[text(spec.wind_response)] ?? defaultWind,
    ambience: {
      aura: text(obj(spec.aura).kind),
      auraColor: (() => {
        const c = color(obj(spec.aura).color);
        return c ? packRgba(c.r, c.g, c.b) : ramps[8]!;
      })(),
      auraRadius: num(obj(spec.aura).radius, 0.7, 0.2, 2),
      auraSpeed: num(obj(spec.aura).animation_speed, 0.6, 0.1, 3),
      particles: rows(orn.particles).map(p => text(p.kind)),
      particleColors: rows(orn.particles).map(p => {
        const c = color(p.color);
        return c ? packRgba(c.r, c.g, c.b) : ramps[8]!;
      }),
      bioPattern,
      bioColor: (() => {
        const c = color(bio.color);
        return c ? packRgba(c.r, c.g, c.b) : PALETTE[13]!;
      })(),
      bioIntensity: num(bio.intensity, bioPattern ? 0.65 : 0),
      iridescence: num(obj(orn.iridescence).intensity, 0),
      glow: Math.min(
        1,
        Math.max(
          num(obj(orn.glow).intensity, 0),
          habit === "ghost_pipe" ? 0.24 : 0,
        ),
      ),
      nectary: Math.max(
        Math.min(1, Math.sqrt(drops / 12)),
        num(obj(obj(repro.nectary).glow).intensity, 0),
        num(obj(obj(repro.pistil).glow).intensity, 0),
      ),
    },
  };
  snapshots.set(result, spec);
  // A streaming update may depend on older fields not present in this YAML.
  if (!previous && typeof yamlStr === "string" && raw && !Array.isArray(raw))
    sourceYaml.set(result, yamlStr);
  return result;
}
export function atOnto(base: PlantTraits, rawOnto: number): PlantTraits {
  const onto = Math.max(0.02, Math.min(1, rawOnto));
  if (onto >= 0.999 && base.onto >= 0.999) return base;
  const next: PlantTraits = { ...base, onto };
  const snap = snapshots.get(base);
  if (snap) snapshots.set(next, snap);
  return next;
}
const q = (value: number) => Math.round(value * 256) / 256;
// Length-prefix free text so even embedded separators cannot alias another key.
const keyText = (value: string) => `${value.length}:${value}`;

export function traitsCacheKey(
  traits: PlantTraits,
  depthScale: number,
  fanLean: number,
  suppressBasal: boolean,
) {
  const { stem, leaves, inflorescence, head, pattern, buds, ramps, ambience } =
    traits;
  // Wind and airborne marks are frame inputs, never part of the engraving.
  let key = `${q(traits.seed)},${q(traits.dna)},${keyText(traits.genus)},${keyText(traits.habit)},${traits.monocot},${traits.cattail},${q(traits.onto)}`;
  key += `|${q(stem.height)},${q(stem.width)},${q(stem.curve)},${keyText(stem.style)},${q(stem.thorns)},${keyText(stem.branches)}`;
  key += `|${q(leaves.form)},${q(leaves.order)},${q(leaves.count)},${q(leaves.size)},${q(leaves.droop)},${keyText(leaves.serration)},${keyText(leaves.variegation)},${keyText(leaves.veins)}`;
  key += `|${keyText(inflorescence.kind)},${q(inflorescence.heads)},${q(inflorescence.spread)},${inflorescence.grass},${inflorescence.compound}`;
  key += `|${keyText(head.form)},${keyText(head.fusion)},${q(head.radius)},${q(head.tilt)},${q(head.droop)},${q(head.center)},${head.layers.length}`;
  for (const layer of head.layers) {
    key += `|${keyText(layer.shape)},${q(layer.count)},${q(layer.width)},${q(layer.length)},${q(layer.angle)},${q(layer.curl)},${keyText(layer.edge)},${q(layer.curvature)}`;
  }
  key += `|${q(pattern.kind)},${q(pattern.scale)},${q(pattern.density)},${q(traits.bloom)},${q(traits.wilt)},${keyText(traits.stage)},${buds.length}`;
  for (const bud of buds) {
    key += `|${q(bud.position)},${q(bud.side)},${q(bud.size)},${q(bud.openness)}`;
  }
  // Uint32 ramp entries are already integral, so quantization is a no-op.
  key += `|${ramps.join(",")}|${traits.palePetal},${traits.darkPetal},${traits.twoTonePetal}`;
  key += `|${q(ambience.glow)},${keyText(ambience.bioPattern)},${q(ambience.nectary)}`;
  return `${key}|${q(depthScale)},${q(fanLean)},${suppressBasal}`;
}
export function genomeToTraits(g: Uint8Array, seed: number) {
  if (g.length !== 16) throw new RangeError("Expected a 16-byte genome");
  const t = parsePlantTraits(undefined, seed),
    kind = g[5]!,
    form = g[7]!,
    pigment = g[11]!;
  const cm =
    [3, 4, 6, 8, 11, 15, 20, 28, 38, 52, 70, 95, 125, 160, 190, 220][g[14]!] ??
    52;
  t.stem.height =
    66 +
    (Math.log(cm / 3) / Math.log(220 / 3)) *
      (kind <= 1 || kind === 9 ? 26 : 39);
  t.stem.curve = 0;
  let heads = 11;
  if (kind <= 1) heads = 1;
  else if (form === 5) heads = 3;
  else if (kind === 6) heads = 12;
  t.inflorescence = {
    kind:
      [
        "Solitary",
        "Capitulum",
        "Umbel",
        "CompoundUmbel",
        "Raceme",
        "Spike",
        "Panicle",
        "Cyme",
        "Corymb",
        "Globose",
        "Spray",
      ][kind] ?? "Spray",
    heads,
    spread: 1,
    grass: form === 12,
    compound: kind === 3,
  };
  t.leaves = {
    ...t.leaves,
    form: g[10]!,
    order: g[9]!,
    size: 44,
    droop: 0,
    count: g[9]! >= 2 ? 10 : 7,
  };
  if (form === 5) t.head.form = "orchid";
  else if (form === 3) t.head.form = "pea";
  else if (form === 8) t.head.form = "ray";
  else if (form === 11) t.head.form = "iris";
  else if (form === 6 || form === 7) t.head.form = "fused";
  else if (form === 10 || form === 4) t.head.form = "hood";
  else t.head.form = "whorl";
  if (kind <= 1) t.head.radius = 28;
  else if (form === 5) t.head.radius = 16;
  else if (form === 3) t.head.radius = 9;
  else t.head.radius = 6.8;
  t.head.tilt = t.head.droop = 0;
  t.head.layers[0]!.count = form === 8 ? 21 + (g[4]! % 5) : 3 + (g[6]! % 4);
  t.head.layers[0]!.shape = form === 8 ? "Ligulate" : "Ovate";
  t.head.fusion = form === 7 ? "Trumpet" : "Bell";
  t.head.center =
    [5, 1, 18, 16, 6, 10, 6, 4, 15, 3, 3, 10, 5, 5, 2, 5][g[8]!] ?? 5;
  t.pattern.kind = g[12]!;
  t.palePetal = pigment === 1;
  t.twoTonePetal = t.darkPetal = false;
  const index = [8, 12, 12, 16, 20, 24, 16, 28][pigment] ?? 8;
  [8, 8, index, index, 24, 12, 12, 20].forEach((start, i) =>
    t.ramps.set(PALETTE.subarray(start, start + 4), 4 * i),
  );
  return t;
}
