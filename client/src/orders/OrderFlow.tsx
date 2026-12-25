import { useState } from "react";
import { arrangementLevelKey } from "../data/arrangementLevels.ts";
import { parseSpec } from "../lib/utils.ts";
import type { FlowerSession } from "../spacetime/types.ts";

interface OrderFlowProps {
  session: FlowerSession;
  specYaml?: string;
  onOrder?: (payload: unknown) => void;
}

export function OrderFlow({ session, specYaml, onOrder }: OrderFlowProps) {
  const [payload, setPayload] = useState<unknown>();
  const [ordering, setOrdering] = useState(false);
  const [failed, setFailed] = useState(false);

  async function order() {
    setOrdering(true);
    setFailed(false);
    setPayload(undefined);
    try {
      const res = await fetch("/api/flower/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: Number(session.id),
          spec: parseSpec(specYaml) ?? {},
          arrangement_level: arrangementLevelKey(
            Number(session.arrangementLevel),
          ),
          flower_count: Number(session.flowerCount),
          generation: Number(session.generation),
          prompt: session.prompt,
        }),
      });
      if (!res.ok) throw new Error(`Order failed (${res.status})`);
      const result: unknown = await res.json();
      setPayload(result);
      onOrder?.(result);
    } catch {
      setFailed(true);
    } finally {
      setOrdering(false);
    }
  }

  return (
    <div className="order-flow">
      <button
        type="button"
        className="btn btn--primary"
        onClick={order}
        disabled={ordering}
      >
        {ordering ? "Ordering…" : "Order this flower"}
      </button>
      {failed && (
        <p className="error-note" role="alert">
          Could not place the order. Please try again.
        </p>
      )}
      {payload !== undefined && (
        <details className="order-details">
          <summary>Order details</summary>
          <pre className="mono">{JSON.stringify(payload, null, 2)}</pre>
        </details>
      )}
    </div>
  );
}
