import { parse as parseYaml } from "yaml";
import { isRecord } from "../lib/utils.ts";

export type StructureType = "trough" | "parterre" | "fountain" | "arch";
export type ContainerType =
  | "tie"
  | "wrap"
  | "basket"
  | "vase"
  | "urn"
  | StructureType;
export type ContainerMaterial =
  | "kraft"
  | "tissue"
  | "silk"
  | "ceramic"
  | "glass"
  | "wicker"
  | "metal"
  | "stone"
  | "marble";
export type AccentType = "ribbon" | "bow" | "twine" | "trim" | "band" | "none";
export type BaseType = "none" | "saucer" | "pedestal" | "plinth";

export type RgbColor = { r: number; g: number; b: number };

/** Structured adornment spec: AI picks the visual vocabulary. */
export type AdornmentSpec = {
  container: {
    type: ContainerType;
    material: ContainerMaterial;
    color: RgbColor;
  };
  accent: {
    type: AccentType;
    color: RgbColor;
  };
  base?: {
    type: BaseType;
    color: RgbColor;
  };
  mood: string;
  evolved_from?: string;
};

export type CompositionStyle =
  | "dome"
  | "fan"
  | "cascade"
  | "asymmetric"
  | "pyramid"
  | "meadow"
  | "ikebana"
  | "crescent";
export type HeightArc = "crowned" | "even" | "tiered" | "wild";
export type StemTier = "back" | "middle" | "front";

export type StemPlacement = {
  index: number;
  tier: StemTier;
  /** Normalized horizontal slot across the vessel mouth, -1 (left) to +1 (right). */
  x: number;
  /** Relative stem scale multiplier, 0.65 to 1.05. */
  height: number;
  /** Outward fan/lean angle in degrees, -40 to +40. */
  lean: number;
};

export type CompositionPlan = {
  style: CompositionStyle;
  asymmetry: number;
  height_arc: HeightArc;
  placements?: StemPlacement[];
};

/** Metadata returned by the AI combine endpoint, stored as arrangement override. */
export type ArrangementMeta = {
  name?: string;
  adornments?: string[];
  sprite_hints?: {
    dominant_color?: string;
    secondary_color?: string;
    accent_style?: string;
  };
  harmony_note?: string;
  adornment_spec?: AdornmentSpec;
  composition?: CompositionPlan;
};

const CONTAINER_TYPES = new Set<string>([
  "tie",
  "wrap",
  "basket",
  "vase",
  "urn",
  "trough",
  "parterre",
  "fountain",
  "arch",
]);
const CONTAINER_MATERIALS = new Set<string>([
  "kraft",
  "tissue",
  "silk",
  "ceramic",
  "glass",
  "wicker",
  "metal",
  "stone",
  "marble",
]);
const ACCENT_TYPES = new Set<string>([
  "ribbon",
  "bow",
  "twine",
  "trim",
  "band",
  "none",
]);
const BASE_TYPES = new Set<string>(["none", "saucer", "pedestal", "plinth"]);

function parseRgb(v: unknown): RgbColor | null {
  if (!isRecord(v)) return null;
  if (
    typeof v.r === "number" &&
    typeof v.g === "number" &&
    typeof v.b === "number"
  ) {
    return { r: v.r, g: v.g, b: v.b };
  }
  return null;
}

export function isStructureType(v: string): v is StructureType {
  return v === "trough" || v === "parterre" || v === "fountain" || v === "arch";
}

function parseContainerType(v: unknown): ContainerType | null {
  if (typeof v !== "string" || !CONTAINER_TYPES.has(v)) return null;
  if (
    v === "tie" ||
    v === "wrap" ||
    v === "basket" ||
    v === "vase" ||
    v === "urn" ||
    isStructureType(v)
  ) {
    return v;
  }
  return null;
}

