'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { AplusModule } from '@/app/_components/aplus/aplus-module';
import { APLUS_DESIGN, APLUS_DESIGN_SOURCE } from '@/lib/aplus/design-source';
import { type AplusBox, type AplusRenderModel, buildAplusModule } from '@/lib/aplus/layout';
import { type AplusModuleValue, adaptAplusPlan } from '@/lib/aplus/plan-adapter';
import { APLUS_DEV_FIXTURES, APLUS_FE_DEV_FIXTURES, APLUS_SPEC } from '@/lib/aplus/spec-source';
import { type AplusTypesetGraphic, aplusFlowLayout, aplusTypesetGraphics, aplusTypesetTexts } from '@/lib/aplus/typeset-input';
import { measureAplusText, resolveAplusVcenter } from '@/lib/aplus/typeset-measure';
import type { AplusVcenterPlan } from '@/lib/aplus/vcenter';
import { APLUS_VCENTER_DEV_CASES } from '@/lib/aplus/vcenter-dev-cases';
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
  /** 판정 상자(최종 좌표) — flow 글은 쌓인 칸, vcenter 묶음 글은 deltaY 를 더한 상자 */
  box: AplusBox;
  drawTop: number | null;
  textHeightPx: number | null;
  lines: { text: string; top: number; bottom: number; left: number; right: number }[];
  ink: InkBounds | null;
  overflow: OverflowSides | null;
  status: 'measured' | 'empty' | 'unsupported' | 'failed';
  detail?: string;
  /** 렌더 DOM 글 블록 위·높이와 측정 위치 차이(px). 2/64 이하면 같다(DOM_TOLERANCE) */
  /** 렌더 DOM − 측정. 알약은 가로(left · width)도 대조한다(글에 맞춰 줄어드는 상자라 자간 · 폭이 맞아야 같다) */
  domDiff: { top: number; height: number; left?: number; width?: number } | null;
}

interface ModuleRecord {
  slot: number;
  label: string;
  template: string;
  layout: string;
  mirror: boolean;
  /** 4A·7A vcenter 묶음 계획(개발 경로). 묶음이 없으면 null */
  vcenter: AplusVcenterPlan | null;
  vcenterMembers: string[];
  texts: TextRecord[];
  graphics: AplusTypesetGraphic[];
}

declare global {
  interface Window {
    __aplusTypesetMeasure?: { fixture: string; designVersion: string; modules: ModuleRecord[] };
  }
}

function measureModule(measurer: TypesetMeasurer, model: AplusRenderModel, slot: number, label: string, dom: Record<string, AplusBox | null>): ModuleRecord {
  const W = model.canvas.width;
  const texts = aplusTypesetTexts(model, APLUS_DESIGN.fonts.family);
  // vcenter 묶음: 렌더러와 같은 함수(resolveAplusVcenter)로 이동값을 정하고, 측정 결과는 이동 뒤 최종 좌표로 남긴다
  const plan = resolveAplusVcenter(measurer, model, APLUS_DESIGN.fonts.family);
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

  const records = texts.map((t): TextRecord => {
    const base = { field: t.field, placement: t.placement, box: t.box, lines: [], ink: null, overflow: null, domDiff: null, drawTop: null, textHeightPx: null };
    let judge = t.box;
    let opts: { dy?: number; top?: number } = {};
    if (members.has(t.id)) {
      if (plan === null || plan.deltaY === null) return { ...base, status: 'failed', detail: `vcenter 이동값 없음 — ${plan?.status === 'unmeasurable' ? plan.reason : '계획 없음'}` };
      opts = { dy: plan.deltaY };
      judge = { ...t.box, y: t.box.y + plan.deltaY };
    }
    if (t.placement === 'flow') {
      const r = flowLayout?.slots.find((x) => x.key === t.flowSlot);
      if (t.text.trim() && !t.unsupported && !r) return { ...base, status: 'failed', detail: 'flow 칸 위치를 계산하지 못함' };
      if (r) {
        opts = { top: r.y };
        judge = { x: t.box.x, y: r.y, w: t.box.w, h: r.h };
      }
    }
    const m = measureAplusText(measurer, t, W, opts);
    if (m.status === 'unsupported') return { ...base, status: 'unsupported', detail: m.reason };
    if (m.status === 'empty') return { ...base, status: 'empty' };
    if (m.status === 'failed') return { ...base, status: 'failed', detail: m.detail };
    const d = dom[t.id];
    return {
      ...base,
      box: judge,
      drawTop: m.top,
      textHeightPx: m.textHeightPx,
      lines: m.lines,
      ink: m.ink,
      overflow: m.ink ? inkOverflowSides(m.ink, { x: judge.x, y: judge.y, width: judge.w, height: judge.h }) : { left: false, right: false, top: false, bottom: false, any: false },
      status: 'measured',
      // 알약의 렌더 DOM 상자는 안쪽 여백을 포함한 알약 전체다 — 여백을 빼고 글 자리와 대조한다
      domDiff: d
        ? t.pill
          ? {
              top: d.y + t.pill.paddingY - m.top,
              height: d.h - t.pill.paddingY * 2 - m.textHeightPx,
              left: d.x + t.pill.paddingX - Math.min(...m.lines.map((l) => l.left)),
              width: d.w - t.pill.paddingX * 2 - (Math.max(...m.lines.map((l) => l.right)) - Math.min(...m.lines.map((l) => l.left))),
            }
          : { top: d.y - m.top, height: d.h - m.textHeightPx }
        : null,
    };
  });
  return {
    slot,
    label,
    template: model.template,
    layout: model.layout,
    mirror: model.mirror,
    vcenter: plan,
    vcenterMembers: [...members],
    texts: records,
    graphics: aplusTypesetGraphics(APLUS_SPEC, model),
  };
}

