import type { LoadStage } from "./loadStage.ts";
import "./landing.css";

const STAGES = [
  { key: "session", status: "Restoring your session" },
  { key: "connecting", status: "Connecting to the garden" },
  { key: "claiming", status: "Bringing over your flowers" },
];

interface SignedInLoaderProps {
  stage: LoadStage;
  greeting: string | null;
}

export function SignedInLoader({ stage, greeting }: SignedInLoaderProps) {
  const failed = stage === "error";
  const reached = STAGES.findIndex(step => step.key === stage);

  return (
    <section className="invitation invitation--loader">
      <p className="invitation__greeting serif">
        {greeting ? `Welcome back, ${greeting}` : "Welcome back"}
      </p>
      <h1>Opening your garden.</h1>
      <div
        className="invitation__progress"
        data-failed={failed}
        aria-hidden="true"
      >
        {STAGES.map((step, index) => (
          <span key={step.key} data-reached={index <= reached} />
        ))}
      </div>
      <p role="status" className={failed ? "error-note" : "invitation__status"}>
        {failed
          ? "We can't reach the garden. Refresh to try again."
          : STAGES[reached]?.status}
      </p>
    </section>
  );
}
