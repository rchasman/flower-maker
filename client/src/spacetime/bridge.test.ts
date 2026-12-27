import { describe, expect, spyOn, test } from "bun:test";
import type { FlowerSession } from "./types.ts";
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
