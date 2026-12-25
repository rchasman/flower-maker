import type { ReactNode } from "react";

interface AppShellProps {
  topLeft: ReactNode;
  topRight?: ReactNode;
  stage: ReactNode;
  stageScrollable?: boolean;
  drawer?: ReactNode;
  field?: ReactNode;
}

export function AppShell({
  topLeft,
  topRight,
  stage,
  stageScrollable = false,
  drawer,
  field,
}: AppShellProps) {
  return (
    <div className={field ? "shell" : "shell shell--no-field"}>
      <header className="shell__top">
        <div className="shell__top-left">{topLeft}</div>
        {topRight ? <div className="shell__top-right">{topRight}</div> : null}
      </header>
      <main
        className={
          stageScrollable ? "shell__stage shell__stage--scroll" : "shell__stage"
        }
      >
        {stage}
      </main>
      {drawer ?? null}
      {field ? <section className="shell__field">{field}</section> : null}
    </div>
  );
}
