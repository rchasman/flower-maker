export type DrawerPanel = "grow" | "stems" | "chat";

export type DrawerState = {
  panel: DrawerPanel | null;
  selectedId: number | null;
};

export type DrawerAction =
  | { type: "togglePanel"; panel: DrawerPanel }
  | { type: "openPanel"; panel: DrawerPanel }
  | { type: "close" }
  | { type: "selectFlower"; sid: number }
  | { type: "clearSelection" }
  | { type: "escape" }
  | { type: "syncSessions"; sids: ReadonlySet<number> };

export function initialDrawerState(wideScreen: boolean): DrawerState {
  return {
    panel: wideScreen ? "grow" : null,
    selectedId: null,
  };
}

export function drawerReducer(
  state: DrawerState,
  action: DrawerAction,
): DrawerState {
  switch (action.type) {
    case "togglePanel": {
      if (state.panel === action.panel) {
        return { ...state, panel: null };
      }
      return { ...state, panel: action.panel };
    }
    case "openPanel":
      return { ...state, panel: action.panel };
    case "close":
      return { ...state, panel: null };
    case "selectFlower":
      return {
        panel: "stems",
        selectedId: action.sid,
      };
    case "clearSelection":
      return { ...state, selectedId: null };
    case "escape": {
      if (state.selectedId !== null) {
        return { ...state, selectedId: null };
      }
      if (state.panel !== null) {
        return { ...state, panel: null };
      }
      return state;
    }
    case "syncSessions": {
      const selectedGone =
        state.selectedId !== null && !action.sids.has(state.selectedId);
      return selectedGone ? { ...state, selectedId: null } : state;
    }
  }
}
