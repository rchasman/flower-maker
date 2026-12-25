import { init, type Gpu } from "vgpu";

let shared: Promise<Gpu> | undefined;

// One device for every canvas on the page. Rejects on browsers without WebGPU.
export const getGpu = (): Promise<Gpu> => {
  if (shared) return shared;
  const pending = init();
  shared = pending;
  const clear = () => {
    if (shared === pending) shared = undefined;
  };
  void pending.then(gpu => gpu.gpu.lost.then(clear), clear);
  return pending;
};
