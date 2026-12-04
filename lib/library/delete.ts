import { isApiMockingEnabled } from '../api/session.ts';

/**
 * M1 결과물 카드 삭제(PRD F-LST-04) — 브랜드 삭제와 다른 기능이다(브랜드 삭제는 이후).
 *
 * 서버 계약: BE aec69a1 openapi `libraryDelete`(FE 동의 12-03) — 본문 없음, 204 = 삭제(이미 지운 본인 카드 재요청도 204), 404 = 보관함 카드 아님.
 *   여러 장은 카드별 순차 요청 · 204 만 성공 · 끝나면 보관함 · 브랜드 목록 재조회(lib/queries/pixlate.ts useLibraryDeleteMutation).
 *   켜는 시점은 dev 실서버 확인 · PM 결정 뒤다(되살릴 수 없는 삭제).
 * - 실제 API 모드: LIBRARY_DELETE_SERVER_RELEASED(false) — [삭제]는 기존대로 비활성이다.
 * - Mock 모드: 검증용 sessionStorage 스위치('enabled')가 있을 때만 켠다. 실제 삭제 성공으로 보고하지 않는다.
 * 작업 취소(DELETE /jobs/{jobId})를 대신 쓰지 않고, 완료 작업 상태를 cancelled 로 바꾸지 않는다.
 * 여러 장은 카드마다 따로 요청하고 카드마다 결과를 본다 — 일괄 API · 부분 성공 응답 형식은 계약에 없다.
 */
export const LIBRARY_DELETE_SERVER_RELEASED = false;
export const LIBRARY_DELETE_MOCK_FLAG_KEY = 'pixlate:test:library-delete';

export function isLibraryDeleteEnabled(): boolean {
  if (isApiMockingEnabled() && typeof window !== 'undefined') {
    try {
      const forced = window.sessionStorage.getItem(LIBRARY_DELETE_MOCK_FLAG_KEY);
      if (forced === 'enabled') return true;
      if (forced === 'disabled') return false;
    } catch {
      // sessionStorage 를 못 읽으면 상수를 따른다
    }
  }
  return LIBRARY_DELETE_SERVER_RELEASED;
}

export interface LibraryDeleteResult {
  jobId: number;
  ok: boolean;
}

export interface LibraryDeleteOutcome {
  deleted: number[];
  failed: number[];
  /** 결과를 반영한 선택 — 지운 카드만 빼고, 실패한 카드는 그대로 선택해 둔다(다시 시도 대상) */
  selection: Set<number>;
}

/** 카드별 결과 → 선택 정리. 성공으로 확인된 카드만 지운 것으로 본다(응답이 없거나 실패면 남긴다) */
export function applyLibraryDeleteResults(selection: ReadonlySet<number>, results: readonly LibraryDeleteResult[]): LibraryDeleteOutcome {
  const deleted = results.filter((r) => r.ok).map((r) => r.jobId);
  const failed = results.filter((r) => !r.ok).map((r) => r.jobId);
  const next = new Set(selection);
  for (const id of deleted) next.delete(id);
  return { deleted, failed, selection: next };
}

/** 확인창 제목 — 지금 지울 카드 수 */
export function libraryDeleteTitle(count: number): string {
  return `선택한 카드 ${count}개를 삭제할까요?`;
}
