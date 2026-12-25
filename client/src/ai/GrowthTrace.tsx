import { useLayoutEffect, useRef } from "react";
import type { Growth, GrowInput } from "./growthTypes.ts";

interface GrowthTraceProps {
  growths: readonly Growth[];
  disabled: boolean;
  onInspect: (sid: number) => void;
  onRetry: (input: GrowInput) => void;
  onDismiss: (id: string) => void;
}

function Answers({ answers }: Pick<Growth, "answers">) {
  const ref = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [answers]);
  return (
    <pre
      className="growth-answers mono"
      ref={ref}
      tabIndex={0}
      onScroll={e => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
      }}
    >
      {answers.map(a => `${a.id}: ${a.value}`).join("\n")}
    </pre>
  );
}

function growthAnnouncement(g: Growth) {
  if (g.state === "growing") return `Growing ${g.prompt}.`;
  if (g.state === "done") return `${g.name ?? g.prompt} is ready.`;
  return `Could not grow ${g.prompt}.`;
}

export function GrowthTrace({
  growths,
  disabled,
  onInspect,
  onRetry,
  onDismiss,
}: GrowthTraceProps) {
  return (
    <>
      <div
        className="sr-only"
        aria-live="polite"
        aria-relevant="additions text"
      >
        {growths.map(g => (
          <span key={g.id}>{growthAnnouncement(g)}</span>
        ))}
      </div>
      {growths.length > 0 && (
        <section className="designer-section">
          <h2>Growing now</h2>
          {growths.map(
            ({
              id,
              state,
              sid,
              name,
              prompt,
              templateName,
              answers,
              error,
            }) => (
              <div className="growth-entry" key={id}>
                {state === "growing" ? (
                  <>
                    <p>
                      <span className="growing-dot" /> {prompt}
                    </p>
                    {answers.length > 0 && <Answers answers={answers} />}
                  </>
                ) : (
                  <>
                    <div className="designer-actions">
                      <span className="growth-name serif">
                        {name ?? prompt}
                      </span>
                      {state === "done" && sid !== null && (
                        <button
                          type="button"
                          className="btn btn--sm"
                          onClick={() => onInspect(sid)}
                        >
                          Inspect
                        </button>
                      )}
                      {state === "failed" && (
                        <button
                          type="button"
                          disabled={disabled}
                          className="btn btn--sm"
                          onClick={() => {
                            onRetry({ prompt, templateName });
                            onDismiss(id);
                          }}
                        >
                          Try again
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn--quiet btn--sm"
                        aria-label={`Dismiss ${name ?? prompt}`}
                        onClick={() => onDismiss(id)}
                      >
                        ×
                      </button>
                    </div>
                    {error && <p className="error-note">{error}</p>}
                  </>
                )}
              </div>
            ),
          )}
        </section>
      )}
    </>
  );
}
