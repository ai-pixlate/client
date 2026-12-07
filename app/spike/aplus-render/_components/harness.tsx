'use client';

import { useCallback, useMemo, useState } from 'react';

import { AplusModule } from '@/app/_components/aplus/aplus-module';
import { type AplusDiagnostic, aplusCharCounts, aplusCharDiagnostics, aplusImageDiagnostics, aplusVisualDiagnostics } from '@/lib/aplus/diagnostics';
import { type AplusBox, APLUS_IMPLEMENTED_VARIANTS, NO_APLUS_IMAGES, buildAplusModule } from '@/lib/aplus/layout';
import { type AplusModuleValue, type AplusPlanValue, type AplusSlotValue, adaptAplusPlan } from '@/lib/aplus/plan-adapter';
import { getAplusTemplate } from '@/lib/aplus/spec';
import { APLUS_DEV_FIXTURES, APLUS_FE_DEV_FIXTURES, APLUS_SPEC, APLUS_SPEC_SOURCE } from '@/lib/aplus/spec-source';

// ─────────────────────────────────────────────────────────────────
// A+ 렌더러 개발용 검증 화면. 화면 문구·배치는 개발 확인용이며 제품 디자인이 아니다.
// fixture 마다 7개 구성 자리를 순서대로 보이고, 상태를 섞지 않는다:
//   모듈(그림) · 빈 자리(가짜 모듈 없음) · 규격 오류(그리지 않음) · 미구현 변형
// 「배치 변형 보기」는 규격이 허용하는 layout 만 고를 수 있고, 데이터와 맞지 않는 조합은 규격 오류로 거절해 보인다.
// 진단은 FE 개발 확인용이며 서버 판정이 아니다.
// ─────────────────────────────────────────────────────────────────

const SCALES = [0.5, 1] as const;

const STATE_LABEL = {
  module: '모듈',
  empty: '빈 구성 자리',
  spec_error: '규격 오류',
  not_implemented: '미구현 변형',
  spec_missing: '규격 구역 없음',
} as const;

function DiagnosticList({ items }: { items: AplusDiagnostic[] }) {
  if (items.length === 0) return <p className="text-xs text-gray-500">진단 없음</p>;
  return (
    <ul className="space-y-0.5 text-xs">
      {items.map((d, i) => (
        <li key={`${d.code}-${d.field}-${i}`} data-diag={d.code} data-field={d.field}>
          <span className="font-mono text-[11px] text-gray-500">{d.code}</span> <span className="font-medium">{d.field}</span> — {d.message}
        </li>
      ))}
    </ul>
  );
}

