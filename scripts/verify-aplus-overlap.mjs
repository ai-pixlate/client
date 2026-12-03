/**
 * A+ 모듈 글 박스 겹침 판정(lib/aplus/overlap.ts)과 970×300 이동 범위(lib/aplus/review.ts) 검증 — PM 12-02.
 *
 * 실행: npm run verify:aplus-overlap
 */

import { readFileSync } from 'node:fs';

import { aplusVisualDiagnostics } from '../lib/aplus/diagnostics.ts';
import { buildAplusModule } from '../lib/aplus/layout.ts';
import { APLUS_TEXT_OVERLAP_MESSAGE, aplusConfirmStep, aplusOverlapIssues, aplusTextOverlaps } from '../lib/aplus/overlap.ts';
import { adaptAplusPlan } from '../lib/aplus/plan-adapter.ts';
import { APLUS_SLOT_BOUNDS, moveAplusSlot, resizeAplusSlot, startAplusLayoutAdjust } from '../lib/aplus/review.ts';
import { getAplusTemplate } from '../lib/aplus/spec.ts';
import { N5_OVERLAP_ISSUE_MESSAGE } from '../lib/n5/review-issues.ts';

let pass = 0;
let fail = 0;
function check(name, condition, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${name}  ${detail}`);
  }
}

const box = (x, y, w, h) => ({ x, y, w, h });
const mod = (moduleNumber, texts, excluded = false) => ({ moduleNumber, excluded, texts });
const t = (key, number, b) => ({ key, number, box: b });

console.log('\n[1] 같은 모듈 글 박스끼리 겹침');
{
  const m1 = mod(1, [t('m1/a', 1, box(10, 10, 200, 40)), t('m1/b', 2, box(150, 30, 200, 40)), t('m1/c', 3, box(500, 200, 100, 30))]);
  const o = aplusTextOverlaps([m1]);
  check('두 글 박스가 겹치면 서로 겹침으로 판정', JSON.stringify(o.get('m1/a')) === '["m1/b"]' && JSON.stringify(o.get('m1/b')) === '["m1/a"]');
  check('겹치지 않는 칸은 판정하지 않음(정상)', !o.has('m1/c'));
  const touching = aplusTextOverlaps([mod(1, [t('a', 1, box(0, 0, 100, 20)), t('b', 2, box(100, 0, 100, 20))])]);
  check('변이 맞닿기만 하면 겹침 아님', touching.size === 0);
  check('잰 상자가 없는 칸은 판정하지 않음', aplusTextOverlaps([mod(1, [t('a', 1, box(0, 0, 100, 20)), t('b', 2, null)])]).size === 0);
  check('칸 문구 「다른 글자와 겹칩니다」', APLUS_TEXT_OVERLAP_MESSAGE === '다른 글자와 겹칩니다');
}

console.log('\n[2] 다른 모듈 · 제외된 모듈은 비교하지 않음');
{
  // 렌더 좌표는 모듈마다 같은 970×300 이라 다른 모듈의 같은 자리 상자가 숫자로는 겹친다 — 그래도 비교하지 않는다
  const same = box(100, 100, 200, 50);
  const o = aplusTextOverlaps([mod(1, [t('m1/a', 1, same)]), mod(2, [t('m2/a', 1, same)])]);
  check('서로 다른 모듈의 같은 좌표 글 박스는 겹침 아님', o.size === 0);
  const excluded = mod(3, [t('m3/a', 1, box(0, 0, 100, 40)), t('m3/b', 2, box(50, 10, 100, 40))], true);
  check('제외된 모듈은 판정하지 않음', aplusTextOverlaps([excluded]).size === 0 && aplusOverlapIssues([excluded]).length === 0);
}

console.log('\n[3] 확정 확인창 — 원본 규격과 같은 「다른 요소와 겹침」 정책');
{
  const m = mod(2, [t('k1', 1, box(0, 0, 200, 40)), t('k2', 2, box(100, 20, 200, 40)), t('k3', 3, box(150, 30, 100, 40))]);
  const issues = aplusOverlapIssues([m]);
  check('겹침 관계(A↔B)는 앞 번호 칸에 한 번만', issues.length === 3 && issues.filter((i) => i.fieldKey === 'k1').length === 2 && issues.filter((i) => i.fieldKey === 'k3').length === 0, JSON.stringify(issues));
  check('항목 문구는 원본 규격 틀(N5_OVERLAP_ISSUE_MESSAGE) 그대로', issues[0].message === N5_OVERLAP_ISSUE_MESSAGE('Module2 -2') && issues[0].kind === 'overlap');
  check('겹침만 있으면 막지 않고 확인창을 거친다(confirm)', aplusConfirmStep(issues) === 'confirm');
  check('겹침이 없으면 바로 진행', aplusConfirmStep([]) === 'proceed');
}

console.log('\n[4] 970×300 안 이동 — regions 는 초기 배치일 뿐 이동 범위가 아니다');
{
  const read = (p) => readFileSync(new URL(p, import.meta.url)).toString('utf8');
  const spec = JSON.parse(read('../lib/aplus/spec/aplus-spec-2026-11-24.3.json'));
  const plan = adaptAplusPlan(JSON.parse(read('../lib/aplus/fixtures/gs-01-aplus-plan.json')), spec);
  const module2 = plan.slots.find((s) => s.slot === 2).module;
  const built = buildAplusModule(spec, module2, () => ({ kind: 'missing' }));
  if (built.status !== 'ok') throw new Error(built.reason);
  const model = built.model;
  // 규격 구역(초기 배치) 하나를 시작 상자로 쓴다 — 2A 「Headline - Main」(48,28,500,40)
  const region = getAplusTemplate(spec, module2.template).regions.find((r) => r.kind === 'text' && r.name.startsWith('Headline'));
  const st = { bbox: box(region.x, region.y, region.w, region.h), fontScale: 1 };
  const inside = (b, r) => b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h;
  // 캔버스 오른쪽 아래 — 원래 구역 밖이지만 970×300 안
  const moved = moveAplusSlot(st, { x: 400, y: 220 });
  check('regions 밖이지만 970×300 안이면 그대로 이동(구역으로 되돌리지 않음)', moved.bbox.x === 448 && moved.bbox.y === 248 && moved.bbox.w === 500, JSON.stringify(moved.bbox));
  check('이동한 상자는 원래 구역 밖 · 캔버스 안', !inside(moved.bbox, region) && inside(moved.bbox, { x: 0, y: 0, w: 970, h: 300 }));
  const far = moveAplusSlot(st, { x: 2000, y: 2000 });
  check(
    '캔버스 밖으로는 못 나감(970×300 경계에 멈춤 — 기존 방식)',
    far.bbox.x + far.bbox.w === APLUS_SLOT_BOUNDS.width && far.bbox.y + far.bbox.h === APLUS_SLOT_BOUNDS.height,
    JSON.stringify(far.bbox),
  );
  const wide = resizeAplusSlot(st, 'e', { x: 5000, y: 0 });
  check('폭 조정도 970 경계까지만', wide.bbox.x + wide.bbox.w === APLUS_SLOT_BOUNDS.width);

  // 이동한 글이 같은 모듈 다른 글과 겹치면 겹침, 모듈 경계 이탈 진단과는 따로 나온다
  const other = startAplusLayoutAdjust(model, 'items[0].title', null);
  const onto = moveAplusSlot(st, { x: other.bbox.x - st.bbox.x, y: other.bbox.y - st.bbox.y });
  const o = aplusTextOverlaps([mod(2, [t('a', 1, other.bbox), t('b', 2, onto.bbox)])]);
  check('같은 모듈 다른 글 위로 옮기면 겹침', o.get('b')?.[0] === 'a');
  const diags = aplusVisualDiagnostics(model, { 'text:items[0].title': box(800, 250, 300, 80) });
  check('모듈 경계 이탈은 module_boundary 로 따로(겹침과 구분)', diags.some((d) => d.code === 'module_boundary' && d.field === 'items[0].title'));
}

console.log(`\n결과: PASS ${pass} / FAIL ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
