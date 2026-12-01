'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { AplusModule } from '@/app/_components/aplus/aplus-module';
import { APLUS_DESIGN, APLUS_DESIGN_SOURCE } from '@/lib/aplus/design-source';
import { type AplusBox, type AplusRenderModel, buildAplusModule } from '@/lib/aplus/layout';
import { adaptAplusPlan } from '@/lib/aplus/plan-adapter';
import { APLUS_DEV_FIXTURES, APLUS_FE_DEV_FIXTURES, APLUS_SPEC } from '@/lib/aplus/spec-source';
import { type AplusTypesetGraphic, aplusFlowLayout, aplusTypesetGraphics, aplusTypesetTexts, aplusVcenterTop } from '@/lib/aplus/typeset-input';
import { type TypesetMeasurer, openTypesetMeasurer } from '@/lib/n5/typeset-measurement';
import { type InkBounds, type OverflowSides, inkOverflowSides } from '@/lib/n5/typeset-rules';

// ─────────────────────────────────────────────────────────────────
// A+ 글 칸 측정(개발 전용). 측정은 기존 N5 측정기(DOM 줄바꿈 · baseline · Canvas ink)를 그대로 쓰고, A+ 배치 차이
// (대문자 · 상자 안 세로 가운데 · 1A·3A 쌓는 칸)는 lib/aplus/typeset-input.ts 로 맞춘다.
// 같은 화면에 렌더러(AplusModule)를 그려 렌더 DOM 의 글 위치 · 높이와 측정 위치가 같은지 대조한다(dom 열).
// 결과는 window.__aplusTypesetMeasure 에도 둔다(개발 검증용). 화면 문구·배치는 개발 확인용이며 제품 디자인이 아니다.
// ─────────────────────────────────────────────────────────────────

/** Chromium 위치 반올림 1/64px — 소수 상자 안 세로 가운데는 상자 위치 · 가운데 간격을 따로 반올림해 2단위까지 다를 수 있다 */
const LAYOUT_UNIT = 1 / 64;
const DOM_TOLERANCE = 2 * LAYOUT_UNIT;

interface TextRecord {
  field: string;
  placement: string;
  box: AplusBox;
  drawTop: number | null;
  textHeightPx: number | null;
  lines: { text: string; top: number; bottom: number; left: number; right: number }[];
  ink: InkBounds | null;
  overflow: OverflowSides | null;
  status: 'measured' | 'empty' | 'unsupported' | 'failed';
  detail?: string;
  /** 렌더 DOM 글 블록 위·높이와 측정 위치 차이(px). 2/64 이하면 같다(DOM_TOLERANCE) */
  domDiff: { top: number; height: number } | null;
}

interface ModuleRecord {
  slot: number;
  template: string;
  layout: string;
  mirror: boolean;
  texts: TextRecord[];
  graphics: AplusTypesetGraphic[];
}

declare global {
  interface Window {
    __aplusTypesetMeasure?: { fixture: string; designVersion: string; modules: ModuleRecord[] };
  }
}

function measureModule(measurer: TypesetMeasurer, model: AplusRenderModel, slot: number, dom: Record<string, AplusBox | null>): ModuleRecord {
  const texts = aplusTypesetTexts(model, APLUS_DESIGN.fonts.family);
  const input = (text: string, style: (typeof texts)[number]['style'], x: number, y: number, w: number, h: number) => ({
    text,
    role: 'body' as const,
    sourceImageWidth: model.canvas.width,
    bbox: { x, y, width: w, height: h },
    serverStyle: style,
  });
  const heights = new Map(texts.map((t) => [t.id, t.unsupported ? null : measurer.measureTextHeight(input(t.text, t.style, t.box.x, t.box.y, t.box.w, t.box.h))]));
  const flow = model.elements.find((e) => e.kind === 'flow');
  const flowLayout =
    flow && flow.kind === 'flow' ? aplusFlowLayout(flow, Object.fromEntries(flow.slots.map((s) => [s.key, s.text ? (heights.get(s.text.id) ?? null) : 0]))) : null;

  const records = texts.map((t): TextRecord => {
    const base = { field: t.field, placement: t.placement, box: t.box, lines: [], ink: null, overflow: null, domDiff: null };
    if (t.unsupported) return { ...base, drawTop: null, textHeightPx: null, status: 'unsupported', detail: t.unsupported };
    if (!t.text.trim()) return { ...base, drawTop: null, textHeightPx: null, status: 'empty' };
    const th = heights.get(t.id) ?? null;
    if (th === null) return { ...base, drawTop: null, textHeightPx: null, status: 'failed', detail: '글 높이를 재지 못함' };
    // 판정 상자: flow 글은 쌓인 칸, 그 밖은 모델 상자
    let judge = t.box;
    let top = t.box.y;
    if (t.placement === 'vcenter') top = aplusVcenterTop(t.box, th);
    if (t.placement === 'flow') {
      const r = flowLayout?.slots.find((s) => s.key === t.flowSlot);
      if (!r) return { ...base, drawTop: null, textHeightPx: th, status: 'failed', detail: 'flow 칸 위치를 계산하지 못함' };
      top = r.y;
      judge = { x: t.box.x, y: r.y, w: t.box.w, h: r.h };
    }
    const m = measurer.measure(input(t.text, t.style, t.box.x, top, t.box.w, t.box.h));
    if (!m.ok) return { ...base, drawTop: top, textHeightPx: th, status: 'failed', detail: `${m.reason} ${m.detail}` };
    const d = dom[t.id];
    return {
      ...base,
      box: judge,
      drawTop: top,
      textHeightPx: th,
      lines: m.lines.map((l) => ({ text: l.text, ...l.rect })),
      ink: m.ink,
      overflow: m.ink ? inkOverflowSides(m.ink, { x: judge.x, y: judge.y, width: judge.w, height: judge.h }) : { left: false, right: false, top: false, bottom: false, any: false },
      status: 'measured',
      domDiff: d ? { top: d.y - top, height: d.h - th } : null,
    };
  });
  return { slot, template: model.template, layout: model.layout, mirror: model.mirror, texts: records, graphics: aplusTypesetGraphics(APLUS_SPEC, model) };
}

