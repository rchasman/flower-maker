import { STAGE_TWO_IDS } from "../../../api/flower/assemble.ts";
import { computeOntogenyTarget, STAGE_TWO_BANDS } from "./ontogenyTarget.ts";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, spyOn, jest } from "bun:test";
import { getNestedValue, parseSpec } from "../lib/utils.ts";
import {
  buildSpecMap,
  growthReducer,
  useFlowerGrowth,
} from "./useFlowerGrowth.ts";

const specs = [
  { sessionId: 1n, spec: "name: Rose" },
  { sessionId: 2n, spec: "name: Lily" },
];
const path = "petals.layers.0.count";
const overrides = [1n, 2n].map(sessionId => ({
  sessionId,
  partPath: path,
  overrideJson: "12",
}));

test("each partial keeps edits on both the streaming flower and its neighbor", () => {
  for (const count of [3, 7]) {
    const map = buildSpecMap(
      specs,
      new Map([
        [
          2,
          JSON.stringify({ name: "New lily", petals: { layers: [{ count }] } }),
        ],
      ]),
      overrides,
    );
    for (const sid of [1, 2])
      expect(getNestedValue(parseSpec(map.get(sid)) ?? {}, path)).toBe(12);
    expect(parseSpec(map.get(2))?.name).toBe("New lily");
  }
});

test("partials replace stale rows and include sessions without a subscribed spec", () => {
  expect(
    buildSpecMap(
      specs,
      new Map([
        [1, "new"],
        [3, "newest"],
      ]),
      [],
    ),
  ).toEqual(
    new Map([
      [1, "new"],
      [2, "name: Lily"],
      [3, "newest"],
    ]),
  );
});

test("invalid overrides and bouquet metadata do not corrupt a valid spec", () => {
  const rows = [path, "arrangement", "constituent:0"].map(partPath => ({
    sessionId: 1n,
    partPath,
    overrideJson: "{invalid",
  }));
  expect(buildSpecMap(specs, new Map(), rows).get(1)).toBe("name: Rose");
});

test("concurrent growths progress, finish, fail and dismiss independently", () => {
  const input = { prompt: "Rose", templateName: "Rose" };
  const first = growthReducer([], { id: "a", type: "start", input });
  const both = growthReducer(first, { id: "b", type: "start", input });
  expect(both.map(g => g.state)).toEqual(["growing", "growing"]);
  const answers = [{ id: "shape", value: "round" }];
  const progress = growthReducer(both, { id: "a", type: "progress", answers });
  expect(progress[1]?.answers).toEqual(answers);
  expect(progress[0]?.answers).toEqual([]);
  const done = growthReducer(progress, {
    id: "a",
    type: "done",
    name: "Pink rose",
    sid: 7,
    answers,
  });
  expect(done[1]).toMatchObject({ state: "done", name: "Pink rose", sid: 7 });
  const failed = growthReducer(done, {
    id: "b",
    type: "failed",
    error: "Try again",
  });
  expect(failed[0]).toMatchObject({
    state: "failed",
    error: "Try again",
    sid: null,
  });
  expect(growthReducer(failed, { id: "b", type: "dismiss" })).toEqual(
    done.slice(1),
  );
});

type Options = Parameters<typeof useFlowerGrowth>[0];

interface GrowthProbe {
  render: (changes: Partial<Options>) => Promise<void>;
  current: () => ReturnType<typeof useFlowerGrowth>;
  unmount: () => Promise<void>;
}

