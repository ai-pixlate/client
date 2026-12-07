/**
 * N5 저장 전 확인 항목(lib/n5/review-issues.ts) · 겹침 진단(lib/n5/overlap.ts) 자동 검증.
 *
 * 실행:  npm run verify:n5-review-issues
 */

import { buildN5ReviewIssues, formatN5ReviewIssueLocation, groupN5ReviewIssues } from '../lib/n5/review-issues.ts';
import { computeBlockOverlaps, getBoxIntersection } from '../lib/n5/overlap.ts';
import { buildAcknowledgedWarnings, toSignalBadges } from '../lib/n5/adapter.ts';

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

const sections = [
  { id: 1, sectionOrder: 1, bucket: 'include' },
  { id: 2, sectionOrder: 2, bucket: 'include' },
  { id: 3, sectionOrder: 3, bucket: 'exclude' },
];
const blocks = [
  { id: 10, sectionId: 1, translatedText: 'a', badges: [] },
  { id: 11, sectionId: 2, translatedText: 'b', badges: [{ code: 'prohibited_expression', reason: '금지' }, { code: 'mandatory_term_unapplied', reason: '용어' }] },
  { id: 12, sectionId: 2, translatedText: '', badges: [{ code: 'translation_failed', reason: 'x' }] },
  { id: 13, sectionId: 2, translatedText: '', badges: [] },
  { id: 14, sectionId: 3, translatedText: '', badges: [{ code: 'translation_failed' }, { code: 'prohibited_expression' }] },
];
const input = {
  sections,
  blocks,
  sectionStatusById: new Map([[1, { failedStages: ['render', 'inpaint'] }], [3, { failedStages: ['render'] }]]),
  blockTaskFailuresById: new Map([[10, { verifyFailed: true }], [14, { verifyFailed: true }]]),
  unsavedDraftBlockIds: new Set([10, 14]),
};
const issues = buildN5ReviewIssues(input);
const kinds = issues.map((i) => i.kind).sort().join();
check('확인 대상만 모은다', kinds === 'empty-translation,execution-failed,execution-failed,regulatory-warning,unsaved-translation,verification-failed', kinds);
check('제외 section은 세지 않는다', issues.every((i) => i.sectionId !== 3));
check('미적용 강제 용어는 세지 않는다', issues.filter((i) => i.blockId === 11).length === 1);
check('번역 실패 없이 빈 칸은 세지 않는다', issues.every((i) => i.blockId !== 13));
check('번역 실패여도 글이 있으면 세지 않는다', buildN5ReviewIssues({ ...input, blocks: [{ id: 12, sectionId: 2, translatedText: 'typed', badges: [{ code: 'translation_failed' }] }] }).filter((i) => i.kind === 'empty-translation').length === 0);
const groups = groupN5ReviewIssues(issues);
check('Figma 1657:10490 순서·제목으로 묶는다', groups.map((g) => g.title).join() === '규제 경고,검사 실패,번역문 비어 있음,실행 실패,저장되지 않은 번역문', groups.map((g) => g.title).join());
check('규제 경고만 Warning', groups.filter((g) => g.isWarning).map((g) => g.kind).join() === 'regulatory-warning');
const reg = issues.find((i) => i.kind === 'regulatory-warning');
check('위치 — block', formatN5ReviewIssueLocation(reg) === '섹션 2 -1', formatN5ReviewIssueLocation(reg));
const exec = issues.find((i) => i.kind === 'execution-failed');
check('위치 — section', formatN5ReviewIssueLocation(exec) === '섹션 1 렌더링');
check('항목 없으면 묶음도 없다', groupN5ReviewIssues([]).length === 0);

console.log('\noverlap');
const a = { x: 0, y: 0, width: 100, height: 50 };
const hit = getBoxIntersection(a, { x: 80, y: 20, width: 100, height: 100 });
check('겹친 영역', hit && hit.x === 80 && hit.y === 20 && hit.width === 20 && hit.height === 30, JSON.stringify(hit));
check('맞닿기만 하면 겹침이 아니다', getBoxIntersection(a, { x: 100, y: 0, width: 10, height: 10 }) === null);
const list = computeBlockOverlaps({ id: 1, bbox: a }, [{ id: 1, bbox: a }, { id: 2, bbox: { x: 90, y: 0, width: 10, height: 10 } }, { id: 3, bbox: null }, { id: 4, bbox: { x: 500, y: 0, width: 1, height: 1 } }]);
check('자기 자신·bbox 없음·떨어진 block은 뺀다', list.length === 1 && list[0].blockId === 2);

