export function installKeyboardInset() {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};

  const root = document.documentElement;
  function clear() {
    delete root.dataset.keyboard;
    root.style.removeProperty("--kb");
    root.style.removeProperty("--vvh");
  }

  const update = () => {
    const gap = root.clientHeight - viewport.height;
    if (viewport.scale < 1.01 && gap > 120) {
      root.dataset.keyboard = "";
      root.style.setProperty(
        "--kb",
        `${Math.max(0, gap - viewport.offsetTop)}px`,
      );
      root.style.setProperty("--vvh", `${viewport.height}px`);
    } else {
      clear();
    }
  };

  update();
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  return () => {
    viewport.removeEventListener("resize", update);
    viewport.removeEventListener("scroll", update);
    clear();
  };
}
