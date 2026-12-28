import { getNestedValue, isRecord, parseSpec } from "../lib/utils.ts";
export { constituentsFrom } from "../spacetime/arrangements.ts";

export type Constituent = { index: number; spec: string };

export function flowerName(
  spec: Record<string, unknown>,
  fallback: string,
): string {
  return (
    [
      spec.name,
      spec.common_name,
      getNestedValue(spec, "taxonomy.common_name"),
      spec.species,
    ].find(
      (value): value is string => typeof value === "string" && !!value.trim(),
    ) ?? fallback
  );
}

function petalColorKey(color: unknown): number[] | undefined {
  if (!isRecord(color)) return;
  const rgb = getNestedValue(color, "stops.0.color") ?? color;
  if (!isRecord(rgb)) return;
  const channels = [rgb.r, rgb.g, rgb.b];
  if (
    !channels.every(
      (c): c is number => typeof c === "number" && Number.isFinite(c),
    )
  )
    return;
  return channels;
}

type FlowerLabel = {
  parsedName: string | undefined;
  shape: string | undefined;
  colorKey: number[] | undefined;
};
const labels = new Map<string, FlowerLabel>();

export function flowerLabel(spec: string): FlowerLabel {
  const cached = labels.get(spec);
  if (cached) return cached;
  const parsed = parseSpec(spec) ?? {};
  const shape = getNestedValue(parsed, "petals.layers.0.shape");
  const label = {
    parsedName: flowerName(parsed, "") || undefined,
    colorKey: petalColorKey(getNestedValue(parsed, "petals.layers.0.color")),
    shape: typeof shape === "string" ? shape : undefined,
  };
  if (labels.size >= 1024) labels.delete(labels.keys().next().value!);
  labels.set(spec, label);
  return label;
}

type ConstituentGroup = {
  key: string;
  name: string;
  shape: string | undefined;
  colorKey: number[] | undefined;
  count: number;
  indices: number[];
};

export function groupConstituents(
  constituents: readonly Constituent[],
): ConstituentGroup[] {
  const groups = new Map<string, ConstituentGroup>();
  for (const { index, spec } of constituents) {
    const { parsedName, shape, colorKey } = flowerLabel(spec);
    const name = parsedName ?? `Flower ${index + 1}`;
    const key = JSON.stringify(
      colorKey ? [name, shape, colorKey] : [name, shape],
    );
    const group = groups.get(key);
    if (group) {
      group.indices.push(index);
      group.count++;
    } else {
      groups.set(key, {
        key,
        name,
        shape,
        colorKey,
        count: 1,
        indices: [index],
      });
    }
  }
  return [...groups.values()];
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
      {groupConstituents(constituents).map(
        ({ key, name, shape, colorKey, count, indices }) => {
          const index = indices.at(-1);
          if (index === undefined) return null;
          const scale = colorKey && Math.max(...colorKey) <= 1 ? 255 : 1;
          const rgb = colorKey?.map(c => Math.round(c * scale)).join(", ");
          return (
            <li key={key}>
              {count > 1 && (
                <span className="constituent-count mono">{count}×</span>
              )}
              <div className="stem-description">
                <span className="serif">
                  {rgb && (
                    <span
                      role="img"
                      style={{ color: `rgb(${rgb})` }}
                      aria-label={`Petal color RGB ${rgb}`}
                    >
                      ●{" "}
                    </span>
                  )}
                  {name}
                </span>
                {shape && (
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
                  {count > 1 ? "Split 1" : "Plant separately"}
                </button>
                <button
                  type="button"
                  className="btn btn--sm btn--danger"
                  onClick={() => onRemoveConstituent(sid, index)}
                >
                  {count > 1 ? "Remove 1" : "Remove"}
                </button>
              </div>
            </li>
          );
        },
      )}
    </ul>
  );
}
