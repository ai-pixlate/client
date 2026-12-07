'use client';

import { useRef, type RefObject } from 'react';

import { useModalDialog } from '@/app/_components/use-modal-dialog';

// ─────────────────────────────────────────────────────────────────
// N1 확인 모달 ① — 판매 사이트를 고르지 않고 [다음]을 눌렀을 때(PRD v3.6.4 F-CH-12). 진행을 막지 않는다.
// 모달 ②(규격 사이트 ≠ 판매 사이트)는 PM 결정(11/30)으로 만들지 않는다.
//
// 12/3 최종 시안(N1 판매처 미선택): × · 경고 아이콘 20 · 제목 18 Medium · 설명 12 Light · 버튼 h30. 문구는 확정 문구(「판매 사이트」)라
// 시안(302)보다 길어 폭만 340 으로 둔다. 동작은 useModalDialog(배경 inert · focus trap · Escape=닫기 · 포커스 복귀) 그대로다.
//
// 「다음부터 보지 않기」는 두지 않는다(PM 12-02 #54 리뷰) — 판매 사이트를 고르지 않고 [다음]을 누를 때마다 뜬다. 브라우저에 아무것도 저장하지 않는다.
// [사이트 고르기] · × · Escape는 닫고 판매 사이트 칸으로 돌아간다.
// ─────────────────────────────────────────────────────────────────

const TITLE = '판매 사이트를 고르지 않았어요';
const DESCRIPTION = '사이트 규칙은 검사하지 않고 국가 기준으로만 검사합니다. 이대로 진행할까요?';

export function SalesSiteConfirmDialog({
  onPickSite,
  onProceed,
  returnFocusRef,
}: {
  /** 모달을 닫고 판매 사이트 칸으로 돌아간다. 안정된 참조로 넘긴다(useModalDialog onClose) */
  onPickSite: () => void;
  /** 기존 작업 생성·재진행 흐름을 실행한다 */
  onProceed: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalDialog(dialogRef, { onClose: onPickSite, returnFocusRef });

  return (
    <div data-testid="n1-sales-site-confirm-dim" className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(23,23,23,0.4)]">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="n1-sales-site-confirm-title"
        aria-describedby="n1-sales-site-confirm-description"
        tabIndex={-1}
        data-testid="n1-sales-site-confirm"
        className="relative flex w-[340px] max-w-[calc(100vw-32px)] flex-col items-center gap-4 rounded-[8px] border border-[#eaeaea] bg-white px-5 pt-[26px] pb-5 shadow-[0_8px_12px_rgba(0,0,0,0.08)] outline-none"
      >
        <button
          type="button"
          aria-label="닫기"
          onClick={onPickSite}
          data-testid="n1-sales-site-confirm-close"
          className="absolute top-2 right-2 flex size-4 items-center justify-center"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
            <path d="M1 1L9 9M9 1L1 9" stroke="#707070" strokeLinecap="round" />
          </svg>
        </button>
        <div className="flex w-full flex-col items-center gap-2 text-center leading-[normal]">
          <svg width="22" height="20" viewBox="0 0 22 20" fill="none" aria-hidden="true" className="mb-2">
            <path d="M11 1.5L20.5 18.5H1.5L11 1.5Z" stroke="#171717" strokeWidth="1.5" strokeLinejoin="round" />
            <path d="M11 7.5V12.5M11 15V15.5" stroke="#171717" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <h2 id="n1-sales-site-confirm-title" className="text-[18px] font-medium tracking-[-0.03em] text-[#171717]">
            {TITLE}
          </h2>
          <p
            id="n1-sales-site-confirm-description"
            className="text-[12px] leading-[normal] font-light tracking-[-0.04em] break-keep text-[#707070]"
          >
            {DESCRIPTION}
          </p>
        </div>

        <div className="flex w-full items-center gap-2">
          <button
            type="button"
            onClick={onPickSite}
            className="flex h-[30px] min-w-0 flex-1 items-center justify-center rounded-[4px] border border-[#eaeaea] bg-white"
          >
            <span className="text-[12px] leading-[normal] tracking-[-0.02em] whitespace-nowrap text-[#171717]">사이트 고르기</span>
          </button>
          <button
            type="button"
            onClick={onProceed}
            className="flex h-[30px] min-w-0 flex-1 items-center justify-center rounded-[4px] bg-[#171717]"
          >
            <span className="text-[12px] leading-[normal] tracking-[-0.02em] whitespace-nowrap text-white">이대로 진행</span>
          </button>
        </div>
      </div>
    </div>
  );
}
