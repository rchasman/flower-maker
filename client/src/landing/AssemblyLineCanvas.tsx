import { useEffect, useRef, useState } from "react";

export function AssemblyLineCanvas() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let stopped = false;
    let dispose: (() => void) | undefined;
    function onFallback() {
      if (!stopped) setFallback(true);
    }
    void import("./conveyor/conveyorScene.ts")
      .then(({ mountConveyor }) => {
        if (!stopped) dispose = mountConveyor(host, { onFallback });
      })
      .catch(onFallback);
    return () => {
      stopped = true;
      dispose?.();
    };
  }, [fallback]);

  if (fallback) {
    return (
      <img
        className="conveyor__fallback"
        src="/art/assembly-line.dither.png"
        alt=""
      />
    );
  }
  return <div ref={hostRef} className="conveyor" aria-hidden="true" />;
}
