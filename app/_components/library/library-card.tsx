import Link from 'next/link';

import type { NewJobEntry } from '@/lib/brand/m2-adapter';
import type { LibraryCardViewModel } from '@/lib/library/adapter';
import { formatSavedDate, getCodeLabel, getSpecTypeLabel } from '@/lib/library/view';

import { CompactCheckbox, PlusGlyph16, SELECTED_BORDER_CLASS, UNSELECTED_BORDER_CLASS } from './library-controls';

// M1 보관함 카드 — Figma PM 4차 수정본 2111:48294 「card」(2111:48308).
//   frame: white, border #EAEAEA(선택 시 #FF6A38), radius 6, padding 12, 높이 264(Fixed), 세로 gap 12. 폭은 grid 칸을 채운다(1920에서 400).
//   머리(24): Checkbox/Compact 20 + gap 8 + 상품명 14 Medium −0.42
//   Slot(남은 높이 — 1920에서 374×176, placeholder #F5F5F5)
//   정보(14): 왼쪽 규격 · gap 12 · 저장일 + gap 4 + 완료(12 Light −0.48, #707070·#707070·#999) ↔ 오른쪽 국가(Regular −0.24) + gap 4 + 언어(Light −0.48) #171717
//
// 없는 값은 만들지 않고 그 자리를 비운다. 머리 오른쪽의 (+)(다른 버전 만들기)는 역할 미확정이라 그리지 않는다(PM 12-03).
// Figma 카드 component(21:246)는 「Property 1=defualt」 한 변형뿐이고, Checkbox/Compact(1063:5156)는 Unchecked·Checked·Disabled 세 상태다(hover 변형 없음).
// 그래서 hover 는 따로 꾸미지 않고, 선택 시 체크박스 Checked + 카드 보더 #FF6A38(M0 선택 변형과 같은 규칙)만 둔다.
// 카드 자체 클릭(F-LST-05)은 상세 route/계약이 없어 연결하지 않는다.

/** GET /library는 job(is_saved=true) 투영만 돌려준다 — 현재 계약에서 카드 = 완료 결과물. */
const COMPLETED_STATUS_LABEL = '완료';

export function LibraryCard({
  card,
  selected,
  countryNames,
  languageNames,
  onToggleSelect,
}: {
  card: LibraryCardViewModel;
  /** master code → 표시 이름. 없으면 code 그대로(getCodeLabel) */
  countryNames: ReadonlyMap<string, string>;
  languageNames: ReadonlyMap<string, string>;
  selected: boolean;
  onToggleSelect: () => void;
}) {
  const productName = card.productName ?? '';
  const spec = getSpecTypeLabel(card.specType);
  const savedDate = formatSavedDate(card.savedAt);
  const country = card.targetCountry ? getCodeLabel(card.targetCountry, countryNames) : null;
  const language = card.targetLanguage ? getCodeLabel(card.targetLanguage, languageNames) : null;

  return (
    <article
      data-testid={`library-card-${card.jobId}`}
      className={`flex h-[264px] w-full min-w-0 flex-col gap-3 rounded-[6px] border bg-white p-3 ${selected ? SELECTED_BORDER_CLASS : UNSELECTED_BORDER_CLASS}`}
    >
      <div className="flex h-6 w-full min-w-0 shrink-0 items-center gap-2 leading-[normal]">
        <CompactCheckbox
          id={`library-card-select-${card.jobId}`}
          checked={selected}
          onChange={onToggleSelect}
          label={`${productName} 선택`}
          testId={`library-card-select-${card.jobId}`}
        />
        {/* Figma 텍스트는 한 줄이다. 카드 폭을 넘는 상품명은 말줄임하고 title로 전문을 확인할 수 있게 한다. */}
        <p
          title={productName}
          data-testid={`library-card-title-${card.jobId}`}
          className="min-w-0 truncate text-[14px] font-medium tracking-[-0.42px] text-[#171717]"
        >
          {productName}
        </p>
      </div>

      <div data-testid={`library-card-slot-${card.jobId}`} className="relative min-h-0 w-full flex-1 overflow-hidden bg-[#f5f5f5]">
        {card.thumbnailUrl ? (
          // presigned URL(만료 5분)을 그대로 쓴다 — next/image 최적화 경유 시 서버가 원본을 다시
          // 요청하므로 일반 img로 직접 렌더한다. 결과물 비율을 지키도록 contain 으로 맞춘다.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={card.thumbnailUrl}
            alt={`${productName} 결과물`}
            data-testid={`library-card-thumbnail-${card.jobId}`}
            className="absolute inset-0 size-full object-contain"
          />
        ) : (
          <div data-testid={`library-card-thumbnail-placeholder-${card.jobId}`} className="absolute inset-0 bg-[#f5f5f5]" />
        )}
      </div>

      <div className="flex w-full min-w-0 shrink-0 items-center justify-between gap-2 text-[12px] leading-[normal] whitespace-nowrap">
        <div className="flex shrink-0 items-center gap-3 font-light tracking-[-0.48px]">
          {spec && (
            <span data-testid={`library-card-spec-${card.jobId}`} className="text-[#707070]">
              {spec}
            </span>
          )}
          <span className="flex items-center gap-1">
            {savedDate && (
              <span data-testid={`library-card-date-${card.jobId}`} className="text-[#707070]">
                {savedDate}
              </span>
            )}
            <span data-testid={`library-card-status-${card.jobId}`} className="text-[#999]">
              {COMPLETED_STATUS_LABEL}
            </span>
          </span>
        </div>
        {/* 좁은 카드에서 국가 · 언어 이름이 길면 이쪽만 말줄임한다 */}
        {(country || language) && (
          <p
            title={[country, language].filter(Boolean).join(' ')}
            data-testid={`library-card-locale-${card.jobId}`}
            className="min-w-0 truncate tracking-[-0.24px] text-[#171717]"
          >
            {country}
            {country && language && ' '}
            {/* 띄어쓰기 + 1.5 ≈ Figma gap 4 */}
            {language && <span className={`font-light tracking-[-0.48px] ${country ? 'ml-[1.5px]' : ''}`}>{language}</span>}
          </p>
        )}
      </div>
    </article>
  );
}

