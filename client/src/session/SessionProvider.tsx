import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "react-oidc-context";
import { hasStoredOidcSession } from "../auth/oidcConfig.ts";
import { shouldReconnectForAuth } from "../landing/loadStage.ts";
import { useSpacetimeDB, useUsers } from "../spacetime/hooks.ts";
import {
  getMyIdentity,
  getSavedAnonIdentityHex,
  getSavedGardenerName,
  hasSavedAnonToken,
  saveGardenerName,
  clearSavedAnonIdentity,
  disconnect,
} from "../spacetime/connection.ts";
import type { ConnectionState } from "../spacetime/connection.ts";
import type { DbConnection, User } from "../spacetime/types.ts";

interface SessionContext {
  state: ConnectionState;
  conn: DbConnection | null;
  identityHex: string | null;
  myUser: User | null;
  /** A visitor with a stored OIDC session, which auth has yet to rehydrate. */
  authRestoring: boolean;
  /** A visitor who already had a saved garden token on page load. */
  returningSession: boolean;
  /** Saved display name from a prior visit, for greeting while reconnecting. */
  savedName: string | null;
  /** A signed-in visitor whose anonymous flowers are still being claimed. */
  claimPending: boolean;
}

const Ctx = createContext<SessionContext>({
  state: "disconnected",
  conn: null,
  identityHex: null,
  myUser: null,
  authRestoring: false,
  returningSession: false,
  savedName: null,
  claimPending: false,
});

const CLAIM_TIMEOUT_MS = 6000;

function identityStr(id: unknown): string | null {
  if (!id) return null;
  if (typeof id === "string") return id;
  if (
    typeof id === "object" &&
    "toHexString" in id &&
    typeof id.toHexString === "function"
  ) {
    const hex: unknown = id.toHexString();
    return typeof hex === "string" ? hex : null;
  }
  return null;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const oidcToken = auth.user?.id_token;
  const oidcSubject =
    typeof auth.user?.profile.sub === "string"
      ? auth.user.profile.sub
      : undefined;
  const authAccountKey = oidcToken
    ? `oidc:${oidcSubject ?? "signed-in"}`
    : "anon";
  const connectedAccountKey = useRef<string | null>(null);
  const lastKnownUser = useRef<User | null>(null);
  const claimAttempted = useRef(false);
  // Read before connect() writes a fresh anonymous token for a first-time visitor.
  const returningSession = useRef(hasSavedAnonToken());
  const savedName = useRef(getSavedGardenerName());
  // Read before the claim clears it, so the loading screen knows a claim is due.
  const claimDue = useRef(getSavedAnonIdentityHex() !== null);
  const [claimGaveUp, setClaimGaveUp] = useState(false);

  // Only tear down the socket when upgrading from anonymous to OIDC (or changing
  // OIDC account), never on a routine silent token refresh for the same user.
  useEffect(() => {
    const previous = connectedAccountKey.current;
    connectedAccountKey.current = authAccountKey;
    if (shouldReconnectForAuth(previous, authAccountKey, Boolean(oidcToken))) {
      lastKnownUser.current = null;
      disconnect();
    }
  }, [authAccountKey, oidcToken]);

  const { state, conn } = useSpacetimeDB(oidcToken);
  const users = useUsers(conn);

  // After connecting with OIDC, claim the anonymous identity if one was saved
  useEffect(() => {
    if (!conn || !oidcToken || state !== "connected" || claimAttempted.current)
      return;

    const anonHex = getSavedAnonIdentityHex();
    if (!anonHex) return;

    claimAttempted.current = true;
    console.log("[auth] claiming anonymous identity:", anonHex);
    void conn.reducers.claimAnonymousIdentity({ anonToken: anonHex });
    clearSavedAnonIdentity();
  }, [conn, oidcToken, state]);

  const identityHex =
    state === "connected" ? identityStr(getMyIdentity()) : null;

  // Read the applied cache synchronously on the first connected render so a
  // returning named visitor never flashes the name entry before useTable flushes.
  const syncedUsers =
    users.length > 0 || !conn ? users : [...conn.db.user.iter()];

  const liveUser = identityHex
    ? (syncedUsers.find(u => identityStr(u.identity) === identityHex) ?? null)
    : null;
  if (liveUser) lastKnownUser.current = liveUser;
  const myUser = state === "connected" ? liveUser : lastKnownUser.current;

  const claimPending =
    auth.isAuthenticated && claimDue.current && !myUser && !claimGaveUp;

  // Cache the gardener name once known so future reloads can greet them personally.
  useEffect(() => {
    if (myUser?.name) {
      saveGardenerName(myUser.name);
      savedName.current = myUser.name;
    }
  }, [myUser?.name]);

  // A claim that never lands must fall through to the name gate, not hang.
  useEffect(() => {
    if (!claimPending) return;
    const timer = setTimeout(() => setClaimGaveUp(true), CLAIM_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [claimPending]);

  return (
    <Ctx.Provider
      value={{
        state,
        conn,
        identityHex,
        myUser,
        authRestoring: auth.isLoading && hasStoredOidcSession(),
        returningSession: returningSession.current,
        savedName: savedName.current,
        claimPending,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useSession() {
  return useContext(Ctx);
}
