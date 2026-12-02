/**
 * M1 보관함 다운로드 판단(lib/library/download.ts) 순수 검증 — 대상 · 산출물 가능 여부 · 링크 만료 · 실패 분류 · 안내.
 * 실행: npm run verify:library-download
 */

import {
  classifyLibraryDownloadFailure,
  isUsableLibraryDownloadLink,
  libraryDownloadFailureText,
  libraryDownloadTarget,
  libraryExportComponents,
  libraryOutputAvailability,
} from '../lib/library/download.ts';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ${detail}` : ''}`);
}
const j = (v) => JSON.stringify(v);

console.log('\n[대상 — 작업 하나만]');
check('0건 → none', libraryDownloadTarget([]).kind === 'none');
check('1건 → single', j(libraryDownloadTarget([9003])) === j({ kind: 'single', jobId: 9003 }));
check('중복 id 는 하나', j(libraryDownloadTarget([9003, 9003])) === j({ kind: 'single', jobId: 9003 }));
check('2건 → multiple(묶음 계약 없음)', j(libraryDownloadTarget([9001, 9003])) === j({ kind: 'multiple', count: 2 }));

console.log('\n[산출물 — 서버 응답 · 정책]');
const loaded = { kind: 'loaded', components: [{ type: 'images', isActive: true }, { type: 'csv', isActive: false }, { type: 'html', isActive: true }] };
check('images 활성 → available', libraryOutputAvailability('images', loaded) === 'available');
check('csv 비활성 → unavailable', libraryOutputAvailability('csv', loaded) === 'unavailable');
check('html 은 서버가 활성이어도 정책 비활성', libraryOutputAvailability('html', loaded) === 'policy-disabled');
check('psd 정책 비활성', libraryOutputAvailability('psd', loaded) === 'policy-disabled');
check('응답에 없는 구성요소 → unavailable(추정 안 함)', libraryOutputAvailability('csv', { kind: 'loaded', components: [] }) === 'unavailable');
check('조회 중 · 실패', libraryOutputAvailability('images', { kind: 'loading' }) === 'loading' && libraryOutputAvailability('images', { kind: 'failed' }) === 'failed');
const order = ['images', 'html', 'csv', 'psd'];
check('보낼 구성요소 = 고른 것 ∩ 받을 수 있는 것(표시 순서)', j(libraryExportComponents(order, new Set(['csv', 'images', 'html', 'psd']), loaded)) === j(['images']));
check('받을 수 있는 것을 안 골랐으면 빈 목록', j(libraryExportComponents(order, new Set(['html']), loaded)) === '[]');

console.log('\n[다운로드 링크]');
const now = Date.parse('2026-12-02T05:00:00Z');
check('url + 남은 만료 → 사용', isUsableLibraryDownloadLink({ url: '/x', expiresAt: '2026-12-02T05:05:00Z' }, now));
check('만료 지남 → 사용 안 함', !isUsableLibraryDownloadLink({ url: '/x', expiresAt: '2026-12-02T04:59:59Z' }, now));
check('url 없음 → 사용 안 함', !isUsableLibraryDownloadLink({ url: '', expiresAt: null }, now) && !isUsableLibraryDownloadLink(null, now));
check('expiresAt 없음 · 읽을 수 없음 → url 만으로 사용', isUsableLibraryDownloadLink({ url: '/x' }, now) && isUsableLibraryDownloadLink({ url: '/x', expiresAt: 'bad' }, now));

console.log('\n[실패 분류 · 안내]');
const body = (retryable) => ({ error: { code: 'X', message: 'x', retryable, traceId: 't' } });
check('연결 끊김 → network · 재시도', j(classifyLibraryDownloadFailure('export', {})) === j({ stage: 'export', kind: 'network', retryable: true }));
check('400 → unsupported · 재시도 없음', classifyLibraryDownloadFailure('export', { status: 400 }).kind === 'unsupported' && !classifyLibraryDownloadFailure('export', { status: 400 }).retryable);
check('export 404 → not-found · 재시도 없음', j(classifyLibraryDownloadFailure('export', { status: 404 })) === j({ stage: 'export', kind: 'not-found', retryable: false }));
check('download 404 → 링크 다시 받기 가능', classifyLibraryDownloadFailure('download', { status: 404 }).retryable === true);
check('409 → state(취소 등) · 재시도 없음', classifyLibraryDownloadFailure('export', { status: 409 }).kind === 'state');
check('500 + retryable false → 서버 값을 따름', classifyLibraryDownloadFailure('export', { status: 500, body: body(false) }).retryable === false);
check('503 · retryable 없음 → 5xx 는 재시도', classifyLibraryDownloadFailure('download', { status: 503 }).retryable === true);
check('만료 → expired · 재시도', j(classifyLibraryDownloadFailure('download', { expired: true })) === j({ stage: 'download', kind: 'expired', retryable: true }));
check('계정 변경 → 안내 없음', libraryDownloadFailureText(classifyLibraryDownloadFailure('export', { sessionChanged: true })) === null);
check('재시도 가능일 때만 「다시 시도」', libraryDownloadFailureText({ stage: 'export', kind: 'server', retryable: true }).includes('다시 시도') && !libraryDownloadFailureText({ stage: 'export', kind: 'server', retryable: false }).includes('다시 시도'));
check('성공처럼 보이는 문구 없음', ['network', 'server', 'not-found', 'state', 'unsupported', 'expired'].every((kind) => !/완료|성공/.test(libraryDownloadFailureText({ stage: 'download', kind, retryable: true }))));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
