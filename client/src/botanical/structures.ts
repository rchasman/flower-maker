import { inkRamp, type RGB } from "./inks.ts";
import {
  clamp,
  dna01,
  fract,
  ink,
  oval,
  Raster,
  type Plate,
} from "./raster.ts";
import type {
  AdornmentSpec,
  StructureType,
} from "../spacetime/arrangements.ts";

export interface StructureBowl {
  y: number;
  half: number;
  ry: number;
}

export interface StructureLayout {
  type: StructureType;
  grand: boolean;
  width: number;
  mouth: number;
  top: number;
  baseHalf: number;
  mouthY: number;
  bowls: readonly StructureBowl[];
  lipDrop: (x: number) => number;
}

export function structureLayout(
  type: StructureType,
  count: number,
  depthScale: number,
): StructureLayout {
  const grand = count >= 36;
  const small = type === "trough" && count < 24;
  const t = small ? clamp((count - 15) / 8) : clamp((count - 24) / 16);
  let width = 54 + 8 * t,
    height = 42 + 4 * t;
  let inset = 3;
  const bowls: StructureBowl[] = [];
  if (small) {
    width = 42 + 6 * t;
    height = 34 + 4 * t;
  } else if (type === "parterre") {
    width = 58 + 6 * t;
    height = 24 + 4 * t;
    inset = 11;
  } else if (type === "fountain") {
    height = 24 + 2 * t;
    inset = 4;
    if (grand)
      bowls.push({ y: -50, half: 30, ry: 4 }, { y: -80, half: 17, ry: 3 });
    else bowls.push({ y: -58, half: 24, ry: 4 });
  } else if (type === "arch") {
    width = 60 + 2 * t;
    height = 28 + 2 * t;
  }
  const mouth = width - inset;
  return {
    type,
    grand,
    width,
    mouth,
    top: -height,
    baseHalf: type === "trough" ? width - 4 : width,
    mouthY: Math.round(-height * depthScale),
    bowls,
    lipDrop: x => (type === "fountain" ? octagon(Math.abs(x), mouth) : 0),
  };
}

function octagon(u: number, half: number) {
  return 8 * clamp(2 * (1 - u / half));
}

function palette(adornment: AdornmentSpec | null | undefined) {
  const marble = adornment?.container.material === "marble";
  const neutral = marble
    ? { r: 214, g: 212, b: 206 }
    : { r: 196, g: 184, b: 160 };
  const weight = marble ? 0.8 : 0.65;
  function rgb(c: RGB) {
    if (Math.max(c.r, c.g, c.b) > 1) return c;
    return {
      r: Math.round(c.r * 255),
      g: Math.round(c.g * 255),
      b: Math.round(c.b * 255),
    };
  }
  const color = rgb(adornment?.container.color ?? neutral);
  const mix = (channel: keyof RGB) =>
    Math.round(color[channel] * (1 - weight) + neutral[channel] * weight);
  const stone = { r: mix("r"), g: mix("g"), b: mix("b") };
  const ramps = new Uint32Array(32);
  ramps.set(inkRamp(stone), 28);
  ramps.set(
    inkRamp(rgb(adornment?.accent.color ?? { r: 227, g: 176, b: 100 })),
    24,
  );
  ramps.set(inkRamp(rgb(adornment?.base?.color ?? stone)), 20);
  ramps.set(inkRamp({ r: 54, g: 62, b: 66 }), 16);
  ramps.set(inkRamp({ r: 126, g: 170, b: 188 }), 12);
  ramps.set(inkRamp({ r: 92, g: 118, b: 84 }), 8);
  return ramps;
}

// Masonry courses use heights above ground, not offsets from a box center.
function course(
  plate: Raster,
  half: number,
  bottom: number,
  top: number,
  sample: (x: number, h: number, u: number) => number,
) {
  const center = (top + bottom) / 2;
  plate.box(0, -center, half, (top - bottom) / 2, (x, y) =>
    sample(x, center - y, Math.abs(x)),
  );
}
const stone = (tone: number) => ink(6, 7, tone);
function molding(h: number, bottom: number, top: number, tone = 95, ramp = 7) {
  if (h > top - 1.3) return ink(6, ramp, 28);
  if (h < bottom + 1.3) return ink(6, ramp, 215);
  return ink(6, ramp, tone);
}
function ball(dx: number, dy: number, r: number) {
  if (dx * dx + dy * dy > r * r) return 0;
  return ink(6, 6, 103 + (79 * (dx - dy)) / r);
}
function fluted(dx: number) {
  return stone(Math.abs(Math.abs(dx) - 1.8) < 0.7 ? 205 : 80);
}
function bed(back: Raster, { mouth, top, type }: StructureLayout) {
  const deep = type === "parterre";
  const depth = deep ? 9 : 5,
    lip = deep ? 3 : 1.5;
  course(back, mouth + lip, -top, -top + depth + lip, (_x, h, u) => {
    const d = h + top,
      edge = mouth - 4 * clamp(d / depth);
    if (u > edge + lip) return 0;
    return stone(d > depth || u > edge ? 40 : 233);
  });
}

