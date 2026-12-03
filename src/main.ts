import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { generate, H, W, type Blueprint } from "./engine/generator";
import { CRITTER_STEP_FRAMES, Particles } from "./engine/particles";
import { Renderer } from "./engine/renderer";
import { timeTint, type Biome } from "./engine/palettes";

export interface Snapshot {
  seed: number;
  biome: Biome;
  energy: number;
  todayKeystrokes: number;
  dust: number;
  timeTintEnabled: boolean;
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
const FPS = 12;

const art = document.createElement("canvas");
const renderer = new Renderer(art);
const view = document.getElementById("view") as HTMLCanvasElement;
const ctx = view.getContext("2d")!;

export const world = {
  snap: { seed: 1, biome: "forest_moss", energy: 0, todayKeystrokes: 0, dust: 0, timeTintEnabled: true } as Snapshot,
  bp: generate(1, "forest_moss") as Blueprint,
  particles: new Particles(),
  flow: false,
  frame: 0,
  /** Debug overrides (browser preview only). */
  progressOverride: null as number | null,
  hourOverride: null as number | null,
  scaleOverride: null as number | null,
};

export function load(snap: Snapshot) {
  world.snap = snap;
  if (snap.seed !== world.bp.seed || snap.biome !== world.bp.biome) world.bp = generate(snap.seed, snap.biome);
}

export function progress(): number {
  return world.progressOverride ?? Math.min(1, Math.max(0, world.snap.energy / ENERGY_PER_JAR));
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
function needsDraw(key: string, p: number): boolean {
  const { bp, frame, particles: fx } = world;
  if (key !== lastKey || fx.busy()) return true;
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
  const key = `${world.bp.seed}|${world.bp.biome}|${p}|${tint?.color}|${world.snap.dust}|${view.width}`;
  if (!needsDraw(key, p)) return;
  lastKey = key;
  renderer.draw({ bp: world.bp, progress: p, frame: world.frame, particles: world.particles, dust: world.snap.dust, tint });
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
} else {
  import("./debug").then((m) => m.mount());
}

resize();
window.addEventListener("resize", resize);
setInterval(frame, 1000 / FPS);
