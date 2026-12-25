import { expect, test } from "bun:test";
import { bakePlant, ROOT_X, ROOT_Y, TILE_W, TILE_H } from "./bake.ts";
import { atOnto, parsePlantTraits, traitsCacheKey } from "./traits.ts";
import { ontogenyPose } from "./ontogeny.ts";
import { hash } from "./raster.ts";

const seed = 365;
const specimen = (name: string) => parsePlantTraits(`name: ${name}`, seed);
test("streaming and aging preserve seed DNA and source taxonomy", () => {
  const first = parsePlantTraits("taxonomy: {genus: Aquilegia}", seed);
  const aged = atOnto(first, 0.3);
  const next = parsePlantTraits("petals: {layers: [{count: 11}]}", seed, aged);
  expect(next.genus).toBe("Aquilegia");
  expect(next.dna).toBe(hash(seed ^ 0x9e3779b9));
  expect(next.dna).toBe(specimen("fern").dna);
  expect(next.dna).not.toBe(parsePlantTraits(undefined, seed + 1).dna);
  expect(traitsCacheKey(aged, 1, 0, false)).not.toBe(
    traitsCacheKey(first, 1, 0, false),
  );
});

test("shoot precedes seed leaves and all ranks mature exactly", () => {
  expect(ontogenyPose(0.12, 110, 0.7).cotyledon).toBe(0);
  const pose = ontogenyPose(1, 110, 0.7);
  expect(pose).toMatchObject({
    height: 110,
    bloom: 0.7,
    fan: 1,
    cupScale: 1,
    cotyledon: 0,
    shootOnly: false,
  });
  for (let n = 1; n <= 16; n++)
    for (let i = 0; i < n; i++) expect(pose.leafAge(i, n)).toBe(1);
  for (let n = 1; n <= 48; n++)
    for (let i = 0; i < n; i++) expect(pose.opening(i, n)).toBe(1);
});

const root = ROOT_X + ROOT_Y * TILE_W;
for (const name of [
  "Rose",
  "Maidenhair Fern",
  "Echeveria",
  "Sundew",
  "Water Lily",
])
  test(`${name} grows within its plate through all 129 buckets`, () => {
    const base = specimen(name);
    for (let i = 0; i <= 128; i++) {
      const onto = i / 128;
      const traits = atOnto(base, onto);
      const pose = ontogenyPose(traits.onto, traits.stem.height, traits.bloom);
      expect(
        [
          pose.height,
          pose.fan,
          pose.bloom,
          pose.cotyledon,
          pose.cupScale,
          pose.leafAge(0, 1),
          pose.opening(0, 1),
        ].every(Number.isFinite),
      ).toBeTrue();
      const { bounds, texels, reach } = bakePlant(traits, { scale: 1 });
      expect(texels[root]).toBeTruthy();
      expect(Number.isFinite(reach) && reach > 0).toBeTrue();
      expect(
        bounds.minX >= 0 &&
          bounds.maxX < TILE_W &&
          bounds.minY >= 0 &&
          bounds.maxY < TILE_H,
      ).toBeTrue();
      if (onto <= 0.45)
        expect(texels.some(m => ((m >>> 12) & 15) === 4)).toBeFalse();
    }
  });

test("specialized architectures are distinct and connected to soil", () => {
  const fingerprints = new Set<number>();
  for (const [genus, architecture] of Object.entries({
    Narcissus: "corona",
    Aquilegia: "spur",
    Digitalis: "foxglove",
    Passiflora: "passion",
    Protea: "protea",
    Lamprocapnos: "bleeding_heart",
    Strelitzia: "bird",
    Nymphaea: "waterlily",
    Adiantum: "fern",
    Echeveria: "rosette",
    Drosera: "sundew",
    Equisetum: "horsetail",
    Typha: "reed",
    Sphagnum: "moss",
    Salicornia: "salicornia",
  })) {
    const traits = parsePlantTraits(`taxonomy: {genus: ${genus}}`, seed);
    expect(architecture).toBe(
      traits.habit === "flower" ? traits.head.form : traits.habit,
    );
    const { texels } = bakePlant(traits, { scale: 1 });
    expect(texels[root]).toBeTruthy();
    const seen = new Set([root]);
    for (const p of seen)
      for (let y = -1; y <= 1; y++)
        for (let x = -1; x <= 1; x++) {
          const q = p + x + y * TILE_W;
          if (texels[q]) seen.add(q);
        }
    expect(seen.size).toBeGreaterThan(250);
    expect(seen.size).toBe(texels.filter(Boolean).length);
    const fingerprint = texels.reduce(
      (h, m) => Math.imul(h ^ m, 16777619),
      2166136261,
    );
    expect(fingerprints.has(fingerprint)).toBeFalse();
    fingerprints.add(fingerprint);
  }
});
