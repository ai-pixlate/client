/**
 * A+ 렌더러 개발용 잠정 디자인 값 — 최종 디자인이 아니다.
 *
 * 규격(spec.json)에는 구역 좌표와 글자 크기 메모(예: 「30px · 1줄」)만 있고 색·굵기·줄 높이·라벨 모양이 없다.
 * A+ Figma(N1·N5 외 모듈 디자인)와 데이터 담당 자료에도 값이 없어, 실험용 참고 렌더러(server
 * docs/ai-experiments/tools/aplus_review — seed-builder PR #3 사본)의 기본값을 「개발용 잠정값」으로만 옮겼다.
 * 디자인 확정 시 이 파일만 바꾼다. 참고 렌더러의 자동 글자 축소(fit.js)는 옮기지 않았다.
 *
 * 출처 대조(2026-11-30, 읽기 전용): 데이터 담당 시제품 ai-pixlate/seed-builder `aplus-renderer` a889a0c —
 * renderer/layout.py · spec.py 는 server aplus_review 사본과 같고, base.css 는 글꼴(Noto Sans)만 다르다(여기는 Pretendard).
 * spec/templates_spec.json 구역 좌표는 고정 규격 spec.json regions 와 14종 모두 같다. 시제품 값은 서비스 확정 디자인이 아니다.
 * `aplus-converter` 6c88adf 의 좌우 번갈아(zigzag.py)·배경색 자동(bg_rules.py)·아이콘 자동 선택(icon_pick.py)은 가져오지 않았다 —
 * AI 의 layout·mode·mirror·items 를 FE 가 다시 정하지 않는다.
 */

export const APLUS_PROVISIONAL_THEME = {
  /** 참고 렌더러 DEFAULT_THEME */
  bg: '#FFFFFF',
  photoBg: '#EEF2F5',
  text: '#222222',
  accent: '#5B8C6A',
  /** 참고 base.css --muted = text 72% + bg — 본문 글자색 */
  muted: 'color-mix(in srgb, #222222 72%, #FFFFFF)',
  /** 참고 base.css .tline */
  timelineLine: 'color-mix(in srgb, #5B8C6A 45%, #FFFFFF)',
  /** 참고 base.css .pill */
  pillBg: 'rgba(0, 0, 0, 0.55)',
  pillText: '#FFFFFF',
  /** 참고 base.css --accent-text(없으면 accent) — 라벨·3A 한 줄 설명 글자색 */
  accentText: '#5B8C6A',
  /** 참고 base.css .cardbg — cards 배치의 연한 카드 */
  cardBg: 'color-mix(in srgb, #5B8C6A 7%, #FFFFFF)',
  /** 참고 base.css .swatch — 스와치 안쪽 1px 테두리 */
  swatchRing: 'inset 0 0 0 1px rgba(0, 0, 0, 0.08)',
} as const;

/** 참고 base.css 의 모양 값 */
export const APLUS_PROVISIONAL_SHAPE = {
  cardRadius: 12,
  chipRadius: 16,
  /** .label letter-spacing */
  labelLetterSpacingEm: 0.16,
} as const;

/** 참고 base.css 의 굵기(.h 700 · .sh 600 · .b 400 · .mt 700) */
export const APLUS_PROVISIONAL_WEIGHT = { headline: 700, item: 600, body: 400, pill: 700, number: 700, label: 700 } as const;

/** 참고 렌더러 템플릿의 줄 높이 비율(글자 크기 × 비율) */
export const APLUS_PROVISIONAL_LINE_HEIGHT = { headline: 1.2, body: 1.4, bullet: 1.3, prose: 1.5, stepTitle: 1.25, stepBody: 1.35, pill: 1.2, bodyLong: 1.45, swatchHeadline: 1.15, caption: 1.3 } as const;

/**
 * 누끼 성공 PNG 의 화면 배치(CSS) 잠정값 — 확정되지 않았다.
 * PNG 자체의 투명 여백은 server cutout.py 가 두르고(pad_ratio) FE 는 그대로 보존한다. 슬롯 종횡비 패딩은 server 가 하지 않으므로
 * (cutout.py 「하지 않는 것: 슬롯 종횡비 패딩」) 화면에서는 contain 으로 슬롯 안에 맞춘다. 아래 추가 안쪽 여백·정렬·바닥선은 미정이라 0·가운데·없음.
 * 다운로드용 패딩 이미지(PNG 재생성)는 만들지 않는다 — 이것은 CSS 화면 배치값일 뿐이다.
 */
export const APLUS_PROVISIONAL_CUTOUT_PLACEMENT = {
  /** 슬롯 짧은 변 대비 추가 안쪽 여백 비율 — 미정 */
  insetRatio: 0,
  /** object-position — 미정이라 가운데(초점 좌표를 만들지 않음) */
  objectPosition: '50% 50%',
  /** 바닥선 맞춤 — 미정 */
  baseline: null,
} as const;

/** 실제 이미지가 없을 때 그리는 개발용 placeholder 색 — 실제 이미지처럼 보이지 않게 빗금으로 둔다 */
export const APLUS_PLACEHOLDER = {
  fill: '#F3F0FF',
  stripe: '#DDD6FE',
  border: '#7C3AED',
  text: '#5B21B6',
} as const;
