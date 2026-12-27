import { afterEach, expect, test } from "bun:test";
import {
  createGardenAudio,
  loadSoundPreference,
  saveSoundPreference,
} from "./gardenAudio.ts";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function replaceGlobal(name: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  cleanups.push(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  });
}

function browser(load = () => Promise.resolve()) {
  const events: string[] = [];
  const messages: unknown[] = [];
  const page = Object.assign(new EventTarget(), { hidden: false });
  const storage = new Map<string, string>();
  replaceGlobal("document", page);
  replaceGlobal("localStorage", {
    getItem: (key: string) => storage.get(key),
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  class Context {
    constructor() {
      events.push("create");
    }
    audioWorklet = {
      addModule(url: string) {
        events.push(url);
        return load();
      },
    };
    async resume() {
      events.push("resume");
    }
    async suspend() {
      events.push("suspend");
    }
    async close() {
      events.push("close");
    }
  }
  class Worklet {
    port = {
      postMessage(message: unknown) {
        messages.push(message);
      },
      close() {},
    };
    connect() {
      events.push("connect");
    }
    disconnect() {
      events.push("disconnect");
    }
  }
  replaceGlobal("AudioContext", Context);
  replaceGlobal("AudioWorkletNode", Worklet);
  function create() {
    const audio = createGardenAudio({
      createContext: () => new AudioContext(),
      workletUrl: "/test.js",
    });
    cleanups.push(() => audio.destroy());
    return audio;
  }
  return { create, page, events, messages };
}

test("sound defaults off and only an explicit enable starts audio", async () => {
  const { create, page, events } = browser();
  const audio = create();
  expect(audio.isEnabled()).toBe(false);
  page.dispatchEvent(new Event("pointerdown"));
  expect(events).toEqual([]);
  const started = audio.setEnabled(true);
  expect(events).toEqual(["create", "resume", "/test.js"]);
  expect(await started).toBe(true);
  expect(loadSoundPreference()).toBe(true);
});

for (const gesture of ["pointerdown", "keydown"]) {
  test(`saved sound waits for the first ${gesture} and unlocks only once`, async () => {
    const { create, page, events } = browser();
    saveSoundPreference(true);
    const audio = create();
    expect(audio.isEnabled()).toBe(true);
    page.dispatchEvent(new Event("visibilitychange"));
    expect(events).toEqual([]);
    page.dispatchEvent(new Event(gesture));
    page.dispatchEvent(new Event("pointerdown"));
    page.dispatchEvent(new Event("keydown"));
    await Bun.sleep(0);
    expect(events).toEqual(["create", "resume", "/test.js", "connect"]);
  });
}

test("turning off during module load closes immediately and cannot connect late", async () => {
  const load = Promise.withResolvers<void>();
  const { create, events } = browser(() => load.promise);
  const audio = create();
  const start = audio.setEnabled(true);
  const stop = audio.setEnabled(false);
  expect(events.at(-1)).toBe("close");
  load.resolve();
  expect(await stop).toBe(false);
  expect(await start).toBe(false);
  expect(events).not.toContain("connect");
});

test("mute fades before suspension and updates cannot unmute the node", async () => {
  const { create, messages, events } = browser();
  const audio = create();
  const garden = {
    wind: 0.4,
    bees: 0,
    birds: 0,
    frogs: 0,
    blooms: 1,
    ember: true,
  };
  audio.update(garden);
  await audio.setEnabled(true);
  expect(messages.at(-1)).toEqual({ ...garden, ember: 1, gainTarget: 1 });
  const muted = audio.setEnabled(false);
  expect(messages.at(-1)).toMatchObject({ gainTarget: 0 });
  audio.update({ ...garden, ember: false });
  expect(messages.at(-1)).toMatchObject({ gainTarget: 0, ember: 0 });
  expect(events).not.toContain("suspend");
  await muted;
  expect(events.at(-1)).toBe("suspend");
});

test("visibility changes fade and suspend, then resume only when enabled", async () => {
  const { create, page, events, messages } = browser();
  const audio = create();
  await audio.setEnabled(true);
  function hide(hidden: boolean) {
    page.hidden = hidden;
    page.dispatchEvent(new Event("visibilitychange"));
  }
  hide(true);
  expect(messages.at(-1)).toMatchObject({ gainTarget: 0 });
  expect(events).not.toContain("suspend");
  await Bun.sleep(180);
  expect(events.at(-1)).toBe("suspend");
  expect(audio.isEnabled()).toBe(true);
  hide(false);
  await Bun.sleep(0);
  expect(events.at(-1)).toBe("resume");
  expect(messages.at(-1)).toMatchObject({ gainTarget: 1 });
  await audio.setEnabled(false);
  hide(true);
  hide(false);
  expect(events.at(-1)).toBe("suspend");
});

test("worklet load failure closes audio, persists off and notifies the toggle", async () => {
  const { create, events } = browser(() =>
    Promise.reject(new Error("worklet blocked")),
  );
  const audio = create();
  const states: boolean[] = [];
  expect(await audio.setEnabled(true, on => states.push(on))).toBe(false);
  expect(states).toEqual([false]);
  expect(audio.isEnabled()).toBe(false);
  expect(loadSoundPreference()).toBe(false);
  expect(events.at(-1)).toBe("close");
});
