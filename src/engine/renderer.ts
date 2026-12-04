// Draws one 96×112 frame in five layers: GlassBack → Substrate → Flora → Particles & Critters → GlassFront.
// Static layers are cached; per frame only swaying tips, particles, glows and dust are redrawn.

import { CORK, GRAVEL_TOP, H, W, insideJar, type Blueprint, type Px } from "./generator";
import { GLASS, PARTICLE_COLORS, type Tint } from "./palettes";
import { mulberry32 } from "./prng";
import type { Particles } from "./particles";

export interface View {
  bp: Blueprint;
  progress: number;
  frame: number;
  particles: Particles;
  dust: number;
  tint: Tint | null;
}

const HALO_ALPHA = 0.35;
const SHINE_ALPHA = 0.6;

type Ctx = CanvasRenderingContext2D;

function layer(draw: (ctx: Ctx) => void): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  draw(c.getContext("2d")!);
  return c;
}

function dot(ctx: Ctx, x: number, y: number, color: string, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(Math.floor(x), Math.floor(y), 1, 1);
  ctx.globalAlpha = 1;
}

/** Dot halo instead of shadowBlur: same colour at 35% on the 4 neighbours inside the jar. */
function glowDot(ctx: Ctx, x: number, y: number, color: string, alpha = 1) {
  x = Math.floor(x);
  y = Math.floor(y);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (insideJar(x + dx, y + dy)) dot(ctx, x + dx, y + dy, color, HALO_ALPHA * alpha);
  }
  dot(ctx, x, y, color, alpha);
}

function forEachInterior(fn: (x: number, y: number) => void) {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (insideJar(x, y)) fn(x, y);
}

const OUTLINE_PX = 2;
const isCork = (x: number, y: number) => x >= CORK.x0 && x <= CORK.x1 && y >= CORK.y0 && y <= CORK.y1;

/** Pixels just outside `filled` (4-neighbour), i.e. one ring grown around it. */
function ring(filled: Set<number>): [number, number][] {
  const out: [number, number][] = [];
  const has = (x: number, y: number) => x >= 0 && x < W && y >= 0 && y < H && filled.has(y * W + x);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!has(x, y) && (has(x + 1, y) || has(x - 1, y) || has(x, y + 1) || has(x, y - 1))) out.push([x, y]);
    }
  }
  return out;
}

// Silhouette = glass interior + cork; the outline grows OUTLINE_PX rings around it, the rim one more.
const silhouette = new Set<number>();
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (insideJar(x, y) || isCork(x, y)) silhouette.add(y * W + x);
const OUTLINE: [number, number][] = [];
for (let i = 0; i < OUTLINE_PX; i++) {
  const r = ring(silhouette);
  for (const [x, y] of r) silhouette.add(y * W + x);
  OUTLINE.push(...r);
}
const RIM = ring(silhouette);

/** Interior pixels touching the wall (sides and top): the glass edge catches light, more on the left. */
const GLOSS: [number, number, number][] = [];
forEachInterior((x, y) => {
  if (!insideJar(x - 1, y) || !insideJar(x + 1, y) || !insideJar(x, y - 1)) GLOSS.push([x, y, x < W / 2 ? 0.45 : 0.2]);
});

const BACKDROP_ALPHA = 0.94;
const BACKDROP_BANDS = 4;
const NECK_TOP = 17;

/** Interior fill in a few flat bands (pixel-art gradient), lighter at the top, with the wall gloss
 *  behind substrate and flora so soil and plants cover it naturally. */
function backdrop(bp: Blueprint): HTMLCanvasElement {
  const [top, bottom] = bp.palette.backdrop.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
  return layer((ctx) => {
    forEachInterior((x, y) => {
      const band = Math.floor(((y - NECK_TOP) / (GRAVEL_TOP - NECK_TOP)) * BACKDROP_BANDS);
      const t = Math.min(BACKDROP_BANDS - 1, Math.max(0, band)) / (BACKDROP_BANDS - 1);
      const [r, g, b] = top.map((v, i) => Math.round(v + (bottom[i] - v) * t));
      dot(ctx, x, y, `rgb(${r},${g},${b})`, BACKDROP_ALPHA);
    });
    for (const [x, y, a] of GLOSS) dot(ctx, x, y, GLASS.shine, a);
  });
}

