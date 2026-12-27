import { expect, test } from "bun:test";
import { createGrowthLabels } from "./growthLabels.ts";

// Bun has no document. Model only the DOM writes the overlay may perform.
class Div {
  ownerDocument = { createElement: () => new Div() };
  className = "";
  dataset: Record<string, string> = {};
  style = { transform: "", setProperty() {} };
  children: Div[] = [];
  parent?: Div;
  mutations = 0;
  private text = "";
  set textContent(value: string) {
    this.text = value;
    this.mutations++;
  }
  get textContent() {
    return this.text;
  }
  setAttribute() {}
  append(...nodes: Div[]) {
    for (const node of nodes) this.insertBefore(node, null);
  }
  insertBefore(node: Div, before: Div | null) {
    node.remove();
    node.parent = this;
    this.children.splice(
      before ? this.children.indexOf(before) : this.children.length,
      0,
      node,
    );
    this.mutations++;
  }
  remove() {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent.mutations++;
    this.parent = undefined;
  }
  child(name: string) {
    return this.children.find(node => node.className === name)!;
  }
}

function garden(count = 1) {
  const stage = new Div();
  // @ts-expect-error The fake has no layout or browser event APIs.
  const labels = createGrowthLabels(stage);
  const layer = stage.child("growth-labels");
  const plants = new Map<
    number,
    { foot: { x: number; y: number }; onto: number }
  >();
  const targets = new Map<number, number>();
  const specs = new Map<number, string>();
  for (let sid = 1; sid <= count; sid++) {
    plants.set(sid, { foot: { x: 500 + sid, y: 400 }, onto: 0.2 });
    targets.set(sid, 0.5);
    specs.set(sid, `name: Rose ${sid}\nstem:\n  width: 2\n  length: 3\n`);
  }
  function draw(
    now: number,
    options: Partial<Parameters<typeof labels.update>[0]> = {},
  ) {
    labels.update({
      plants,
      targets,
      specs,
      now,
      dt: 0.016,
      cssW: 1000,
      cssH: 600,
      dpr: 2,
      reduced: false,
      ...options,
    });
  }
  return { stage, labels, layer, plants, targets, specs, draw };
}

test("established flowers and later edits never open notes", () => {
  const { plants, targets, specs, draw, layer } = garden();
  plants.get(1)!.onto = 1;
  targets.clear();
  draw(0);
  targets.set(1, 1);
  specs.set(1, "name: Edited\n");
  draw(500);
  expect(layer.children).toHaveLength(0);
});

test("bloom flushes the last line, holds 1200ms, then fades for 500ms", () => {
  const { plants, targets, specs, draw, layer, labels, stage } = garden();
  specs.set(1, "name: Iris\nstem:\n  length: 7");
  draw(0);
  const label = layer.children[0]!;
  targets.delete(1);
  draw(1200);
  plants.get(1)!.onto = 0.99;
  draw(2000);
  expect(label.child("growth-label__rows").children.at(-1)?.textContent).toBe(
    "  length: 7",
  );
  draw(3199);
  expect(label.dataset.state).toBe("active");
  draw(3200);
  expect(label.dataset.state).toBe("leaving");
  draw(3699);
  expect(labels.size).toBe(1);
  draw(3700);
  expect(layer.children).toHaveLength(0);
  labels.destroy();
  expect(stage.children).toHaveLength(0);
});

test("losing the last plant freezes its note for a 160ms exit", () => {
  const { plants, draw, layer, labels } = garden();
  draw(0);
  const label = layer.children[0]!;
  const { transform } = label.style;
  plants.clear();
  draw(50);
  expect(label.dataset.state).toBe("vanishing");
  draw(209, { cssW: 300 });
  expect(label.style.transform).toBe(transform);
  expect(labels.size).toBe(1);
  draw(210);
  expect(labels.size).toBe(0);
  expect(layer.children).toHaveLength(0);
});

test("edge flips persist in free space and reduced motion snaps the new slot", () => {
  const { plants, draw, layer } = garden();
  const { foot } = plants.get(1)!;
  foot.x = 20;
  draw(0);
  const label = layer.children[0]!;
  expect(label.dataset.side).toBe("right");
  foot.x = 960;
  draw(16, { reduced: true });
  expect(label.dataset.side).toBe("left");
  expect(label.style.transform).toBe("translate3d(641.5px, 197.5px, 0)");
  for (const x of [500, 501, 499]) {
    foot.x = x;
    draw(32);
    expect(label.dataset.side).toBe("left");
  }
});

test("nearby stems give full notes to only the three newest locals", () => {
  const { draw, layer } = garden(5);
  draw(0);
  expect(layer.children.map(node => node.dataset.density)).toEqual([
    "compact",
    "compact",
    "full",
    "full",
    "full",
  ]);
  expect(new Set(layer.children.map(node => node.dataset.side)).size).toBe(2);
  draw(16, { localSids: new Set([1, 2, 3]) });
  expect(layer.children[4]?.dataset.remote).toBe("true");
  expect(layer.children[4]?.dataset.density).toBe("compact");
  const crowded = garden(9);
  crowded.draw(0);
  expect(crowded.labels.size).toBe(6);
  expect(
    crowded.layer.children.at(-1)?.child("growth-label__name").textContent,
  ).toBe("Rose 9");
});

