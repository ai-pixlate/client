/**
 * M1 보관함 Adapter — GET /library 응답(LibraryCard[]) → 카드 ViewModel (F-LST-02).
 *
 *   OpenAPI DTO → Library Adapter(이 파일) → LibraryCardViewModel → React Component
 *
 * lib/n5/adapter.ts와 같은 패턴의 순수 변환 함수만 둔다 — React를 연결하지 않고
 * scripts/verify-library-adapter.mjs로 Node에서 바로 검증한다.
 *
 * 계약(v3.4.2 openapi.yaml, API-LIB-01): LibraryCard는 "job(is_saved=true) 투영 +
 * deliverable 썸네일(presigned)"이다. 즉
 *   - 카드 1장 = 저장된 job 1건. FE는 productName/국가/언어/규격으로 카드를 병합하거나
 *     중복 제거하지 않는다 — 국가·언어·규격이 다르면 서버가 이미 별도 job(=별도 카드)로 준다.
 *   - 목록에는 저장(완료)된 job만 온다. status/currentStep 필드가 없으므로 미완료 카드의
 *     "마지막 단계"는 이 계약으로 표시할 수 없다 — 여기서 지어내지 않는다.
 *   - 국가/언어/규격은 코드값 그대로 둔다. 표시 문구 매핑은 UI 단계(lib/library/view.ts
 *     getSpecTypeLabel, master 이름 조회)가 맡는다.
 */

import type { ApiLibraryCard } from '@/lib/api/n6-schema';

export interface LibraryCardViewModel {
  /** 카드 식별자. 목록 key와 이후 선택·삭제 등 카드 단위 동작의 기준이다. */
  jobId: number;
  /** 작업이 속한 브랜드 — 브랜드 구분은 이름이 아니라 이 값으로만 한다. 이전 서버 응답에는 없다(null) */
  brandId: number | null;
  productName: string | null;
  brandName: string | null;
  /** 코드값(예: 'US'). 표시 라벨 매핑은 UI 단계에서 결정한다. */
  targetCountry: string | null;
  /** 코드값(예: 'en'). */
  targetLanguage: string | null;
  /** 코드값('original' | 'site' | 'custom'). 스펙상 optional이라 없으면 null. 표시 이름은 getSpecTypeLabel. */
  specType: ApiLibraryCard['specType'] | null;
  /** presigned URL(만료 5분). 영구 식별자로 저장하지 않는다 — 필요하면 목록을 재조회한다. */
  thumbnailUrl: string | null;
  savedAt: string | null;
}

/**
 * jobId는 스펙상 required가 아니지만 카드 식별에 필수다. 비어 있으면 배열 index 등으로
 * 조용히 대체하지 않고 던진다(lib/n5/adapter.ts의 toBlockViewModel과 같은 이유).
 */
export function toLibraryCardViewModel(dto: ApiLibraryCard): LibraryCardViewModel {
  if (dto.jobId == null) throw new Error('Library Adapter: LibraryCard.jobId가 없습니다');

  return {
    jobId: dto.jobId,
    brandId: dto.brandId ?? null,
    productName: dto.productName ?? null,
    brandName: dto.brandName ?? null,
    targetCountry: dto.targetCountry ?? null,
    targetLanguage: dto.targetLanguage ?? null,
    specType: dto.specType ?? null,
    thumbnailUrl: dto.thumbnailUrl ?? null,
    savedAt: dto.savedAt ?? null,
  };
}

/**
 * 브랜드 조건으로 받은 목록이 정말 그 브랜드 것인지 확인한다. 브랜드 조건을 모르는 이전 서버는 파라미터를 무시하고 전체 목록을 주므로,
 * 다른 브랜드 카드나 brandId 없는 카드가 하나라도 있으면 실패로 다룬다(걸러서 일부만 보이거나 전체를 그 브랜드 결과물처럼 보이지 않는다).
 */
export function assertLibraryBrandScope(cards: ApiLibraryCard[], brandId: number | null): ApiLibraryCard[] {
  if (brandId != null && cards.some((card) => card.brandId !== brandId)) {
    throw new Error('Library Adapter: 요청한 브랜드가 아닌 카드가 응답에 있습니다');
  }
  return cards;
}

/** 서버 응답 순서를 그대로 유지한다 — 정렬·병합·중복 제거를 하지 않는다. */
export function toLibraryCardViewModels(cards: ApiLibraryCard[]): LibraryCardViewModel[] {
  return cards.map(toLibraryCardViewModel);
}
