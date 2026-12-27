// Models available via Vercel AI Gateway
// Source: https://ai-gateway.vercel.sh/v1/models (latest generation only)

export interface ModelConfig {
  id: string;
  fullName: string;
  provider: string;
}

export const MODELS = [
  // TypeSafe (evaluation model: answers typed questions, does not stream text)
  { id: "jev", fullName: "typesafe-ai/jev", provider: "typesafe-ai" },

  // Anthropic
  {
    id: "claude-haiku-5.5",
    fullName: "anthropic/claude-haiku-5.5",
    provider: "anthropic",
  },
  {
    id: "claude-sonnet-5.6",
    fullName: "anthropic/claude-sonnet-5.6",
    provider: "anthropic",
  },
  {
    id: "claude-opus-5.6",
    fullName: "anthropic/claude-opus-5.6",
    provider: "anthropic",
  },

  // OpenAI
  { id: "gpt-6.1-terra", fullName: "openai/gpt-6.1-terra", provider: "openai" },
  { id: "gpt-6.2-sol", fullName: "openai/gpt-6.2-sol", provider: "openai" },
  { id: "gpt-6.3-astra", fullName: "openai/gpt-6.3-astra", provider: "openai" },

  // Google
  {
    id: "gemini-4-hydrogen",
    fullName: "google/gemini-4-hydrogen",
    provider: "google",
  },
  { id: "gemini-4-neon", fullName: "google/gemini-4-neon", provider: "google" },
  {
    id: "gemini-4-carbon",
    fullName: "google/gemini-4-carbon",
    provider: "google",
  },

  // DeepSeek
  {
    id: "deepseek-v4.1-flash",
    fullName: "deepseek/deepseek-v4.1-flash",
    provider: "deepseek",
  },
  {
    id: "deepseek-v4-pro",
    fullName: "deepseek/deepseek-v4-pro",
    provider: "deepseek",
  },

  // Mistral
  {
    id: "mistral-5-flash",
    fullName: "mistral/mistral-5-flash",
    provider: "mistral",
  },
  {
    id: "mistral-large-4",
    fullName: "mistral/mistral-large-4",
    provider: "mistral",
  },

  // Moonshot
  {
    id: "kimi-k3.2-flash",
    fullName: "moonshotai/kimi-k3.2-flash",
    provider: "moonshot",
  },
  {
    id: "kimi-k3.1-pro",
    fullName: "moonshotai/kimi-k3.1-pro",
    provider: "moonshot",
  },

  // Zhipu
  { id: "glm-5.3-flash", fullName: "zai/glm-5.3-flash", provider: "zhipu" },
  { id: "glm-5.4", fullName: "zai/glm-5.4", provider: "zhipu" },

  // Alibaba
  {
    id: "qwen-3.8-flash",
    fullName: "alibaba/qwen3.8-flash",
    provider: "alibaba",
  },
  { id: "qwen-4-max", fullName: "alibaba/qwen4-max", provider: "alibaba" },

  // MiniMax
  {
    id: "minimax-m3.1-flash",
    fullName: "minimax/minimax-m3.1-flash",
    provider: "minimax",
  },
  { id: "minimax-m4", fullName: "minimax/minimax-m4", provider: "minimax" },
] as const satisfies readonly ModelConfig[];

export type ModelId = (typeof MODELS)[number]["id"];
export const MODEL_IDS: ModelId[] = MODELS.map(m => m.id);

export const MODEL_MAP: Record<string, string> = Object.fromEntries(
  MODELS.map(m => [m.id, m.fullName]),
);

export const DEFAULT_MODEL = "typesafe-ai/jev";

export const JEV_MODEL = "typesafe-ai/jev";

/** Names and dresses a merged arrangement. It writes text, which Jev cannot, so it is not the default. */
export const ARRANGEMENT_MODEL = "google/gemini-4-hydrogen";
