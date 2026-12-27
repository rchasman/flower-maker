import { useEffect, useState, type ReactNode } from "react";
import type { DbConnection, FlowerPartOverride } from "../spacetime/types.ts";
import { getNestedValue, isRecord, parseSpec } from "../lib/utils.ts";
import {
  AURA_KINDS,
  BIO_PATTERNS,
  BRANCH_PATTERNS,
  DEWDROP_PLACEMENTS,
  DISPERSAL_PATTERNS,
  EDGE_STYLES,
  FLOWER_FAMILIES,
  FUSION_KINDS,
  INFLORESCENCE_KINDS,
  LEAF_SHAPES,
  LIFE_STAGES,
  NECTARY_POSITIONS,
  PARTICLE_KINDS,
  PATTERN_KINDS,
  PETAL_ARRANGEMENTS,
  PETAL_SHAPES,
  SERRATIONS,
  SIDES,
  SURFACE_TEXTURES,
  SYMMETRIES,
  VARIEGATION_KINDS,
} from "../data/flower-enums.ts";

interface PartEditorProps {
  conn: DbConnection | null;
  sessionId: number;
  spec: string;
  activeOverrides?: readonly FlowerPartOverride[];
  onDirtyChange?: (dirty: boolean) => void;
  children?: ReactNode;
}

// ── Field schema ───────────────────────────────────────────────────────────
// Every path is one the renderer reads (client/src/flower/render.ts).

type NumberField = {
  path: string;
  label: string;
  type: "number";
  min: number;
  max: number;
  step: number;
};
type SelectField = {
  path: string;
  label: string;
  type: "select";
  options: readonly string[];
};
type BooleanField = { path: string; label: string; type: "boolean" };
type ColorField = { path: string; label: string; type: "color" };
type FieldDef = NumberField | SelectField | BooleanField | ColorField;

type TaxonomySection = {
  key: string;
  label: string;
  fields: FieldDef[];
};

const num = (
  path: string,
  label: string,
  min: number,
  max: number,
  step: number,
): NumberField => ({ path, label, type: "number", min, max, step });
const unit = (path: string, label: string): NumberField =>
  num(path, label, 0, 1, 0.05);
const pick = (
  path: string,
  label: string,
  options: readonly string[],
): SelectField => ({ path, label, type: "select", options });
const flag = (path: string, label: string): BooleanField => ({
  path,
  label,
  type: "boolean",
});
const color = (path: string, label: string): ColorField => ({
  path,
  label,
  type: "color",
});

const BOOLEAN_OPTIONS: readonly string[] = ["true", "false"];

