import { getNestedValue, parseSpec } from "../lib/utils.ts";
import type { FlowerPartOverride } from "../spacetime/types.ts";

export type Constituent = { index: number; spec: string };

export function constituentsFrom(
  rows: readonly FlowerPartOverride[],
): Constituent[] {
  return rows
    .flatMap(row => {
      const slot = /^constituent:(\d+)$/.exec(row.partPath)?.[1];
      return slot === undefined
        ? []
        : [{ index: Number(slot), spec: row.overrideJson }];
    })
    .sort((a, b) => a.index - b.index);
}

export function flowerName(
  spec: Record<string, unknown>,
  fallback: string,
): string {
  return (
    [spec.name, spec.common_name, spec.species].find(
      (value): value is string => typeof value === "string" && !!value.trim(),
    ) ?? fallback
  );
}

export interface ConstituentActions {
  onSplitConstituent: (sid: number, index: number) => void;
  onRemoveConstituent: (sid: number, index: number) => void;
}

interface ConstituentListProps extends ConstituentActions {
  sid: number;
  constituents: readonly Constituent[];
}

export function ConstituentList({
  sid,
  constituents,
  onSplitConstituent,
  onRemoveConstituent,
}: ConstituentListProps) {
  return (
    <ul className="constituents">
      {constituents.map(({ index, spec }) => {
        const parsed = parseSpec(spec) ?? {};
        const name = flowerName(parsed, `Flower ${index + 1}`);
        const shape = getNestedValue(parsed, "petals.layers.0.shape");
        return (
          <li key={index}>
            <div className="stem-description">
              <span>{name}</span>
              {typeof shape === "string" && (
                <span className="caption">
                  {shape.replaceAll("_", " ")} petals
                </span>
              )}
            </div>
            <div className="designer-actions">
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => onSplitConstituent(sid, index)}
              >
                Plant separately
              </button>
              <button
                type="button"
                className="btn btn--sm btn--danger"
                onClick={() => onRemoveConstituent(sid, index)}
              >
                Remove
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
