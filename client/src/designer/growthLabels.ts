import type { GrowthMeta } from "../ai/generateFlower.ts";
import { clamp } from "../botanical/raster.ts";
import { plantRadius } from "../canvas/garden.ts";
import { YamlReadout } from "./yamlReadout.ts";
import "./growthLabels.css";

interface Point {
  x: number;
  y: number;
}
interface Frame {
  plants: ReadonlyMap<number, { foot: Point; onto: number }>;
  targets: ReadonlyMap<number, number>;
  growthMeta?: ReadonlyMap<number, GrowthMeta>;
  specs: ReadonlyMap<number, string>;
  now: number;
  dt: number;
  cssW: number;
  cssH: number;
  dpr: number;
  heldSid?: number | null;
  localSids?: ReadonlySet<number>;
  reduced: boolean;
}

const WIDE = { narrow: false, w: 244, h: 272, compactH: 62, full: 3, shown: 6 };
const NARROW = {
  narrow: true,
  w: 172,
  h: 172,
  compactH: 54,
  full: 1,
  shown: 3,
};
const SHORT = { ...NARROW, full: 0, shown: 2 };

function metricsFor(w: number, h: number) {
  if (h < 320) return SHORT;
  if (w < 640 || h < 400) return NARROW;
  return WIDE;
}

const inset = 8;
type Side = "right" | "left";
const sides: Side[] = ["right", "left"];
interface Rect extends Point {
  height: number;
}

function div(parent: HTMLElement, name: string) {
  const node = parent.ownerDocument.createElement("div");
  node.className = name;
  parent.append(node);
  return node;
}

function data(node: HTMLElement, key: string, value: string) {
  if (node.dataset[key] !== value) node.dataset[key] = value;
}

class Label {
  readonly node: HTMLElement;
  private readonly name: HTMLElement;
  private readonly rows: HTMLElement;
  private readonly nodes = new Map<number, HTMLElement>();
  private readonly readout = new YamlReadout();
  private source?: string;
  private complete = false;
  doneAt?: number;
  vanishedAt?: number;
  side: Side = "right";
  slotIndex = 0;
  slot?: Point;
  lead?: number;
  transform?: string;

  constructor(layer: HTMLElement) {
    this.node = div(layer, "growth-label");
    div(this.node, "growth-label__lead");
    this.name = div(this.node, "growth-label__name");
    this.rows = div(this.node, "growth-label__rows");
  }

  stream(
    source: string,
    complete: boolean,
    now: number,
    flush: boolean,
    meta: GrowthMeta | undefined,
    onto: number,
  ) {
    if (meta) {
      this.source = undefined;
      this.readout.ingestGuided(source, complete, meta, onto);
    } else if (source !== this.source || complete !== this.complete) {
      this.source = source;
      this.complete = complete;
      this.readout.ingest(source, complete);
    }
    if (!this.readout.step(now, flush)) return;
    const { title, rows } = this.readout;
    if (this.name.textContent !== title) this.name.textContent = title;
    for (const [id, node] of this.nodes) {
      if (rows.some(row => row.id === id)) continue;
      node.remove();
      this.nodes.delete(id);
    }
    for (const [index, row] of rows.entries()) {
      let node = this.nodes.get(row.id);
      if (!node) {
        node = this.rows.ownerDocument.createElement("div");
        node.className = "growth-label__row";
        node.textContent = row.text;
        if (row.header) node.dataset.header = "";
        if (row.fresh) node.dataset.fresh = "";
        this.nodes.set(row.id, node);
      }
      const current = this.rows.children[index];
      if (current !== node) this.rows.insertBefore(node, current ?? null);
    }
  }
}

