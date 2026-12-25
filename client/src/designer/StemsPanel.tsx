import { arrangementLevelLabel } from "../data/arrangementLevels.ts";
import { parseSpec } from "../lib/utils.ts";
import type { ArrangementMeta } from "../spacetime/arrangements.ts";
import type { FlowerSession, FlowerPartOverride } from "../spacetime/types.ts";
import {
  ConstituentList,
  constituentsFrom,
  flowerName,
  type ConstituentActions,
} from "./ConstituentList.tsx";

interface StemsPanelProps extends ConstituentActions {
  sessions: readonly FlowerSession[];
  specBySessionId: ReadonlyMap<number, string>;
  overridesBySessionId: ReadonlyMap<string, readonly FlowerPartOverride[]>;
  arrangementMetaMap: ReadonlyMap<number, ArrangementMeta | null>;
  selectedId: number | null;
  combineSource: number | null;
  onSelect: (sid: number) => void;
  onStartCombine: (sid: number) => void;
  onCancelCombine: () => void;
  onCombine: (source: number, target: number) => void;
  onDelete: (sid: number) => void;
}

export function StemsPanel({
  sessions,
  specBySessionId,
  overridesBySessionId,
  arrangementMetaMap,
  selectedId,
  combineSource,
  onSelect,
  onStartCombine,
  onCancelCombine,
  onCombine,
  onDelete,
  onSplitConstituent,
  onRemoveConstituent,
}: StemsPanelProps) {
  return (
    <div className="stems-panel">
      {combineSource !== null && (
        <div className="combine-banner" role="status">
          <p>Choose another flower, here or in the garden.</p>
          <button
            className="btn btn--sm"
            type="button"
            onClick={onCancelCombine}
          >
            Cancel
          </button>
        </div>
      )}
      {!sessions.length && (
        <p className="stems-empty serif">
          Nothing planted yet. Grow your first flower.
        </p>
      )}
      {sessions.map(session => {
        const sid = Number(session.id);
        const name =
          arrangementMetaMap.get(sid)?.name ??
          flowerName(parseSpec(specBySessionId.get(sid)) ?? {}, session.prompt);
        const constituents = constituentsFrom(
          overridesBySessionId.get(String(session.id)) ?? [],
        );
        const source = combineSource === sid;
        return (
          <article
            className="stem-row"
            key={sid}
            data-selected={source || selectedId === sid}
          >
            <div className="stem-row__main">
              <button
                type="button"
                className="stem-description"
                disabled={source}
                onClick={() =>
                  combineSource === null
                    ? onSelect(sid)
                    : onCombine(combineSource, sid)
                }
              >
                <span className="serif">{name}</span>
                <span className="caption">
                  {arrangementLevelLabel(session.arrangementLevel)}
                  {session.flowerCount > 1 && `, ${session.flowerCount} stems`}
                </span>
              </button>
              {combineSource === null && (
                <div className="designer-actions">
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => onStartCombine(sid)}
                  >
                    Combine
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm btn--danger"
                    onClick={() => onDelete(sid)}
                  >
                    Delete
                  </button>
                </div>
              )}
            </div>
            {constituents.length > 0 && combineSource === null && (
              <details className="stem-members">
                <summary>In this bouquet</summary>
                <ConstituentList
                  sid={sid}
                  constituents={constituents}
                  onSplitConstituent={onSplitConstituent}
                  onRemoveConstituent={onRemoveConstituent}
                />
              </details>
            )}
          </article>
        );
      })}
    </div>
  );
}
