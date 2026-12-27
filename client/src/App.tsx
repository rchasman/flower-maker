import { lazy, Suspense, useState } from "react";
import { SessionProvider } from "./session/SessionProvider.tsx";
import { Landing } from "./landing/Landing.tsx";
import { ChatPanel } from "./social/ChatPanel.tsx";

const FlowerGrid = lazy(() =>
  import("./homepage/FlowerGrid.tsx").then(m => ({
    default: m.FlowerGrid,
  })),
);

const DesignerView = lazy(() =>
  import("./designer/DesignerView.tsx").then(m => ({
    default: m.DesignerView,
  })),
);

type View = "grid" | "designer";

export function App() {
  const [view, setView] = useState<View>("grid");
  const [gridChatOpen, setGridChatOpen] = useState(false);
  const [chatDraft, setChatDraft] = useState("");

  return (
    <SessionProvider>
      <Landing>
        <div className="app-view">
          <Suspense fallback={<div className="app-view" />}>
            {view === "grid" ? (
              <div key="grid" className="app-view app-view--enter">
                <FlowerGrid
                  onEnterDesigner={() => setView("designer")}
                  chatOpen={gridChatOpen}
                  onToggleChat={() => setGridChatOpen(open => !open)}
                  chatDrawer={
                    gridChatOpen ? (
                      <ChatPanel
                        onClose={() => setGridChatOpen(false)}
                        draft={chatDraft}
                        onDraftChange={setChatDraft}
                      />
                    ) : null
                  }
                />
              </div>
            ) : (
              <div key="designer" className="app-view app-view--enter">
                <DesignerView
                  onBackToGrid={() => setView("grid")}
                  chatDraft={chatDraft}
                  onChatDraftChange={setChatDraft}
                />
              </div>
            )}
          </Suspense>
        </div>
      </Landing>
    </SessionProvider>
  );
}
