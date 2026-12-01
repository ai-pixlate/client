'use client';

import { useEffect, useState } from 'react';

import type { AplusModule as AplusModuleComponent } from '@/app/_components/aplus/aplus-module';
import type { AplusDesign } from '@/lib/aplus/design';
import type { buildAplusModule as BuildAplusModule } from '@/lib/aplus/layout';
import { type AplusModuleValue, type AplusSlotValue, adaptAplusPlan } from '@/lib/aplus/plan-adapter';
import { APLUS_DEV_FIXTURES, APLUS_FE_DEV_FIXTURES, APLUS_SPEC } from '@/lib/aplus/spec-source';
import type { AplusVcenterPlan } from '@/lib/aplus/vcenter';
import { APLUS_VCENTER_DEV_CASES } from '@/lib/aplus/vcenter-dev-cases';

// ─────────────────────────────────────────────────────────────────
// 디자인 판 하나로 fixture 의 모든 구성 자리를 그리는 iframe 본문(개발 전용).
// layout.ts · provisional-style.ts · aplus-module.tsx 는 불러올 때 디자인 값을 읽어 둔다. 그래서 이 파일은 그 모듈들을
// 정적으로 불러오지 않고(타입만), 후보 판이면 design-source 의 APLUS_DESIGN 내용을 먼저 바꾼 뒤 동적으로 불러온다.
// 바꾸는 것은 이 iframe 메모리뿐이다 — 디자인 파일 · 생성물 · 활성 판 · 내부 렌더 경로(/internal/aplus-render)는 그대로다.
// 주입이 실제로 먹었는지는 6B 번호 원 크기 · 1B 글 얹기 상자 유무로 확인해 화면에 표시한다(먹지 않았으면 그리지 않는다).
// ─────────────────────────────────────────────────────────────────

type Loaded = {
  build: typeof BuildAplusModule;
  Module: typeof AplusModuleComponent;
  designVersion: string;
  status: string;
  weightsUsed: number[];
  probe: { ok: boolean; detail: string };
};

const SCALE = 0.5;

function probeDesign(build: typeof BuildAplusModule, design: AplusDesign): { ok: boolean; detail: string } {
  const t = (text: string) => ({ text, originBlockKeys: [] });
  const img = { sectionKey: 's', bbox: { x: 0, y: 0, w: 400, h: 400 }, fit: 'cover' as const, cutoutRequested: false };
  const base = { mode: null, mirror: false, label: null, subheadline: null, mark: null, headline: t('H'), body: t('B'), image: img };
  const six = build(APLUS_SPEC, { ...base, template: '6B', layout: 'default', items: [0, 1].map((i) => ({ title: t(`T${i}`), body: t(`B${i}`), image: null, color: null })) });
  const one = build(APLUS_SPEC, { ...base, template: '1B', layout: 'default', items: [] });
  const templates = design.templates as Record<string, { steps?: { numberSize?: number }; overlayPanel?: unknown }>;
  const wantNumber = templates['6B']?.steps?.numberSize;
  const wantPanel = templates['1B']?.overlayPanel !== undefined;
  const gotNumber = six.status === 'ok' ? six.model.elements.find((e) => e.kind === 'number')?.box.w : undefined;
  const gotPanel = one.status === 'ok' && one.model.elements.some((e) => e.kind === 'panel');
  const ok = gotNumber === wantNumber && gotPanel === wantPanel;
  return { ok, detail: `6B 번호 원 ${gotNumber}px(판 값 ${wantNumber}) · 1B 글 얹기 상자 ${gotPanel ? '있음' : '없음'}(판 ${wantPanel ? '있음' : '없음'})` };
}

async function loadRenderer(design: 'active' | 'candidate'): Promise<Loaded> {
  const source = await import('@/lib/aplus/design-source');
  if (design === 'candidate') {
    const candidate = (await import('@/lib/aplus/design/candidates/aplus-design-candidate-b.json')).default as unknown as AplusDesign;
    const target = source.APLUS_DESIGN as unknown as Record<string, unknown>;
    if (target.designVersion !== (candidate as unknown as Record<string, unknown>).designVersion) {
      for (const k of Object.keys(target)) delete target[k];
      Object.assign(target, candidate);
    }
  }
  const [{ buildAplusModule }, { AplusModule }] = await Promise.all([import('@/lib/aplus/layout'), import('@/app/_components/aplus/aplus-module')]);
  const d = source.APLUS_DESIGN as AplusDesign & { designVersion: string; status?: string };
  return {
    build: buildAplusModule,
    Module: AplusModule,
    designVersion: d.designVersion,
    status: d.status ?? 'active',
    weightsUsed: d.fonts.weightsUsed,
    probe: probeDesign(buildAplusModule, d),
  };
}

function slotsOf(fixture: string, vcenter: boolean): AplusSlotValue[] | null {
  if (fixture === 'VCENTER') {
    return APLUS_VCENTER_DEV_CASES.map(
      (c, i): AplusSlotValue => ({ slot: i + 1, template: c.module.template, why: c.note, module: c.module, sources: [], dropped: [], flags: [], errors: [], issues: [], state: 'module' }),
    );
  }
  const raw = [...APLUS_DEV_FIXTURES, ...APLUS_FE_DEV_FIXTURES].find((f) => f.id === fixture)?.raw;
  if (raw === undefined) return null;
  const slots = adaptAplusPlan(raw, APLUS_SPEC).slots;
  // vcenter=1: 1A·3A·4A·7A 를 세로 가운데 배치로 바꿔 그린다(규격 허용 layout)
  if (!vcenter) return slots;
  return slots.map((sl) =>
    sl.module && ['1A', '3A', '4A', '7A'].includes(sl.module.template) ? { ...sl, module: { ...sl.module, layout: 'vcenter' } as AplusModuleValue } : sl,
  );
}

