// H0 최근 작업 — GET /jobs(BE aec69a1 jobList) 응답 → 화면 행 순수 검증.
import { RECENT_JOBS_SERVER_RELEASED } from '../lib/home/recent-jobs-release.ts';
import {
  RECENT_JOB_STATUS_LABEL,
  RecentJobsFormatError,
  parseRecentJobsResponse,
  recentJobBrandName,
  recentJobStatusLabel,
  toHomeRecentRowsFromJobs,
} from '../lib/home/recent-jobs.ts';
import { HOME_RECENT_LIMIT } from '../lib/home/view.ts';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${detail}`}`);
}

const job = (jobId, over = {}) => ({
  jobId,
  brandId: 1,
  brandNameKo: '아누아',
  brandNameEn: 'ANUA',
  productName: `상품 ${jobId}`,
  targetCountry: 'US',
  targetLanguage: 'en',
  userFacingStatus: 'done',
  lastChangedAt: '2026-11-17T05:20:00Z',
  ...over,
});
const throwsFormat = (body) => {
  try {
    parseRecentJobsResponse(body);
    return false;
  } catch (error) {
    return error instanceof RecentJobsFormatError;
  }
};

console.log('[1] 릴리스 범위');
check('운영 상수 false(dev 확인 · 활성화 결정 전)', RECENT_JOBS_SERVER_RELEASED === false);

console.log('\n[2] 응답 형식 — 0건과 구형 stub 을 구분');
check('{ items: [] } → 0건', parseRecentJobsResponse({ items: [] }).length === 0);
check('items 없음(구형 stub) → 형식 오류', throwsFormat({ message: 'stub' }) && throwsFormat({}) && throwsFormat(null) && throwsFormat([]));
check('필수 필드 누락 · 형이 다르면 형식 오류', throwsFormat({ items: [job(1, { lastChangedAt: undefined })] }) && throwsFormat({ items: [job(1, { jobId: '1' })] }));
check('nullable 필드 null 허용', parseRecentJobsResponse({ items: [job(1, { productName: null, targetCountry: null, targetLanguage: null })] }).length === 1);

console.log('\n[3] 상태 10종 — PRD v3.6.7 05_상태_정책');
const expected = {
  draft: '생성됨', analyzing: '분석 중', section_review: '섹션 확인', translating: '번역 중', reviewing: '검수',
  rendering: '최종 렌더 중', awaiting_save: '저장 대기', done: '완료', failed: '오류', cancelled: '취소',
};
for (const [status, label] of Object.entries(expected)) check(`${status} → ${label}`, recentJobStatusLabel(status) === label);
check('구 서버 archived → 취소', RECENT_JOB_STATUS_LABEL.archived === '취소');
check('모르는 값은 짐작하지 않고 「—」', recentJobStatusLabel('processing') === '—' && recentJobStatusLabel('') === '—');

console.log('\n[4] 행 — 서버 순서 · 최대 4건 · 매핑');
{
  const jobs = [job(5, { lastChangedAt: '2026-11-01T00:00:00Z' }), job(9, { lastChangedAt: '2026-11-30T00:00:00Z' }), job(2), job(7), job(1)];
  const rows = toHomeRecentRowsFromJobs(jobs);
  check(`최대 ${HOME_RECENT_LIMIT}건`, rows.length === HOME_RECENT_LIMIT);
  check('서버 순서 그대로(재정렬 없음)', rows.map((r) => r.jobId).join() === '5,9,2,7', rows.map((r) => r.jobId).join());
  const row = toHomeRecentRowsFromJobs([job(3, { userFacingStatus: 'awaiting_save', targetCountry: 'JP', targetLanguage: 'ja' })])[0];
  check('국가 · 언어 코드는 그대로(이름은 화면이 master 로)', row.targetCountry === 'JP' && row.targetLanguage === 'ja');
  check('상태 라벨', row.statusLabel === '저장 대기');
  const d = new Date(2026, 10, 17, 14, 20);
  check('날짜 「YYYY.MM.DD  HH:mm」', toHomeRecentRowsFromJobs([job(4, { lastChangedAt: d.toISOString() })])[0].changedAt === '2026.11.17  14:20');
  check('상품명 null → 빈 문자열', toHomeRecentRowsFromJobs([job(6, { productName: null })])[0].productName === '');
  check('0건 → 빈 배열', toHomeRecentRowsFromJobs([]).length === 0);
}

console.log('\n[5] 브랜드명 — 한글명, 비어 있으면 영문명');
check('한글명', recentJobBrandName(job(1)) === '아누아');
check('한글명 공백 → 영문명', recentJobBrandName(job(1, { brandNameKo: '  ' })) === 'ANUA');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
