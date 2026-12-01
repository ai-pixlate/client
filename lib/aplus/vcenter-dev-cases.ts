/**
 * 4A·7A vcenter 개발용 사례 — AI 출력이 아니다(문구는 의미 없는 예시). /spike/aplus-typeset-measure?fixture=VCENTER ·
 * /spike/aplus-design?fixture=VCENTER 와 scripts/verify-aplus-vcenter.mjs 가 쓴다.
 * 제목 1줄 · 2줄 · 여러 줄, 일반 · mirror, 인증 마크 있음(묶음 제외 확인), 묶음 높이 252 초과(배치 실패 기록)를 본다.
 */

import type { AplusModuleValue } from './plan-adapter.ts';

const t = (text: string) => ({ text, originBlockKeys: [] as string[] });
const img = { sectionKey: 'dev', bbox: { x: 0, y: 0, w: 400, h: 400 }, fit: 'cover' as const, cutoutRequested: false };

function mod(template: '4A' | '7A', over: Partial<AplusModuleValue>): AplusModuleValue {
  return {
    template,
    layout: 'vcenter',
    mode: null,
    mirror: false,
    label: null,
    headline: null,
    subheadline: null,
    body: null,
    image: img,
    mark: null,
    items: [],
    ...over,
  };
}

const LONG_BODY = Array.from({ length: 14 }, (_, i) => `Line ${i + 1} of a deliberately long development story body that keeps going.`).join(' ');

export const APLUS_VCENTER_DEV_CASES: readonly { id: string; note: string; module: AplusModuleValue }[] = [
  { id: '4A-1line', note: '제목 1줄', module: mod('4A', { headline: t('Clinically Tested'), body: t('Dermatologist tested for sensitive skin.') }) },
  {
    id: '4A-2line',
    note: '제목 2줄',
    module: mod('4A', { headline: t('Improvement in Absorption'), body: t('Measured against the previous formula in a controlled test.') }),
  },
  {
    id: '4A-many',
    note: '제목 여러 줄(상자 2줄 권장 초과 — 줄이지 않는다)',
    module: mod('4A', {
      headline: t('Helps soothe and improve skin weakened by external irritation and repeated daily stress'),
      body: t('Short body.'),
    }),
  },
  { id: '4A-1line-mirror', note: '제목 1줄 · mirror', module: mod('4A', { mirror: true, headline: t('Clinically Tested'), body: t('Dermatologist tested for sensitive skin.') }) },
  {
    id: '4A-mark',
    note: '인증 마크 데이터 있음 — 묶음에 넣지 않는다',
    module: mod('4A', { mark: img, headline: t('Clinically Tested'), body: t('Dermatologist tested for sensitive skin.') }),
  },
  {
    id: '7A',
    note: '라벨 · 제목 · 본문',
    module: mod('7A', { label: t('OUR STORY'), headline: t('Good for all of us'), body: t('We started with one question and spent three years answering it with better ingredients.') }),
  },
  {
    id: '7A-mirror',
    note: '라벨 · 제목 · 본문 · mirror',
    module: mod('7A', { mirror: true, label: t('OUR STORY'), headline: t('Good for all of us'), body: t('We started with one question and spent three years answering it with better ingredients.') }),
  },
  { id: '7A-too-tall', note: '묶음 높이 252 초과 — 배치 실패로 기록', module: mod('7A', { label: t('OUR STORY'), headline: t('Good for all of us'), body: t(LONG_BODY) }) },
];
