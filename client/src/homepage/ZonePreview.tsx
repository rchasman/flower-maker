import { useLayoutEffect, useRef } from "react";
import { ROOT_X, ROOT_Y } from "../botanical/bake.ts";
import { generateSoilBed } from "../botanical/bed.ts";
import { composeFrame } from "../botanical/canvasPress.ts";
import { buildMarks } from "../botanical/marks.ts";
import { expandInstances, type Placement } from "../botanical/placement.ts";
import { PlateCache } from "../botanical/plates.ts";
import { atOnto, parsePlantTraits } from "../botanical/traits.ts";
import { BED_TOP, bouquet } from "../canvas/garden.ts";
import type {
  ArrangementFlower,
  ArrangementMeta,
} from "../spacetime/arrangements.ts";
import type { FlowerSession, FlowerSpec } from "../spacetime/types.ts";

export interface ZonePreviewProps {
  sessions: readonly FlowerSession[];
  growthBySessionId?: ReadonlyMap<string, number>;
  specBySessionId: Map<string, FlowerSpec>;
  constituentMap: Map<string, ArrangementFlower[]>;
  arrangementMetaMap: Map<string, ArrangementMeta>;
}

// Coalesce resize notifications for a card and render at most one card per frame.
const queue = new Map<HTMLCanvasElement, () => void>();
// Card draws are synchronous. Only the finished image survives each draw.
const previewCache = new PlateCache();
let previewSourceCanvas: HTMLCanvasElement | undefined;
let pending: number | undefined;
function drain() {
  pending = undefined;
  const entry = queue.entries().next().value;
  if (!entry) return;
  const [canvas, job] = entry;
  queue.delete(canvas);
  if (queue.size) pending = requestAnimationFrame(drain);
  job();
}
function enqueue(canvas: HTMLCanvasElement, job: () => void) {
  queue.set(canvas, job);
  pending ??= requestAnimationFrame(drain);
}

function layout(
  data: ZonePreviewProps,
  width: number,
  height: number,
): Placement[] {
  const { sessions, specBySessionId, constituentMap, arrangementMetaMap } =
    data;
  const count = sessions.length;
  const cols = Math.ceil(Math.sqrt(count)),
    rows = Math.ceil(count / cols);
  const scale = Math.max(
    0.25,
    Math.min(
      1.06,
      (height * (count === 1 ? 0.78 : 0.59)) / 160,
      width / (95 * Math.sqrt(count)),
    ),
  );
  const pad = width * 0.05 + scale * 56;
  const positions = sessions.map((s, i) => {
    const id = String(s.id);
    const missing = !s.canvasX && !s.canvasY;
    const u = missing ? ((i % cols) + 0.5) / cols : Number(s.canvasX) / 100;
    const v = missing
      ? (Math.floor(i / cols) + 0.5) / rows
      : Number(s.canvasY) / 100;
    const group = bouquet(constituentMap.get(id), arrangementMetaMap.get(id));
    const onto = data.growthBySessionId?.get(id) ?? 1;
    const traits =
      group?.constituents[0] ??
      parsePlantTraits(specBySessionId.get(id)?.spec, Number(s.id));
    return {
      id,
      traits: onto < 1 ? atOnto(traits, onto) : traits,
      ...group,
      scale: scale * (count === 1 ? 1 : 0.86 + 0.14 * v),
      x: pad + u * (width - 2 * pad),
      y: height * (0.6 + 0.31 * v),
    };
  });
  // Coincident database feet should not conceal one another, even before the first move.
  const spacing = Math.min(width / cols, scale * 70);
  for (let pass = 0; pass < 4; pass++)
    for (let i = 0; i < count; i++)
      for (let j = 0; j < i; j++) {
        const a = positions[i]!,
          b = positions[j]!;
        const dx = a.x - b.x,
          dy = a.y - b.y,
          dist = Math.hypot(dx, dy);
        if (dist >= spacing) continue;
        const angle = dist ? Math.atan2(dy, dx) : i * 2.399963;
        const shift = (spacing - dist) / 2;
        const x = Math.cos(angle) * shift,
          y = Math.sin(angle) * shift;
        a.x += x;
        b.x -= x;
        a.y += y;
        b.y -= y;
      }
  // Compress only the feet if repulsion exceeded the card. Never resample a baked plate.
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const p of positions) {
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  const spanX = right - left,
    spanY = bottom - top;
  for (const p of positions) {
    p.x =
      width / 2 +
      (p.x - left - spanX / 2) *
        Math.min(1, Math.max(0, width - pad * 2) / Math.max(1, spanX));
    p.y =
      height * 0.91 +
      (p.y - top - spanY) * Math.min(1, (height * 0.29) / Math.max(1, spanY));
  }
  return positions;
}

