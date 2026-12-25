import type { Answer } from "./generateFlower.ts";

export type GrowthState = "growing" | "done" | "failed";

export type Growth = {
  id: string;
  prompt: string;
  templateName?: string;
  sid: number | null;
  answers: readonly Answer[];
  state: GrowthState;
  name: string | null;
  error: string | null;
};

export type GrowInput = {
  prompt: string;
  templateName?: string;
};
