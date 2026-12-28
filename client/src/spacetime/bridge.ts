import { BED_TOP, plantRadius, type Bed } from "../canvas/garden.ts";
import { arrangementLevelLabel } from "../data/arrangementLevels.ts";
import { isRecord, readStream, parseSpec } from "../lib/utils.ts";
import type { GardenSim } from "../wasm/loader.ts";
import type {
  DbConnection,
  FlowerSession,
  FlowerSpec,
  FlowerPartOverride,
} from "./types.ts";
import { isVariant } from "./types.ts";
import {
  arrangementFlowers,
  containerForCount,
  flowerCountEntry,
  inheritedMeta,
  levelForCount,
  overridesBySession,
  parseArrangementMeta,
  type ArrangementFlower,
  type ArrangementMeta,
} from "./arrangements.ts";
import { getMyIdentity } from "./connection.ts";

/** Normalize a SpacetimeDB identity to a comparable hex string. */
function identityHex(id: unknown): string {
  if (!id) return "";
  if (typeof id === "string") return id;
  // SpacetimeDB v2 Identity objects have a toHexString method
  if (
    typeof id === "object" &&
    "toHexString" in id &&
    typeof id.toHexString === "function"
  ) {
    const hex: unknown = id.toHexString();
    return typeof hex === "string" ? hex : "";
  }
  return "";
}

/** Check if a session belongs to the current user. */
export function isMySession(session: FlowerSession): boolean {
  const me = getMyIdentity();
  if (!me) return true; // fallback: show all if identity unavailable
  const myHex = identityHex(me);
  if (!myHex) return true; // can't determine identity, show all
  return identityHex(session.owner) === myHex;
}

/** Canvas viewport dimensions, updated by FlowerCanvas on mount/resize. */
let viewportW = 800;
let viewportH = 600;

/** the simulation the bed is enforced in, once wired */
let bedSim: GardenSim | null = null;

const applyBed = () => {
  const bed = gardenBed();
  bedSim?.set_bed(bed.left, bed.top, bed.right, bed.bottom);
};

export function setCanvasViewport(w: number, h: number) {
  viewportW = w;
  viewportH = h;
  applyBed();
}

/** a plant this many radii wide either side of its foot still fits on screen at the bed's edge */
const BED_SIDE_REACH = 1;
const BED_BOTTOM_PAD = 36;

/** Where plants stand on the canvas, px: a plant's foot is always inside it. */
export function gardenBed(): Bed {
  const side = plantRadius(viewportH) * BED_SIDE_REACH;
  return {
    left: side,
    top: viewportH * BED_TOP,
    right: viewportW - side,
    bottom: viewportH - BED_BOTTOM_PAD,
  };
}

/** A server position (0–100 across the bed) on the canvas, px. */
export function toCanvasPosition(cx: number, cy: number): [number, number] {
  const bed = gardenBed();
  return [
    bed.left + (cx / 100) * (bed.right - bed.left),
    bed.top + (cy / 100) * (bed.bottom - bed.top),
  ];
}

/** Where a session's plant stands on the canvas, px; a grid slot when it has no position yet. */
function resolvePosition(
  session: FlowerSession,
  index: number,
  total: number,
): [number, number] {
  const cx = Number(session.canvasX);
  const cy = Number(session.canvasY);
  if (cx !== 0 || cy !== 0) return toCanvasPosition(cx, cy);

  const cols = Math.max(1, Math.ceil(Math.sqrt(total)));
  const rows = Math.max(1, Math.ceil(total / cols));
  return toCanvasPosition(
    (((index % cols) + 0.5) / cols) * 100,
    ((Math.floor(index / cols) + 0.5) / rows) * 100,
  );
}

/** A canvas point in px as the server's 0–100 bed position: the inverse of toCanvasPosition. */
export function toServerPosition(x: number, y: number): [number, number] {
  const bed = gardenBed();
  const share = (v: number, from: number, to: number) =>
    Math.max(0, Math.min(100, ((v - from) / (to - from)) * 100));
  return [share(x, bed.left, bed.right), share(y, bed.top, bed.bottom)];
}