function parseContainerMaterial(v: unknown): ContainerMaterial | null {
  if (typeof v !== "string" || !CONTAINER_MATERIALS.has(v)) return null;
  if (
    v === "kraft" ||
    v === "tissue" ||
    v === "silk" ||
    v === "ceramic" ||
    v === "glass" ||
    v === "wicker" ||
    v === "metal" ||
    v === "stone" ||
    v === "marble"
  ) {
    return v;
  }
  return null;
}

function parseAccentType(v: unknown): AccentType | null {
  if (typeof v !== "string" || !ACCENT_TYPES.has(v)) return null;
  if (
    v === "ribbon" ||
    v === "bow" ||
    v === "twine" ||
    v === "trim" ||
    v === "band" ||
    v === "none"
  ) {
    return v;
  }
  return null;
}

function parseBaseType(v: unknown): BaseType | null {
  if (typeof v !== "string" || !BASE_TYPES.has(v)) return null;
  if (v === "none" || v === "saucer" || v === "pedestal" || v === "plinth") {
    return v;
  }
  return null;
}

function parseAdornmentSpec(v: unknown): AdornmentSpec | undefined {
  if (!isRecord(v)) return undefined;
  const c = isRecord(v.container) ? v.container : null;
  const a = isRecord(v.accent) ? v.accent : null;
  if (!c || !a || typeof v.mood !== "string" || !v.mood) return undefined;
  const cType = parseContainerType(c.type);
  const cMat = parseContainerMaterial(c.material);
  const cColor = parseRgb(c.color);
  const aType = parseAccentType(a.type);
  const aColor = parseRgb(a.color);
  if (!cType || !cMat || !cColor || !aType || !aColor) return undefined;

  let base: AdornmentSpec["base"];
  if (isRecord(v.base)) {
    const bType = parseBaseType(v.base.type);
    const bColor = parseRgb(v.base.color);
    if (bType && bColor) {
      base = { type: bType, color: bColor };
    }
  }

  return {
    container: { type: cType, material: cMat, color: cColor },
    accent: { type: aType, color: aColor },
    base,
    mood: v.mood,
    evolved_from:
      typeof v.evolved_from === "string" ? v.evolved_from : undefined,
  };
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseComposition(v: unknown): CompositionPlan | undefined {
  if (!isRecord(v)) return undefined;
  const { style, height_arc, asymmetry, placements } = v;
  if (
    style !== "dome" &&
    style !== "fan" &&
    style !== "cascade" &&
    style !== "asymmetric" &&
    style !== "pyramid" &&
    style !== "meadow" &&
    style !== "ikebana" &&
    style !== "crescent"
  )
    return undefined;
  if (
    height_arc !== "crowned" &&
    height_arc !== "even" &&
    height_arc !== "tiered" &&
    height_arc !== "wild"
  )
    return undefined;
  if (!finite(asymmetry)) return undefined;
  const plan: CompositionPlan = {
    style,
    height_arc,
    asymmetry: Math.max(-1, Math.min(1, asymmetry)),
  };
  if (placements === undefined) return plan;
  if (!Array.isArray(placements)) return undefined;
  plan.placements = [];
  for (const slot of placements) {
    if (!isRecord(slot)) continue;
    const { index, tier, x, height, lean } = slot;
    if (
      !finite(index) ||
      !Number.isInteger(index) ||
      index < 0 ||
      !finite(x) ||
      !finite(height) ||
      !finite(lean)
    )
      continue;
    if (tier !== "back" && tier !== "middle" && tier !== "front") continue;
    plan.placements.push({
      index,
      tier,
      x: Math.max(-1, Math.min(1, x)),
      height: Math.max(0.65, Math.min(1.05, height)),
      lean: Math.max(-40, Math.min(40, lean)),
    });
  }
  return plan;
}

/**
 * Parse raw JSON/YAML into ArrangementMeta, stripping adornment_spec if it
 * fails structural validation (legacy records from before Output.object).
 */
export function parseArrangementMeta(
  rawStr: string,
): ArrangementMeta | undefined {
  try {
    const raw: unknown = parseYaml(rawStr);
    if (!isRecord(raw)) return undefined;
    const adornments = Array.isArray(raw.adornments)
      ? raw.adornments.filter((x): x is string => typeof x === "string")
      : undefined;
    let hints: ArrangementMeta["sprite_hints"];
    if (isRecord(raw.sprite_hints)) {
      const { dominant_color, secondary_color, accent_style } =
        raw.sprite_hints;
      hints = {
        dominant_color:
          typeof dominant_color === "string" ? dominant_color : undefined,
        secondary_color:
          typeof secondary_color === "string" ? secondary_color : undefined,
        accent_style:
          typeof accent_style === "string" ? accent_style : undefined,
      };
    }

    return {
      name: typeof raw.name === "string" ? raw.name : undefined,
      adornments,
      sprite_hints: hints,
      harmony_note:
        typeof raw.harmony_note === "string" ? raw.harmony_note : undefined,
      adornment_spec: parseAdornmentSpec(raw.adornment_spec),
      composition: parseComposition(raw.composition),
    };
  } catch {
    return undefined;
  }
}

/** The rungs an arrangement climbs as merges grow it: the fewest flowers that stand in each container. */
const CONTAINER_LADDER: ReadonlyArray<{
  from: number;
  options: readonly ContainerType[];
}> = [
  { from: 2, options: ["tie"] },
  { from: 4, options: ["wrap"] },
  { from: 7, options: ["basket"] },
  { from: 10, options: ["vase"] },
  { from: 15, options: ["urn", "trough"] },
  { from: 24, options: ["trough", "parterre", "fountain", "arch"] },
];

/** Arrangement level 1..7 derived from stem count (1=stem, 6=centerpiece, 7=installation). */
export function levelForCount(count: number): number {
  return 1 + CONTAINER_LADDER.filter(r => count >= r.from).length;
}

/**
 * The container, base and legal options an arrangement of `count` flowers
 * stands in. A legal `preferred` container wins; otherwise count >= 24 picks
 * deterministically from the architectural installation structures by `seed`.
 */
export function containerForCount(
  count: number,
  preferred?: ContainerType,
  seed = 0,
): {
  container: ContainerType;
  base: BaseType;
  options: readonly ContainerType[];
} | null {
  const rung = CONTAINER_LADDER.findLast(r => count >= r.from);
  if (!rung) return null;
  const { options } = rung;
  const hash = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b) >>> 0;
  const fallback =
    count >= 24 ? options[(hash >>> 8) % options.length]! : options[0]!;
  const container =
    preferred && options.includes(preferred) ? preferred : fallback;
  const base: BaseType = container === "urn" ? "pedestal" : "none";
  return { container, base, options };
}

