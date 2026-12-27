import { useEffect, useRef } from "react";
import type { Growth, GrowInput } from "./growthTypes.ts";

interface GrowthStatusProps {
  growths: readonly Growth[];
  disabled: boolean;
  onRetry: (input: GrowInput) => void;
  onDismiss: (id: string) => void;
}

function Announcement({
  growth: { id, state, name, prompt },
  onDismiss,
}: {
  growth: Growth;
  onDismiss: GrowthStatusProps["onDismiss"];
}) {
  const dismiss = useRef(onDismiss);
  useEffect(() => {
    dismiss.current = onDismiss;
  }, [onDismiss]);
  useEffect(() => {
    if (state !== "done") return;
    const timer = setTimeout(() => dismiss.current(id), 4000);
    return () => clearTimeout(timer);
  }, [id, state]);

  if (state === "growing") return <span>{`Growing ${prompt}.`}</span>;
  if (state === "done") return <span>{`${name ?? prompt} is ready.`}</span>;
  return <span>{`Could not grow ${prompt}.`}</span>;
}

export function GrowthStatus({
  growths,
  disabled,
  onRetry,
  onDismiss,
}: GrowthStatusProps) {
  const failures = growths.filter(g => g.state === "failed");
  const newest = failures[0];
  return (
    <>
      <div
        className="sr-only"
        aria-live="polite"
        aria-relevant="additions text"
      >
        {growths.map(g => (
          <Announcement key={g.id} growth={g} onDismiss={onDismiss} />
        ))}
      </div>
      <div className="growth-dock">
        {newest && (
          <div className="growth-dock__card">
            <p>Could not grow {newest.prompt}.</p>
            {newest.error && <p className="error-note">{newest.error}</p>}
            <div className="designer-actions">
              <button
                type="button"
                className="btn btn--sm"
                disabled={disabled}
                onClick={() => {
                  onRetry({
                    prompt: newest.prompt,
                    templateName: newest.templateName,
                  });
                  onDismiss(newest.id);
                }}
              >
                Try again
              </button>
              {failures.length > 1 && (
                <span className="caption">+{failures.length - 1} more</span>
              )}
              <button
                type="button"
                className="btn btn--quiet btn--sm"
                aria-label={`Dismiss ${newest.prompt}`}
                onClick={() => onDismiss(newest.id)}
              >
                ×
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
