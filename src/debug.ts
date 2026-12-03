// Browser-only preview panel (`npm run dev`, outside Tauri): scrub growth, biome, time and
// simulate input. Never loaded inside the widget.

import { applyBatch, load, resize, world, ENERGY_PER_JAR, type Batch } from "./main";
import type { Biome } from "./engine/palettes";

function batch(p: Partial<Batch>): Batch {
  return {
    normal: 0, enter: 0, backspace: 0, clicks: 0, wheelDelta: 0,
    isFlow: world.flow, totalEnergy: world.snap.energy, todayKeystrokes: world.snap.todayKeystrokes,
    dust: world.snap.dust, ...p,
  };
}

export function mount() {
  document.body.style.cssText = "margin:0;display:flex;gap:16px;padding:16px;background:#6b7280;font:13px system-ui;color:#111;overflow:auto";
  const panel = document.createElement("div");
  panel.style.cssText = "display:flex;flex-direction:column;gap:8px;min-width:240px;background:#f3f4f6;padding:12px;border-radius:8px;height:fit-content";
  panel.innerHTML = `
    <label>progress <output id="pv">0</output><input id="progress" type="range" min="0" max="1" step="0.005" value="0" style="width:100%"></label>
    <label>biome <select id="biome">
      <option value="forest_moss">forest_moss</option>
      <option value="desert_terrarium">desert_terrarium</option>
      <option value="twilight_biolume">twilight_biolume</option></select></label>
    <label>seed <input id="seed" type="number" value="1" style="width:110px"> <button id="reseed">random</button></label>
    <label>hour <select id="hour"><option value="">now</option><option>12</option><option>19</option><option>23</option></select></label>
    <label>scale <select id="scale"><option>2</option><option selected>3</option><option>4</option></select></label>
    <div style="display:flex;flex-wrap:wrap;gap:4px">
      <button data-b="normal">key ×4</button><button data-b="enter">Enter</button><button data-b="backspace">Backspace</button>
      <button data-b="clicks">click</button><button data-b="up">wheel ↑</button><button data-b="down">wheel ↓</button>
      <button id="flow">toggle flow</button><button id="dust">dust 15</button><button id="shake">type 5 (shake dust)</button>
    </div>`;
  document.body.append(panel);

  const $ = <T extends HTMLElement>(id: string) => panel.querySelector<T>(`#${id}`)!;
  const reload = () => load({ ...world.snap, seed: Number($<HTMLInputElement>("seed").value) >>> 0, biome: $<HTMLSelectElement>("biome").value as Biome });

  $<HTMLInputElement>("progress").oninput = (e) => {
    const p = Number((e.target as HTMLInputElement).value);
    world.progressOverride = p;
    world.snap.energy = p * ENERGY_PER_JAR;
    $("pv").textContent = `${p.toFixed(3)} (${Math.round(p * ENERGY_PER_JAR)} E)`;
  };
  $<HTMLSelectElement>("biome").onchange = reload;
  $<HTMLInputElement>("seed").onchange = reload;
  $("reseed").onclick = () => {
    $<HTMLInputElement>("seed").value = String(Math.floor(Math.random() * 2 ** 32));
    reload();
  };
  $<HTMLSelectElement>("hour").onchange = (e) => {
    const v = (e.target as HTMLSelectElement).value;
    world.hourOverride = v === "" ? null : Number(v);
  };
  $<HTMLSelectElement>("scale").onchange = (e) => {
    world.scaleOverride = Number((e.target as HTMLSelectElement).value);
    resize();
  };
  world.scaleOverride = 3;
  resize();

  panel.querySelectorAll<HTMLButtonElement>("[data-b]").forEach((btn) => {
    btn.onclick = () => {
      const b = btn.dataset.b!;
      if (b === "up" || b === "down") applyBatch(batch({ wheelDelta: b === "up" ? 1 : -1 }));
      else applyBatch(batch({ [b]: b === "normal" ? 4 : 1 }));
    };
  });
  $("flow").onclick = () => applyBatch(batch({ isFlow: !world.flow }));
  $("dust").onclick = () => (world.snap.dust = 15);
  $("shake").onclick = () => applyBatch(batch({ normal: 5, dust: Math.max(0, world.snap.dust - 4) }));
}
