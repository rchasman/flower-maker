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
    id: "claude-haiku-4.5",
    fullName: "anthropic/claude-haiku-4.5",
    provider: "anthropic",
  },
  {
    id: "claude-sonnet-4.6",
    fullName: "anthropic/claude-sonnet-4.6",
    provider: "anthropic",
  },
  {
    id: "claude-opus-4.6",
    fullName: "anthropic/claude-opus-4.6",
    provider: "anthropic",
  },
  { id: "gpt-oss-20b", fullName: "openai/gpt-oss-20b", provider: "openai" },
  { id: "gpt-5.4-nano", fullName: "openai/gpt-5.4-nano", provider: "openai" },
  { id: "gpt-5.4-mini", fullName: "openai/gpt-5.4-mini", provider: "openai" },
  { id: "gpt-5.4", fullName: "openai/gpt-5.4", provider: "openai" },
  {
    id: "gemini-3.1-flash-lite",
    fullName: "google/gemini-3.1-flash-lite",
    provider: "google",
  },
  {
    id: "gemini-3-flash",
    fullName: "google/gemini-3-flash",
    provider: "google",
  },
  {
    id: "gemini-3.1-pro",
    fullName: "google/gemini-3.1-pro-preview",
    provider: "google",
  },
  {
    id: "deepseek-v3.2",
    fullName: "deepseek/deepseek-v3.2",
    provider: "deepseek",
  },
  {
    id: "mistral-large-3",
    fullName: "mistral/mistral-large-3",
    provider: "mistral",
  },
  {
    id: "minimax-m2.7",
    fullName: "minimax/minimax-m2.7-highspeed",
    provider: "minimax",
  },
  { id: "kimi-k2.5", fullName: "moonshotai/kimi-k2.5", provider: "moonshot" },
  { id: "glm-5-turbo", fullName: "zai/glm-5-turbo", provider: "zhipu" },
  {
    id: "qwen-3.5-flash",
    fullName: "alibaba/qwen3.5-flash",
    provider: "alibaba",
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
