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
      combineSource: null,
    });
    expect(initialDrawerState(false)).toEqual({
      panel: null,
      selectedId: null,
      combineSource: null,
    });
  });

  it("opens Stems with that specimen when selecting a flower", () => {
    const start = initialDrawerState(true);
    const next = drawerReducer(start, { type: "selectFlower", sid: 42 });
    expect(next).toEqual({
      panel: "stems",
      selectedId: 42,
      combineSource: null,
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

  it("handles Escape in order: cancel combine, clear selection, close drawer", () => {
    let s: DrawerState = { panel: "stems", selectedId: 7, combineSource: 7 };
    s = drawerReducer(s, { type: "escape" });
    expect(s).toEqual({ panel: "stems", selectedId: 7, combineSource: null });
    s = drawerReducer(s, { type: "escape" });
    expect(s).toEqual({
      panel: "stems",
      selectedId: null,
      combineSource: null,
    });
    s = drawerReducer(s, { type: "escape" });
    expect(s).toEqual({ panel: null, selectedId: null, combineSource: null });
  });

  it("clears selection and combineSource when the referenced flower disappears", () => {
    const start: DrawerState = {
      panel: "stems",
      selectedId: 10,
      combineSource: 11,
    };
    const next = drawerReducer(start, {
      type: "syncSessions",
      sids: new Set([1, 2, 11]),
    });
    expect(next).toEqual({
      panel: "stems",
      selectedId: null,
      combineSource: 11,
    });
    const afterBoth = drawerReducer(next, {
      type: "syncSessions",
      sids: new Set([1, 2]),
    });
    expect(afterBoth).toEqual({
      panel: "stems",
      selectedId: null,
      combineSource: null,
    });
  });
});
