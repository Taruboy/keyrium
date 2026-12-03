import { generate } from "../engine/generator";
import { Particles } from "../engine/particles";
import { Renderer } from "../engine/renderer";
import type { Biome } from "../engine/palettes";
import { act, type SubState } from "./main";

const JAR_ENERGY = 30000;
const STAGE_ENERGY = [1000, 5000, 15000, 30000];
/** Target thumbnail width in CSS px; actual size snaps to an integer device-pixel scale. */
const THUMB_CSS = 130;

export const BIOME_NAMES: Record<Biome, string> = {
  forest_moss: "이끼 숲",
  desert_terrarium: "사막",
  twilight_biolume: "황혼 발광",
};

/** Re-renders a jar from its seed and biome; the same pair always gives the same jar. */
function thumbnail(seed: number, biome: Biome, progress: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  new Renderer(c).draw({ bp: generate(seed, biome), progress, frame: 0, particles: new Particles(), dust: 0, tint: null });
  const dpr = window.devicePixelRatio;
  const k = Math.max(1, Math.floor((THUMB_CSS * dpr) / c.width));
  c.style.width = `${(c.width * k) / dpr}px`;
  c.style.height = `${(c.height * k) / dpr}px`;
  c.setAttribute("role", "img");
  c.setAttribute("aria-label", `${BIOME_NAMES[biome]} 테라리움`);
  return c;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

export function renderShelf(s: SubState): HTMLElement {
  const jar = s.activeJar;
  const progress = Math.min(1, jar.energy / JAR_ENERGY);
  const stage = STAGE_ENERGY.filter((e) => jar.energy >= e).length;

  const archive = el("button", { className: "btn", disabled: !s.canArchive, textContent: "선반에 보관하고 새 병 시작" });
  archive.onclick = () => act("archive_jar");

  const current = el(
    "div",
    { className: "card row" },
    thumbnail(jar.seed, jar.biome, progress),
    el(
      "div",
      {},
      el("div", {}, `지금 키우는 병 · ${BIOME_NAMES[jar.biome]}`),
      el("div", { className: "muted" }, `LV.${stage} · ${Math.floor(progress * 100)}% · ${Math.floor(jar.energy).toLocaleString()} / ${JAR_ENERGY.toLocaleString()}`),
      el("p", { className: "muted" }, s.canArchive ? "완성! 선반에 보관할 수 있어요." : "완성(LV.4)되면 선반에 보관할 수 있어요."),
      archive,
    ),
  );

  const shelf = s.shelf.length
    ? el(
        "div",
        { className: "grid" },
        ...[...s.shelf].reverse().map((j) =>
          el(
            "div",
            { className: "jar card" },
            thumbnail(j.seed, j.biome, 1),
            el("div", {}, BIOME_NAMES[j.biome]),
            el("div", { className: "muted" }, `${new Date(j.completedAt).toLocaleDateString("ko-KR")} · ${Math.floor(j.totalEnergy).toLocaleString()} E`),
          ),
        ),
      )
    : el("p", { className: "empty" }, "아직 완성한 병이 없어요. 병을 완성하면 여기에 전시됩니다.");

  return el("div", {}, current, shelf);
}
