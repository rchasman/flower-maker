import { expect, test } from "bun:test";
import { outlineYaml, YamlReadout } from "./yamlReadout.ts";

test("appends and edits emit only affected paths; missing paths retire", () => {
  const view = new YamlReadout();
  const source = `name: 'Queen''s Rose'
species: Rosa
taxonomy:
  family: Rosaceae
stem:
  length: 1
  width: 2`;
  view.ingest(source, true);
  view.step(0, true);
  expect(view.title).toBe("Queen's Rose");
  expect(view.rows.map(row => row.text)).toEqual([
    "stem:",
    "  length: 1",
    "  width: 2",
  ]);
  const before = view.rows.map(row => row.id);
  view.ingest(
    source.replace("length: 1", "length: 3") + "\n  fuzz: soft",
    true,
  );
  view.step(1, true);
  expect(view.rows.map(row => row.text)).toEqual([
    "stem:",
    "  length: 3",
    "  width: 2",
    "  fuzz: soft",
  ]);
  expect(view.rows[1]?.id).not.toBe(before[1]);
  expect(view.rows[2]?.id).toBe(before[2]);
  view.ingest("stem:\n  width: 2", true);
  expect(view.step(2, false)).toBe(true);
  expect(view.rows.map(row => row.text)).toEqual(["stem:", "  width: 2"]);
});

test("indentless sequences, nested maps, scalar bodies and partial lines", () => {
  const source = `colors:
- red
- blue
layers:
- count: 3
  tint:
    r: 1
  notes: |-
    fake: value
- count: 5
  story: >
    - fake: entry
stem: green`;
  expect([...outlineYaml(source, false).keys()]).toEqual([
    "colors.0",
    "colors.1",
    "layers.0.count",
    "layers.0.tint.r",
    "layers.1.count",
  ]);
  expect(outlineYaml(source, true).get("stem")?.text).toBe("stem: green");
});

test("scrolling always retains the first visible parent and at most seventeen lines", () => {
  const view = new YamlReadout();
  view.ingest(
    "petals:\n" +
      Array.from({ length: 24 }, (_, i) => `  p${i}: ${i}`).join("\n"),
    true,
  );
  view.step(0, false);
  for (let i = 1; i <= 24; i++) {
    expect(view.step(i * 60, false)).toBe(true);
    expect(view.rows[0]?.text).toBe("petals:");
    expect(view.rows).toHaveLength(Math.min(i + 1, 17));
  }
  expect(view.rows[1]?.text).toBe("  p8: 8");
});

test("drains a real 150-line rose snapshot, coalesces revisions and resets after idle", async () => {
  const velvet = Bun.file(
    new URL("../../.harness/specs/c-velvet-rose-ruffled.yaml", import.meta.url),
  );
  // The local harness is excluded from Git. Use the tracked rose on clean checkouts.
  const fixture = (await velvet.exists())
    ? velvet
    : Bun.file(
        new URL(
          "../../../crates/flower-core/tests/fixtures/rosaceae.yaml",
          import.meta.url,
        ),
      );
  const lines = (await fixture.text()).split("\n").slice(0, 150);
  const view = new YamlReadout();
  view.ingest(lines.join("\n"), true);
  view.step(0, false);
  let count = 0;
  while (count < 150 && view.step((count + 1) * 60, false)) count++;
  expect(count).toBeGreaterThan(100);
  expect(view.rows.at(-1)?.text.trim()).toBe(lines[149]!.trim());
  expect(view.step(10000, true)).toBe(false);
  for (const value of [2, 3, 4])
    view.ingest(`${lines.join("\n")}\nsize: ${value}`, true);
  expect(view.step(11000, false)).toBe(false);
  expect(view.step(11500, false)).toBe(false);
  expect(view.step(11560, false)).toBe(true);
  expect(view.rows.at(-1)?.text).toBe("  size: 4");
  expect(view.step(11620, false)).toBe(false);
});

test("guided lineage hides the default spec and skips the none template", async () => {
  const source = await Bun.file(
    new URL(
      "../../../crates/flower-core/tests/fixtures/rosaceae.yaml",
      import.meta.url,
    ),
  ).text();
  const view = new YamlReadout();
  const answers = [
    { id: "family", value: "Rosaceae" },
    { id: "template", value: "none" },
    { id: "strangeness", value: "natural" },
    { id: "mood", value: "Wild" },
  ];
  view.ingestGuided(source, true, { stage: 1, answers }, 0.28);
  view.step(0, true);
  expect(view.title).toBe("Wild Spindle");
  expect(view.rows.map(row => row.text)).toEqual([
    "lineage:",
    "  family: Rosaceae",
    "  strangeness: natural",
    "  mood: Wild",
  ]);
  view.ingestGuided(
    source,
    true,
    { stage: 1, answers: [...answers, { id: "template", value: "Rose" }] },
    0.28,
  );
  view.step(1, true);
  expect(view.rows.at(-1)?.text).toBe("  template: Rose");
});

test("one batch releases decided defaults and changed rows in developmental then YAML order", () => {
  const source = `name: Dawn
petals:
  layers:
    - color:
        stops:
          - position: 0
            color:
              r: 1
structure:
  stem:
    height: 1
    thickness: 2
    surface: Smooth
  sepals:
    - reflex_angle: 90
foliage:
  leaves:
    - shape: Oval
aura:
  kind: Halo`;
  const view = new YamlReadout();
  view.ingestGuided(source, true, { stage: 1, answers: [] }, 0.28);
  const answers = [
    "aura_kind",
    "outer_base_color",
    "sepal_reflex",
    "leaf_shape",
    "stem_thickness",
    "stem_height",
  ].map(id => ({ id, value: "chosen" }));
  const expected: string[] = [];
  function reveal(onto: number, ...lines: string[]) {
    view.ingestGuided(
      source.replace("Smooth", "Rough"),
      true,
      { stage: 2, answers },
      onto,
    );
    view.step(onto * 1000, true);
    expected.push(...lines);
    expect(
      view.rows.filter(row => !row.header).map(row => row.text.trim()),
    ).toEqual(expected);
  }
  reveal(0.28, "height: 1", "thickness: 2", "surface: Rough");
  reveal(0.45, "shape: Oval");
  reveal(0.6, "reflex_angle: 90");
  reveal(0.75, "position: 0", "r: 1");
  reveal(0.9, "kind: Halo");
  view.ingestGuided(
    source.replace("Smooth", "Rough"),
    true,
    { stage: 2, answers },
    1,
  );
  expect(view.step(1000, true)).toBe(false);
});