/**
 * F-LST-07 새 작업 카드 — 12/3 최종 시안(M1 네 장면 공통): 원형 50 + Plus · 「새 이미지 생성」(18 Medium) · 설명(14 Regular), 사이 12.
 * 별도 버튼 없이 카드 전체가 N1 진입 링크다(예전 「이미지 추가 생성하기」 · [이미지 생성] 버튼은 쓰지 않는다).
 *
 * 갈 곳은 GET /brands 로 정한다(resolveNewJobEntry — 0개 등록 · 1개 N1?brandId · 2개 이상은 링크 없음). 임의 brandId 를 만들지 않는다.
 * 목록을 받는 동안은 카드를 잠그고, 받지 못하면 brandId 없이 N1 으로 보내지 않고 안내만 한다.
 * 브랜드가 여러 개면 이 전체 보관함에는 브랜드 맥락이 없다 — 잘못 귀속하지 않도록 잠그고 이유를 보인다(새 작업은 브랜드별 M1 에서).
 */
const ADD_CARD_FRAME = 'flex h-[264px] w-full min-w-0 flex-col items-center justify-center rounded-[8px] border border-[#eaeaea] bg-white px-6 py-8';

export function LibraryAddCard({ entry }: { entry: NewJobEntry | 'loading' | 'error' }) {
  const href = typeof entry === 'object' ? entry.href : null;
  const needsBrand = typeof entry === 'object' && entry.kind === 'needs-brand-scope';
  const content = (
    <span className="flex w-full flex-col items-center justify-center gap-3 leading-[normal]">
      <span className={`flex size-[50px] items-center justify-center rounded-full border border-[#eaeaea] bg-white ${href ? '' : 'opacity-40'}`}>
        <PlusGlyph16 />
      </span>
      <span className={`text-[18px] font-medium tracking-[-0.54px] whitespace-nowrap text-[#171717] ${href ? '' : 'opacity-40'}`}>새 이미지 생성</span>
      {entry === 'error' ? (
        <span role="alert" data-testid="library-add-card-error" className="text-[12px] tracking-[-0.12px] text-red-500">
          브랜드 정보를 불러오지 못해 작업을 시작할 수 없습니다.
        </span>
      ) : needsBrand ? (
        <span id="library-add-card-scope" data-testid="library-add-card-scope" className="max-w-[300px] text-center text-[12px] tracking-[-0.12px] break-keep text-[#707070]">
          브랜드가 여러 개일 때는 브랜드별 보관함에서 작업을 시작할 수 있습니다(준비 중).
        </span>
      ) : (
        <span className="text-center text-[14px] tracking-[-0.14px] break-keep text-[#707070]">새로운 이미지를 등록하고 번역 작업을 시작하세요.</span>
      )}
    </span>
  );
  return (
    <div data-testid="library-add-card" className="w-full min-w-0">
      {href ? (
        <Link
          href={href}
          aria-label="새 이미지 생성"
          data-testid="library-add-card-link"
          data-entry={typeof entry === 'object' ? entry.kind : undefined}
          className={`${ADD_CARD_FRAME} hover:bg-[#fafafa] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff6a38]`}
        >
          {content}
        </Link>
      ) : (
        // 목록 조회 중·실패 · 브랜드 맥락 없음 — 같은 모습의 잠긴 카드
        <button
          type="button"
          disabled
          aria-busy={entry === 'loading' || undefined}
          aria-label="새 이미지 생성"
          aria-describedby={needsBrand ? 'library-add-card-scope' : undefined}
          data-testid="library-add-card-link"
          className={`${ADD_CARD_FRAME} cursor-not-allowed`}
        >
          {content}
        </button>
      )}
    </div>
  );
}