const GLASS_FRONT = layer((ctx) => {
  for (const [x, y] of RIM) dot(ctx, x, y, GLASS.rim, 0.55);
  for (const [x, y] of OUTLINE) dot(ctx, x, y, GLASS.outline);
  for (let y = CORK.y0; y <= CORK.y1; y++) {
    for (let x = CORK.x0; x <= CORK.x1; x++) {
      const edgeDark = y === CORK.y1 || x === CORK.x1;
      const edgeLight = y === CORK.y0 || x === CORK.x0;
      const grain = (x * 7 + y * 13) % 11 === 0;
      dot(ctx, x, y, edgeDark || grain ? GLASS.corkDark : edgeLight ? GLASS.corkLight : GLASS.cork);
    }
  }
  // Top-left diagonal reflection: 12px streak + one dot.
  for (let i = 0; i < 12; i++) dot(ctx, 18 + Math.floor(i / 4), 30 + i, GLASS.shine, SHINE_ALPHA);
  dot(ctx, 21, 45, GLASS.shine, SHINE_ALPHA);
});

function substrate(bp: Blueprint): HTMLCanvasElement {
  const r = mulberry32(bp.seed ^ 0x5eed);
  const { soil, gravel } = bp.palette;
  const cells = new Map<number, string>();
  return layer((ctx) =>
    forEachInterior((x, y) => {
      if (y >= GRAVEL_TOP) {
        const key = (x >> 1) * 1000 + (y >> 1); // 2×2 pebbles
        if (!cells.has(key)) cells.set(key, gravel[r() < 0.55 ? 0 : 1]);
        dot(ctx, x, y, cells.get(key)!);
      } else if (y >= bp.ground[x]) {
        const depth = y - bp.ground[x];
        const c = depth === 0 ? soil.surface : depth === 1 && r() < 0.5 ? soil.surface : r() < 0.06 ? soil.accent : soil.deep;
        dot(ctx, x, y, c);
      }
    }),
  );
}

export class Renderer {
  private ctx: Ctx;
  private bp: Blueprint | null = null;
  private soil: HTMLCanvasElement | null = null;
  private back: HTMLCanvasElement | null = null;
  private floraKey = "";
  private flora = layer(() => {});
  private shownAt = -1;
  private shown: Px[] = [];
  private tints = new Map<string, HTMLCanvasElement>();

  constructor(target: HTMLCanvasElement) {
    target.width = W;
    target.height = H;
    this.ctx = target.getContext("2d")!;
  }

  private setBlueprint(bp: Blueprint) {
    this.bp = bp;
    this.soil = substrate(bp);
    this.back = backdrop(bp);
    this.floraKey = "";
    this.shownAt = -1;
  }

  private revealed(bp: Blueprint, progress: number): Px[] {
    if (progress !== this.shownAt) {
      this.shownAt = progress;
      this.shown = bp.flora.filter((p) => p.at <= progress);
    }
    return this.shown;
  }

  /** Non-swaying revealed pixels; glow pixels are left for the post-tint pass at night. */
  private staticFlora(shown: Px[], night: boolean): HTMLCanvasElement {
    const key = `${shown.length}|${night}`;
    if (key !== this.floraKey) {
      this.floraKey = key;
      this.flora = layer((ctx) => {
        for (const p of shown) if (!p.sway && !(night && p.glow)) dot(ctx, p.x, p.y, p.c);
      });
    }
    return this.flora;
  }

  private tintLayer(color: string): HTMLCanvasElement {
    let c = this.tints.get(color);
    if (!c) {
      c = layer((ctx) => forEachInterior((x, y) => dot(ctx, x, y, color)));
      this.tints.set(color, c);
    }
    return c;
  }

