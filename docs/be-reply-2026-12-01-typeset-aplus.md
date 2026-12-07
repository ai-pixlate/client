# FE 회신 — 자동 높이 운영 연결 · A+ 조판 측정 계약안(2026-12-01)

- 작성: FE. 이 문서의 A+ 형식은 **FE 제안**이며 운영 계약이 아니다. 필드 이름은 모두 제안이다.
- 기준 자료: 작업 지시서(최신 BE 답변 1·2부 요약). 원문 BE 답변은 FE 작업 폴더에 따로 받지 않았다.
- AI 코드: `ai-pixlate/server` develop `bf44dbf`를 읽기만 했다. 대상 파일은 `pipeline/aplus/typeset.py`, `pipeline/handoff/typeset_geometry.py`, `pipeline/handoff/typeset_adjust.py`, `app/html_render.py`, `Dockerfile`이다.
- FE 기준: `feature/third-integration-candidate`.
  - origin·archive push: `de7e948`(glyph-fallback)까지.
  - 이 문서와 함께 만든 로컬 커밋: `a038387`(자동 높이), `b83aa5b`(4B 알약). 아직 push하지 않았다.

## 0. 구현 상태 — 구현과 조사를 나눈다

| 항목 | 상태 | 근거 |
| --- | --- | --- |
| glyph-fallback 허용 | **구현·push** `de7e948` | 합성 입력 브라우저 검증 27건. U+2217 원문 보존. Pretendard 미준비는 계속 차단. `.notdef`(어떤 글꼴로도 못 그리는 글자)는 `glyph-missing`으로 실패. 실제 GS-01 입력은 미검증. BE Chromium의 대체 글꼴 환경도 미검증 |
| 원본 규격 자동 높이 넘침 | **구현(로컬)** `a038387` | `/internal/typeset-render` 응답 `measure.overflow.bottom` = `ink.bottom > y + min(textHeightPx, 섹션 높이 − y)`. 응답 구조는 그대로다 |
| 겹침 | **구현(로컬, 화면 확인용)** `a038387` | N5 겹침 진단을 자동 높이 판정 박스로 계산한다. 서버 판정 필드는 없고, 확정 차단 조건도 아니다 |
| 이미지 경계 이탈 | **기존 그대로** | `lib/n5/typeset-final-output.ts`가 ink와 섹션 이미지 경계를 직접 비교한다. 서버 경계 이탈 API는 계약 전이라 연결하지 않았다 |
| 자리 맞춤 판정 표시 | **조사·계획만** | `lib/n5/fit-judgement.ts`(개발용)는 운영 화면과 API에 연결하지 않았다. 아래 §8 |
| 4B 알약 측정 | **구현(로컬, 개발 측정 경로)** `b83aa5b` | `items[0].title`, `items[1].title` |
| A+ M1 측정 호출 | **형식안만** | 운영 API는 구현하지 않았다 |
| C-1 의미 변경 | **영향 조사만** | BE와 동시에 전환해야 해서 운영 정규화는 바꾸지 않았다 |
| 저장 재확인 503 | **확인만(변경 없음)** | 이미 안전하다. 아래 §10 |

## 1. 원본 규격 자동 높이 — 운영 연결(구현)

- **위치:** `lib/n5/auto-height.ts`의 `applyAutoHeightOverflow`. `/internal/typeset-render`(`render-host.tsx`)만 호출한다.
- **판정 규칙:**
  - 좌·우·위는 공통 측정기의 판정(renderInput box 기준)을 그대로 쓴다.
  - 아래만 `ink.bottom > box.y + min(textHeightPx, sectionHeight − box.y)`로 본다. 같으면 정상이고, 허용 오차는 0이다.
- **응답 구조:** 그대로다. `blocks[].measure.bbox`는 renderInput box(저장 높이 그대로)이고, `textHeightPx`도 기존 필드 그대로다.
- **0.5px 규칙:** 화면 박스가 떨리지 않게 하는 데만 쓴다(`fitBoxToTextHeight`). 판정에는 쓰지 않는다.
  - N5 Auto Height의 섹션 하단 넘침 표시도 이번에 허용 오차 0으로 바꿨다.
  - 저장 높이(`layout_h`, `content.csv`)는 바꾸지 않는다. DB 마이그레이션도 없다.
- **측정 실패:** 글이 있는데 `textHeightPx`를 못 재면 `measurer-failed`(상세 문구 `auto-height: …`)로 끝낸다. 넘침 없음으로 바꾸지 않는다. 빈 글은 넘침 없음이다.
- **A+와의 분리:**
  - 공통 측정기 `openTypesetMeasurer().measure()`의 overflow는 계속 저장·슬롯 상자 네 방향 판정이다.
  - `lib/aplus/*`는 auto-height를 불러오지 않는다(순수 검증으로 확인).
  - A+ 측정은 `/internal/typeset-render`를 쓰면 안 된다. A+ 전용 측정 호출은 §3에서 제안한다.
