// A+ B안 디자인 후보(lib/aplus/design/candidates/aplus-design-candidate-b.json) 렌더 검증 — 활성 판이 아니라서 렌더러를 불러오기 전에
// 메모리의 APLUS_DESIGN 만 후보로 바꿔(파일·활성 판은 그대로) 배치 결과를 본다. scripts/verify-aplus-renderer.mjs [27] 이 이 파일을 따로 실행한다.
// 실행: node --experimental-strip-types scripts/verify-aplus-design-candidate.mjs

import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

// 렌더러보다 먼저 디자인 원본을 불러와 내용만 후보로 바꾼다 — layout.ts 는 import 시점의 디자인 값을 쓴다
const source = await import('../lib/aplus/design-source.ts');
const ACTIVE_VERSION = source.APLUS_DESIGN.designVersion;
const candidate = JSON.parse(read('lib/aplus/design/candidates/aplus-design-candidate-b.json'));
for (const k of Object.keys(source.APLUS_DESIGN)) delete source.APLUS_DESIGN[k];
Object.assign(source.APLUS_DESIGN, candidate);
const { buildAplusModule, aplusTextElements } = await import('../lib/aplus/layout.ts');
const spec = JSON.parse(read('lib/aplus/spec/aplus-spec-2026-11-24.3.json'));

let pass = 0;
let fail = 0;
function check(label, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? ` — ${detail}` : ''}`);
}

const t = (text) => ({ text, originBlockKeys: [] });
const img = { sectionKey: 's', bbox: { x: 0, y: 0, w: 400, h: 400 }, fit: 'cover', cutoutRequested: false };
const mod = (template, layout, n = 0, over = {}) => ({
  template,
  layout,
  mode: null,
  mirror: false,
  label: t('L'),
  headline: t('Headline'),
  subheadline: t('Sub'),
  body: t('Body'),
  image: img,
  mark: img,
  items: Array.from({ length: n }, (_, i) => ({ title: t(`T${i}`), body: t(`B${i}`), image: img, color: template === '5A' ? '#888888' : null })),
  ...over,
});

console.log('\n[후보] 1B 글 얹기 상자 — AI 필드 없이 항상 · 사진 위 · 글 아래 · 글 칸 아님');
{
  check('후보를 메모리에만 주입(활성 판은 .2)', ACTIVE_VERSION === 'aplus-design@2026-11-30.2' && source.APLUS_DESIGN.designVersion === 'aplus-design@candidate-b');
  // AI 모듈 값에는 상자 사용 여부 필드가 없다(정상) — 그래도 그린다
  const value = mod('1B', 'default', 0, { label: null, subheadline: null, mark: null });
  check('모듈 값에 상자 관련 필드 없음', !Object.keys(value).some((k) => /overlay|panel/i.test(k)));
  const r = buildAplusModule(spec, value);
  check('1B 배치 성공', r.status === 'ok', r.reason);
  const els = r.model.elements;
  const panels = els.filter((e) => e.kind === 'panel');
  check('상자 하나 · 좌표 56,70,420,140(실측표·규격 regions 일치)', panels.length === 1 && JSON.stringify(panels[0].box) === JSON.stringify({ x: 56, y: 70, w: 420, h: 140 }), JSON.stringify(panels[0]?.box));
  check('모서리 6 · 배경 = 테마 bg 84%(시제품 base.css .panel)', panels[0].radius === 6 && panels[0].background === `color-mix(in srgb, ${candidate.theme.bg} 84%, transparent)`, panels[0].background);
  const idx = (id) => els.findIndex((e) => e.id === id);
  check('그리는 순서 사진 → 상자 → 제목·본문(사진 위 · 글 아래)', idx('image:image') < idx('panel') && idx('panel') < idx('text:headline') && idx('panel') < idx('text:body'), els.map((e) => e.id).join(','));
  const textFields = aplusTextElements(r.model).map((e) => e.field);
  check('글 칸·검사 대상은 제목·본문뿐(상자는 글 칸 아님 · 편집·글자 수·규제 검사 대상 아님)', JSON.stringify(textFields) === '["headline","body"]' && !els.some((e) => e.kind === 'text' && /panel|overlay/i.test(e.field)));
  // 글이 없어도 상자는 고정 디자인 요소로 남는다(데이터 조건 없음)
  const noBody = buildAplusModule(spec, mod('1B', 'default', 0, { label: null, subheadline: null, mark: null, body: null }));
  check('본문이 없어도 상자는 그대로(데이터 조건 없음)', noBody.status === 'ok' && noBody.model.elements.filter((e) => e.kind === 'panel').length === 1);
  // mirror — 반전 규칙은 바꾸지 않는다(1B 는 기존 규칙대로 좌표를 그대로 뒤집음 · 제목·본문과 같은 규칙)
  const m = buildAplusModule(spec, { ...value, mirror: true });
  const mp = m.model.elements.find((e) => e.kind === 'panel');
  const mh = m.model.elements.find((e) => e.id === 'text:headline');
  check('mirror 는 기존 1B 규칙 그대로(상자·제목이 같은 방식으로 이동)', mp.box.x === 970 - 56 - 420 && mh.box.x === 970 - 80 - 372, `${mp.box.x} / ${mh.box.x}`);
}

console.log('\n[후보] 다른 템플릿에는 상자가 없다');
{
  const cases = [];
  for (const [template, layouts, counts] of [
    ['1A', ['default', 'center'], [0]],
    ['2A', ['default'], [2, 3, 4]],
    ['2B', ['default', 'zigzag'], [3]],
    ['3A', ['default', 'center'], [0]],
    ['3B', ['default'], [3]],
    ['4A', ['default', 'center'], [0]],
    ['4B', ['default', 'cards'], [3]],
    ['5A', ['default', 'chips'], [6]],
    ['5B', ['default', 'cards'], [3]],
    ['6A', ['default', 'zigzag', 'timeline'], [3]],
    ['6B', ['default', 'timeline', 'prose'], [3]],
    ['7A', ['default', 'center'], [0]],
    ['7B', ['default', 'cards'], [3]],
  ]) {
    for (const layout of layouts) for (const n of counts) for (const mirror of [false, true]) {
      const items = layout === 'prose' ? 0 : n;
      const r = buildAplusModule(spec, mod(template, layout, items, { mirror }));
      cases.push({ key: `${template} ${layout} ${items} ${mirror}`, r });
    }
  }
  const built = cases.filter((c) => c.r.status === 'ok');
  const withPanel = built.filter((c) => c.r.model.elements.some((e) => e.kind === 'panel'));
  check(`1B 밖 ${built.length}개 배치 — 상자 0개`, built.length > 40 && withPanel.length === 0, withPanel.map((c) => c.key).join(' / '));
}

console.log(`\n결과: PASS ${pass} / FAIL ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
