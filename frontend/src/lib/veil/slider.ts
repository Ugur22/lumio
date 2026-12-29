/** Which way the thumb travels; the picture itself always uncovers from the top down. */
export type SlideDirection = "ltr" | "rtl";

export interface SpringState {
  value: number;
  velocity: number;
}

export interface SpringConfig {
  /** Damping ratio: 1.0 = critically damped (no overshoot), < 1.0 = slightly bouncy. */
  dampingRatio: number;
  /** Approximate settle time in seconds (Apple's response parameter). */
  response: number;
}

export const COMMIT_THRESHOLD = 0.82;
export const PROJECTED_COMMIT_THRESHOLD = 0.85;
export const COMPLETE_THRESHOLD = 0.985;
export const SLIDER_SPRING: SpringConfig = { dampingRatio: 1.0, response: 0.28 };
export const NUDGE_SPRING: SpringConfig = { dampingRatio: 0.72, response: 0.34 };

const DECELERATION_RATE = 0.995;
const VELOCITY_WINDOW_MS = 90;
const MAX_STEP_DT = 1 / 60;

export const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * Exponential-decay momentum projection (Apple WWDC Fluid Interfaces).
 * `velocity` is in normalized progress units per second.
 */
export function projectProgress(position: number, velocity: number, decelerationRate = DECELERATION_RATE): number {
  const projectedDelta = (velocity / 1000) * (decelerationRate / (1 - decelerationRate));
  return position + projectedDelta;
}

/**
 * Decides whether a released drag should commit to fully revealed (1) or spring back to veiled (0).
 * Velocity sign and momentum projection allow a crisp rightward flick to unlock, and a leftward
 * pullback near the end to cancel.
 */
export function shouldCommitReveal(position: number, velocity: number): boolean {
  if (position >= COMPLETE_THRESHOLD && velocity >= -0.25) return true;
  const projected = projectProgress(position, velocity);
  if (velocity < -0.35 && projected < COMMIT_THRESHOLD) return false;
  return position >= COMMIT_THRESHOLD || (velocity > 0.25 && projected >= PROJECTED_COMMIT_THRESHOLD);
}

/** Advances a 1D spring by `dt` seconds using semi-implicit Euler substeps for stability. */
export function stepSpring(state: SpringState, target: number, dt: number, config: SpringConfig = SLIDER_SPRING): SpringState {
  const clampedDt = Math.min(0.05, Math.max(0, dt));
  if (clampedDt === 0) return state;

  const omega = (2 * Math.PI) / config.response;
  const stiffness = omega * omega;
  const damping = 2 * config.dampingRatio * omega;

  let value = state.value;
  let velocity = state.velocity;
  let remaining = clampedDt;

  while (remaining > 0) {
    const h = Math.min(remaining, MAX_STEP_DT);
    const acceleration = -stiffness * (value - target) - damping * velocity;
    velocity += acceleration * h;
    value += velocity * h;
    remaining -= h;
  }

  return { value, velocity };
}

export function isSpringSettled(state: SpringState, target: number): boolean {
  return Math.abs(state.value - target) < 0.002 && Math.abs(state.velocity) < 0.01;
}

/** Tracks recent (position, timestamp) samples to estimate smooth release velocity in units/sec. */
export class VelocityTracker {
  private samples: { value: number; time: number }[] = [];

  reset(value: number, time: number) {
    this.samples = [{ value, time }];
  }

  push(value: number, time: number) {
    this.samples.push({ value, time });
    const cutoff = time - VELOCITY_WINDOW_MS;
    while (this.samples.length > 2 && this.samples[0]!.time < cutoff) {
      this.samples.shift();
    }
  }

  velocity(now: number): number {
    if (this.samples.length < 2) return 0;
    const latest = this.samples[this.samples.length - 1]!;
    // If the pointer paused before lifting, velocity has decayed to zero.
    if (now - latest.time > VELOCITY_WINDOW_MS) return 0;
    const oldest = this.samples[0]!;
    const dt = (latest.time - oldest.time) / 1000;
    if (dt < 0.004) return 0;
    return (latest.value - oldest.value) / dt;
  }
}