  draw(v: View) {
    const { bp, progress, frame, particles: fx } = v;
    if (bp !== this.bp) this.setBlueprint(bp);
    const ctx = this.ctx;
    const night = v.tint?.night ?? false;
    const shown = this.revealed(bp, progress);
    const dx = fx.swayOffset(frame);
    const swayX = (p: Px) => (insideJar(p.x + dx, p.y) ? p.x + dx : p.x);

    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this.back!, 0, 0);
    ctx.drawImage(this.soil!, 0, 0);
    ctx.drawImage(this.staticFlora(shown, night), 0, 0);
    for (const p of shown) if (p.sway && !(night && p.glow)) dot(ctx, swayX(p), p.y, p.c);

    if (bp.critter && progress >= bp.critter.at) this.drawCritter(bp, fx);
    for (const p of fx.list) {
      const fade = Math.min(1, p.life / 6);
      dot(ctx, p.x, p.y, p.c, fade);
      if (p.drop) dot(ctx, p.x, p.y - 1, PARTICLE_COLORS.waterLight, fade);
    }

    if (v.tint) {
      ctx.globalAlpha = v.tint.alpha;
      ctx.drawImage(this.tintLayer(v.tint.color), 0, 0);
      ctx.globalAlpha = 1;
    }
    if (night) for (const p of shown) if (p.glow) glowDot(ctx, p.sway ? swayX(p) : p.x, p.y, p.c);
    this.drawAmbient(bp, frame, fx);

    ctx.drawImage(GLASS_FRONT, 0, 0);
    for (const [x, y] of bp.dustSpots.slice(0, v.dust)) {
      dot(ctx, x, y, PARTICLE_COLORS.dust, 0.55);
      dot(ctx, x + 1, y, PARTICLE_COLORS.dust, 0.3);
    }
    if (progress >= 1) this.drawSparkle(frame);
  }

  private drawCritter(bp: Blueprint, fx: Particles) {
    const { sprite, ramp } = bp.critter!;
    const w = sprite[0].length;
    const x0 = fx.critterX;
    const gy = Math.min(...bp.ground.slice(x0, x0 + w));
    sprite.forEach((row, dy) =>
      [...row].forEach((ch, i) => {
        if (ch === ".") return;
        const x = x0 + (fx.critterDir > 0 ? i : w - 1 - i);
        const c = ch === "1" ? ramp.shadow : ch === "2" ? ramp.base : ch === "3" ? ramp.highlight : ramp.glow;
        dot(this.ctx, x, gy - sprite.length + dy, c);
      }),
    );
  }

  /** Flow fireflies (all biomes) and Twilight's always-drifting spores: glow above the tint. */
  private drawAmbient(bp: Blueprint, frame: number, fx: Particles) {
    const glow = bp.palette.plant.glow;
    if (fx.fireflyAlpha > 0) {
      for (let i = 0; i < bp.fireflies; i++) {
        const x = 48 + 24 * Math.sin(frame * 0.045 + i * 2.4);
        const y = 58 + 14 * Math.sin(frame * 0.07 + i * 1.7);
        const blink = 0.6 + 0.4 * Math.sin(frame * 0.3 + i);
        glowDot(this.ctx, x, y, glow, fx.fireflyAlpha * blink);
      }
    }
    if (bp.biome === "twilight_biolume") {
      for (let i = 0; i < 6; i++) {
        const x = 48 + 26 * Math.sin(frame * 0.012 * (1 + i * 0.3) + i * 1.1);
        const y = 88 - ((i * 11 + frame * 0.08) % 58);
        if (insideJar(Math.floor(x), Math.floor(y))) glowDot(this.ctx, x, y, i % 2 ? glow : bp.palette.plant.highlight, 0.8);
      }
    }
  }

  /** Completed jar: one soft glint wandering the outline. */
  private drawSparkle(frame: number) {
    const [x, y] = OUTLINE[Math.floor(frame / 4) * 37 % OUTLINE.length];
    const a = 0.5 + 0.3 * Math.sin(frame);
    dot(this.ctx, x, y, GLASS.shine, a);
    for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) dot(this.ctx, x + ox, y + oy, GLASS.shine, a * HALO_ALPHA);
  }
}
