import { describe, expect, mock, test } from "bun:test";
import { parse as parseYaml } from "yaml";
import { jevSource, type AnswerSource } from "./answering.ts";
import { handleGenerateWith } from "./generate.ts";
import { FlowerSpecSchema } from "./specSchema.ts";
import { fakeEvaluationModel, stagedSource } from "./test-helpers.ts";

const post = (body: unknown) =>
  new Request("http://localhost/flower/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const lines = async (response: Response): Promise<unknown[]> =>
  (await response.text())
    .split("\n")
    .filter(line => line.length > 0)
    .map(line => JSON.parse(line));

type SnapshotLine = { stage: number; done: boolean; spec: string };

const isSnapshot = (value: unknown): value is SnapshotLine =>
  typeof value === "object" && value !== null && "spec" in value;

describe("handleGenerateWith", () => {
  test("streams NDJSON snapshots and hands the model id to the chooser", async () => {
    const sourceFor = mock((_modelId: string) =>
      jevSource(fakeEvaluationModel({ family: "Rosaceae", mood: "Velvet" })),
    );
    const response = await handleGenerateWith(sourceFor)(
      post({ prompt: "a velvet rose", model: "typesafe-ai/jev" }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "application/x-ndjson; charset=utf-8",
    );
    expect(sourceFor.mock.calls).toEqual([["typesafe-ai/jev"]]);
    const parsed = await lines(response);
    expect(parsed).toHaveLength(2);
    const snapshots = parsed.filter(isSnapshot);
    expect(snapshots.map(s => [s.stage, s.done])).toEqual([
      [1, false],
      [2, true],
    ]);
    snapshots.map(s => {
      const spec = FlowerSpecSchema.parse(parseYaml(s.spec));
      expect(spec.taxonomy.family).toBe("Rosaceae");
      expect(spec.name.startsWith("Velvet ")).toBe(true);
    });
  });

  test("only Jev template clicks send provisional lineage before the resolved mood", async () => {
    const handler = handleGenerateWith(() =>
      stagedSource([{ mood: "Frost" }], [{ stem_height: "tall" }]),
    );
    const run = async (model: string) =>
      (
        await lines(
          await handler(post({ prompt: "iris", template_name: "Iris", model })),
        )
      ).filter(isSnapshot);
    const jev = await run("typesafe-ai/jev");
    expect(jev.map(s => [s.stage, s.done])).toEqual([
      [1, false],
      [1, false],
      [2, true],
    ]);
    expect(jev[0]?.spec).not.toBe(jev[1]?.spec);
    expect(jev[2]).toMatchObject({
      asked: expect.arrayContaining(["stem_height"]),
    });
    expect((await run("text")).map(s => [s.stage, s.done])).toEqual([
      [1, false],
      [2, false],
      [2, true],
    ]);
  });

  test("the default model is used when the body names none", async () => {
    const sourceFor = mock((_modelId: string) => stagedSource([], []));
    await handleGenerateWith(sourceFor)(post({ prompt: "anything" }));
    expect(sourceFor.mock.calls).toEqual([["typesafe-ai/jev"]]);
  });

  test("a failure after the first line is written as an error line", async () => {
    const source: AnswerSource = async function* (questions) {
      if ("mood" in questions) {
        yield { family: "Liliaceae", strangeness: "faithful", mood: "Dawn" };
        return;
      }
      throw new Error("model went away");
    };
    const response = await handleGenerateWith(() => source)(
      post({ prompt: "a lily" }),
    );
    expect(response.status).toBe(200);
    const parsed = await lines(response);
    expect(parsed).toHaveLength(2);
    expect(isSnapshot(parsed[0])).toBe(true);
    expect(parsed[1]).toEqual({ error: "model went away" });
  });

  test("cancelling the response aborts the signal the source holds", async () => {
    const seen = mock((_signal: AbortSignal) => {});
    const aborted = () => seen.mock.calls.map(([signal]) => signal.aborted);
    const source: AnswerSource = async function* (questions, _state, signal) {
      seen(signal);
      if ("mood" in questions) {
        yield { family: "Liliaceae", strangeness: "faithful", mood: "Dawn" };
        return;
      }
      await new Promise<void>(resolve =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    };
    const response = await handleGenerateWith(() => source)(
      post({ prompt: "a lily" }),
    );
    const reader = response.body?.getReader();
    if (reader === undefined) throw new Error("no body");
    const head = await reader.read();
    expect(head.done).toBe(false);
    expect(aborted()).toEqual([false, false]);
    await reader.cancel();
    expect(aborted()).toEqual([true, true]);
  });

  test("a failure before the first line is a 502", async () => {
    const source: AnswerSource = () => {
      throw new Error("no model");
    };
    const response = await handleGenerateWith(() => source)(
      post({ prompt: "a lily" }),
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "no model" });
  });

  test("an invalid body is a 502", async () => {
    const handler = handleGenerateWith(() => stagedSource([], []));
    expect((await handler(post({ model: "x" }))).status).toBe(502);
    expect((await handler(post("not json"))).status).toBe(502);
  });

  test("an unknown template is a 502", async () => {
    const handler = handleGenerateWith(() => stagedSource([], []));
    const response = await handler(
      post({ prompt: "x", template_name: "Nonesuch" }),
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: "Unknown template: Nonesuch",
    });
  });
});