- **BE 확인 요청:** `typeset_geometry.excess()`는 여전히 저장 box로 양을 계산한다. 그래서 `excess.bottom > 0`인데 `overflow.bottom = false`인 경우가 생긴다. 판정은 overflow를 쓰라는 기존 문서 규칙과는 맞지만, 넘침 양 보고(`remainingOverflow` 등)를 자동 높이 기준으로 바꿀지는 BE·AI가 정해야 한다.

## 2. 겹침(구현, 화면 확인용)

- **판정 박스:** 논리 박스(사용자 초안 → renderInput → 저장 layoutAdjust → 원본)에서 높이만 `min(줄 상자 높이, 섹션 − y)`로 바꾼다. 0.5px 규칙은 쓰지 않는다.
- **대상:** 렌더 대상만 넣는다. 제외 섹션, 편집 불가(`isExcluded`) 블록, 빈 번역문은 뺀다. 높이를 못 재면 논리 박스 그대로 참여한다.
- **새로 생긴 겹침:** `computeJudgeBoxOverlaps`는 저장 박스끼리는 없던 겹침을 `grownOnly`로 따로 표시한다. 순수 검증으로 확인한 경우는 다음과 같다.
  - 높이가 늘어 인접 블록과 겹치는 경우
  - 0.2px만 겹치는 경우
  - 양쪽 블록을 각각 선택한 경우
- **화면:** Mock 진단 HUD(`?debugOverlap=1`)에서만 보인다. 서버 판정 필드는 없고, 확정 차단에는 쓰지 않는다.
- **BE·AI 쪽:** `typeset_adjust`의 장애물 자리는 박스 ∪ ink이다. FE 판정 박스와 같은 높이를 쓰려면 AI 쪽에서도 occupied box 높이를 자동 높이로 바꿔야 한다. 이 변경은 FE 범위 밖이다.

## 3. A+ 측정 호출 계약안(M1)

### 3.1 AI 함수가 실제로 요구하는 것

`adjust_module(module, layout, graphics, measure, spec, cfg, *, slot, section_extra)`

- **`layout`:** 값이 있는 글 칸 전부를 `fieldPath → {box{x,y,w,h}, style 8키}`로 받는다. 하나라도 빠지면 ValueError다.
  - 그래서 4B 알약을 포함한 모든 글 칸을 응답에 넣어야 한다.
- **`graphics`:** `[{kind: photo|decoration|text_area, box, name}]`. `text_area`는 1B에만 쓴다.
- **`measure(section, blocks)`:** `blockId → FE 측정 결과 dict`를 돌려줘야 한다.
  - `read_measure`가 읽는 키는 `ok`, `reason`, `ink{left,top,right,bottom}`, `overflow{left,right,top,bottom,any}`, `lines[].text`, `fontPx`이다.
  - blocks는 `{blockId, field, text, box, style}`이다.
  - `blockId`는 AI 내부 일련번호(1..n)이고, 음수는 장애물이다.
- **자동 조정이 바꾸는 값:**
  - 줄바꿈 단계는 `text`를 바꾼다(`collapse_breaks`).
  - 폭 확장 단계는 `box`를 바꾼다.
  - 축소 단계는 `style.fontScale`을 바꾼다.
  - 시험할 때마다 measure를 다시 부른다.

### 3.2 FE 측정 결과와의 대조

| AI 요구 | FE 현재(개발 측정 경로 `/spike/aplus-typeset-measure`) |
| --- | --- |
| 글 칸별 box·style 8키 | `aplusTypesetTexts()`. 값은 BE `STYLE_KEYS`와 같은 8키이고, fontScale은 1이다 |
| 사진·장식·text_area | `aplusTypesetGraphics()` |
| ok·ink·overflow·lines·fontPx | `measureAplusText()`. 공통 측정기와 같은 ink 규칙이고, 넘침은 배치 방식별 판정 상자 기준이다(§5) |
| 배치 방식 | `box`, `vcenter`(상자 안 세로 가운데), `flow`(1A·3A 쌓는 칸), `vcenter 묶음`(4A·7A, 개발 경로 전용), `pill`(4B 라벨) |
| 시험 조정값 반영 | **없음.** 아래 trial 형식안을 제안한다 |

- **좌표 변환 위치:** AI·BE 형식 `box{x,y,w,h}`를 FE 내부 `BoundingBox{x,y,width,height}`로 바꾸는 일은 FE 입력 검증 경계에서 한 번만 한다. 원본 규격 `render-host.tsx`, A+ `internal-render.ts`와 같은 자리다.
- **응답 좌표:** 응답의 상자는 다시 `{x,y,w,h}`로 돌려준다. `measure.bbox`만 FE 측정 결과 그대로 `{x,y,width,height}`이고, AI `read_measure`는 이 값을 쓰지 않는다.

