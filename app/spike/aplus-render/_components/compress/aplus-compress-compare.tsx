'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { AplusModule } from '@/app/_components/aplus/aplus-module';
import { type AplusCompressField, compareAplusCompress, parseAplusCompressRecord } from '@/lib/aplus/compress';
import { aplusCharCounts, aplusVisualDiagnostics } from '@/lib/aplus/diagnostics';
import { type AplusBox, type AplusRenderModel, NO_APLUS_IMAGES, aplusTextElements, buildAplusModule } from '@/lib/aplus/layout';
import { type AplusModuleValue, adaptAplusPlan } from '@/lib/aplus/plan-adapter';
import { APLUS_COMPRESS_FIXTURES, APLUS_DEV_FIXTURES, APLUS_SPEC } from '@/lib/aplus/spec-source';

// ─────────────────────────────────────────────────────────────────
// A+ 2차 번역 압축 전후 렌더 비교 — 개발 확인용(`/spike/aplus-render?view=compress`). 문제 해결이 아니라 압축 효과 측정이다.
//
// - 압축 전 = plan fixture 의 slots, 압축 후 = compress fixture 의 slots. 같은 렌더러·규격·배율(1)·placeholder 로 그린다.
// - compress 의 fields 는 기록(압축 대상·결과·허용 글자 수)으로만 쓴다. answer_text 를 렌더에 넣지 않는다(lib/aplus/compress.ts).
// - 텍스트·글자 크기·템플릿 좌표를 바꾸지 않는다. 넘침은 자르지 않고(clip 해제) 그대로 보인다.
// - 측정은 DOM 글 상자(줄 상자 · 폰트 준비 뒤) 기준이다. 실제 이미지가 없어 이미지 칸은 placeholder 이고, 사진 위 가독성은 보지 않는다.
// 모든 모듈 측정이 끝나면 window.__aplusCompressCompare 에 결과를 둔다(측정 스크립트가 읽는다).
// ─────────────────────────────────────────────────────────────────

interface SideText {
  id: string;
  field: string;
  text: string;
  chars: number;
  templateLimit: number | null;
  guideLimit: number | null;
  fromSpec: boolean;
  /** 허용 영역(렌더 좌표 970×300) */
  allowed: AplusBox;
  /** 브라우저가 잰 글 상자 */
  measured: AplusBox | null;
  /** 허용 영역 밖으로 나간 px(0 이면 없음) */
  overflowPx: { left: number; right: number; top: number; bottom: number } | null;
  /** 추정 줄 수(글 상자 높이 ÷ 줄 높이) */
  lines: number | null;
  maxLines: number;
  diagnostics: { code: string; message: string }[];
}

interface SideResult {
  texts: SideText[];
}

