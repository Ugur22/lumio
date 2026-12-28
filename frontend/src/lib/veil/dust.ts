import { veilShape } from "./blur";

interface Speck {
  tier: number;
  x: number;
  y: number;
  jitterX: number;
  jitterY: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  age: number;
  life: number;
  phase: number;
  flicker: number;
  state: "drift" | "gather" | "burst";
}

export interface Reveal {
  x: number;
  y: number;
  elapsed: number;
  duration: number;
  // Radius of the thawed circle; it pushes the dust it passes.
  front: number;
}

const TAU = Math.PI * 2;
const MAX_SPECKS = 3200;
const BURST_SPECKS = 260;
// The closing burst: dust rushes to the tap, holds, then lets go with a ring of light.
export const BURST_LEAD = 0.15;
const GATHER_TIME = 0.095;
const RING_TIME = 0.28;

// A light core in a soft dark halo, so a speck shows on both very dark and very bright pictures.
function sprite(core: number, solid: number, halo: number): HTMLCanvasElement | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const dark = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  dark.addColorStop(0, `rgba(20,16,12,${halo})`);
  dark.addColorStop(0.45, `rgba(20,16,12,${halo * 0.8})`);
  dark.addColorStop(1, "rgba(20,16,12,0)");
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, 32, 32);
  const light = ctx.createRadialGradient(16, 16, 0, 16, 16, 16 * core);
  light.addColorStop(0, "rgba(255,252,245,1)");
  light.addColorStop(solid, "rgba(255,252,245,.95)");
  light.addColorStop(1, "rgba(255,252,245,0)");
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, 32, 32);
  return canvas;
}

// Far, middle, and near; the near tier is larger and out of focus.
const TIER_ALPHA = [0.85, 1, 0.4] as const;
let sprites: (HTMLCanvasElement | null)[] | null = null;
const tierSprites = () => (sprites ??= [sprite(0.62, 0.65, 0.42), sprite(0.58, 0.6, 0.5), sprite(0.72, 0.1, 0.3)]);

export class DustField {
  private specks: Speck[] = [];
  private burst: "idle" | "gathering" | "released" = "idle";
  private unit: number;

  constructor(
    private width: number,
    private height: number,
    compact: boolean,
  ) {
    this.unit = Math.min(1.8, Math.max(0.45, width / 495));
    const density = compact ? 190 : 64;
    const count = Math.min(MAX_SPECKS, Math.round((width * height) / this.unit ** 1.5 / density));
    for (let i = 0; i < count; i++) {
      const speck = this.born();
      // Staggered ages keep the density steady instead of pulsing.
      speck.age = Math.random() * speck.life;
      this.specks.push(speck);
    }
  }

  private born(): Speck {
    let x = 0;
    let y = 0;
    for (let i = 0; i < 30; i++) {
      x = Math.random();
      y = Math.random();
      if (Math.random() < 0.07 + 0.93 * veilShape(x * 2 - 1, y * 2 - 1)) break;
    }
    const roll = Math.random();
    const tier = roll < 0.76 ? 0 : roll < 0.95 ? 1 : 2;
    const size = tier === 0 ? 1 + Math.random() : tier === 1 ? 2 + Math.random() * 0.8 : 4 + Math.random() * 3;
    return {
      tier,
      x: x * this.width,
      y: y * this.height,
      jitterX: (Math.random() - 0.5) * 14,
      jitterY: (Math.random() - 0.5) * 14,
      vx: 0,
      vy: 0,
      size: size * (0.6 + 0.4 * this.unit),
      alpha: TIER_ALPHA[tier] * (0.6 + 0.4 * Math.random()),
      age: 0,
      life: 0.4 + Math.random() * 0.5,
      phase: Math.random() * TAU,
      flicker: 5 + Math.random() * 6,
      state: "drift",
    };
  }

