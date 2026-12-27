import { expect, test } from "bun:test";
import {
  ArrangementSchema,
  buildCombinePrompt,
  handleCombine,
  schemaForRung,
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
  arrangement_level: "centerpiece",
  description: "Two arcs of orange",
  adornments: ["urn"],
  sprite_hints: { dominant_color: "orange" },
  adornment_spec: {
    container: { type: "urn", material: "metal", color },
    accent: { type: "none", color },
    base: { type: "pedestal", color },
    mood: "dramatic",
  },
  harmony_note: "Amber echoes copper.",
  composition,
};

test("the florist chooses the structure before placing stems", () => {
  const keys = Object.keys(ArrangementSchema.shape);
  expect(keys.indexOf("adornment_spec")).toBeLessThan(
    keys.indexOf("composition"),
  );
});

test("installations admit only the offered structures and legacy rungs stay fixed", () => {
  const installation = schemaForRung({
    container: "arch",
    base: "none",
    options: ["trough", "parterre", "fountain", "arch"],
  });
  const container = installation.shape.adornment_spec.shape.container;
  for (const type of ["trough", "parterre", "fountain", "arch"]) {
    for (const material of ["stone", "marble"]) {
      expect(container.safeParse({ type, material, color }).success).toBe(true);
    }
  }
  expect(installation.safeParse(arrangement).success).toBe(false);
  for (const options of [undefined, []]) {
    const fixed = schemaForRung({
      container: "urn",
      base: "pedestal",
      options,
    });
    expect(
      fixed.shape.adornment_spec.shape.container.shape.type.options,
    ).toEqual(["urn"]);
  }
  expect(schemaForRung(null).safeParse(arrangement).success).toBe(true);
});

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

test("the florist gets indexed stems, a fixed centerpiece urn and valid evolution materials", () => {
  const prompt = buildCombinePrompt({
    spec_a: {},
    spec_b: {},
    total_count: 15,
    level: "centerpiece",
    rung: { container: "urn", base: "pedestal" },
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
  expect(prompt).toContain('base.type to "pedestal"');
  expect(prompt).toContain("rustic");
  expect(prompt).not.toContain("linen");
});

test("the florist gets installation choices, materials and structure-specific placement limits", () => {
  const prompt = buildCombinePrompt({
    spec_a: {},
    spec_b: {},
    total_count: 24,
    level: "installation",
    rung: {
      container: "trough",
      base: "none",
      options: ["trough", "parterre", "fountain", "arch"],
    },
  });
  expect(prompt).not.toContain('Set container.type to "trough"');
  expect(prompt).toContain("stone or marble");
  expect(prompt).toMatch(/trough:.*3 height terraces.*20/);
  expect(prompt).toMatch(/parterre:.*tall stems in back.*12/);
  expect(prompt).toMatch(/fountain:.*upper bowl.*flank/);
  expect(prompt).toMatch(/arch:.*focal blooms centered.*10/);
});

test("a centerpiece can switch from a pedestal urn to a freestanding trough", () => {
  const prompt = buildCombinePrompt({
    spec_a: {},
    spec_b: {},
    total_count: 15,
    level: "centerpiece",
    rung: { container: "urn", base: "pedestal", options: ["urn", "trough"] },
  });
  expect(prompt).toContain("urn: formal, regal, classic");
  expect(prompt).toContain("trough: rustic, architectural, wild");
  expect(prompt).not.toContain("arch:");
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