const TAXONOMY: TaxonomySection[] = [
  {
    key: "petals",
    label: "Petals",
    fields: [
      pick("petals.layers.0.shape", "shape", PETAL_SHAPES),
      pick("petals.layers.0.arrangement", "arrangement", PETAL_ARRANGEMENTS),
      num("petals.layers.0.count", "count", 1, 60, 1),
      num("petals.layers.0.length", "length", 0.1, 5, 0.05),
      num("petals.layers.0.width", "width", 0.1, 3, 0.05),
      num("petals.layers.0.curvature", "curvature", -1, 1, 0.05),
      unit("petals.layers.0.curl", "curl"),
      unit("petals.layers.0.droop", "droop"),
      unit("petals.layers.0.opacity", "opacity"),
      num("petals.layers.0.angular_offset", "angular offset", 0, 360, 5),
      pick("petals.layers.0.edge_style", "edge style", EDGE_STYLES),
      pick("petals.layers.0.pattern.kind", "pattern", PATTERN_KINDS),
      color("petals.layers.0.pattern.color", "pattern color"),
      unit("petals.layers.0.pattern.scale", "mark scale"),
      unit("petals.layers.0.pattern.density", "mark density"),
      unit("petals.layers.0.pattern.extent", "mark extent"),
      pick("petals.layers.0.fusion.kind", "fusion", FUSION_KINDS),
      unit("petals.layers.0.fusion.depth", "fusion depth"),
      pick("petals.stage", "stage", LIFE_STAGES),
    ],
  },
  {
    key: "structure",
    label: "Structure",
    fields: [
      num("structure.stem.height", "stem height", 0, 3, 0.05),
      num("structure.stem.thickness", "stem width", 0, 1, 0.02),
      unit("structure.stem.curvature", "stem curve"),
      pick("structure.stem.surface", "stem surface", SURFACE_TEXTURES),
      pick("structure.stem.branching", "branching", BRANCH_PATTERNS),
      color("structure.stem.color", "stem color"),
      num("structure.stem.thorns.density", "thorn density", 0, 1, 0.1),
      unit("structure.stem.thorns.size", "thorn size"),
      num("structure.sepals.0.length", "sepal length", 0, 2, 0.05),
      num("structure.receptacle.size", "receptacle", 0, 2, 0.05),
      pick("inflorescence.kind", "heads", INFLORESCENCE_KINDS),
      num("inflorescence.head_count", "head count", 1, 30, 1),
      unit("inflorescence.head_scale", "head scale"),
      unit("inflorescence.spread", "head spread"),
      unit("structure.buds.0.position", "bud position"),
      pick("structure.buds.0.side", "bud side", SIDES),
      unit("structure.buds.0.size", "bud size"),
      unit("structure.buds.0.openness", "bud openness"),
    ],
  },
  {
    key: "reproductive",
    label: "Reproductive",
    fields: [
      num("reproductive.stamens.0.height", "stamen height", 0, 2, 0.05),
      num("reproductive.pistil.height", "pistil height", 0, 2, 0.05),
      num("reproductive.pollen.particle_count", "pollen count", 0, 200, 1),
      unit("reproductive.pollen.drift_speed", "pollen drift"),
      unit("reproductive.pollen.luminosity", "pollen glow"),
      pick("reproductive.pollen.dispersal", "dispersal", DISPERSAL_PATTERNS),
      pick("reproductive.nectary.position", "nectary", NECTARY_POSITIONS),
    ],
  },
  {
    key: "foliage",
    label: "Foliage",
    fields: [
      pick("foliage.leaves.0.shape", "leaf shape", LEAF_SHAPES),
      pick("foliage.leaves.0.serration", "serration", SERRATIONS),
      unit("foliage.leaves.0.translucency", "translucency"),
      pick(
        "foliage.leaves.0.variegation.kind",
        "variegation",
        VARIEGATION_KINDS,
      ),
      color("foliage.leaves.0.variegation.color", "variegation color"),
      flag("foliage.bracts.0.showy", "showy bract"),
      unit("foliage.bracts.0.size", "bract size"),
      pick("foliage.bracts.0.shape", "bract shape", LEAF_SHAPES),
    ],
  },
  {
    key: "effects",
    label: "Effects",
    fields: [
      pick("aura.kind", "aura", AURA_KINDS),
      color("aura.color", "aura color"),
      unit("aura.opacity", "aura opacity"),
      num("aura.radius", "aura radius", 0, 3, 0.1),
      pick("ornamentation.particles.0.kind", "particles", PARTICLE_KINDS),
      num("ornamentation.particles.0.density", "particle density", 0, 50, 1),
      num("ornamentation.particles.0.drift_speed", "drift speed", 0, 2, 0.1),
      num("ornamentation.particles.0.gravity", "gravity", -1, 1, 0.05),
      num("ornamentation.dewdrops.0.count", "dewdrops", 0, 20, 1),
      unit("ornamentation.dewdrops.0.size", "dew size"),
      pick(
        "ornamentation.dewdrops.0.placement",
        "dew placement",
        DEWDROP_PLACEMENTS,
      ),
      unit("ornamentation.iridescence.intensity", "iridescence"),
      num("ornamentation.iridescence.hue_shift_range", "hue shift", 0, 180, 5),
      pick(
        "ornamentation.bioluminescence.pattern",
        "bioluminescence",
        BIO_PATTERNS,
      ),
      color("ornamentation.bioluminescence.color", "glow color"),
      unit("ornamentation.bioluminescence.intensity", "bioluminescent glow"),
    ],
  },
  {
    key: "symmetry",
    label: "Symmetry",
    fields: [
      pick("petals.symmetry", "type", SYMMETRIES),
      num("petals.symmetry_order", "order", 0, 20, 1),
      num("petals.divergence_angle", "divergence", 0, 360, 0.5),
    ],
  },
  {
    key: "taxonomy",
    label: "Taxonomy",
    fields: [pick("taxonomy.family", "family", FLOWER_FAMILIES)],
  },
];

