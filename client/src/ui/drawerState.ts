export type DrawerPanel = "grow" | "stems" | "chat";

export type DrawerState = {
  panel: DrawerPanel | null;
  selectedId: number | null;
  combineSource: number | null;
};

export type DrawerAction =
  | { type: "togglePanel"; panel: DrawerPanel }
  | { type: "openPanel"; panel: DrawerPanel }
  | { type: "close" }
  | { type: "selectFlower"; sid: number }
  | { type: "clearSelection" }
  | { type: "startCombine"; sid: number }
  | { type: "cancelCombine" }
  | { type: "finishCombine" }
  | { type: "escape" }
  | { type: "syncSessions"; sids: ReadonlySet<number> };

export function initialDrawerState(wideScreen: boolean): DrawerState {
  return {
    panel: wideScreen ? "grow" : null,
    selectedId: null,
    combineSource: null,
  };
}

export function drawerReducer(
  state: DrawerState,
  action: DrawerAction,
): DrawerState {
  switch (action.type) {
    case "togglePanel": {
      if (state.panel === action.panel) {
        return { ...state, panel: null, combineSource: null };
      }
      return { ...state, panel: action.panel };
    }
    case "openPanel":
      return { ...state, panel: action.panel };
    case "close":
      return { ...state, panel: null, combineSource: null };
    case "selectFlower":
      return {
        panel: "stems",
        selectedId: action.sid,
        combineSource: null,
      };
    case "clearSelection":
      return { ...state, selectedId: null, combineSource: null };
    case "startCombine":
      return {
        panel: "stems",
        selectedId: state.selectedId,
        combineSource: action.sid,
      };
    case "cancelCombine":
      return { ...state, combineSource: null };
    case "finishCombine":
      return { ...state, combineSource: null };
    case "escape": {
      if (state.combineSource !== null) {
        return { ...state, combineSource: null };
      }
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
      const combineGone =
        state.combineSource !== null && !action.sids.has(state.combineSource);
      if (!selectedGone && !combineGone) return state;
      return {
        ...state,
        selectedId: selectedGone ? null : state.selectedId,
        combineSource: combineGone ? null : state.combineSource,
      };
    }
  }
}
