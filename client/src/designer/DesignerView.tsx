import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  loadLightMode,
  saveLightMode,
  type LightMode,
} from "../botanical/lighting.ts";
import { useFlowerGrowth } from "../ai/useFlowerGrowth.ts";
import {
  loadWindPreset,
  saveWindPreset,
  WIND_SPEEDS,
  type WindPreset,
} from "../data/wind.ts";
import { useSession } from "../session/SessionProvider.tsx";
import { DEFAULT_MODEL } from "../settings/ModelPicker.tsx";
import { ChatPanel } from "../social/ChatPanel.tsx";
import {
  inheritedMeta,
  overridesBySession,
  type ArrangementMeta,
} from "../spacetime/arrangements.ts";
import {
  handleMerge,
  isMySession,
  toServerPosition,
  wireToWasm,
} from "../spacetime/bridge.ts";
import {
  useFlowerSessions,
  useFlowerSpecs,
  usePartOverrides,
} from "../spacetime/hooks.ts";
import { isVariant } from "../spacetime/types.ts";
import { AppShell } from "../ui/AppShell.tsx";
import { Drawer } from "../ui/Drawer.tsx";
import {
  drawerReducer,
  initialDrawerState,
  type DrawerPanel,
} from "../ui/drawerState.ts";
import { loadWasm, type GardenSim } from "../wasm/loader.ts";
import { startLoop, stopLoop } from "../wasm/loop.ts";
import { constituentsFrom } from "./ConstituentList.tsx";
import { FieldBar } from "./FieldBar.tsx";
import { FlowerCanvas, type FlowerCanvasHandle } from "./FlowerCanvas.tsx";
import { GrowPanel } from "./GrowPanel.tsx";
import { SpecimenPanel } from "./SpecimenPanel.tsx";
import { StemsPanel } from "./StemsPanel.tsx";
import "./designer.css";

