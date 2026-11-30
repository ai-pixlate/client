/**
 * N6 첫 다운로드(완료 기록 POST · BE #160) 결과 판단과 취소 사유(cancelReason · BE 제안) 안내 — 순수 로직 자동 검증.
 *
 * lib/n6/first-download.ts · lib/n6/release-scope.ts · lib/api/job-status.ts 는 React 도 브라우저 API 도 쓰지 않아 Node 에서 그대로 불러온다.
 * 두 계약 모두 서버 미배포라 여기서는 판단 규칙과 켜는 조건만 본다.
 *
 * 실행:  npm run verify:n6-first-download
 */

import {
  N6_DOWNLOAD_LEGACY_ERROR,
  N6_FIRST_DOWNLOAD_NOTICE,
  N6_FIRST_DOWNLOAD_NOTICE_RECHECK_FAILED,
  artifactKeyOf,
  canReuseArtifact,
  mayHaveCompleted,
  n6DownloadErrorText,
  n6DownloadFailureOf,
  n6ExportButtonLabel,
  needsStatusRecheck,
} from '../lib/n6/first-download.ts';
import { N6_FIRST_DOWNLOAD_SERVER_RELEASED, isN6FirstDownloadEnabled } from '../lib/n6/release-scope.ts';
import { JOB_CANCELLED_NOTICE, cancelReasonOf, jobCancelledNotice } from '../lib/api/job-status.ts';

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

console.log('다운로드 실패 분류');
check('계정 전환 → session-changed(안내·재조회 없음)', n6DownloadFailureOf({ sessionChanged: true, status: 409 }) === 'session-changed');
check('404 → not-found', n6DownloadFailureOf({ sessionChanged: false, status: 404 }) === 'not-found');
check('409 → conflict', n6DownloadFailureOf({ sessionChanged: false, status: 409 }) === 'conflict');
check('500·503 → server(503 전용 분기 없음)', n6DownloadFailureOf({ sessionChanged: false, status: 500 }) === 'server' && n6DownloadFailureOf({ sessionChanged: false, status: 503 }) === 'server');
check('응답 없음 → unknown', n6DownloadFailureOf({ sessionChanged: false, status: null }) === 'unknown');
check('200 인데 주소 없음 → no-url', n6DownloadFailureOf({ sessionChanged: false, status: 200, missingUrl: true }) === 'no-url');

console.log('\n다시 누를 때 같은 artifactId 를 쓰는가');
check('응답 유실 → 다시 씀(서버가 실제 상태로 재판정)', canReuseArtifact('unknown'));
check('5xx → 다시 씀', canReuseArtifact('server'));
check('주소 없음 → 다시 씀', canReuseArtifact('no-url'));
check('404 → 새로 내보냄', !canReuseArtifact('not-found'));
check('409 → 새로 내보냄', !canReuseArtifact('conflict'));
check('묶음 키는 순서와 무관', artifactKeyOf(['csv', 'images']) === artifactKeyOf(['images', 'csv']));

console.log('\n실패 뒤 재조회 — 완료 여부를 추정하지 않고 서버 값을 다시 받는다');
check('세션 전환만 재조회 안 함', !needsStatusRecheck('session-changed') && ['not-found', 'conflict', 'server', 'unknown', 'no-url'].every(needsStatusRecheck));
check('완료됐을 수 있는 실패(유실·5xx·주소 없음)만 보관함도 다시 받음', mayHaveCompleted('unknown') && mayHaveCompleted('server') && mayHaveCompleted('no-url') && !mayHaveCompleted('conflict') && !mayHaveCompleted('not-found'));

console.log('\n안내 · 버튼 문구');
check('첫 다운로드 켜짐 → 단계별 안내', n6DownloadErrorText('unknown', true) === N6_FIRST_DOWNLOAD_NOTICE.unknown && n6DownloadErrorText('conflict', true) === N6_FIRST_DOWNLOAD_NOTICE.conflict);
check('꺼짐(기존 GET) → 기존 문구 그대로', n6DownloadErrorText('server', false) === N6_DOWNLOAD_LEGACY_ERROR && N6_DOWNLOAD_LEGACY_ERROR === '다운로드 링크를 가져오지 못했습니다.');
check('세션 전환 → 안내 없음', n6DownloadErrorText('session-changed', true) === null);
check('켜짐 → Figma 문구', n6ExportButtonLabel(true) === '저장하고 선택 항목 내보내기');
check('꺼짐 → 임시 문구', n6ExportButtonLabel(false) === '선택 항목 내보내기');

