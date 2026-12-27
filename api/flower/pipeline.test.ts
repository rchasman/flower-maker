import { describe, expect, mock, test } from "bun:test";
import { parse as parseYaml } from "yaml";
import { TEMPLATES } from "../../client/src/data/templates.ts";
import {
  jevSource,
  type AnswerSource,
  type PartialAnswers,
} from "./answering.ts";
import { FAMILIES } from "./families.ts";
import { stageTwoQuestions } from "./questions.ts";
import { generateFlower, type Snapshot } from "./pipeline.ts";
import { FlowerSpecSchema } from "./specSchema.ts";
import {
  fakeEvaluationModel,
  rejection,
  stagedSource,
} from "./test-helpers.ts";

const answerIds = (snapshot: Snapshot) => snapshot.answers.map(a => a.id);
const valueOf = (snapshot: Snapshot, id: string) =>
  snapshot.answers.find(a => a.id === id)?.value;
const parsedSpec = (snapshot: Snapshot | undefined) => {
  if (snapshot === undefined) throw new Error("expected a snapshot");
  return FlowerSpecSchema.parse(parseYaml(snapshot.spec));
};
const signal = new AbortController().signal;

describe("generateFlower with a one shot source", () => {
  const run = (
    overrides: Record<string, string | number>,
    templateName?: string,
  ) =>
    Array.fromAsync(
      generateFlower({
        source: jevSource(fakeEvaluationModel(overrides)),
        oneShot: true,
        prompt: "a frosty iris",
        templateName,
        templates: TEMPLATES,
        signal,
      }),
    );

  test("yields stage one, then stage two done, with cumulative answers", async () => {
    const snapshots = await run({
      family: "Iridaceae",
      template: "none",
      strangeness: "stylized",
      mood: "Frost",
      outer_base_color: "sky",
    });
    expect(snapshots.map(s => [s.stage, s.done])).toEqual([
      [1, false],
      [2, true],
    ]);
    const [one, two] = snapshots;
    if (one === undefined || two === undefined) {
      throw new Error("expected two snapshots");
    }
    expect(one.answers).toEqual([
      { id: "family", value: "Iridaceae" },
      { id: "template", value: "none" },
      { id: "strangeness", value: "stylized" },
      { id: "mood", value: "Frost" },
    ]);
    expect(answerIds(two).slice(0, 4)).toEqual(answerIds(one));
    expect(two.answers.length).toBeGreaterThan(one.answers.length);
    expect(valueOf(two, "outer_base_color")).toBe("sky");
    snapshots.map(snapshot => {
      const spec = parsedSpec(snapshot);
      expect(spec.taxonomy.family).toBe("Iridaceae");
      expect(spec.name.startsWith("Frost ")).toBe(true);
    });
  });

  test("a requested template fixes the family and names the flower", async () => {
    const snapshots = await run({ mood: "Garden" }, "Tulip");
    const spec = parsedSpec(snapshots[1]);
    expect(spec.taxonomy.family).toBe("Liliaceae");
    expect(spec.name).toBe("Garden Tulip");
    expect(spec.species).toBe("Tulipa gesneriana");
    expect(snapshots[0] && valueOf(snapshots[0], "template")).toBe("Tulip");
  });

  test("the model's template only counts when it matches its family", async () => {
    const agree = await run({
      family: "Rosaceae",
      template: "Rose",
      mood: "Garden",
    });
    expect(parsedSpec(agree[1]).name).toBe("Garden Rose");
    const disagree = await run({
      family: "Iridaceae",
      template: "Rose",
      mood: "Garden",
    });
    const spec = parsedSpec(disagree[1]);
    expect(spec.taxonomy.family).toBe("Iridaceae");
    expect(spec.name).not.toBe("Garden Rose");
    expect(disagree[0] && valueOf(disagree[0], "template")).toBe("none");
  });

  test("an unknown template is an error before any snapshot", async () => {
    const failure = await rejection(run({}, "Nonesuch"));
    expect(String(failure)).toBe("Error: Unknown template: Nonesuch");
  });

  test("the same prompt gives the same spec", async () => {
    const [a, b] = await Promise.all([run({}), run({})]);
    expect(a[1]?.spec).toBeString();
    expect(a[1]?.spec).toBe(b[1]?.spec ?? "");
  });
});

