import { bakePlant, type Plate } from "./bake.ts";
import { traitsCacheKey, type PlantTraits } from "./traits.ts";
import type { Press } from "./press.ts";
export interface SlottedPlate {
  tile: number;
  plate: Plate;
}
export const CAPACITY = 256;
export class PlateCache {
  readonly plates: Plate[] = [];
  private readonly entries = new Map<string, SlottedPlate>();
  private readonly dirty = new Set<number>();
  private target?: Press;
  get(key: string, bake: () => Plate): SlottedPlate {
    const hit = this.entries.get(key);
    if (hit) {
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit;
    }
    const plate = bake();
    let tile = this.plates.length;
    if (tile === CAPACITY) {
      const oldest = this.entries.keys().next().value!;
      tile = this.entries.get(oldest)!.tile;
      this.entries.delete(oldest);
    }
    this.plates[tile] = plate;
    this.dirty.add(tile);
    const result = { tile, plate };
    this.entries.set(key, result);
    return result;
  }
  // More than CAPACITY distinct plates in one frame can retire a slot that
  // an earlier instance still references. Keep its exact frame-local plate.
  isResident(slot: SlottedPlate) {
    return this.plates[slot.tile] === slot.plate;
  }
  plant(t: PlantTraits, scale = 1, fanLean = 0, suppressBasal = false) {
    return this.get(traitsCacheKey(t, scale, fanLean, suppressBasal), () =>
      bakePlant(t, { scale, fanLean, suppressBasal }),
    );
  }
  uploadDirty(press: Press) {
    if (this.target !== press) {
      this.plates.forEach((_, i) => this.dirty.add(i));
      this.target = press;
    }
    for (const tile of this.dirty) press.upload(tile, this.plates[tile]!);
    this.dirty.clear();
  }
}