### 3.3 요청(TypeScript 제안)

```ts
/** window.__pixlateAplusMeasure.measure(req) — 이름·경로 모두 FE 제안. 내부 렌더(/internal/aplus-render)와 같은 페이지·번들·글꼴 라우팅을 쓴다 */
interface AplusMeasureRequest {
  /** 결과 단위 식별자(BE 발급). 측정 시점에 아직 없으면 null — FE 가 만들지 않는다 */
  resultId: string | null;
  /** 모듈 식별자(BE 발급, 없으면 null). 응답에 그대로 돌려준다 */
  moduleId: string | number | null;
  /** AI 호출 1회(시험 묶음) 상관 키 — BE 가 만든다. 응답에 그대로 돌려준다(로그 대조용) */
  requestKey: string;
  slot: number;
  template: string;
  layout: string;
  mode: string | null;
  mirror: boolean;
  canvas: { width: 970; height: 300 };
  specVersion: string;
  specSha256: string;
  designVersion: string;
  designSha256: string;
  rendererVersion: string;
  /** FE 빌드 — fe-<40자 SHA>. 페이지 html[data-fe-revision] 과 대조 */
  bundleId: string;
  texts: AplusMeasureText[];
}

interface AplusMeasureText {
  /** BE 저장 뒤 글 칸 ID. 저장 전 AI 시험 단계면 null — 매핑 키는 fieldPath */
  textSlotId: string | number | null;
  /** 'label' | 'headline' | 'subheadline' | 'body' | 'items[0].title' | 'items[1].body' … (AI text_fields 와 같은 형식) */
  fieldPath: string;
  /** 사용자 원문(AI 슬롯 내용 그대로) — 저장 · 재검사 대상 */
  text: string;
  /**
   * 시험 조정값 — 없으면 기본 디자인 배치로 잰다. 있으면 그 값만 바꿔 잰다(다른 칸은 그대로).
   * box·style 은 AI layout 형식 그대로(x,y,w,h · 8키). text 는 줄바꿈 조정으로 바뀐 렌더 문구(원문을 덮지 않는다).
   */
  trial: { box?: { x: number; y: number; w: number; h: number }; style?: AplusStyle8; renderText?: string } | null;
}
```

- **ID 매핑:**
  - FE는 ID를 만들지 않는다. 모듈 안 매핑 키는 `fieldPath`이다.
  - AI의 정수 `blockId`는 BE 어댑터가 `fieldPath`와 대응시킨다(§3.6).
  - 저장 뒤에는 BE가 `textSlotId`를 채워 같은 쌍을 돌려받는다.
- **trial:**
  - 한 요청 안에서 여러 칸의 trial을 함께 받는다. AI `adjust_section`은 한 번에 블록 하나를 시험하지만, 장애물 갱신을 BE가 하므로 FE는 상관하지 않는다.
  - 같은 모듈 시험은 같은 요청 형식으로 반복 호출한다. FE는 페이지와 측정기를 재사용하므로 글꼴 확인과 DOM 생성은 처음 한 번만 한다.
  - **배치 방식(vcenter·flow·pill)은 FE가 디자인 판에서 정한다.** trial.box는 그 칸의 슬롯 상자를 바꾼다. flow 칸의 trial.box 의미(칸 자리 전체인지, 개별 칸인지)는 미결이다(§12).

### 3.4 응답(TypeScript 제안)

