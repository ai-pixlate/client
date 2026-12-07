'use client';

import { N5FitJudgementStatus } from '@/app/jobs/[jobId]/_components/n5/fit-judgement-status';
import { N5_FIT_DEV_SCENARIOS, n5FitView, runN5FitScenario } from '@/lib/n5/fit-judgement';

// 개발 확인용 — 우측 번역문 칸의 셀 상태 줄만 흉내 낸다(칸 너비·회색 편집 표면은 운영 패널과 비슷하게만). 제품 화면이 아니다.
export function N5FitJudgementSpike() {
  return (
    <main className="mx-auto max-w-[560px] space-y-6 p-6 text-sm">
      <h1 className="font-semibold">N5 자리 맞춤 판정 표시(개발 전용 · 운영 미연결)</h1>
      {N5_FIT_DEV_SCENARIOS.map((s) => {
        const states = runN5FitScenario(s.events);
        return (
          <section key={s.id} data-testid={`n5-fit-scenario-${s.id}`} className="space-y-2">
            <h2 className="text-xs font-medium text-gray-700">{s.title}</h2>
            {s.blockIds.map((id) => (
              <div key={id} className="rounded-[4px] bg-[#f5f5f5] p-3">
                <p className="mb-3 text-[14px] text-[#222]">블록 {id} 번역문(예시)</p>
                <N5FitJudgementStatus blockId={id} view={n5FitView(states.get(id))} />
              </div>
            ))}
          </section>
        );
      })}
    </main>
  );
}
