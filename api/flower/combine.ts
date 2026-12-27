import { streamText, Output, gateway } from "ai";
import { ARRANGEMENT_MODEL } from "../config/models";
import { z } from "zod";

const COMBINE_SYSTEM_PROMPT = `You are an expert florist describing what happens when flowers are combined into arrangements. Given two flower specs and their counts, describe what the combination becomes.

Focus on:
- How the flowers complement or contrast each other
- What adornments are appropriate for this arrangement level
- The color story and mood
- A poetic name for the arrangement

Available container types for adornment_spec:
- tie: band around stems (for small groups)
- wrap: paper cone wrapping (for bunches)
- basket: woven container, wider than wrap (for arrangements)
- vase: ceramic/glass with neck (for bouquets)
- urn: fluted pedestal urn (for centerpieces)
- trough: carved stone planter (for centerpieces or installations)
- parterre, fountain or arch: architectural installations

Materials affect the visual feel:
- kraft: warm paper, opaque, slightly desaturated
- tissue: translucent, soft, light
- silk: rich, saturated, true color
- ceramic: cool tones, solid, slightly desaturated
- glass: transparent, tinted, light
- wicker: warm, textured, earthy
- metal: dark, sleek, desaturated

Pick colors that harmonize with the flowers: complement, analogous, or accent. The container should feel like it belongs with these specific flowers. Colors are RGB 0-1.

Choose adornment_spec.container.type BEFORE planning composition. Use ceramic, metal or glass only for a vase or urn. Use stone or marble for a trough, parterre, fountain or arch.

Florist Arrangement Composition:
Choose a cohesive composition.style for the vessel: tight dome or fan for a tie or wrap, airy meadow or cascade for a basket, balanced dome, asymmetric or ikebana for a vase, grand pyramid, crescent or cascade for a pedestal urn. Set asymmetry from -1 (left) to 1 (right) and height_arc to crowned, even, tiered or wild.
When constituents are provided, give composition.placements exactly one entry for every supplied index 0..N-1 (up to 40 stems). Preserve each stem's index. Otherwise use an empty array.
- tier: back for tall spikes, architectural stems and broad backdrops; middle for hero focal blooms, alternating contrasting colors; front for smaller accents and delicate or trailing blooms spilling gently outward.
- x: spread across the vessel mouth from -1 to 1, balanced or intentionally asymmetric for ikebana or crescent.
- height: relative scale 0.65..1.05, taller in back, focal in middle and lower in front.
- lean: outward angle in degrees from -40 to 40, negative left and positive right. Fan outer stems wider than central stems.

Respond with structured JSON matching the schema provided.`;

const AdornmentSpecSchema = z.object({
  container: z.object({
    type: z.enum([
      "tie",
      "wrap",
      "basket",
      "vase",
      "urn",
      "trough",
      "parterre",
      "fountain",
      "arch",
    ]),
    material: z.enum([
      "kraft",
      "tissue",
      "silk",
      "ceramic",
      "glass",
      "wicker",
      "metal",
      "stone",
      "marble",
    ]),
    color: z
      .object({ r: z.number(), g: z.number(), b: z.number() })
      .describe("RGB 0-1, derived from the flowers' palette"),
  }),
  accent: z.object({
    type: z.enum(["ribbon", "bow", "twine", "trim", "band", "none"]),
    color: z.object({ r: z.number(), g: z.number(), b: z.number() }),
  }),
  base: z
    .object({
      type: z.enum(["none", "saucer", "pedestal", "plinth"]),
      color: z.object({ r: z.number(), g: z.number(), b: z.number() }),
    })
    .optional(),
  mood: z
    .string()
    .describe("rustic, elegant, wild, minimal, lush, or dramatic"),
  evolved_from: z
    .string()
    .optional()
    .describe(
      "Description of what this adornment evolved from, if merging existing arrangements",
    ),
});

const stemIndex = z.number().int().min(0).max(39);
const spread = z.number().min(-1).max(1);
const CompositionSchema = z.object({
  style: z.enum([
    "dome",
    "fan",
    "cascade",
    "asymmetric",
    "pyramid",
    "meadow",
    "ikebana",
    "crescent",
  ]),
  asymmetry: spread,
  height_arc: z.enum(["crowned", "even", "tiered", "wild"]),
  placements: z
    .array(
      z.object({
        index: stemIndex,
        tier: z.enum(["back", "middle", "front"]),
        x: spread,
        height: z.number().min(0.65).max(1.05),
        lean: z.number().min(-40).max(40),
      }),
    )
    .max(40)
    .refine(placements => {
      const indices = new Set(placements.map(stem => stem.index));
      return placements.every((_, index) => indices.has(index));
    }, "Place every stem index exactly once"),
});

export const ArrangementSchema = z.object({
  adornment_spec: AdornmentSpecSchema.describe(
    "Structured adornment specification for rendering",
  ),
  composition: CompositionSchema,
  name: z.string().describe("A poetic name for the combined arrangement"),
  arrangement_level: z
    .string()
    .describe(
      "stem, group, bunch, arrangement, bouquet, centerpiece, or installation",
    ),
  description: z
    .string()
    .describe(
      "What this combination has become: the visual story, color relationships, how the flowers interact",
    ),
  adornments: z
    .array(z.string())
    .describe("Physical additions: wrap type, ribbon, vase, stand, etc."),
  sprite_hints: z.object({
    dominant_color: z.string(),
    secondary_color: z.string().optional(),
    accent_style: z.string().optional(),
  }),
  harmony_note: z
    .string()
    .describe("One sentence on why these flowers work together"),
});

