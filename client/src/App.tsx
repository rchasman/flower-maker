import { lazy, Suspense, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { SessionProvider } from "./session/SessionProvider.tsx";
import { Landing } from "./landing/Landing.tsx";
import { FlowerGrid } from "./homepage/FlowerGrid.tsx";
import { ChatPanel } from "./social/ChatPanel.tsx";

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
          <AnimatePresence mode="wait">
            {view === "grid" ? (
              <motion.div
                key="grid"
                className="app-view"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
              >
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
              </motion.div>
            ) : (
              <motion.div
                key="designer"
                className="app-view"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
              >
                <Suspense fallback={<div className="app-view" />}>
                  <DesignerView
                    onBackToGrid={() => setView("grid")}
                    chatDraft={chatDraft}
                    onChatDraftChange={setChatDraft}
                  />
                </Suspense>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </Landing>
    </SessionProvider>
  );
}
