import { expect, test } from "bun:test";
import { bakePlant, ROOT_X, ROOT_Y, TILE_W, TILE_H } from "./bake.ts";
import { atOnto, parsePlantTraits } from "./traits.ts";

const specimens = {
  pitcher: "Nepenthes",
  flytrap: "Dionaea",
  cactus: "Cereus",
  ghost_pipe: "Monotropa",
  monstera: "Monstera",
  bonsai: "Prunus",
  agave: "Agave",
  bamboo: "Bambusa",
};
const plant = (genus: string, seed = 365) =>
  parsePlantTraits(`taxonomy: {genus: ${genus}}`, seed);
const root = ROOT_X + ROOT_Y * TILE_W;
const mature = (genus: string, seed?: number) =>
  bakePlant(plant(genus, seed), { scale: 1 }).texels;

for (const [habit, genus] of Object.entries(specimens)) {
  test(`${habit} stays rooted and grows inside the plate at all 129 ages`, () => {
    const base = plant(genus);
    expect(habit).toBe(base.habit);
    const reaches = new Set<number>();
    for (let bucket = 0; bucket <= 128; bucket++) {
      const { texels, bounds, reach } = bakePlant(atOnto(base, bucket / 128), {
        scale: 1,
      });
      expect(texels[root]).toBeTruthy();
      expect(
        [reach, ...Object.values(bounds)].every(Number.isFinite),
      ).toBeTrue();
      expect(reach).toBeGreaterThan(0);
      expect(bounds.minX).toBeGreaterThan(0);
      expect(bounds.minY).toBeGreaterThan(0);
      expect(bounds.maxX).toBeLessThan(TILE_W - 1);
      expect(bounds.maxY).toBeLessThan(TILE_H - 1);
      reaches.add(reach);
    }
    expect(reaches.size).toBeGreaterThan(25);
  });
  test(`${habit} has a substantial connected crown and a reproducible DNA-dependent outline`, () => {
    const pixels = mature(genus);
    const seen = new Set([root]);
    for (const i of seen)
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          const j = i + dx + dy * TILE_W;
          if (pixels[j]) seen.add(j);
        }
    expect(seen.size).toBeGreaterThan(600);
    expect(seen.size).toBeGreaterThanOrEqual(
      pixels.filter(Boolean).length * 0.99,
    );
    expect(pixels).toEqual(mature(genus));
    const other = mature(genus, 366);
    expect(pixels.some((m, i) => !!m !== !!other[i])).toBeTrue();
  });
}

test("Ginkgo names and genera produce golden fans instead of cherry flowers", () => {
  const named = bakePlant(parsePlantTraits("name: Golden Ginkgo", 365), {
    scale: 1,
  });
  expect(named.texels).toEqual(mature("Ginkgo"));
  expect(
    named.texels.some(m => ((m >>> 12) & 15) === 2 && ((m >>> 8) & 15) === 5),
  ).toBeTrue();
  expect(mature("Prunus").some(m => ((m >>> 12) & 15) === 4)).toBeTrue();
});

test("traps reveal their lining, flowers open and waxy bells glow late in life", () => {
  for (const genus of ["Dionaea", "Cereus", "Monotropa"]) {
    const base = plant(genus);
    const juvenile = bakePlant(atOnto(base, 0.42), { scale: 1 });
    const developed = (m: number) => {
      if (genus === "Dionaea") return ((m >>> 8) & 15) === 2;
      if (genus === "Cereus") return ((m >>> 12) & 15) === 4;
      return m >>> 24 > 0;
    };
    expect(juvenile.texels.some(developed)).toBeFalse();
    expect(mature(genus).filter(developed).length).toBeGreaterThan(100);
  }
});

test("mature silhouettes differ in shape, not just pigment", () => {
  const plates = Object.values(specimens).map(genus => mature(genus));
  for (const [i, a] of plates.entries())
    for (const b of plates.slice(i + 1)) {
      let union = 0,
        difference = 0;
      for (let k = 0; k < a.length; k++) {
        if (a[k] || b[k]) union++;
        if (!!a[k] !== !!b[k]) difference++;
      }
      expect(difference).toBeGreaterThan(0.3 * union);
    }
});
