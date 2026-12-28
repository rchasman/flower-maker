import { arrangementLevelLabel } from "../data/arrangementLevels.ts";
import { useState } from "react";
import {
  isConstituent,
  levelForCount,
  type ArrangementMeta,
} from "../spacetime/arrangements.ts";
import type { FlowerSession, FlowerPartOverride } from "../spacetime/types.ts";
import {
  ConstituentList,
  constituentsFrom,
  flowerLabel,
  type ConstituentActions,
} from "./ConstituentList.tsx";

interface StemsPanelProps extends ConstituentActions {
  sessions: readonly FlowerSession[];
  specBySessionId: ReadonlyMap<number, string>;
  overridesBySessionId: ReadonlyMap<string, readonly FlowerPartOverride[]>;
  arrangementMetaMap: ReadonlyMap<number, ArrangementMeta | null>;
  namingSids: ReadonlySet<number>;
  onSelect: (sid: number) => void;
  onDelete: (sid: number) => void;
}

export function StemsPanel({
  sessions,
  specBySessionId,
  overridesBySessionId,
  arrangementMetaMap,
  namingSids,
  onSelect,
  onDelete,
  onSplitConstituent,
  onRemoveConstituent,
}: StemsPanelProps) {
  return (
    <div className="stems-panel">
      {!sessions.length && (
        <p className="stems-empty serif">
          Nothing planted yet. Grow your first flower.
        </p>
      )}
      {sessions.map(session => {
        const sid = Number(session.id);
        const name =
          arrangementMetaMap.get(sid)?.name ??
          flowerLabel(specBySessionId.get(sid) ?? "").parsedName ??
          session.prompt;
        const rows = overridesBySessionId.get(String(session.id));
        return (
          <article className="stem-row" key={sid}>
            <div className="stem-row__main">
              <button
                type="button"
                className="stem-description"
                onClick={() => onSelect(sid)}
              >
                <span className="serif">{name}</span>
                <span className="caption">
                  {arrangementLevelLabel(
                    session.flowerCount > 0
                      ? levelForCount(session.flowerCount)
                      : session.arrangementLevel,
                  )}
                  {session.flowerCount > 1 && `, ${session.flowerCount} stems`}
                </span>
                {namingSids.has(sid) && (
                  <span className="naming-inline">
                    <span className="growing-dot" aria-hidden="true" /> Naming…
                  </span>
                )}
              </button>
              <button
                type="button"
                className="btn btn--sm btn--danger"
                onClick={() => onDelete(sid)}
              >
                Delete
              </button>
            </div>
            {rows?.some(isConstituent) && (
              <BouquetMembers
                sid={sid}
                rows={rows}
                onSplitConstituent={onSplitConstituent}
                onRemoveConstituent={onRemoveConstituent}
              />
            )}
          </article>
        );
      })}
    </div>
  );
}

function BouquetMembers({
  rows,
  ...actions
}: ConstituentActions & {
  sid: number;
  rows: readonly FlowerPartOverride[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="stem-members"
      onToggle={event => setOpen(event.currentTarget.open)}
    >
      <summary>In this bouquet</summary>
      {open && (
        <ConstituentList {...actions} constituents={constituentsFrom(rows)} />
      )}
    </details>
  );
}
