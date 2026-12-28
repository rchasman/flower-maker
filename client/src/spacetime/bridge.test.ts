import { describe, expect, spyOn, test } from "bun:test";
import type { FlowerSession, FlowerPartOverride } from "./types.ts";
import type { CanvasEvents } from "./bridge.ts";
import { Identity, Timestamp } from "spacetimedb";
import { bouquet } from "../canvas/garden.ts";
import type { AdornmentSpec } from "./arrangements.ts";
import * as connection from "./connection.ts";
import {
  wireToWasm,
  gardenBed,
  handleMerge,
  sessionDeleteHandler,
  setCanvasViewport,
  summarizeConstituents,
  toCanvasPosition,
  toServerPosition,
} from "./bridge.ts";

test("florist summaries keep malformed slots and cap the ordered list at 40 stems", () => {
  const iris = `
name: Copper Iris
species: Iris fulva
taxonomy: { family: Iridaceae }
structure: { stem: { height: 0.88 } }
petals:
  layers:
    - color:
        stops: [{ position: 0, color: { r: 1, g: 0.4, b: 0.2, a: 1 } }]
inflorescence: { kind: Spike, head_count: 3 }
aura: { kind: Glow }
`;
  const stems = summarizeConstituents([
    "name: [",
    iris,
    ...Array.from({ length: 40 }, () => "{}"),
  ]);
  expect(stems).toHaveLength(40);
  expect(stems[0]).toEqual({ index: 0 });
  expect(stems[1]).toEqual({
    index: 1,
    name: "Copper Iris",
    species: "Iris fulva",
    family: "Iridaceae",
    color: { r: 1, g: 0.4, b: 0.2 },
    height: 0.88,
    form: "Spike",
    head_count: 3,
    aura: "Glow",
  });
});

const color = { r: 1, g: 0.5, b: 0 };
const arch = {
  container: { type: "arch", material: "stone", color },
  accent: { type: "none", color },
  mood: "dramatic",
} satisfies AdornmentSpec;

test("a merge sends the parent arch and all installation options even beyond 40 stems", async () => {
  const rows = Array.from({ length: 40 }, (_, index) => ({
    sessionId: 2n,
    partPath: `constituent:${index}`,
    overrideJson: "name: Iris",
  }));
  rows.push({
    sessionId: 2n,
    partPath: "arrangement",
    overrideJson: JSON.stringify({ adornment_spec: arch }),
  });
  const db = {
    flowerSession: { id: { find: (id: bigint) => ({ id }) } },
    flowerSpec: { sessionId: { find: () => ({ spec: "name: Iris" }) } },
    partOverride: { iter: () => rows },
  };
  const reducers = { mergeSessions() {}, setMergeArrangement() {} };
  const post = spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
  try {
    // @ts-expect-error Only the merge tables and reducers are needed.
    await handleMerge({ db, reducers }, 1, 2, [50, 50]);
    const [url, init] = post.mock.calls[0]!;
    expect(url).toBe("/api/flower/combine");
    if (typeof init?.body !== "string") throw new Error("Expected a JSON body");
    const body: unknown = JSON.parse(init.body);
    expect(body).toMatchObject({
      total_count: 41,
      rung: {
        container: "arch",
        base: "none",
        options: ["trough", "parterre", "fountain", "arch"],
      },
    });
  } finally {
    post.mockRestore();
  }
});

test("a merge reuses both parents' parsed stems, including on a metadata refresh", () => {
  const stems = Array.from({ length: 100 }, (_, sid) => ({
    sid,
    spec: `name: Installation stem ${sid}`,
  }));
  const left = bouquet(stems.slice(0, 50))!;
  const right = bouquet(stems.slice(50))!;
  const merged = bouquet(stems)!;
  const named = bouquet(stems, { name: "Garden" }, merged.constituents)!;
  const parents = [...left.constituents, ...right.constituents];
  for (const [index, stem] of parents.entries()) {
    expect(merged.constituents[index]).toBe(stem);
    expect(named.constituents[index]).toBe(stem);
  }
});

test("a bouquet preserves the florist's chosen arch", () => {
  const flowers = Array.from({ length: 24 }, (_, sid) => ({
    sid,
    spec: "name: Iris",
  }));
  expect(
    bouquet(flowers, { adornment_spec: arch })?.adornment?.container.type,
  ).toBe("arch");
});

