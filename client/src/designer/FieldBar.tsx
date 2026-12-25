import {
  LIGHT_LABELS,
  LIGHT_MODES,
  isLightMode,
  type LightMode,
} from "../botanical/lighting.ts";
import { WIND_LABELS, WIND_PRESETS, type WindPreset } from "../data/wind.ts";

interface FieldBarProps {
  lightMode: LightMode;
  onLightChange: (m: LightMode) => void;
  windPreset: WindPreset;
  onWindChange: (p: WindPreset) => void;
  stemCount: number;
  growingCount: number;
  onOpenGrow: () => void;
}

export function FieldBar({
  lightMode,
  onLightChange,
  windPreset,
  onWindChange,
  stemCount,
  growingCount,
  onOpenGrow,
}: FieldBarProps) {
  return (
    <div className="field-bar">
      <div className="field-bar__wind">
        <span>Wind</span>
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
      <label className="field-bar__light">
        Light
        <select
          className="field-select field-bar__light-select"
          value={lightMode}
          onChange={event => {
            const mode = event.currentTarget.value;
            if (isLightMode(mode)) onLightChange(mode);
          }}
        >
          {LIGHT_MODES.map(mode => (
            <option key={mode} value={mode}>
              {LIGHT_LABELS[mode]}
            </option>
          ))}
        </select>
      </label>
      <span>
        {stemCount} {stemCount === 1 ? "stem" : "stems"}
      </span>
      {growingCount > 0 && (
        <button
          type="button"
          className="btn btn--quiet btn--sm"
          onClick={onOpenGrow}
        >
          <span className="growing-dot" />
          Growing {growingCount} {growingCount === 1 ? "flower" : "flowers"}
        </button>
      )}
      <span className="field-bar__hint caption">
        Click a flower to inspect it. Drag one onto another to combine them.
      </span>
    </div>
  );
}
