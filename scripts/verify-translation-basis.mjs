/**
 * 최초 번역근거 파서(lib/n5/translation-basis.ts) · 규제 LLM 축 칩 데이터(lib/n5/adapter.ts toSignalBadges) 자동 검증.
 * 실행: node --experimental-strip-types scripts/verify-translation-basis.mjs
 */
import { isTranslationBasisEnabled, parseTranslationBasis, readTranslationBasis } from '../lib/n5/translation-basis.ts';
import { getSignalRows, isLlmUncheckable, toSignalBadges } from '../lib/n5/adapter.ts';

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${name} ${detail}`);
  }
};

console.log('[1] translationBasis 상태');
check('null → null(「—」)', parseTranslationBasis(null) === null);
check('undefined → null', parseTranslationBasis(undefined) === null);
check('알 수 없는 state → null', parseTranslationBasis({ state: 'pending', items: [] }) === null);
check('none', parseTranslationBasis({ state: 'none' })?.state === 'none');
check('not_applicable', parseTranslationBasis({ state: 'not_applicable', items: [] })?.state === 'not_applicable');

console.log('\n[2] items — 항목별 · 알 수 없는 kind 건너뜀');
const parsed = parseTranslationBasis({
  state: 'available',
  items: [
    { kind: 'dictionary_alternative', itemKey: 'd-1', sourceText: '즉시 효과', alternatives: ['visible results', ''], reason: '과장 표현', basisArticle: null, evidenceUrl: null },
    { kind: 'future_kind', foo: 1 },
    { kind: 'glossary_term', termKo: '선크림', termTarget: 'sunscreen', enforcement: 'enforced', exampleSentence: 'Apply sunscreen.' },
    { kind: 'glossary_term', termKo: '토너', termTarget: 'toner', enforcement: 'weird', exampleSentence: null },
    null,
  ],
});
check('available', parsed?.state === 'available');
check('알 수 없는 kind · null 은 건너뛴다(3개)', parsed?.items.length === 3, JSON.stringify(parsed?.items));
check('사전 대안 — 빈 대안 문자열은 버린다', JSON.stringify(parsed.items[0].alternatives) === '["visible results"]');
check('사전 대안 — 조문 · 주소 null 그대로', parsed.items[0].basisArticle === null && parsed.items[0].evidenceUrl === null);
check('용어 — enforcement enforced', parsed.items[1].enforcement === 'enforced');
check('용어 — 알 수 없는 enforcement 는 null', parsed.items[2].enforcement === null);
check('items 가 배열이 아니면 빈 목록', parseTranslationBasis({ state: 'available', items: 'x' })?.items.length === 0);
check('용어 — exampleSentence 는 읽지 않는다', !('exampleSentence' in parsed.items[1]));
const dup = { kind: 'glossary_term', termKo: '토너', termTarget: 'toner', enforcement: 'reference' };
const ordered = parseTranslationBasis({ state: 'available', items: [dup, { kind: 'dictionary_alternative', sourceText: 'a', alternatives: [] }, dup] });
check('서버 순서 유지 · 같은 항목도 합치지 않는다', ordered.items.map((i) => i.kind).join() === 'glossary_term,dictionary_alternative,glossary_term');
check('알 수 없는 kind 만 있으면 available · 0개(화면 「근거 없음」)', parseTranslationBasis({ state: 'available', items: [{ kind: 'x' }] })?.items.length === 0);

console.log('\n[2-1] BE 로컬 시험 응답(12-08 · dev 응답 아님) 모양');
const rg777 = {
  kind: 'dictionary_alternative',
  itemKey: 'RG-777',
  sourceText: '가짜완화',
  alternatives: ['the look of calm', 'calming look'],
  reason: '완화 표방 금지',
  basisArticle: '21 CFR 700.3 (시험값)',
  evidenceUrl: 'https://example.test/wl-777',
};
const be = parseTranslationBasis({ state: 'available', items: [rg777, { kind: 'glossary_term', termKo: '크림', termTarget: 'cream', enforcement: 'enforced' }] });
check('available — 사전 지시 → 강제 용어 순서 그대로', be?.state === 'available' && be.items.map((i) => i.kind).join() === 'dictionary_alternative,glossary_term');
check('사전 지시 — 필드 그대로', JSON.stringify(be.items[0]) === JSON.stringify(rg777), JSON.stringify(be.items[0]));
const ref = parseTranslationBasis({ state: 'available', items: [{ kind: 'glossary_term', termKo: 'Moisture', termTarget: 'moisture', enforcement: 'reference' }] });
check('참고 용어만 — available 1개', ref?.items.length === 1 && ref.items[0].enforcement === 'reference');
check('none + 빈 items', parseTranslationBasis({ state: 'none', items: [] })?.state === 'none');
check('not_applicable + 빈 items(none 으로 바꾸지 않음)', parseTranslationBasis({ state: 'not_applicable', items: [] })?.state === 'not_applicable');
check('옛 작업 — 확인된 사전 지시만(1개)', parseTranslationBasis({ state: 'available', items: [rg777] })?.items.length === 1);

console.log('\n[3] 규제 신호 — 규칙 사유와 LLM 판단 이유를 따로');
const both = toSignalBadges([
  { code: 'prohibited_expression', reason: '규칙 사유', basisArticle: '화장품법 제13조', evidenceUrl: null, regulationVerdict: 'regulated', judgment: 'risk', undeterminedReason: null, judgmentReason: 'LLM 이유', unverifiedConditions: [] },
]);
check('reason · judgmentReason 둘 다 남는다(덮어쓰지 않음)', both[0].reason === '규칙 사유' && both[0].judgmentReason === 'LLM 이유');
check('빈 unverifiedConditions → 빈 배열', both[0].unverifiedConditions.length === 0);
const cond = toSignalBadges([{ code: 'prohibited_expression', reason: null, regulationVerdict: 'conditional', judgment: 'undetermined', undeterminedReason: 'condition_unverifiable', judgmentReason: null, unverifiedConditions: ['A', 'B'] }]);
check('condition_unverifiable — 칩 남음 · 조건 순서 유지', getSignalRows(cond).length === 1 && cond[0].unverifiedConditions.join() === 'A,B' && !isLlmUncheckable(cond[0]));
for (const r of ['insufficient_evidence', 'insufficient_context']) {
  const only = toSignalBadges([{ code: 'prohibited_expression', reason: null, basisArticle: null, evidenceUrl: null, regulationVerdict: 'regulated', judgment: 'undetermined', undeterminedReason: r, judgmentReason: null, unverifiedConditions: [] }]);
  check(`${r}(LLM 축만) — 칩이 아니라 「검사하지 못했습니다」`, isLlmUncheckable(only[0]) && getSignalRows(only).length === 0);
}
const mixed = toSignalBadges([{ code: 'prohibited_expression', reason: '규칙 사유', regulationVerdict: 'regulated', judgment: 'undetermined', undeterminedReason: 'insufficient_context', unverifiedConditions: [] }]);
check('근거 부족이어도 규칙 사유가 있으면 칩은 남는다', getSignalRows(mixed).length === 1 && isLlmUncheckable(mixed[0]));
const ruleOnly = toSignalBadges(
  [
    { code: 'prohibited_expression', reason: '규칙 사유', regulationVerdict: 'regulated', judgment: 'risk', judgmentReason: 'LLM 이유', unverifiedConditions: ['A'] },
    { code: 'prohibited_expression', reason: null, basisArticle: null, evidenceUrl: null, regulationVerdict: 'regulated', judgment: 'risk', judgmentReason: 'LLM 만', unverifiedConditions: [] },
  ],
  { ruleOnly: true },
);
check('A+ 칸(ruleOnly) — LLM 축 비움 · LLM 만 있는 신호는 뺀다', ruleOnly.length === 1 && ruleOnly[0].judgmentReason === null && ruleOnly[0].unverifiedConditions.length === 0 && ruleOnly[0].judgment === null);
const legacy = toSignalBadges([{ code: 'prohibited_expression', reason: '기존 사유' }]);
check('LLM 필드 없는 기존 응답 — null · 빈 배열', legacy[0].judgment === null && legacy[0].judgmentReason === null && legacy[0].unverifiedConditions.length === 0);

console.log('\n[4] 실제 API 모드 연결(PM 12-08 — 1.2.0 포함) · 서버 반영 전 하위 호환');
delete process.env.NEXT_PUBLIC_API_MOCKING;
check('Mock 꺼짐(실제 API) → 연결 켜짐', isTranslationBasisEnabled() === true);
check('키 없음(undefined · 서버 반영 전) → null(「—」)', readTranslationBasis({}) === null);
check('서버 값 → 그대로 읽음', readTranslationBasis({ translationBasis: { state: 'none' } })?.state === 'none');

console.log(`\n결과: ${pass} PASS / ${fail} FAIL`);
if (fail > 0) process.exit(1);