const near = (v: number) => Math.abs(v) <= DOM_TOLERANCE;

export function AplusTypesetMeasure({ fixture, vcenter = false }: { fixture: string; vcenter?: boolean }) {
  const models = useMemo(() => {
    // 개발 경로 전용 변형(4A·7A vcenter)을 켠다 — 운영 · 내부 렌더 경로의 기본 호출은 그대로 미구현이다
    const build = (m: AplusModuleValue) => buildAplusModule(APLUS_SPEC, m, undefined, { devVariants: true });
    if (fixture === 'VCENTER') {
      return APLUS_VCENTER_DEV_CASES.flatMap((c, i) => {
        const r = build(c.module);
        return r.status === 'ok' ? [{ slot: i + 1, label: c.id, model: r.model }] : [];
      });
    }
    const raw = [...APLUS_DEV_FIXTURES, ...APLUS_FE_DEV_FIXTURES].find((f) => f.id === fixture)?.raw;
    if (raw === undefined) return null;
    return adaptAplusPlan(raw, APLUS_SPEC).slots.flatMap((s) => {
      if (!s.module) return [];
      // vcenter=1: 1A·3A·4A·7A 를 세로 가운데 배치로 바꿔 잰다(규격 허용 layout)
      const mod = vcenter && ['1A', '3A', '4A', '7A'].includes(s.module.template) ? { ...s.module, layout: 'vcenter' } : s.module;
      const r = build(mod);
      return r.status === 'ok' ? [{ slot: s.slot, label: `${fixture}-${s.slot}`, model: r.model }] : [];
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
    void openTypesetMeasurer({ fontFamily: APLUS_DESIGN.fonts.family, fontWeights: APLUS_DESIGN.fonts.weightsUsed }).then((opened) => {
      if (!alive) return;
      if (!opened.ok) {
        setError(`글꼴 준비 안 됨 — ${JSON.stringify(opened.fonts)}`);
        return;
      }
      close = () => opened.measurer.dispose();
      const out = models.map(({ slot, label, model }) => measureModule(opened.measurer, model, slot, label, dom[slot]));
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
      {models.map(({ slot, label, model }) => {
        const rec = records?.find((r) => r.slot === slot);
        const vc = rec?.vcenter;
        return (
          <section key={slot} data-testid={`aplus-measure-module-${label}`} className="space-y-1">
            <p className="font-medium">
              {label} · {model.template} {model.layout}
              {model.mirror ? ' · mirror' : ''}
            </p>
            {vc && (
              <p data-testid={`aplus-measure-vcenter-${label}`} data-status={vc.status} className={vc.status === 'ok' ? 'text-gray-600' : 'text-red-600'}>
                vcenter {vc.status === 'unmeasurable' ? `측정 실패 — ${vc.reason}` : vc.status === 'ok' ? '배치' : '여백 부족(252 초과 — 배치 실패로 기록)'}
                {vc.status !== 'unmeasurable' &&
                  ` · 묶음 ${vc.groupTop.toFixed(2)}~${vc.groupBottom.toFixed(2)}(높이 ${vc.groupHeight.toFixed(2)}) · deltaY ${vc.deltaY.toFixed(2)} · 여백 부족 위 ${vc.marginShortfall.top.toFixed(2)} 아래 ${vc.marginShortfall.bottom.toFixed(2)}`}
              </p>
            )}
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
