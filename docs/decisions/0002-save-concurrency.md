# 0002. 편집 저장의 revision 충돌 복구, 재렌더 추적, 멱등성

## 문제

검수 화면에서 번역문을 고쳐 저장하면 서버는 그 섹션을 다시 렌더합니다(비동기 task). 이때 세 가지 문제가 생길 수 있습니다.

1. 다른 탭이나 다른 사람이 같은 글 상자를 먼저 고쳤을 때 덮어쓰기
2. 저장 전에 보낸 느린 조회 응답이 늦게 도착해 방금 저장한 값을 옛 값으로 되돌리기
3. 네트워크가 끊겨 저장이 됐는지 모르는 상태에서 다시 보내 같은 변경이 두 번 적용되기

## 결정

1. **revision 기반 낙관적 동시성**: PATCH 본문에 서버가 준 `revision` 을 함께 보냅니다. 서버가 `409 REVISION_CONFLICT` 를 주면 사용자 초안과 서버 최신값을 **둘 다 화면에 남기고**, 사용자가 [최신 값 불러오기]를 눌렀을 때만 초안을 버립니다.
2. **재렌더 추적**: 저장 응답의 `rerenderTaskId` 로 task 를 2초 간격으로 조회하고, 끝나면 글 상자 목록과 미리보기를 한 쌍으로 다시 받습니다. 값이 바뀌지 않은 저장은 진행 중인 추적을 덮지 않습니다.
3. **늦은 응답 차단**: 조회 요청마다 순번을 붙이고, 저장에 성공하면 그 시점을 경계로 표시합니다. 경계보다 먼저 시작한 조회 응답은 화면에 반영하지 않습니다. 로그인 세대가 바뀐 응답도 버립니다.
4. **멱등 저장**: 사용자 조작 한 번마다 새 `Idempotency-Key` 를 만듭니다. 결과를 모를 때는 **같은 키·같은 본문**으로 다시 보내 서버가 첫 응답을 재생하게 하고, 재확인까지 실패하면 저장 실패로 끝냅니다(다음 저장은 새 키).

## 구현 근거

| 내용 | 위치 |
| --- | --- |
| PATCH `{trans1, revision}`(+ 배치 저장 시 `layoutAdjust`) | `app/jobs/[jobId]/_components/n5/use-n5-edit-session.ts`, `lib/api/pixlate.ts` `patchN5Block` |
| 충돌 시 서버 최신값 추출(`error.details.current`) | `lib/n5/adapter.ts` `getRevisionConflictLatestBlock` |
| 충돌 안내·[최신 값 불러오기] | `app/jobs/[jobId]/_components/n5/n5-panel.tsx` |
| task 조회(2초, 끝나거나 취소되면 멈춤) | `lib/queries/pixlate.ts` `n5TaskStatusQueryOptions` |
| 재렌더 끝난 뒤 목록·미리보기 재조회 | `app/jobs/[jobId]/_components/n5/use-n5-preview-sync.ts` |
| 조회 순번·저장 경계 | `lib/queries/pixlate.ts` (`n5SnapshotSeq`, `markN5SnapshotBoundary`, `publishN5Snapshot`) |
| 키 생성(`randomUUID`, 없으면 `getRandomValues`) | `lib/api/idempotency.ts` |
| 결과 불명 시 같은 키 재전송(보관 기한 안, 같은 로그인 세대) | `lib/api/idempotent-patch.ts` `runSaveWithRecovery` |

같은 멱등 저장 방식을 글 상자, 섹션, A+ 칸, A+ 모듈 저장에 씁니다. 작업 생성(`POST /jobs`)은 생성이 성공하기 전 재시도에서 같은 키를 다시 씁니다(`app/jobs/new/page.tsx`).

## 검증 결과

- 순수 함수 검증: `scripts/verify-save-idempotency.mjs`(키 생성, 요청 기록 보존, 실패 분류, Mock 재생·중복, 응답 유실 뒤 재전송, 재확인 실패 정책), `scripts/verify-n5-preview-state.mjs`, `scripts/verify-n5-failed-drafts.mjs`.
- E2E(Mock):
  - `e2e/n5-stale-snapshot-race.spec.ts`: 저장 전에 시작한 조회가 화면을 덮지 않음
  - `e2e/save-contract-alignment.spec.ts`: 응답 유실 시 같은 키·같은 본문 재전송
  - `e2e/n5-translation-save-failure.spec.ts`: 결과 불명 → 같은 키로 재확인 → 실패 → 새 키로 다시 저장
  - `e2e/n5-viewport.spec.ts`: 충돌 시 초안과 서버값 동시 표시
  - `e2e/n5-confirm-save-barrier.spec.ts`: 배치 저장 충돌 시 확정 요청을 보내지 않음
  - `e2e/aplus-live.spec.ts`: A+ 저장 키, 실행 취소 때 새 키

## 한계

- 멱등 재전송은 Mock 과 순수 함수로 검증했습니다. 검증 스크립트 주석에 적힌 대로 실서버 동작 검증은 아닙니다.
- 작업 생성의 키 재사용을 직접 확인하는 테스트는 없습니다.
- 여러 탭 동시 편집은 충돌 감지·안내까지만 다루고, 자동 병합은 하지 않습니다.
