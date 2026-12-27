import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { stringify } from "yaml";
import { decodeOverride } from "../designer/PartEditor.tsx";
import { parseSpec, setNestedValue } from "../lib/utils.ts";
import type {
  DbConnection,
  FlowerSession,
  FlowerSpec,
  FlowerPartOverride,
} from "../spacetime/types.ts";
import {
  generateFlower,
  type Answer,
  type GrowthMeta,
} from "./generateFlower.ts";
import { CLAIMED_ONTO, computeOntogenyTarget } from "./ontogenyTarget.ts";
import type { Growth, GrowInput } from "./growthTypes.ts";

type Specs = readonly Pick<FlowerSpec, "sessionId" | "spec">[];
type Overrides = readonly (Pick<
  FlowerPartOverride,
  "sessionId" | "partPath" | "overrideJson"
> &
  Partial<Pick<FlowerPartOverride, "id">>)[];

/** A snapshot replaces the base, never the user's edits. */
export function buildSpecMap(
  specs: Specs,
  streamingSpecs: ReadonlyMap<number, string>,
  overrides: Overrides,
): Map<number, string> {
  const map = new Map(specs.map(row => [Number(row.sessionId), row.spec]));
  for (const [sid, spec] of streamingSpecs) map.set(sid, spec);
  const edited = new Map<number, Record<string, unknown>>();
  for (const row of overrides) {
    if (row.partPath === "__growth") continue;
    const sid = Number(row.sessionId);
    const raw = map.get(sid);
    if (!raw) continue;
    const value = decodeOverride(row.partPath, row.overrideJson);
    if (value === undefined) continue;
    const base = edited.get(sid) ?? parseSpec(raw) ?? {};
    edited.set(sid, setNestedValue(base, row.partPath, value));
  }
  for (const [sid, spec] of edited) map.set(sid, stringify(spec));
  return map;
}

type Action = { id: string } & (
  | { type: "start"; input: GrowInput }
  | { type: "claim"; sid: number }
  | { type: "progress"; answers: readonly Answer[] }
  | { type: "done"; sid: number; name: string; answers: readonly Answer[] }
  | { type: "failed"; error: string }
  | { type: "cancel" }
  | { type: "dismiss" }
);

export function growthReducer(
  growths: readonly Growth[],
  action: Action,
): readonly Growth[] {
  const { id } = action;
  if (action.type === "start")
    return [
      {
        ...action.input,
        id,
        state: "growing",
        sid: null,
        answers: [],
        name: null,
        error: null,
      },
      ...growths,
    ];
  if (action.type === "cancel") return growths.filter(g => g.id !== id);
  if (action.type === "dismiss")
    return growths.filter(g => g.id !== id || g.state === "growing");
  return growths.map(g => {
    if (g.id !== id || g.state !== "growing") return g;
    switch (action.type) {
      case "claim":
        return { ...g, sid: action.sid };
      case "progress":
        return { ...g, answers: action.answers };
      case "done":
        return {
          ...g,
          state: "done",
          sid: action.sid,
          name: action.name,
          answers: action.answers,
        };
      case "failed":
        return { ...g, state: "failed", error: action.error };
    }
  });
}

type GrowthConnection = {
  reducers: Pick<
    DbConnection["reducers"],
    "createSession" | "updateFlowerSpec" | "deleteSession"
  > &
    Partial<Pick<DbConnection["reducers"], "forkPart" | "deletePartOverride">>;
};

interface GrowthOptions {
  conn: GrowthConnection | null;
  model: string;
  ownSessions: readonly Pick<FlowerSession, "id" | "prompt" | "flowerCount">[];
  specs: Specs;
  overrides: Overrides;
  onSpecMapChange: (
    map: Map<number, string>,
    ontogeny: ReadonlyMap<number, number>,
    meta?: ReadonlyMap<number, GrowthMeta>,
  ) => void;
}