console.log('\n규제 판정 유형(regulationVerdict) — 칩은 유형별, 확인 항목은 블록 단위');
{
  const badges = toSignalBadges([
    { code: 'prohibited_expression', reason: '금지 사유', regulationVerdict: 'regulated' },
    { code: 'prohibited_expression', reason: '조건부 사유', regulationVerdict: 'conditional' },
  ]);
  check('같은 code 의 금지·조건부를 둘 다 남긴다', badges.length === 2 && badges[0].label === '금지 표현' && badges[1].label === '조건부 규제', JSON.stringify(badges.map((b) => b.label)));
  check('판정 유형 값을 칩 데이터에 싣는다', badges[0].regulationVerdict === 'regulated' && badges[1].regulationVerdict === 'conditional');
}
{
  const legacy = toSignalBadges([{ code: 'prohibited_expression', reason: '기존 응답' }]);
  check('구분값 없는 기존 응답 → 공통 「규제 경고」(사라지지 않음)', legacy.length === 1 && legacy[0].label === '규제 경고' && legacy[0].regulationVerdict === null);
  const nulled = toSignalBadges([{ code: 'prohibited_expression', regulationVerdict: null }]);
  check('regulationVerdict null → 공통 「규제 경고」', nulled[0].label === '규제 경고');
  const unknown = toSignalBadges([{ code: 'prohibited_expression', regulationVerdict: 'banned' }]);
  check('모르는 판정 유형 → 공통 「규제 경고」(추측하지 않음)', unknown[0].label === '규제 경고' && unknown[0].regulationVerdict === null);
  const byReason = toSignalBadges([{ code: 'prohibited_expression', reason: '조건부로만 허용되는 표현입니다' }]);
  check('reason 문자열로 유형을 추측하지 않는다', byReason[0].label === '규제 경고');
  const other = toSignalBadges([{ code: 'mandatory_term_unapplied', regulationVerdict: 'regulated' }]);
  check('다른 신호 코드는 기존 라벨 그대로', other[0].label === '필수 문구 누락' && other[0].regulationVerdict === null);
  const dup = toSignalBadges([
    { code: 'prohibited_expression', reason: '같은 사유', regulationVerdict: 'regulated' },
    { code: 'prohibited_expression', reason: '같은 사유', regulationVerdict: 'regulated' },
  ]);
  check('모든 값이 같은 신호는 한 번만', dup.length === 1);
}
{
  const regSections = [
    { id: 1, sectionOrder: 1, bucket: 'include' },
    { id: 2, sectionOrder: 2, bucket: 'exclude' },
  ];
  const regBlocks = [
    {
      id: 101,
      sectionId: 1,
      translatedText: 'x',
      badges: toSignalBadges([
        { code: 'prohibited_expression', reason: '금지 사유', regulationVerdict: 'regulated' },
        { code: 'prohibited_expression', reason: '조건부 사유', regulationVerdict: 'conditional' },
      ]),
    },
    { id: 102, sectionId: 1, translatedText: 'y', badges: toSignalBadges([{ code: 'prohibited_expression', reason: '조건부만', regulationVerdict: 'conditional' }]) },
    { id: 103, sectionId: 1, translatedText: 'z', badges: toSignalBadges([{ code: 'prohibited_expression', reason: '기존' }]) },
    { id: 201, sectionId: 2, translatedText: 'w', badges: toSignalBadges([{ code: 'prohibited_expression', regulationVerdict: 'regulated' }]) },
  ];
  const regIssues = buildN5ReviewIssues({
    sections: regSections,
    blocks: regBlocks,
    sectionStatusById: new Map(),
    blockTaskFailuresById: new Map(),
    unsavedDraftBlockIds: new Set(),
  }).filter((i) => i.kind === 'regulatory-warning');
  check('블록 단위 집계 — 한 블록 두 유형 1건 + 다른 블록 1건씩, 제외 섹션 제외 → 3건', regIssues.length === 3, `got ${regIssues.length}`);
  const first = regIssues.find((i) => i.blockId === 101);
  check('한 블록 항목에 두 유형 라벨을 함께 싣는다', first && first.regulationLabels.join(',') === '금지 표현,조건부 규제', JSON.stringify(first?.regulationLabels));
  check('두 사유를 모두 남긴다', first && first.message === '금지 사유 / 조건부 사유', first?.message);
  check('구분값 없는 블록은 「규제 경고」 라벨', regIssues.find((i) => i.blockId === 103)?.regulationLabels.join() === '규제 경고');
  check('제외 섹션 블록은 세지 않는다', !regIssues.some((i) => i.blockId === 201));
  const ack = buildAcknowledgedWarnings(regBlocks);
  check('acknowledgedWarnings 는 블록·코드 단위로 한 번(금지·조건부가 함께여도 1건)', ack.filter((w) => w.blockId === 101).length === 1, JSON.stringify(ack));
}