const ConstituentSummarySchema = z.object({
  index: stemIndex,
  name: z.string().optional(),
  species: z.string().optional(),
  family: z.string().optional(),
  color: z.object({ r: z.number(), g: z.number(), b: z.number() }).optional(),
  height: z.number().optional(),
  form: z.string().optional(),
  head_count: z.number().optional(),
  aura: z.string().optional(),
});
export type ConstituentSummary = z.infer<typeof ConstituentSummarySchema>;

const specSchema = z.record(z.string(), z.unknown()).nullable();
const CombineRequest = z.object({
  spec_a: specSchema,
  spec_b: specSchema,
  total_count: z.number().int().positive(),
  level: z.enum([
    "stem",
    "group",
    "bunch",
    "arrangement",
    "bouquet",
    "centerpiece",
    "installation",
  ]),
  rung: z
    .object({
      container: AdornmentSpecSchema.shape.container.shape.type,
      base: AdornmentSpecSchema.shape.base.unwrap().shape.type,
      options: z
        .array(AdornmentSpecSchema.shape.container.shape.type)
        .optional(),
    })
    .nullish(),
  parent_adornments: z.array(z.record(z.string(), z.unknown())).optional(),
  constituents: z
    .array(ConstituentSummarySchema)
    .max(40)
    .refine(stems => stems.every((stem, index) => stem.index === index))
    .optional(),
});

type Rung = NonNullable<z.infer<typeof CombineRequest>["rung"]>;

function containerOptions(rung: Rung) {
  return rung.options?.length ? rung.options : [rung.container];
}

export function schemaForRung(rung?: Rung | null) {
  if (!rung) return ArrangementSchema;
  return ArrangementSchema.extend({
    adornment_spec: AdornmentSpecSchema.extend({
      container: AdornmentSpecSchema.shape.container.extend({
        type: z.enum(containerOptions(rung)),
      }),
    }),
  });
}

const structureGuide: Partial<Record<Rung["container"], string>> = {
  urn: "formal, regal, classic. Set base.type to pedestal and arrange a crowned dome or grand pyramid.",
  trough:
    "rustic, architectural, wild (Roman carved stone trough). Spread x evenly across -1..1 in 3 height terraces, lean within 20 degrees.",
  parterre:
    "meadow, many small or mixed blooms (raised stone courtyard bed). Use the full width, tall stems in back, lean within 12 degrees.",
  fountain:
    "lush, romantic, trailing (octagonal tiered stone fountain basin). Back stems fill the upper bowl, middle and front stems flank it.",
  arch: "tall spikes, climbers, dramatic (wrought-iron & stone pergola floral arch). Place the tallest stems in back near x = -1 and 1, focal blooms centered, lean within 10 degrees.",
};

export function buildCombinePrompt(body: z.infer<typeof CombineRequest>) {
  const parts = [
    `Combine these flowers at level ${body.level} (${body.total_count} total flowers):`,
    `Flower A: ${JSON.stringify(body.spec_a)}`,
    `Flower B: ${JSON.stringify(body.spec_b)}`,
  ];
  if (body.rung) {
    const options = containerOptions(body.rung);
    if (options.length > 1) {
      parts.push(
        [
          `Choose container.type from ${options.join(" | ")} BEFORE placing stems. Match the structure to the flowers, then tailor composition.placements to it:`,
          ...options.map(
            type =>
              `- ${type}: ${structureGuide[type] ?? "Follow the vessel composition guide."}`,
          ),
          'For architectural structures use stone or marble and set base.type to "none".',
        ].join("\n"),
      );
    } else {
      parts.push(
        `Set container.type to "${options[0]}" and base.type to "${body.rung.base}". Choose material, colors and accent for this vessel.`,
      );
    }
  }
  if (body.constituents?.length) {
    parts.push(
      `Return one composition.placements entry for each index 0..${body.constituents.length - 1}. Constituent summaries: ${JSON.stringify(body.constituents)}`,
    );
  }
  if (body.parent_adornments?.length) {
    parts.push(`Previous arrangement adornments (evolve, don't reset): ${JSON.stringify(body.parent_adornments)}
Reinforce similar materials and blend contrasts (kraft + silk can become wicker). Carry the lineage into ceramic, metal or glass only for a vase or urn, or stone or marble for architectural structures. Evolve accents from twine to ribbon to bow. Describe the transition in evolved_from.`);
  }
  return parts.join("\n\n");
}

export async function handleCombine(request: Request) {
  const parsed = CombineRequest.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return Response.json({ error: "Invalid combine request" }, { status: 400 });
  const schema = schemaForRung(parsed.data.rung).extend({
    composition: CompositionSchema.extend({
      placements: CompositionSchema.shape.placements.length(
        parsed.data.constituents?.length ?? 0,
      ),
    }),
  });
  const result = streamText({
    model: gateway(ARRANGEMENT_MODEL),
    system: COMBINE_SYSTEM_PROMPT,
    output: Output.object({ schema }),
    prompt: buildCombinePrompt(parsed.data),
  });
  return result.toTextStreamResponse();
}
