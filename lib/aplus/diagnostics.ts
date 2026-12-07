/**
 * A+ 렌더 진단 — FE 개발 확인용이다. 서버 판정이 아니며 정본으로 선언하지 않는다(N5 화면에도 띄우지 않는다 — docs/ai/aplus.md 4.4).
 *
 * 서로 다른 것을 섞지 않는다:
 *  - 글자 수: 템플릿 한도(권장 길이) 초과 · 가이드 상한(바깥 한계) 초과 · 한도 자료 없음(미정) — 글자를 세기만 한다
 *  - 실제 시각 넘침: 그린 글이 자기 상자를 넘음(text_overflow)
 *  - 모듈 경계 이탈: 그린 글이 970×300 밖으로 나감(module_boundary)
 *  - 겹침: 글끼리 겹침(box_overlap — 의도하지 않은 겹침) · 글이 사진·장식(체크·번호·화살표·스와치)과 겹침(element_overlap).
 *    사진 위에 얹도록 설계된 글(4B 전후 라벨 · 1B 글 — overlay)은 사진과의 겹침을 보지 않는다. 구역 배경·카드·선은 겹침 대상이 아니다.
 *  - 이미지: 실제 리소스 없음 · 누끼 요청만 있고 결과 없음 · 데이터는 있는데 배치가 그리지 않는 칸
 * 글을 줄이거나 자르거나 요약하지 않는다. 시각 진단은 브라우저가 잰 상자(측정값)를 받아 비교만 한다.
 *
 * 넘침·경계 비교는 원본 규격 조판 규칙(lib/n5/typeset-rules.ts)의 함수를 그대로 쓴다(경계와 같으면 정상 · 허용 오차 없음).
 * 단, 여기 측정값은 글자 잉크가 아니라 DOM 측정(가로 = 글자 Range rect, 세로 = 글 블록의 줄 높이 합)이다 — 원본 규격 조판의 잉크 측정과 같지 않다.
 */

import { imageBoundaryViolation, inkOverflowSides, type InkBounds } from '../n5/typeset-rules.ts';
import { type AplusBox, type AplusImageResolver, type AplusRenderModel, aplusTextElements } from './layout.ts';
import type { AplusModuleValue } from './plan-adapter.ts';
import { type AplusSpec, countAplusChars, getAplusTemplate, resolveAplusCharLimits } from './spec.ts';

export type AplusDiagnosticCode =
  | 'over_template_limit'
  | 'over_guide_limit'
  | 'limit_unknown'
  | 'text_overflow'
  | 'module_boundary'
  | 'box_overlap'
  | 'element_overlap'
  | 'image_resource_missing'
  | 'cutout_requested_no_result'
  | 'field_not_drawn'
  | 'not_measured';

export interface AplusDiagnostic {
  code: AplusDiagnosticCode;
  field: string;
  message: string;
  /** text_overflow 의 넘친 방향 — 가로(left·right)와 세로(top·bottom)를 나눠 볼 때 쓴다 */
  sides?: { left: boolean; right: boolean; top: boolean; bottom: boolean };
}

export interface AplusCharCount {
  field: string;
  chars: number;
  templateLimit: number | null;
  guideLimit: number | null;
}

/** 그린 글 칸마다 글자 수와 두 한도 */
export function aplusCharCounts(spec: AplusSpec, m: AplusModuleValue, model: AplusRenderModel): AplusCharCount[] {
  const t = getAplusTemplate(spec, m.template);
  if (!t) return [];
  return aplusTextElements(model).map((e) => {
      const limits = resolveAplusCharLimits(spec, t, e.limitField, { items: m.items.length, layout: m.layout, mode: m.mode });
      return { field: e.field, chars: countAplusChars(e.text), templateLimit: limits.template, guideLimit: limits.guide };
    });
}

export function aplusCharDiagnostics(counts: AplusCharCount[]): AplusDiagnostic[] {
  const out: AplusDiagnostic[] = [];
  for (const c of counts) {
    if (c.templateLimit === null) out.push({ code: 'limit_unknown', field: c.field, message: `템플릿 한도 자료 없음(미정) · ${c.chars}자` });
    else if (c.chars > c.templateLimit) out.push({ code: 'over_template_limit', field: c.field, message: `${c.chars}자 > 권장 ${c.templateLimit}자` });
    if (c.guideLimit !== null && c.chars > c.guideLimit) out.push({ code: 'over_guide_limit', field: c.field, message: `${c.chars}자 > 가이드 상한 ${c.guideLimit}자` });
  }
  return out;
}