interface Stream {
  id: string;
  prompt: string;
  existing: Set<number>;
  sid: number | null;
  target: number;
  partial?: string;
  meta: GrowthMeta;
  timer?: ReturnType<typeof setTimeout>;
  lastSent?: string;
  lastTarget?: number;
  wake?: () => void;
  controller: AbortController;
}

function cancelPartial(stream: Stream) {
  clearTimeout(stream.timer);
  stream.timer = undefined;
}

function schedulePartial(latest: { current: GrowthOptions }, stream: Stream) {
  if (
    stream.timer !== undefined ||
    stream.sid === null ||
    !stream.partial ||
    stream.target === 1 ||
    (stream.partial === stream.lastSent && stream.target === stream.lastTarget)
  )
    return;
  stream.timer = setTimeout(() => {
    stream.timer = undefined;
    const { sid, partial, target } = stream;
    const { conn } = latest.current;
    if (
      !conn ||
      sid === null ||
      !partial ||
      target === 1 ||
      stream.controller.signal.aborted
    )
      return;
    const sessionId = BigInt(sid);
    stream.lastTarget = target;
    if (partial !== stream.lastSent) {
      stream.lastSent = partial;
      void conn.reducers
        .updateFlowerSpec({ sessionId, spec: partial })
        .catch(() => {
          if (stream.lastSent === partial) stream.lastSent = undefined;
        });
    }
    void conn.reducers
      .forkPart?.({
        sessionId,
        partPath: "__growth",
        overrideJson: String(target),
        forkedFrom: "__growth",
      })
      .catch(() => {});
  }, 200);
}

function deleteUnmerged(
  { conn, ownSessions }: GrowthOptions,
  sid: number | null,
) {
  if (!conn || sid === null) return;
  if (
    !ownSessions.some(s => Number(s.id) === sid && Number(s.flowerCount) <= 1)
  )
    return;
  void conn.reducers.deleteSession({ sessionId: BigInt(sid) }).catch(() => {});
}

