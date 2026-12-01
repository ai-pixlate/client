'use client';

import { useState } from 'react';

// 두 디자인 판을 나란히 보는 개발 화면. 판마다 iframe 이라 렌더러 모듈이 서로 섞이지 않는다.
// 화면 문구·배치는 개발 확인용이며 제품 디자인이 아니다.

const FIXTURES = ['GS-01', 'GS-02', 'GS-03', 'DEV-1', 'DEV-2', 'DEV-3', 'DEV-4', 'VCENTER'] as const;
const DESIGNS = [
  { key: 'active', label: '활성 판 aplus-design@2026-11-30.2' },
  { key: 'candidate', label: 'B안 후보 aplus-design@candidate-b (개발 전용 · 비활성)' },
] as const;

export function AplusDesignCompare({ fixture: initial, vcenter = false }: { fixture: string; vcenter?: boolean }) {
  const [fixture, setFixture] = useState(initial);
  return (
    <main className="flex h-screen flex-col gap-2 p-3 text-sm">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="font-semibold">A+ 디자인 판 비교(개발 전용)</h1>
        <label className="flex items-center gap-2 text-xs">
          fixture
          <select data-testid="aplus-design-fixture" value={fixture} onChange={(e) => setFixture(e.target.value)} className="rounded border border-gray-300 px-1 py-0.5">
            {FIXTURES.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-gray-500">
          글꼴은 개발용(jsdelivr Pretendard)이다 — 서버 고정 글꼴(SHA 미확보)과 다를 수 있다. 실제 누끼·상품 색이 없어 최종 디자인 품질 검증이 아니다.
        </p>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-2">
        {DESIGNS.map((d) => (
          <section key={d.key} className="flex min-h-0 flex-col gap-1">
            <h2 className="text-xs font-medium">{d.label}</h2>
            <iframe
              key={`${d.key}-${fixture}-${vcenter}`}
              data-testid={`aplus-design-frame-${d.key}`}
              title={d.label}
              src={`/spike/aplus-design?design=${d.key}&fixture=${encodeURIComponent(fixture)}${vcenter ? '&vcenter=1' : ''}`}
              className="min-h-0 flex-1 rounded border border-gray-300"
            />
          </section>
        ))}
      </div>
    </main>
  );
}
