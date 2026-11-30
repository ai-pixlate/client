/**
 * A+ 렌더러 개발용 잠정 디자인 값 — 최종 디자인이 아니다.
 *
 * 규격(spec.json)에는 구역 좌표와 글자 크기 메모(예: 「30px · 1줄」)만 있고 색·굵기·줄 높이·라벨 모양이 없다.
 * A+ Figma(N1·N5 외 모듈 디자인)와 데이터 담당 자료에도 값이 없어, 실험용 참고 렌더러(server
 * docs/ai-experiments/tools/aplus_review — seed-builder PR #3 사본)의 기본값을 「개발용 잠정값」으로만 옮겼다.
 * 참고 렌더러의 자동 글자 축소(fit.js)는 옮기지 않았다.
 *
 * 2026-11-30 — 값의 정본을 공통 디자인 JSON(lib/aplus/design/aplus-design-*.json · design-source.ts)으로 옮겼다(PM: 이번 릴리스는
 * 시제품 디자인 사용). 이 파일은 기존 이름으로 같은 값을 내보내는 얇은 층이고 값을 직접 갖지 않는다. 디자인을 바꿀 때는 JSON 만 바꾼다.
 * 개발 화면 전용 placeholder 색(APLUS_PLACEHOLDER)은 산출물 디자인이 아니라 JSON 에 넣지 않고 여기 둔다.
 *
 * 출처 대조(2026-11-30, 읽기 전용): 데이터 담당 시제품 ai-pixlate/seed-builder `aplus-renderer` a889a0c —
 * renderer/layout.py · spec.py 는 server aplus_review 사본과 같고, base.css 는 글꼴(Noto Sans)만 다르다(여기는 Pretendard).
 * spec/templates_spec.json 구역 좌표는 고정 규격 spec.json regions 와 14종 모두 같다. 시제품 값은 서비스 확정 디자인이 아니다.
 * `aplus-converter` 6c88adf 의 좌우 번갈아(zigzag.py)·배경색 자동(bg_rules.py)·아이콘 자동 선택(icon_pick.py)은 가져오지 않았다 —
 * AI 의 layout·mode·mirror·items 를 FE 가 다시 정하지 않는다.
 */

import { APLUS_DESIGN } from './design-source.ts';

const D = APLUS_DESIGN;

export const APLUS_PROVISIONAL_THEME = {
  bg: D.theme.bg,
  photoBg: D.theme.photoBg,
  text: D.theme.text,
  accent: D.theme.accent,
  /** 본문 글자색(text 72% + bg) */
  muted: D.theme.muted,
  timelineLine: D.theme.timelineLine,
  pillBg: D.theme.pillBg,
  pillText: D.theme.pillText,
  /** 라벨·3A 한 줄 설명 글자색 */
  accentText: D.theme.accentText,
  /** cards 배치의 연한 카드 */
  cardBg: D.theme.cardBg,
  /** 스와치 안쪽 1px 테두리 */
  swatchRing: D.theme.swatchRing,
} as const;

/** 모양 값 */
export const APLUS_PROVISIONAL_SHAPE = {
  cardRadius: D.shape.cardRadius,
  chipRadius: D.shape.chipRadius,
  labelLetterSpacingEm: D.shape.labelLetterSpacingEm,
} as const;

/** 굵기 */
export const APLUS_PROVISIONAL_WEIGHT = { ...D.weight } as const;

/** 줄 높이 비율(글자 크기 × 비율) */
export const APLUS_PROVISIONAL_LINE_HEIGHT = { ...D.lineHeight } as const;

/**
 * 누끼 성공 PNG 의 화면 배치(CSS) — 미확정(디자인 JSON imagePlacement.cutoutDone.status = undecided).
 * PNG 자체의 투명 여백은 server cutout.py 가 두르고(pad_ratio) FE 는 그대로 보존한다. 슬롯 종횡비 패딩은 server 가 하지 않으므로
 * 화면에서는 contain 으로 슬롯 안에 맞춘다. 다운로드용 패딩 이미지(PNG 재생성)는 만들지 않는다 — CSS 화면 배치값일 뿐이다.
 */
export const APLUS_PROVISIONAL_CUTOUT_PLACEMENT = {
  insetRatio: D.imagePlacement.cutoutDone.insetRatio,
  objectPosition: D.imagePlacement.cutoutDone.objectPosition,
  baseline: D.imagePlacement.cutoutDone.baseline,
} as const;

/** 실제 이미지가 없을 때 그리는 개발용 placeholder 색 — 실제 이미지처럼 보이지 않게 빗금으로 둔다 */
export const APLUS_PLACEHOLDER = {
  fill: '#F3F0FF',
  stripe: '#DDD6FE',
  border: '#7C3AED',
  text: '#5B21B6',
} as const;