test("only a deleted own design wilts before simulation removal", () => {
  const owner = new Identity(1n);
  const identity = spyOn(connection, "getMyIdentity").mockReturnValue(owner);
  const events: string[] = [];
  const onDelete = sessionDeleteHandler(
    { remove_flower: sid => events.push(`remove ${sid}`) },
    { wiltOut: sid => events.push(`wilt ${sid}`) },
  );
  const session = {
    owner,
    createdAt: new Timestamp(0n),
    prompt: "rose",
    canvasX: 50,
    canvasY: 50,
    arrangementLevel: 1,
    flowerCount: 1,
    generation: 0,
  };
  try {
    onDelete(null, { ...session, id: 7n, status: { tag: "Designing" } });
    onDelete(null, { ...session, id: 8n, status: { tag: "Complete" } });
    onDelete(null, {
      ...session,
      owner: new Identity(2n),
      id: 9n,
      status: { tag: "Designing" },
    });
    expect(events).toEqual(["wilt 7", "remove 7", "remove 8", "remove 9"]);
  } finally {
    identity.mockRestore();
  }
});
describe("garden bed positions", () => {
  test("a position dropped on the canvas comes back where it was dropped", () => {
    const viewports: [number, number][] = [
      [800, 600],
      [1502, 812],
      [390, 844],
    ];
    const drifted = viewports.flatMap(([w, h]) => {
      setCanvasViewport(w, h);
      return [
        [12.5, 3],
        [50, 50],
        [99, 87.25],
      ].flatMap(([cx, cy]) => {
        const [x, y] = toCanvasPosition(cx!, cy!);
        const [backX, backY] = toServerPosition(x, y);
        return Math.abs(backX - cx!) < 1e-6 && Math.abs(backY - cy!) < 1e-6
          ? []
          : [{ w, h, cx, cy, backX, backY }];
      });
    });
    expect(drifted).toEqual([]);
  });

  test("every server position stands a plant inside the bed", () => {
    setCanvasViewport(1502, 812);
    const bed = gardenBed();
    const corners = [
      [0, 0],
      [100, 100],
    ].map(([cx, cy]) => toCanvasPosition(cx!, cy!));
    expect(corners).toEqual([
      [bed.left, bed.top],
      [bed.right, bed.bottom],
    ]);
    expect(bed.top).toBeGreaterThan(812 * 0.3);
  });
});

type TestOverride = Omit<FlowerPartOverride, "id"> & { id?: bigint };

function wireMerge(
  rows: TestOverride[] = [],
  archived: Pick<FlowerSession, "id" | "flowerCount">[] = [],
) {
  const session: FlowerSession = {
    id: 3n,
    owner: new Identity(1n),
    createdAt: new Timestamp(0n),
    prompt: "merge",
    canvasX: 50,
    canvasY: 50,
    arrangementLevel: 7,
    flowerCount: 100,
    generation: 1,
    status: { tag: "Designing" },
  };
  const sessions = new Map<bigint, FlowerSession>();
  for (const parent of archived) {
    sessions.set(parent.id, {
      ...session,
      ...parent,
      status: { tag: "Complete" },
    });
  }
  let update: (ctx: unknown, old: FlowerSession, next: FlowerSession) => void;
  let scans = 0;
  let insert: (ctx: unknown, session: FlowerSession) => void;
  let add: (ctx: unknown, row: TestOverride) => void;
  let remove: typeof add;
  const table = {
    onUpdate() {},
    onDelete() {},
    removeOnInsert() {},
    removeOnUpdate() {},
    removeOnDelete() {},
  };
  const db = {
    flowerSession: {
      ...table,
      iter: () => sessions.values(),
      id: { find: (id: bigint) => sessions.get(id) },
      onUpdate(handler: typeof update) {
        update = handler;
      },
      onInsert(handler: typeof insert) {
        insert = handler;
      },
    },
    flowerSpec: { ...table, sessionId: { find: () => null }, onInsert() {} },
    partOverride: {
      ...table,
      iter() {
        scans++;
        return rows;
      },
      onDelete(handler: typeof remove) {
        remove = handler;
      },
      onInsert(handler: typeof add) {
        add = handler;
      },
    },
  };
  const sim = {
    set_bed() {},
    flower_count: () => 0,
    upsert_flower() {},
    wilt_flower() {},
  };
  const draws: Parameters<CanvasEvents["setArrangement"]>[] = [];
  const canvas: CanvasEvents = {
    setArrangement: (...args) => draws.push(args),
  };
  const identity = spyOn(connection, "getMyIdentity").mockReturnValue(
    session.owner,
  );
  // @ts-expect-error Only the insert callbacks and simulation methods used here are needed.
  const unwire = wireToWasm({ db }, sim, canvas);
  return {
    session,
    draws,
    scans: () => scans,
    sessions,
    insert: (next: FlowerSession) => {
      sessions.set(next.id, next);
      insert(null, next);
    },
    archive: (old: FlowerSession) => {
      const next: FlowerSession = { ...old, status: { tag: "Complete" } };
      sessions.set(next.id, next);
      update(null, old, next);
    },
    add: (row: TestOverride) => add(null, row),
    remove: (row: TestOverride) => remove(null, row),
    close: () => {
      unwire();
      identity.mockRestore();
    },
  };
}