  draw(ctx: CanvasRenderingContext2D, dt: number, clock: number, reveal: Reveal | null) {
    const u = this.unit;
    const burstTime = reveal ? reveal.elapsed - (reveal.duration - BURST_LEAD) : -1;
    if (reveal && burstTime >= 0) this.advanceBurst(reveal, burstTime);

    const driftX = (9 + 4 * Math.sin(clock * 0.5)) * u;
    const driftY = (-5 + 4 * Math.cos(clock * 0.37)) * u;
    const images = tierSprites();
    for (let i = this.specks.length - 1; i >= 0; i--) {
      const p = this.specks[i]!;
      p.age += dt;
      if (p.age >= p.life) {
        if (reveal) {
          this.specks.splice(i, 1);
          continue;
        }
        this.specks[i] = this.born();
        continue;
      }
      if (reveal) this.push(p, reveal, dt);
      if (p.state !== "gather") {
        p.x += (p.vx + driftX + p.jitterX) * dt;
        p.y += (p.vy + driftY + p.jitterY) * dt;
      }
      const alpha = p.alpha * Math.sin((Math.PI * p.age) / p.life) * (0.75 + 0.25 * Math.sin(p.phase + clock * p.flicker));
      const image = images[p.tier];
      if (alpha < 0.02 || !image) continue;
      ctx.globalAlpha = alpha;
      ctx.drawImage(image, p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
    }
    if (reveal && burstTime >= 0) this.drawLight(ctx, reveal, burstTime);
    ctx.globalAlpha = 1;
  }

  private push(p: Speck, { x, y, front }: Reveal, dt: number) {
    const dx = p.x - x;
    const dy = p.y - y;
    const distance = Math.hypot(dx, dy) || 1;
    if (p.state === "gather") {
      p.age = p.life * 0.5;
      const k = 1 - Math.exp(-dt * (18 + 34 * p.alpha));
      p.x -= dx * k - dy * k * 0.3;
      p.y -= dy * k + dx * k * 0.3;
    } else if (p.state === "drift" && distance < front) {
      const speed = (260 + 220 * p.alpha) * this.unit;
      const k = 1 - Math.exp(-dt * 16);
      p.vx += ((dx / distance) * speed - p.vx) * k;
      p.vy += ((dy / distance) * speed - p.vy) * k;
    }
  }

  private advanceBurst({ x, y }: Reveal, time: number) {
    const u = this.unit;
    if (this.burst === "idle") {
      this.burst = "gathering";
      const count = Math.min(BURST_SPECKS, Math.round((this.width * this.height) / 400));
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const distance = (35 + Math.random() * 120) * u;
        this.specks.push({
          ...this.born(),
          tier: Math.random() < 0.8 ? 0 : 1,
          size: (1.2 + Math.random() * 1.2) * (0.6 + 0.4 * u),
          x: x + Math.cos(angle) * distance,
          y: y + Math.sin(angle) * distance,
          alpha: 0.9,
          life: 0.65,
          state: "gather",
        });
      }
    } else if (this.burst === "gathering" && time >= GATHER_TIME) {
      this.burst = "released";
      for (const p of this.specks) {
        if (p.state !== "gather") continue;
        const angle = Math.random() * TAU;
        const speed = (120 + Math.random() * 520) * u;
        p.vx = Math.cos(angle) * speed;
        p.vy = Math.sin(angle) * speed;
        p.age = p.life * 0.45;
        p.state = "burst";
      }
    }
  }

  private drawLight(ctx: CanvasRenderingContext2D, { x, y }: Reveal, time: number) {
    const u = this.unit;
    if (time < GATHER_TIME) {
      const radius = 34 * u;
      const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
      glow.addColorStop(0, "rgba(255,251,236,.95)");
      glow.addColorStop(0.3, "rgba(255,236,190,.4)");
      glow.addColorStop(1, "rgba(255,236,190,0)");
      ctx.globalAlpha = Math.min(1, time / 0.07);
      ctx.fillStyle = glow;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      return;
    }
    const t = Math.min(1, (time - GATHER_TIME) / RING_TIME);
    const radius = (14 + 136 * (1 - (1 - t) ** 2)) * u;
    const ring = ctx.createRadialGradient(x, y, Math.max(0, radius - 26 * u), x, y, radius + 4 * u);
    ring.addColorStop(0, "rgba(255,248,226,0)");
    ring.addColorStop(0.72, "rgba(255,248,226,.85)");
    ring.addColorStop(1, "rgba(255,248,226,0)");
    ctx.globalAlpha = (1 - t) ** 2;
    ctx.fillStyle = ring;
    ctx.fillRect(0, 0, this.width, this.height);
  }
}