/** What the garden canvas needs to hear from the database besides the simulation. */
export type CanvasEvents = {
  wiltOut?: (sid: number) => void;
  /** an arrangement's flowers or AI meta changed; empty flowers for a single flower */
  setArrangement(
    sid: number,
    flowers: ArrangementFlower[],
    meta: ArrangementMeta | null,
  ): void;
};

const isShown = (session: FlowerSession): boolean =>
  isVariant(session.status, "Designing") && isMySession(session);

export function sessionDeleteHandler(
  sim: Pick<GardenSim, "remove_flower">,
  canvas: Pick<CanvasEvents, "wiltOut">,
) {
  return (_ctx: unknown, session: FlowerSession) => {
    if (isShown(session)) canvas.wiltOut?.(Number(session.id));
    sim.remove_flower(session.id);
  };
}

/// Wire SpacetimeDB table callbacks to the WASM simulation and the canvas.
/// The SDK applies a whole transaction to its cache before any callback
/// runs, so a merged arrangement's flowers are readable when its session row
/// arrives and it is drawn as an arrangement from its first frame.
export function wireToWasm(
  conn: DbConnection,
  sim: GardenSim,
  canvas: CanvasEvents,
) {
  bedSim = sim;
  applyBed();
  const specOf = (sid: bigint): string | undefined =>
    conn.db.flowerSpec.sessionId.find(sid)?.spec;
  const { flowerSession, flowerSpec, partOverride } = conn.db;
  const sessions = [...flowerSession.iter()];
  const flowerCounts = new Map(sessions.map(flowerCountEntry));
  // Keep archived parents available for inherited looks. Only override deletes
  // remove rows, not session status changes or session deletes.
  const bySession = new Map<string, Map<bigint | string, FlowerPartOverride>>();
  const rowKey = (row: FlowerPartOverride) =>
    typeof row.id === "bigint" ? row.id : row.partPath;
  const store = (row: FlowerPartOverride) => {
    const id = String(row.sessionId);
    let rows = bySession.get(id);
    if (!rows) {
      rows = new Map();
      bySession.set(id, rows);
    }
    const key = rowKey(row);
    const old = rows.get(key);
    if (
      old &&
      old.partPath === row.partPath &&
      old.overrideJson === row.overrideJson &&
      old.forkedFrom === row.forkedFrom
    )
      return false;
    rows.set(key, row);
    return true;
  };
  for (const row of partOverride.iter()) store(row);
  const pushArrangement = (
    sid: bigint,
    source: Parameters<typeof inheritedMeta>[1] = bySession,
  ) => {
    const id = String(sid);
    canvas.setArrangement(
      Number(sid),
      arrangementFlowers(source.get(id) ?? []),
      inheritedMeta(id, source, flowerCounts),
    );
  };
  const place = (session: FlowerSession, spec: string) => {
    const count = sim.flower_count() + 1;
    const [x, y] = resolvePosition(session, count, count);
    sim.upsert_flower(session.id, spec, x, y);
  };

  // Seed existing sessions owned by the current user
  const existing = sessions.filter(isShown);
  existing.forEach((session, i) => {
    pushArrangement(session.id);
    const spec = specOf(session.id);
    if (!spec) return;
    const [x, y] = resolvePosition(session, i, existing.length);
    sim.upsert_flower(session.id, spec, x, y);
  });

  const onInsert = (_ctx: unknown, session: FlowerSession) => {
    flowerCounts.set(...flowerCountEntry(session));
    if (!isShown(session)) return;
    // Inherit from the whole transaction, but only consume this session's
    // callbacks. Other sessions still need to draw their pending changes.
    const id = String(session.id);
    const live = overridesBySession(partOverride.iter());
    bySession.delete(id);
    for (const row of live.get(id) ?? []) store(row);
    pushArrangement(session.id, live);
    // WASM requires a YAML mapping. The first real spec updates this body in place.
    place(session, specOf(session.id) || "name: Sprout\n");
  };
  const onUpdate = (_ctx: unknown, old: FlowerSession, next: FlowerSession) => {
    flowerCounts.set(...flowerCountEntry(next));
    if (isVariant(next.status, "Complete")) {
      sim.wilt_flower(next.id);
      return;
    }
    // Only a new server position moves a flower: physics owns it otherwise.
    if (old.canvasX === next.canvasX && old.canvasY === next.canvasY) return;
    const [x, y] = resolvePosition(next, 0, 1);
    sim.set_body_position(next.id, x, y);
  };
  const deleteSession = sessionDeleteHandler(sim, canvas);
  const onDelete = (ctx: unknown, session: FlowerSession) => {
    flowerCounts.delete(String(session.id));
    deleteSession(ctx, session);
  };

  const onSpec = (_ctx: unknown, spec: FlowerSpec) => {
    const session = conn.db.flowerSession.id.find(spec.sessionId);
    if (!session || !isShown(session)) return;
    if (!sim.update_spec(session.id, spec.spec)) place(session, spec.spec);
  };
  const onSpecUpdate = (ctx: unknown, _old: FlowerSpec, next: FlowerSpec) =>
    onSpec(ctx, next);
  const refresh = (row: FlowerPartOverride) => {
    const sid = row.sessionId;
    // Preserve the last drawn bouquet while a deleted or archived plant wilts.
    const session = flowerSession.id.find(sid);
    if (!session) return;
    if (isVariant(session.status, "Complete")) {
      // A late AI look can still be inherited by a visible descendant.
      if (row.partPath === "arrangement") {
        for (const child of flowerSession.iter()) {
          if (isShown(child)) pushArrangement(child.id);
        }
      }
      return;
    }
    pushArrangement(sid);
  };
  const remove = (row: FlowerPartOverride) => {
    const id = String(row.sessionId);
    const rows = bySession.get(id);
    const key = rowKey(row);
    if (typeof key === "string") {
      // A replacement can arrive before the old row's delete at the same path.
      const current = rows?.get(key);
      if (
        !current ||
        current.overrideJson !== row.overrideJson ||
        current.forkedFrom !== row.forkedFrom
      )
        return false;
    }
    if (!rows?.delete(key)) return false;
    if (!rows.size) bySession.delete(id);
    return true;
  };
  const onOverride = (_ctx: unknown, row: FlowerPartOverride) => {
    if (store(row)) refresh(row);
  };
  const onOverrideDelete = (_ctx: unknown, row: FlowerPartOverride) => {
    if (remove(row)) refresh(row);
  };
  const onOverrideUpdate = (
    ctx: unknown,
    old: FlowerPartOverride,
    next: FlowerPartOverride,
  ) => {
    if (old.sessionId !== next.sessionId) onOverrideDelete(ctx, old);
    else if (rowKey(old) !== rowKey(next)) remove(old);
    onOverride(ctx, next);
  };

  flowerSession.onInsert(onInsert);
  flowerSession.onUpdate(onUpdate);
  flowerSession.onDelete(onDelete);
  flowerSpec.onInsert(onSpec);
  flowerSpec.onUpdate(onSpecUpdate);
  partOverride.onInsert(onOverride);
  partOverride.onUpdate(onOverrideUpdate);
  partOverride.onDelete(onOverrideDelete);

  return () => {
    flowerSession.removeOnInsert(onInsert);
    flowerSession.removeOnUpdate(onUpdate);
    flowerSession.removeOnDelete(onDelete);
    flowerSpec.removeOnInsert(onSpec);
    flowerSpec.removeOnUpdate(onSpecUpdate);
    partOverride.removeOnInsert(onOverride);
    partOverride.removeOnUpdate(onOverrideUpdate);
    partOverride.removeOnDelete(onOverrideDelete);
    if (bedSim === sim) bedSim = null;
  };
}

