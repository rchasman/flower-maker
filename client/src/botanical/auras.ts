import { inkRamp, packRgba, PALETTE, unpackRgb } from "./inks.ts";
import type { Plot } from "./marks.ts";
import { grainAt } from "./noise.ts";
import type { Instance } from "./placement.ts";
import { dna01, fract, tau } from "./raster.ts";

const white = PALETTE[12]!,
  gold = PALETTE[13]!,
  silver = PALETTE[24]!,
  indigo = PALETTE[26]!,
  black = PALETTE[6]!;
const spectrum = [PALETTE[17]!, gold, PALETTE[8]!, PALETTE[25]!, PALETTE[28]!];
const curtain = [
  PALETTE[8]!,
  packRgba(60, 215, 184),
  PALETTE[25]!,
  PALETTE[29]!,
];

export function drawAura(p: Instance, time: number, put: Plot) {
  const { ambience, seed, bend } = p;
  if (!ambience?.aura) return;
  const { aura, auraColor: tint } = ambience;
  const ramp = inkRamp(unpackRgb(tint));
  const rise = p.plate.reach * p.growth * 0.78;
  const r = Math.max(
    10,
    Math.round((19 + 25 * ambience.auraRadius) * p.growth),
  );
  const t = time * ambience.auraSpeed,
    phase = dna01(seed, 31) * tau;
  const dot = (x: number, y: number, ink: number) =>
    put(p.footX + bend + x, p.footY - rise + y, ink, true);
  const grain = (x: number, y: number) =>
    grainAt(Math.round(x), Math.round(y), seed);
  function line(x: number, y: number, dx: number, dy: number, ink: number) {
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    for (let k = 0; k <= steps; k++)
      dot(x + (dx * k) / steps, y + (dy * k) / steps, ink);
  }
  function ring(radius: number, ink: number, density = 1) {
    const steps = Math.ceil(tau * radius * 1.3);
    for (let k = 0; k < steps; k++) {
      const a = (tau * k) / steps,
        x = Math.cos(a) * radius,
        y = Math.sin(a) * radius;
      if (grain(x, y) < density) dot(x, y, ink);
    }
  }
  switch (aura) {
    case "Flame":
      for (let i = -4; i <= 4; i++) {
        const a = phase + i * 4 + t * 5;
        const height = r * (1.7 - Math.abs(i) * 0.14 + 0.19 * Math.sin(a));
        for (let j = 0; j < height; j++) {
          const f = j / height,
            y = r * 0.54 - j;
          const x = i * r * 0.2 + (2 + 4 * f) * Math.sin(a + f * 7);
          const w = (1 - f) * r * 0.19;
          for (let k = -Math.ceil(w); k <= w; k++) {
            const heat = f + (Math.abs(k) / (w + 1)) * 0.38;
            if (grain(x + k, y) > 1.18 - heat * 0.66) continue;
            let ink = gold;
            if (heat > 0.9) ink = PALETTE[18]!;
            else if (heat > 0.6) ink = PALETTE[17]!;
            else if (heat > 0.4) ink = tint;
            dot(x + k, y, ink);
          }
        }
      }
      break;
    case "Frost":
      ring(r * 0.86, packRgba(159, 241, 255), 0.53 + 0.24 * Math.sin(t * 4));
      for (let i = 0; i < 6; i++) {
        const a = (tau * i) / 6 - Math.PI / 2,
          x = r * Math.cos(a),
          y = r * Math.sin(a);
        line(x * 0.35, y * 0.35, x * 0.7, y * 0.7, tint);
        for (const h of [0.58, 0.78])
          for (const s of [-1, 1]) {
            const b = a + (s * tau) / 6;
            line(
              x * h,
              y * h,
              Math.cos(b) * r * 0.19,
              Math.sin(b) * r * 0.19,
              Math.sin(i + t * 4) > 0 ? white : silver,
            );
          }
        dot(x * 1.05, y * 1.05, white);
      }
      break;
    case "Storm":
    case "Electric": {
      const storm = aura === "Storm",
        tick = Math.floor(t / 0.35);
      if (storm) {
        for (let i = 0; i < 8; i++) {
          const a = phase + i * 2.4 + t,
            x = r * 0.69 * Math.cos(a),
            y = r * (0.18 * Math.sin(a) - 0.55);
          const w = Math.ceil(r * 0.46);
          for (let j = -w; j <= w; j++)
            for (let k = -w; k <= w; k++) {
              const d = (j * j + 2 * k * k) / (w * w);
              if (grain(x + j, y + k) < 0.83 - d)
                dot(x + j, y + k, k < -w * 0.27 ? ramp[2]! : PALETTE[27]!);
            }
        }
        for (let i = 0; i < 20; i++) {
          const f = fract(0.9 * t + dna01(seed, i));
          line(
            (dna01(seed, i + 22) * 1.8 - 0.9) * r + bend * f,
            (1.1 * f - 0.47) * r,
            bend * 0.23 - 1,
            3,
            tint,
          );
        }
        if (fract(t / 0.35) > 0.46) break;
      }
      for (let i = 0; i < (storm ? 2 : 5); i++) {
        const salt = tick * 91 + i * 13;
        let a = phase + (tau * i) / 5 + dna01(seed, salt) * 1.1;
        let x = 0.35 * r * Math.cos(a),
          y = 0.35 * r * Math.sin(a);
        if (storm) {
          a = Math.PI / 2;
          x = (i - 0.5) * r;
          y = -0.57 * r;
        }
        for (let j = 1; j <= 6; j++) {
          const b = a + (dna01(seed, salt + j) - 0.5) * 2.4;
          const dx = r * 0.17 * Math.cos(b),
            dy = r * 0.17 * Math.sin(b);
          line(x + 1, y, dx, dy, indigo);
          line(x, y, dx, dy, j % 3 ? white : tint);
          if (j === 4) line(x, y, dy, -dx, silver);
          x += dx;
          y += dy;
        }
      }
      break;
    }
    case "Aurora":
      for (let x = -r; x <= r; x++) {
        const wave = Math.sin(x * 0.14 + t * 2 + phase);
        const top = r * (-0.86 + 0.22 * wave),
          h = r * (1.2 + 0.26 * Math.cos(x * 0.22 - t));
        const hue = fract(x / (2 * r) + t * 0.15) * curtain.length;
        for (let j = 0; j < h; j++) {
          const y = top + j,
            n = grain(x, y);
          if (
            n >
            (1 - j / h) * (1 - Math.abs(x / r) ** 3) * (0.62 + 0.3 * wave)
          )
            continue;
          const band = Math.floor(hue + grain(y, x)) % curtain.length;
          dot(x, y, j < 3 ? tint : curtain[band]!);
        }
      }
      break;
    case "Rainbow":
    case "Prismatic": {
      const arch = aura === "Rainbow";
      for (let k = 0; k <= r * 8; k++) {
        const a = Math.PI + (tau * k) / (r * (arch ? 16 : 8));
        const wave = Math.sin(a * 6 + t * 2);
        for (let j = 0; j < 10; j++) {
          const d = r - j + 1.4 * wave,
            x = d * Math.cos(a),
            y = d * Math.sin(a);
          if (grain(x, y) > 0.92 - (0.22 * Math.abs(j - 5)) / 5) continue;
          const band =
            Math.floor(j / 2 + (arch ? 0 : fract(a / tau + t * 0.19) * 5)) % 5;
          dot(x, y, grain(y, x) < 0.12 ? tint : spectrum[band]!);
        }
      }
      break;
    }
    case "Solar":
      ring(r * 0.66, gold);
      ring(r * 0.72, tint, 0.65);
      for (let i = 0; i < 24; i++) {
        const a = (i * tau) / 24 + t * 0.28,
          x = r * Math.cos(a),
          y = r * Math.sin(a);
        const size = i % 2 ? 0.14 : 0.34;
        line(x * 0.77, y * 0.77, x * size, y * size, i % 2 ? tint : gold);
        dot(x * 0.66, y * 0.66, white);
      }
      break;
    case "Void":
    case "Nebula": {
      const abyss = aura === "Void";
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < r * 4; j++) {
          const f = j / (r * 4),
            a = phase + (i * tau) / 4 + f * 3.9 - t * 0.65;
          const d = (0.32 + f * 0.73) * r,
            x = d * Math.cos(a),
            y = d * Math.sin(a);
          const width = (1 - f) * r * 0.22;
          for (let k = -Math.ceil(width); k <= width; k++) {
            const u = x + k * Math.cos(a),
              v = y + k * Math.sin(a),
              n = grain(u, v);
            if (n > (abyss ? 1 : 0.72) - (Math.abs(k) / (width + 1)) * 0.58)
              continue;
            let ink = k < 0 ? indigo : PALETTE[29]!;
            if (abyss) ink = black;
            if (n < 0.07) ink = tint;
            if (n < 0.018) ink = white;
            dot(u, v, ink);
          }
        }
      if (abyss) {
        for (let d = 1; d < r * 0.57; d++) ring(d, black);
        ring(r * 0.58, PALETTE[25]!);
        ring(r * 0.61, white, 0.44);
      }
      break;
    }
    case "Shadow":
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < rise + r; j++) {
          const f = j / (rise + r),
            a = i * 2.4 + phase + j * 0.12 - t * 2;
          const x =
              (f - 1) * bend + f * r * (0.43 * Math.sin(a) + (i - 1.5) * 0.34),
            y = rise - j;
          for (let k = -4; k <= 4; k++) {
            const n = grain(x + k, y);
            if (n > 0.88 - 0.14 * Math.abs(k)) continue;
            let ink = black;
            if (Math.abs(k) === 4) ink = PALETTE[5]!;
            else if (n < 0.05) ink = tint;
            dot(x + k, y, ink);
          }
        }
      break;
    case "Moonlight":
    case "Ethereal":
    case "Mist": {
      const halo = r * (0.82 + 0.04 * Math.sin(t * 2));
      if (aura === "Moonlight") {
        ring(halo, silver, 0.62);
        for (let i = 0; i <= r * 4; i++) {
          const a = (Math.PI * i) / (4 * r),
            w = Math.sin(a) * r * 0.23;
          for (let j = 0; j < w; j++)
            dot(
              (halo - j) * Math.cos(a + 2.25),
              (halo - j) * Math.sin(a + 2.25),
              j < 2 ? white : silver,
            );
        }
      } else if (aura === "Ethereal") {
        ring(halo, tint);
        ring(r * 1.57 - halo, white, 0.71);
      }
      for (let i = 0; i < 7; i++) {
        const a = t + phase + i * 2.4,
          f = fract(i / 7 + t * 0.14);
        let x = Math.sin(a) * r * 0.65,
          y = r * (0.7 - 1.6 * f),
          w = r * 0.42;
        if (aura === "Mist") {
          x += bend * Math.sin(t);
          y = (i * rise) / 9;
          w = r * 0.74;
        }
        for (let j = -Math.ceil(w); j < w; j++)
          for (let k = -3; k <= 3; k++) {
            const u = x + j,
              v = y + k + 2 * Math.sin(a + j * 0.18);
            if (grain(u, v) < 0.58 - 0.44 * (j / w) ** 2 - 0.14 * Math.abs(k))
              dot(u, v, k === 0 ? tint : ramp[0]!);
          }
      }
      break;
    }
    case "Crystal":
      for (let i = 0; i < 5; i++) {
        const a = phase + t * 0.55 + (i * tau) / 5,
          x = r * 0.88 * Math.cos(a),
          y = r * 0.88 * Math.sin(a);
        const w = 2 + Math.round(1.6 * (1 + Math.cos(a * 3)));
        for (let j = -7; j <= 7; j++) {
          const edge = Math.round(w * (1 - Math.abs(j) / 7));
          for (let k = -edge; k <= edge; k++) {
            let ink = k < 0 ? ramp[0]! : ramp[2]!;
            if (k === -edge) ink = white;
            else if (k === 0 || k === edge) ink = tint;
            dot(x + k + j * 0.32 * Math.sin(a), y + j, ink);
          }
        }
      }
      break;
    case "Sparkle":
      for (let i = 0; i < 14; i++) {
        const a = phase + (i * tau) / 14,
          d = r * (0.58 + 0.5 * dna01(seed, i));
        const x = Math.cos(a) * d,
          y = Math.sin(a) * d;
        const size = Math.round(2 + 2 * Math.sin(i * 2.4 + t * 4));
        for (let j = -size; j <= size; j++) {
          dot(x + j, y + (i % 2) * j, tint);
          dot(x - (i % 2) * j, y + j, ramp[0]!);
        }
        dot(x, y, white);
      }
      break;
  }
}
