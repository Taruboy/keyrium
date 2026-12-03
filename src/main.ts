import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";

const W = 96;
const H = 112;

const art = document.createElement("canvas");
art.width = W;
art.height = H;
const a = art.getContext("2d")!;

const view = document.getElementById("view") as HTMLCanvasElement;
const ctx = view.getContext("2d")!;

function outline(x0: number, y0: number, x1: number, y1: number) {
  a.fillRect(x0, y0, x1 - x0 + 1, 1);
  a.fillRect(x0, y1, x1 - x0 + 1, 1);
  a.fillRect(x0, y0, 1, y1 - y0 + 1);
  a.fillRect(x1, y0, 1, y1 - y0 + 1);
}

// ponytail: placeholder jar for checking transparency and scaling; replaced by engine/renderer.ts in Phase 3
function drawPlaceholder() {
  a.fillStyle = "rgba(168, 198, 217, 0.2)";
  a.fillRect(14, 25, 68, 79);
  a.fillRect(32, 16, 32, 9);
  a.fillStyle = "#2B3340";
  outline(14, 25, 81, 103);
  outline(32, 16, 63, 24);
  a.fillStyle = "#B87D4B";
  a.fillRect(34, 6, 28, 10);
}

// Integer scale in device pixels: one art pixel = exactly s physical pixels.
function present() {
  const dpr = window.devicePixelRatio;
  const pw = Math.round(window.innerWidth * dpr);
  const ph = Math.round(window.innerHeight * dpr);
  const s = Math.max(1, Math.floor(Math.min(pw / W, ph / H)));
  view.width = W * s;
  view.height = H * s;
  view.style.width = `${(W * s) / dpr}px`;
  view.style.height = `${(H * s) / dpr}px`;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(art, 0, 0, W * s, H * s);
}

let locked = true;
invoke<boolean>("is_locked").then((v) => {
  locked = v;
});
listen<boolean>("lock-changed", (e) => {
  locked = e.payload;
});

view.addEventListener("mousedown", (e) => {
  if (e.button === 0 && (e.altKey || !locked)) {
    getCurrentWindow().startDragging();
  }
});

drawPlaceholder();
present();
window.addEventListener("resize", present);