test("narrow gardens show two compact notes and one full note above a centered flower", () => {
  const { plants, draw, layer } = garden(5);
  for (const plant of plants.values()) plant.foot = { x: 20, y: 550 };
  plants.get(5)!.foot = { x: 195, y: 400 };
  draw(0, { cssW: 390, cssH: 600 });
  expect(layer.dataset.viewport).toBe("narrow");
  expect(layer.children.map(node => node.dataset.density)).toEqual([
    "compact",
    "compact",
    "full",
  ]);
  const full = layer.children[2]!;
  expect(full.style.transform).toBe("translate3d(109px, 89.5px, 0)");
  expect(full.dataset.lead).toBe("hidden");
  draw(16, { reduced: true });
  expect(layer.dataset.viewport).toBe("wide");
  expect(full.style.transform).not.toContain("NaN");
});

test("short gardens show only two compact notes", () => {
  const { draw, layer } = garden(5);
  draw(0, { cssW: 375, cssH: 260 });
  expect(layer.children.map(node => node.dataset.density)).toEqual([
    "compact",
    "compact",
  ]);
});

test("drag follows the foot directly; reduced motion flushes waiting rows", () => {
  const { plants, draw, layer } = garden();
  draw(0);
  const label = layer.children[0]!;
  const rows = label.child("growth-label__rows");
  expect(rows.children).toHaveLength(0);
  plants.get(1)!.foot.x += 50;
  draw(16, { heldSid: 1 });
  expect(label.dataset.held).toBe("true");
  expect(label.dataset.density).toBe("compact");
  expect(label.style.transform).toStartWith("translate3d(625.5px,");
  draw(32, { heldSid: 1, reduced: true });
  expect(label.style.transform).toBe("translate3d(625.5px, 302.5px, 0)");
  expect(rows.children.map(row => row.textContent)).toEqual([
    "stem:",
    "  width: 2",
    "  length: 3",
  ]);
});

test("unchanged snapshots make no row mutations and edits only replace their own node", () => {
  const { draw, layer, specs } = garden();
  draw(0, { reduced: true });
  const rows = layer.children[0]!.child("growth-label__rows");
  const [header, width, length] = rows.children;
  const mutations = rows.mutations;
  draw(16, { reduced: true, specs: new Map(specs) });
  expect(rows.mutations).toBe(mutations);
  expect(rows.children.map(row => row.mutations)).toEqual([1, 1, 1]);
  specs.set(1, "name: Rose 1\nstem:\n  width: 4\n  length: 3\n");
  draw(32, { reduced: true });
  expect(rows.children[0]).toBe(header);
  expect(rows.children[1]).not.toBe(width);
  expect(rows.children[1]?.textContent).toBe("  width: 4");
  expect(rows.children[2]).toBe(length);
});

test("repeated color groups keep their headers next to the right values", () => {
  const { draw, layer, specs } = garden();
  const source = "stem:\n  color:\n    r: 1\n  width: 3\n";
  specs.set(1, source);
  draw(0, { reduced: true });
  const rows = layer.children[0]!.child("growth-label__rows");
  const first = rows.children[0];
  specs.set(1, source + "leaf:\n  color:\n    g: 2\n");
  draw(16, { reduced: true });
  expect(rows.children.map(row => row.textContent)).toEqual([
    "color:",
    "  r: 1",
    "stem:",
    "  width: 3",
    "color:",
    "  g: 2",
  ]);
  expect(rows.children[0]).toBe(first);
});

test("a finished batch follows the shoot, flushing and starting the hold only at bloom", () => {
  const { plants, targets, specs, draw, layer } = garden();
  const plant = plants.get(1)!;
  specs.clear();
  draw(0, { growthMeta: new Map([[1, { stage: 1, answers: [] }]]) });
  targets.set(1, 1);
  specs.set(
    1,
    `name: Dawn Star
structure:
  stem:
    height: 0.6
    internode_length: 0.5
  buds:
    - size: 0.3
foliage:
  leaves:
    - shape: Oval
petals:
  layers:
    - shape: Round
aura:
  kind: Halo
  color:
    r: 1`,
  );
  const answers = [
    "aura_kind",
    "aura_color",
    "outer_shape",
    "leaf_shape",
    "bud_count_class",
    "stem_height",
  ].map(id => ({ id, value: "chosen" }));
  function frame(now: number, onto: number) {
    plant.onto = onto;
    draw(now, { growthMeta: new Map([[1, { stage: 2, answers }]]) });
  }
  frame(0, 0.28);
  const label = layer.children[0]!;
  const rows = () =>
    label
      .child("growth-label__rows")
      .children.filter(row => row.dataset.header === undefined)
      .map(row => row.textContent.trim());
  expect(rows()).toEqual([]);
  const expected: string[] = [];
  function reveal(now: number, onto: number, line: string) {
    frame(now, onto);
    frame(now + 60, onto);
    expected.push(line);
    expect(rows()).toEqual(expected);
    expect(label.dataset.state).toBe("active");
  }
  reveal(0, 0.28, "height: 0.6");
  reveal(500, 0.45, "shape: Oval");
  reveal(1000, 0.6, "size: 0.3");
  reveal(1500, 0.75, "shape: Round");
  reveal(2000, 0.9, "kind: Halo");
  frame(2061, 0.99);
  expect(rows()).toEqual([...expected, "r: 1"]);
  frame(3260, 1);
  expect(label.dataset.state).toBe("active");
  frame(3261, 1);
  expect(label.dataset.state).toBe("leaving");
  frame(3761, 1);
  expect(layer.children).toHaveLength(0);
});