type OverrideRow = {
  partPath: string;
  overrideJson: string;
  forkedFrom: string;
};

/** One flower of an arrangement and the seed it is drawn with. */
export type ArrangementFlower = { spec: string; sid: number };

const seeds = new Map<string, number>();

/** FNV-1a: a flower keeps its seed, and so its look, whatever slot it moves to. */
function specSeed(spec: string): number {
  const cached = seeds.get(spec);
  if (cached !== undefined) return cached;
  let hash = 2166136261;
  for (let i = 0; i < spec.length; i++) {
    hash = Math.imul(hash ^ spec.charCodeAt(i), 16777619) >>> 0;
  }
  if (seeds.size >= 1024) seeds.delete(seeds.keys().next().value!);
  seeds.set(spec, hash);
  return hash;
}

// Both React's grouped arrays and the bridge's live row maps expose values().
type OverrideRows = { values(): Iterable<OverrideRow> };

export function isConstituent(row: Pick<OverrideRow, "partPath">): boolean {
  return /^constituent:\d+$/.test(row.partPath);
}

function countConstituents(rows: OverrideRows): number {
  let count = 0;
  for (const row of rows.values()) if (isConstituent(row)) count++;
  return count;
}

export function constituentsFrom(overrides: OverrideRows) {
  const slots: { index: number; spec: string }[] = [];
  for (const row of overrides.values()) {
    if (isConstituent(row)) {
      slots.push({
        index: Number(row.partPath.slice("constituent:".length)),
        spec: row.overrideJson,
      });
    }
  }
  return slots.sort((a, b) => a.index - b.index);
}

