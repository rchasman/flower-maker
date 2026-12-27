import type { GardenAmbience } from "./ambienceTypes.ts";

const STORAGE_KEY = "flower-maker:sound";

export function loadSoundPreference(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveSoundPreference(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(on));
  } catch {
    // Storage may be blocked in private browsing.
  }
}

interface GardenAudioOptions {
  createContext?: () => AudioContext;
  workletUrl?: string;
}

export function createGardenAudio({
  createContext = () => new AudioContext(),
  workletUrl = `${import.meta.env.BASE_URL ?? "/"}garden-synth.js`,
}: GardenAudioOptions = {}) {
  let enabled = loadSoundPreference();
  let context: AudioContext | undefined;
  let node: AudioWorkletNode | undefined;
  let latest: GardenAmbience | undefined;
  let gainTarget = 0;

  function post() {
    node?.port.postMessage({
      ...latest,
      ember: Number(latest?.ember ?? false),
      gainTarget,
    });
  }

  const page = globalThis.document;
  function unlock() {
    void setEnabled(true);
  }
  function disarm() {
    page?.removeEventListener("pointerdown", unlock, true);
    page?.removeEventListener("keydown", unlock, true);
  }
  if (enabled) {
    page?.addEventListener("pointerdown", unlock, true);
    page?.addEventListener("keydown", unlock, true);
  }

  let generation = 0;
  let destroyed = false;

  let notify: ((enabled: boolean) => void) | undefined;

  async function release() {
    const previous = context;
    context = undefined;
    node?.disconnect();
    node?.port.close();
    node = undefined;
    try {
      await previous?.close();
    } catch {
      // A context may already be closed by the browser.
    }
  }

  async function syncPlayback() {
    const token = ++generation;
    try {
      return await applyPlayback(token);
    } catch {
      if (token !== generation) return enabled;
      enabled = false;
      saveSoundPreference(false);
      void release();
      notify?.(false);
      return false;
    }
  }

  async function applyPlayback(token: number) {
    if (!enabled || page?.hidden) {
      gainTarget = 0;
      if (!node) {
        await release();
      } else {
        post();
        await new Promise<void>(resolve => setTimeout(resolve, 160));
        if (generation === token) await context?.suspend();
      }
      return enabled;
    }
    gainTarget = 1;
    if (context && node) {
      post();
      await context.resume();
      return enabled;
    }
    if (context) void release();
    const ctx = createContext();
    context = ctx;
    // Keep resume inside the gesture. Turn synchronous module errors into
    // rejections too, so both operations always have a rejection handler.
    const load = async () => ctx.audioWorklet.addModule(workletUrl);
    await Promise.all([ctx.resume(), load()]);
    if (generation !== token) return enabled;
    node = new AudioWorkletNode(ctx, "garden-synth", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    post();
    node.connect(ctx.destination);
    return enabled;
  }

  function visibilityChanged() {
    if (enabled) void syncPlayback();
  }

  async function setEnabled(
    next: boolean,
    onStateChange?: (enabled: boolean) => void,
  ) {
    if (destroyed) return false;
    disarm();
    page?.addEventListener("visibilitychange", visibilityChanged);
    notify = onStateChange;
    enabled = next;
    saveSoundPreference(next);
    return syncPlayback();
  }

  return {
    isEnabled: () => enabled,
    setEnabled,
    update(ambience: GardenAmbience) {
      latest = ambience;
      post();
    },
    destroy() {
      destroyed = true;
      enabled = false;
      generation++;
      page?.removeEventListener("visibilitychange", visibilityChanged);
      disarm();
      void release();
    },
  };
}