function ModuleCard({ fixtureId, slot, module: source, scale, clip }: { fixtureId: string; slot: AplusSlotValue; module: AplusModuleValue; scale: number; clip: boolean }) {
  const [layout, setLayout] = useState(source.layout);
  const shown = useMemo(() => (layout === source.layout ? source : { ...source, layout }), [source, layout]);
  const result = useMemo(() => buildAplusModule(APLUS_SPEC, shown, NO_APLUS_IMAGES), [shown]);
  const [measured, setMeasured] = useState<Record<string, AplusBox | null> | null>(null);
  const onMeasured = useCallback((m: Record<string, AplusBox | null>) => setMeasured(m), []);
  const layouts = getAplusTemplate(APLUS_SPEC, source.template)?.layouts ?? [];
  const testKey = `${fixtureId}-${slot.slot}`;

  const switcher = layouts.length > 1 && (
    <label className="flex items-center gap-2 text-xs">
      배치 변형 보기(규격 허용값)
      <select data-testid={`aplus-layout-${testKey}`} value={layout} onChange={(e) => { setMeasured(null); setLayout(e.target.value); }} className="rounded border border-gray-300 px-1 py-0.5">
        {layouts.map((l) => (
          <option key={l} value={l}>
            {l}
            {l === source.layout ? ' (데이터 값)' : ''}
          </option>
        ))}
      </select>
    </label>
  );

  if (result.status !== 'ok') {
    return (
      <div className="space-y-1">
        {switcher}
        <p data-testid={`aplus-state-${testKey}`} data-state={result.status} className={`text-sm ${result.status === 'spec_error' ? 'text-red-600' : 'text-gray-600'}`}>
          {STATE_LABEL[result.status]} — {result.reason}
          {result.status === 'spec_error' && `: ${result.issues.join(' / ')}`}
        </p>
      </div>
    );
  }
  const model = result.model;
  const counts = aplusCharCounts(APLUS_SPEC, shown, model);
  const diagnostics = [
    ...aplusCharDiagnostics(counts),
    ...aplusImageDiagnostics(model, NO_APLUS_IMAGES),
    ...(measured ? aplusVisualDiagnostics(model, measured) : []),
  ];
  return (
    <div data-testid={`aplus-state-${testKey}`} data-state="module" data-layout={shown.layout} className="space-y-2">
      {switcher}
      <div data-testid={`aplus-render-${testKey}`} data-measured={measured ? 'true' : 'false'} className="w-fit border border-gray-300">
        <AplusModule model={model} scale={scale} clip={clip} onMeasured={onMeasured} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <p className="mb-1 text-xs font-semibold">진단(FE 개발 확인용 · 서버 판정 아님 · 시각 진단은 DOM 줄 상자 기준)</p>
          <DiagnosticList items={diagnostics} />
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold">글자 수 / 권장(템플릿) / 가이드 상한</p>
          <ul className="text-xs">
            {counts.map((c) => (
              <li key={c.field}>
                {c.field}: {c.chars} / {c.templateLimit ?? '미정'} / {c.guideLimit ?? '—'}
              </li>
            ))}
          </ul>
          <p className="mt-2 mb-1 text-xs font-semibold">잠정값·처리 메모</p>
          <ul className="list-disc pl-4 text-xs text-gray-600">
            {model.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function PlanSection({ id, subtitle, plan, scale, clip, forceNoMirror, dev }: { id: string; subtitle: string; plan: AplusPlanValue; scale: number; clip: boolean; forceNoMirror: boolean; dev: boolean }) {
  return (
    <section data-testid={`aplus-fixture-${id}`} data-dev-fixture={dev || undefined} className="space-y-4">
      <h2 className="text-lg font-semibold">
        {id} <span className="text-xs font-normal text-gray-500">{subtitle}</span>
      </h2>
      {plan.issues.length > 0 && <p className="text-sm text-red-600">문서 문제: {plan.issues.join(' / ')}</p>}
      {plan.slots.map((slot) => {
        const shown = slot.module && forceNoMirror ? { ...slot.module, mirror: false } : slot.module;
        const name = APLUS_SPEC.slots[String(slot.slot)]?.name_ko ?? '';
        return (
          <article key={slot.slot} className="space-y-2 rounded border border-gray-200 bg-white p-4">
            <p className="text-sm font-semibold">
              구성 자리 {slot.slot} · {name} · {slot.template ?? '—'}
              {shown && (
                <span className="font-normal text-gray-600">
                  {' '}
                  · layout {shown.layout} · mode {shown.mode ?? '없음'} · mirror {String(shown.mirror)} · 항목 {shown.items.length}개
                </span>
              )}
            </p>
            <p className="text-xs text-gray-600">{dev ? '개발용 사례' : 'AI 선택 이유'}: {slot.why}</p>
            {slot.state === 'empty' && (
              <p data-testid={`aplus-state-${id}-${slot.slot}`} data-state="empty" className="text-sm text-gray-600">
                {STATE_LABEL.empty} — 모듈을 만들지 않습니다
              </p>
            )}
            {slot.state === 'spec_error' && (
              <p data-testid={`aplus-state-${id}-${slot.slot}`} data-state="spec_error" className="text-sm text-red-600">
                {STATE_LABEL.spec_error} — {[...slot.errors, ...slot.issues].join(' / ')}
              </p>
            )}
            {slot.state === 'module' && shown && <ModuleCard key={String(forceNoMirror)} fixtureId={id} slot={slot} module={shown} scale={scale} clip={clip} />}
            {(slot.flags.length > 0 || slot.sources.length > 0) && (
              <p className="text-xs text-gray-500">
                sources {slot.sources.join(', ') || '—'}
                {slot.flags.length > 0 && ` · flags ${slot.flags.join(' / ')}`}
              </p>
            )}
          </article>
        );
      })}
    </section>
  );
}

export function AplusRenderHarness() {
  const [scale, setScale] = useState<number>(1);
  const [clip, setClip] = useState(true);
  const [forceNoMirror, setForceNoMirror] = useState(false);
  const plans = useMemo(() => APLUS_DEV_FIXTURES.map((f) => ({ id: f.id, sha256: f.sha256, plan: adaptAplusPlan(f.raw, APLUS_SPEC) })), []);
  const devPlans = useMemo(() => APLUS_FE_DEV_FIXTURES.map((f) => ({ id: f.id, cases: f.cases, plan: adaptAplusPlan(f.raw, APLUS_SPEC) })), []);

  return (
    <main className="min-h-screen space-y-8 bg-gray-50 p-8 text-[#171717]">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">A+ 렌더러 — 개발용 검증 화면</h1>
        <p className="text-xs text-gray-600" data-testid="aplus-spec-source">
          규격 {APLUS_SPEC_SOURCE.version} (개발용 v1 · 운영 계약 아님) · {APLUS_SPEC_SOURCE.repository}/{APLUS_SPEC_SOURCE.path} @ {APLUS_SPEC_SOURCE.fileCommit.slice(0, 7)} · sha256{' '}
          {APLUS_SPEC_SOURCE.sha256.slice(0, 12)}…
        </p>
        <p className="text-xs text-gray-600">
          구현 변형 {APLUS_IMPLEMENTED_VARIANTS.length}개(모두 규격 좌표 + 참고 렌더러 잠정 계산). 실제 크롭·누끼 이미지가 없어 이미지 칸은 모두 개발용 placeholder 입니다. 색·굵기·줄 높이는 잠정값입니다.
        </p>
        <div className="flex items-center gap-4 pt-2 text-sm">
          <span>화면 배율</span>
          {SCALES.map((s) => (
            <button key={s} type="button" onClick={() => setScale(s)} aria-pressed={scale === s} className={`rounded border px-2 py-0.5 ${scale === s ? 'border-black bg-black text-white' : 'border-gray-300 bg-white'}`}>
              {s * 100}%
            </button>
          ))}
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={!clip} onChange={(e) => setClip(!e.target.checked)} /> 970×300 밖도 보기
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={forceNoMirror} onChange={(e) => setForceNoMirror(e.target.checked)} /> mirror 해제해서 비교
          </label>
        </div>
      </header>

      <h2 className="border-b border-gray-300 pb-1 text-base font-semibold">AI 7칸 구성 결과 fixture (실제 AI 출력)</h2>
      {plans.map(({ id, sha256, plan }) => (
        <PlanSection key={id} id={id} subtitle={`sha256 ${sha256.slice(0, 12)}… · spec_version ${plan.specVersion} · status ${plan.status}`} plan={plan} scale={scale} clip={clip} forceNoMirror={forceNoMirror} dev={false} />
      ))}

      <h2 className="border-b border-gray-300 pb-1 text-base font-semibold" data-testid="aplus-dev-heading">
        FE 개발용 fixture — AI 모델 출력이 아님(규격 조건에 맞춰 만든 렌더 검증용 · 문구·색은 의미 없는 예시)
      </h2>
      {devPlans.map(({ id, cases, plan }) => (
        <PlanSection key={id} id={id} subtitle={cases} plan={plan} scale={scale} clip={clip} forceNoMirror={forceNoMirror} dev />
      ))}
    </main>
  );
}
