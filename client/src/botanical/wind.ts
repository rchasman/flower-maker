import { clamp } from "./raster.ts";
const K = (2 * Math.PI) / 1100;
export function swayOffset(bend: number, reach: number, up: number) {
  const h = Math.max(0, Math.min(1.25, up / Math.max(1, reach)));
  return Math.floor(bend * h * Math.sqrt(h) + 0.5);
}
export function windBend(
  time: number,
  windX: number,
  windSpeed: number,
  response = 1,
  reducedMotion = false,
) {
  if (reducedMotion || !windSpeed) return 0;
  const phase = time * 1.15 - K * windX;
  const gust = 0.72 + 0.28 * Math.sin(time * 0.37 - 0.35 * K * windX + 1.3);
  const tremor = Math.max(0, response - 1.2) * 0.14 * Math.sin(phase * 6.1);
  return 4.5 * windSpeed * response * (0.25 + Math.sin(phase) * gust + tremor);
}
export function segmentPointDistance(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  px: number,
  py: number,
) {
  const dx = x1 - x0,
    dy = y1 - y0,
    len2 = dx * dx + dy * dy;
  const u = len2 > 1e-6 ? clamp(((px - x0) * dx + (py - y0) * dy) / len2) : 0;
  return Math.hypot(px - (x0 + u * dx), py - (y0 + u * dy));
}
export class WindState {
  windX: number;
  private x: number;
  private amplitude = 1;
  private velocity = 0;
  private lean = 0;
  private gustDisp = 0;
  private gustVel = 0;
  private lastBurstAt = -10;
  constructor(x: number) {
    this.x = this.windX = x;
  }
  /** Inject a cursor-sweep velocity impulse; returns true if strong enough to shed motes. */
  impulse(
    deltaV: number,
    now: number,
    held = false,
    reducedMotion = false,
    cooldown = 0.65,
  ): boolean {
    if (held || reducedMotion || !deltaV) return false;
    this.gustVel = clamp(this.gustVel + deltaV, -42, 42);
    if (Math.abs(deltaV) >= 8 && now - this.lastBurstAt >= cooldown) {
      this.lastBurstAt = now;
      return true;
    }
    return false;
  }
  update(
    x: number,
    time: number,
    dt: number,
    held: boolean,
    windSpeed: number,
    response = 1,
    reducedMotion = false,
  ) {
    dt = clamp(dt, 0, 0.05);
    const drag =
      held && dt > 0 ? clamp(((this.x - x) / dt) * 0.025, -10, 10) : 0;
    this.x = x;
    if (!held) this.windX += (x - this.windX) * (1 - Math.exp(-dt * 4));
    this.amplitude +=
      ((held ? 0.35 : 1) - this.amplitude) * (1 - Math.exp(-dt * 9));
    this.velocity += (drag - this.lean) * 165 * dt;
    this.velocity *= Math.exp(-dt * 15);
    this.lean = clamp(this.lean + this.velocity * dt, -10, 10);
    if (reducedMotion) {
      this.gustDisp = 0;
      this.gustVel = 0;
      return 0;
    }
    // Underdamped spring so cursor sweeps leave a lively botanical sway tail.
    this.gustVel += -this.gustDisp * 34 * dt;
    this.gustVel *= Math.exp(-dt * 3.8);
    this.gustDisp = clamp(this.gustDisp + this.gustVel * dt, -12, 12);
    const ambient = windSpeed
      ? this.amplitude * windBend(time, this.windX, windSpeed, response)
      : 0;
    return clamp(ambient + this.lean + this.gustDisp, -16, 16);
  }
}
