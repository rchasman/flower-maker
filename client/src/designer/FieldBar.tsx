import { WIND_LABELS, WIND_PRESETS, type WindPreset } from "../data/wind.ts";

interface FieldBarProps {
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  windPreset: WindPreset;
  onWindChange: (p: WindPreset) => void;
  stemCount: number;
  growingCount: number;
  onOpenGrow: () => void;
}

export function FieldBar({
  soundEnabled,
  onToggleSound,
  windPreset,
  onWindChange,
  stemCount,
  growingCount,
  onOpenGrow,
}: FieldBarProps) {
  return (
    <div className="field-bar" data-growing={growingCount > 0 || undefined}>
      <div className="field-bar__wind">
        <span className="field-bar__wind-label">Wind</span>
        <div role="group" aria-label="Wind" className="segmented">
          {WIND_PRESETS.map(p => (
            <button
              type="button"
              key={p}
              className="segmented__item"
              aria-pressed={windPreset === p}
              onClick={() => onWindChange(p)}
            >
              {WIND_LABELS[p]}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="btn btn--sm field-bar__sound"
        aria-pressed={Boolean(soundEnabled)}
        aria-keyshortcuts="M"
        onClick={onToggleSound}
      >
        Sound
      </button>
      <span className="field-bar__count">
        {stemCount} {stemCount === 1 ? "stem" : "stems"}
      </span>
      {growingCount > 0 && (
        <button
          type="button"
          className="btn btn--quiet btn--sm"
          onClick={onOpenGrow}
        >
          <span className="growing-dot" />
          <span>
            Growing {growingCount}
            <span className="field-bar__unit">
              {growingCount === 1 ? " flower" : " flowers"}
            </span>
          </span>
        </button>
      )}
      <span className="field-bar__hint caption">
        Click a flower to inspect it. Drag one onto another to combine them.
      </span>
    </div>
  );
}
