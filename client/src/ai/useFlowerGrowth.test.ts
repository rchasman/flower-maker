import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, spyOn } from "bun:test";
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
    await act(() => root.render(createElement(Probe)));
  }
  const unmount = async () => {
    await act(() => root.unmount());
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
      send: (line: object) => Promise<void>;
    },
  ) => Promise<void>,
) {
  const first = connection();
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
  async function send(line: object) {
    await act(async () => {
      controller.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`));
      if ("error" in line || ("done" in line && line.done)) controller.close();
      await Bun.sleep(0);
    });
  }
  try {
    await withGrowth(async hook => {
      await hook.render({ conn: first });
      await act(() => hook.current().grow({ prompt: rose.prompt }));
      await hook.render({ ownSessions: [rose] });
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
  }));

test("unmount cleans up the claimed flower on the current connection", () =>
  withStream(async ({ first, render, unmount, signal }) => {
    const next = connection();
    await render({ conn: next });
    await unmount();
    expect(signal.aborted).toBe(true);
    expect(next.deleted).toEqual([7n]);
    expect(first.deleted).toEqual([]);
  }));

test("failed growth cannot delete a merged bouquet", () =>
  withStream(async ({ first, render, send, current }) => {
    await render({ ownSessions: [{ ...rose, flowerCount: 2 }] });
    await send({ error: "Generation failed" });
    expect(current().growths[0]?.state).toBe("failed");
    expect(first.deleted).toEqual([]);
  }));