```ts
type AplusMeasureResponse =
  | { ok: true; requestKey: string; moduleId: string | number | null; versions: EchoVersions; fonts: AplusFontReport; graphics: AplusGraphic[]; texts: AplusMeasureTextResult[]; ms: number }
  | { ok: false; requestKey: string; reason: 'busy' | 'invalid-input' | 'version-mismatch' | 'font-not-ready' | 'unsupported-variant' | 'measure-failed'; detail: string };

interface AplusMeasureTextResult {
  textSlotId: string | number | null;
  fieldPath: string;
  /** measured · failed · excluded(측정 제외 — 슬롯을 빼지 않는다) */
  status: 'measured' | 'failed' | 'excluded';
  /** failed · excluded 일 때 이유(예: glyph-missing · baseline-probe-failed · unsupported-placement) */
  reason: string | null;
  /** 실제 적용 상자(trial 반영) · 판정 상자(배치 방식별 — §5) · 그린 글 블록 위끝 */
  appliedBox: { x: number; y: number; w: number; h: number };
  judgeBox: { x: number; y: number; w: number; h: number } | null;
  placement: 'box' | 'vcenter' | 'vcenter-group' | 'flow' | 'pill';
  /** 실제 적용 조판 스타일 8키(trial · 알약 자간 반영) */
  appliedStyle: AplusStyle8;
  /** 실제 그린 문구(대문자 변환 · 줄바꿈 조정 반영) */
  renderedText: string;
  /** status=measured 일 때만. FE TypesetMeasureSuccess 와 같은 모양 → AI read_measure 가 그대로 읽는다. 아니면 null */
  measure: {
    ok: true;
    fontPx: number;
    lines: { text: string; rect: Rect; baselineY: number; ink: Ink }[];
    ink: Ink | null;
    /** judgeBox 기준 방향별 넘침, 허용 오차 0 — excluded·failed 를 false 로 채우지 않는다(measure=null) */
    overflow: { left: boolean; right: boolean; top: boolean; bottom: boolean; any: boolean };
  } | null;
  textHeightPx: number | null;
  /** 진단 — 지정 글꼴에 없어 대체 글꼴로 그린 글자(예: "∗"). 대체 글꼴의 이름 · 파일은 브라우저가 알려 주지 않아 없다 */
  fallbackGraphemes: string[];
}

interface AplusFontReport {
  family: 'Pretendard';
  /** FontFace loaded 확인 결과(측정기 font gate) */
  weights: { weight: number; ready: boolean }[];
  /**
   * 글꼴 파일 SHA 는 FE 가 만들지 않는다 — BE 렌더러가 라우트로 내려준 파일의 sha256(html_render.py fonts_served)을 BE 기록에 붙인다.
   * FE 응답에는 「이 페이지가 요청한 글꼴 URL 목록」만 싣는다(BE 가 sha 와 대조).
   */
  requestedUrls: string[];
}
```

- **글 칸 누락 금지:** 요청한 모든 `fieldPath`에 결과를 하나씩 돌려준다. 측정하지 못한 칸은 `status: 'excluded'`와 `reason`을 붙인다. `overflow:false`로 채우지 않는다.
- **`graphics`:** `aplusTypesetGraphics()`와 같다. 사진과 마크는 `photo`, 체크·번호·화살표는 `decoration`, 1B 글 상자 구역은 `text_area`이다.

### 3.5 JSON 예시(GS-03 4B 전후, 수치는 2026-12-01 FE Chromium 측정값)

```json
{
  "request": {
    "resultId": null,
    "moduleId": null,
    "requestKey": "aplus-adjust/GS-03/slot4/try-1",
    "slot": 4,
    "template": "4B",
    "layout": "default",
    "mode": "before_after",
    "mirror": false,
    "canvas": { "width": 970, "height": 300 },
    "specVersion": "aplus-spec@2026-11-24.3",
    "specSha256": "<spec 파일 sha256>",
    "designVersion": "aplus-design@2026-11-30.2",
    "designSha256": "<디자인 파일 sha256>",
    "rendererVersion": "aplus-renderer@fe-2026-11-30.1",
    "bundleId": "fe-<40자 SHA>",
    "texts": [
      { "textSlotId": null, "fieldPath": "headline", "text": "Improvement in Blemish Marks on the Back and Chest*", "trial": null },
      { "textSlotId": null, "fieldPath": "items[0].title", "text": "Before Use", "trial": null },
      { "textSlotId": null, "fieldPath": "items[1].title", "text": "After 2 weeks of use", "trial": null }
    ]
  },
  "response": {
    "ok": true,
    "requestKey": "aplus-adjust/GS-03/slot4/try-1",
    "moduleId": null,
    "versions": { "specVersion": "aplus-spec@2026-11-24.3", "designVersion": "aplus-design@2026-11-30.2", "rendererVersion": "aplus-renderer@fe-2026-11-30.1", "bundleId": "fe-<40자 SHA>" },
    "fonts": { "family": "Pretendard", "weights": [{ "weight": 400, "ready": true }, { "weight": 600, "ready": true }, { "weight": 700, "ready": true }], "requestedUrls": ["<글꼴 URL>"] },
    "graphics": [
      { "kind": "photo", "id": "image:items[0].image", "box": { "x": "<규격>", "y": "<규격>", "w": 400, "h": "<규격>" } },
      { "kind": "photo", "id": "image:items[1].image", "box": { "x": "<규격>", "y": "<규격>", "w": 400, "h": "<규격>" } }
    ],
    "texts": [
      {
        "textSlotId": null,
        "fieldPath": "items[0].title",
        "status": "measured",
        "reason": null,
        "placement": "pill",
        "appliedBox": { "x": "<사진 x + 12>", "y": "<사진 아래 − 12 − 28>", "w": 376, "h": 28 },
        "judgeBox": { "x": "<appliedBox 와 같음>", "y": "<appliedBox 와 같음>", "w": 376, "h": 28 },
        "appliedStyle": { "fontFamily": "Pretendard", "fontWeight": 700, "fontSizePx": 13, "fontScale": 1, "fontColor": "#FFFFFF", "align": "left", "letterSpacingEm": 0.08, "lineHeightRatio": 1.2 },
        "renderedText": "BEFORE USE",
        "measure": {
          "ok": true,
          "fontPx": 13,
          "lines": [{ "text": "BEFORE USE", "rect": "<DOM 줄 조각>", "baselineY": "<DOM baseline>", "ink": { "left": 84.774, "top": 240.088, "right": 169.557, "bottom": 249.540 } }],
          "ink": { "left": 84.774, "top": 240.088, "right": 169.557, "bottom": 249.540 },
          "overflow": { "left": false, "right": false, "top": false, "bottom": false, "any": false }
        },
        "textHeightPx": "<측정값>",
        "fallbackGraphemes": []
      },
      {
        "textSlotId": null,
        "fieldPath": "headline",
        "status": "excluded",
        "reason": "<예시 — 측정 제외 형식. 실제 headline 은 measured 다>",
        "placement": "box",
        "appliedBox": { "x": "<규격>", "y": "<규격>", "w": "<규격>", "h": "<규격>" },
        "judgeBox": null,
        "appliedStyle": "<8키>",
        "renderedText": "Improvement in Blemish Marks on the Back and Chest*",
        "measure": null,
        "textHeightPx": null,
        "fallbackGraphemes": []
      }
    ],
    "ms": 0
  }
}
```

