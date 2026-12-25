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
export type Habit =
  | "flower"
  | "fern"
  | "rosette"
  | "sundew"
  | "waterlily"
  | "horsetail"
  | "reed"
  | "moss"
  | "salicornia"
  | "pitcher"
  | "flytrap"
  | "cactus"
  | "ghost_pipe"
  | "monstera"
  | "bonsai"
  | "agave"
  | "bamboo";

export function habitFor(identity: string): Habit {
  if (/nepenthes|sarracenia|pitcher/i.test(identity)) return "pitcher";
  if (/dionaea|flytrap|venus[ -]?fly/i.test(identity)) return "flytrap";
  if (/monotropa|ghost[ -]?pipe/i.test(identity)) return "ghost_pipe";
  if (
    /echeveria|sempervivum|succulent|crassulaceae|haworthia|\brosette\b/i.test(
      identity,
    )
  )
    return "rosette";
  if (
    /cactus|cactaceae|opuntia|prickly[ -]?pear|cereus|saguaro|epiphyllum/i.test(
      identity,
    )
  )
    return "cactus";
  if (/monstera|philodendron|split[ -]?leaf/i.test(identity)) return "monstera";
  if (/sakura|cherry[ -]?blossom|ginkgo|bonsai|prunus/i.test(identity))
    return "bonsai";
  if (/agave|aloe|yucca/i.test(identity)) return "agave";
  if (/bamboo|phyllostachys|bambusa/i.test(identity)) return "bamboo";
  if (/nymphaea|nelumbo|water[ -]?lil(?:y|ies)|lotus/i.test(identity))
    return "waterlily";
  if (/equisetum|horsetail/i.test(identity)) return "horsetail";
  if (/adiantum|fern|pteridaceae|polypodiaceae|dryopteris/i.test(identity))
    return "fern";
  if (/drosera|sundew/i.test(identity)) return "sundew";
  if (/salicornia|glasswort|samphire/i.test(identity)) return "salicornia";
  if (/typha|cattail|sedge|carex|cyperaceae|reed\b|phragmites/i.test(identity))
    return "reed";
  if (/moss|sphagnum|bryum|polytrichum|bryaceae/i.test(identity)) return "moss";
  return "flower";
}

export type Form =
  | "rose"
  | "tulip"
  | "spathe"
  | "lily"
  | "hibiscus"
  | "pompon"
  | "fuchsia"
  | "allium"
  | "slipper"
  | "banksia"
  | "heliconia"
  | "dandelion"
  | "corona"
  | "spur"
  | "foxglove"
  | "passion"
  | "protea"
  | "bleeding_heart"
  | "bird"
  | "whorl"
  | "ray"
  | "pea"
  | "iris"
  | "orchid"
  | "hood"
  | "fused";

export function formFor(
  identity: string,
  family: unknown,
  arrangement: unknown,
  shape: PetalShape,
  count: number,
  fusion: string,
  layerCount = 1,
): Form {
  if (/dandelion|taraxacum|puff|goatsbeard|seedhead/i.test(identity))
    return "dandelion";
  if (/paphiopedilum|cypripedium|slipper/i.test(identity)) return "slipper";
  if (/heliconia|lobster[ -]?claw/i.test(identity)) return "heliconia";
  if (
    /banksia|callistemon|bottlebrush|kniphofia|red[ -]?hot[ -]?poker/i.test(
      identity,
    )
  )
    return "banksia";
  if (
    /zantedeschia|calla|anthurium|spathiphyllum|peace[ -]?lily|arisaema|amorphophallus|tacca|bat[ -]?flower/i.test(
      identity,
    )
  )
    return "spathe";
  if (/fuchsia|abutilon|fritillaria|fritillary/i.test(identity))
    return "fuchsia";
  if (
    /allium|agapanthus|hydrangea|cirsium|thistle|scabiosa|echinops/i.test(
      identity,
    ) ||
    family === "Hydrangeaceae"
  )
    return "allium";
  if (/narcissus|daffodil|jonquil/i.test(identity)) return "corona";
  if (/aquilegia|columbine/i.test(identity)) return "spur";
  if (/digitalis|foxglove/i.test(identity)) return "foxglove";
  if (/passiflora|passion[ -]?flower/i.test(identity)) return "passion";
  if (/protea/i.test(identity)) return "protea";
  if (/lamprocapnos|dicentra|bleeding[ _-]?heart/i.test(identity))
    return "bleeding_heart";
  if (/strelitzia|bird[ -]of[ -]paradise/i.test(identity)) return "bird";
  if (
    /hibiscus|alcea|hollyhock|malva|mallow|datura|moonflower/i.test(identity) ||
    family === "Malvaceae"
  )
    return "hibiscus";
  if (
    /\brosa\b|\brose\b|roses\b|paeonia|peony|ranunculus|camellia|gardenia|lisianthus|eustoma/i.test(
      identity,
    ) ||
    family === "Paeoniaceae" ||
    (family === "Rosaceae" && arrangement === "Spiral") ||
    (arrangement === "Spiral" && layerCount >= 2 && shape !== "Ligulate")
  )
    return "rose";
  if (
    /tulipa|\btulip\b|magnolia|crocus/i.test(identity) ||
    family === "Magnoliaceae"
  )
    return "tulip";
  if (
    /dahlia|chrysanthemum|carnation|dianthus|pom\b|zinnia|marigold|tagetes/i.test(
      identity,
    )
  )
    return "pompon";
  if (
    /lilium|hippeastrum|amaryllis|hemerocallis|daylily|alstroemeria|\blily\b/i.test(
      identity,
    )
  )
    return "lily";
  if (arrangement === "Papilionaceous") return "pea";
  if (family === "Iridaceae" || /\biris(es)?\b/i.test(identity)) return "iris";
  if (family === "Orchidaceae") return "orchid";
  if (
    family === "Lamiaceae" ||
    arrangement === "Bilabiate" ||
    arrangement === "Hooded"
  )
    return "hood";
  if (fusion !== "Free" || shape === "Tubular") return "fused";
  if (arrangement === "Zygomorphic") return "orchid";
  if (family === "Asteraceae" || shape === "Ligulate") return "ray";
  if (count >= 24 && arrangement !== "Spiral") return "pompon";
  return "whorl";
}
