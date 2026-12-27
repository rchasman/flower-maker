// Runs the two question stages against one answer source and turns every
// answer set into a complete spec snapshot, so the canvas can update as the
// answers land.
import { stringify as toYaml } from "yaml";
import {
  FLOWER_FAMILIES,
  isVariant,
} from "../../client/src/data/flower-enums.ts";
import type { TemplateInfo } from "../../client/src/data/templates.ts";
import type { AnswerSource, PartialAnswers } from "./answering.ts";
import {
  MOOD_WORDS,
  NONE,
  assembleSpec,
  type StageOneAnswers,
} from "./assemble.ts";
import { FAMILIES, STRANGENESS } from "./families.ts";
import { first } from "./lists.ts";
import {
  stageOneQuestions,
  stageTwoQuestions,
  type Questions,
} from "./questions.ts";
import { seedFromPrompt } from "./seed.ts";

export type Answer = { id: string; value: string | boolean };

export type Snapshot = {
  stage: 1 | 2;
  answers: Answer[];
  asked?: string[];
  spec: string;
  done: boolean;
};

export type GenerateInput = {
  source: AnswerSource;
  oneShot?: boolean;
  speculative?: boolean;
  prompt: string;
  templateName?: string;
  salt?: string;
  templates: readonly TemplateInfo[];
  /** Aborting it stops the model calls in flight. */
  signal: AbortSignal;
};

const addsNothing = (merged: PartialAnswers, partial: PartialAnswers) =>
  Object.entries(partial).every(([id, value]) => merged[id] === value);

// Later partials win per id; an id keeps the position of its first arrival.
// A partial that changes no answer yields nothing, so a token streaming
// model does not produce one snapshot per token.
async function* accumulate(
  partials: AsyncIterator<PartialAnswers>,
  merged: PartialAnswers = {},
): AsyncGenerator<PartialAnswers, PartialAnswers> {
  const next = await partials.next();
  if (next.done) return merged;
  if (addsNothing(merged, next.value)) {
    return yield* accumulate(partials, merged);
  }
  const answers = { ...merged, ...next.value };
  yield answers;
  return yield* accumulate(partials, answers);
}

const answersOf = (
  source: AnswerSource,
  questions: Questions,
  request: string,
  signal: AbortSignal,
): AsyncGenerator<PartialAnswers, PartialAnswers> =>
  accumulate(source(questions, { request }, signal)[Symbol.asyncIterator]());

async function finalAnswers(
  merged: AsyncGenerator<PartialAnswers, PartialAnswers>,
): Promise<PartialAnswers> {
  const next = await merged.next();
  return next.done ? next.value : finalAnswers(merged);
}

type SnapshotOf = (answers: PartialAnswers, done: boolean) => Snapshot;

// A stream only confirms completion after the last visible partial.
async function* stageTwoSnapshots(
  merged: AsyncGenerator<PartialAnswers, PartialAnswers>,
  snapshot: SnapshotOf,
): AsyncGenerator<Snapshot> {
  let last: Snapshot | undefined;
  for await (const answers of merged) {
    last = snapshot(answers, false);
    yield last;
  }
  yield last ? { ...last, done: true } : snapshot({}, true);
}

const toList = (answers: PartialAnswers): Answer[] =>
  Object.entries(answers).map(([id, value]) => ({ id, value }));

function requestedTemplate(
  templates: readonly TemplateInfo[],
  templateName: string | undefined,
): TemplateInfo | undefined {
  if (templateName === undefined) return undefined;
  const template = templates.find(t => t.name === templateName);
  if (template === undefined) {
    throw new Error(`Unknown template: ${templateName}`);
  }
  return template;
}

type Lineage = {
  stageOne: StageOneAnswers;
  template: TemplateInfo | undefined;
};

