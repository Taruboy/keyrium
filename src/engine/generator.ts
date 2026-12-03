// Pre-generate & reveal: the finished (Stage 4) jar is generated once from (seed, biome);
// every pixel carries `at` ∈ [0, 1] and is drawn once `at <= progress`.

import { mulberry32, randInt, type Rng } from "./prng";
import { OBJECT_RAMPS, PALETTES, type Biome, type BiomePalette, type Ramp } from "./palettes";
import { SPRITES, mirror, type Sprite } from "./sprites";

export const W = 96;
export const H = 112;

// Interior of the glass (the 1px outline sits just outside these).
const BODY = { x0: 15, y0: 26, x1: 80, y1: 102, r: 7 };
const NECK = { x0: 33, y0: 17, x1: 62, y1: 25 };
export const CORK = { x0: 34, y0: 6, x1: 61, y1: 15 };
export const GRAVEL_TOP = 94;
const PLANT = { x0: 18, x1: 77, top: 28 };
const WALL_MARGIN = 4;

export function insideJar(x: number, y: number): boolean {
  if (x >= NECK.x0 && x <= NECK.x1 && y >= NECK.y0 && y <= NECK.y1) return true;
  if (x < BODY.x0 || x > BODY.x1 || y < BODY.y0 || y > BODY.y1) return false;
  const dx = Math.max(BODY.x0 + BODY.r - x, 0, x - (BODY.x1 - BODY.r));
  const dy = Math.max(BODY.y0 + BODY.r - y, 0, y - (BODY.y1 - BODY.r));
  return dx * dx + dy * dy <= BODY.r * BODY.r + BODY.r;
}

export interface Px {
  x: number;
  y: number;
  c: string;
  at: number;
  /** Top 40% of a stem: shifts ±1px with wind. */
  sway: boolean;
  glow: boolean;
}

