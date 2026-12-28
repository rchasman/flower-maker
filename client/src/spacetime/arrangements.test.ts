import { describe, expect, test } from "bun:test";
import {
  type AdornmentSpec,
  type ContainerMaterial,
  type ContainerType,
  type StructureType,
  type BaseType,
  type CompositionPlan,
  type StemPlacement,
  arrangementFlowers,
  inheritedMeta,
  containerForCount,
  levelForCount,
  parseArrangementMeta,
  overridesBySession,
} from "./arrangements.ts";

const row = (partPath: string, overrideJson: string, forkedFrom = "") => ({
  partPath,
  overrideJson,
  forkedFrom,
});

const dressed = (material: string) =>
  row(
    "arrangement",
    JSON.stringify({
      name: material,
      adornment_spec: {
        container: { type: "tie", material, color: { r: 1, g: 0, b: 0 } },
        accent: { type: "bow", color: { r: 0, g: 0, b: 1 } },
        mood: "calm",
      },
    }),
  );

test("a single pass over interleaved overrides keeps session order and UTF-16 seeds", () => {
  const first = { ...row("constituent:2", "name: 🌷"), sessionId: 1n };
  const other = { ...row("arrangement", "{}"), sessionId: 2n };
  const last = { ...row("constituent:0", ""), sessionId: 1n };
  const grouped = overridesBySession({
    *[Symbol.iterator]() {
      yield first;
      yield other;
      yield last;
    },
  });
  expect(grouped.get("1")).toEqual([first, last]);
  expect(grouped.get("2")).toEqual([other]);
  expect(arrangementFlowers(grouped.get("1")!)).toEqual([
    { spec: "", sid: 2166136261 },
    { spec: "name: 🌷", sid: 2638488949 },
  ]);
});

describe("arrangementFlowers", () => {
  test("flowers come in slot order, whatever order the rows arrive in, and gaps close", () => {
    const flowers = arrangementFlowers([
      row("constituent:7", "c"),
      row("arrangement", "{}"),
      row("constituent:0", "a"),
      row("constituent:2", "b"),
    ]);
    expect(flowers.map(f => f.spec)).toEqual(["a", "b", "c"]);
  });

  test("a flower keeps its seed when it moves to another slot", () => {
    const before = arrangementFlowers([
      row("constituent:0", "rose"),
      row("constituent:1", "iris"),
    ]);
    const after = arrangementFlowers([
      row("constituent:0", "tulip"),
      row("constituent:1", "rose"),
      row("constituent:2", "iris"),
    ]);
    expect(after[1]!.sid).toBe(before[0]!.sid);
    expect(after[2]!.sid).toBe(before[1]!.sid);
    expect(new Set(after.map(f => f.sid)).size).toBe(3);
  });

  test("a single flower has no arrangement flowers and no meta", () => {
    expect(arrangementFlowers([row("petals.layers.0", "x")])).toEqual([]);
    expect(
      inheritedMeta("1", new Map([["1", [row("petals.layers.0", "x")]]])),
    ).toBeNull();
  });
});

describe("inheritedMeta", () => {
  const bySession = new Map([
    // a dressed arrangement of three, a plain flower, and their merge
    [
      "1",
      [
        row("constituent:0", "a"),
        row("constituent:1", "b"),
        row("constituent:2", "c"),
        dressed("silk"),
      ],
    ],
    ["2", [row("petals", "x")]],
    [
      "3",
      [
        row("constituent:0", "a", "merge:2+1"),
        row("constituent:1", "b", "merge:2+1"),
      ],
    ],
  ]);

  test("a merged arrangement wears its larger parent's look until the AI dresses it", () => {
    expect(inheritedMeta("3", bySession)?.name).toBe("silk");
  });

  test("session counts select the larger archived parent after pruning", () => {
    const pruned = new Map(bySession);
    pruned.set("1", [dressed("silk")]);
    pruned.set("2", [dressed("glass")]);
    const counts = new Map([
      ["1", 5],
      ["2", 2],
    ]);
    expect(inheritedMeta("3", pruned, counts)?.name).toBe("silk");
  });

  test("a chained merge inherits through a pruned parent's lineage", () => {
    const rows = new Map([
      ["1", [dressed("silk")]],
      ["2", [dressed("glass")]],
      ["3", [row("lineage", "", "merge:1+2")]],
      ["4", [dressed("stone")]],
      ["5", [row("constituent:0", "iris", "merge:3+4")]],
    ]);
    const counts = new Map([
      ["1", 2],
      ["2", 3],
      ["3", 5],
      ["4", 4],
    ]);
    expect(inheritedMeta("5", rows, counts)?.name).toBe("glass");
  });

  test("a merge inherits the design but not the parent's stem indices", () => {
    const design: CompositionPlan = {
      style: "fan",
      height_arc: "tiered",
      asymmetry: 0.25,
    };
    const placements: StemPlacement[] = [
      { index: 1, tier: "front", x: 0, lean: 4, height: 0.8 },
    ];
    const adornment_spec = parseArrangementMeta(
      dressed("silk").overrideJson,
    )!.adornment_spec!;
    const parent = row(
      "arrangement",
      JSON.stringify({
        adornment_spec,
        composition: { ...design, placements },
      }),
    );
    const sessions = new Map(bySession).set("1", [
      row("constituent:0", "a"),
      row("constituent:1", "b"),
      parent,
    ]);
    expect(inheritedMeta("1", sessions)?.composition?.placements).toEqual(
      placements,
    );
    const inherited = inheritedMeta("3", sessions);
    expect(inherited?.composition).toStrictEqual(design);
    expect(inherited?.adornment_spec).toEqual(adornment_spec);
  });

  test("its own look wins once it has one", () => {
    const own = new Map(bySession).set("3", [
      ...bySession.get("3")!,
      dressed("glass"),
    ]);
    expect(inheritedMeta("3", own)?.name).toBe("glass");
  });

  test("an arrangement with no dressed ancestor has no look", () => {
    expect(inheritedMeta("2", bySession)).toBeNull();
  });
});