// A template the model picks only counts when it agrees with the family it
// picked, so the skeleton always comes from the family answer.
function resolveLineage(
  answers: PartialAnswers,
  templates: readonly TemplateInfo[],
  requested: TemplateInfo | undefined,
): Lineage {
  const answeredFamily = answers.family;
  const family =
    requested?.family ??
    (isVariant(FLOWER_FAMILIES, answeredFamily) ? answeredFamily : "Invented");
  const answered = templates.find(t => t.name === answers.template);
  const template =
    requested ?? (answered?.family === family ? answered : undefined);
  const strangeness = answers.strangeness;
  const mood = answers.mood;
  return {
    template,
    stageOne: {
      family,
      template: template?.name ?? NONE,
      strangeness: isVariant(STRANGENESS, strangeness)
        ? strangeness
        : first(STRANGENESS, "STRANGENESS"),
      mood: isVariant(MOOD_WORDS, mood)
        ? mood
        : first(MOOD_WORDS, "MOOD_WORDS"),
    },
  };
}

const stageOneList = (stageOne: StageOneAnswers): Answer[] =>
  toList({
    family: stageOne.family,
    template: stageOne.template,
    strangeness: stageOne.strangeness,
    mood: stageOne.mood,
  });

function questionsFor({ stageOne, template }: Lineage): Questions {
  return stageTwoQuestions(
    FAMILIES[stageOne.family],
    stageOne.strangeness,
    template,
  );
}

// Observe failures immediately, even if stage one is pending or the reader cancels.
async function speculate(
  questions: Questions,
  ask: (questions: Questions) => Promise<PartialAnswers>,
) {
  try {
    return { answers: await ask(questions) };
  } catch (error) {
    return { error };
  }
}

export async function* generateFlower(
  input: GenerateInput,
): AsyncIterable<Snapshot> {
  const { source, prompt, salt, templates, signal } = input;
  const requested = requestedTemplate(templates, input.templateName);
  const seed = seedFromPrompt(salt ? `${prompt}#${salt}` : prompt);
  const ask = (questions: Questions) =>
    finalAnswers(answersOf(source, questions, prompt, signal));
  const snapshot = (
    { stageOne, template }: Lineage,
    answers: PartialAnswers = {},
    done = false,
    asked?: string[],
  ): Snapshot => ({
    stage: asked === undefined ? 1 : 2,
    asked,
    answers: [...stageOneList(stageOne), ...toList(answers)],
    spec: toYaml(
      assembleSpec({
        profile: FAMILIES[stageOne.family],
        strangeness: stageOne.strangeness,
        answers,
        stageOne,
        seed,
        template,
        prompt,
      }),
    ),
    done,
  });

  const provisional =
    input.speculative && requested
      ? resolveLineage({}, templates, requested)
      : undefined;
  if (provisional) yield snapshot(provisional);

  const stageOnePromise = ask(stageOneQuestions(templates, requested));
  const initial = provisional && questionsFor(provisional);
  const pending = initial && speculate(initial, ask);
  const lineage = resolveLineage(await stageOnePromise, templates, requested);
  const { stageOne } = lineage;
  const sameStrangeness =
    provisional?.stageOne.strangeness === stageOne.strangeness;
  if (!sameStrangeness || provisional?.stageOne.mood !== stageOne.mood)
    yield snapshot(lineage);

  const questions =
    initial && sameStrangeness ? initial : questionsFor(lineage);
  const asked = Object.keys(questions);
  const stageTwo: SnapshotOf = (answers, done) =>
    snapshot(lineage, answers, done, asked);
  if (initial && pending) {
    const result = await pending;
    if ("error" in result) throw result.error;
    if (sameStrangeness) {
      yield stageTwo(result.answers, true);
      return;
    }
    const changed = Object.fromEntries(
      Object.entries(questions).filter(
        ([id, question]) =>
          JSON.stringify(initial[id]) !== JSON.stringify(question),
      ),
    );
    const kept = Object.fromEntries(
      Object.entries(result.answers).filter(
        ([id]) => Object.hasOwn(questions, id) && !Object.hasOwn(changed, id),
      ),
    );
    const extra = Object.keys(changed).length ? await ask(changed) : {};
    yield stageTwo({ ...kept, ...extra }, true);
    return;
  }
  const merged = answersOf(source, questions, prompt, signal);
  if (input.oneShot) {
    yield stageTwo(await finalAnswers(merged), true);
    return;
  }
  yield* stageTwoSnapshots(merged, stageTwo);
}