function temple(back: Raster) {
  course(back, 64, 0, 167, (x, h, u) => {
    if (h >= 161) {
      const globe = ball(x, h - 164, 3);
      if (globe) return globe;
    }
    if (h >= 146) {
      const inset = 164 - h - (18 * u) / 64;
      if (inset < 0) return 0;
      if (inset < 2 || h < 148) return stone(35);
      if (inset < 3.5 || h < 149.5) return stone(198);
      return stone(126);
    }
    if (h >= 138) return u <= 63 ? molding(h, 138, 146) : 0;
    const dx = u - 54;
    if (h >= 132) return Math.abs(dx) <= 7.5 ? molding(h, 132, 138, 73) : 0;
    return Math.abs(dx) <= 5 - (0.8 * h) / 132 ? fluted(dx) : 0;
  });
}

function planter(front: Raster, { width: w, top, type }: StructureLayout) {
  const trough = type === "trough",
    t = -top,
    b = w - 4;
  const foot = w < 50 ? 6 : 8;
  const floor = trough ? foot : 4,
    ceiling = t - (trough ? 9 : 5);
  course(front, w, 0, t, (x, h, u) => {
    if (h >= t - 5) return molding(h, t - 5, t);
    if (h >= ceiling) {
      if (u > w - 2) return 0;
      return stone(Math.abs(x - 6 * Math.round(x / 6)) < 1.9 ? 70 : 222);
    }
    if (h < floor) {
      if (!trough) return molding(h, 0, 4, 142, 5);
      const toe = u - (w - 12),
        half = 7.5 - (2.5 * h) / foot;
      if (Math.abs(toe) > half) return 0;
      if (h < 4 && Math.abs(Math.abs(toe) - 2.2) < 0.75) return ink(6, 5, 226);
      return ink(6, 5, 78 + 92 * (toe / half) ** 2 + 36 * (1 - h / foot));
    }
    if (u > b) return 0;
    if (u >= b - 9) return fluted(u - (b - 4.5));
    if (h > ceiling - 1.4 || x < -(b - 9) + 1.4) return stone(216);
    if (h < floor + 1.4 || x > b - 9 - 1.4) return stone(38);
    if (!trough) return stone(140);
    const a = (b - 21) / 2,
      s = (u - (8 + a)) / a,
      sag = 1 - s * s;
    if (sag >= 0 && Math.abs(h - (t - 13 - 8 * sag)) <= 1.3 + 1.5 * sag)
      return ink(6, 6, 110 + 70 * Math.sin(1.6 * u));
    const dy = h - (floor + ceiling) / 2,
      radius = Math.hypot(x, dy);
    if (radius < 1.6) return ink(6, 6, 35);
    const petal = Math.cos(6 * Math.atan2(dy, x));
    if (radius <= 4.8 + 1.2 * petal) return ink(6, 6, 118 - 77 * petal);
    return stone(140);
  });
}

function parterre(
  back: Raster,
  front: Raster,
  { width: w, top, grand }: StructureLayout,
) {
  const t = -top;
  if (grand)
    course(back, 62, 0, 124, (x, h, u) => {
      const dx = u - 57;
      if (h >= 120) return ball(x < 0 ? -dx : dx, h - 121.5, 2.5);
      if (Math.abs(dx) > 5 - (3 * h) / 120) return 0;
      return stone(dx * Math.sign(x) < 0 ? 66 : 159);
    });
  course(front, w, 0, t + 13.2, (x, h, u) => {
    const dx = u - (w - 5);
    if (h > t + 6) {
      const globe = ball(x < 0 ? -dx : dx, h - t - 10, 3.2);
      return globe || (Math.abs(dx) < 1.6 && h < t + 9 ? stone(80) : 0);
    }
    if (h < 5) return molding(h, 0, 5, 140, 5);
    if (Math.abs(dx) <= 5) {
      if (h >= t + 2) return molding(h, t + 2, t + 6);
      return stone(76 + 68 * (dx / 5 + 0.22 * Math.sign(x)) ** 2);
    }
    if (h > t) return 0;
    if (h >= t - 5) return molding(h, t - 5, t);
    const d =
      Math.abs(x - 12 * Math.round(x / 12)) / 6 + Math.abs(h - t / 2) / 6;
    if (Math.abs(d - 0.8) < 0.18) return ink(6, 6, 40);
    return stone(d < 0.35 ? 205 : 120);
  });
}
function fountain(
  back: Raster,
  front: Raster,
  { width: w, mouth, top, bowls, lipDrop }: StructureLayout,
) {
  const t = -top;
  course(back, w, t - 8, t + 12, (x, h, u) => {
    const d = h - t;
    if (d > octagon(u, w) + 4 || d < -lipDrop(x)) return 0;
    if (u > mouth || d > lipDrop(x)) return stone(58);
    const ripple = Math.hypot(x, 3 * d);
    return ink(
      6,
      3,
      106 + 32 * Math.cos(ripple * 0.46) + 18 * Math.sin(1.4 * d),
    );
  });
  let start = t;
  for (const { y, half, ry } of bowls) {
    back.box(0, y, half, ry, (x, dy) =>
      oval(x, dy, half, ry) ? stone(233) : 0,
    );
    const end = -y - 8;
    course(front, 6, start, end, (x, h, u) => {
      const f = (h - start) / (end - start);
      if (u > 4 + 2 * (2 * f - 1) ** 2) return 0;
      return stone(74 + 88 * (x / 6 + 0.24) ** 2);
    });
    start = -y;
  }
  for (const { y, half, ry } of bowls) {
    course(front, half, -y - 10, -y, (x, h) => {
      const f = x / half,
        drop = -y - h,
        lip = ry * Math.sqrt(Math.max(0, 1 - f * f));
      if (drop < lip || drop > 10 - 7 * f * f) return 0;
      if (drop < lip + 1.6) return stone(38);
      if (drop < lip + 3) return stone(184);
      return stone(77 + 75 * (f + 0.3) ** 2 + 6 * drop);
    });
  }
  for (const [i, bowl] of bowls.entries()) {
    const lower = bowls[i - 1];
    const from = bowl.half - 2,
      to = lower?.half ?? from + 15;
    const landing = lower ? -lower.y : t;
    const fall = -bowl.y - landing;
    course(front, to + 1, landing, -bowl.y + 1, (_x, h, u) => {
      if (u < from || fract(h / 5) >= 0.7) return 0;
      const p = (u - from) / 15;
      // Divide vertical distance by the tangent's length for a constant-width jet.
      const distance =
        (h + bowl.y + fall * p * p) / Math.hypot(1, (2 * fall * p) / 15);
      return Math.abs(distance) <= 0.8 ? ink(6, 3, 79 + 74 * distance) : 0;
    });
  }
  course(front, w, 0, t, (x, h, u) => {
    const d = t - lipDrop(x) - h;
    if (d < 0 || h < 8 - octagon(u, w)) return 0;
    if (d < 4) return stone(36);
    if (Math.abs(u - w / 2) < 0.65) return stone(216);
    if (u <= w / 2) return stone(105);
    return stone(x < 0 ? 70 : 165);
  });
}

