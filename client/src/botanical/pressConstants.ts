// Packed layouts shared with press.wgsl and the Blood compositor.
export const PLANT_WORDS = 20;
// Low nine bits mark full coverage, the next nine mark at least half.
export const PLANT_KEY = 262144;
export const MARK_GROUND = 0x80000000;
export const MARK_YIELD_AURA = 0x40000000;

// Packed ABGR, with red in the low byte.
export const LIGHT_INKS = Object.freeze({
  GOLD: 0xff7ae4ff,
  AMBER: 0xff2eabe9,
  SCARLET: 0xff3653f0,
  MOON: 0xffffc6b9,
  INDIGO: 0xffe48779,
  NIGHT: 0xff42361a,
});
export const PEARLS = Object.freeze([
  0xffc4acff,
  0xffda9bff,
  LIGHT_INKS.MOON,
  0xff96e6c1,
]);