export interface CompressRow {
  fixture: string;
  slot: number;
  template: string;
  layout: string;
  field: string;
  record: AplusCompressField | null;
  before: SideText | null;
  after: SideText | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function sideResult(m: AplusModuleValue, model: AplusRenderModel, measured: Record<string, AplusBox | null>): SideResult {
  const counts = aplusCharCounts(APLUS_SPEC, m, model);
  const diags = aplusVisualDiagnostics(model, measured);
  const texts = aplusTextElements(model).map((e) => {
    const r = measured[e.id] ?? null;
    const c = counts.find((x) => x.field === e.field);
    const overflowPx = r
      ? {
          left: round1(Math.max(0, e.box.x - r.x)),
          right: round1(Math.max(0, r.x + r.w - (e.box.x + e.box.w))),
          top: round1(Math.max(0, e.box.y - r.y)),
          bottom: round1(Math.max(0, r.y + r.h - (e.box.y + e.box.h))),
        }
      : null;
    const lineHeightPx = e.style.lineHeight < 4 ? e.style.fontSize * e.style.lineHeight : e.style.lineHeight;
    return {
      id: e.id,
      field: e.field,
      text: e.text,
      chars: c?.chars ?? [...e.text].length,
      templateLimit: c?.templateLimit ?? null,
      guideLimit: c?.guideLimit ?? null,
      fromSpec: e.fromSpec,
      allowed: e.box,
      measured: r && { x: round1(r.x), y: round1(r.y), w: round1(r.w), h: round1(r.h) },
      overflowPx,
      lines: r ? Math.round(r.h / lineHeightPx) : null,
      maxLines: e.style.maxLines,
      diagnostics: diags.filter((d) => d.field === e.field).map((d) => ({ code: d.code, message: d.message })),
    };
  });
  return { texts };
}

function MeasuredModule({ module: m, onResult }: { module: AplusModuleValue; onResult: (r: SideResult) => void }) {
  const built = useMemo(() => buildAplusModule(APLUS_SPEC, m, NO_APLUS_IMAGES), [m]);
  const model = built.status === 'ok' ? built.model : null;
  const onMeasured = useCallback((measured: Record<string, AplusBox | null>) => model && onResult(sideResult(m, model, measured)), [m, model, onResult]);
  if (!model) return <p className="text-sm text-red-600">그리지 못함 — {built.status}</p>;
  return (
    <div className="w-fit outline outline-1 outline-gray-400">
      <AplusModule model={model} scale={1} clip={false} onMeasured={onMeasured} />
    </div>
  );
}

const TEXT_DIAG = new Set(['text_overflow', 'module_boundary', 'box_overlap', 'element_overlap']);
const diagLabel = (t: SideText | null) => (t ? t.diagnostics.filter((d) => TEXT_DIAG.has(d.code)).map((d) => `${d.code}: ${d.message}`).join(' / ') || '—' : '없음');
const overflowLabel = (t: SideText | null) => {
  if (!t?.overflowPx) return '측정 없음';
  const o = t.overflowPx;
  const parts = (['left', 'right', 'top', 'bottom'] as const).filter((k) => o[k] > 0.5).map((k) => `${k} ${o[k]}px`);
  return parts.length ? parts.join(' · ') : '없음';
};

function ModulePair({ fixture, slot, before, after, records, onRows }: { fixture: string; slot: number; before: AplusModuleValue; after: AplusModuleValue; records: AplusCompressField[]; onRows: (key: string, rows: CompressRow[]) => void }) {
  const [b, setB] = useState<SideResult | null>(null);
  const [a, setA] = useState<SideResult | null>(null);
  const rows = useMemo<CompressRow[] | null>(() => {
    if (!b || !a) return null;
    const fields = [...new Set([...b.texts.map((t) => t.field), ...a.texts.map((t) => t.field)])];
    return fields.map((field) => ({
      fixture,
      slot,
      template: before.template,
      layout: before.layout,
      field,
      record: records.find((r) => r.fieldPath === field) ?? null,
      before: b.texts.find((t) => t.field === field) ?? null,
      after: a.texts.find((t) => t.field === field) ?? null,
    }));
  }, [a, b, fixture, slot, before, records]);
  useEffect(() => {
    if (rows) onRows(`${fixture}-${slot}`, rows);
  }, [rows, fixture, slot, onRows]);

  return (
    <article data-testid={`compress-pair-${fixture}-${slot}`} data-measured={rows ? 'true' : 'false'} className="space-y-3 rounded border border-gray-200 bg-white p-4">
      <p className="text-sm font-semibold">
        {fixture} · 구성 자리 {slot} · {before.template} · layout {before.layout}
        {records.length > 0 && <span className="ml-2 rounded bg-amber-100 px-1.5 text-xs font-normal">압축 대상 {records.map((r) => `${r.fieldPath}(${r.outcome})`).join(', ')}</span>}
      </p>
      <div className="flex flex-wrap gap-6">
        <div data-testid={`compress-before-${fixture}-${slot}`} className="space-y-1 pb-24">
          <p className="text-xs text-gray-600">압축 전 (plan.slots)</p>
          <MeasuredModule module={before} onResult={setB} />
        </div>
        <div data-testid={`compress-after-${fixture}-${slot}`} className="space-y-1 pb-24">
          <p className="text-xs text-gray-600">압축 후 (compress.slots)</p>
          <MeasuredModule module={after} onResult={setA} />
        </div>
      </div>
      {rows && (
        <table className="w-full table-fixed border-collapse text-[11px]">
          <thead>
            <tr className="border-b text-left text-gray-600">
              <th className="w-28">칸</th>
              <th>압축 전 문구</th>
              <th>압축 후 문구</th>
              <th className="w-24">글자 전→후 / 권장 / 허용</th>
              <th className="w-28">허용 영역 · 실측(후)</th>
              <th className="w-28">넘침 px 전 → 후</th>
              <th className="w-56">시각 진단(후)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const changed = r.before?.text !== r.after?.text;
              return (
                <tr key={r.field} data-field={r.field} className={`border-b align-top ${changed ? 'bg-amber-50' : ''}`}>
                  <td className="font-mono">
                    {r.field}
                    {r.before?.fromSpec && <span className="text-gray-500"> (규격 라벨)</span>}
                  </td>
                  <td>{r.before?.text ?? '—'}</td>
                  <td>{changed ? r.after?.text : '(같음)'}</td>
                  <td>
                    {r.before?.chars ?? '—'}→{r.after?.chars ?? '—'} / {r.after?.templateLimit ?? '미정'} / {r.record?.allowedChars ?? '—'}
                  </td>
                  <td>
                    {r.after ? `${r.after.allowed.w}×${r.after.allowed.h}` : '—'}
                    {r.after?.measured && ` · ${r.after.measured.w}×${r.after.measured.h}`}
                    {r.after?.lines != null && ` · ${r.after.lines}줄/${r.after.maxLines}`}
                  </td>
                  <td>
                    {overflowLabel(r.before)} → {overflowLabel(r.after)}
                  </td>
                  <td>{diagLabel(r.after)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </article>
  );
}

export function AplusCompressCompare() {
  const fixtures = useMemo(
    () =>
      APLUS_COMPRESS_FIXTURES.map((c) => {
        const planSource = APLUS_DEV_FIXTURES.find((p) => p.id === c.id)!;
        const before = adaptAplusPlan(planSource.raw, APLUS_SPEC);
        const after = adaptAplusPlan(c.raw, APLUS_SPEC);
        const record = parseAplusCompressRecord(c.raw);
        return { id: c.id, planSha: planSource.sha256, compressSha: c.sha256, before, after, record, comparison: compareAplusCompress(before, after, record) };
      }),
    [],
  );
  const pairs = useMemo(
    () =>
      fixtures.flatMap((f) =>
        f.before.slots.flatMap((s) => {
          const after = f.after.slots.find((x) => x.slot === s.slot);
          if (s.state !== 'module' || !s.module || !after?.module) return [];
          return [{ fixture: f.id, slot: s.slot, before: s.module, after: after.module, records: f.record.fields.filter((r) => r.slot === s.slot) }];
        }),
      ),
    [fixtures],
  );

  const rowsRef = useRef(new Map<string, CompressRow[]>());
  const [measuredCount, setMeasuredCount] = useState(0);
  const onRows = useCallback(
    (key: string, rows: CompressRow[]) => {
      rowsRef.current.set(key, rows);
      setMeasuredCount(rowsRef.current.size);
      if (rowsRef.current.size === pairs.length) {
        (window as unknown as { __aplusCompressCompare: unknown }).__aplusCompressCompare = {
          modules: pairs.length,
          fixtures: fixtures.map((f) => ({ id: f.id, planSha256: f.planSha, compressSha256: f.compressSha, status: f.record.status, specVersion: f.record.specVersion, overRatio: f.record.overRatio, issues: f.comparison.issues, records: f.record.fields.length, changed: f.comparison.modules.reduce((n, m) => n + m.changedCount, 0) })),
          rows: [...rowsRef.current.values()].flat(),
        };
      }
    },
    [pairs.length, fixtures],
  );

  return (
    <main data-testid="aplus-compress-compare" data-ready={measuredCount === pairs.length ? 'true' : 'false'} className="min-h-screen space-y-6 bg-gray-50 p-8 text-[#171717]">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">A+ 2차 번역 압축 전후 렌더 비교 — 개발 확인용</h1>
        <p className="text-xs text-gray-600">
          압축 전 plan.slots · 압축 후 compress.slots 를 같은 렌더러·규격·배율 1·placeholder 로 그립니다. fields 는 기록으로만 씁니다. 텍스트·글자 크기·좌표는 바꾸지 않았고 넘침은 자르지 않습니다(회색
          외곽선 = 970×300 모듈). 측정은 DOM 글 상자 기준이며 실제 이미지가 없습니다.
        </p>
        <ul className="text-xs text-gray-600">
          {fixtures.map((f) => (
            <li key={f.id}>
              {f.id} · plan sha256 {f.planSha.slice(0, 12)}… · compress sha256 {f.compressSha.slice(0, 12)}… · status {f.record.status} · spec {f.record.specVersion} · over_ratio {f.record.overRatio} · 압축 기록 {f.record.fields.length}칸
              {f.comparison.issues.length > 0 && <span className="text-red-600"> · 대조 문제: {f.comparison.issues.join(' / ')}</span>}
            </li>
          ))}
        </ul>
        <p className="text-xs" data-testid="compress-progress">
          측정 {measuredCount}/{pairs.length} 모듈
        </p>
      </header>
      {pairs.map((p) => (
        <ModulePair key={`${p.fixture}-${p.slot}`} {...p} onRows={onRows} />
      ))}
    </main>
  );
}