function arch(back: Raster, grand: boolean, seed: number) {
  const spring = grand ? 97 : 92,
    capital = grand ? spring : 59;
  const radius = grand ? 47 : 52,
    rib = grand ? 3.2 : 5;
  const crown = spring + 57;
  course(back, 59, 0, crown + 13, (x, h, u) => {
    if (h > crown + 4) {
      const globe = ball(x, h - crown - 9, 4);
      return globe || (u <= 2 && h < crown + 8 ? stone(78) : 0);
    }
    if (h >= crown - 9 && u <= 4.5 + 0.13 * (h - crown))
      return molding(h, crown - 9, crown + 4, 83);
    if (h < capital) {
      const dx = Math.abs(u - 52);
      if (h >= capital - 6)
        return dx <= 7 ? molding(h, capital - 6, capital) : 0;
      if (dx > 5) return 0;
      if (grand && h % 12 < 1.4) return stone(188);
      return fluted(u - 52);
    }
    const rise = Math.max(0, h - spring),
      r = Math.hypot(x, rise);
    const angle = Math.atan2(x, rise);
    if (grand && r >= 51 && r <= 57) {
      if (Math.abs(fract((angle * 17) / Math.PI) - 0.5) < 0.075)
        return stone(212);
      if (r > 55.5) return stone(32);
      return stone(99 + (45 * x) / r);
    }
    // Arc length measured from the crown continues down the vertical legs.
    const s = radius * angle + Math.sign(x) * Math.max(0, spring - h),
      q = r - radius;
    if (Math.abs(q) > rib + 2.5) return 0;
    const leaf = Math.round(s / 7),
      ds = s - 7 * leaf;
    const dq = q - (leaf % 2 === 0 ? rib : -rib);
    const tilt = (dna01(seed, leaf) - 0.5) * 1.6;
    if (oval(ds, dq - tilt * ds, 2.4, 1.5)) return ink(6, 2, 90 + 60 * tilt);
    if (Math.abs(q) > rib + 0.8) return 0;
    if (Math.abs(Math.abs(q) - rib) < 0.8) return ink(6, 4, 72);
    if (fract((s + q) / 10) < 0.2 || fract((s - q) / 10) < 0.2)
      return ink(6, 4, 144);
    return 0;
  });
}

export function bakeStructurePlates(
  type: StructureType,
  adornment: AdornmentSpec | null | undefined,
  count: number,
  seed: number,
  depthScale: number,
): { back: Plate; front: Plate; mouthY: number } {
  const layout = structureLayout(type, count, depthScale);
  const ramps = palette(adornment);
  const back = new Raster(ramps, depthScale),
    front = new Raster(ramps, depthScale);
  if (type === "fountain") fountain(back, front, layout);
  else {
    if (type === "trough" && layout.grand) temple(back);
    if (type === "arch") arch(back, layout.grand, seed);
    if (type === "parterre") parterre(back, front, layout);
    else planter(front, layout);
    bed(back, layout);
  }
  return { back: back.plate, front: front.plate, mouthY: layout.mouthY };
}
