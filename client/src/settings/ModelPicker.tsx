import { groupBy } from "../lib/utils.ts";

export interface ModelConfig {
  id: string;
  fullName: string;
  provider: string;
}

// Mirrored from api/config/models.ts, kept client-side to avoid cross-workspace import
const MODELS: ModelConfig[] = [
  { id: "jev", fullName: "typesafe-ai/jev", provider: "typesafe-ai" },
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
    id: "claude-opus-5.5",
    fullName: "anthropic/claude-opus-5.5",
    provider: "anthropic",
  },
  { id: "gpt-oss-20b", fullName: "openai/gpt-oss-20b", provider: "openai" },
  { id: "gpt-5.4-nano", fullName: "openai/gpt-5.4-nano", provider: "openai" },
  { id: "gpt-5.4-mini", fullName: "openai/gpt-5.4-mini", provider: "openai" },
  { id: "gpt-6.2-sol", fullName: "openai/gpt-6.2-sol", provider: "openai" },
  { id: "gpt-6.3-astra", fullName: "openai/gpt-6.3-astra", provider: "openai" },
  {
    id: "gemini-3.5-flash-lite",
    fullName: "google/gemini-3.5-flash-lite",
    provider: "google",
  },
  {
    id: "gemini-3.8-flash",
    fullName: "google/gemini-3.8-flash",
    provider: "google",
  },
  {
    id: "gemini-4-hydrogen",
    fullName: "google/gemini-4-hydrogen",
    provider: "google",
  },
  {
    id: "gemini-4-neon",
    fullName: "google/gemini-4-neon",
    provider: "google",
  },
  {
    id: "gemini-4-carbon",
    fullName: "google/gemini-4-carbon",
    provider: "google",
  },
  {
    id: "deepseek-v4.1-flash-fast",
    fullName: "deepseek/deepseek-v4.1-flash-fast",
    provider: "deepseek",
  },
  {
    id: "deepseek-v4-pro",
    fullName: "deepseek/deepseek-v4-pro",
    provider: "deepseek",
  },
  {
    id: "mistral-5-nano",
    fullName: "mistral/mistral-5-nano",
    provider: "mistral",
  },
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
  {
    id: "kimi-k3.2-flash",
    fullName: "moonshotai/kimi-k3.2-flash",
    provider: "moonshot",
  },
  {
    id: "kimi-k3.1-pro-highspeed",
    fullName: "moonshotai/kimi-k3.1-pro-highspeed",
    provider: "moonshot",
  },
  {
    id: "glm-5.3-flashx",
    fullName: "zai/glm-5.3-flashx",
    provider: "zhipu",
  },
  {
    id: "glm-5.3-flash",
    fullName: "zai/glm-5.3-flash",
    provider: "zhipu",
  },
  { id: "glm-5.4", fullName: "zai/glm-5.4", provider: "zhipu" },
  {
    id: "qwen-3.8-flash",
    fullName: "alibaba/qwen3.8-flash",
    provider: "alibaba",
  },
  {
    id: "qwen-4-35b-a3b",
    fullName: "alibaba/qwen4-35b-a3b",
    provider: "alibaba",
  },
  {
    id: "qwen-4-max",
    fullName: "alibaba/qwen4-max",
    provider: "alibaba",
  },
  {
    id: "minimax-m3.1-flash",
    fullName: "minimax/minimax-m3.1-flash",
    provider: "minimax",
  },
  {
    id: "minimax-m4",
    fullName: "minimax/minimax-m4",
    provider: "minimax",
  },
];

export const DEFAULT_MODEL = "typesafe-ai/jev";

const groups = groupBy(MODELS, model => model.provider);

interface ModelPickerProps {
  value: string;
  onChange: (model: string) => void;
  id?: string;
}

export function ModelPicker({ value, onChange, id }: ModelPickerProps) {
  return (
    <select
      id={id}
      className="field-select"
      aria-label="Model"
      value={value}
      onChange={e => onChange(e.target.value)}
    >
      {Array.from(groups, ([provider, models]) => (
        <optgroup key={provider} label={provider}>
          {models.map(model => (
            <option key={model.fullName} value={model.fullName}>
              {model.id}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
