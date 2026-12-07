# M1 보관함 다운로드 · 카드 삭제 — 서버 통합 검증 메모 (2026-12-02)

FE 브랜치 `feature/server-contract-integration`(PR #54). BE 확인 기준: develop `bf0a90c`, dev `e49b04e`, `app/routers/finalize.py` · `app/routers/library.py`(읽기 전용 확인).

## 1. 다운로드(F-LST-06) — 운영 연결

| 항목 | FE 동작 | 근거 |
| --- | --- | --- |
| 대상 | 현재 검색 · 필터 결과 안에서 고른 카드 **1건**의 `jobId`(GET /library 응답). 2건 이상은 내려받지 않고 안내 | 여러 작업 묶음 다운로드 계약 없음 |
| 브랜드 범위 | 카드는 전체 보관함 범위에서만 만든다. 브랜드 보관함(`?brandId=`)은 브랜드별 조회 계약 전이라 0장 — 캐시에 남은 전체 목록을 대상으로 쓰지 않는다 | `library-view.tsx` |
| 산출물 | GET /jobs/{id}/deliverables 의 `components[].isActive` 가 true 인 images · csv 만. HTML(이후) · PSD(비활성)는 정책상 끈다. manifest 는 목록에 없다 | `lib/library/download.ts` |
| 요청 | POST /jobs/{id}/export {components} → GET /jobs/{id}/exports/{artifactId}/download | finalize.py: export 는 취소만 막음, GET 은 상태 불변 |
| 저장 상태 | 첫 다운로드 POST(완료 기록)를 쓰지 않는다 — `saved_at` · 완료 상태를 바꾸는 요청 없음 | finalize.py: POST download 는 review 일 때만 기록 |
| 링크 | 누를 때마다 새로 받고 저장하지 않는다. `url` 없음 · `expiresAt` 지남이면 쓰지 않는다. 파일 이름은 서버 `fileName` | |
| 오래된 결과 | 창을 닫으면(unmount) 다운로드를 시작하지 않는다. 계정이 바뀌면 요청이 끊기고 안내 없이 버린다 | React Query mutate 콜백 · authorized-request |
| 중복 | 묶음 · 행별 각각 진행 중 1회(ref + isPending) | |

### 알려진 한계 — 서버 통합 검증 항목

1. **부분 이미지 ZIP:** BE export 는 일부 이미지를 읽지 못해도 성공분만 묶는다(D9-3). 실패 정보가 FE 응답(ExportResponse)에 없어, FE 는 받은 ZIP 이 완전한 산출물인지 알 수 없다. FE 에서 추정하거나 완전하다고 표시하지 않는다.
2. **산출물 재생성:** 누를 때마다 새 export 를 만든다(기존 artifact 재사용 계약 없음).
3. **다운로드 무결성:** 파일 해시 · 크기 등 무결성 정보 계약이 없다.

→ BE 가 부분 실패 정보 · artifact 재사용 · 무결성 계약을 회신하면 반영한다. 실서버에서 실제 파일을 받아 보는 확인은 통합 QA 에서 한다(FE 는 Mock 으로만 검증).

## 2. 카드 삭제(F-LST-04) — 운영 미연결

- OpenAPI 3.5.10 에 `DELETE /library/{jobId}` 자리만 있고(「🔵12월 · 상세 계약 미확정」) BE 구현이 없다. `LIBRARY_DELETE_SERVER_RELEASED=false` — 실서버 [삭제] 비활성.
- Mock 스위치(`pixlate:test:library-delete`)로만 흐름을 본다: 카드마다 요청 · 성공만 목록에서 빠짐 · 실패는 선택 유지 · 작업 취소 API 미사용.
- BE 확인 필요: 응답 형식(204 여부), 여러 장 원자성 · 부분 실패 응답, 삭제 범위(산출물 파일 · 작업 행), 소유권 404.