console.log('\n[겹침 확인 항목 — PM 12-01]');
{
  const overlapWithById = new Map([[11, [13]], [13, [11]], [14, [11]]]);
  const withOverlap = buildN5ReviewIssues({ ...input, overlapWithById }).filter((i) => i.kind === 'overlap');
  check('같은 겹침 관계(11 ↔ 13)는 한 번만 — 앞 블록에 싣는다', withOverlap.length === 1 && withOverlap[0].blockId === 11);
  check('상대 위치를 문구에 남긴다(섹션 2 -3)', withOverlap[0].message.includes('섹션 2 -3'));
  check('겹침 문구(PM 12-02) — 「겹친 채 결과물에 들어갑니다(겹친 곳: 섹션 2 -3).」', withOverlap[0].message === '겹친 채 결과물에 들어갑니다(겹친 곳: 섹션 2 -3).', withOverlap[0].message);
  check('제외 섹션 블록(14)과의 겹침은 세지 않는다', !withOverlap.some((i) => i.blockId === 14) && withOverlap.length === 1);
  check('겹침 묶음은 맨 뒤(확인창 구조 유지)', groupN5ReviewIssues(buildN5ReviewIssues({ ...input, overlapWithById })).at(-1).kind === 'overlap');
  check('겹침 정보가 없으면 항목도 없다', buildN5ReviewIssues(input).every((i) => i.kind !== 'overlap'));
}

console.log('\n[겹친 곳 표기 — PM 12-02 #54 리뷰 2번]');
{
  const ov = (overlapWithById, extra = {}) => buildN5ReviewIssues({ ...input, overlapWithById, ...extra }).filter((i) => i.kind === 'overlap');
  // 다른 섹션 상대(10 은 섹션 1, 11 은 섹션 2) — 이전에는 「섹션 2 -0」/「섹션 1 -0」이 나올 수 있었다
  const cross = ov(new Map([[11, [10]], [10, [11]]]));
  check('다른 섹션 상대는 세지 않는다(-0 표기 없음)', cross.length === 0, JSON.stringify(cross.map((i) => i.message)));
  check('자기 자신은 상대가 아니다', ov(new Map([[11, [11]]])).length === 0);
  check('블록 목록에 없는 상대는 세지 않는다', ov(new Map([[11, [999]]])).length === 0);
  // 화면 번호(blockOrderById)를 받으면 그 번호를 쓴다 — 번호가 없는 상대(화면에 없는 블록)는 세지 않는다
  const orders = new Map([[11, 1], [12, 2]]);
  const shown = ov(new Map([[11, [12, 13]]]), { blockOrderById: orders });
  check('화면 번호로 적는다 · 번호 없는 상대(13)는 빠진다', shown.length === 1 && shown[0].message.includes('섹션 2 -2'), JSON.stringify(shown.map((i) => i.message)));
  check('0 · 음수 · 정수 아닌 번호는 쓰지 않는다', ov(new Map([[11, [12]]]), { blockOrderById: new Map([[11, 1], [12, 0]]) }).length === 0 && ov(new Map([[11, [12]]]), { blockOrderById: new Map([[11, 1], [12, 1.5]]) }).length === 0);
  check('어떤 표기에도 「-0」이 없다', [...cross, ...shown].every((i) => !/-0\b/.test(i.message)));
  check('같은 관계 중복 방지 유지(A↔B 양쪽에 있어도 1건)', ov(new Map([[11, [12]], [12, [11]]]), { blockOrderById: orders }).length === 1);
  const unsaved = buildN5ReviewIssues(input).find((i) => i.kind === 'unsaved-translation');
  check('저장되지 않은 번역문 문구(PM 12-02) — 「이전에 저장된 문장으로 들어갑니다.」', unsaved?.message === '이전에 저장된 문장으로 들어갑니다.', unsaved?.message);
}

console.log(`\n결과: PASS ${pass} / FAIL ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