- `<…>`는 이 문서에서 채우지 않은 값이다. 추정 값을 넣지 않았다.
- ink 수치는 GS-03 `items[0].title`의 FE 개발 측정값이고, DOM과의 차이는 0이었다(`e2e/aplus-dev-screens.spec.ts`).
- 슬롯 상자 좌표는 규격·디자인 판에서 계산되는 값이라 이 문서에 옮겨 적지 않았다.

### 3.6 AI 자동 조정 함수에 넣을 어댑터(BE 구현, 형태만 제안)

```python
def aplus_measurer(base_request, field_by_block_id):
    """typeset_geometry.SectionMeasurer 와 같은 모양. blocks(AI 시험값) → FE 요청 trial → FE 응답 measure → blockId 키."""
    def measure(section, blocks):
        texts = [{"textSlotId": None, "fieldPath": b["field"], "text": original_text[b["field"]],
                  "trial": {"box": b["box"], "style": b["style"], "renderText": b["text"]}} for b in blocks]
        res = fe.measure({**base_request, "texts": texts, "requestKey": next_key()})
        by_field = {t["fieldPath"]: t for t in res["texts"]}
        return {b["blockId"]: (by_field[b["field"]]["measure"] or {"ok": False, "reason": by_field[b["field"]]["reason"]})
                for b in blocks}
    return measure
```

- 측정 실패나 제외는 `{"ok": False}`로 넘긴다. `read_measure`가 넘침으로 다루므로 조정 성공으로 채택되지 않는다.

## 4. 글꼴·이미지·판 고정(M2)

- **기본 방향:** 원본 규격 내부 렌더와 같은 세션을 쓴다. 같은 FE 번들(`bundleId`), 같은 Chromium(`CHROMIUM_VERSION`, `--font-render-hinting=none`), 같은 글꼴 라우팅(`html_render.py`의 `FONT_FILES`와 `fonts_served`)이다.
- **판 고정:** `specVersion`/`specSha256`, `designVersion`/`designSha256`, `rendererVersion` 중 하나라도 다르면 그리지 않는다(`version-mismatch`, 대체 없음). `/internal/aplus-render`와 같은 규칙이다.
- **글꼴 SHA:**
  - FE는 글꼴 SHA를 만들거나 추측하지 않는다. SHA는 BE 라우트가 실제로 내려준 파일의 `fonts_served` 값이 출처다.
  - **현재 서버 고정본은 400·600 두 파일뿐이다. A+ 디자인 판은 700(제목·알약)도 쓴다.**
  - 그래서 700 고정본(파일, SHA, `FONT_FILES` 등록)이 없으면 A+ 측정과 촬영의 글꼴 동일성을 증명할 수 없다. 이 항목은 BE 결정이 필요하다.