describe("speculative template generation", () => {
  const input = {
    prompt: "iris",
    templateName: "Iris",
    templates: TEMPLATES,
    signal,
    speculative: true,
  };

  test("shows the template immediately and overlaps both calls without re-asking for a mood change", async () => {
    const secondStarted = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const calls = mock((_ids: string[]) => {});
    const source: AnswerSource = async function* (
      questions,
    ): AsyncGenerator<PartialAnswers> {
      calls(Object.keys(questions));
      if ("mood" in questions) {
        await secondStarted.promise;
        yield { strangeness: "faithful", mood: "Frost" };
        return;
      }
      secondStarted.resolve();
      await release.promise;
      yield { stem_height: "tall" };
    };
    const stream = generateFlower({ ...input, source })[Symbol.asyncIterator]();
    const provisional = await stream.next();
    if (provisional.done) throw new Error("missing provisional");
    expect(provisional.value.stage).toBe(1);
    expect(parsedSpec(provisional.value).taxonomy.family).toBe("Iridaceae");
    const update = await stream.next();
    if (update.done) throw new Error("missing update");
    expect(update.value.stage).toBe(1);
    expect(valueOf(update.value, "mood")).toBe("Frost");
    release.resolve();
    const final = await stream.next();
    if (final.done) throw new Error("missing result");
    expect(final.value.done).toBe(true);
    expect(final.value.asked).toEqual(calls.mock.calls[1]?.[0]);
    expect(valueOf(final.value, "stem_height")).toBe("tall");
    expect((await stream.next()).done).toBe(true);
    expect(calls).toHaveBeenCalledTimes(2);
  });

  test("reuses unchanged answers and asks only changed or new questions for a stranger iris", async () => {
    const iris = TEMPLATES.find(t => t.name === "Iris");
    const real = stageTwoQuestions(FAMILIES.Iridaceae, "invented", iris);
    const provisional = stageTwoQuestions(FAMILIES.Iridaceae, "faithful", iris);
    const calls = mock((_ids: string[]) => {});
    const source: AnswerSource = async function* (
      questions,
    ): AsyncGenerator<PartialAnswers> {
      calls(Object.keys(questions));
      if ("mood" in questions) yield { strangeness: "invented" };
      else if ("stem_height" in questions)
        yield { stem_height: "tall", outer_base_color: "sky" };
      else yield { outer_base_color: "rose", serration: "Entire" };
    };
    const snapshots = await Array.fromAsync(
      generateFlower({ ...input, source }),
    );
    expect(calls).toHaveBeenCalledTimes(3);
    expect(calls.mock.calls[2]?.[0]).toEqual(
      Object.keys(real).filter(
        id => JSON.stringify(real[id]) !== JSON.stringify(provisional[id]),
      ),
    );
    const last = snapshots.at(-1);
    if (!last) throw new Error("missing result");
    expect(last.asked).toEqual(Object.keys(real));
    expect(last.done).toBe(true);
    expect(valueOf(last, "stem_height")).toBe("tall");
    expect(valueOf(last, "outer_base_color")).toBe("rose");
    expect(valueOf(last, "serration")).toBe("Entire");
  });
});