/** 이미지 칸 상태 — 실제 리소스 없음과 누끼 요청만 있는 상태를 숨기지 않는다 */
export function aplusImageDiagnostics(model: AplusRenderModel, resolve: AplusImageResolver): AplusDiagnostic[] {
  const out: AplusDiagnostic[] = [];
  const images = model.elements.flatMap((e) =>
    e.kind === 'image' ? [{ field: e.field, image: e.image }] : e.kind === 'swatch' && e.image ? [{ field: `${e.field}.image`, image: e.image }] : [],
  );
  for (const e of images) {
    const src = resolve(e.field, e.image);
    if (src.kind === 'missing') out.push({ code: 'image_resource_missing', field: e.field, message: `실제 크롭 이미지 없음 — 개발용 placeholder (${e.image.sectionKey})` });
    if (e.image.cutoutRequested && !(src.kind === 'resolved' && src.cutout === 'succeeded')) {
      out.push({ code: 'cutout_requested_no_result', field: e.field, message: `누끼 요청만 있고 성공 결과 없음 — AI fit(${e.image.fit}) 그대로` });
    }
  }
  for (const o of model.omitted) out.push({ code: 'field_not_drawn', field: o.field, message: o.reason });
  return out;
}

const toInk = (b: AplusBox): InkBounds => ({ left: b.x, top: b.y, right: b.x + b.w, bottom: b.y + b.h });
const toBounding = (b: AplusBox) => ({ x: b.x, y: b.y, width: b.w, height: b.h });

/** 두 상자가 넓이를 갖고 겹치는가 — 변이 맞닿기만 하면 겹침이 아니다(겹침 판정 lib/aplus/overlap.ts 도 같은 기준) */
export function aplusBoxesIntersect(a: AplusBox, b: AplusBox): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * 시각 진단. measured = 글 요소 id → 브라우저가 잰 글 상자(렌더 좌표 970×300). 못 잰 요소는 null(진단을 만들지 않고 알린다).
 * overlay 글(4B 전후 라벨 · 1B 글)은 사진 위에 얹는 설계라 사진과의 겹침은 보지 않는다(글끼리 겹침은 본다).
 */
export function aplusVisualDiagnostics(model: AplusRenderModel, measured: Record<string, AplusBox | null>): AplusDiagnostic[] {
  const out: AplusDiagnostic[] = [];
  const texts = aplusTextElements(model);
  const obstacles = model.elements.flatMap((e) =>
    e.kind === 'image' || e.kind === 'swatch' ? [{ name: e.field, box: e.box, photo: true }] : e.kind === 'check' || e.kind === 'number' || e.kind === 'arrow' ? [{ name: e.id, box: e.box, photo: false }] : [],
  );
  for (const e of texts) {
    const r = measured[e.id];
    if (!r) {
      out.push({ code: 'not_measured', field: e.field, message: '글 상자를 재지 못함' });
      continue;
    }
    const sides = inkOverflowSides(toInk(r), toBounding(e.box));
    if (sides.any) {
      const dirs = (['top', 'right', 'bottom', 'left'] as const).filter((k) => sides[k]).join('·');
      out.push({ code: 'text_overflow', field: e.field, message: `글이 칸을 넘음(${dirs})`, sides: { left: sides.left, right: sides.right, top: sides.top, bottom: sides.bottom } });
    }
    if (imageBoundaryViolation(toInk(r), { x: 0, y: 0 }, { width: model.canvas.width, height: model.canvas.height }).any) {
      out.push({ code: 'module_boundary', field: e.field, message: '글이 970×300 모듈 밖으로 나감' });
    }
    for (const o of texts) {
      const or = measured[o.id];
      if (o.id <= e.id || !or) continue;
      if (aplusBoxesIntersect(r, or)) out.push({ code: 'box_overlap', field: e.field, message: `${o.field} 글과 겹침` });
    }
    for (const o of obstacles) {
      if (e.overlay && o.photo) continue;
      if (aplusBoxesIntersect(r, o.box)) out.push({ code: 'element_overlap', field: e.field, message: `${o.name} 와 겹침` });
    }
  }
  return out;
}
