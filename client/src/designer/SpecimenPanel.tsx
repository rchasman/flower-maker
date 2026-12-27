import { arrangementLevelLabel } from "../data/arrangementLevels.ts";
import { isRecord, parseSpec } from "../lib/utils.ts";
import { useSession } from "../session/SessionProvider.tsx";
import {
  levelForCount,
  type ArrangementMeta,
} from "../spacetime/arrangements.ts";
import type { FlowerSession, FlowerPartOverride } from "../spacetime/types.ts";
import {
  ConstituentList,
  flowerName,
  type Constituent,
  type ConstituentActions,
} from "./ConstituentList.tsx";
import { PartEditor } from "./PartEditor.tsx";

interface SpecimenPanelProps extends ConstituentActions {
  session: FlowerSession;
  specYaml?: string;
  constituents: readonly Constituent[];
  arrangementMeta?: ArrangementMeta | null;
  onBackToAll: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  activeOverrides: readonly FlowerPartOverride[];
  isNaming: boolean;
  onDelete: (sid: number) => void;
}

export function SpecimenPanel({
  session,
  specYaml,
  constituents,
  arrangementMeta,
  onBackToAll,
  onDirtyChange,
  activeOverrides,
  isNaming,
  onDelete,
  onSplitConstituent,
  onRemoveConstituent,
}: SpecimenPanelProps) {
  const { conn } = useSession();
  const sid = Number(session.id);
  const spec = parseSpec(specYaml) ?? {};
  const taxonomy = isRecord(spec.taxonomy) ? spec.taxonomy : {};
  const species = taxonomy.species_name || taxonomy.species || spec.species;
  const genus = taxonomy.genus;
  const scientific =
    typeof species === "string" &&
    typeof genus === "string" &&
    !species.startsWith(`${genus} `)
      ? `${genus} ${species}`
      : species;
  const layers: unknown[] =
    isRecord(spec.petals) && Array.isArray(spec.petals.layers)
      ? spec.petals.layers
      : [];
  const counts = layers.flatMap(layer =>
    isRecord(layer) && typeof layer.count === "number" ? [layer.count] : [],
  );
  return (
    <div className="specimen-panel">
      <header>
        <button
          className="btn btn--quiet btn--sm"
          type="button"
          onClick={onBackToAll}
        >
          ← All stems
        </button>
        <h2 data-updating={isNaming}>
          {arrangementMeta?.name ?? flowerName(spec, session.prompt)}
        </h2>
        {isNaming && (
          <p className="naming-status" role="status">
            <span className="growing-dot" aria-hidden="true" /> Naming bouquet
            &amp; writing notes…
          </p>
        )}
        {typeof scientific === "string" && scientific && (
          <p className="scientific-name serif">{scientific}</p>
        )}
        {isNaming && <p className="harmony-note">Writing description…</p>}
        {!isNaming && arrangementMeta?.harmony_note && (
          <p className="harmony-note">{arrangementMeta.harmony_note}</p>
        )}
      </header>
      <dl className="specimen-measures">
        {typeof taxonomy.family === "string" && (
          <div>
            <dt>Family</dt>
            <dd className="mono">{taxonomy.family}</dd>
          </div>
        )}
        <div>
          <dt>Stems</dt>
          <dd className="mono">{session.flowerCount}</dd>
        </div>
        <div>
          <dt>Arrangement</dt>
          <dd className="mono">
            {arrangementLevelLabel(
              session.flowerCount > 0
                ? levelForCount(session.flowerCount)
                : session.arrangementLevel,
            )}
          </dd>
        </div>
        <div>
          <dt>Generation</dt>
          <dd className="mono">{session.generation}</dd>
        </div>
        {layers.length > 0 && (
          <div>
            <dt>Petal layers</dt>
            <dd className="mono">{layers.length}</dd>
          </div>
        )}
        {counts.length > 0 && (
          <div>
            <dt>Petals</dt>
            <dd className="mono">{counts.reduce((a, b) => a + b, 0)}</dd>
          </div>
        )}
      </dl>
      {constituents.length > 0 && (
        <section className="designer-section">
          <h2>In this bouquet</h2>
          <ConstituentList
            sid={sid}
            constituents={constituents}
            onSplitConstituent={onSplitConstituent}
            onRemoveConstituent={onRemoveConstituent}
          />
        </section>
      )}
      <PartEditor
        key={sid}
        conn={conn}
        sessionId={sid}
        spec={specYaml ?? ""}
        activeOverrides={activeOverrides}
        onDirtyChange={onDirtyChange}
      >
        <button
          type="button"
          className="btn btn--danger btn--sm"
          onClick={() => onDelete(sid)}
        >
          Delete
        </button>
      </PartEditor>
    </div>
  );
}