- **개별 글자 대체 글꼴:**
  - Pretendard SHA로는 대체 글꼴로 그린 글자(U+2217 등)까지 같은 글꼴이라고 말할 수 없다.
  - BE 이미지는 `playwright install --with-deps`가 시스템 기본 글꼴을 깐다. 어떤 글꼴이 고정될지는 이미지 digest에 매여 있지만, FE는 그 목록을 확인하지 않았다.
  - **제안:** 렌더 기록에 `fallbackGraphemes`(FE 진단)와 BE 이미지 digest를 남긴다. 대체 글꼴 고정 방식(전용 글꼴 추가 또는 시스템 글꼴 허용)은 BE와 협의한다.
  - `Dockerfile`의 주석 "측정 엔진이 대체를 실패로 본다"는 `de7e948` 이후로 사실과 다르다. BE 쪽 갱신이 필요하다.
- **이미지:**
  - 측정은 글 칸만 한다. 사진은 장애물 상자로만 쓰고 이미지 바이트는 받지 않는다.
  - 최종 촬영은 `/internal/aplus-render`(appliedFit·sha256 입력)를 쓴다.

## 5. 엄격한 ink 판정(M3)

- **ink:** DOM이 확정한 줄마다 Canvas `measureText`의 `actualBoundingBox*` 값을 DOM 줄 시작점과 baseline에 합성한다.
  - baseline은 측정 블록을 바꾸지 않고 별도 한 줄에서 잰다(`ffb0d11` 방식).
  - 대체 글꼴 글자도 DOM과 같은 font-family·lang으로 잰다.
- **판정:** `ink.left < box.x`, `ink.right > box.x + w`, `ink.top < box.y`, `ink.bottom > box.y + h`이면 그 방향 넘침이다. 같으면 정상이고, 허용 오차와 반올림은 없다.
- **판정 상자:**
  - 원본 규격: 좌·우·위는 저장 box, 아래는 자동 높이(§1)
  - A+ `box`·`vcenter`: 고정 슬롯 상자
  - A+ `vcenter-group`(4A·7A): 슬롯 상자를 묶음 이동량 deltaY만큼 옮긴 상자
  - A+ `flow`(1A·3A): 계산된 칸 자리
  - A+ `pill`: 고정 슬롯 상자(376×28)
- **측정 허용치의 구분:** DOM 좌표 대조에서만 2/64px(Chromium LayoutUnit 반올림 2회)를 허용한다. 이것은 검증 허용치이고 판정 허용치가 아니다.

## 6. A+ 적용값 구조(M4, 제안)

```ts
interface AplusTextAppliedValue {
  fieldPath: string;
  /** 사용자 원문 — 저장 · 규제 재검사 대상. 자동 조정이 덮지 않는다 */
  userText: string;
  /** 기본 디자인 값(판에서 계산) */
  base: { box: Box; style: AplusStyle8 };
  /** AI system 조정(adjust_module fields[칸].system) — 없으면 null */
  system: { box: Box | null; fontScale: number | null; lineBreakApplied: boolean } | null;
  /** 셀러 조정 — C-1 의미(§9). 없으면 null */
  layoutAdjust: { box?: Box | null; fontScale?: number | null } | null;
  /** 최종 적용값 = 사용자 > system > base(필드별). N5 · 내부 렌더가 같은 값을 쓴다 */
  applied: { box: Box; style: AplusStyle8 };
  /** 적용된 렌더 문구 — 줄바꿈 조정은 userText 의 명시적 개행만 공백으로 바꾼 결과. 사용자 문자열 변경과 구분한다 */
  renderText: string;
  lineBreakApplied: boolean;
}
```

- 자동 줄바꿈 조정은 `renderText`에만 반영한다. `userText`는 바꾸지 않는다.
- 사용자가 번역문을 고친 뒤 `lineBreakApplied`를 계속 쓸지 다시 계산할지는 BE·AI가 정해야 한다.
- **현재 운영 렌더러:** `/internal/aplus-render`는 `layoutAdjust`가 null이 아니면 계속 거절한다(`unsupported-input`). 계약 확정 전까지 유지한다.

## 7. 4B 알약(M5) — 측정과 자동 조정은 따로다

- **측정(구현, 개발 경로):**
  - 글 자리 = 슬롯 상자 − 좌우 안쪽 여백 12. 폭은 352이다.
  - 위치 = 슬롯 상자 아래 − 아래 안쪽 여백 3 − 글 높이. 렌더러가 `flex-end`로 그리기 때문이다.
  - 글 스타일: Pretendard 700, 13px, 행간 1.2, 자간 0.08em, 대문자, 글자색 `#FFFFFF`.
  - 한 줄이면 정렬과 관계없이 글 자리 왼쪽에서 시작한다. 알약이 글 폭에 맞춰 줄어드는 상자라서다.
  - 알약 바깥 크기는 동적이다. 너비는 글 폭 + 24(최대 376)이고, 높이는 글 높이 + 6이다. 넘치면 위로 자란다.
  - 넘침은 고정 슬롯 상자(376×28) 기준 네 방향으로 본다.
  - GS-03 `BEFORE USE`, `AFTER 2 WEEKS OF USE`: 렌더 DOM 알약과의 차이가 가로·세로 모두 0이고, 넘침은 없다.
