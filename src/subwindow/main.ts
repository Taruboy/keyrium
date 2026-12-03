import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Biome } from "../engine/palettes";
import { renderShelf } from "./shelf";
import { renderSettings } from "./settings";

export interface Jar {
  id: string;
  seed: number;
  biome: Biome;
  energy: number;
}

export interface ShelfJar {
  id: string;
  seed: number;
  biome: Biome;
  totalEnergy: number;
  completedAt: string;
}

export interface SubState {
  activeJar: Jar;
  shelf: ShelfJar[];
  unlockedBiomes: Biome[];
  completedCount: number;
  opacity: number;
  timeTintEnabled: boolean;
  canArchive: boolean;
}

type Tab = "shelf" | "settings";

const panel = document.getElementById("panel")!;
let tab: Tab = location.hash === "#settings" ? "settings" : "shelf";
let state: SubState;

/** Runs a state-changing command and re-renders from the state it returns. */
export async function act(cmd: string, args?: Record<string, unknown>) {
  try {
    state = await invoke<SubState>(cmd, args);
    render();
  } catch (e) {
    console.error(cmd, e);
  }
}

function render() {
  document.querySelectorAll<HTMLButtonElement>("nav button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
  panel.setAttribute("aria-labelledby", `tab-${tab}`);
  panel.replaceChildren(tab === "shelf" ? renderShelf(state) : renderSettings(state));
}

document.querySelectorAll<HTMLButtonElement>("nav button").forEach((b) => {
  b.onclick = () => {
    tab = b.dataset.tab as Tab;
    render();
  };
});

listen<Tab>("sub-tab", (e) => {
  tab = e.payload;
  render();
});
// Energy keeps growing while the window is open; refresh whenever it regains focus.
getCurrentWindow().onFocusChanged(({ payload: focused }) => focused && act("get_sub_state"));
act("get_sub_state");