interface DesignerViewProps {
  onBackToGrid: () => void;
  chatDraft: string;
  onChatDraftChange: (value: string) => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export function DesignerView({
  onBackToGrid,
  chatDraft,
  onChatDraftChange,
}: DesignerViewProps) {
  const { conn } = useSession();
  const sessions = useFlowerSessions(conn);
  const specs = useFlowerSpecs(conn);
  const partOverrides = usePartOverrides(conn);

  const [drawer, dispatchDrawer] = useReducer(drawerReducer, null, () =>
    initialDrawerState(
      typeof window !== "undefined" ? window.innerWidth >= 1024 : true,
    ),
  );
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [lightMode, setLightMode] = useState<LightMode>(loadLightMode);
  const [windPreset, setWindPreset] = useState<WindPreset>(loadWindPreset);

  const simRef = useRef<GardenSim | null>(null);
  const canvasRef = useRef<FlowerCanvasHandle>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const mergingRef = useRef<Set<number>>(new Set());

  const ownSessions = useMemo(
    () =>
      sessions.filter(s => isMySession(s) && isVariant(s.status, "Designing")),
    [sessions],
  );

  const ownSessionIds = useMemo(
    () => new Set(ownSessions.map(s => Number(s.id))),
    [ownSessions],
  );

  useEffect(() => {
    dispatchDrawer({ type: "syncSessions", sids: ownSessionIds });
  }, [ownSessionIds]);

  const handleSpecMapChange = useCallback(
    (map: Map<number, string>, ontogeny?: ReadonlyMap<number, number>) => {
      if (ontogeny) canvasRef.current?.setOntogeny(ontogeny);
      canvasRef.current?.setSpecMap(map);
    },
    [],
  );

  const {
    growths,
    activeCount,
    grow,
    dismissGrowth,
    specMap: specBySessionId,
  } = useFlowerGrowth({
    conn,
    model,
    ownSessions,
    specs,
    overrides: partOverrides,
    onSpecMapChange: handleSpecMapChange,
  });

  const overridesMap = useMemo(
    () => overridesBySession(partOverrides),
    [partOverrides],
  );

  const arrangementMetaMap = useMemo(() => {
    const map = new Map<number, ArrangementMeta | null>();
    for (const s of ownSessions) {
      map.set(Number(s.id), inheritedMeta(String(s.id), overridesMap));
    }
    return map;
  }, [ownSessions, overridesMap]);

  const stemCount = useMemo(
    () =>
      ownSessions.reduce(
        (sum, s) => sum + Math.max(1, Number(s.flowerCount) || 1),
        0,
      ),
    [ownSessions],
  );

  const handleLightChange = useCallback((next: LightMode) => {
    setLightMode(next);
    saveLightMode(next);
  }, []);

  const handleWindChange = useCallback((next: WindPreset) => {
    setWindPreset(next);
    saveWindPreset(next);
  }, []);

  // Wire SpacetimeDB and WASM physics loop once connected
  useEffect(() => {
    if (!conn) return;
    let cancelled = false;
    let unwire: (() => void) | undefined;

    void loadWasm().then(sim => {
      if (cancelled) return;
      simRef.current = sim;
      unwire = wireToWasm(conn, sim, {
        setArrangement: (sid, flowers, meta) =>
          canvasRef.current?.setArrangement(sid, flowers, meta),
      });
      startLoop(sim, (pool, count) => {
        canvasRef.current?.updateFlowers(pool, count);
      });
    });

    return () => {
      cancelled = true;
      unwire?.();
      stopLoop();
      simRef.current = null;
    };
  }, [conn]);

  const merge = useCallback(
    (sidA: number, sidB: number, at: [number, number] | null) => {
      const merging = mergingRef.current;
      if (!conn || merging.has(sidA) || merging.has(sidB)) {
        simRef.current?.hold(BigInt(sidA), false);
        return;
      }
      merging.add(sidA);
      merging.add(sidB);
      void handleMerge(conn, sidA, sidB, at)
        .catch(() => false)
        .then(merged => {
          if (!merged) simRef.current?.hold(BigInt(sidA), false);
        })
        .finally(() => {
          merging.delete(sidA);
          merging.delete(sidB);
        });
    },
    [conn],
  );

  const handleMergeDrop = useCallback(
    (dragSid: number, targetSid: number, x: number, y: number) =>
      merge(dragSid, targetSid, toServerPosition(x, y)),
    [merge],
  );

  const handleFeedCombine = useCallback(
    (source: number, target: number) => {
      dispatchDrawer({ type: "finishCombine" });
      merge(source, target, null);
    },
    [merge],
  );

  const handleFlowerDrag = useCallback((sid: number, x: number, y: number) => {
    simRef.current?.set_body_position(BigInt(sid), x, y);
  }, []);

  const handleFlowerHold = useCallback((sid: number, held: boolean) => {
    simRef.current?.hold(BigInt(sid), held);
  }, []);

  const handleFlowerDragEnd = useCallback(
    (sid: number, x: number, y: number) => {
      const [nx, ny] = toServerPosition(x, y);
      void conn?.reducers.updatePosition({
        sessionId: BigInt(sid),
        x: nx,
        y: ny,
      });
    },
    [conn],
  );

  const handleFlowerClick = useCallback(
    (sid: number) => {
      if (drawer.combineSource !== null) {
        if (drawer.combineSource !== sid) {
          handleFeedCombine(drawer.combineSource, sid);
        } else {
          dispatchDrawer({ type: "cancelCombine" });
        }
        return;
      }
      dispatchDrawer({ type: "selectFlower", sid });
    },
    [drawer.combineSource, handleFeedCombine],
  );

  const handleDelete = useCallback(
    (sid: number) => {
      if (!conn) return;
      void conn.reducers.deleteSession({ sessionId: BigInt(sid) });
      if (drawer.selectedId === sid) {
        dispatchDrawer({ type: "clearSelection" });
      }
    },
    [conn, drawer.selectedId],
  );

  const handleSplitConstituent = useCallback(
    (sid: number, index: number) => {
      if (!conn) return;
      void conn.reducers.splitConstituent({
        sessionId: BigInt(sid),
        constituentIndex: index,
      });
    },
    [conn],
  );

  const handleRemoveConstituent = useCallback(
    (sid: number, index: number) => {
      if (!conn) return;
      void conn.reducers.removeConstituent({
        sessionId: BigInt(sid),
        constituentIndex: index,
      });
    },
    [conn],
  );

  const openGrowAndFocus = useCallback(() => {
    dispatchDrawer({ type: "openPanel", panel: "grow" });
    requestAnimationFrame(() => promptRef.current?.focus());
  }, []);

  // Keyboard shortcuts: Escape cascades; G opens Grow; Delete/Backspace works only on stage or body
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        dispatchDrawer({ type: "escape" });
        return;
      }
      if (isEditableElement(e.target)) return;
      if (
        (e.key === "g" || e.key === "G") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        openGrowAndFocus();
        return;
      }
      if (
        (e.key === "Delete" || e.key === "Backspace") &&
        drawer.selectedId !== null &&
        (e.target === document.body ||
          (e.target instanceof Node && stageRef.current?.contains(e.target)))
      ) {
        e.preventDefault();
        handleDelete(drawer.selectedId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawer.selectedId, handleDelete, openGrowAndFocus]);

  const selectedSession = useMemo(
    () =>
      drawer.selectedId !== null
        ? (ownSessions.find(s => Number(s.id) === drawer.selectedId) ?? null)
        : null,
    [ownSessions, drawer.selectedId],
  );