/// Merge flower A into flower B at `at`, a 0–100 server position, or where B
/// stands when null. The arrangement exists at once; the AI's name and
/// container are asked for afterwards and fill it in when they arrive.
/// False when the server refused the merge.
export async function handleMerge(
  conn: DbConnection,
  sessionAId: number,
  sessionBId: number,
  at: [number, number] | null,
  onNamingChange?: (pending: boolean) => void,
): Promise<boolean> {
  const specA = conn.db.flowerSpec.sessionId.find(BigInt(sessionAId));
  const specB = conn.db.flowerSpec.sessionId.find(BigInt(sessionBId));
  const sessionA = conn.db.flowerSession.id.find(BigInt(sessionAId));
  const sessionB = conn.db.flowerSession.id.find(BigInt(sessionBId));
  if (!specA || !specB || !sessionA || !sessionB) {
    console.warn("[merge] Missing session", sessionAId, "or", sessionBId);
    return false;
  }

  const rowsA = overridesFor(conn, sessionA.id);
  const rowsB = overridesFor(conn, sessionB.id);
  const [x, y] = at ?? [sessionB.canvasX, sessionB.canvasY];
  try {
    await conn.reducers.mergeSessions({
      sessionAId: BigInt(sessionAId),
      sessionBId: BigInt(sessionBId),
      x,
      y,
    });
  } catch (err) {
    console.error("[merge] Refused:", err);
    return false;
  }

  try {
    onNamingChange?.(true);
    const stemsA = flowersOf(rowsA, specA.spec);
    const stemsB = flowersOf(rowsB, specB.spec);
    const stems = [...stemsA, ...stemsB];
    const totalCount = stems.length;
    // Match the larger parent's inherited look until the florist chooses a new one.
    const parents =
      stemsA.length >= stemsB.length ? [rowsA, rowsB] : [rowsB, rowsA];
    const parentRows = parents.flat().filter(o => o.partPath === "arrangement");
    const preferredParentContainer = parentRows
      .map(
        row =>
          parseArrangementMeta(row.overrideJson)?.adornment_spec?.container
            .type,
      )
      .find(type => type !== undefined);
    const mergeSeed = sessionAId ^ sessionBId;
    const parentAdornments = parentRows.flatMap(
      o => parseSpec(o.overrideJson) ?? [],
    );

    const res = await fetch("/api/flower/combine", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        spec_a: parseSpec(specA.spec),
        spec_b: parseSpec(specB.spec),
        total_count: totalCount,
        level: arrangementLevelLabel(levelForCount(totalCount))
          .toLowerCase()
          .split(" ")
          .at(-1),
        constituents: summarizeConstituents(stems),
        rung: containerForCount(
          totalCount,
          preferredParentContainer,
          mergeSeed,
        ),
        parent_adornments:
          parentAdornments.length > 0 ? parentAdornments : undefined,
      }),
    });
    if (!res.ok) throw new Error(`combine answered ${res.status}`);
    await conn.reducers.setMergeArrangement({
      sessionAId: BigInt(sessionAId),
      sessionBId: BigInt(sessionBId),
      aiArrangementJson: await readStream(res),
    });
  } catch (err) {
    // The arrangement stands without the AI's name and container.
    console.error("[merge] Arrangement details failed:", err);
  } finally {
    onNamingChange?.(false);
  }
  return true;
}