const FIELD_BY_PATH = new Map<string, FieldDef>(
  TAXONOMY.flatMap(section => section.fields).map(field => [field.path, field]),
);

// ── Value encoding ─────────────────────────────────────────────────────────
// Overrides travel as strings; these map between them and typed spec values.

type SpecColor = { r: number; g: number; b: number; a: number };

const channelHex = (value: unknown): string => {
  const channel =
    typeof value === "number" ? Math.min(1, Math.max(0, value)) : 0;
  return Math.round(channel * 255)
    .toString(16)
    .padStart(2, "0");
};

const colorToHexString = (value: unknown): string | null =>
  isRecord(value)
    ? `#${channelHex(value.r)}${channelHex(value.g)}${channelHex(value.b)}`
    : null;

function hexStringToColor(hex: string): SpecColor | undefined {
  const digits = /^#([0-9a-f]{6})$/i.exec(hex)?.[1];
  if (digits === undefined) return undefined;
  const packed = parseInt(digits, 16);
  return {
    r: ((packed >> 16) & 0xff) / 255,
    g: ((packed >> 8) & 0xff) / 255,
    b: (packed & 0xff) / 255,
    a: 1,
  };
}

/**
 * The typed spec value for a stored override, or undefined when the path is
 * not an editor field or the value does not fit the field.
 */
export function decodeOverride(path: string, raw: string): unknown {
  const field = FIELD_BY_PATH.get(path);
  if (!field || raw === "") return undefined;
  switch (field.type) {
    case "number": {
      const value = Number(raw);
      return Number.isFinite(value) ? value : undefined;
    }
    case "boolean":
      return BOOLEAN_OPTIONS.includes(raw) ? raw === "true" : undefined;
    case "select":
      return field.options.includes(raw) ? raw : undefined;
    case "color":
      return hexStringToColor(raw);
  }
}

const isPrimitive = (value: unknown): value is string | number | boolean =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean";

function displayValueFor(field: FieldDef, current: unknown): string {
  if (field.type === "color") return colorToHexString(current) ?? "#000000";
  return isPrimitive(current) ? String(current) : "";
}

function FieldInput({
  field,
  value,
  onChange,
}: {
  field: FieldDef;
  value: string;
  onChange: (value: string) => void;
}) {
  if (field.type === "select" || field.type === "boolean") {
    const options = field.type === "select" ? field.options : BOOLEAN_OPTIONS;
    return (
      <select
        className="field-select"
        value={value}
        onChange={e => onChange(e.target.value)}
      >
        <option value="">Default</option>
        {options.map(option => (
          <option key={option} value={option}>
            {option.replaceAll("_", " ")}
          </option>
        ))}
      </select>
    );
  }
  const limits =
    field.type === "number"
      ? { min: field.min, max: field.max, step: field.step }
      : {};
  return (
    <input
      className="field"
      type={field.type}
      {...limits}
      value={value}
      onChange={e => onChange(e.target.value)}
    />
  );
}