function previewBuffers(width: number, height: number) {
  const image = new ImageData(width, height);
  return {
    image,
    pixels: new Uint32Array(image.data.buffer),
    visibility: new Uint32Array(width * height),
    soil: generateSoilBed(width, height, BED_TOP),
  };
}

interface PreviewState {
  buffers?: ReturnType<typeof previewBuffers>;
}

function draw(
  canvas: HTMLCanvasElement,
  data: ZonePreviewProps,
  state: PreviewState,
) {
  const cssW = canvas.clientWidth,
    cssH = canvas.clientHeight;
  if (!cssW || !cssH) return;
  const dpr = window.devicePixelRatio || 1;
  const pixel = Math.max(
    1,
    Math.round(
      (dpr * Math.min(cssW, cssH)) / (data.sessions.length > 3 ? 210 : 165),
    ),
  );
  const width = Math.ceil((cssW * dpr) / pixel),
    height = Math.ceil((cssH * dpr) / pixel);
  const view = { width, height };
  if (
    state.buffers?.image.width !== width ||
    state.buffers.image.height !== height
  )
    state.buffers = previewBuffers(width, height);
  const { image, pixels, visibility, soil } = state.buffers;
  const instances = expandInstances(layout(data, width, height), previewCache);
  // Center the engraving itself, not its nominal 160 x 192 tile. Keep the feet on the soil.
  if (instances.length) {
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity,
      back = Infinity;
    for (const p of instances) {
      const b = p.plate.bounds;
      left = Math.min(left, p.footX + b.minX - ROOT_X);
      right = Math.max(right, p.footX + b.maxX - ROOT_X);
      top = Math.min(top, p.footY + b.minY - ROOT_Y);
      bottom = Math.max(bottom, p.footY + b.maxY - ROOT_Y);
      if (p.part === "single" || p.part === "back")
        back = Math.min(back, p.footY);
    }
    const dy = Math.min(
      height - bottom - 6,
      Math.max(height * (BED_TOP + 0.06) - back, (height - bottom - top) / 2),
    );
    for (const p of instances) {
      p.footX += Math.round((width - right - left) / 2);
      p.footY += Math.round(dy);
    }
  }
  composeFrame(pixels, visibility, view, soil, previewCache.plates, {
    instances,
    marks: buildMarks(view, instances),
  });
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;
  canvas.width = width * pixel;
  canvas.height = height * pixel;
  if (pixel === 1) {
    ctx.putImageData(image, 0, 0);
    return;
  }
  const source = (previewSourceCanvas ??= document.createElement("canvas"));
  if (source.width !== width) source.width = width;
  if (source.height !== height) source.height = height;
  source.getContext("2d")!.putImageData(image, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
}

export function ZonePreview(props: ZonePreviewProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const preview = useRef<PreviewState>({});
  useLayoutEffect(() => {
    const canvas = ref.current!;
    let active = true,
      lastWidth = 0,
      lastHeight = 0,
      lastDpr = 0;
    const job = () => {
      if (!active) return;
      lastWidth = canvas.clientWidth;
      lastHeight = canvas.clientHeight;
      lastDpr = window.devicePixelRatio;
      draw(canvas, props, preview.current);
    };
    const schedule = () => {
      if (
        active &&
        (canvas.clientWidth !== lastWidth ||
          canvas.clientHeight !== lastHeight ||
          window.devicePixelRatio !== lastDpr)
      )
        enqueue(canvas, job);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(canvas);
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      active = false;
      observer.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [
    props.sessions,
    props.specBySessionId,
    props.growthBySessionId,
    props.constituentMap,
    props.arrangementMetaMap,
  ]);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    return () => {
      queue.delete(canvas);
      if (!queue.size && pending !== undefined) {
        cancelAnimationFrame(pending);
        pending = undefined;
      }
    };
  }, []);
  return <canvas className="zone-preview-canvas" ref={ref} />;
}
