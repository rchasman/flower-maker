import { expect, test } from "bun:test";
import {
  ArrangementSchema,
  buildCombinePrompt,
  handleCombine,
} from "./combine";

const color = { r: 1, g: 0.5, b: 0 };
const placement = { index: 0, tier: "back", x: -1, height: 1.05, lean: -40 };
const composition = {
  style: "crescent",
  asymmetry: -0.5,
  height_arc: "tiered",
  placements: [
    placement,
    { index: 1, tier: "front", x: 1, height: 0.65, lean: 40 },
  ],
};
const arrangement = {
  name: "Copper Moon",
  arrangement_level: "installation",
  description: "Two arcs of orange",
  adornments: ["urn"],
  sprite_hints: { dominant_color: "orange" },
  adornment_spec: {
    container: { type: "urn", material: "metal", color },
    accent: { type: "none", color },
    base: { type: "plinth", color },
    mood: "dramatic",
  },
  harmony_note: "Amber echoes copper.",
  composition,
};

test("a florist can plan a crescent at the limits of the vessel", () => {
  expect(ArrangementSchema.parse(arrangement)).toMatchObject({ composition });
});

test("the florist rejects unknown styles, arcs, tiers and impossible placements", () => {
  for (const invalid of [
    { style: "spiral" },
    { height_arc: "flat" },
    { asymmetry: 1.1 },
    { placements: [placement, placement] },
    { placements: [placement, { ...placement, index: 2 }] },
    ...[
      { tier: "rear" },
      { index: 40 },
      { index: 0.5 },
      { x: -1.1 },
      { height: 0.64 },
      { height: 1.06 },
      { lean: 41 },
    ].map(change => ({ placements: [{ ...placement, ...change }] })),
  ]) {
    expect(
      ArrangementSchema.safeParse({
        ...arrangement,
        composition: { ...composition, ...invalid },
      }).success,
    ).toBe(false);
  }
});

test("the florist gets indexed stems, a fixed installation plinth and valid evolution materials", () => {
  const prompt = buildCombinePrompt({
    spec_a: {},
    spec_b: {},
    total_count: 24,
    level: "installation",
    rung: { container: "urn", base: "plinth" },
    parent_adornments: [{ mood: "rustic" }],
    constituents: [
      { index: 0, name: "Copper Iris", color },
      { index: 1, name: "Sun Rose" },
    ],
  });
  expect(prompt).toContain('"index":0');
  expect(prompt).toContain("Copper Iris");
  expect(prompt).toContain("Sun Rose");
  expect(prompt).toContain('container.type to "urn"');
  expect(prompt).toContain('base.type to "plinth"');
  expect(prompt).toContain("rustic");
  expect(prompt).not.toContain("linen");
});

test("invalid requests are rejected before model generation", async () => {
  for (const body of [
    "{",
    JSON.stringify({
      spec_a: {},
      spec_b: {},
      total_count: 2,
      level: "group",
      constituents: [{ index: -1 }],
    }),
  ]) {
    const response = await handleCombine(
      new Request("http://localhost/api/flower/combine", {
        method: "POST",
        body,
      }),
    );
    expect(response.status).toBe(400);
  }
});
