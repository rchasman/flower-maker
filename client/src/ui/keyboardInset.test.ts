import { afterEach, expect, test } from "bun:test";
import { installKeyboardInset } from "./keyboardInset.ts";

function stubGlobal(name: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  return () => {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  };
}

const restore: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of restore.splice(0).reverse()) cleanup();
});

function setup() {
  const viewport = Object.assign(new EventTarget(), {
    height: 500,
    offsetTop: 20,
    scale: 1,
  });
  const styles = new Map<string, string>();
  const dataset: Record<string, string> = {};
  const root = {
    clientHeight: 800,
    dataset,
    style: {
      setProperty: (name: string, value: string) => styles.set(name, value),
      removeProperty: (name: string) => styles.delete(name),
    },
  };
  restore.push(
    stubGlobal("window", { visualViewport: viewport }),
    stubGlobal("document", { documentElement: root }),
  );
  const cleanup = installKeyboardInset();
  restore.push(cleanup);
  return { viewport, styles, root, cleanup };
}

test("an open keyboard follows visual viewport scroll without negative insets", () => {
  const { viewport, styles, root } = setup();
  expect(root.dataset.keyboard).toBeDefined();
  expect(styles.get("--kb")).toBe("280px");
  expect(styles.get("--vvh")).toBe("500px");
  viewport.offsetTop = 310;
  viewport.dispatchEvent(new Event("scroll"));
  expect(styles.get("--kb")).toBe("0px");
});

test("a resize to a gap of 120px closes the keyboard", () => {
  const { viewport, styles, root } = setup();
  expect(root.dataset.keyboard).toBeDefined();
  viewport.height = 680;
  viewport.dispatchEvent(new Event("resize"));
  expect(root.dataset.keyboard).toBeUndefined();
  expect(styles.size).toBe(0);
});

test("pinch zoom is not a keyboard", () => {
  const { viewport, styles, root } = setup();
  expect(root.dataset.keyboard).toBeDefined();
  viewport.scale = 1.01;
  viewport.dispatchEvent(new Event("resize"));
  expect(root.dataset.keyboard).toBeUndefined();
  expect(styles.size).toBe(0);
});

test("cleanup clears the root and detaches both viewport listeners", () => {
  const { viewport, styles, root, cleanup } = setup();
  expect(root.dataset.keyboard).toBeDefined();
  cleanup();
  viewport.dispatchEvent(new Event("resize"));
  viewport.dispatchEvent(new Event("scroll"));
  expect(root.dataset.keyboard).toBeUndefined();
  expect(styles.size).toBe(0);
});
