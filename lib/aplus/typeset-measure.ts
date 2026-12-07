/**
 * A+ 글 칸 측정 — 렌더러(app/_components/aplus/aplus-module.tsx)와 개발 측정 경로(/spike/aplus-typeset-measure)가 함께 쓴다.
 * 측정기는 기존 N5 측정 엔진(TypesetMeasurer — DOM 줄바꿈 · baseline · Canvas ink)이고, 이 파일은 측정기를 받아 부르기만 한다
 * (브라우저 API 를 직접 쓰지 않는다 — scripts/verify-aplus-vcenter.mjs 가 가짜 측정기로 검증한다).
 *
 * - 상자 위에서부터(box) · 상자 안 세로 가운데(vcenter) 글을 잰다. 1A·3A 쌓는 칸(flow)은 호출자가 칸 위치를 정해 넘긴다.
 * - 4B 전후 라벨 알약(pill): 글 자리 = 슬롯 상자 − 좌우 안쪽 여백, 위치 = 상자 아래 − 아래 안쪽 여백 − 글 높이(aplus-module.tsx flex-end).
 *   알약은 글에 맞춰 줄어드는 왼쪽 시작 상자라 한 줄이면 정렬과 무관하게 글 자리 왼쪽에서 시작한다. 넘침은 고정 슬롯 상자 기준(호출자)이다.
 * - 4A·7A vcenter 묶음: 이동 전 좌표에서 묶음 요소의 실제 위·아래끝(글 = ink, 장식 = 상자)을 재서 planAplusVcenter 로 deltaY 를 정한다.
 *   하나라도 재지 못하면 deltaY 를 만들지 않는다(가짜 좌표 없음).
 * - 측정 결과의 좌표는 dy(세로 이동)를 더한 최종 좌표다 — 이동 전 · 후 좌표를 섞지 않는다.
 */

import type { TypesetMeasureInput, TypesetMeasureSuccess, TypesetMeasurer } from '../n5/typeset-measurement.ts';
import type { InkBounds } from '../n5/typeset-rules.ts';
import type { AplusBox, AplusRenderModel } from './layout.ts';
import { type AplusTypesetText, aplusFlowLayout, aplusPillTextBox, aplusPillTextTop, aplusTypesetTexts, aplusVcenterTop } from './typeset-input.ts';
import { type AplusVcenterMember, type AplusVcenterPlan, planAplusVcenter } from './vcenter.ts';

export type AplusTextMeasure =
  | {
      status: 'measured';
      /** 그린 글 블록 위끝(최종 좌표) */
      top: number;
      textHeightPx: number;
      ink: InkBounds | null;
      /** DOM 줄 조각(left · top · right · bottom) · 실제 baseline · 줄 ink(조판 측정 함수가 그대로 싣는다) */
      lines: { text: string; top: number; bottom: number; left: number; right: number; baselineY: number; ink: InkBounds }[];
      /** 실제 측정 글자 크기(px) */
      fontPx: number;
      /** 지정 글꼴에 없어 대체 글꼴로 그린 글자(진단 — 실패 아님) */
      fallbackGraphemes: string[];
    }
  | { status: 'empty' }
  | { status: 'unsupported'; reason: string }
  /** code = 측정기 실패 사유(glyph-missing 등) · 높이를 못 잼 = height-unmeasurable · flow 위치 계산 실패 = flow-position */
  | { status: 'failed'; detail: string; code?: string };

function measureInput(t: AplusTypesetText, canvasWidth: number, box: AplusBox): TypesetMeasureInput {
  return { text: t.text, role: 'body', sourceImageWidth: canvasWidth, bbox: { x: box.x, y: box.y, width: box.w, height: box.h }, serverStyle: t.style };
}

/**
 * 글 하나를 잰다. top 을 넘기면 그 위치에(flow 칸), 아니면 배치(box · vcenter)대로 놓고 dy 를 더한다.
 */
export function measureAplusText(measurer: TypesetMeasurer, t: AplusTypesetText, canvasWidth: number, opts: { dy?: number; top?: number } = {}): AplusTextMeasure {
  if (t.unsupported) return { status: 'unsupported', reason: t.unsupported };
  if (!t.text.trim()) return { status: 'empty' };
  if (t.placement === 'pill') {
    if (!t.pill) return { status: 'unsupported', reason: 'pill 모양 값 없음' };
    const area = aplusPillTextBox(t.box, t.pill);
    const ph = measurer.measureTextHeight(measureInput(t, canvasWidth, area));
    if (ph === null) return { status: 'failed', detail: '글 높이를 재지 못함', code: 'height-unmeasurable' };
    const top = opts.top ?? aplusPillTextTop(t.box, ph, t.pill) + (opts.dy ?? 0);
    let m = measurer.measure(measureInput(t, canvasWidth, { ...area, y: top }));
    // 한 줄이면 알약이 글 폭으로 줄어 정렬과 무관하게 왼쪽에서 시작한다
    if (m.ok && m.lines.length <= 1 && t.style.align !== 'left') {
      m = measurer.measure(measureInput({ ...t, style: { ...t.style, align: 'left' } }, canvasWidth, { ...area, y: top }));
    }
    if (!m.ok) return { status: 'failed', detail: `${m.reason} ${m.detail}`.trim(), code: m.reason };
    return measured(measurer, m, top, ph);
  }
  const th = measurer.measureTextHeight(measureInput(t, canvasWidth, t.box));
  if (th === null) return { status: 'failed', detail: '글 높이를 재지 못함', code: 'height-unmeasurable' };
  const top = opts.top ?? (t.placement === 'vcenter' ? aplusVcenterTop(t.box, th) : t.box.y) + (opts.dy ?? 0);
  const m = measurer.measure(measureInput(t, canvasWidth, { ...t.box, y: top }));
  if (!m.ok) return { status: 'failed', detail: `${m.reason} ${m.detail}`.trim(), code: m.reason };
  return measured(measurer, m, top, th);
}

