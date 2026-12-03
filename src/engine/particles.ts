// Input-driven effects: light motes (keys), water drops (Enter), falling leaves (Backspace),
// spores (clicks), wind (wheel), plus the wandering critter and Flow fireflies.

import { insideJar, type Blueprint } from "./generator";
import { PARTICLE_COLORS } from "./palettes";
import { mulberry32, randInt } from "./prng";

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  c: string;
  /** Drops are 1×2 and nudge the plants when they land. */
  drop: boolean;
}

const MAX_PARTICLES = 64;
/** Spawns per batch are capped so a burst of typing does not flood the jar. */
const MAX_SPAWN = 4;
const CRITTER_RANGE = [22, 68] as const;
export const CRITTER_STEP_FRAMES = 6;

export class Particles {
  list: Particle[] = [];
  /** Sway energy for stem tops; signed by wind direction. */
  sway = 0;
  /** Horizontal push on floating particles from the wheel. */
  wind = 0;
  fireflyAlpha = 0;
  critterX: number = CRITTER_RANGE[0];
  critterDir = 1;
  private r = mulberry32(Date.now());

  private add(p: Omit<Particle, "maxLife">) {
    if (this.list.length >= MAX_PARTICLES) this.list.shift();
    this.list.push({ ...p, maxLife: p.life });
  }

  light(n: number, bp: Blueprint) {
    for (let i = 0; i < Math.min(n, MAX_SPAWN); i++) {
      const x = randInt(this.r, 20, 75);
      this.add({ x, y: bp.ground[x] - 2, vx: 0, vy: -0.5, life: randInt(this.r, 14, 22), c: PARTICLE_COLORS.light, drop: false });
    }
  }

  drop(n: number) {
    for (let i = 0; i < Math.min(n, MAX_SPAWN); i++) {
      this.add({ x: randInt(this.r, 38, 57), y: 17 - i * 3, vx: 0, vy: 1, life: 120, c: PARTICLE_COLORS.water, drop: true });
    }
  }

  /** A withered leaf drops from a random visible plant pixel. */
  leaf(n: number, bp: Blueprint, progress: number) {
    const visible = bp.flora.filter((p) => p.at <= progress && !p.glow);
    for (let i = 0; i < Math.min(n, MAX_SPAWN) && visible.length; i++) {
      const p = visible[randInt(this.r, 0, visible.length - 1)];
      this.add({ x: p.x, y: p.y, vx: (this.r() - 0.5) * 0.3, vy: 0.4, life: 60, c: PARTICLE_COLORS.leaf, drop: false });
    }
  }

  spore(n: number) {
    for (let i = 0; i < Math.min(n, MAX_SPAWN); i++) {
      this.add({ x: randInt(this.r, 22, 73), y: randInt(this.r, 45, 80), vx: 0, vy: -1, life: 12, c: PARTICLE_COLORS.spore, drop: false });
    }
  }

  dustFall(x: number, y: number) {
    this.add({ x, y, vx: 0, vy: 0.6, life: 30, c: PARTICLE_COLORS.dust, drop: false });
  }

  wheel(delta: number) {
    if (delta === 0) return;
    const dir = Math.sign(delta);
    this.sway = dir;
    this.wind = dir * 0.6;
  }

  update(bp: Blueprint, frame: number, flow: boolean) {
    for (const p of this.list) {
      p.life--;
      p.x += p.vx + this.wind;
      if (p.c === PARTICLE_COLORS.spore && p.maxLife - p.life > 2) p.vy = 0.5; // pop up, then settle
      if (p.drop) p.vy = Math.min(2, p.vy + 0.15);
      p.y += p.vy;
      const gx = Math.floor(p.x);
      const landed = p.vy > 0 && p.y >= (bp.ground[gx] ?? 84) - 1;
      if (landed) {
        if (p.drop) this.sway = this.sway || 1;
        p.life = 0;
      }
      if (!insideJar(gx, Math.floor(p.y))) p.life = 0;
    }
    this.list = this.list.filter((p) => p.life > 0);

    this.sway *= 0.85;
    if (Math.abs(this.sway) < 0.05) this.sway = 0;
    this.wind *= 0.8;
    if (Math.abs(this.wind) < 0.02) this.wind = 0;

    this.fireflyAlpha = Math.min(1, Math.max(0, this.fireflyAlpha + (flow ? 0.1 : -0.08)));

    if (frame % CRITTER_STEP_FRAMES === 0) {
      this.critterX += this.critterDir;
      if (this.critterX <= CRITTER_RANGE[0] || this.critterX >= CRITTER_RANGE[1] || this.r() < 0.01) this.critterDir = -this.critterDir;
    }
  }

  /** True while something input-driven is still moving (particles, sway, fireflies). */
  busy(): boolean {
    return this.list.length > 0 || this.sway !== 0 || this.fireflyAlpha > 0;
  }

  /** Horizontal stem offset (−1..1) for this frame. */
  swayOffset(frame: number): number {
    return Math.max(-1, Math.min(1, Math.round(Math.sin(frame * 0.5) * this.sway)));
  }
}
