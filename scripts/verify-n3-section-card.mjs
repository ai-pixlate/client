/**
 * N3 섹션 카드 상태(lib/n3/section-card-state.ts) 검증.
 *
 * mock의 PATCH는 exclusionReason을 비우므로 직접 제외·직접 되살림은 E2E로 만들 수 없다 —
 * 계약 enum 값으로 상태 규칙만 여기서 본다.
 *
 * 실행:  node --experimental-strip-types scripts/verify-n3-section-card.mjs
 */

import { formatN3SectionTitle, getN3SectionCardState, getN3SectionViewState } from '../lib/n3/section-card-state.ts';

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

const cases = [
  ['포함', { bucket: 'include', exclusionReason: null }, 'include', '번역 예정', '제외하기', 'exclude'],
  ['직접 되살림', { bucket: 'include', exclusionReason: 'restored_by_user' }, 'restored', '직접 되살림', '제외하기', 'exclude'],
  ['자동 제외(규제)', { bucket: 'exclude', exclusionReason: 'auto_regulatory' }, 'autoExcluded', null, '그래도 번역하기', 'include'],
  ['자동 제외(채널)', { bucket: 'exclude', exclusionReason: 'auto_channel' }, 'autoExcluded', null, '그래도 번역하기', 'include'],
  ['자동 제외(현지)', { bucket: 'exclude', exclusionReason: 'auto_local' }, 'autoExcluded', null, '그래도 번역하기', 'include'],
  ['판정 실패 제외(현지)', { bucket: 'exclude', exclusionReason: 'auto_local_failed' }, 'autoExcluded', '판정 실패', '그래도 번역하기', 'include'],
  // PRD v3.6.4 F-SEC-06 · 공개 OpenAPI 3.5.10 enum 밖 — 서버가 줄 때 현지와 같은 「판정 실패」로 보인다
  ['판정 실패 제외(채널 정책)', { bucket: 'exclude', exclusionReason: 'auto_channel_failed' }, 'autoExcluded', '판정 실패', '그래도 번역하기', 'include'],
  ['직접 제외', { bucket: 'exclude', exclusionReason: 'user_manual' }, 'manualExcluded', '직접 제외', '번역하기', 'include'],
  ['제외 + 사유 없음(단정하지 않음)', { bucket: 'exclude', exclusionReason: null }, 'excluded', null, '번역하기', 'include'],
];

console.log('\n[1] bucket + exclusionReason → 카드 상태');
for (const [label, section, kind, chip, actionLabel, targetBucket] of cases) {
  const s = getN3SectionCardState(section);
  check(
    label,
    s.kind === kind && s.chip === chip && s.actionLabel === actionLabel && s.targetBucket === targetBucket,
    JSON.stringify(s),
  );
}

console.log('\n[1-1] 판정 실패는 「판정 없음」이 아니다 — 현지·채널 정책 모두');
for (const reason of ['auto_local_failed', 'auto_channel_failed']) {
  const v = getN3SectionViewState({ bucket: 'exclude', exclusionReason: reason }, false, 0);
  check(`${reason}: 판정실패 카드 · isJudgeFailed · 판정 없음 아님 · 계약 불일치 아님`, v.variant === 'judgement-failed' && v.isJudgeFailed && !v.isNoVerdict && !v.isContractInconsistent, JSON.stringify(v));
}
const channel = getN3SectionViewState({ bucket: 'exclude', exclusionReason: 'auto_channel' }, false, 1);
check('auto_channel: 기존 자동 제외(제외 판정 카드) 그대로', channel.variant === 'exclusion-verdict' && !channel.isJudgeFailed, JSON.stringify(channel));

console.log('\n[2] 제목 형식');
check('1 → SECTION 01', formatN3SectionTitle(1) === 'SECTION 01');
check('12 → SECTION 12', formatN3SectionTitle(12) === 'SECTION 12');

console.log(`\n결과: PASS ${pass} / FAIL ${fail}`);
if (fail > 0) process.exit(1);