function measured(measurer: TypesetMeasurer, m: TypesetMeasureSuccess, top: number, textHeightPx: number): AplusTextMeasure {
  return {
    status: 'measured',
    top,
    textHeightPx,
    ink: m.ink,
    lines: m.lines.map((l) => ({ text: l.text, ...l.rect, baselineY: l.baselineY, ink: l.ink })),
    fontPx: m.fontPx,
    // 바로 앞 measure() 의 진단이다(다음 측정 전에 읽는다)
    fallbackGraphemes: [...(measurer.lastFallbackGraphemes ?? [])],
  };
}

/**
 * vcenter 묶음 계획. 묶음이 없는 모델이면 null. 글은 이동 전 ink 위·아래끝, 글 아닌 요소(장식)는 상자로 잰다.
 * 그린 글자가 없는 글(ink null)은 묶음 경계에 넣지 않는다.
 */
export function resolveAplusVcenter(measurer: TypesetMeasurer, model: AplusRenderModel, fontFamily: string): AplusVcenterPlan | null {
  const group = model.vcenterGroup;
  if (!group) return null;
  const texts = new Map(aplusTypesetTexts(model, fontFamily).map((t) => [t.id, t]));
  const members: AplusVcenterMember[] = [];
  for (const id of group.members) {
    const t = texts.get(id);
    if (t) {
      const r = measureAplusText(measurer, t, model.canvas.width);
      if (r.status === 'failed' || r.status === 'unsupported') return planAplusVcenter(null, model.canvas.height);
      if (r.status === 'measured' && r.ink) members.push({ id, top: r.ink.top, bottom: r.ink.bottom });
      continue;
    }
    const e = model.elements.find((el) => el.id === id);
    if (!e) return planAplusVcenter(null, model.canvas.height);
    members.push({ id, top: e.box.y, bottom: e.box.y + e.box.h });
  }
  return planAplusVcenter(members, model.canvas.height);
}

export interface AplusModelTextMeasure {
  text: AplusTypesetText;
  /** 이 글이 실제로 놓이는 상자(최종 좌표) — flow 글은 쌓인 칸, vcenter 묶음 글은 deltaY 를 더한 상자, 그 밖은 슬롯 상자 */
  appliedBox: AplusBox;
  measure: AplusTextMeasure;
}

/** 모델의 글 칸 전부를 렌더러와 같은 자리(flow 쌓기 · vcenter 묶음 이동)에서 잰다 — 개발 측정 경로와 내부 렌더가 함께 쓴다 */
export function measureAplusModelTexts(measurer: TypesetMeasurer, model: AplusRenderModel, fontFamily: string, plan: AplusVcenterPlan | null = resolveAplusVcenter(measurer, model, fontFamily)): AplusModelTextMeasure[] {
  const W = model.canvas.width;
  const texts = aplusTypesetTexts(model, fontFamily);
  const members = new Set(model.vcenterGroup?.members ?? []);
  const flow = model.elements.find((e) => e.kind === 'flow');
  const flowHeights =
    flow && flow.kind === 'flow'
      ? Object.fromEntries(
          flow.slots.map((sl) => {
            const t = sl.text ? texts.find((x) => x.id === sl.text!.id) : undefined;
            const r = t ? measureAplusText(measurer, t, W) : null;
            return [sl.key, !sl.text ? 0 : r?.status === 'measured' ? r.textHeightPx : null];
          }),
        )
      : null;
  const flowLayout = flow && flow.kind === 'flow' && flowHeights ? aplusFlowLayout(flow, flowHeights) : null;
  return texts.map((t): AplusModelTextMeasure => {
    let appliedBox = t.box;
    let opts: { dy?: number; top?: number } = {};
    if (members.has(t.id)) {
      if (plan === null || plan.deltaY === null) {
        return { text: t, appliedBox, measure: { status: 'failed', detail: `vcenter 이동값 없음 — ${plan?.status === 'unmeasurable' ? plan.reason : '계획 없음'}` } };
      }
      opts = { dy: plan.deltaY };
      appliedBox = { ...t.box, y: t.box.y + plan.deltaY };
    }
    if (t.placement === 'flow') {
      const own = measureAplusText(measurer, t, W);
      const r = flowLayout?.slots.find((x) => x.key === t.flowSlot);
      // 이 칸 자체를 못 쟀으면 그 사유를, 다른 칸 때문에 위치를 못 정했으면 위치 실패를 남긴다
      if (own.status === 'failed') return { text: t, appliedBox, measure: own };
      if (t.text.trim() && !t.unsupported && !r) return { text: t, appliedBox, measure: { status: 'failed', detail: 'flow 칸 위치를 계산하지 못함', code: 'flow-position' } };
      if (r) {
        opts = { top: r.y };
        appliedBox = { x: t.box.x, y: r.y, w: t.box.w, h: r.h };
      }
    }
    return { text: t, appliedBox, measure: measureAplusText(measurer, t, W, opts) };
  });
}