- **사진·모듈 경계와의 관계:** 알약은 전후 사진 위에 얹힌다. AI `graphics`에서 사진은 photo 장애물이다. 따라서 알약 글 칸은 장애물 위에 놓인 상태가 기본이다. AI가 알약 칸을 장애물과 겹침으로 볼지는 AI가 정해야 한다.
- **자동 조정 허용:** **미정.** 알약 상자를 늘리거나 줄이는 일, 자간·크기를 조정하는 일은 정책이 없다. FE는 측정만 준비하고 디자인과 조정 허용은 바꾸지 않았다.
- **측정 제외 형식:** 측정할 수 없는 글 칸은 `status:'excluded'`와 `reason`으로 응답에 남긴다. 현재 FE에는 해당하는 칸이 없다.

## 8. 자리 맞춤 판정 연결 계획(조사·계획만)

BE 제안에 동의하는 필드는 다음과 같다.

- `result.overflow`: 현재 유효한 넘침 판정
- `result.lastOverflow`: 마지막으로 채택된 완료 판정
- `isCurrent`: 결과가 최신인지
- `attempt.status`: 현재 시도의 상태
- `result.inputFingerprint`: 결과를 만든 입력의 지문

연결 계획:

1. BE가 `lastOverflow`를 내보내면 `lib/api` 타입을 추가하고, adapter에서 `N5FitJudgement`로 변환한다. 그 전에는 운영 타입을 바꾸지 않는다.
2. `fit-judgement.ts`의 이벤트에 연결한다.
   - `start`: `attempt.status=running`일 때. 대상은 **해당 섹션의 실제 렌더 대상 블록 전체**이고, `pendingBlockIds`가 아니다.
   - `success`: `isCurrent=true`인 `result.overflow`가 있을 때
   - `failure`: `attempt.status=failed`일 때. `lastOverflow`를 유지한다.
3. 표시: 우측 번역문 칸에 로딩을 보여 준다. 좌측 이미지 위에는 로딩을 두지 않는다. 이전 결과는 유지한다.
4. 판정 종류별 상태:
   - **넘침:** 서버 판정이 있다. 원본 규격 하단은 이번에 자동 높이 기준으로 바뀌었다.
   - **겹침:** 서버 필드가 없다. FE 화면 확인용만 있다.
   - **이미지 경계 이탈:** FE 계산만 있고, 서버 API는 계약 전이다.

## 9. C-1 `layoutAdjust` 의미 변경 영향(조사만, 운영 의미 변경 없음)

BE 제안에 동의하는 의미는 다음과 같다.

- 생략: 유지
- `null`: 전체 해제
- `box:null`: 박스 사용자 조정만 해제
- `fontScale:null`: 배율 사용자 조정만 해제
- `fontScale 1.0`과 원본 bbox를 명시하면: 사용자 값으로 보존
- 해제하면 자동 조정값으로 돌아간다. 자동 조정값이 없으면 기본값이다.
- 원본 규격과 A+에 같은 의미를 쓰고, 기존 데이터는 일괄 보정하지 않는다.

| 바꿔야 할 곳 | 지금 동작 | 동시 전환 때 할 일 |
| --- | --- | --- |
| `lib/n5/layout-adjust.ts` 머리 주석·`buildLayoutAdjustReset` | 1.0이 null로 정규화된다고 가정한다 | 주석과 의미를 갱신한다. 해제 요청 형식은 그대로다 |
| `lib/mock-api/n5-layout-adjust.ts` | Mock이 1.0과 원본 bbox를 null로 정규화한다 | 정규화를 없애고, 해제하면 system → base로 돌아가게 한다 |
| `use-n5-edit-session.ts` `applyLayoutDraft`·`setUserBox` | 서버 값과 같으면 사용자 초안을 지운다(보내지 않음) | "같은 값 명시 = 사용자 값 보존"을 지원하려면 dirty 판정을 서버 값 비교가 아니라 사용자 조작 여부로 바꿔야 한다. 화면 결정이 필요하다 |
| `pendingLayoutPatch`·`saveBlockForConfirm` | 초안이 없으면 보내지 않는다 | 초기값 복원(Undo로 처음 상태)을 "해제(null)"로 보낼지, "보내지 않음"으로 둘지 정해야 한다 |
| `lib/n5/history.ts` Undo·Redo | 이전 값 = 논리 박스(서버 값) | 해제와 같은 값 명시를 구분해 기록해야 한다 |
| `lib/n5/adapter.ts` `getTranslatedBaseBox`·`getBaseFontScale` | renderInput → layoutAdjust → 원본 | system 조정값을 가운데 층으로 넣는다(BE 응답 필드가 필요) |
| `lib/api/idempotent-patch.ts` | 같은 키는 같은 본문 | 영향 없음. 본문이 달라지면 새 키다 |
| `lib/queries/pixlate.ts` 응답 반영 | 응답 block 그대로 | 응답이 `{fontScale:1}`을 유지해도 1.0으로 해석하므로 화면 값은 같다 |
| A+ `internal-render.ts` | layoutAdjust가 null이 아니면 거절 | M4 확정 뒤에 해제한다 |