function place(
  label: Label,
  foot: Point,
  height: number,
  placed: Rect[],
  frame: Frame,
  m: typeof WIDE,
) {
  const { cssW, cssH, dpr, dt, reduced } = frame;
  const r = plantRadius(cssH);
  const W = m.w;
  const shift = (height + 8) / 2;
  const offsets = [0, -shift, shift];
  if (m.narrow)
    offsets.push(-0.85 * r - height / 2 - 6, 0.85 * r + height / 2 + 10);
  const gap = r * 0.8 + 12;
  const maxX = Math.max(inset, cssW - W - inset);
  const maxY = Math.max(inset, cssH - height - inset);
  function score(side: Side, index: number) {
    let x = side === "right" ? gap : -gap - W;
    if (index > 2) x = -W / 2;
    const y = -0.85 * r - height / 2 + offsets[index]!;
    const left = clamp(foot.x + x, inset, maxX);
    const top = clamp(foot.y + y, inset, maxY);
    const overflow =
      Math.abs(left - (foot.x + x)) + Math.abs(top - (foot.y + y));
    let overlap = 0;
    for (const other of placed) {
      const width = Math.max(0, W - Math.abs(left - other.x));
      const depth =
        Math.min(top + height, other.y + other.height) - Math.max(top, other.y);
      overlap += width * Math.max(0, depth);
    }
    if (m.narrow) {
      const width =
        Math.min(left + W, foot.x + 0.8 * r) - Math.max(left, foot.x - 0.8 * r);
      const depth =
        Math.min(top + height, foot.y) - Math.max(top, foot.y - 1.7 * r);
      overlap += Math.max(0, width) * Math.max(0, depth);
    }
    return { side, index, x, y, overflow, overlap };
  }
  function better(a: ReturnType<typeof score>, b: ReturnType<typeof score>) {
    if (m.narrow)
      return a.overflow + a.overlap / W < b.overflow + b.overlap / W;
    return (
      a.overflow < b.overflow ||
      (a.overflow === b.overflow && a.overlap < b.overlap)
    );
  }
  let best = score(
    label.side,
    label.slotIndex < offsets.length ? label.slotIndex : 0,
  );
  if (best.overflow || best.overlap) {
    for (const side of sides)
      for (const index of offsets.keys()) {
        const next = score(side, index);
        if (better(next, best)) best = next;
      }
  }
  label.side = best.side;
  label.slotIndex = best.index;
  const ease = reduced ? 1 : 1 - Math.exp(-dt * 14);
  const slot = (label.slot ??= { x: best.x, y: best.y });
  slot.x += (best.x - slot.x) * ease;
  slot.y += (best.y - slot.y) * ease;
  const round = (v: number) => Math.round(v * dpr) / dpr;
  const x = round(clamp(foot.x + slot.x, inset, maxX));
  const y = round(clamp(foot.y + slot.y, inset, maxY));
  placed.push({ x, y, height });
  const transform = `translate3d(${x}px, ${y}px, 0)`;
  if (transform !== label.transform) {
    label.transform = transform;
    label.node.style.transform = transform;
  }
  data(label.node, "side", label.side);
  const lead = label.side === "right" ? x - foot.x : foot.x - x - W;
  const leadY = y + 14;
  const hidden =
    best.index > 2 || lead <= 4 || leadY < foot.y - 1.7 * r || leadY > foot.y;
  data(label.node, "lead", hidden ? "hidden" : "visible");
  if (!hidden && lead !== label.lead) {
    label.lead = lead;
    label.node.style.setProperty("--lead", `${lead}px`);
  }
}

export function createGrowthLabels(stage: HTMLElement) {
  const layer = div(stage, "growth-labels");
  layer.setAttribute("aria-hidden", "true");
  const labels = new Map<number, Label>();
  const order = new Set<number>();
  function remove(sid: number) {
    labels.get(sid)?.node.remove();
    labels.delete(sid);
  }
  function update(frame: Frame) {
    const { plants, targets, specs, now, localSids, heldSid, reduced } = frame;
    const m = metricsFor(frame.cssW, frame.cssH);
    data(layer, "viewport", m.narrow ? "narrow" : "wide");
    for (const [sid, target] of targets)
      if (plants.has(sid) && (target < 1 || plants.get(sid)!.onto < 0.99))
        order.add(sid);
    if (!order.size) return;
    const local = (sid: number) => !localSids || localSids.has(sid);
    const newest = Array.from(order).reverse();
    const full = new Set(newest.filter(local).slice(0, m.full));
    const shown = new Set(
      [...full, ...newest.filter(sid => !full.has(sid))].slice(0, m.shown),
    );
    const placed: Rect[] = [];
    for (const sid of order) {
      const plant = plants.get(sid);
      const growing = (targets.get(sid) ?? 1) < 1;
      const active = growing || (plant !== undefined && plant.onto < 0.99);
      if (!shown.has(sid)) remove(sid);
      let label = labels.get(sid);
      if (!label) {
        if (!active || !plant) order.delete(sid);
        else if (shown.has(sid)) {
          label = new Label(layer);
          labels.set(sid, label);
        }
        if (!label) continue;
      }
      if (!plant) {
        label.vanishedAt ??= now;
        data(label.node, "state", "vanishing");
        if (now - label.vanishedAt >= 160) {
          remove(sid);
          order.delete(sid);
        }
        continue;
      }
      label.vanishedAt = undefined;
      if (active) label.doneAt = undefined;
      else label.doneAt ??= now;
      const age = now - (label.doneAt ?? Infinity);
      if (age >= 1700) {
        remove(sid);
        order.delete(sid);
        continue;
      }
      const held = heldSid === sid;
      const compact = held || !full.has(sid);
      data(label.node, "state", age >= 1200 ? "leaving" : "active");
      data(label.node, "density", compact ? "compact" : "full");
      data(label.node, "held", String(held));
      data(label.node, "remote", String(!local(sid)));
      label.stream(
        specs.get(sid) ?? "",
        !growing,
        now,
        reduced || !active,
        frame.growthMeta?.get(sid),
        plant.onto,
      );
      place(label, plant.foot, compact ? m.compactH : m.h, placed, frame, m);
    }
  }
  return {
    update,
    get size() {
      return labels.size;
    },
    destroy() {
      labels.clear();
      order.clear();
      layer.remove();
    },
  };
}
