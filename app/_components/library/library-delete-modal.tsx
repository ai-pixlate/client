'use client';

import { useRef, type RefObject } from 'react';

import { libraryDeleteTitle } from '@/lib/library/delete';

import { useModalDialog } from '../use-modal-dialog';

// M1 보관함 - 삭제 모달 (Figma 2085:41396, Modal 2085:42411)
//   Dim: viewport 전체 rgba(23,23,23,0.4) — 다운로드 모달과 같다
//   Modal: 360×193, white, border #EAEAEA(1 — Figma 안쪽 33/21 에 포함), radius 8, shadow 0 8 12 rgba(0,0,0,0.08), pt 32 / px 20 / pb 20 + 테두리, 세로 gap 24, viewport 중앙
//   Header(Frame 481 318×70): 제목 20 SemiBold −0.4(24) / 설명 14 Regular −0.14 두 줄(17), gap 12, 가운데 정렬
//   Footer(Frame 482): 취소(Secondary/LG) · 삭제(Danger — 흰 바탕 · #E5484D 테두리 · 글자) 153×45 둘, gap 12
//
// 설명 첫 줄은 Figma 「HTML, 이미지, csv가 삭제되며,」에서 HTML 을 뺐다 — HTML 은 이번 출시에서 만들지 않는다(PM 12-01). 실제 삭제 범위는 서버 계약이 정한다.
// 삭제 요청 중에는 두 버튼 · Escape 를 막는다(중복 조작 방지). 일부 실패는 이 창에 남아 실패한 카드만 다시 지울 수 있다(실패 안내는 Figma 에 없는 상태 — 최소 보완).

const SECONDARY_BUTTON =
  'flex h-[45px] min-w-0 flex-1 items-center justify-center rounded-[6px] border border-[#eaeaea] bg-white px-8 disabled:cursor-not-allowed disabled:opacity-40';
const DANGER_BUTTON =
  'flex h-[45px] min-w-0 flex-1 items-center justify-center rounded-[6px] border border-[#e5484d] bg-white px-8 disabled:cursor-not-allowed disabled:opacity-40';
const LABEL = 'px-3 text-[14px] leading-[17px] font-medium tracking-[-0.42px] whitespace-nowrap';

export function LibraryDeleteModal({
  count,
  pending,
  failedCount,
  onCancel,
  onConfirm,
  returnFocusRef,
  fallbackFocusRef,
}: {
  /** 지금 지울 카드 수(현재 검색 · 필터 결과 안의 선택) */
  count: number;
  pending: boolean;
  /** 직전 시도에서 지우지 못한 카드 수(0 이면 안내 없음) */
  failedCount: number;
  /** 안정된 참조로 넘긴다(useModalDialog onClose) */
  onCancel: () => void;
  onConfirm: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
  fallbackFocusRef: RefObject<HTMLElement | null>;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalDialog(dialogRef, { onClose: onCancel, returnFocusRef, fallbackFocusRef });

  return (
    <div data-testid="library-delete-dim" className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(23,23,23,0.4)]">
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="library-delete-title"
        aria-describedby="library-delete-description"
        aria-busy={pending || undefined}
        tabIndex={-1}
        data-testid="library-delete-modal"
        className="flex w-[360px] max-w-[calc(100vw-32px)] flex-col items-center gap-6 rounded-[8px] border border-[#eaeaea] bg-white px-5 pt-8 pb-5 shadow-[0_8px_12px_rgba(0,0,0,0.08)] outline-none"
      >
        <div className="flex w-full flex-col items-center gap-3 text-center leading-[normal]">
          <h2 id="library-delete-title" className="text-[20px] leading-[24px] font-semibold tracking-[-0.4px] text-[#171717]">
            {libraryDeleteTitle(count)}
          </h2>
          <div id="library-delete-description" className="text-[14px] leading-[17px] tracking-[-0.14px] break-keep text-[#707070]">
            <p>이미지, csv가 삭제되며,</p>
            <p>삭제된 카드는 되돌릴 수 없습니다.</p>
          </div>
          {failedCount > 0 && (
            <p role="alert" data-testid="library-delete-error" className="text-[12px] leading-[normal] text-[#e5484d]">
              {failedCount}개를 삭제하지 못했습니다. 다시 시도해 주세요.
            </p>
          )}
        </div>
        <div className="flex w-full items-center gap-3">
          <button type="button" onClick={onCancel} disabled={pending} data-testid="library-delete-cancel" className={SECONDARY_BUTTON}>
            <span className={`${LABEL} text-[#171717]`}>취소</span>
          </button>
          <button type="button" onClick={onConfirm} disabled={pending || count === 0} data-testid="library-delete-confirm" className={DANGER_BUTTON}>
            <span className={`${LABEL} text-[#e5484d]`}>{pending ? '삭제 중...' : '삭제'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