describe("generateFlower with a streaming source", () => {
  test("delivers the first partial before the blocked second answer", async () => {
    const release = Promise.withResolvers<void>();
    const source: AnswerSource = async function* (
      questions,
    ): AsyncGenerator<PartialAnswers> {
      if ("mood" in questions) {
        yield { family: "Iridaceae" };
        return;
      }
      yield { stem_height: "tall" };
      await release.promise;
      yield { pose: "open" };
    };
    const stream = generateFlower({
      source,
      prompt: "iris",
      templates: TEMPLATES,
      signal,
    })[Symbol.asyncIterator]();
    await stream.next();
    const partial = await stream.next();
    if (partial.done) throw new Error("missing partial");
    expect(partial.value.done).toBe(false);
    expect(valueOf(partial.value, "stem_height")).toBe("tall");
    expect(partial.value.asked).toEqual(
      Object.keys(stageTwoQuestions(FAMILIES.Iridaceae, "faithful")),
    );
    release.resolve();
    const second = await stream.next();
    if (second.done) throw new Error("missing second partial");
    expect(valueOf(second.value, "pose")).toBe("open");
    await stream.return?.();
  });

  test("streams each partial and closes with the last snapshot marked done", async () => {
    const source = stagedSource(
      [{ family: "Asteraceae" }, { strangeness: "faithful", mood: "Solar" }],
      [
        { pose: "open" },
        { pose: "cupped", has_thorns: true },
        { stem_height: "tall" },
      ],
    );
    const snapshots = await Array.fromAsync(
      generateFlower({
        source,
        prompt: "a sunny daisy",
        templates: TEMPLATES,
        signal,
      }),
    );
    expect(snapshots.map(s => [s.stage, s.done])).toEqual([
      [1, false],
      [2, false],
      [2, false],
      [2, false],
      [2, true],
    ]);
    const partial = snapshots.at(-2);
    if (!partial) throw new Error("missing partial");
    expect(snapshots.at(-1)).toEqual({ ...partial, done: true });
    const last = snapshots.at(-1);
    if (last === undefined) throw new Error("no snapshots");
    expect(answerIds(last)).toEqual([
      "family",
      "template",
      "strangeness",
      "mood",
      "pose",
      "has_thorns",
      "stem_height",
    ]);
    expect(valueOf(last, "pose")).toBe("cupped");
    snapshots.map(snapshot =>
      expect(parsedSpec(snapshot).taxonomy.family).toBe("Asteraceae"),
    );
    expect(parsedSpec(last).structure.stem.height).toBeGreaterThan(
      parsedSpec(snapshots[0]).structure.stem.height,
    );
  });

  test("a partial that changes no answer yields no snapshot", async () => {
    const source = stagedSource(
      [{ family: "Rosaceae" }, { family: "Rosaceae" }],
      [
        {},
        { pose: "open" },
        { pose: "open" },
        { pose: "open", has_thorns: true },
        { has_thorns: true },
        { pose: "cupped" },
        { pose: "cupped", has_thorns: true },
      ],
    );
    const snapshots = await Array.fromAsync(
      generateFlower({
        source,
        prompt: "a rose",
        templates: TEMPLATES,
        signal,
      }),
    );
    expect(snapshots.map(s => [s.stage, s.done])).toEqual([
      [1, false],
      [2, false],
      [2, false],
      [2, false],
      [2, true],
    ]);
    const stageTwo = snapshots
      .slice(1, -1)
      .map(s =>
        s.answers.filter(a => a.id === "pose" || a.id === "has_thorns"),
      );
    expect(stageTwo).toEqual([
      [{ id: "pose", value: "open" }],
      [
        { id: "pose", value: "open" },
        { id: "has_thorns", value: true },
      ],
      [
        { id: "pose", value: "cupped" },
        { id: "has_thorns", value: true },
      ],
    ]);
  });

  test("a source that answers nothing still renders the family archetype", async () => {
    const snapshots = await Array.fromAsync(
      generateFlower({
        source: stagedSource([], []),
        prompt: "",
        templates: TEMPLATES,
        signal,
      }),
    );
    expect(snapshots.map(s => s.done)).toEqual([false, true]);
    expect(parsedSpec(snapshots[1]).taxonomy.family).toBe("Invented");
  });

  test("the signal reaches the source for both stages", async () => {
    const controller = new AbortController();
    const seen = mock((_signal: AbortSignal) => {});
    const source: AnswerSource = async function* (_questions, _state, s) {
      seen(s);
      yield* [];
    };
    await Array.fromAsync(
      generateFlower({
        source,
        prompt: "",
        templates: TEMPLATES,
        signal: controller.signal,
      }),
    );
    expect(seen.mock.calls).toEqual([[controller.signal], [controller.signal]]);
  });

  test("distinct salts vary the assembled spec for repeated identical prompts", async () => {
    const run = (salt: string) =>
      Array.fromAsync(
        generateFlower({
          source: stagedSource([{ family: "Rosaceae" }], [{ pose: "cupped" }]),
          prompt: "Rose",
          templateName: "Rose",
          salt,
          templates: TEMPLATES,
          signal,
        }),
      );
    const a = (await run("copy-1")).at(-1);
    const b = (await run("copy-2")).at(-1);
    expect(a?.spec).toBeDefined();
    expect(b?.spec).toBeDefined();
    expect(a?.spec).not.toBe(b?.spec);
  });
});
