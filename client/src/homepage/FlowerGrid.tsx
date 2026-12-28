import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSession } from "../session/SessionProvider.tsx";
import {
  arrangementFlowers,
  flowerCountEntry,
  inheritedMeta,
  overridesBySession,
  type ArrangementFlower,
  type ArrangementMeta,
} from "../spacetime/arrangements.ts";
import {
  useFlowerSessions,
  useFlowerSpecs,
  usePartOverrides,
  useUsers,
} from "../spacetime/hooks.ts";
import {
  isVariant,
  type FlowerSession,
  type FlowerSpec,
  type User,
} from "../spacetime/types.ts";
import { AppShell } from "../ui/AppShell.tsx";
import { ZonePreview } from "./ZonePreview.tsx";
import "./gardens.css";

interface FlowerGridProps {
  onEnterDesigner: () => void;
  chatOpen?: boolean;
  onToggleChat?: () => void;
  chatDrawer?: ReactNode;
}

interface PreviewData {
  growthBySessionId: Map<string, number>;
  specBySessionId: Map<string, FlowerSpec>;
  constituentMap: Map<string, ArrangementFlower[]>;
  arrangementMetaMap: Map<string, ArrangementMeta>;
}

function previewSignature(
  sessions: readonly FlowerSession[],
  data: PreviewData,
) {
  return JSON.stringify(
    sessions.map(session => {
      const id = String(session.id);
      const spec = data.specBySessionId.get(id);
      return [
        id,
        session.canvasX,
        session.canvasY,
        session.flowerCount,
        spec?.version,
        spec?.spec,
        data.growthBySessionId.get(id),
        data.constituentMap.get(id),
        data.arrangementMetaMap.get(id),
      ];
    }),
  );
}