const near = (v: number) => Math.abs(v) <= DOM_TOLERANCE;

export function AplusTypesetMeasure({ fixture, vcenter = false }: { fixture: string; vcenter?: boolean }) {
  const models = useMemo(() => {
    const raw = [...APLUS_DEV_FIXTURES, ...APLUS_FE_DEV_FIXTURES].find((f) => f.id === fixture)?.raw;
    if (raw === undefined) return null;
    return adaptAplusPlan(raw, APLUS_SPEC).slots.flatMap((s) => {
      if (!s.module) return [];
      // vcenter=1: 1A·3A 를 세로 가운데 배치로 바꿔 쌓는 칸의 묶음 높이 계산을 렌더 DOM 과 대조한다(규격 허용 layout)
      const mod = vcenter && (s.module.template === '1A' || s.module.template === '3A') ? { ...s.module, layout: 'vcenter' } : s.module;
      const r = buildAplusModule(APLUS_SPEC, mod);
      return r.status === 'ok' ? [{ slot: s.slot, model: r.model }] : [];
    });
  }, [fixture, vcenter]);
  const [dom, setDom] = useState<Record<number, Record<string, AplusBox | null>>>({});
  const [records, setRecords] = useState<ModuleRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onMeasured = useCallback((slot: number) => (m: Record<string, AplusBox | null>) => setDom((prev) => (prev[slot] ? prev : { ...prev, [slot]: m })), []);
  const handlers = useMemo(() => Object.fromEntries((models ?? []).map(({ slot }) => [slot, onMeasured(slot)])), [models, onMeasured]);

  const allDom = models !== null && models.every(({ slot }) => dom[slot]);
  useEffect(() => {
    if (!models || !allDom) return;
    let alive = true;
    let close: (() => void) | null = null;
    void openTypesetMeasurer({ fontFamily: APLUS_DESIGN.fonts.family }).then((opened) => {
      if (!alive) return;
      if (!opened.ok) {
        setError(`글꼴 준비 안 됨 — ${JSON.stringify(opened.fonts)}`);
        return;
      }
      close = () => opened.measurer.dispose();
      const out = models.map(({ slot, model }) => measureModule(opened.measurer, model, slot, dom[slot]));
      window.__aplusTypesetMeasure = { fixture, designVersion: APLUS_DESIGN_SOURCE.version, modules: out };
      setRecords(out);
    });
    return () => {
      alive = false;
      close?.();
    };
  }, [models, allDom, dom, fixture]);

  if (!models) return <p className="p-3 text-sm text-red-600">없는 fixture: {fixture}</p>;
  return (
    <main className="space-y-4 p-4 text-xs" data-testid="aplus-typeset-measure" data-ready={records ? 'true' : 'false'}>
      <h1 className="text-sm font-semibold">
        A+ 조판 측정(개발 전용) · {fixture} · {APLUS_DESIGN_SOURCE.version}
      </h1>
      <p className="text-gray-600">
        측정기 = N5 조판 측정 엔진(DOM 줄바꿈 · Canvas ink). 글꼴은 개발용 Pretendard(서버 고정 글꼴 SHA 미확보). 넘침 허용 오차 0. 자동 조정 · 저장 · 운영 API 없음.
      </p>
      {error && <p className="text-red-600">{error}</p>}
      {models.map(({ slot, model }) => {
        const rec = records?.find((r) => r.slot === slot);
        return (
          <section key={slot} className="space-y-1">
            <p className="font-medium">
              구성 자리 {slot} · {model.template} {model.layout}
              {model.mirror ? ' · mirror' : ''}
            </p>
            <AplusModule model={model} scale={0.5} onMeasured={handlers[slot]} />
            {rec && (
              <table className="border-collapse text-[11px]">
                <thead>
                  <tr className="text-left text-gray-500">
                    <th className="pr-3">칸</th>
                    <th className="pr-3">배치</th>
                    <th className="pr-3">상태</th>
                    <th className="pr-3">줄</th>
                    <th className="pr-3">글 높이</th>
                    <th className="pr-3">넘침</th>
                    <th className="pr-3">dom 대조</th>
                  </tr>
                </thead>
                <tbody>
                  {rec.texts.map((t) => (
                    <tr key={t.field} data-field={t.field} data-status={t.status}>
                      <td className="pr-3 font-mono">{t.field}</td>
                      <td className="pr-3">{t.placement}</td>
                      <td className="pr-3">{t.status}{t.detail ? ` (${t.detail})` : ''}</td>
                      <td className="pr-3">{t.lines.length}</td>
                      <td className="pr-3">{t.textHeightPx?.toFixed(2) ?? '—'}</td>
                      <td className="pr-3">{t.overflow ? (['top', 'right', 'bottom', 'left'] as const).filter((k) => t.overflow?.[k]).join('·') || '없음' : '—'}</td>
                      <td className="pr-3" data-dom-match={t.domDiff ? String(near(t.domDiff.top) && near(t.domDiff.height)) : 'na'}>
                        {t.domDiff ? `Δy ${t.domDiff.top.toFixed(3)} · Δh ${t.domDiff.height.toFixed(3)}` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
    </main>
  );
}
