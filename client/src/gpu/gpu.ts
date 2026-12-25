export interface Gpu {
  readonly gpu: GPUDevice;
}

let shared: Promise<Gpu> | undefined;

// One device for every canvas on the page. Rejects on browsers without WebGPU.
export const getGpu = (): Promise<Gpu> => {
  if (!shared) {
    const pending = (async (): Promise<Gpu> => {
      if (typeof navigator === "undefined" || !navigator.gpu) {
        throw new Error("WebGPU is unavailable in this browser");
      }
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) {
        throw new Error("No WebGPU adapter available");
      }
      const device = await adapter.requestDevice();
      void device.lost.then(() => {
        if (shared === pending) shared = undefined;
      });
      return { gpu: device };
    })().catch(error => {
      if (shared === pending) shared = undefined;
      throw error;
    });
    shared = pending;
  }
  return shared;
};