export function PartEditor({
  sessionId,
  spec,
  conn,
  activeOverrides = [],
  onDirtyChange,
  children,
}: PartEditorProps) {
  const savedPaths = new Set(activeOverrides.map(row => row.partPath));
  const [changes, setChanges] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const parsed = parseSpec(spec) ?? {};
  const count = Object.keys(changes).length;
  const rawLayers = getNestedValue(parsed, "petals.layers");
  const layers: unknown[] = Array.isArray(rawLayers) ? rawLayers : [];

  useEffect(() => {
    onDirtyChange?.(count > 0);
    return () => onDirtyChange?.(false);
  }, [count, onDirtyChange]);

  async function apply() {
    if (!conn || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await Promise.all(
        Object.entries(changes).map(([path, value]) => {
          if (value === "") {
            // Each fork inserts a new row. Clear the whole history for this field.
            return Promise.all(
              activeOverrides
                .filter(row => row.partPath === path)
                .map(row =>
                  conn.reducers.deletePartOverride({ overrideId: row.id }),
                ),
            );
          }
          return conn.reducers.forkPart({
            sessionId: BigInt(sessionId),
            partPath: path,
            overrideJson: value,
            forkedFrom: path,
          });
        }),
      );
      setChanges({});
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <section className="designer-section">
        <h2>Edit traits</h2>
        <fieldset className="trait-editor" disabled={saving}>
          {TAXONOMY.map(section => (
            <details key={section.key}>
              <summary>{section.label}</summary>
              {section.fields.map(field => {
                const { path, label } = field;
                const current = displayValueFor(
                  field,
                  getNestedValue(parsed, path),
                );
                function change(value: string) {
                  setChanges(previous => {
                    const next = { ...previous };
                    if (
                      value === current ||
                      (value === "" && !savedPaths.has(path))
                    )
                      delete next[path];
                    else next[path] = value;
                    return next;
                  });
                }
                const clearing = changes[path] === "";
                return (
                  <div key={path} className="trait-row">
                    <label
                      className="trait-field"
                      data-edited={path in changes}
                    >
                      <span>
                        {label.charAt(0).toUpperCase() + label.slice(1)}
                      </span>
                      <FieldInput
                        field={field}
                        value={
                          field.type === "color" && clearing
                            ? current
                            : (changes[path] ?? current)
                        }
                        onChange={change}
                      />
                    </label>
                    {field.type === "color" && savedPaths.has(path) && (
                      <button
                        type="button"
                        className="btn btn--quiet btn--sm"
                        disabled={clearing}
                        onClick={() => change("")}
                        aria-label={`Use default ${label}`}
                      >
                        Default
                      </button>
                    )}
                  </div>
                );
              })}
              {section.key === "petals" && layers.length > 1 && (
                <div className="caption">
                  <p>Additional petal layers (read-only)</p>
                  {layers.slice(1).map((raw, i) => {
                    const layer = isRecord(raw) ? raw : {};
                    return (
                      <p key={i}>
                        Layer {i + 2}:{" "}
                        {typeof layer.count === "number" ? layer.count : ""}{" "}
                        {typeof layer.shape === "string" ? layer.shape : ""}{" "}
                        petals
                        {typeof layer.edge_style === "string"
                          ? `, ${layer.edge_style} edges`
                          : ""}
                      </p>
                    );
                  })}
                </div>
              )}
            </details>
          ))}
        </fieldset>
      </section>
      <footer className="specimen-footer">
        {count > 0 && (
          <div className="designer-actions trait-actions">
            <button
              type="button"
              className="btn btn--primary"
              disabled={!conn || saving}
              onClick={apply}
            >
              Apply changes ({count})
            </button>
            <button
              type="button"
              className="btn btn--quiet btn--sm"
              disabled={saving}
              onClick={() => {
                setChanges({});
                setFailed(false);
              }}
            >
              Reset
            </button>
            {failed && (
              <p role="alert" className="error-note">
                Some changes could not be saved. Try again.
              </p>
            )}
          </div>
        )}
        {children}
      </footer>
    </>
  );
}
