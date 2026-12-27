import type { ConnectionState } from "../spacetime/connection.ts";

export type LoadStage = "session" | "connecting" | "claiming" | "error";

interface LoadStageInput {
  authRestoring: boolean;
  isAuthenticated: boolean;
  returningSession?: boolean;
  state: ConnectionState;
  claimPending: boolean;
}

/**
 * The stage a returning or signed-in visitor waits on, or null when nothing is
 * pending and the ordinary landing belongs on screen. Auth restores from
 * storage before reporting the visitor as signed in, so `authRestoring` comes
 * first: without it a returning visitor sees the public landing flash on load.
 */
export function signedInLoadStage({
  authRestoring,
  isAuthenticated,
  returningSession = false,
  state,
  claimPending,
}: LoadStageInput): LoadStage | null {
  if (authRestoring) return "session";
  if (!isAuthenticated && !returningSession) return null;
  if (state === "error") return "error";
  if (state !== "connected") return "connecting";
  if (isAuthenticated && claimPending) return "claiming";
  return null;
}

export type LandingGate = "connecting" | "entry" | "error";

/** What the opening invitation displays below the headline. */
export function landingGateState(
  state: ConnectionState,
  hasConnection: boolean,
): LandingGate {
  if (state === "connected" && hasConnection) return "entry";
  if (state === "connecting") return "connecting";
  return "error";
}

/** Whether a visitor should remain admitted into the garden. */
export function shouldAdmitVisitor(
  previouslyAdmitted: boolean,
  loadStage: LoadStage | null,
  userName: string | null | undefined,
): boolean {
  if (previouslyAdmitted) return true;
  return !loadStage && Boolean(userName);
}

/** Whether changing OIDC state requires tearing down an existing socket. */
export function shouldReconnectForAuth(
  previousAccountKey: string | null,
  nextAccountKey: string,
  hasOidcToken: boolean,
): boolean {
  return (
    previousAccountKey !== null &&
    previousAccountKey !== nextAccountKey &&
    hasOidcToken
  );
}
