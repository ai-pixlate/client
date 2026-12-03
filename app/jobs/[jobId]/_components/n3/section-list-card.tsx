'use client';

import type { ApiSection, ApiSourceImage } from '@/lib/api/n3-schema';
import { formatN3SectionTitle, getN3SectionViewState } from '@/lib/n3/section-card-state';
import { filterN3VisibleVerdicts } from '@/lib/n3/verdict';
import { SectionCropThumbnail } from './section-crop-thumbnail';
import { VerdictBadge } from './verdict-card';

// ─────────────────────────────────────────────────────────────────
// N3 — 섹션 목록 카드 (Figma component set 1416:12943, variant 7종 — getN3CardVisual).
//
// - 12/3 최종 시안: 모든 카드 600×194(안쪽 20) · 버튼 테두리 · 상태 글자는 카드 오른쪽 위(12 #707070). 배지가 많으면 카드가 늘어난다
// - 배경: 흰색(번역 예정 · 번역 선택 · 되살린) / #f5f5f5(나머지). 판정 실패는 이미지·제목·상태 글자만 불투명도 50%(버튼·테두리는 그대로)
// - 선택: 1px #707070 테두리
//
// 문구와 내용은 서버 데이터가 정본이다(sectionOrder · bucket · exclusionReason · verdicts).
// Figma의 판정실패 버튼 샘플 「판정실패」는 쓰지 않고 PRD 버튼([그래도 번역하기])을 유지한다.
//
// 카드 클릭은 선택만, 버튼은 bucket 변경만 한다(버튼 click은 카드로 올리지 않는다).
// 판정 배지는 목록 카드에도 보인다(Figma 1759:11529 SECTION 03~06 — 상세 설명은 왼쪽 판정 상세가 맡는다).
// 배지는 목록 응답의 verdicts만 그린다. 채널 정책(channel_policy)은 강조 배지로 보이고, 계약 밖 값만 filterN3VisibleVerdicts로 거른다. 카드마다 상세 API를 부르지 않는다.
// 폭은 Figma 600을 상한으로 두고 노트북에서는 목록 폭에 맞춰 줄어든다.
// ─────────────────────────────────────────────────────────────────

/** Figma 썸네일 폭 96 — 긴 섹션은 위쪽만 보이게 자른다 */
const THUMB_WIDTH = 96;

/** 상태 칩(Figma Work Status) — 상세 제목 아래 */
export function N3StatusChip({ label, testId }: { label: string; testId?: string }) {
  return (
    <span
      data-testid={testId}
      className="flex h-7 w-fit shrink-0 items-center rounded-[6px] bg-[#f5f5f5] px-2.5 text-[12px] font-light tracking-[-0.04em] text-[#171717]"
    >
      {label}
    </span>
  );
}

export function SectionListCard({
  section,
  sourceImage,
  isSelected,
  isMutating,
  onSelect,
  onChangeBucket,
}: {
  section: ApiSection;
  sourceImage: ApiSourceImage | null;
  isSelected: boolean;
  isMutating: boolean;
  onSelect: () => void;
  onChangeBucket: () => void;
}) {
  const state = getN3SectionViewState(section, isSelected);
  const { variant } = state;
  const isWhite = variant === 'translation-pending' || variant === 'translation-selected' || variant === 'restored';
  const isJudgementFailed = state.isJudgeFailed;
  const title = formatN3SectionTitle(section.sectionOrder);
  const badges = filterN3VisibleVerdicts(section.verdicts);

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={isSelected}
      data-testid={`n3-section-card-${section.id}`}
      data-bucket={section.bucket}
      data-kind={state.kind}
      data-variant={variant}
      data-contract-inconsistent={state.isContractInconsistent || undefined}
      data-selected={isSelected}
      onClick={onSelect}
      onKeyDown={(e) => {
        // 안쪽 버튼에서 올라온 키 입력은 선택으로 바꾸지 않는다
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`flex shrink-0 cursor-pointer gap-5 rounded-[8px] border text-left transition-colors ${
        isWhite ? 'bg-white' : 'bg-[#f5f5f5]'
      } ${isSelected ? 'border-[#707070]' : 'border-[#eaeaea]'} mx-auto min-h-[194px] w-full max-w-[600px] p-5`}
    >
      {/* 카드 높이는 배지 줄 수로 정해진다 — 이미지는 그 높이를 채울 뿐 카드를 늘리지 않는다 */}
      <div
        data-testid={`n3-section-thumb-${section.id}`}
        className={`relative shrink-0 self-stretch overflow-hidden rounded-[4px] ${isJudgementFailed ? 'opacity-50' : ''}`}
        style={{ width: THUMB_WIDTH }}
      >
        <div className="absolute inset-0">
          <SectionCropThumbnail
            sourceImage={sourceImage}
            bbox={section.bbox}
            targetWidth={THUMB_WIDTH}
            alt={`섹션 ${section.sectionOrder ?? ''} 미리보기`}
          />
        </div>
      </div>

      <div className="relative flex min-w-0 flex-1 flex-col justify-between gap-7">
        <div className={`flex flex-col gap-4 ${isJudgementFailed ? 'opacity-50' : ''}`}>
          <div className="flex items-center justify-between gap-3 pr-[27px]">
            <p className="text-[18px] leading-[normal] font-medium tracking-[-0.03em] text-[#171717]">{title}</p>
            {state.chip && (
              <span data-testid={`n3-section-status-${section.id}`} className="shrink-0 text-[12px] leading-[normal] tracking-[-0.02em] text-[#707070]">
                {state.chip}
              </span>
            )}
          </div>
          {badges.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {badges.map((verdict, i) => (
                <VerdictBadge key={verdict.id ?? `${verdict.verdictType}-${i}`} type={verdict.verdictType!} />
              ))}
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            data-testid={`n3-section-action-${section.id}`}
            disabled={isMutating}
            onClick={(e) => {
              e.stopPropagation();
              onChangeBucket();
            }}
            className="flex h-[30px] min-w-[115px] items-center justify-center rounded-[4px] border border-[#eaeaea] bg-white px-3 text-[12px] tracking-[-0.02em] text-[#171717] transition-colors hover:bg-[#f5f5f5] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="px-2">{state.actionLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