const overridesFor = (conn: DbConnection, sid: bigint) =>
  [...conn.db.partOverride.iter()].filter(o => o.sessionId === sid);

function flowersOf(rows: readonly FlowerPartOverride[], fallback: string) {
  const flowers = arrangementFlowers(rows);
  return flowers.length ? flowers.map(flower => flower.spec) : [fallback];
}

const record = (value: unknown) => (isRecord(value) ? value : {});
const text = (value: unknown) =>
  typeof value === "string" ? value.trim() || undefined : undefined;
const numeric = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

function petalColor(value: unknown) {
  const pigment = record(value);
  const stop = Array.isArray(pigment.stops) ? record(pigment.stops.at(-1)) : {};
  const rgb = record(stop.color ?? pigment);
  const r = numeric(rgb.r),
    g = numeric(rgb.g),
    b = numeric(rgb.b);
  if (r !== undefined && g !== undefined && b !== undefined) return { r, g, b };
}

export function summarizeConstituents(specs: readonly string[]) {
  return specs.slice(0, 40).map((yaml, index) => {
    const spec = parseSpec(yaml);
    if (!spec) return { index };
    const taxonomy = record(spec.taxonomy);
    const layers = record(spec.petals).layers;
    const outer = Array.isArray(layers) ? record(layers[0]) : {};
    const heads = record(spec.inflorescence);
    return {
      index,
      name:
        text(spec.name) ?? text(spec.common_name) ?? text(taxonomy.common_name),
      species: text(spec.species) ?? text(taxonomy.species_name),
      family: text(taxonomy.family),
      color: petalColor(outer.color),
      height: numeric(record(record(spec.structure).stem).height),
      form: text(heads.kind),
      head_count: numeric(heads.head_count),
      aura: text(record(spec.aura).kind),
    };
  });
}
