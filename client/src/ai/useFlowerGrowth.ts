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
import { generateFlower, type Answer } from "./generateFlower.ts";
import { CLAIMED_ONTO, computeOntogenyTarget } from "./ontogenyTarget.ts";
import type { Growth, GrowInput } from "./growthTypes.ts";

type Specs = readonly Pick<FlowerSpec, "sessionId" | "spec">[];
type Overrides = readonly Pick<
  FlowerPartOverride,
  "sessionId" | "partPath" | "overrideJson"
>[];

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
  >;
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
  ) => void;
}

interface Stream {
  id: string;
  prompt: string;
  existing: Set<number>;
  sid: number | null;
  target: number;
  partial?: string;
  lastSent?: string;
  wake?: () => void;
  controller: AbortController;
}

function sendPartial(conn: GrowthConnection | null, stream: Stream) {
  const { sid, partial } = stream;
  // Only the authoritative save writes the final snapshot.
  if (
    stream.target === 1 ||
    !conn ||
    sid === null ||
    !partial ||
    partial === stream.lastSent
  )
    return;
  stream.lastSent = partial;
  // A later snapshot or the authoritative final write can recover a missed preview.
  void conn.reducers
    .updateFlowerSpec({ sessionId: BigInt(sid), spec: partial })
    .catch(() => {
      if (stream.lastSent === partial) stream.lastSent = undefined;
    });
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
    latest.current.onSpecMapChange(map, targets);
  }, []);

  // createSession returns no id. Each concurrent request claims one new matching row.
  const claim = useCallback((stream: Stream) => {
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
    if (stream.target < 1) ontogenyRef.current.set(stream.sid, stream.target);
    if (stream.partial) previews.current.set(stream.sid, stream.partial);
    stream.wake?.();
  }, []);

  useEffect(() => {
    for (const stream of streams.current) {
      claim(stream);
      if (
        stream.sid !== null &&
        !ownSessions.some(s => Number(s.id) === stream.sid)
      ) {
        streams.current.delete(stream);
        ontogenyRef.current.delete(stream.sid);
        stream.controller.abort();
        stream.wake?.();
        dispatch({ type: "cancel", id: stream.id });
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
    // A late claim must publish its mask before a spec insert can place a body.
    for (const stream of streams.current) sendPartial(conn, stream);
  }, [conn, ownSessions, specs, overrides, publish, claim]);

  useEffect(
    () => () => {
      for (const stream of streams.current) {
        stream.controller.abort();
        stream.wake?.();
        deleteUnmerged(latest.current, stream.sid);
      }
      streams.current.clear();
      previews.current.clear();
      claimed.current.clear();
      if (ontogenyRef.current.size) {
        ontogenyRef.current.clear();
        const { specs, overrides, onSpecMapChange } = latest.current;
        onSpecMapChange(
          buildSpecMap(specs, previews.current, overrides),
          new Map(),
        );
      }
    },
    [],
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
          await conn.reducers.createSession({ prompt: input.prompt });
          created = true;
          if (signal.aborted) return;
          error =
            "Could not finish growing this flower. Try again or choose another model.";
          const result = await generateFlower({
            ...input,
            salt: id,
            model,
            signal,
            onSnapshot: snapshot => {
              if (signal.aborted) return;
              dispatch({ type: "progress", id, answers: snapshot.answers });
              claim(stream);
              stream.partial = snapshot.spec;
              stream.target = Math.max(
                stream.target,
                computeOntogenyTarget(
                  snapshot.stage,
                  snapshot.answers,
                  snapshot.done,
                ),
              );
              if (stream.sid !== null) {
                if (snapshot.done) ontogenyRef.current.delete(stream.sid);
                else ontogenyRef.current.set(stream.sid, stream.target);
                previews.current.set(stream.sid, snapshot.spec);
              }
              publish();
              sendPartial(latest.current.conn, stream);
            },
          });
          error = "Could not save this flower to the garden. Please try again.";
          const sid = await waitForSid();
          if (signal.aborted) return;
          if (sid === null) throw new Error(error);
          stream.partial = undefined;
          const current = latest.current.conn;
          if (!current) throw new Error(error);
          await current.reducers.updateFlowerSpec({
            sessionId: BigInt(sid),
            spec: result.spec,
          });
          if (signal.aborted) return;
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
            ontogenyRef.current.delete(sid);
            previews.current.delete(sid);
            publish();
            if (created) deleteUnmerged(latest.current, sid);
          }
        } finally {
          streams.current.delete(stream);
        }
      };
      void run();
    },
    [publish, claim],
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
