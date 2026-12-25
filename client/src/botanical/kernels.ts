import { fetchBlood, instantiateBloodSync } from "./bloodWasm.ts";
import type { appendAuraMarks } from "./auras.ts";
import type { composeFrame, engravedPlate } from "./canvasPress.ts";
import type { buildMarks } from "./marks.ts";
import type { getSilhouette } from "./silhouette.ts";

// Absent hooks leave the reference paths in use, including for ABI 1.
export interface BotanicalKernels {
  readonly blood?: ReturnType<typeof instantiateBloodSync>;
  readonly silhouette?: typeof getSilhouette;
  readonly engrave?: typeof engravedPlate;
  readonly aura?: typeof appendAuraMarks;
  readonly marks?: typeof buildMarks;
  readonly compose?: typeof composeFrame;
}

let active: BotanicalKernels = {};
let ready: Promise<void> | undefined;

export function getKernels() {
  return active;
}

export async function loadKernels(
  load = fetchBlood,
): Promise<BotanicalKernels> {
  try {
    return { blood: await load() };
  } catch (error) {
    console.warn(
      "Blood unavailable, using TypeScript botanical kernels",
      error,
    );
    return {};
  }
}

export function initKernels(): Promise<void> {
  ready ??= loadKernels().then(kernels => {
    active = kernels;
  });
  return ready;
}

export function installBloodSync(bytes: BufferSource) {
  if (ready) throw new Error("Botanical kernels already initialized");
  active = { blood: instantiateBloodSync(bytes) };
  ready = Promise.resolve();
}
