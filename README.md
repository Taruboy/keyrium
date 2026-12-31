<p align="center"><img src="docs/assets/keyrium.gif" width="288" alt="숲 병이 타자에 맞춰 자라고, 사막과 황혼 병으로 바뀌는 Keyrium 소개 애니메이션"></p>

<h1 align="center">Keyrium</h1>
<p align="center">치는 만큼 자라는 바탕화면 테라리움</p>
<p align="center"><a href="https://taruboy.github.io/keyrium/">소개 페이지</a> · <a href="https://github.com/Taruboy/keyrium/releases/latest">내려받기</a></p>

Keyrium은 Windows 바탕화면에 놓이는 작은 픽셀아트 유리병입니다. 키보드를 칠 때마다 병 안의 정원이 자랍니다. 돌볼 필요는 없습니다. 평소처럼 일하면 됩니다.

## 자라는 방식

| 입력 | 성장 | 병 안에서 |
| --- | --- | --- |
| 키 하나 | +1 | 빛 알갱이가 떨어져요 |
| Enter | +2 | 물방울이 스며들어요 |
| 마우스 클릭 | +0.5 | 포자가 튀어 올라요 |
| 10초에 25타 이상 (몰입) | ×1.5 | 반딧불이가 날아요 |
| 48시간 쉼 (휴면) | — | 시들지 않고 먼지만 앉아요. 20타면 털려요 |

병은 30,000에서 완성되어 선반에 보관되고, 다음 바이옴이 열립니다.
**숲 이끼**로 시작해 한 병을 채우면 **사막 테라리움**이, 두 병을 채우면 **황혼 발광**이 열립니다. 병의 모양은 씨앗마다 절차적으로 만들어집니다.

## 개인정보

- 키를 **몇 번** 눌렀는지만 셉니다. 어떤 글자를 쳤는지, 마우스가 어디 있는지, 어떤 창을 쓰는지는 읽지도 저장하지도 않습니다.
- 기록은 `%APPDATA%\Keyrium\save.json` 하나에만 남고, 어디로도 보내지 않습니다.

## 쓰는 법

1. [릴리스](https://github.com/Taruboy/keyrium/releases/latest)에서 설치 파일(`.msi` 또는 `-setup.exe`)을 받아 실행합니다. Windows 10/11용입니다.
2. 트레이 아이콘 메뉴에서 선반, 설정, 위치 잠금, 바탕화면 고정 / 항상 위(클릭 통과), 크기(2–4배), 자동 실행을 고릅니다.
3. 병 위에 마우스를 올리면 오늘 타수와 단계가 보입니다(항상 위 모드에서는 Alt를 누른 채). Alt를 누른 채 끌면 잠겨 있어도 옮겨집니다.

병은 포커스를 빼앗지 않고, Win+D로 바탕화면을 봐도 사라지지 않습니다. 본체 메모리는 약 4MB입니다(WebView2 별도).

## 직접 빌드하기

[Rust](https://rustup.rs), Node.js 20 이상, WebView2(Windows 11에는 기본 포함)가 필요합니다.

```powershell
npm install
npm run tauri dev     # 위젯 실행
npm run dev           # 브라우저 미리보기 (http://localhost:1420, 성장·바이옴 조절 패널)
npm run tauri build   # src-tauri/target/release/bundle 에 MSI·NSIS 설치 파일
```

## 구조

```
src/engine/     픽셀아트 생성기와 Canvas 렌더러 (96×112 논리 픽셀)
src/main.ts     위젯 화면, 입력 묶음 처리
src/subwindow/  선반·설정 창
src-tauri/      Rust: 전역 입력 후크, 창 동작, 저장, 트레이
docs/init/      기획 문서 (PRD, UI, 기술, 단계별 계획)
docs/           소개 페이지 (GitHub Pages)
```

## 라이선스

[MIT](LICENSE). 소개 페이지의 Inter와 Pretendard 글꼴은 SIL Open Font License를 따릅니다(`docs/bridge/fonts`).