필요한 검증(전환할 때):

- `verify:n5-layout-adjust`, `verify:save-idempotency`, `verify:n5-history`
- Mock 정규화 시나리오
- N5 Undo로 처음 상태 → 저장 시 요청 본문
- 해제 → system 복귀 표시

## 10. 저장 재확인 503(확인 — 변경 없음)

- `lib/api/idempotent-patch.ts`:
  - **첫 전송의 503 SERVICE_UNAVAILABLE**은 그 요청이 적용되지 않았다는 뜻이다(`failed`, not-applied).
  - **결과 불명 뒤 재전송의 503**은 `nextRecoveryStep`이 `still-uncertain`으로 둔다. 최초 요청이 반영되지 않았다는 증명으로 쓰지 않는다.
  - N5(`unconfirmedPolicy:'fail'`)에서는 `unconfirmed`로 끝난다. 저장 실패로 알리지만 "반영 안 됨"으로 단정하지 않는다. 다음 저장은 새 키와 서버 현재 revision으로 보내, revision 검사가 이중 반영을 막는다.
- 이 경우는 이미 `scripts/verify-save-idempotency.mjs`가 검증한다:
  - "재전송 503 → 대기(잠금 유지)"
  - "fail: 재전송 503 → unconfirmed(대기 없음)"
  - "503 → still-uncertain(최초 요청 결과를 알려 주지 않음)"
- PM의 재확인 실패 복구 정책과 "화면 복원 ≠ 서버 롤백" 표시는 그대로다. BE의 동일 키 무효화 제안은 합의 전이라 구현하지 않았다.

## 11. 수락 시험 계획(M6)

| 번호 | 시험 | 기준 |
| --- | --- | --- |
| A1 | 같은 요청을 2회 측정 | 응답이 바이트 단위로 같다(ms 제외) |
| A2 | FE 개발 측정 경로 결과와 BE 측정 호출 결과 | lines·ink·overflow가 같다(허용 오차 0). DOM 좌표만 2/64px |
| A3 | 판 하나를 다르게 요청 | `version-mismatch`, 대체 없음 |
| A4 | Pretendard 700 미준비 | `font-not-ready` |
| A5 | 모든 글 칸 응답 | 요청한 fieldPath 수 = 응답 수, 누락 0 |
| A6 | 4B 알약 | measured이고 렌더 DOM 알약과 차이 0 |
| A7 | trial box·fontScale·renderText | 바뀐 값으로 잰다. userText는 응답에서 바뀌지 않는다 |
| A8 | U+2217 포함 글 칸 | measured, `fallbackGraphemes=["∗"]`, 원문 보존 |
| A9 | `.notdef` 글자 | failed(`glyph-missing`), overflow를 채우지 않음 |
| A10 | AI `adjust_module` 왕복 | ValueError 없음. 결과의 `render_texts`로 `/internal/aplus-render` 촬영이 성공 |
| A11 | 원본 규격 GS-01 실제 입력 | N4·N6 렌더 성공(glyph-fallback 해소 확인). **미실행 — 다음 통합 릴리즈** |

## 12. 결정이 필요한 항목

- **BE:**
  1. Pretendard 700 서버 고정본 추가(파일, SHA, `FONT_FILES`)
  2. A+ 측정 호출 경로·이름과 `bundleId` 대조 방식
  3. 대체 글꼴 고정 방식과 렌더 기록 필드
  4. `excess`(양) 기준을 자동 높이로 바꿀지
  5. `lastOverflow`·`isCurrent`·`attempt` 제공 시점
  6. C-1 동시 전환 일정
  7. `Dockerfile` 대체 글꼴 주석 갱신
- **AI:**
  1. flow(1A·3A) 칸의 trial.box 의미
  2. 알약 자동 조정 허용 범위
  3. 알약과 사진 장애물 겹침을 어떻게 다룰지
  4. 사용자 수정 뒤 `lineBreakApplied` 처리
  5. 원본 규격 장애물 높이를 자동 높이로 바꿀지
- **PM:**
  1. C-1에서 "같은 값 명시 = 사용자 값 보존"을 위한 N5 dirty·초기값 복원 UX
  2. 겹침을 계속 화면 확인용으로만 둘지