// This component renders no DOM nodes. React only needs a root event target.
async function withGrowth(run: (hook: GrowthProbe) => Promise<void>) {
  const previous = ["window", "IS_REACT_ACT_ENVIRONMENT"].map(key => ({
    key,
    descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
  }));
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const container = Object.assign(new EventTarget(), {
    nodeType: 1,
    tagName: "DIV",
    ownerDocument: new EventTarget(),
  });
  // @ts-expect-error This event target is intentionally not a full browser Element.
  const root = createRoot(container);
  let options: Options = {
    model: "m",
    conn: null,
    ownSessions: [],
    specs: [],
    overrides: [],
    onSpecMapChange() {},
  };
  let result: ReturnType<typeof useFlowerGrowth>;
  function Probe() {
    result = useFlowerGrowth(options);
    return null;
  }
  async function render(changes: Partial<Options>) {
    options = { ...options, ...changes };
    await act(async () => {
      root.render(createElement(Probe));
    });
  }
  const unmount = async () => {
    await act(async () => {
      root.unmount();
    });
  };
  try {
    await run({ render, current: () => result, unmount });
  } finally {
    await unmount();
    for (const { key, descriptor } of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

test("panels and canvas receive the same live specs and edits", () =>
  withGrowth(async ({ render, current }) => {
    let canvas = new Map<number, string>();
    await render({
      onSpecMapChange: map => {
        canvas = map;
      },
    });
    await render({ specs });
    expect(current().specMap).toBe(canvas);
    expect(current().specMap.get(1)).toBe("name: Rose");
    await render({ overrides });
    expect(current().specMap).toBe(canvas);
    expect(
      getNestedValue(parseSpec(current().specMap.get(1)) ?? {}, path),
    ).toBe(12);
  }));

const rose = { id: 7n, prompt: "Rose", flowerCount: 1 };
function connection() {
  const saved: string[] = [];
  const deleted: bigint[] = [];
  const reducers = {
    createSession: async () => {},
    updateFlowerSpec: async ({ spec }: { spec: string }) => {
      saved.push(spec);
    },
    deleteSession: async ({ sessionId }: { sessionId: bigint }) => {
      deleted.push(sessionId);
    },
  };
  return { reducers, saved, deleted };
}

async function withStream(
  run: (
    hook: GrowthProbe & {
      first: ReturnType<typeof connection>;
      signal: AbortSignal;
      send: (line: object, keepOpen?: boolean) => Promise<void>;
    },
  ) => Promise<void>,
  claimImmediately = true,
  creation?: Promise<void>,
) {
  const first = connection();
  if (creation) first.reducers.createSession = () => creation;
  let signal: AbortSignal | null | undefined;
  let controller: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  const stub = async (_input: URL | RequestInfo, init?: RequestInit) => {
    signal = init?.signal;
    return new Response(body);
  };
  const spy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(stub, { preconnect: fetch.preconnect }),
  );
  async function send(line: object, keepOpen = false) {
    await act(async () => {
      controller.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`));
      if (!keepOpen && ("error" in line || ("done" in line && line.done)))
        controller.close();
    });
  }
  try {
    await withGrowth(async hook => {
      await hook.render({ conn: first });
      await act(async () => {
        hook.current().grow({ prompt: rose.prompt });
      });
      if (claimImmediately) await hook.render({ ownSessions: [rose] });
      if (!signal) throw new Error("Generation did not start");
      await run({ ...hook, first, signal, send });
    });
  } finally {
    spy.mockRestore();
    controller!.error(new Error("Test ended"));
  }
}

test("partial and final writes follow a replacement connection", () =>
  withStream(async ({ render, current, first, send }) => {
    const next = connection();
    await render({ conn: next });
    await send({ stage: 1, spec: "name: Bud", answers: [], done: false });
    expect(current().specMap.get(7)).toBe("name: Bud");
    await Bun.sleep(220);
    expect(next.saved).toEqual(["name: Bud"]);
    await send({ stage: 2, spec: "name: Bloom", answers: [], done: true });
    expect(next.saved).toEqual(["name: Bud", "name: Bloom"]);
    expect(first.saved).toEqual([]);
    expect(current().activeCount).toBe(0);
  }));

test("deleting a growing session aborts its request and removes its card", () =>
  withStream(async ({ render, current, signal }) => {
    await render({ ownSessions: [] });
    expect(signal.aborted).toBe(true);
    expect(current().growths).toEqual([]);
    expect(current().ontogeny.size).toBe(0);
  }));

test("unmount cleans up the claimed flower on the current connection", () =>
  withStream(async ({ first, render, unmount, signal }) => {
    const next = connection();
    let last: ReadonlyMap<number, number> | undefined;
    await render({
      conn: next,
      onSpecMapChange: (_, targets) => {
        last = targets;
      },
    });
    await unmount();
    expect(last?.size).toBe(0);
    expect(signal.aborted).toBe(true);
    expect(next.deleted).toEqual([7n]);
    expect(first.deleted).toEqual([]);
  }));

test("failed growth cannot delete a merged bouquet", () =>
  withStream(async ({ first, render, send, current }) => {
    await render({ ownSessions: [{ ...rose, flowerCount: 2 }] });
    await send({ error: "Generation failed" });
    expect(current().growths[0]?.state).toBe("failed");
    expect(current().ontogeny.size).toBe(0);
    expect(first.deleted).toEqual([]);
  }));

const answersFor = (ids: readonly string[]) =>
  ids.map(id => ({ id, value: "answer" }));

test("every stage two question belongs to a developmental band", () => {
  expect(Object.keys(STAGE_TWO_BANDS).sort()).toEqual(
    [...STAGE_TWO_IDS].sort(),
  );
  expect(computeOntogenyTarget(2, answersFor(STAGE_TWO_IDS), false)).toBe(0.96);
  expect(computeOntogenyTarget(2, [], true)).toBe(1);
});

test("early color cannot skip shoot or foliage, but sparse families can progress", () => {
  const target = (ids: readonly string[]) =>
    computeOntogenyTarget(2, answersFor(ids), false);
  expect(target(["outer_base_color"])).toBeLessThanOrEqual(0.46);
  expect(target(["stem_height", "outer_base_color"])).toBeLessThanOrEqual(0.46);
  expect(target(["leaf_shape", "outer_base_color"])).toBeLessThanOrEqual(0.62);
  expect(target(Array(40).fill("outer_base_color"))).toBeLessThanOrEqual(0.46);
  const halfway = Math.floor(STAGE_TWO_IDS.length / 2);
  expect(target(STAGE_TWO_IDS.slice(0, halfway))).toBeLessThanOrEqual(0.62);
  expect(target(STAGE_TWO_IDS.slice(0, halfway + 1))).toBeGreaterThan(0.62);
});

test("claim and streamed specs publish matching monotone growth snapshots", () =>
  withStream(async ({ render, current, send, first }) => {
    const claimed = current().ontogeny;
    expect(claimed.get(7)).toBe(0.13);
    const frames: { spec?: string; target?: number }[] = [];
    await render({
      onSpecMapChange: (map, targets) => {
        frames.push({ spec: map.get(7), target: targets.get(7) });
      },
    });
    await send({ stage: 1, answers: [], spec: "name: Shoot", done: false });
    expect(frames.at(-1)).toEqual({ spec: "name: Shoot", target: 0.28 });
    expect(first.saved).toEqual([]);
    const ids: string[] = [];
    for (const [id, low, high] of [
      ["stem_height", 0.28, 0.46],
      ["leaf_shape", 0.46, 0.62],
      ["bud_count_class", 0.62, 0.72],
      ["outer_shape", 0.72, 0.92],
      ["dewdrops", 0.92, 0.96],
    ] satisfies [string, number, number][]) {
      ids.push(id);
      await send({
        stage: 2,
        answers: answersFor(ids),
        spec: `name: ${id}`,
        done: false,
      });
      const target = current().ontogeny.get(7)!;
      expect(target).toBeGreaterThan(low);
      expect(target).toBeLessThanOrEqual(high);
      expect(frames.at(-1)).toEqual({ spec: `name: ${id}`, target });
    }
    const peak = current().ontogeny.get(7);
    await send({ stage: 2, answers: [], spec: "name: Revised", done: false });
    expect(current().ontogeny.get(7)).toBe(peak);
    await send({
      stage: 2,
      answers: answersFor(ids),
      spec: "name: Bloom",
      done: true,
    });
    expect(current().ontogeny.get(7)).toBe(1);
    expect(frames.at(-1)).toEqual({ spec: "name: Bloom", target: 1 });
    expect(claimed.get(7)).toBe(0.13);
  }));

test("a delayed session publishes the shoot before sending the first spec to WASM", () =>
  withStream(async ({ render, current, first, send }) => {
    await send({ stage: 1, answers: [], spec: "name: Shoot", done: false });
    expect(first.saved).toEqual([]);
    let writesAtPublish: number | undefined;
    await render({
      ownSessions: [rose],
      onSpecMapChange: (_, targets) => {
        if (targets.get(7) === 0.28) writesAtPublish = first.saved.length;
      },
    });
    expect(writesAtPublish).toBe(0);
    expect(current().ontogeny.get(7)).toBe(0.28);
    expect(first.saved).toEqual([]);
  }, false));

test("claiming a session publishes its sid on the growing entry immediately", () =>
  withStream(async ({ current }) => {
    expect(current().growths).toHaveLength(1);
    expect(current().growths[0]?.state).toBe("growing");
    expect(current().growths[0]?.sid).toBe(7);
  }));

test("the final snapshot targets full bloom before the response closes", () =>
  withStream(async ({ send, current }) => {
    await send(
      { stage: 2, answers: [], spec: "name: Bloom", done: true },
      true,
    );
    expect(current().ontogeny.get(7)).toBe(1);
    expect(current().specMap.get(7)).toBe("name: Bloom");
  }));

test("spamming the same template starts concurrent independent growths", () => {
  let state = growthReducer([], {
    type: "start",
    id: "a",
    input: { prompt: "Rose", templateName: "Rose" },
  });
  state = growthReducer(state, {
    type: "start",
    id: "b",
    input: { prompt: "Rose", templateName: "Rose" },
  });
  state = growthReducer(state, {
    type: "start",
    id: "c",
    input: { prompt: "Rose", templateName: "Rose" },
  });
  expect(
    state.filter(g => g.state === "growing" && g.templateName === "Rose"),
  ).toHaveLength(3);
  state = growthReducer(state, {
    type: "done",
    id: "b",
    sid: 12,
    name: "Velvet Rose",
    answers: [],
  });
  expect(
    state.filter(g => g.state === "growing" && g.templateName === "Rose"),
  ).toHaveLength(2);
});

test("only asked questions count toward a band's ceiling", () => {
  const asked = ["stem_height", "leaf_shape", "outer_shape", "dewdrops"];
  const answers = answersFor(asked.slice(0, 3));
  expect(computeOntogenyTarget(2, answers, false, asked)).toBe(0.92);
  expect(computeOntogenyTarget(2, answers, false, [])).toBe(
    computeOntogenyTarget(2, answers, false),
  );
});

test("a late claim keeps full bloom and its metadata only through the easing window", () =>
  withStream(async ({ render, current, send }) => {
    jest.useFakeTimers();
    try {
      const answers = answersFor(["stem_height"]);
      await send({ stage: 2, answers, spec: "name: Bloom", done: true });
      let meta: Parameters<Options["onSpecMapChange"]>[2];
      await render({
        ownSessions: [rose],
        onSpecMapChange: (_, __, next) => {
          meta = next;
        },
      });
      expect(current().ontogeny.get(7)).toBe(1);
      expect(meta?.get(7)).toEqual({ stage: 2, answers });
      await act(async () => {
        jest.advanceTimersByTime(4500);
      });
      expect(current().ontogeny.has(7)).toBe(false);
      expect(meta?.has(7)).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  }, false));

test("generation starts before creation settles and waits for it before cleanup", async () => {
  const creation = Promise.withResolvers<void>();
  await withStream(
    async ({ first, send, current }) => {
      await send({ error: "Interrupted" });
      expect(first.deleted).toEqual([]);
      await act(async () => {
        creation.resolve();
      });
      expect(first.deleted).toEqual([7n]);
      expect(current().growths[0]?.state).toBe("failed");
    },
    true,
    creation.promise,
  );
});

test("a failed session creation aborts generation and reports a start error", async () => {
  const creation = Promise.withResolvers<void>();
  await withStream(
    async ({ signal, current }) => {
      await act(async () => {
        creation.reject(new Error("Offline"));
      });
      expect(signal.aborted).toBe(true);
      expect(current().growths[0]?.error).toContain("Could not start");
    },
    false,
    creation.promise,
  );
});

test("preview writes coalesce for 200 ms and the final save cancels a pending preview", () =>
  withStream(async ({ first, send }) => {
    jest.useFakeTimers();
    try {
      const partial = { stage: 2, answers: [], done: false };
      await send({ ...partial, spec: "name: Stem" });
      jest.advanceTimersByTime(100);
      await send({ ...partial, spec: "name: Bud" });
      expect(first.saved).toEqual([]);
      jest.advanceTimersByTime(100);
      expect(first.saved).toEqual(["name: Bud"]);
      await send({ ...partial, spec: "name: Petals" });
      await send({ ...partial, spec: "name: Bloom", done: true });
      expect(first.saved).toEqual(["name: Bud", "name: Bloom"]);
      jest.advanceTimersByTime(200);
      expect(first.saved).toEqual(["name: Bud", "name: Bloom"]);
    } finally {
      jest.useRealTimers();
    }
  }));

test("a late stream failure saves twelve stage two answers instead of deleting the flower", () =>
  withStream(async ({ first, send, current }) => {
    const answers = answersFor(STAGE_TWO_IDS.slice(0, 12));
    await send({ stage: 2, answers, spec: "name: Almost", done: false });
    await send({ error: "Connection lost" });
    expect(current().growths[0]).toMatchObject({
      state: "done",
      name: "Almost",
      sid: 7,
      answers,
    });
    expect(first.saved).toEqual(["name: Almost"]);
    expect(first.deleted).toEqual([]);
    expect(current().ontogeny.get(7)).toBe(1);
  }));

test("multiplayer progress is throttled and cleared even when the last override arrives after the save", () =>
  withStream(async ({ first, render, send }) => {
    const published: string[] = [];
    const removed: bigint[] = [];
    const conn = {
      reducers: {
        ...first.reducers,
        async forkPart({ overrideJson }: { overrideJson: string }) {
          published.push(overrideJson);
        },
        async deletePartOverride({ overrideId }: { overrideId: bigint }) {
          removed.push(overrideId);
        },
      },
    };
    const row = {
      id: 1n,
      sessionId: rose.id,
      partPath: "__growth",
      overrideJson: "0.28",
    };
    const rows = [
      row,
      { ...row, id: 2n, sessionId: 9n },
      { ...row, id: 3n, partPath: "petals" },
    ];
    await render({ conn });
    jest.useFakeTimers();
    try {
      await send({ stage: 1, answers: [], spec: "name: Stem", done: false });
      expect(published).toEqual([]);
      jest.advanceTimersByTime(200);
      expect(published).toEqual(["0.28"]);
      await render({ overrides: rows });
      await send({ stage: 2, answers: [], spec: "name: Bloom", done: true });
      expect(removed).toEqual([1n]);
      await render({ overrides: [...rows, { ...row, id: 4n }] });
      expect(removed).toEqual([1n, 4n]);
    } finally {
      jest.useRealTimers();
    }
  }));
