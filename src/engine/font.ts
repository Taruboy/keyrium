// 3×5 pixel font drawn from code (no font files), for the hover tooltip under the jar.

import { W } from "./generator";

const GLYPHS: Record<string, string[]> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "010", "010", "010"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  T: ["111", "010", "010", "010", "010"],
  O: ["010", "101", "101", "101", "010"],
  D: ["110", "101", "101", "101", "110"],
  A: ["010", "101", "111", "101", "101"],
  Y: ["101", "101", "010", "010", "010"],
  L: ["100", "100", "100", "100", "111"],
  V: ["101", "101", "101", "101", "010"],
  ".": ["0", "0", "0", "0", "1"],
  ",": ["0", "0", "0", "1", "1"],
  "|": ["1", "1", "1", "1", "1"],
  "(": ["01", "10", "10", "10", "01"],
  ")": ["10", "01", "01", "01", "10"],
  "%": ["101", "001", "010", "100", "101"],
  " ": ["0", "0", "0", "0", "0"],
};

const TIP_TOP = 104;
const TIP_BG = "#2B3340";
const TIP_FG = "#F4E285";

export function textWidth(text: string): number {
  return [...text].reduce((w, ch) => w + (GLYPHS[ch]?.[0].length ?? 3) + 1, -1);
}

function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  for (const ch of text) {
    const g = GLYPHS[ch];
    if (!g) continue;
    g.forEach((row, dy) => [...row].forEach((bit, dx) => bit === "1" && ctx.fillRect(x + dx, y + dy, 1, 1)));
    x += g[0].length + 1;
  }
}

/** Label in the strip below the jar (y 104–111); drops the TODAY prefix if it would not fit. */
export function drawTooltip(ctx: CanvasRenderingContext2D, today: string, rest: string, alpha: number) {
  let text = `TODAY ${today} | ${rest}`;
  if (textWidth(text) > W - 4) text = `${today} | ${rest}`;
  const w = textWidth(text);
  const x = Math.floor((W - w) / 2);
  ctx.globalAlpha = alpha * 0.85;
  ctx.fillStyle = TIP_BG;
  ctx.fillRect(x - 2, TIP_TOP, w + 4, 8);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = TIP_FG;
  drawText(ctx, text, x, TIP_TOP + 1);
  ctx.globalAlpha = 1;
}
