/**
 * A+ 규격·개발용 fixture 의 고정 사본과 출처. 앱 코드가 JSON 을 읽는 곳은 여기 한 곳이다.
 *
 * 규격(spec.json)은 개발용 v1 이고 운영 API 계약이 아니다(파일 status · docs/ai/aplus.md 6장 · open-questions #92·#97·#100).
 * 값을 고치지 않는다. 새 버전을 받으면 파일을 바꾸고 아래 해시·커밋을 함께 바꾼다.
 */

import type { AplusSpec } from './spec.ts';
import specJson from './spec/aplus-spec-2026-11-24.3.json';
import gs01 from './fixtures/gs-01-aplus-plan.json';
import gs02 from './fixtures/gs-02-aplus-plan.json';
import gs03 from './fixtures/gs-03-aplus-plan.json';
import gs01Compress from './fixtures/gs-01-aplus-compress.json';
import gs02Compress from './fixtures/gs-02-aplus-compress.json';
import gs03Compress from './fixtures/gs-03-aplus-compress.json';
import dev1 from './fixtures/dev/dev-1.json';
import dev2 from './fixtures/dev/dev-2.json';
import dev3 from './fixtures/dev/dev-3.json';
import dev4 from './fixtures/dev/dev-4.json';
import devAnnotations3 from './fixtures/dev/review-annotations-dev-3.json';
import apiMock1 from './fixtures/mock/api-mock-1.json';
import apiMock2 from './fixtures/mock/api-mock-2.json';
import apiMock3 from './fixtures/mock/api-mock-3.json';

export const APLUS_SPEC_SOURCE = {
  version: 'aplus-spec@2026-11-24.3',
  repository: 'ai-pixlate/server',
  path: 'pipeline/data/aplus/spec.json',
  /** 파일을 마지막으로 바꾼 커밋(2026-11-24) */
  fileCommit: '0af186e8148984c2efb4ba854c53afb59667b7c3',
  /** 사본을 읽은 develop HEAD(2026-11-29, PR #169 병합) */
  readAt: 'e8b842ad73b1933158ead27a5c8ce9c6c22c6637',
  sha256: '7bc20776c082eceb0cb2bbfa8d779ab9f1412ab2cff7cd0dca549bbf97c84014',
  copiedOn: '2026-11-30',
} as const;

export const APLUS_SPEC = specJson as unknown as AplusSpec;

/**
 * AI 담당이 준 7칸 구성 결과(AplusPlan) 3개 — 개발용 fixture. 실제 크롭·누끼 파일은 없다.
 * 세 파일 합계: 모듈 17개 · 빈 자리 4개 · 템플릿 11종(1A·1B·2A·3A·3B·4A·4B·5B·6A·6B·7A).
 */
export const APLUS_DEV_FIXTURES = [
  { id: 'GS-01', raw: gs01 as unknown, sha256: '1d746f22cfcca36a4286b2cc0f5184691d77eb6c374bf06e93f38b8a2f205b70' },
  { id: 'GS-02', raw: gs02 as unknown, sha256: '9f6e090b504266970da1400a5f30b076d19f8315e8ed507135052194fdbba60b' },
  { id: 'GS-03', raw: gs03 as unknown, sha256: 'b7cc6de5e12cfa3161f93da01f64bbba1acc530c7ca638a5dce4b062e722d7f8' },
] as const;

/**
 * FE 개발용 fixture — AI 모델 출력이 아니다(문서 최상위 `_dev_fixture` 표시). AI 출력이 없는 2B·5A·7B 와
 * 실제 fixture 에 없는 배치 변형(2A single · 4B default·cards · 6A default·zigzag · 6B default·timeline · 5A chips 등)을
 * 규격 조건에 맞춰 손으로 만들었다. 문구·색·이미지 자리는 의미 없는 예시이며 실제 AI fixture 와 섞지 않는다.
 */
export const APLUS_FE_DEV_FIXTURES = [
  { id: 'DEV-1', raw: dev1 as unknown, cases: '2B default · 4B default(4) · 5A default(5) · 6A default · 7B default' },
  { id: 'DEV-2', raw: dev2 as unknown, cases: '2B zigzag+mirror · 4B cards(3) · 5A chips(9) · 6A zigzag(4) · 7B cards(2)' },
  { id: 'DEV-3', raw: dev3 as unknown, cases: '2A single · 6B default(3)' },
  { id: 'DEV-4', raw: dev4 as unknown, cases: '6B timeline(4)+mirror' },
] as const;

/** N5 A+ 모듈 검수 표시(오류·규제 칩 · 원문 · 근거) 검증용 FE 개발 데이터 — AI 판정·실제 원문이 아님. fixture 별로 하나 */
export const APLUS_FE_DEV_REVIEW_ANNOTATIONS: Record<string, unknown> = { 'DEV-3': devAnnotations3 };

/**
 * AI 담당이 준 2차 번역 압축 결과(AplusCompressResult) 3개 — 실제 AI 출력 fixture(2026-11-30 수신, 원본 0.파이널프로젝트/A+/).
 * plan fixture 는 그대로 두고 따로 보관한다. 렌더는 slots, fields 는 압축 기록·대조용이다(lib/aplus/compress.ts).
 * 세 상품 합계 압축 대상 9칸 · 문구가 바뀐 칸 8개(GS-02 7A headline 은 kept · declined).
 */
export const APLUS_COMPRESS_FIXTURES = [
  { id: 'GS-01', raw: gs01Compress as unknown, sha256: 'b2e9a5c66e3cca0710a1fb0c2979e942dc2a41bae20a3cb47da7b079b0e2660b' },
  { id: 'GS-02', raw: gs02Compress as unknown, sha256: '37bcef2b3eef93984a45847bd8713258d2e0d17b4ef634eb6cf13d7b8161130f' },
  { id: 'GS-03', raw: gs03Compress as unknown, sha256: 'd0dd94187e13c7c82cc9288f4f73e6903e8ec11ad95f27a32701f4c99b65b32b' },
] as const;

/**
 * A+ 공개 조회 응답 Mock — BE 11-30 통합 계약의 「제안 구조」(GET /v1/jobs/{jobId}/aplus · /blocks · 작업 응답 aplus 판)를 흉내 낸 FE 예시.
 * 실제 서버 응답·서버 ID·AI 판정·규제 검사 결과가 아니다(문서 최상위 `_mock`). 실제 /aplus 요청은 보내지 않는다.
 * aplus = 조회 응답 · blocks = /blocks 결과(합친 목록) · job.aplus = 작업 응답의 판 5개.
 */
export const APLUS_API_MOCKS = [
  { id: 'API-MOCK-1', raw: apiMock1 as unknown },
  { id: 'API-MOCK-2', raw: apiMock2 as unknown },
  { id: 'API-MOCK-3', raw: apiMock3 as unknown },
] as const;
