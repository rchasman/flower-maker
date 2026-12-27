import { useState, type RefObject } from "react";
import { GrowthStatus } from "../ai/GrowthStatus.tsx";
import type { Growth, GrowInput } from "../ai/growthTypes.ts";
import { ModelPicker } from "../settings/ModelPicker.tsx";
import { TemplatePicker } from "./TemplatePicker.tsx";

interface GrowPanelProps {
  model: string;
  onModelChange: (model: string) => void;
  disabled: boolean;
  growths: readonly Growth[];
  onGrow: (input: GrowInput) => void;
  onDismissGrowth: (id: string) => void;
  promptRef: RefObject<HTMLTextAreaElement | null>;
}

export function GrowPanel({
  model,
  onModelChange,
  disabled,
  growths,
  onGrow,
  onDismissGrowth,
  promptRef,
}: GrowPanelProps) {
  const [text, setText] = useState("");
  const prompt = text.trim();
  const growingCounts = new Map<string, number>();
  for (const g of growths) {
    if (g.state === "growing" && g.templateName) {
      growingCounts.set(
        g.templateName,
        (growingCounts.get(g.templateName) ?? 0) + 1,
      );
    }
  }
  function submit() {
    if (disabled || !prompt) return;
    onGrow({ prompt });
    setText("");
    if (
      window.matchMedia("(pointer: coarse)").matches ||
      window.innerWidth <= 720
    ) {
      promptRef.current?.blur();
    }
  }
  return (
    <div className="grow-view">
      <div className="grow-panel">
        <form
          className="grow-form"
          onSubmit={e => {
            e.preventDefault();
            submit();
          }}
        >
          <textarea
            ref={promptRef}
            className="field-textarea"
            aria-label="Describe a flower to grow"
            placeholder="Describe a flower to grow…"
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <ModelPicker value={model} onChange={onModelChange} />
          <button
            type="submit"
            className="btn btn--primary"
            disabled={disabled || !prompt}
          >
            Grow
          </button>
        </form>
        <section className="designer-section">
          <h2>Start from a known flower</h2>
          <TemplatePicker
            disabled={disabled}
            growingCounts={growingCounts}
            onSelect={onGrow}
          />
        </section>
      </div>
      <GrowthStatus
        growths={growths}
        disabled={disabled}
        onRetry={onGrow}
        onDismiss={onDismissGrowth}
      />
    </div>
  );
}