test("pruning an archived bouquet does not strip its stems while it wilts", () => {
  const stems = ["Iris", "Rose"].map((name, i) => ({
    createdAt: new Timestamp(0n),
    sessionId: 3n,
    partPath: `constituent:${i}`,
    overrideJson: `name: ${name}`,
    forkedFrom: "merge:1+2",
  }));
  const { session, draws, insert, archive, remove, close } = wireMerge(stems);
  try {
    insert(session);
    expect(draws[0]?.[1]).toHaveLength(2);
    archive(session);
    for (const stem of stems.splice(0)) remove(stem);
    expect(draws).toHaveLength(1);
  } finally {
    close();
  }
});

test("late metadata for an archived parent redraws its shown child", () => {
  const stem = {
    createdAt: new Timestamp(0n),
    sessionId: 3n,
    partPath: "constituent:0",
    overrideJson: "name: Iris",
    forkedFrom: "merge:1+2",
  };
  const { session, draws, insert, add, close } = wireMerge(
    [stem],
    [{ id: 1n, flowerCount: 2 }],
  );
  try {
    insert(session);
    expect(draws[0]?.[2]).toBeNull();
    add({
      ...stem,
      sessionId: 1n,
      partPath: "arrangement",
      overrideJson: "name: Late look",
      forkedFrom: "merge:4+5",
    });
    expect(draws.map(([id, , meta]) => [id, meta?.name])).toEqual([
      [3, undefined],
      [3, "Late look"],
    ]);
  } finally {
    close();
  }
});

test("a child inherits the larger archived parent's look after pruning", () => {
  const look = {
    createdAt: new Timestamp(0n),
    partPath: "arrangement",
    forkedFrom: "",
  };
  const { session, draws, insert, close } = wireMerge(
    [
      { ...look, sessionId: 1n, overrideJson: "name: Small" },
      { ...look, sessionId: 2n, overrideJson: "name: Large" },
      {
        ...look,
        sessionId: 3n,
        partPath: "constituent:0",
        overrideJson: "name: Iris",
        forkedFrom: "merge:1+2",
      },
    ],
    [
      { id: 1n, flowerCount: 20 },
      { id: 2n, flowerCount: 80 },
    ],
  );
  try {
    insert(session);
    expect(draws[0]![2]?.name).toBe("Large");
  } finally {
    close();
  }
});

test("a child inherits its same-batch parent's adornment before parent callbacks", () => {
  const rows: TestOverride[] = [];
  const { session, sessions, draws, insert, add, close } = wireMerge(rows);
  const parent = { ...session, id: 1n };
  const look = {
    id: 1n,
    createdAt: parent.createdAt,
    sessionId: parent.id,
    partPath: "arrangement",
    overrideJson: JSON.stringify({ adornment_spec: arch }),
    forkedFrom: "",
  };
  const stem = {
    ...look,
    id: 2n,
    sessionId: session.id,
    partPath: "constituent:0",
    overrideJson: "name: Iris",
    forkedFrom: "merge:1+2",
  };
  try {
    sessions.set(parent.id, parent);
    rows.push(look, stem);
    insert(session);
    expect(draws).toHaveLength(1);
    expect(draws[0]![0]).toBe(Number(session.id));
    expect(draws[0]![2]?.adornment_spec).toEqual(arch);
    add(look);
    expect(draws[1]![0]).toBe(Number(parent.id));
    insert(parent);
    add(stem);
    expect(draws.filter(([sid]) => sid === Number(session.id))).toHaveLength(1);
  } finally {
    close();
  }
});