export function FlowerGrid({
  onEnterDesigner,
  chatOpen = false,
  onToggleChat,
  chatDrawer,
}: FlowerGridProps) {
  const { state, conn, identityHex } = useSession();
  const sessions = useFlowerSessions(conn);
  const specs = useFlowerSpecs(conn);
  const users = useUsers(conn);
  const partOverrides = usePartOverrides(conn);
  const onlineCount = users.filter(user => user.online).length;

  const [expiryTick, setExpiryTick] = useState(0);
  const { growthBySessionId, nextExpiry } = useMemo(() => {
    const growthBySessionId = new Map<string, number>();
    const now = Date.now();
    let nextExpiry = Infinity;
    for (const row of partOverrides) {
      if (row.partPath !== "__growth") continue;
      const value = Number(row.overrideJson);
      if (!(value > 0 && value < 1)) continue;
      const expires = row.createdAt
        ? Number(row.createdAt.microsSinceUnixEpoch) / 1000 + 30_000
        : Infinity;
      if (expires <= now) continue;
      const id = String(row.sessionId);
      // Targets are monotone, but the subscription rows need not be ordered.
      growthBySessionId.set(
        id,
        Math.max(value, growthBySessionId.get(id) ?? 0),
      );
      nextExpiry = Math.min(nextExpiry, expires);
    }
    return { growthBySessionId, nextExpiry };
  }, [partOverrides, expiryTick]);
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(
      () => setExpiryTick(tick => tick + 1),
      Math.ceil(nextExpiry - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [nextExpiry, expiryTick]);

  const flowerCounts = useMemo(
    () => new Map(sessions.map(flowerCountEntry)),
    [sessions],
  );

  const { overridesMap, constituentMap } = useMemo(() => {
    const overridesMap = overridesBySession(partOverrides);
    const constituentMap = new Map<string, ArrangementFlower[]>();
    for (const [id, rows] of overridesMap) {
      constituentMap.set(id, arrangementFlowers(rows));
    }
    return { overridesMap, constituentMap };
  }, [partOverrides]);

  const arrangementMetaMap = useMemo(() => {
    const metaMap = new Map<string, ArrangementMeta>();
    for (const id of overridesMap.keys()) {
      const meta = inheritedMeta(id, overridesMap, flowerCounts);
      if (meta) metaMap.set(id, meta);
    }
    return metaMap;
  }, [overridesMap, flowerCounts]);

  const previews = useMemo(
    () => ({
      constituentMap,
      arrangementMetaMap,
      growthBySessionId,
      specBySessionId: new Map(
        specs.map(spec => [String(spec.sessionId), spec]),
      ),
    }),
    [constituentMap, arrangementMetaMap, specs, growthBySessionId],
  );

  const byOwner = useMemo(() => {
    const grouped = new Map<string, FlowerSession[]>();
    for (const session of sessions) {
      if (!isVariant(session.status, "Designing")) continue;
      const owner = String(session.owner);
      const bed = grouped.get(owner);
      if (bed) bed.push(session);
      else grouped.set(owner, [session]);
    }
    return grouped;
  }, [sessions]);

  const zones = useMemo(
    () =>
      users
        .map(user => {
          const id = String(user.identity);
          const bed = byOwner.get(id) ?? [];
          return {
            id,
            user,
            bed,
            isYours: id === identityHex,
            signature: previewSignature(bed, previews),
          };
        })
        .filter(zone => zone.isYours || zone.bed.length > 0)
        .sort((a, b) => {
          if (a.isYours !== b.isYours) return a.isYours ? -1 : 1;
          if (a.user.online !== b.user.online) return a.user.online ? -1 : 1;
          return a.user.online
            ? Number(
                a.user.joinedAt.microsSinceUnixEpoch -
                  b.user.joinedAt.microsSinceUnixEpoch,
              )
            : b.user.totalOrders - a.user.totalOrders;
        }),
    [users, byOwner, identityHex, previews],
  );

  return (
    <AppShell
      topLeft={
        <>
          <span className="wordmark">flower-maker</span>
          {(state === "disconnected" || state === "error") && (
            <span className="error-note" role="alert">
              We can't reach the garden. Refresh to try again.
            </span>
          )}
        </>
      }
      topRight={
        <>
          <span className="gardens__online caption">
            {onlineCount} {onlineCount === 1 ? "gardener" : "gardeners"} here
            now
          </span>
          {onToggleChat && (
            <button
              type="button"
              className="shell__nav-btn"
              aria-pressed={chatOpen}
              onClick={onToggleChat}
            >
              Chat
            </button>
          )}
          <button
            type="button"
            className="btn btn--primary"
            onClick={onEnterDesigner}
          >
            Enter your garden
          </button>
        </>
      }
      stageScrollable
      stage={
        <div className="gardens">
          <h1>Gardens</h1>
          <p>Live stems streaming across every gardener's bed.</p>
          <div className="gardens__grid">
            {zones.map(zone => (
              <ZoneCard
                key={zone.id}
                user={zone.user}
                sessions={zone.bed}
                signature={zone.signature}
                previews={previews}
                onEnter={zone.isYours ? onEnterDesigner : undefined}
              />
            ))}
          </div>
        </div>
      }
      drawer={chatDrawer}
    />
  );
}

interface ZoneCardProps {
  user: User;
  sessions: readonly FlowerSession[];
  signature: string;
  previews: PreviewData;
  onEnter: (() => void) | undefined;
}

const ZoneCard = memo(
  function ZoneCard({ user, sessions, previews, onEnter }: ZoneCardProps) {
    const stems = sessions.reduce(
      (sum, session) => sum + session.flowerCount,
      0,
    );
    return (
      <figure className="garden-card">
        <div className="garden-card__art">
          {sessions.length ? (
            <ZonePreview sessions={sessions} {...previews} />
          ) : (
            <span className="garden-card__empty serif">
              Nothing planted yet
            </span>
          )}
          {onEnter && (
            <button
              type="button"
              className="garden-card__enter"
              aria-label="Enter your garden"
              onClick={onEnter}
            />
          )}
        </div>
        <figcaption>
          <h2>{user.name ?? String(user.identity).slice(0, 8)}</h2>
          <div className="garden-card__details caption">
            <span>
              {stems} {stems === 1 ? "stem" : "stems"}
            </span>
            {user.online ? (
              <span className="garden-card__here">
                <span className="dot-online" aria-hidden="true" />
                Here now
              </span>
            ) : (
              "Away"
            )}
          </div>
        </figcaption>
      </figure>
    );
  },
  (prev, next) =>
    prev.signature === next.signature &&
    prev.user.name === next.user.name &&
    prev.user.online === next.user.online &&
    prev.onEnter === next.onEnter,
);