function VcenterStatus({ slot, plan }: { slot: number; plan: AplusVcenterPlan | undefined }) {
  if (!plan) return <p data-testid={`aplus-design-vcenter-${slot}`} data-status="pending" className="text-gray-500">vcenter 측정 중</p>;
  return (
    <p data-testid={`aplus-design-vcenter-${slot}`} data-status={plan.status} className={plan.status === 'ok' ? 'text-gray-600' : 'text-red-600'}>
      vcenter {plan.status === 'unmeasurable' ? `측정 실패 — ${plan.reason}` : plan.status === 'ok' ? '배치' : '여백 부족(252 초과 — 배치 실패)'}
      {plan.status !== 'unmeasurable' && ` · 묶음 높이 ${plan.groupHeight.toFixed(2)} · deltaY ${plan.deltaY.toFixed(2)}`}
    </p>
  );
}

export function AplusDesignFrame({ design, fixture, vcenter = false }: { design: 'active' | 'candidate'; fixture: string; vcenter?: boolean }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fonts, setFonts] = useState<string>('확인 중');
  const [vcPlans, setVcPlans] = useState<Record<number, AplusVcenterPlan>>({});

  useEffect(() => {
    let alive = true;
    loadRenderer(design).then(
      (l) => alive && setLoaded(l),
      (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, [design]);

  useEffect(() => {
    if (!loaded) return;
    let alive = true;
    Promise.all(loaded.weightsUsed.map((w) => document.fonts.load(`${w} 16px Pretendard`))).then(() => {
      if (!alive) return;
      const ready = loaded.weightsUsed.map((w) => `${w} ${document.fonts.check(`${w} 16px Pretendard`) ? '준비' : '없음'}`);
      setFonts(ready.join(' · '));
    });
    return () => {
      alive = false;
    };
  }, [loaded]);

  const slots = slotsOf(fixture, vcenter);
  // 4A·7A vcenter(개발 경로 전용 변형)는 B안 후보 판에서만 켠다 — 활성 판은 운영과 같이 미구현으로 둔다
  const devVariants = design === 'candidate';
  if (error) return <p className="p-3 text-sm text-red-600">렌더러를 불러오지 못했다 — {error}</p>;
  if (!loaded) return <p className="p-3 text-sm text-gray-500">렌더러 불러오는 중…</p>;
  if (!slots) return <p className="p-3 text-sm text-red-600">없는 fixture: {fixture}</p>;
  const { build, Module } = loaded;

  return (
    <main data-testid="aplus-design-body" data-design={design} data-design-version={loaded.designVersion} data-probe={loaded.probe.ok ? 'ok' : 'mismatch'} className="space-y-3 p-3 text-xs">
      <div className="space-y-0.5">
        <p className="font-medium">
          {loaded.designVersion} · {loaded.status} · {fixture}
        </p>
        <p data-testid="aplus-design-probe" className={loaded.probe.ok ? 'text-gray-600' : 'text-red-600'}>
          판 적용 확인 {loaded.probe.ok ? '통과' : '실패 — 렌더러가 다른 판으로 이미 불러와졌다'} · {loaded.probe.detail}
        </p>
        <p data-testid="aplus-design-fonts" className="text-gray-600">
          개발용 글꼴 Pretendard {fonts} (서버 고정 글꼴 SHA 미확보 — 같은 글꼴이라고 보지 않는다)
        </p>
      </div>
      {loaded.probe.ok &&
        slots.map((slot) => {
          if (!slot.module) {
            return (
              <p key={slot.slot} className="text-gray-500">
                구성 자리 {slot.slot}: {slot.state === 'empty' ? '빈 자리' : `규격 오류 — ${slot.issues.join(' / ')}`}
              </p>
            );
          }
          const result = build(APLUS_SPEC, slot.module, undefined, { devVariants });
          return (
            <section key={slot.slot} data-testid={`aplus-design-slot-${slot.slot}`} data-template={slot.module.template} className="space-y-1">
              <p className="text-gray-600">
                구성 자리 {slot.slot} · {slot.module.template} {slot.module.layout}
                {slot.module.mirror ? ' · mirror' : ''}
              </p>
              {result.status === 'ok' ? (
                <>
                  {result.model.vcenterGroup && <VcenterStatus slot={slot.slot} plan={vcPlans[slot.slot]} />}
                  <div style={{ width: 970 * SCALE, height: 300 * SCALE }}>
                    <Module model={result.model} scale={SCALE} onVcenter={(plan) => setVcPlans((prev) => ({ ...prev, [slot.slot]: plan }))} />
                  </div>
                </>
              ) : (
                <p className="text-gray-500">
                  {result.status} — {result.reason}
                </p>
              )}
            </section>
          );
        })}
    </main>
  );
}
