'use client';

import { useRef, useState, type RefObject } from 'react';

import { useModalDialog } from '@/app/_components/use-modal-dialog';

// ─────────────────────────────────────────────────────────────────
// N1 확인 모달 ① — 판매 사이트를 고르지 않고 [다음]을 눌렀을 때(PRD v3.6.4 F-CH-12). 진행을 막지 않는다.
// 모달 ②(규격 사이트 ≠ 판매 사이트)는 PM 결정(11/30)으로 만들지 않는다.
//
// 전용 Figma 프레임이 없어 작업 나가기 확인창(s0-exit-dialog.tsx — M1 다운로드 모달 Figma 1056:9744 값)의
// dim · 모달 · 제목/설명 · footer 버튼과 동작(useModalDialog: 배경 inert · focus trap · Escape=닫기 · 포커스 복귀)을 그대로 쓴다.
// 체크박스는 N1 책임 동의 체크(Figma Checkbox / Compact 1063:5156)와 같은 모양이다.
//
// 「다음부터 보지 않기」는 체크만으로 저장하지 않는다 — [이대로 진행]으로 진행을 확정할 때 onProceed(true)로 넘긴다.
// [사이트 고르기] · Escape는 저장 없이 닫는다.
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
  /** 기존 작업 생성·재진행 흐름을 실행한다. skipNextTime은 「다음부터 보지 않기」 체크 여부 */
  onProceed: (skipNextTime: boolean) => void;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [skipNextTime, setSkipNextTime] = useState(false);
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
        className="flex w-[420px] max-w-[calc(100vw-32px)] flex-col items-center gap-8 rounded-[8px] border border-[#eaeaea] bg-white px-5 pt-8 pb-5 shadow-[0_8px_12px_rgba(0,0,0,0.08)] outline-none"
      >
        <div className="flex w-full flex-col items-center gap-2 text-center leading-[normal]">
          <h2 id="n1-sales-site-confirm-title" className="text-[20px] leading-[24px] font-semibold tracking-[-0.4px] text-[#171717]">
            {TITLE}
          </h2>
          <p
            id="n1-sales-site-confirm-description"
            className="text-[14px] leading-[20px] tracking-[-0.14px] break-keep text-[#707070]"
          >
            {DESCRIPTION}
          </p>
        </div>

        <div className="flex w-full flex-col gap-4">
          <label className="flex w-fit cursor-pointer items-center gap-3">
            <span className="relative flex size-5 shrink-0 items-center justify-center">
              <input
                type="checkbox"
                checked={skipNextTime}
                onChange={(e) => setSkipNextTime(e.target.checked)}
                className="peer size-[18px] cursor-pointer appearance-none rounded-[4px] border border-[#707070] bg-white outline-offset-2 checked:border-[#ff6a38] focus-visible:outline-2 focus-visible:outline-[#ff6a38]"
              />
              <span className="pointer-events-none absolute hidden peer-checked:block">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M3.6 8.2L6.6 11.1L12.4 4.9" stroke="#ff6a38" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </span>
            <span className="text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#707070]">다음부터 보지 않기</span>
          </label>

          <div className="flex w-full items-center gap-3">
            <button
              type="button"
              onClick={onPickSite}
              className="flex h-[45px] min-w-0 flex-1 items-center justify-center rounded-[6px] border border-[#eaeaea] bg-white px-8"
            >
              <span className="px-3 text-[14px] leading-[17px] font-medium tracking-[-0.42px] whitespace-nowrap text-[#171717]">사이트 고르기</span>
            </button>
            <button
              type="button"
              onClick={() => onProceed(skipNextTime)}
              className="flex h-[45px] min-w-0 flex-1 items-center justify-center rounded-[6px] bg-[#171717] px-8"
            >
              <span className="px-3 text-[14px] leading-[17px] font-medium tracking-[-0.42px] whitespace-nowrap text-white">이대로 진행</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