/** An arrangement's flowers from its session's overrides, in slot order; empty for a single flower. */
export function arrangementFlowers(
  overrides: OverrideRows,
): ArrangementFlower[] {
  return constituentsFrom(overrides).map(({ spec }) => ({
    spec,
    sid: specSeed(spec),
  }));
}

/** The AI's name, container and hints for an arrangement, once they have arrived. */
function arrangementMeta(overrides: OverrideRows): ArrangementMeta | null {
  for (const row of overrides.values()) {
    if (row.partPath === "arrangement")
      return parseArrangementMeta(row.overrideJson) ?? null;
  }
  return null;
}

/** The two sessions an arrangement was merged from, or null for one that was not. */
function mergedFrom(overrides: OverrideRows): [string, string] | null {
  for (const row of overrides.values()) {
    if (row.partPath !== "lineage" && !row.partPath.startsWith("constituent:"))
      continue;
    const parents = row.forkedFrom?.match(/^merge:(\d+)\+(\d+)$/);
    if (parents) return [parents[1]!, parents[2]!];
  }
  return null;
}

/**
 * An arrangement's look: its own AI meta, or until that arrives, the meta
 * of the parent it grew from that holds more flowers. The container keeps
 * its parent's material and colors from the moment of the merge.
 */
export function inheritedMeta(
  sessionId: string,
  bySession: ReadonlyMap<string, OverrideRows>,
  flowerCounts?: ReadonlyMap<string, number>,
): ArrangementMeta | null {
  const memo = new Map<string, ArrangementMeta | null>();
  function lookup(id: string): ArrangementMeta | null {
    const cached = memo.get(id);
    if (cached !== undefined) return cached;
    memo.set(id, null);
    const result = resolve(id);
    memo.set(id, result);
    return result;
  }
  function resolve(id: string): ArrangementMeta | null {
    const rows = bySession.get(id) ?? [];
    const own = arrangementMeta(rows);
    if (own) return own;
    const parents = mergedFrom(rows);
    if (!parents) return null;
    const size = (sid: string) =>
      Math.max(
        1,
        flowerCounts?.get(sid) ?? countConstituents(bySession.get(sid) ?? []),
      );
    const [larger, smaller] =
      size(parents[0]) >= size(parents[1]) ? parents : [parents[1], parents[0]];
    const inherited = lookup(larger) ?? lookup(smaller);
    if (!inherited?.composition?.placements) return inherited;
    // Parent placement indices belong to the parent's stem list, not the merged one.
    const { placements: _stale, ...rest } = inherited.composition;
    return { ...inherited, composition: rest };
  }
  return lookup(sessionId);
}

/** Archived sessions retain their flower count even after their stems are pruned. */
export function flowerCountEntry(session: {
  id: bigint;
  flowerCount: number;
}): [string, number] {
  return [String(session.id), Math.max(1, Number(session.flowerCount) || 1)];
}

/** Overrides grouped by session id. */
export function overridesBySession<
  T extends OverrideRow & { sessionId: bigint },
>(overrides: Iterable<T>): Map<string, T[]> {
  const bySession = new Map<string, T[]>();
  for (const row of overrides) {
    const id = String(row.sessionId);
    const rows = bySession.get(id);
    if (rows) rows.push(row);
    else bySession.set(id, [row]);
  }
  return bySession;
}
