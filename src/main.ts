import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { generate, H, W, type Blueprint } from "./engine/generator";
import { CRITTER_STEP_FRAMES, Particles } from "./engine/particles";
import { Renderer } from "./engine/renderer";
import { timeTint, type Biome } from "./engine/palettes";
import { drawTooltip } from "./engine/font";

export interface Snapshot {
  seed: number;
  biome: Biome;
  energy: number;
  todayKeystrokes: number;
  dust: number;
  timeTintEnabled: boolean;
  opacity: number;
}

export interface Batch {
  normal: number;
  enter: number;
  backspace: number;
  clicks: number;
  wheelDelta: number;
  isFlow: boolean;
  totalEnergy: number;
  todayKeystrokes: number;
  dust: number;
}

export const ENERGY_PER_JAR = 30000;
const STAGE_ENERGY = [1000, 5000, 15000, 30000];
const FPS = 12;
/** Tooltip fades over ~0.25s (3 frames). */
const TIP_FADE_STEP = 1 / 3;

const art = document.createElement("canvas");
const renderer = new Renderer(art);
const view = document.getElementById("view") as HTMLCanvasElement;
const ctx = view.getContext("2d")!;

export const world = {
  snap: { seed: 1, biome: "forest_moss", energy: 0, todayKeystrokes: 0, dust: 0, timeTintEnabled: true, opacity: 1 } as Snapshot,
  bp: generate(1, "forest_moss") as Blueprint,
  particles: new Particles(),
  flow: false,
  frame: 0,
  hover: false,
  tipAlpha: 0,
  /** Debug overrides (browser preview only). */
  progressOverride: null as number | null,
  hourOverride: null as number | null,
  scaleOverride: null as number | null,
};

export function load(snap: Snapshot) {
  world.snap = snap;
  if (snap.seed !== world.bp.seed || snap.biome !== world.bp.biome) world.bp = generate(snap.seed, snap.biome);
  view.style.opacity = String(snap.opacity);
}

export function progress(): number {
  return world.progressOverride ?? Math.min(1, Math.max(0, world.snap.energy / ENERGY_PER_JAR));
}

/** Stage 0–4 from energy (1,000 / 5,000 / 15,000 / 30,000 thresholds). */
export function stage(energy: number): number {
  return STAGE_ENERGY.filter((e) => energy >= e).length;
}

function tooltipParts(): [string, string] {
  const p = progress();
  return [world.snap.todayKeystrokes.toLocaleString("en-US"), `LV.${stage(p * ENERGY_PER_JAR)} (${Math.floor(p * 100)}%)`];
}

export function applyBatch(b: Batch) {
  const { particles: fx, bp } = world;
  fx.light(b.normal, bp);
  fx.drop(b.enter);
  fx.leaf(b.backspace, bp, progress());
  fx.spore(b.clicks);
  fx.wheel(b.wheelDelta);
  for (const [x, y] of bp.dustSpots.slice(b.dust, world.snap.dust)) fx.dustFall(x, y);
  world.flow = b.isFlow;
  world.snap = { ...world.snap, energy: b.totalEnergy, todayKeystrokes: b.todayKeystrokes, dust: b.dust };
}

// Integer scale in device pixels: one art pixel = exactly s physical pixels.
function resize() {
  const dpr = window.devicePixelRatio;
  const fit = Math.floor(Math.min((window.innerWidth * dpr) / W, (window.innerHeight * dpr) / H));
  const s = world.scaleOverride ?? Math.max(1, fit);
  view.width = W * s;
  view.height = H * s;
  view.style.width = `${(W * s) / dpr}px`;
  view.style.height = `${(H * s) / dpr}px`;
}
export { resize };

let lastKey = "";

/** Idle frames are skipped: redraw only on state changes or while something moves. */
function needsDraw(key: string, p: number, tipMoving: boolean): boolean {
  const { bp, frame, particles: fx } = world;
  if (key !== lastKey || fx.busy() || tipMoving) return true;
  if (bp.critter && p >= bp.critter.at && frame % CRITTER_STEP_FRAMES === 0) return true;
  if (bp.biome === "twilight_biolume" && frame % 3 === 0) return true; // drifting spores
  return p >= 1 && frame % 4 === 0; // completion glint
}

function frame() {
  world.frame++;
  world.particles.update(world.bp, world.frame, world.flow);
  const hour = world.hourOverride ?? new Date().getHours();
  const tint = world.snap.timeTintEnabled ? timeTint(hour) : null;
  const p = progress();
  const target = world.hover ? 1 : 0;
  const tipMoving = world.tipAlpha !== target;
  world.tipAlpha = Math.min(1, Math.max(0, world.tipAlpha + Math.sign(target - world.tipAlpha) * TIP_FADE_STEP));
  const tip = world.tipAlpha > 0 ? tooltipParts() : null;
  const key = `${world.bp.seed}|${world.bp.biome}|${p}|${tint?.color}|${world.snap.dust}|${view.width}|${tip}`;
  if (!needsDraw(key, p, tipMoving)) return;
  lastKey = key;
  renderer.draw({ bp: world.bp, progress: p, frame: world.frame, particles: world.particles, dust: world.snap.dust, tint });
  if (tip) drawTooltip(art.getContext("2d")!, tip[0], tip[1], world.tipAlpha);
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, view.width, view.height);
  ctx.drawImage(art, 0, 0, view.width, view.height);
}

if ("__TAURI_INTERNALS__" in window) {
  let locked = true;
  invoke<boolean>("is_locked").then((v) => (locked = v));
  listen<boolean>("lock-changed", (e) => (locked = e.payload));
  view.addEventListener("mousedown", (e) => {
    if (e.button === 0 && (e.altKey || !locked)) getCurrentWindow().startDragging();
  });
  invoke<Snapshot>("snapshot").then(load);
  listen<Batch>("input-batch", (e) => applyBatch(e.payload));
  listen<Snapshot>("jar-changed", (e) => load(e.payload));
  listen<boolean>("alt-hover", (e) => (world.hover = e.payload));
} else {
  import("./debug").then((m) => m.mount());
}
view.addEventListener("mouseenter", () => (world.hover = true));
view.addEventListener("mouseleave", () => (world.hover = false));

resize();
window.addEventListener("resize", resize);
setInterval(frame, 1000 / FPS);