test("deleting an old id-less override keeps its replacement at the same path", () => {
  const { session, sessions, draws, add, remove, close } = wireMerge();
  sessions.set(session.id, session);
  const old = {
    sessionId: session.id,
    createdAt: session.createdAt,
    partPath: "constituent:0",
    overrideJson: "name: Rose",
    forkedFrom: "",
  };
  const next = { ...old, overrideJson: "name: Iris" };
  const moved = { ...next, forkedFrom: "merge:1+2" };
  try {
    add(old);
    add(next);
    remove(old);
    add(moved);
    remove(next);
    expect(draws).toHaveLength(3);
    expect(draws.at(-1)?.[1][0]?.spec).toBe("name: Iris");
    remove(moved);
    expect(draws).toHaveLength(4);
    expect(draws.at(-1)?.[1]).toEqual([]);
  } finally {
    close();
  }
});

test("a 100-stem merge draws once on insert, then once when named", () => {
  const rows: FlowerPartOverride[] = [
    {
      id: 1n,
      createdAt: new Timestamp(0n),
      sessionId: 1n,
      partPath: "arrangement",
      overrideJson: "name: Parent",
      forkedFrom: "",
    },
  ];
  const { session, draws, insert, add, scans, close } = wireMerge(rows);
  const stems = Array.from({ length: 100 }, (_, i) => ({
    id: BigInt(i + 2),
    createdAt: session.createdAt,
    sessionId: session.id,
    partPath: `constituent:${i}`,
    overrideJson: `name: Stem ${i}`,
    forkedFrom: "merge:1+2",
  }));
  try {
    rows.push(...stems.toReversed());
    insert(session);
    expect(draws).toHaveLength(1);
    expect(draws[0]![1].map(f => f.spec)).toEqual(
      stems.map(s => s.overrideJson),
    );
    expect(draws[0]![2]?.name).toBe("Parent");
    for (const stem of stems) add({ ...stem });
    expect(draws).toHaveLength(1);
    const meta = {
      id: 102n,
      createdAt: session.createdAt,
      sessionId: session.id,
      partPath: "arrangement",
      overrideJson: "name: Installation",
      forkedFrom: "",
    };
    rows.push(meta);
    add(meta);
    expect(draws).toHaveLength(2);
    expect(draws[1]![2]?.name).toBe("Installation");
    expect(scans()).toBe(2);
  } finally {
    close();
  }
});

test("an inserted design has a simulation body before its first spec", () => {
  const owner = new Identity(1n);
  const identity = spyOn(connection, "getMyIdentity").mockReturnValue(owner);
  let insert: (ctx: unknown, session: FlowerSession) => void;
  const table = {
    iter: () => [],
    onInsert() {},
    onUpdate() {},
    onDelete() {},
    removeOnInsert() {},
    removeOnUpdate() {},
    removeOnDelete() {},
  };
  const db = {
    flowerSession: {
      ...table,
      onInsert(handler: typeof insert) {
        insert = handler;
      },
    },
    flowerSpec: { ...table, sessionId: { find: () => null } },
    partOverride: table,
  };
  const bodies: [bigint, string][] = [];
  const sim = {
    set_bed() {},
    flower_count: () => 0,
    upsert_flower(id: bigint, spec: string) {
      bodies.push([id, spec]);
    },
  };
  // @ts-expect-error Only the table callbacks and simulation methods used on insert are needed.
  const unwire = wireToWasm({ db }, sim, { setArrangement() {} });
  try {
    insert!(null, {
      id: 7n,
      owner,
      createdAt: new Timestamp(0n),
      prompt: "rose",
      canvasX: 50,
      canvasY: 50,
      arrangementLevel: 1,
      flowerCount: 1,
      generation: 0,
      status: { tag: "Designing" },
    });
    expect(bodies).toEqual([[7n, "name: Sprout\n"]]);
  } finally {
    unwire();
    identity.mockRestore();
  }
});
