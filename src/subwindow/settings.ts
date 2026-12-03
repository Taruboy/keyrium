import type { Biome } from "../engine/palettes";
import { act, type SubState } from "./main";
import { BIOME_NAMES } from "./shelf";

const BIOMES: Biome[] = ["forest_moss", "desert_terrarium", "twilight_biolume"];
const UNLOCK_HINT: Record<Biome, string> = {
  forest_moss: "기본",
  desert_terrarium: "1병 완성 시 해금",
  twilight_biolume: "2병 완성 시 해금",
};

/** Reset asks twice: the first click arms it, the second wipes. */
let resetArmed = false;

export function renderSettings(s: SubState): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = `
    <h2>바이옴 (지금 키우는 병에 바로 적용)</h2>
    <div class="biomes" role="radiogroup" aria-label="바이옴">
      ${BIOMES.map((b) => {
        const locked = !s.unlockedBiomes.includes(b);
        return `<label class="biome"><input type="radio" name="biome" value="${b}" ${b === s.activeJar.biome ? "checked" : ""} ${locked ? "disabled" : ""}>
          <span>${BIOME_NAMES[b]}<br><small class="muted">${locked ? "🔒 " + UNLOCK_HINT[b] : "해금됨"}</small></span></label>`;
      }).join("")}
    </div>
    <h2>위젯</h2>
    <div class="card" style="display:flex;flex-direction:column;gap:10px">
      <label class="inline">투명도 <input id="opacity" type="range" min="60" max="100" step="5" value="${Math.round(s.opacity * 100)}"> <output id="ov">${Math.round(s.opacity * 100)}%</output></label>
      <label class="inline"><input id="tint" type="checkbox" ${s.timeTintEnabled ? "checked" : ""}> 시간대(낮·노을·밤)에 따라 색 바꾸기</label>
    </div>
    <h2>데이터</h2>
    <div class="card row">
      <div style="flex:1" class="muted" id="reset-msg">${resetArmed ? "모든 병, 선반, 기록이 삭제되고 되돌릴 수 없어요." : "병, 선반, 타수 기록을 모두 지웁니다. 위젯 위치와 설정은 유지돼요."}</div>
      ${resetArmed ? `<button class="btn ghost" id="reset-cancel">취소</button><button class="btn danger" id="reset">정말 초기화</button>` : `<button class="btn ghost" id="reset">데이터 초기화</button>`}
    </div>`;

  root.querySelectorAll<HTMLInputElement>("input[name=biome]").forEach((r) => {
    r.onchange = () => act("set_biome", { biome: r.value });
  });
  const opacity = root.querySelector<HTMLInputElement>("#opacity")!;
  opacity.oninput = () => {
    root.querySelector("#ov")!.textContent = `${opacity.value}%`;
  };
  opacity.onchange = () => act("set_opacity", { opacity: Number(opacity.value) / 100 });
  root.querySelector<HTMLInputElement>("#tint")!.onchange = (e) => act("set_time_tint", { enabled: (e.target as HTMLInputElement).checked });

  root.querySelector<HTMLButtonElement>("#reset")!.onclick = () => {
    if (resetArmed) {
      resetArmed = false;
      act("reset_data");
    } else {
      resetArmed = true;
      act("get_sub_state");
    }
  };
  const cancel = root.querySelector<HTMLButtonElement>("#reset-cancel");
  if (cancel) {
    cancel.onclick = () => {
      resetArmed = false;
      act("get_sub_state");
    };
  }
  return root;
}