  const selectedConstituents = useMemo(() => {
    if (!selectedSession) return [];
    const rows = overridesMap.get(String(selectedSession.id)) ?? [];
    return constituentsFrom(rows);
  }, [selectedSession, overridesMap]);

  const navItems: readonly { id: DrawerPanel; label: string }[] = [
    { id: "grow", label: "Grow" },
    { id: "stems", label: "Stems" },
    { id: "chat", label: "Chat" },
  ];

  const drawerNode = (() => {
    if (drawer.panel === "grow") {
      return (
        <Drawer title="Grow" onClose={() => dispatchDrawer({ type: "close" })}>
          <GrowPanel
            model={model}
            onModelChange={setModel}
            disabled={!conn}
            growths={growths}
            onGrow={grow}
            onInspect={sid => dispatchDrawer({ type: "selectFlower", sid })}
            onDismissGrowth={dismissGrowth}
            promptRef={promptRef}
          />
        </Drawer>
      );
    }
    if (drawer.panel === "stems") {
      if (selectedSession) {
        const sid = Number(selectedSession.id);
        return (
          <Drawer
            title="Specimen"
            onClose={() => dispatchDrawer({ type: "close" })}
          >
            <SpecimenPanel
              session={selectedSession}
              specYaml={specBySessionId.get(sid)}
              constituents={selectedConstituents}
              arrangementMeta={arrangementMetaMap.get(sid)}
              onBackToAll={() => dispatchDrawer({ type: "clearSelection" })}
              onCombine={id =>
                dispatchDrawer({ type: "startCombine", sid: id })
              }
              onDelete={handleDelete}
              onSplitConstituent={handleSplitConstituent}
              onRemoveConstituent={handleRemoveConstituent}
            />
          </Drawer>
        );
      }
      return (
        <Drawer title="Stems" onClose={() => dispatchDrawer({ type: "close" })}>
          <StemsPanel
            sessions={ownSessions}
            specBySessionId={specBySessionId}
            overridesBySessionId={overridesMap}
            arrangementMetaMap={arrangementMetaMap}
            selectedId={drawer.selectedId}
            combineSource={drawer.combineSource}
            onSelect={sid => dispatchDrawer({ type: "selectFlower", sid })}
            onStartCombine={sid =>
              dispatchDrawer({ type: "startCombine", sid })
            }
            onCancelCombine={() => dispatchDrawer({ type: "cancelCombine" })}
            onCombine={handleFeedCombine}
            onDelete={handleDelete}
            onSplitConstituent={handleSplitConstituent}
            onRemoveConstituent={handleRemoveConstituent}
          />
        </Drawer>
      );
    }
    if (drawer.panel === "chat") {
      return (
        <ChatPanel
          onClose={() => dispatchDrawer({ type: "close" })}
          draft={chatDraft}
          onDraftChange={onChatDraftChange}
        />
      );
    }
    return null;
  })();

  return (
    <AppShell
      topLeft={
        <>
          <span className="wordmark">flower-maker</span>
          <button
            type="button"
            className="btn btn--quiet"
            onClick={onBackToGrid}
          >
            ← Gardens
          </button>
        </>
      }
      topRight={
        <nav className="shell__nav" aria-label="Garden panels">
          {navItems.map(item => (
            <button
              key={item.id}
              type="button"
              className="shell__nav-btn"
              aria-pressed={drawer.panel === item.id}
              onClick={() =>
                dispatchDrawer({ type: "togglePanel", panel: item.id })
              }
            >
              {item.label}
              {item.id === "grow" && activeCount > 0 ? (
                <span className="growing-dot" aria-hidden="true" />
              ) : null}
            </button>
          ))}
        </nav>
      }
      stage={
        <div ref={stageRef} className="app-view" tabIndex={-1}>
          <FlowerCanvas
            ref={canvasRef}
            lightMode={lightMode}
            selectedId={drawer.selectedId}
            windSpeed={WIND_SPEEDS[windPreset]}
            onFlowerClick={handleFlowerClick}
            onFlowerDrag={handleFlowerDrag}
            onFlowerHold={handleFlowerHold}
            onFlowerDragEnd={handleFlowerDragEnd}
            onMergeDrop={handleMergeDrop}
          />
        </div>
      }
      drawer={drawerNode}
      field={
        <FieldBar
          lightMode={lightMode}
          onLightChange={handleLightChange}
          windPreset={windPreset}
          onWindChange={handleWindChange}
          stemCount={stemCount}
          growingCount={activeCount}
          onOpenGrow={openGrowAndFocus}
        />
      }
    />
  );
}