export function useFlowerGrowth(options: GrowthOptions) {
  const [growths, dispatch] = useReducer(growthReducer, []);
  const latest = useRef(options);
  latest.current = options;
  const streams = useRef(new Set<Stream>());
  const claimed = useRef(new Set<number>());
  const ontogenyRef = useRef(new Map<number, number>());
  const growthMetaRef = useRef(new Map<number, GrowthMeta>());
  const bloomTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const [ontogeny, setOntogeny] = useState<ReadonlyMap<number, number>>(
    () => new Map(),
  );
  const previews = useRef(new Map<number, string>());
  const { conn, ownSessions, specs, overrides } = options;
  const [specMap, setSpecMap] = useState<Map<number, string>>(() =>
    buildSpecMap(specs, new Map(), overrides),
  );
  const publish = useCallback(() => {
    const map = buildSpecMap(
      latest.current.specs,
      previews.current,
      latest.current.overrides,
    );
    const targets = new Map(ontogenyRef.current);
    setOntogeny(targets);
    setSpecMap(map);
    latest.current.onSpecMapChange(
      map,
      targets,
      new Map(growthMetaRef.current),
    );
  }, []);

  // A fork can reach the subscription after the final save. Remove those echoes
  // too, without sending another delete while the previous one is in flight.
  const removing = useRef(new WeakSet<Overrides[number]>());
  const clearProgress = useCallback(() => {
    const { conn, overrides } = latest.current;
    if (!conn?.reducers.deletePartOverride) return;
    const active = new Set(Array.from(streams.current, stream => stream.sid));
    for (const row of overrides) {
      if (
        row.partPath !== "__growth" ||
        row.id === undefined ||
        removing.current.has(row)
      )
        continue;
      const sid = Number(row.sessionId);
      if (!claimed.current.has(sid) || active.has(sid)) continue;
      removing.current.add(row);
      void conn.reducers
        .deletePartOverride({ overrideId: row.id })
        .catch(() => {
          removing.current.delete(row);
        });
    }
  }, []);

  const clearGrowth = useCallback((sid: number) => {
    clearTimeout(bloomTimers.current.get(sid));
    bloomTimers.current.delete(sid);
    ontogenyRef.current.delete(sid);
    growthMetaRef.current.delete(sid);
  }, []);

  const showGrowth = useCallback(
    (stream: Stream) => {
      const { sid, target, meta } = stream;
      if (sid === null) return;
      ontogenyRef.current.set(sid, target);
      growthMetaRef.current.set(sid, meta);
      if (target === 1 && !bloomTimers.current.has(sid)) {
        bloomTimers.current.set(
          sid,
          setTimeout(() => {
            clearGrowth(sid);
            publish();
          }, 4500),
        );
      }
    },
    [clearGrowth, publish],
  );

  // createSession returns no id. Each concurrent request claims one new matching row.
  const claim = useCallback(
    (stream: Stream) => {
      if (stream.sid !== null) return;
      const { ownSessions } = latest.current;
      const row = ownSessions.findLast(
        s =>
          s.prompt === stream.prompt &&
          !stream.existing.has(Number(s.id)) &&
          !claimed.current.has(Number(s.id)),
      );
      if (!row) return;
      stream.sid = Number(row.id);
      claimed.current.add(stream.sid);
      dispatch({ type: "claim", id: stream.id, sid: stream.sid });
      // A subscription can arrive after the first answers. Keep their progress.
      clearGrowth(stream.sid);
      showGrowth(stream);
      if (stream.partial) previews.current.set(stream.sid, stream.partial);
      stream.wake?.();
    },
    [clearGrowth, showGrowth],
  );

  useEffect(() => {
    for (const stream of streams.current) {
      claim(stream);
      if (
        stream.sid !== null &&
        !ownSessions.some(s => Number(s.id) === stream.sid)
      ) {
        streams.current.delete(stream);
        cancelPartial(stream);
        clearGrowth(stream.sid);
        stream.controller.abort();
        stream.wake?.();
        dispatch({ type: "cancel", id: stream.id });
      }
    }
    clearProgress();
    for (const sid of claimed.current) {
      if (!ownSessions.some(s => Number(s.id) === sid)) {
        claimed.current.delete(sid);
        clearGrowth(sid);
      }
    }
    // Keep final previews through the gap between reducer success and subscription echo.
    for (const [sid, spec] of previews.current) {
      if (
        !ownSessions.some(s => Number(s.id) === sid) ||
        specs.some(s => Number(s.sessionId) === sid && s.spec === spec)
      )
        previews.current.delete(sid);
    }
    publish();
    for (const stream of streams.current) schedulePartial(latest, stream);
  }, [
    conn,
    ownSessions,
    specs,
    overrides,
    publish,
    claim,
    clearGrowth,
    clearProgress,
  ]);

  useEffect(
    () => () => {
      for (const stream of streams.current) {
        cancelPartial(stream);
        stream.controller.abort();
        stream.wake?.();
        deleteUnmerged(latest.current, stream.sid);
      }
      streams.current.clear();
      clearProgress();
      previews.current.clear();
      claimed.current.clear();
      if (ontogenyRef.current.size) {
        for (const sid of ontogenyRef.current.keys()) clearGrowth(sid);
        const { specs, overrides, onSpecMapChange } = latest.current;
        onSpecMapChange(
          buildSpecMap(specs, previews.current, overrides),
          new Map(),
          new Map(),
        );
      }
    },
    [clearGrowth, clearProgress],
  );

  const grow = useCallback(
    (input: GrowInput) => {
      const { conn, model, ownSessions } = latest.current;
      if (!conn || !input.prompt.trim()) return;
      const id = crypto.randomUUID();
      const stream: Stream = {
        id,
        prompt: input.prompt,
        existing: new Set(ownSessions.map(s => Number(s.id))),
        sid: null,
        target: CLAIMED_ONTO,
        meta: { stage: 1, answers: [] },
        controller: new AbortController(),
      };
      streams.current.add(stream);
      dispatch({ type: "start", id, input });
      const { signal } = stream.controller;
      const waitForSid = async () => {
        if (stream.sid === null && !signal.aborted) {
          await new Promise<void>(resolve => {
            const timeout = setTimeout(() => {
              claim(stream);
              if (stream.sid !== null) publish();
              resolve();
            }, 3000);
            stream.wake = () => {
              clearTimeout(timeout);
              resolve();
            };
          });
        }
        return stream.sid;
      };
      const run = async () => {
        let created = false;
        let error =
          "Could not start this flower. Check your connection and try again.";
        try {
          const genController = new AbortController();
          signal.addEventListener("abort", () => genController.abort(), {
            once: true,
          });
          const createPromise = conn.reducers.createSession({
            prompt: input.prompt,
          });
          // Observe generation errors immediately, but never clean up before creation settles.
          const generation = generateFlower({
            ...input,
            salt: id,
            model,
            signal: genController.signal,
            onSnapshot: snapshot => {
              if (genController.signal.aborted) return;
              const { stage, answers, spec, done, asked } = snapshot;
              dispatch({ type: "progress", id, answers });
              stream.meta = { stage, answers };
              stream.partial = spec;
              stream.target = Math.max(
                stream.target,
                computeOntogenyTarget(stage, answers, done, asked),
              );
              if (stream.sid === null) claim(stream);
              else {
                showGrowth(stream);
                previews.current.set(stream.sid, spec);
              }
              publish();
              if (done) cancelPartial(stream);
              else schedulePartial(latest, stream);
            },
          }).catch(() => {
            cancelPartial(stream);
            const { stage, answers } = stream.meta;
            if (
              !signal.aborted &&
              stage === 2 &&
              answers.length >= 12 &&
              stream.partial?.trim()
            )
              return { spec: stream.partial, answers };
            return null;
          });
          await createPromise.catch((cause: unknown) => {
            genController.abort();
            throw cause;
          });
          created = true;
          if (signal.aborted) return;
          error =
            "Could not finish growing this flower. Try again or choose another model.";
          const result = await generation;
          if (!result) throw new Error(error);
          error = "Could not save this flower to the garden. Please try again.";
          const sid = await waitForSid();
          if (signal.aborted) return;
          if (sid === null) throw new Error(error);
          cancelPartial(stream);
          stream.partial = undefined;
          const current = latest.current.conn;
          if (!current) throw new Error(error);
          await current.reducers.updateFlowerSpec({
            sessionId: BigInt(sid),
            spec: result.spec,
          });
          if (signal.aborted) return;
          if (stream.target !== 1) {
            stream.target = 1;
            showGrowth(stream);
            publish();
          }
          const name = parseSpec(result.spec)?.name;
          dispatch({
            type: "done",
            id,
            sid,
            name: typeof name === "string" ? name : input.prompt,
            answers: result.answers,
          });
        } catch {
          if (signal.aborted) return;
          dispatch({ type: "failed", id, error });
          stream.partial = undefined;
          const sid = !created || stream.wake ? stream.sid : await waitForSid();
          if (sid !== null && !signal.aborted) {
            clearGrowth(sid);
            previews.current.delete(sid);
            publish();
            if (created) deleteUnmerged(latest.current, sid);
          }
        } finally {
          cancelPartial(stream);
          streams.current.delete(stream);
          clearProgress();
        }
      };
      void run();
    },
    [publish, claim, clearGrowth, showGrowth, clearProgress],
  );
  const dismissGrowth = useCallback(
    (id: string) => dispatch({ type: "dismiss", id }),
    [],
  );
  return {
    growths,
    activeCount: growths.filter(g => g.state === "growing").length,
    grow,
    dismissGrowth,
    specMap,
    ontogeny,
  };
}
