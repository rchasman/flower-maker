import { parsePlantTraits, type PlantTraits } from "../botanical/traits.ts";
import {
  containerForCount,
  type ArrangementFlower,
  type ArrangementMeta,
} from "../spacetime/arrangements.ts";

export type Bed = { left: number; top: number; right: number; bottom: number };

/** The bed starts this far down the canvas: the soil above it is the far distance, too far to plant. */
export const BED_TOP = 0.34;

/** How much nearer plants are drawn than far ones: a plant's scale at the far and near edges of the bed. */
const DEPTH_SCALE: readonly [number, number] = [0.8, 1.06];

/** A plant's drawn radius, px, for a canvas h px tall: big enough to read, never crowding the bed. */
export function plantRadius(h: number): number {
  return Math.max(56, Math.min(120, h * 0.13));
}

/** The scale a plant standing at canvas y is drawn at: smaller toward the back of the bed. */
export function depthScale(bed: Bed, y: number): number {
  const t = Math.max(0, Math.min(1, (y - bed.top) / (bed.bottom - bed.top)));
  return DEPTH_SCALE[0] + (DEPTH_SCALE[1] - DEPTH_SCALE[0]) * t;
}

// Only immutable bouquet constituents are shared across sessions. Streaming
// plants can carry prior fields and must never populate this cache.
const constituentTraits = new Map<string, PlantTraits>();

/** Both surfaces dress a bouquet on its current rung, even while the new AI colors stream in. */
export function bouquet(
  flowers: readonly ArrangementFlower[] | null | undefined,
  meta?: ArrangementMeta | null,
  previous?: readonly PlantTraits[],
) {
  if (!flowers || flowers.length < 2) return;
  const constituents = flowers.map(({ spec, sid }, index) => {
    const prior = previous?.[index];
    if (prior?.seed === sid) return parsePlantTraits(spec, sid, prior);
    const key = `${sid}\0${spec}`;
    const cached = constituentTraits.get(key);
    if (cached) return cached;
    const traits = parsePlantTraits(spec, sid);
    if (constituentTraits.size >= 512) {
      constituentTraits.delete(constituentTraits.keys().next().value!);
    }
    constituentTraits.set(key, traits);
    return traits;
  });
  const style = meta?.adornment_spec;
  const rung = containerForCount(
    flowers.length,
    style?.container.type,
    flowers[0]?.sid ?? 0,
  );
  let adornment = style;
  if (style && rung) {
    const base =
      rung.base === "none"
        ? style.base
        : {
            type: rung.base,
            color: style.base?.color ?? style.container.color,
          };
    adornment = {
      ...style,
      container: { ...style.container, type: rung.container },
      base,
    };
  }
  return { constituents, adornment, composition: meta?.composition };
}
