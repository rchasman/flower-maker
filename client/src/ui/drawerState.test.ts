import { describe, expect, it } from "bun:test";
import {
  drawerReducer,
  initialDrawerState,
  type DrawerState,
} from "./drawerState.ts";

describe("drawerReducer", () => {
  it("starts with Grow open on wide screens and closed on narrow screens", () => {
    expect(initialDrawerState(true)).toEqual({
      panel: "grow",
      selectedId: null,
    });
    expect(initialDrawerState(false)).toEqual({
      panel: null,
      selectedId: null,
    });
  });

  it("opens Stems with that specimen when selecting a flower", () => {
    const start = initialDrawerState(true);
    const next = drawerReducer(start, { type: "selectFlower", sid: 42 });
    expect(next).toEqual({
      panel: "stems",
      selectedId: 42,
    });
  });

  it("toggles active panel closed and switches panels cleanly", () => {
    const s1 = drawerReducer(initialDrawerState(true), {
      type: "togglePanel",
      panel: "chat",
    });
    expect(s1.panel).toBe("chat");
    const s2 = drawerReducer(s1, { type: "togglePanel", panel: "chat" });
    expect(s2.panel).toBeNull();
  });

  it("clears selection before closing the drawer on Escape", () => {
    const selected: DrawerState = { panel: "stems", selectedId: 7 };
    const all = drawerReducer(selected, { type: "escape" });
    expect(all).toEqual({ panel: "stems", selectedId: null });
    expect(drawerReducer(all, { type: "escape" })).toEqual(
      initialDrawerState(false),
    );
  });

  it("clears selection when the referenced flower disappears", () => {
    const start: DrawerState = { panel: "stems", selectedId: 10 };
    const next = drawerReducer(start, {
      type: "syncSessions",
      sids: new Set([1, 2]),
    });
    expect(next).toEqual({ panel: "stems", selectedId: null });
  });
});