console.log('\n안내 — 「작업 상태를 다시 확인했습니다」는 재조회가 실제로 성공했을 때만');
for (const failure of ['conflict', 'unknown']) {
  check(`${failure} · 재조회 성공 → 다시 확인했습니다`, n6DownloadErrorText(failure, true, 'confirmed').includes('작업 상태를 다시 확인했습니다'));
  const failed = n6DownloadErrorText(failure, true, 'failed');
  check(`${failure} · 재조회 실패 → 「다시 확인했습니다」 없음 · 확인하지 못했다고 안내`, !failed.includes('다시 확인했습니다') && failed.includes('확인하지 못했습니다') && failed === N6_FIRST_DOWNLOAD_NOTICE_RECHECK_FAILED[failure]);
}
for (const failure of ['not-found', 'server', 'no-url']) {
  check(`${failure} · 재조회 결과와 무관하게 「다시 확인했습니다」를 쓰지 않음`, ['confirmed', 'failed', null].every((r) => !n6DownloadErrorText(failure, true, r).includes('다시 확인했습니다')));
}
check('계정 전환 → 안내 없음(재조회 없음)', n6DownloadErrorText('session-changed', true, 'failed') === null);
check('꺼짐(GET 흐름) → 기존 문구 그대로', n6DownloadErrorText('unknown', false, 'failed') === N6_DOWNLOAD_LEGACY_ERROR);

console.log('\n켜는 조건 — BE 3bb23ed 구현 확인으로 서버 지원 상수를 켰다(2026-11-30 공동 검증용) · 실제 API·Mock 모두 켜짐');
check('서버 지원 상수 true', N6_FIRST_DOWNLOAD_SERVER_RELEASED === true);
{
  const saved = process.env.NEXT_PUBLIC_API_MOCKING;
  delete process.env.NEXT_PUBLIC_API_MOCKING;
  check('실제 API 모드 → 켜짐', isN6FirstDownloadEnabled() === true);
  process.env.NEXT_PUBLIC_API_MOCKING = 'enabled';
  check('Mock 모드 → 브라우저 스위치 없이도 켜짐', isN6FirstDownloadEnabled() === true);
  if (saved === undefined) delete process.env.NEXT_PUBLIC_API_MOCKING;
  else process.env.NEXT_PUBLIC_API_MOCKING = saved;
}

console.log('\n취소 사유 — 실제 취소 응답에서만, 자동 취소만 별도 문구');
const cancelled = (extra) => ({ jobStatus: 'cancelled', userFacingStatus: 'cancelled', ...extra });
check('inactive_24h → PM 문구', jobCancelledNotice(cancelReasonOf(cancelled({ cancelReason: 'inactive_24h' }))) === '24시간 동안 움직임이 없어 작업이 취소되었습니다.');
check('user → 일반 안내', jobCancelledNotice(cancelReasonOf(cancelled({ cancelReason: 'user' }))) === JOB_CANCELLED_NOTICE.general);
check('unknown → 일반 안내', cancelReasonOf(cancelled({ cancelReason: 'unknown' })) === 'unknown' && jobCancelledNotice('unknown') === JOB_CANCELLED_NOTICE.general);
check('null·누락 → 사유 없음 · 일반 안내', cancelReasonOf(cancelled({ cancelReason: null })) === null && cancelReasonOf(cancelled({})) === null && jobCancelledNotice(null) === '취소된 작업입니다.');
check('모르는 값 → unknown', cancelReasonOf(cancelled({ cancelReason: 'admin' })) === 'unknown');
check('구 서버 archived 도 취소로 본다', cancelReasonOf({ status: 'archived', cancelReason: 'inactive_24h' }) === 'inactive_24h');
check('취소가 아닌 응답의 사유는 읽지 않는다', cancelReasonOf({ jobStatus: 'processing', cancelReason: 'inactive_24h' }) === null);
check('응답 없음(404·네트워크) → 사유 없음', cancelReasonOf(undefined, null) === null);
check('JOB-05 에 없고 JOB-03 에 있으면 JOB-03 값', cancelReasonOf(cancelled({}), { status: 'cancelled', cancelReason: 'inactive_24h' }) === 'inactive_24h');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
