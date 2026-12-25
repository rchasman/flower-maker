import { useState, type ReactNode } from "react";
import { useAuth } from "react-oidc-context";
import { useSession } from "../session/SessionProvider.tsx";
import { AssemblyLineCanvas } from "./AssemblyLineCanvas.tsx";
import { SignedInLoader } from "./SignedInLoader.tsx";
import { signedInLoadStage } from "./loadStage.ts";
import "./landing.css";

interface LandingProps {
  children: ReactNode;
}

const MAX_NAME_LENGTH = 32;

export function Landing({ children }: LandingProps) {
  const { state, conn, myUser, authRestoring, claimPending } = useSession();
  const auth = useAuth();
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStage = signedInLoadStage({
    authRestoring,
    isAuthenticated: auth.isAuthenticated,
    state,
    claimPending,
  });

  // Wait for the signed-in identity before admitting a named visitor.
  if (!loadStage && myUser?.name) return <>{children}</>;

  const connected = state === "connected" && conn !== null;
  const handleSubmit = async () => {
    const trimmed = draft.trim();
    if (!connected || submitting || !trimmed) return;
    if (trimmed.length > MAX_NAME_LENGTH) {
      setError(`Names are ${MAX_NAME_LENGTH} characters at most.`);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await conn.reducers.setName({ name: trimmed });
    } catch {
      setError("We couldn't save your name. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="landing">
      <div className="landing__scene">
        <AssemblyLineCanvas />
        <header className="landing__header">
          <span className="wordmark">flower-maker</span>
          {!loadStage && !auth.isAuthenticated && (
            <button
              type="button"
              className="btn btn--quiet"
              onClick={() => auth.signinRedirect()}
            >
              Sign in
            </button>
          )}
        </header>
        {loadStage ? (
          <SignedInLoader
            stage={loadStage}
            greeting={oidcGreeting(auth.user)}
          />
        ) : (
          <section className="invitation">
            <p className="invitation__kicker">
              A multiplayer flower streaming garden
            </p>
            <h1>Stream flowers into a realtime multiplayer garden.</h1>
            <p className="invitation__body">
              Every stem is generated from real botany as you watch, and grows
              live beside what everyone else is streaming in.
            </p>
            <form
              className="invitation__form"
              onSubmit={event => {
                event.preventDefault();
                void handleSubmit();
              }}
            >
              <label htmlFor="gardener-name" className="field-label">
                Your name
              </label>
              <div className="invitation__entry">
                <input
                  id="gardener-name"
                  className="field"
                  autoComplete="nickname"
                  value={draft}
                  onChange={event => setDraft(event.target.value)}
                  maxLength={MAX_NAME_LENGTH}
                  autoFocus
                  required
                  readOnly={submitting}
                />
                <button
                  type="submit"
                  disabled={!connected || submitting || !draft.trim()}
                  className="btn btn--primary"
                >
                  Enter the garden
                </button>
              </div>
            </form>
            {state === "connecting" && (
              <p role="status">Connecting to the garden</p>
            )}
            {(state === "disconnected" || state === "error") && (
              <p className="error-note" role="alert">
                We can't reach the garden. Refresh to try again.
              </p>
            )}
            {connected && error && (
              <p className="error-note" role="alert">
                {error}
              </p>
            )}
          </section>
        )}
      </div>
    </main>
  );
}

function oidcGreeting(
  user: { profile?: Record<string, unknown> } | null | undefined,
): string | null {
  const profile = user?.profile;
  if (!profile) return null;
  const name = profile.name ?? profile.preferred_username ?? profile.email;
  return typeof name === "string" && name.length > 0 ? name : null;
}