export interface Blueprint {
  seed: number;
  biome: Biome;
  palette: BiomePalette;
  /** Soil surface y per column. */
  ground: number[];
  flora: Px[];
  critter: { sprite: Sprite; ramp: Ramp; at: number } | null;
  fireflies: number;
  /** Where dormancy dust settles on the glass. */
  dustSpots: [number, number][];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function stamp(out: Px[], s: Sprite, x0: number, y0: number, ramp: Ramp, at: number, sway = false) {
  s.forEach((row, dy) =>
    [...row].forEach((ch, dx) => {
      const x = x0 + dx;
      const y = y0 + dy;
      if (ch === "." || !insideJar(x, y)) return;
      const c = ch === "1" ? ramp.shadow : ch === "2" ? ramp.base : ch === "3" ? ramp.highlight : ramp.glow;
      out.push({ x, y, c, at, sway, glow: ch === "G" });
    }),
  );
}

function makeGround(r: Rng): number[] {
  const ground = new Array<number>(W).fill(84);
  let y = 84;
  for (let x = BODY.x0; x <= BODY.x1; x++) {
    if (r() < 0.3) y = clamp(y + (r() < 0.5 ? -1 : 1), 82, 86);
    ground[x] = y;
  }
  return ground;
}

/** Positions at least `gap` apart; may return fewer than `n` if they do not fit. */
function spread(r: Rng, n: number, lo: number, hi: number, gap: number): number[] {
  const xs: number[] = [];
  for (let tries = 0; xs.length < n && tries < 60; tries++) {
    const x = randInt(r, lo, hi);
    if (xs.every((o) => Math.abs(o - x) >= gap)) xs.push(x);
  }
  return xs.sort((a, b) => a - b);
}

/** Moss / sand ripples: a 1..3px random walk hugging the soil, spreading out from the middle. */
function groundCover(out: Px[], r: Rng, bp: Blueprint) {
  const maxT = bp.biome === "desert_terrarium" ? 2 : 3;
  const [lower, top] = bp.palette.cover;
  let t = 2;
  for (let x = PLANT.x0; x <= PLANT.x1; x++) {
    t = clamp(t + randInt(r, -1, 1), 1, maxT);
    const at = Math.min(0.25, 0.03 + (0.2 * Math.abs(x - 48)) / 30 + r() * 0.02);
    for (let k = 0; k < t; k++) {
      const y = bp.ground[x] - 1 - k;
      const isTop = k === t - 1;
      const glow = bp.biome === "twilight_biolume" && isTop && r() < 0.08;
      out.push({ x, y, c: glow ? bp.palette.plant.highlight : isTop ? top : lower, at, sway: false, glow });
    }
  }
}

interface Tip {
  x: number;
  y: number;
  at: number;
}

/** S-curved stem with alternating leaves every 4px; drifts with momentum, kept off the walls. */
function stem(out: Px[], r: Rng, ramp: Ramp, bp: Blueprint, x: number, h: number, start: number, end: number, leaves: boolean, sprout: boolean): Tip {
  const gy = bp.ground[x];
  let dir = randInt(r, -1, 1);
  let tip: Tip = { x, y: gy - 1, at: start };
  for (let i = 0; i < h; i++) {
    const y = gy - 1 - i;
    if (y < PLANT.top) break;
    if (i > 0) {
      if (r() > 0.7) dir = randInt(r, -1, 1);
      if (x - PLANT.x0 < WALL_MARGIN) dir = 1;
      else if (PLANT.x1 - x < WALL_MARGIN) dir = -1;
      if (i % 2 === 0) x += dir;
    }
    const at = sprout && i < 3 ? 0 : start + (end - start) * (i / h);
    const sway = i >= h * 0.6;
    out.push({ x, y, c: i < h * 0.15 ? ramp.shadow : ramp.base, at, sway, glow: false });
    if (sprout && i === 2) {
      out.push({ x: x - 1, y, c: ramp.highlight, at: 0, sway: false, glow: false });
      out.push({ x: x + 1, y, c: ramp.highlight, at: 0, sway: false, glow: false });
    }
    if (leaves && i >= 3 && i % 3 === 0) {
      const right = Math.floor(i / 3) % 2 === 0;
      const leaf = right ? SPRITES.LEAF_RIGHT : mirror(SPRITES.LEAF_RIGHT);
      stamp(out, leaf, right ? x + 1 : x - 5, y - 2, ramp, at + 0.02, sway);
    }
    tip = { x, y, at };
  }
  return tip;
}

/** 3px column cactus with procedural arms; returns the tops for flowers. */
function cactus(out: Px[], r: Rng, ramp: Ramp, bp: Blueprint, cx: number, h: number, start: number, end: number): Tip[] {
  const gy = bp.ground[cx];
  const put = (x: number, y: number, c: string, at: number) => {
    if (insideJar(x, y) && x >= PLANT.x0 && x <= PLANT.x1 && y >= PLANT.top) out.push({ x, y, c, at, sway: false, glow: false });
  };
  const atFor = (i: number) => start + (end - start) * (i / h);
  for (let i = 0; i < h; i++) {
    const y = gy - 1 - i;
    if (i === h - 1) {
      put(cx, y, ramp.highlight, atFor(i));
      continue;
    }
    put(cx - 1, y, ramp.highlight, atFor(i));
    put(cx, y, ramp.base, atFor(i));
    put(cx + 1, y, ramp.shadow, atFor(i));
    if (i % 3 === 1 && r() < 0.5) put(r() < 0.5 ? cx - 2 : cx + 2, y, ramp.highlight, atFor(i) + 0.02); // spine
  }
  const tops: Tip[] = [{ x: cx, y: gy - h, at: atFor(h - 1) }];

  let side = r() < 0.5 ? -1 : 1;
  for (let a = randInt(r, 0, 2); a > 0; a--, side = -side) {
    const ay = randInt(r, Math.floor(h * 0.35), Math.floor(h * 0.6));
    const len = randInt(r, 2, 3);
    const up = randInt(r, 3, 6);
    const base = atFor(ay) + 0.06;
    const y = gy - 1 - ay;
    for (let k = 1; k <= len; k++) {
      put(cx + side * (1 + k), y, ramp.base, base);
      put(cx + side * (1 + k), y + 1, ramp.shadow, base);
    }
    const xv = cx + side * (1 + len);
    for (let u = 1; u <= up; u++) {
      const at = base + 0.01 * u;
      put(xv, y - u, side < 0 ? ramp.highlight : ramp.base, at);
      put(xv + side, y - u, side < 0 ? ramp.base : ramp.shadow, at);
    }
    tops.push({ x: xv, y: y - up, at: base + 0.01 * up });
  }
  return tops;
}

function onGround(out: Px[], bp: Blueprint, s: Sprite, x: number, ramp: Ramp, at: number) {
  const w = s[0].length;
  const gy = Math.min(...bp.ground.slice(x, x + w));
  stamp(out, s, x, gy - s.length, ramp, at);
}

function onTip(out: Px[], s: Sprite, tip: Tip, ramp: Ramp, at: number) {
  const w = s[0].length;
  stamp(out, s, tip.x - Math.floor(w / 2), tip.y - s.length + 1, ramp, Math.min(0.97, Math.max(at, tip.at + 0.03)), true);
}

export function generate(seed: number, biome: Biome): Blueprint {
  const r = mulberry32(seed);
  const palette = PALETTES[biome];
  const plant = palette.plant;
  const bp: Blueprint = {
    seed,
    biome,
    palette,
    ground: makeGround(r),
    flora: [],
    critter: null,
    fireflies: 1 + (seed % 3),
    dustSpots: [],
  };
  const out = bp.flora;
  groundCover(out, r, bp);

  if (biome === "desert_terrarium") {
    const cols = spread(r, randInt(r, 1, 3), 26, 70, 14);
    const tops = cols.flatMap((cx, k) => cactus(out, r, plant, bp, cx, randInt(r, 16, 34), 0.05 + k * 0.08, randInt(r, 50, 72) / 100));
    spread(r, randInt(r, 2, 3), 20, 75, 6).forEach((x, k) =>
      stem(out, r, { ...plant, base: plant.highlight }, bp, x, randInt(r, 4, 8), k === 0 ? 0 : 0.06, 0.3, false, k === 0),
    );
    spread(r, 2, 20, 72, 10).forEach((x) => onGround(out, bp, SPRITES.PEBBLE, x, OBJECT_RAMPS.pebble, 0.08 + r() * 0.2));
    tops.forEach((t) => r() < 0.8 && onTip(out, SPRITES.CACTUS_FLOWER, t, OBJECT_RAMPS.cactusFlower, 0.55 + r() * 0.3));
    bp.critter = { sprite: SPRITES.BEETLE_RIGHT, ramp: OBJECT_RAMPS.beetle, at: 0.55 };
  } else {
    const twilight = biome === "twilight_biolume";
    const xs = spread(r, randInt(r, twilight ? 2 : 3, twilight ? 3 : 4), 24, 71, 10);
    const tips = xs.map((x, k) =>
      stem(out, r, plant, bp, x, randInt(r, 22, 50), k === 0 ? 0.03 : 0.05 + k * 0.06, randInt(r, 45, 75) / 100, true, k === 0),
    );
    const groundObjects = twilight
      ? [
          ...spread(r, randInt(r, 2, 3), 20, 72, 9).map((x) => [SPRITES.CRYSTAL_GLOW, x, OBJECT_RAMPS.crystal] as const),
          ...spread(r, randInt(r, 1, 2), 20, 70, 9).map((x) => [SPRITES.MUSHROOM_SMALL, x, OBJECT_RAMPS.sporeMushroom] as const),
        ]
      : spread(r, randInt(r, 2, 3), 20, 70, 9).map((x) => [SPRITES.MUSHROOM_SMALL, x, OBJECT_RAMPS.mushroomRed] as const);
    groundObjects.forEach(([s, x, ramp]) => onGround(out, bp, s, x, ramp, 0.25 + r() * 0.3));
    const bloom = twilight ? SPRITES.GLOW_BULB : SPRITES.FLOWER_WILD;
    const bloomRamp = twilight ? OBJECT_RAMPS.glowBulb : OBJECT_RAMPS.flowerWhite;
    tips.forEach((t) => onTip(out, bloom, t, bloomRamp, 0.5 + r() * 0.35));
    if (!twilight) bp.critter = { sprite: SPRITES.SNAIL_RIGHT, ramp: OBJECT_RAMPS.snail, at: 0.55 };
  }

  for (let i = 0; i < 15; i++) bp.dustSpots.push([randInt(r, 20, 75), randInt(r, 32, 92)]);
  return bp;
}