test("container and level advance through the centerpiece threshold", () => {
  let count = 1;
  for (const [level, last, container, base] of [
    [1, 1, null, null],
    [2, 3, "tie", "none"],
    [3, 6, "wrap", "none"],
    [4, 9, "basket", "none"],
    [5, 14, "vase", "none"],
    [6, 23, "urn", "pedestal"],
  ] satisfies [number, number, ContainerType | null, BaseType | null][]) {
    for (; count <= last; count++) {
      expect(levelForCount(count)).toBe(level);
      const rung = containerForCount(count);
      expect(rung?.container ?? null).toBe(container);
      expect(rung?.base ?? null).toBe(base);
    }
  }
});

const structures: StructureType[] = ["trough", "parterre", "fountain", "arch"];

test("centerpieces allow a trough instead of the default pedestal urn", () => {
  const options: ContainerType[] = ["urn", "trough"];
  for (let count = 15; count <= 23; count++) {
    expect(containerForCount(count)).toEqual({
      container: "urn",
      base: "pedestal",
      options,
    });
    expect(containerForCount(count, "trough")).toEqual({
      container: "trough",
      base: "none",
      options,
    });
  }
});

test("installations honor legal preferences and replace stale urns by seed", () => {
  for (let count = 24; count <= 60; count++) {
    expect(levelForCount(count)).toBe(7);
    const chosen = new Set<ContainerType>();
    for (let seed = 0; seed < 16; seed++) {
      const fallback = containerForCount(count, undefined, seed)!;
      expect(fallback.options).toEqual(structures);
      expect(fallback.base).toBe("none");
      expect(containerForCount(count, undefined, seed)).toEqual(fallback);
      expect(containerForCount(count, "urn", seed)).toEqual(fallback);
      chosen.add(fallback.container);
    }
    expect(chosen).toEqual(new Set(structures));
    for (const container of structures) {
      expect(containerForCount(count, container)).toEqual({
        container,
        base: "none",
        options: structures,
      });
    }
  }
});

test("architectural materials and legacy containers round-trip through saved metadata", () => {
  const materials: ContainerMaterial[] = ["stone", "marble"];
  const pairs: Omit<AdornmentSpec["container"], "color">[] = [
    ...structures.flatMap(type =>
      materials.map(material => ({ type, material })),
    ),
    { type: "tie", material: "silk" },
    { type: "urn", material: "ceramic" },
  ];
  const color = { r: 120, g: 135, b: 150 };
  for (const pair of pairs) {
    const adornment_spec: AdornmentSpec = {
      container: { ...pair, color },
      accent: { type: "none", color },
      mood: "calm",
    };
    const meta = parseArrangementMeta(JSON.stringify({ adornment_spec }));
    expect(meta?.adornment_spec).toEqual(adornment_spec);
    expect(parseArrangementMeta(JSON.stringify(meta))).toEqual(meta);
  }
});

test("composition parsing rejects invalid plans, filters broken slots and bounds choreography", () => {
  const plan: CompositionPlan = {
    style: "crescent",
    height_arc: "wild",
    asymmetry: -3,
  };
  const slot: StemPlacement = {
    index: 0,
    tier: "middle",
    x: 2,
    height: 0,
    lean: -60,
  };
  const parse = (composition: unknown) =>
    parseArrangementMeta(JSON.stringify({ composition }))?.composition;
  expect(
    parse({
      ...plan,
      placements: [
        slot,
        { ...slot, index: -1 },
        { ...slot, index: 1.5 },
        { ...slot, tier: "side" },
        { ...slot, x: null },
        { ...slot, index: 2, x: -3, height: 5, lean: 90 },
      ],
    }),
  ).toEqual({
    ...plan,
    asymmetry: -1,
    placements: [
      { ...slot, x: 1, height: 0.65, lean: -40 },
      { ...slot, index: 2, x: -1, height: 1.05, lean: 40 },
    ],
  });
  expect(parse({ ...plan, asymmetry: 3 })?.asymmetry).toBe(1);
  for (const invalid of [
    { style: "invalid" },
    { height_arc: "high" },
    { asymmetry: "0" },
    { placements: 3 },
  ])
    expect(parse({ ...plan, ...invalid })).toBeUndefined();
});
