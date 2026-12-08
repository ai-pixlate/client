'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import {
  resolveN6RenderPhase,
  isN6RenderStatusUnknown,
  resetN6RenderStatusTracking,
  useJobTasksQuery,
  useN6RenderMutation,
  useDeliverablesQuery,
  useValidationQuery,
  N6DownloadError,
  useN6DownloadMutation,
  useSaveJobMutation,
  useN6InterimPreviewQuery,
  useJobQuery,
} from '@/lib/queries/pixlate';
import { archivePath } from '@/lib/routes';
import { toN6InterimPreview, type N6InterimPreview } from '@/lib/n6/interim-preview';
import { resolveN6RenderErrorView } from '@/lib/n6/render-error';
import { isN6AbortEnabled, isN6BoundaryErrorEnabled, isN6FirstDownloadEnabled } from '@/lib/n6/release-scope';
import { n6DownloadErrorText, n6ExportButtonLabel } from '@/lib/n6/first-download';
import type { ApiDeliverableComponent } from '@/lib/api/n6-schema';
import { startBrowserDownload } from '@/lib/n6/browser-download';
import { useModalDialog } from '@/app/_components/use-modal-dialog';
import { ZoomControls } from './n5/n5-toolbar';

// ─────────────────────────────────────────────────────────────────
// N6 — 저장 및 내보내기 (Figma node 643:5523 "N6 저장" 기준)
//
// 8단계(Figma 최종 UI 반영): 2단계에서 연결한 render→tasks→deliverables→
// validation→export→download→save 데이터 흐름은 그대로 두고, 화면만
// Figma에 맞춘다. StepNav/"보관함으로 나가기"/제목·설명은 N1·N5와 같은
// 기존 패턴을 그대로 재사용한다(app/jobs/[jobId]/_components/step-nav.tsx,
// n5-view.tsx). 줌 컨트롤은 N5Viewport 전체(2D pan/드래그, 블록 오버레이)가
// 아니라 그 중 좌표 무관 부분(n5-toolbar.tsx의 ZoomControls)만 재사용한다 —
// N6 deliverables 응답(id/imageUrl/format/colorSpace/fileSize)에는 N5
// preview처럼 section별 width/height/scale이 없어(원본 좌표 데이터 자체가
// 없다), block bbox 오버레이나 pan 같은 좌표 기반 기능은 애초에 적용할 데이터가
// 없다 — 그래서 순수 확대/축소 배율만 이 화면 자체가 소유한다.
//
// validation(GET /jobs/{jobId}/validation) 조회는 계약대로 유지하지만,
// Figma에 별도 검증 상세 카드가 없어 그 결과를 화면에 렌더하지 않는다 —
// deliverables/render 완료 여부만 이 화면의 "완료" 판단에 쓴다.
//
// 9/23 Figma 정렬(node 643:5523 재확인): 나가기 버튼+StepNav를 본문 헤더 위에
// 세로로 쌓던 구조를 n5-view.tsx와 같은 "떠 있는 좌측 rail" 패턴으로 바꿨다 —
// Figma가 보여준 나가기 버튼(849:7259, x≈39/y≈39)과 헤더 텍스트(655:6107,
// x≈139/y≈59)는 서로 다른 x축에서 독립적으로 배치되는데, 이전 구조는 버튼을
// 헤더와 같은 세로 스택 안에 두어 헤더가 Figma보다 아래로 밀려 보였다. Final
// Preview 안쪽 콘텐츠 폭(990px, N5와 동일 소스), 우측 export 컬럼의 scrollbar를
// n5-panel.tsx와 같은 hover-reveal 패턴으로도 맞췄다 — 기능(render/export/
// download/save 흐름)은 전혀 바꾸지 않았다.
// ─────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────
// 렌더 진행 상태 — POST /render(자동 등록·수동 재렌더 공용) → GET /tasks
// polling(taskType=render·unitType='job'). deliverables/validation은 이
// 상태가 done이어야 조회한다.
//
// 진행 중은 Figma 1262:7603 「N6 최종 렌더중」이다 — N6 화면 구조(비활성 내보내기 패널)는 그대로 두고 dim과
// 진행 모달을 얹는다. 닫아도 렌더는 계속되고 폴링도 멈추지 않으며, 끝나면 완료 화면으로 바뀐다.
// ─────────────────────────────────────────────────────────────────

/**
 * 최종 렌더 실패(새 서버 failed · N6 · 구 서버 reviewing + 실패 task). 버튼은 현재 최종 렌더 task 의 retryable === true 일 때만 둔다
 * (JOB-05 — server PR #157 README 7.8 ③⑤). errorCode(PROCESSING_TIMEOUT 포함)나 재시도 횟수로 정하지 않는다 — 시간 초과도 서버가
 * retryable=true 를 주면 재시도할 수 있다(PM 11-25). 한도 소진 · 렌더러 불일치처럼 retryable=false 면 눌러도 409 인 버튼을
 * 두지 않고 다시 렌더링할 수 없다는 안내만 둔다(Figma 에 이 상태가 없어 같은 자리 · 같은 글자 체계로 최소 보완).
 * 렌더 입력 오류(errorCode RENDER_INPUT_INVALID · retryable=false)도 이 일반 실패다 — 이미지 경계 이탈(boundary)로 보지 않는다.
 * 저장 대기(awaiting_save)에는 이 화면이 없다 — 저장 대기의 POST /render 는 409 라 부르지 않는다.
 */
/**
 * 최종 렌더 오류 모달 — Figma 1271:8338(일반) · 1700:10405(이미지 경계 이탈). 384 폭 · 안쪽 32 · 간격 24 · ERROR!(58 SemiBold #E5484D).
 * - general: [중단] [다시 시도]. [다시 시도]는 현재 최종 렌더 task 의 retryable === true 일 때만 보인다(JOB-05 — HTTP error.retryable 과
 *   섞지 않는다). 실제 요청(POST /render) 성공 뒤 진행 상태로 바뀌는 것은 /tasks polling 이 맡는다
 * - boundary: [중단]. [다시 시도]는 서버가 retryable=true 를 줄 때만(BE 경계 실패 처리 비활성화 뒤 — lib/n6/render-error.ts) · 저장·다운로드 없음.
 *   task errorCode IMAGE_BOUNDARY_EXCEEDED(BE 확정 · 서버 배포 대기)일 때만 고른다 —
 *   서버가 이 코드를 보내기 전에는 이 분기로 들어오지 않는다(lib/n6/render-error.ts)
 * [중단](N6 → N5 복귀)은 POST /abort 의 N6 확장(BE 11/28 제안 · 미배포)이다 — lib/n6/release-scope.ts.
 * - 켜진 경우(Mock): page.tsx 의 useJobAbort('N6') 가 요청·JOB-05 재조회를 맡고, 화면 전환은 재조회한 currentStep(N5)이 정한다.
 *   요청 중에는 [중단]·[다시 시도]를 함께 잠근다(두 요청이 겹치지 않게). 실패·미확인 안내는 설명 아래 한 줄로 둔다(Figma 에 없는 상태 — 최소 보완).
 * - 꺼진 경우(실제 API 모드): FE 라우팅만 바꿔 복귀한 것처럼 하지 않고, 버튼을 비활성으로 두고 이유를 함께 보인다(BE 배포 대기)
 */
type RenderErrorVariant = 'general' | 'boundary';

const RENDER_ERROR_COPY: Record<RenderErrorVariant, { title: string[]; body: string[] }> = {
  general: {
    title: ['최종 이미지를 만들지 못했습니다.'],
    body: ['다시 시도하거나, 중단하고 검수 화면으로 돌아갈 수 있습니다.', '수정한 내용은 유지됩니다.'],
  },
  boundary: {
    title: ['글자가 이미지 밖으로 잘려', '최종 이미지를 만들지 못했습니다.'],
    body: ['중단하면 검수 화면으로 돌아갑니다. 문장을 줄이거나', '블록의 위치·크기를 조정해 주세요. 수정한 내용은 유지됩니다.'],
  },
};

const NOOP = () => {};

function RenderErrorDialog({
  variant,
  onRetry,
  retryPending,
  retryable,
  abortEnabled,
  onAbort,
  abortPending,
  abortNotice,
  returnFocusRef,
}: {
  variant: RenderErrorVariant;
  onRetry: () => void;
  retryPending: boolean;
  retryable: boolean;
  /** N6 [중단] 연결 여부(lib/n6/release-scope.ts). false 면 비활성 + 「준비 중」 안내 */
  abortEnabled: boolean;
  onAbort: () => void;
  /** 중단 요청을 보내고 서버 상태를 다시 확인하는 중 */
  abortPending: boolean;
  /** 중단하지 못했거나 결과를 확인하지 못했을 때의 안내 */
  abortNotice: string | null;
  returnFocusRef: React.RefObject<HTMLElement | null>;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  // 닫기 버튼이 없는 결정 모달 — Escape 로 닫지 않는다(오류를 가린 채 화면을 쓰게 두지 않는다)
  useModalDialog(dialogRef, { onClose: NOOP, returnFocusRef });
  const copy = RENDER_ERROR_COPY[variant];
  return (
    <div data-testid="n6-render-error-dim" className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(23,23,23,0.4)]">
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="n6-render-error-title"
        tabIndex={-1}
        data-testid="n6-render-error"
        data-variant={variant}
        className="flex w-[384px] max-w-[calc(100vw-32px)] flex-col items-center gap-6 rounded-[8px] bg-white p-8 shadow-[2px_2px_12px_rgba(0,0,0,0.06)] outline-none"
      >
        <div className="flex flex-col items-center gap-4 text-center">
          <p aria-hidden="true" className="text-[58px] leading-[64px] font-semibold text-[#e5484d]">
            ERROR!
          </p>
          <h2 id="n6-render-error-title" className="text-[20px] leading-[normal] font-semibold tracking-[-0.4px] text-[#171717]">
            {copy.title.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </h2>
          <p className="text-[12px] leading-[normal] font-light tracking-[-0.48px] text-[#171717]">
            {copy.body.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </p>
          {/* 중단 실패·미확인 안내 — Figma 에 없는 상태라 새 상자를 만들지 않고 N2·N4 오류 화면과 같은 글자 체계로 한 줄 더한다 */}
          {abortNotice && (
            <p role="alert" data-testid="n6-render-abort-notice" className="text-[12px] leading-[normal] tracking-[-0.48px] text-[#e5484d]">
              {abortNotice}
            </p>
          )}
        </div>
        <div className="flex w-[320px] max-w-full flex-col gap-2">
          <div className="flex h-[45px] w-full gap-4">
            {abortEnabled ? (
              // 요청 중에는 disabled 대신 aria-disabled 로 잠근다 — 누른 버튼에 포커스가 남는다(N2·N4 [중단]과 같은 방식)
              <button
                type="button"
                data-testid="n6-render-abort"
                onClick={abortPending || retryPending ? undefined : onAbort}
                aria-disabled={abortPending || retryPending ? true : undefined}
                aria-busy={abortPending ? true : undefined}
                className={`flex min-w-0 flex-1 items-center justify-center rounded-[6px] border border-[#eaeaea] bg-white text-[14px] font-medium tracking-[-0.42px] text-[#171717] ${abortPending ? 'cursor-progress text-[#999]' : retryPending ? 'cursor-not-allowed text-[#999]' : ''}`}
              >
                {abortPending ? '중단하는 중' : '중단'}
              </button>
            ) : (
              <button
                type="button"
                data-testid="n6-render-abort"
                disabled
                aria-describedby="n6-render-abort-note"
                className="flex min-w-0 flex-1 items-center justify-center rounded-[6px] border border-[#eaeaea] bg-white text-[14px] font-medium tracking-[-0.42px] text-[#171717] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[#f5f5f5] disabled:text-[#999]"
              >
                중단
              </button>
            )}
            {/* 서버가 재시도 가능하다고 한 task 에만 둔다(일반 실패 · 경계 이탈 공통). retryable=false 면 일반 실패는 안내만, 경계 이탈은 [중단]만 */}
            {retryable && (
              <button
                type="button"
                data-testid="n6-render-retry"
                onClick={onRetry}
                disabled={retryPending || abortPending}
                className="flex min-w-0 flex-1 items-center justify-center rounded-[6px] bg-[#171717] text-[14px] font-medium tracking-[-0.42px] whitespace-nowrap text-white disabled:cursor-not-allowed disabled:bg-[#f5f5f5] disabled:text-[#999]"
              >
                {retryPending ? '재시도 중...' : '다시 시도'}
              </button>
            )}
          </div>
          {/* Figma 에 없는 안내 — 누를 수 없는 이유를 최소로 보완한다(연결 전에만) */}
          {!abortEnabled && (
            <p id="n6-render-abort-note" className="text-center text-[11px] leading-[normal] font-light tracking-[-0.04em] text-[#999]">
              검수 화면으로 돌아가기는 준비 중입니다.
            </p>
          )}
          {variant === 'general' && !retryable && (
            <p data-testid="n6-render-retry-unavailable" className="text-center text-[11px] leading-[normal] font-light tracking-[-0.04em] text-[#999]">
              이 작업은 다시 렌더링할 수 없습니다.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** 현재 최종 렌더를 오래 확인하지 못한 상태 — RenderFailed 와 같은 모양. 버튼은 /tasks 재조회만 한다 */
function RenderStatusUnknown({ onRecheck, recheckPending }: { onRecheck: () => void; recheckPending: boolean }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center" data-testid="n6-render-status-unknown">
      <p className="text-[14px] text-red-500">
        최종 렌더 상태를 확인하지 못했습니다.
        <br />
        잠시 후 다시 확인해 주세요.
      </p>
      <button
        type="button"
        data-testid="n6-render-recheck"
        onClick={onRecheck}
        disabled={recheckPending}
        className="rounded-[6px] border border-[#eaeaea] bg-white px-8 py-3.5 text-[14px] font-medium tracking-[-0.03em] text-[#171717] transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
      >
        {recheckPending ? '확인하는 중...' : '다시 확인'}
      </button>
    </div>
  );
}

/** GET /tasks 의 progress(0~1)를 표시 %로. 값이 없으면 null — 숫자를 지어내지 않고 진행 중으로만 보인다 */
function toRenderPercent(progress: number | undefined): number | null {
  if (typeof progress !== 'number' || !Number.isFinite(progress)) return null;
  return Math.round(Math.min(1, Math.max(0, progress)) * 100);
}

/** Figma 1271:8267 「최종렌더중」. 동작은 useModalDialog(배경 inert, focus trap, Escape=닫기, 닫으면 제목으로 포커스 복귀) */
function RenderProgressOverlay({ percent }: { percent: number | null }) {
  // 진행 표시는 좌측 뷰어 안에만 덮는다 — 우측 패널에서 산출물을 미리 고를 수 있고, 상단 작업 나가기(기존 가드)도 그대로 쓸 수 있다.
  // 모달이 아니라 포커스를 가두거나 배경을 막지 않는다. 닫기(✕ · Escape)는 없다(PRD) — 렌더가 끝나거나 실패하면 다른 상태로 바뀐다.
  // 저장·묶음 다운로드·개별 다운로드는 렌더 중 패널에서 계속 비활성이다
  return (
    <div data-testid="n6-render-dim" className="absolute inset-0 z-20 flex items-center justify-center rounded-[8px] bg-[rgba(23,23,23,0.4)] p-4">
      <section
        aria-labelledby="n6-render-title"
        data-testid="n6-render-progress"
        className="flex w-[460px] max-w-full flex-col gap-9 rounded-[6px] bg-white p-8 shadow-[2px_2px_12px_rgba(0,0,0,0.06)]"
      >
        <div className="flex w-full flex-col gap-3">
          <div className="flex w-full items-center justify-between">
            <div className="flex flex-col gap-1.5">
              {percent != null && (
                <p className="flex items-baseline">
                  <span data-testid="n6-render-percent" className="text-[58px] leading-[64px] font-semibold text-[#171717]">
                    {percent}
                  </span>
                  <span className="ml-1 text-[18px] leading-[normal] font-medium tracking-[-0.03em] text-[#999]">%</span>
                </p>
              )}
              <p id="n6-render-title" className="text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#999]">
                최종 렌더 중
              </p>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/mock/n6/render-hourglass.gif" alt="" aria-hidden="true" className="h-[84px] w-[71px] shrink-0 object-cover" />
          </div>
        </div>
        <div className="flex w-full flex-col gap-6">
          <div
            role="progressbar"
            aria-labelledby="n6-render-title"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
            className="h-[3px] w-full overflow-hidden rounded-[2px] bg-[rgba(112,112,112,0.16)]"
          >
            <div
              data-testid="n6-render-bar"
              className={`h-full rounded-[2px] bg-[#ff6a38] ${percent == null ? 'w-1/3 animate-pulse motion-reduce:animate-none' : 'transition-[width] duration-500 ease-out'}`}
              style={percent == null ? undefined : { width: `${percent}%` }}
            />
          </div>
          <p className="text-[12px] leading-[normal] font-light tracking-[-0.04em] text-[#999]">창을 닫아도 렌더는 계속됩니다</p>
        </div>
      </section>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// 완료 배너 — Figma node 665:4062 "N6 / Completion Banner". Orange Glow와
// pix/ate 마크는 실제 Figma 자산을 받아 public/mock/n6/에 커밋해 두고 그대로
// 쓴다(직접 그린 대체 svg 아님).
//
// 9/23 — Layer_1(667:7648, 66×66) 원본 export(completion-mark.svg)를 받아
// 3개 조각(top-left/main/bottom-right)을 absolute inset으로 짜맞추던 이전
// 구조를 걷어내고 이 파일 하나만 쓴다. viewBox가 정사각형(0 0 1080 1080)
// 이라 66×66(역시 정사각형)로 줄여도 종횡비가 그대로 유지된다 — object-fit
// crop이나 transform:scale 없이 width/height만 66px로 고정한다.
// ─────────────────────────────────────────────────────────────────

function PixMark() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/mock/n6/completion-mark.svg"
      alt=""
      aria-hidden="true"
      width={66}
      height={66}
      className="block size-[66px]"
    />
  );
}

/** 완료 배너. A+ 결과 화면(aplus-live-result.tsx)은 같은 배너에 문구만 바꿔 쓴다(산출물 계약 전이라 「내려받을 수 있습니다」를 말하지 않는다) */
export function CompletionBanner({
  eyebrow = 'READY TO EXPORT',
  lines = ['최종 결과물을 원하는 형식으로 내려받거나', '보관함에 저장할 수 있습니다.'],
  testId = 'n6-completion-banner',
}: { eyebrow?: string; lines?: [string, string]; testId?: string } = {}) {
  return (
    <div data-testid={testId} className="relative h-[150px] w-[447px] max-w-full shrink-0 overflow-hidden rounded-[8px] bg-[#171717]">
      <div className="absolute left-[310px] top-[-38px] size-[170px]">
        <div className="absolute inset-[-21.18%]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/mock/n6/orange-glow.svg" alt="" className="block size-full max-w-none" />
        </div>
      </div>
      {/* 9/23 — Figma 텍스트 frame(24,20,300×114) 실측: eyebrow h=14, title
          h=24, description(2줄) h=28, 항목 사이 gap 24px씩 — 합이
          14+24+24+24+28=114로 배너 하단까지 정확히 16px(150-20-114)이
          남는다. 이전엔 각 줄의 line-height를 지정하지 않아(description은
          leading-normal, 대략 1.5배) 전체 스택이 114px보다 커져서 description
          이 배너 하단에 붙거나 overflow-hidden에 잘렸다 — 글자 크기나 배너
          높이를 바꾸는 대신 Figma가 실제로 쓰는 타이트한 line-height(eyebrow/
          description 14px, title 24px)를 그대로 맞췄다. */}
      <div className="absolute left-6 top-5 flex w-[300px] flex-col gap-6">
        <p className="text-[12px] leading-[14px] font-light tracking-[-0.04em] text-[#b8b8b8]">{eyebrow}</p>
        <p className="text-[20px] leading-[24px] font-semibold tracking-[-0.02em] text-white">번역이 완료되었습니다.</p>
        <div className="text-[12px] leading-[14px] font-light tracking-[-0.04em] text-[#b8b8b8]">
          <p>{lines[0]}</p>
          <p>{lines[1]}</p>
        </div>
      </div>
      <div className="absolute right-5 top-5">
        <PixMark />
      </div>
    </div>
  );
}

/** 렌더 중 배너 — Figma 1262:7624. 위치·크기는 완료 배너와 같고 색과 문구만 다르다 */
function PreparingBanner() {
  return (
    <div data-testid="n6-preparing-banner" className="relative h-[150px] w-[447px] max-w-full shrink-0 overflow-hidden rounded-[8px] bg-[#999]">
      <div className="absolute top-[36px] left-[-36px] size-[170px]">
        <div className="absolute inset-[-21.18%]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/mock/n6/orange-glow.svg" alt="" className="block size-full max-w-none" />
        </div>
      </div>
      <div className="absolute top-5 left-6 flex w-[300px] flex-col gap-6">
        <p className="text-[12px] leading-[14px] font-light tracking-[-0.04em] text-[#eee]">PREPARING TO EXPORT</p>
        <p className="text-[20px] leading-[24px] font-semibold tracking-[-0.02em] text-white">최종 결과물을 만들고 있습니다.</p>
        <div className="text-[12px] leading-[14px] font-light tracking-[-0.04em] text-[#eee]">
          <p>검수한 내용을 최종 이미지에 반영하고 있습니다.</p>
          <p>완료되면 저장하거나 내려받을 수 있습니다.</p>
        </div>
      </div>
      <div className="absolute top-5 right-5">
        <PixMark />
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// 중앙 Final Preview — Figma node 643:5526 "N6 / Final Preview".
// deliverables의 최종 이미지를 sourceImageId 순서 그대로 세로로 이어붙여
// 보여준다. N6 deliverables 응답에는 section별 width/height/scale이 없어
// N5Viewport의 좌표 변환·오버레이는 재사용할 데이터가 없고, 대신 N5Viewport와
// 같은 컨테이너 톤(rounded-[8px] bg-[#f5f5f5], 우상단 오버레이 컨트롤,
// 얇은 스크롤바)과 ZoomControls(n5-toolbar.tsx)를 그대로 재사용한다.
// ─────────────────────────────────────────────────────────────────

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.1;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** 뷰어에 세로로 잇는 이미지 한 장 — 최종 산출물(deliverable)과 렌더 중 미리보기(/preview 섹션)가 같은 캔버스를 쓴다 */
interface ViewerImage {
  key: string | number;
  url: string | null | undefined;
  alt: string;
  /** url 이 없을 때 자리에 쓰는 안내. 원본 비율(width·height)이 있으면 그 비율로 자리를 잡는다 */
  missingText: string;
  width?: number;
  height?: number;
}

function PreviewImage({ image, framed = false }: { image: ViewerImage; framed?: boolean }) {
  const [failed, setFailed] = useState(false);
  // framed — A+ 모듈 PNG 처럼 한 장씩 떼어 보일 때(이어 붙인 한 장으로 보이지 않게) 각 이미지에 테두리를 둔다
  const edge = framed ? 'border border-[#eaeaea] bg-white' : 'border-b border-[#eaeaea] last:border-b-0';

  if (!image.url || failed) {
    const hasRatio = (image.width ?? 0) > 0 && (image.height ?? 0) > 0;
    return (
      <div
        data-testid="n6-viewer-image-missing"
        className={`flex w-full flex-col items-center justify-center gap-2 bg-[#f5f5f5] text-[12px] text-[#999] ${edge} ${hasRatio ? '' : 'h-48'}`}
        style={hasRatio ? { aspectRatio: `${image.width} / ${image.height}` } : undefined}
      >
        {failed ? '이미지를 불러올 수 없습니다' : image.missingText}
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={image.url}
      alt={image.alt}
      className={`block w-full ${edge}`}
      onError={() => setFailed(true)}
    />
  );
}

function FinalPreview({
  images,
  testId = 'n6-final-preview',
  emptyText = '표시할 결과 이미지가 없습니다.',
  notice,
  separated = false,
}: {
  images: ViewerImage[];
  testId?: string;
  emptyText?: string;
  /** 뷰어 좌상단 안내(렌더 중 미리보기의 「이전 미리보기」 등) */
  notice?: React.ReactNode;
  /** 이미지를 한 장씩 떼어 보인다(A+ 모듈 PNG — 모듈마다 따로 만든 산출물이라 이어 붙인 한 장처럼 보이지 않게) */
  separated?: boolean;
}) {
  const [zoom, setZoom] = useState(1);
  const hasContent = images.length > 0;

  // 9/23 — CSS transform:scale()은 레이아웃 박스 크기(offsetWidth/Height)를
  // 바꾸지 않는다(순수 페인트 단계 연산) — 그래서 scale만으로는 overflow:auto
  // 조상의 scrollWidth/scrollHeight가 커지지 않아 확대해도 실제 스크롤이
  // 생기지 않았다(실측 확인: zoom 250%에서도 scrollWidth===clientWidth 그대로).
  //
  // scrollRef(overflow:auto 컨테이너)의 실제 가용 폭에서 canvasWidth(=83%,
  // 990px 상한)를 JS로 계산해 canvas에 명시적 px width로 준다 — 기존처럼
  // canvas 자신의 Tailwind %가 아니라 scrollRef 기준으로 한 번만 계산해야,
  // 아래 "바깥 sizing wrapper"의 width(canvasWidth*zoom)가 canvas의 %기준을
  // 다시 바꿔버리는 순환(확대할수록 canvas가 오히려 작아지는) 버그가 없다.
  // canvasHeight는 그 canvasWidth로 실제 렌더된 canvas의 자연 높이(이미지
  // 스택 합)를 측정한다. 바깥 wrapper는 (canvasWidth*zoom, canvasHeight*zoom)
  // 를 그대로 레이아웃 크기로 가져 overflow:auto가 실제로 그 크기를
  // scrollWidth/Height에 반영한다 — zoom 배율 계산/버튼(ZoomControls)은
  // 손대지 않았다.
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasWidth, setCanvasWidth] = useState(0);
  const [canvasHeight, setCanvasHeight] = useState(0);

  useLayoutEffect(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;
    function measureWidth() {
      const available = scrollEl!.clientWidth - 48; // p-6 좌우 24px×2
      setCanvasWidth(Math.max(0, Math.min(available * 0.83, 990)));
    }
    measureWidth();
    const resizeObserver = new ResizeObserver(measureWidth);
    resizeObserver.observe(scrollEl);
    return () => resizeObserver.disconnect();
  }, []);

  useLayoutEffect(() => {
    const canvasEl = canvasRef.current;
    if (!canvasEl) return;
    function measureHeight() {
      setCanvasHeight(canvasEl!.offsetHeight);
    }
    measureHeight();
    const resizeObserver = new ResizeObserver(measureHeight);
    resizeObserver.observe(canvasEl);
    return () => resizeObserver.disconnect();
  }, [images, canvasWidth]);

  return (
    <div
      data-testid={testId}
      className="relative min-w-0 flex-1 overflow-hidden rounded-[8px] bg-[#f5f5f5]"
    >
      {hasContent && notice && <div className="absolute top-5 left-5 z-10 max-w-[calc(100%-200px)]">{notice}</div>}
      {hasContent && (
        <div className="absolute right-5 top-5 z-10">
          <ZoomControls
            zoom={zoom}
            onZoomIn={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
            onZoomOut={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
            onSetZoom={(next) => setZoom(clampZoom(next))}
          />
        </div>
      )}

      {/* 9/23 — Figma는 Final Preview에 세로(655:6237)/가로(655:6238) scroll을
          모두 정의한다. zoom으로 캔버스가 커지면 가로로도 넘칠 수 있어
          overflow-y-auto만으로는(스펙상 반대 축이 암묵적 auto가 되긴 하지만)
          의도를 명시하지 않는다 — overflow-auto로 두 축 모두 명시적으로
          scroll 가능하게 한다. 우측 export column과는 별개 scroll
          container라 서로 상태가 연결되지 않는다. */}
      <div
        ref={scrollRef}
        className="h-full overflow-auto p-6 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-[3px] [&::-webkit-scrollbar-thumb]:rounded-[2px] [&::-webkit-scrollbar-thumb]:bg-[#999] [&::-webkit-scrollbar-track]:bg-transparent"
      >
        {!hasContent ? (
          <div className="flex h-full items-center justify-center text-[14px] text-[#999]">
            {emptyText}
          </div>
        ) : (
          // 바깥 sizing wrapper — (canvasWidth×zoom, canvasHeight×zoom)의 실제
          // px 크기를 가져 scrollRef(overflow:auto)가 확대를 실제 레이아웃
          // overflow로 인식하게 한다. canvasWidth가 아직 측정 전(0)이면
          // width/height를 주지 않아(auto) 첫 렌더가 깨지지 않는다.
          <div
            className="mx-auto"
            style={canvasWidth > 0 ? { width: canvasWidth * zoom, height: canvasHeight * zoom || undefined } : undefined}
          >
            <div
              ref={canvasRef}
              data-testid="n6-preview-canvas"
              // 9/23 Figma 정렬 — Final Preview 컨테이너(643:5526, 1195폭) 안의 실제
              // 콘텐츠는 990px(같은 소스 이미지를 쓰는 N5의 990px 컬럼과 동일 폭)이다.
              // 이전엔 792px 고정값이라(어느 Figma 실측과도 안 맞는 값) 뷰포트가
              // 1195보다 좁아지는 화면에서 콘텐츠가 상대적으로 더 크게(과하게 확대된
              // 것처럼) 보였다 — scrollRef 기준 비율(990/1195≈83%, Figma 실측값
              // 990px을 상한으로)을 JS로 계산해 명시적 px width로 준다(위 canvasWidth
              // useLayoutEffect 참고) — Tailwind %가 아니라 px 고정값을 쓰는 이유는
              // 바깥 sizing wrapper의 width(canvasWidth*zoom)가 % 기준을 다시
              // 바꿔버리는 순환을 막기 위해서다.
              className={separated ? 'flex flex-col items-start gap-4' : 'flex flex-col items-start border border-[#eaeaea] bg-white'}
              style={{ width: canvasWidth || undefined, transform: `scale(${zoom})`, transformOrigin: 'top left' }}
            >
              {images.map((image) => (
                <PreviewImage key={image.key} image={image} framed={separated} />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// 우측 산출물 내보내기 패널 — Figma node 667:7646/667:7644/667:7645.
// ─────────────────────────────────────────────────────────────────

const ARTIFACT_LABEL: Record<string, string> = {
  images: 'images/',
  csv: 'content.csv',
  html: 'HTML',
  psd: 'PSD',
};

const ARTIFACT_DESC: Record<string, string> = {
  images: '번역이 적용된 최종 이미지 묶음',
  csv: '원문 · 번역문 · 판정 정보를 포함한 CSV',
  html: '편집 가능한 HTML 결과물',
  psd: '레이어 편집이 가능한 PSD 산출물',
};

// 9/23 — 화면 표시 순서만 바꾼다(backend type/enum 값이나 의미는 그대로다).
// 이전엔 components(백엔드 응답 배열)를 온 순서 그대로 렌더해 images→csv→
// html→psd로 보였다 — 요청한 순서(images→html→csv→psd)에 맞게 이 배열
// 하나로 정렬 기준만 둔다. checkbox/개수/개별 다운로드는 여전히 각 행의
// 실제 component.type 값을 그대로 쓴다(아래 ExportPanel 정렬 로직 참고).
const ARTIFACT_DISPLAY_ORDER = ['images', 'html', 'csv', 'psd'];

// N6 진입 기본 선택은 images/ + content.csv다(PM 확정 — HTML/PSD는 1.0.0에서
// 제공하지 않아 기본 선택에서 뺀다). 이 Set 하나가 ExportPanel의 checkbox/개수 summary/"한 번에
// 내려받기" 대상/handleExport 페이로드까지 전부 공유하는 단일 SSOT다(N6ResultView 의
// 선택 state 초기값으로만 쓰이고 — 렌더 중 패널과 완료 패널이 그 state 를 함께 쓴다 — 파생값은 전부 그
// state에서 다시 계산한다) — 화면 표시만 바꾸는 별도 상수를 추가하지 않는다.
const DEFAULT_SELECTED_TYPES = new Set(['images', 'csv']);

// HTML/PSD는 1.0.0에서 제공하지 않는다(PM 확정) — 체크박스 비활성, 행 우측에 "준비 중"만
// 표시하고 개별 다운로드 컨트롤을 렌더하지 않는다. backend export 계약(csv/images)은 그대로다.
const COMING_SOON_TYPES = new Set(['html', 'psd']);

/** Figma Checkbox(28:77) — checked(white+orange border)/unchecked(white+gray border)/disabled(gray fill) 3종. */
export function ArtifactCheckbox({
  id,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
}) {
  return (
    <span className="relative flex size-5 shrink-0 items-center justify-center">
      <input
        type="checkbox"
        id={id}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="peer absolute inset-0 size-5 cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
      <span
        className={`pointer-events-none flex size-5 items-center justify-center rounded-[4px] border peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#ff6a38] ${
          disabled ? 'border-[#eaeaea] bg-[#f5f5f5]' : checked ? 'border-[#ff6a38] bg-white' : 'border-[#eaeaea] bg-white'
        }`}
      >
        {checked && !disabled && (
          <svg width="10" height="8" viewBox="0 0 10 8" fill="none" aria-hidden="true">
            <path d="M1 4.2 3.5 6.7 9 1.2" stroke="#ff6a38" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </span>
    </span>
  );
}

/**
 * 행 높이 — Figma 643:5523 Frame 321: 첫 행(Output Row 인스턴스 787:5995)은 글 39 아래 20 뒤 구분선(행 60),
 * 둘째 행부터는 16 뒤 구분선(행 56). 행 사이는 20(gap-5). 이름 줄은 17(Output Name h17)
 */
export const ROW_DIVIDER_GAP = (first: boolean) => (first ? 'gap-5' : 'gap-4');

/** 행 오른쪽 동작 칸(Figma Button XS 폭 97). 다운로드·안내 문구가 모두 같은 가운데 축에 놓인다 */
export function ArtifactActionSlot({ type, children }: { type: string; children: React.ReactNode }) {
  return (
    <div data-testid={`n6-action-slot-${type}`} className="flex w-[97px] shrink-0 items-center justify-center">
      {children}
    </div>
  );
}

export function ComingSoonLabel() {
  return <span className="text-center leading-[normal] text-[12px] font-light tracking-[-0.04em] whitespace-nowrap text-[#999]">준비 중</span>;
}

/**
 * 행별 개별 다운로드 — POST /jobs/{jobId}/export {components:[type]} 로 그 구성요소를 만든 뒤 응답 artifactId 로
 * 다운로드 링크를 받는다(첫 다운로드가 켜졌으면 POST — 완료 기록 · 꺼졌으면 기존 GET, useN6DownloadMutation).
 * 아래 "선택 항목 내보내기"(묶음)와 별개 흐름이라, 행마다 독립된 mutation을 갖는다(체크박스 선택과 무관).
 * HTML/PSD는 이 컨트롤 자체를 렌더하지 않는다(항상 disabled, 호출 자체가 없다).
 */
/** 작업 종류별 산출물 설명 덮어쓰기(A+ — images 묶음 안의 baked/ · images/ 폴더). 요청 값 · 행 구성은 바꾸지 않는다 */
type ArtifactDescOverride = Partial<Record<string, string>>;

function ArtifactRow({
  jobId,
  component,
  checked,
  onToggle,
  first,
  descOverride,
}: {
  jobId: string;
  component: ApiDeliverableComponent;
  checked: boolean;
  onToggle: () => void;
  first: boolean;
  descOverride?: ArtifactDescOverride;
}) {
  const type = component.type ?? 'unknown';
  const isComingSoon = COMING_SOON_TYPES.has(type);
  const disabled = isComingSoon || !component.isActive;
  const label = ARTIFACT_LABEL[type] ?? type;
  const desc = descOverride?.[type] ?? ARTIFACT_DESC[type] ?? '';

  const downloadMutation = useN6DownloadMutation(jobId);
  const rowError = downloadMutation.error instanceof N6DownloadError ? n6DownloadErrorText(downloadMutation.error.failure, isN6FirstDownloadEnabled(), downloadMutation.error.recheck) : null;
  // 빠른 연속 클릭은 isPending 이 화면에 반영되기 전에 두 번 들어올 수 있어, 생성 요청(POST /export)이
  // 한 번만 나가도록 진행 중 표시를 ref 로도 막는다.
  const inFlightRef = useRef(false);
  const startDownload = () => {
    if (inFlightRef.current || downloadMutation.isPending) return;
    inFlightRef.current = true;
    downloadMutation.mutate([type], {
      onSettled: () => {
        inFlightRef.current = false;
      },
    });
  };

  return (
    <div className={`flex w-full flex-col ${ROW_DIVIDER_GAP(first)}`}>
      <div className="flex w-full items-center gap-4 pr-[5px]">
        <ArtifactCheckbox id={`artifact-${type}`} checked={checked} disabled={disabled} onChange={onToggle} />
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {/* 9/23 — 우측 컬럼에 좌우 20px padding을 새로 주면서(아래 ExportPanel
              참고) Figma 고정폭(310px)이 더 이상 들어맞지 않는다(체크박스+
              gap+버튼을 뺀 실제 남는 폭이 310보다 좁아짐) — 라벨을 flex-1로
              바꿔 실제 남는 폭에 맞게 줄어들게 한다. checkbox→라벨→버튼 순서와
              역할(Figma hierarchy)은 그대로다, 폭 계산 방식만 고정값에서
              가변으로 바꿨다. */}
          <label htmlFor={`artifact-${type}`} className="flex min-w-0 flex-1 flex-col gap-2">
            <span className={`leading-[17px] text-[14px] tracking-[-0.01em] ${disabled ? 'text-[#999]' : 'text-[#171717]'}`}>{label}</span>
            <span className={`leading-[normal] text-[12px] font-light tracking-[-0.04em] ${disabled ? 'text-[#b8b8b8]' : 'text-[#707070]'}`}>
              {desc}
            </span>
          </label>

          <ArtifactActionSlot type={type}>
            {isComingSoon ? (
              <ComingSoonLabel />
            ) : downloadMutation.data ? (
              <a
                href={downloadMutation.data.url}
                download={downloadMutation.data.fileName}
                target="_blank"
                rel="noreferrer"
                data-testid={`n6-download-row-${type}`}
                className="w-full rounded-[4px] bg-white px-2.5 py-[5px] text-center text-[12px] text-[#ff6a38] hover:underline"
              >
                다운로드
              </a>
            ) : (
              <button
                type="button"
                data-testid={`n6-download-row-${type}`}
                onClick={startDownload}
                disabled={disabled || downloadMutation.isPending}
                className="w-full rounded-[4px] bg-white px-2.5 py-[5px] text-[12px] text-[#171717] hover:bg-[#f5f5f5] disabled:cursor-not-allowed disabled:text-[#b8b8b8]"
              >
                {downloadMutation.isPending ? '준비 중...' : '개별 다운로드'}
              </button>
            )}
          </ArtifactActionSlot>
        </div>
      </div>

      {rowError && (
        <p className="text-[11px] text-red-500" data-testid={`n6-download-row-error-${type}`}>
          {rowError}
        </p>
      )}

      <div className="h-px w-full bg-[#eaeaea]" />
    </div>
  );
}

// 패널(Figma 1815:35554) — 배너·산출물 목록·요약은 위에서 쌓이고, CTA 두 개(1271:8326)는 아래 끝에 붙는다.
// 화면이 낮으면(1440×900 · 1280×720) 위쪽 목록만 패널 안에서 스크롤되고 CTA 는 항상 보인다(페이지 스크롤 없음)
/** 선택 요약 상자 + 안내(Figma Frame 323). 선택한 지원 산출물 수와 이름을 그대로 보인다 */
function SelectionSummary({ selectedTypes }: { selectedTypes: string[] }) {
  const labels = selectedTypes.map((type) => ARTIFACT_LABEL[type] ?? type);
  return (
    <div className="flex w-full flex-col gap-1">
      <div data-testid="n6-selection-summary" className="flex w-full flex-col gap-2 rounded-[4px] bg-[#f5f5f5] p-5">
        <p className="leading-[17px] text-[14px] font-medium tracking-[-0.03em] text-[#171717]">선택된 산출물 {selectedTypes.length}개</p>
        <p className="leading-[normal] text-[12px] font-light tracking-[-0.04em] text-[#707070]">
          {labels.length > 0 ? `${labels.join(' + ')} · export.zip으로 묶어 다운로드합니다.` : '내보낼 항목을 선택해 주세요.'}
        </p>
      </div>
      <p className="leading-[normal] text-[12px] tracking-[-0.02em] text-[#707070]">일부 산출물 생성에 실패해도 성공한 항목은 내려받을 수 있습니다.</p>
    </div>
  );
}

export const EXPORT_PANEL_CLASS = 'flex min-h-0 w-[456px] shrink-0 flex-col justify-between gap-5 self-stretch';

/**
 * 패널 위쪽(배너·산출물 목록·요약) 스크롤 영역 — 화면이 낮아(1440×900 등) 내용이 남으면 이 영역 안에서만 스크롤한다.
 * 아래에 더 볼 내용이 남아 있을 때만 하단 경계에 흰 페이드(72 — N5 패널 Figma 1069:10284 와 같은 표현)를 얹어, 잘린 줄이
 * CTA 에 가려진 것처럼 보이지 않게 경계를 드러낸다. 끝까지 내리면 페이드가 사라진다. 페이드는 누르기를 가로채지 않는다(2026-11-30 로컬 검수).
 */
export function ExportScrollArea({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setMoreBelow(el.scrollHeight - el.clientHeight - el.scrollTop > 1);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [update]);
  return (
    <div className="relative flex min-h-0 flex-col">
      <div ref={ref} onScroll={update} data-testid="n6-export-scroll" className={EXPORT_SCROLL_CLASS}>
        {children}
      </div>
      {moreBelow && (
        <div aria-hidden="true" data-testid="n6-export-scroll-fade" className="pointer-events-none absolute right-0 bottom-0 left-0 h-[72px] bg-gradient-to-b from-white/0 to-white" />
      )}
    </div>
  );
}
const EXPORT_SCROLL_CLASS =
  'flex min-h-0 flex-col gap-7 overflow-x-hidden overflow-y-auto [scrollbar-width:thin] [scrollbar-color:transparent_transparent] hover:[scrollbar-color:#eaeaea_transparent] [&::-webkit-scrollbar]:w-[3px] [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-[2px] [&::-webkit-scrollbar-thumb]:bg-transparent hover:[&::-webkit-scrollbar-thumb]:bg-[#eaeaea]';

/**
 * 렌더 중 패널 — Figma 1262:7603. 렌더가 끝나기 전에는 산출물 데이터가 없어 고정된 행 구조만 보이고 모든 조작을 막는다.
 * 요청을 만드는 코드가 없다. 행 이름은 완료 화면과 같은 화면 문구이고 서버 값이 아니다.
 */
function PendingExportPanel({ selected, onToggle, descOverride }: { selected: Set<string>; onToggle: (type: string) => void; descOverride?: ArtifactDescOverride }) {
  return (
    <div data-testid="n6-export-panel-pending" className={EXPORT_PANEL_CLASS}>
      <ExportScrollArea>
      <PreparingBanner />
      <div className="flex w-full shrink-0 flex-col gap-5">
        <div className="flex w-full flex-col gap-5">
          <div className="flex flex-col gap-2">
            <p className="leading-[normal] text-[18px] font-medium tracking-[-0.03em] text-[#171717]">산출물 내보내기</p>
            <p className="leading-[normal] text-[12px] font-light tracking-[-0.04em] text-[#707070]">
              필요한 항목을 선택해 개별로 받거나 한 번에 내려받을 수 있습니다.
            </p>
          </div>
          <div className="flex w-full flex-col gap-5">
            <div className="h-px w-full bg-[#eaeaea]" />
            {ARTIFACT_DISPLAY_ORDER.map((type, index) => (
              <div key={type} className={`flex w-full flex-col ${ROW_DIVIDER_GAP(index === 0)}`}>
                <div className="flex w-full items-center gap-4 pr-[5px]">
                  {/* 렌더 중에도 지원 산출물(images · csv)은 미리 고를 수 있다 — 선택은 화면 상태일 뿐 요청을 만들지 않고, 완료 뒤 패널이 이어받는다 */}
                  <ArtifactCheckbox
                    id={`artifact-${type}`}
                    checked={!COMING_SOON_TYPES.has(type) && selected.has(type)}
                    disabled={COMING_SOON_TYPES.has(type)}
                    onChange={() => onToggle(type)}
                  />
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <label htmlFor={`artifact-${type}`} className="flex min-w-0 flex-1 flex-col gap-2">
                      <span className={`leading-[17px] text-[14px] tracking-[-0.01em] ${COMING_SOON_TYPES.has(type) ? 'text-[#999]' : 'text-[#171717]'}`}>
                        {ARTIFACT_LABEL[type]}
                      </span>
                      <span className={`leading-[normal] text-[12px] font-light tracking-[-0.04em] ${COMING_SOON_TYPES.has(type) ? 'text-[#b8b8b8]' : 'text-[#707070]'}`}>
                        {descOverride?.[type] ?? ARTIFACT_DESC[type]}
                      </span>
                    </label>
                    <ArtifactActionSlot type={type}>
                      {COMING_SOON_TYPES.has(type) ? (
                        <ComingSoonLabel />
                      ) : (
                        <button
                          type="button"
                          disabled
                          data-testid={`n6-pending-download-${type}`}
                          className="w-full cursor-not-allowed rounded-[4px] bg-white px-2.5 py-[5px] text-[12px] tracking-[-0.02em] text-[#999]"
                        >
                          개별 다운로드
                        </button>
                      )}
                    </ArtifactActionSlot>
                  </div>
                </div>
                <div className="h-px w-full bg-[#eaeaea]" />
              </div>
            ))}
          </div>
        </div>
        <SelectionSummary selectedTypes={ARTIFACT_DISPLAY_ORDER.filter((type) => !COMING_SOON_TYPES.has(type) && selected.has(type))} />
        </div>
      </ExportScrollArea>
        <div className="flex w-full shrink-0 flex-col gap-2">
          <button
            type="button"
            disabled
            data-testid="n6-pending-export"
            className="flex h-[45px] w-full cursor-not-allowed items-center justify-center rounded-[6px] bg-[#f5f5f5] px-8 text-[14px] font-medium tracking-[-0.42px] text-[#999]"
          >
            {/* 렌더 중에는 누를 수 없다(다운로드 · 저장 차단 유지). 문구는 완료 패널의 묶음 버튼과 같은 규칙(아래 ExportPanel 참고) */}
            {n6ExportButtonLabel(isN6FirstDownloadEnabled())}
          </button>
          <button
            type="button"
            disabled
            data-testid="n6-pending-save"
            className="flex h-[45px] w-full cursor-not-allowed items-center justify-center rounded-[6px] bg-[#f5f5f5] px-8 text-[14px] font-medium tracking-[-0.42px] text-[#999]"
          >
            저장하고 보관함으로 가기
          </button>
        </div>
    </div>
  );
}

function ExportPanel({
  jobId,
  components,
  selected: selectedState,
  onToggle,
  descOverride,
}: {
  jobId: string;
  components: ApiDeliverableComponent[];
  selected: Set<string>;
  onToggle: (type: string) => void;
  descOverride?: ArtifactDescOverride;
}) {
  // 표시 순서만 ARTIFACT_DISPLAY_ORDER로 정렬한다 — component 객체 자체(type
  // 포함)는 그대로라 checkbox/선택 state/handleExport 페이로드의 타입 의미는
  // 전혀 바뀌지 않는다. 정렬 기준에 없는 type이 오면(방어적으로) 맨 뒤로 보낸다
  // (indexOf가 -1을 주면 맨 앞으로 가버려서 length로 fallback한다).
  const orderRank = (type: string) => {
    const i = ARTIFACT_DISPLAY_ORDER.indexOf(type);
    return i === -1 ? ARTIFACT_DISPLAY_ORDER.length : i;
  };
  const orderedComponents = [...components].sort((a, b) => orderRank(a.type ?? '') - orderRank(b.type ?? ''));

  // 선택은 N6ResultView 가 들고 있다(렌더 중 고른 값을 이어받는다). 서버가 활성이라 한 지원 구성요소만 선택으로 센다 — 표시 순서대로
  const selected = new Set(
    orderedComponents
      .filter((c) => c.isActive && !COMING_SOON_TYPES.has(c.type ?? '') && selectedState.has(c.type ?? ''))
      .map((c) => c.type as string),
  );

  const downloadMutation = useN6DownloadMutation(jobId);
  const saveMutation = useSaveJobMutation(jobId);
  const firstDownload = isN6FirstDownloadEnabled();
  const downloadError = downloadMutation.error instanceof N6DownloadError ? downloadMutation.error : null;
  const exportErrorShown = downloadError?.stage === 'export' && downloadError.failure !== 'session-changed';
  const downloadErrorText = downloadError?.stage === 'download' ? n6DownloadErrorText(downloadError.failure, firstDownload, downloadError.recheck) : null;
  // 빠른 연속 클릭 — isPending 이 화면에 반영되기 전에 두 번 들어와도 요청은 한 번이다
  const exportInFlightRef = useRef(false);

  const hasSelection = selected.size > 0;

  const isExporting = downloadMutation.isPending;

  const router = useRouter();
  const jobQuery = useJobQuery(jobId);
  const handleSave = () => {
    if (saveMutation.isPending || saveMutation.isSuccess) return;
    // 저장 완료 → 그 작업 브랜드의 M1(F-JOB · 03_화면정의서 M1 진입 「N6 저장 완료」). 작업 조회는 페이지가 이미 받아 둔 값이다
    saveMutation.mutate(undefined, { onSuccess: () => router.push(archivePath(jobQuery.data?.brandId)) });
  };

  // [선택 항목 내보내기] — 선택한 components 로 POST /export → artifactId → 다운로드 링크(첫 다운로드면 POST — 완료 기록 · 아니면 GET)
  // → presigned URL 로 브라우저 기본 다운로드(서버가 준 fileName 그대로). 로컬 폴더를 고르게 하지 않는다(File System Access API 를 쓰지 않는다).
  // 한 번으로 끝난다 — Figma 에 없는 두 번째 [다운로드] 버튼을 띄우지 않는다. 생성 실패와 다운로드 링크 실패는 단계별로 나눠 보인다.
  const handleExport = () => {
    if (!hasSelection || isExporting || exportInFlightRef.current) return;
    exportInFlightRef.current = true;
    downloadMutation.mutate([...selected], {
      onSuccess: (download) => startBrowserDownload(download.url!, download.fileName),
      onSettled: () => {
        exportInFlightRef.current = false;
      },
    });
  };

  return (
    <div
      data-testid="n6-export-panel"
      // 9/23 재정렬 — Figma는 우측 컬럼 전체를 감싸는 상시 노출 outer
      // scrollbar 구조가 아니다(1920×1080에서는 컨텐츠가 한 화면에 다 들어간다).
      // n5-panel.tsx와 같은 hover-reveal thin scrollbar로 맞춘다 — 실제로 넘칠
      // 때만(좁은 뷰포트) 얇은 thumb이 hover 시에만 보인다.
      //
      // overflow-x-hidden — 컬럼 폭(456px)을 넘는 가로 스크롤은 이 컬럼의 책임이
      // 아니다(가로/세로 overflow는 Final Preview만 담당, 아래 FinalPreview
      // 참고). overflow-y-auto만 있으면 CSS 스펙상 "한쪽 축이 visible이 아니면
      // 반대쪽도 auto로 계산"돼(overflow-x가 암묵적으로 auto가 된다) 이 컬럼의
      // 실제 내용 폭이 456px 예산을 아주 살짝(측정: 452px 중 0px 여유)만
      // 넘어도 컬럼 맨 아래에 원치 않는 가로 스크롤바가 생길 수 있었다 —
      // 구조적으로 아예 그 가능성을 없앤다(pr-1의 좁은 여유 대신 실측 여유가
      // 있는 px-5 wrapper, 아래 참고).
      className={EXPORT_PANEL_CLASS}
    >
      <ExportScrollArea>
      <CompletionBanner />

      {/* 9/23 — Completion Banner 아래 나머지 블록(산출물 목록/선택 요약/버튼)을
          하나의 padded wrapper로 묶었다. Banner는 Figma 값(24px 내부 텍스트
          inset)을 그대로 쓰고 이 wrapper 밖에 남겨, 여기 px-5(20px)의 영향을
          받지 않는다. mt-3(block1의 자체 margin) + 이 아래 panel gap-8(32px)
          = 44px로 Banner→"산출물 내보내기" 간격을 Figma 실측(bottom 258 →
          export top 302)에 맞춘다. */}
      <div className="flex w-full shrink-0 flex-col gap-5">
        <div className="flex w-full flex-col gap-5">
          <div className="flex flex-col gap-2">
            <p className="leading-[normal] text-[18px] font-medium tracking-[-0.03em] text-[#171717]">산출물 내보내기</p>
            <p className="leading-[normal] text-[12px] font-light tracking-[-0.04em] text-[#707070]">
              필요한 항목을 선택해 개별로 받거나 한 번에 내려받을 수 있습니다.
            </p>
          </div>

          <div className="flex w-full flex-col gap-5">
            <div className="h-px w-full bg-[#eaeaea]" />
            {orderedComponents.map((component, index) => (
              <ArtifactRow
                key={component.type ?? 'unknown'}
                jobId={jobId}
                component={component}
                checked={selected.has(component.type ?? '')}
                onToggle={() => onToggle(component.type ?? '')}
                first={index === 0}
                descOverride={descOverride}
              />
            ))}
          </div>
        </div>

        <SelectionSummary selectedTypes={[...selected]} />

        </div>
      </ExportScrollArea>
        <div className="flex w-full shrink-0 flex-col gap-2">
          {/* 문구 — 첫 다운로드가 완료를 기록할 때(BE #160 · lib/n6/release-scope.ts)만 Figma 「저장하고 선택 항목 내보내기」. 꺼져 있으면 저장하지 않으므로
              임시 문구 「선택 항목 내보내기」. 완료를 흉내 내려고 저장 API 를 먼저 부르지 않는다 */}
          <button
            type="button"
            data-testid="n6-export-button"
            onClick={handleExport}
            disabled={!hasSelection || isExporting}
            className="flex h-[45px] w-full items-center justify-center rounded-[6px] bg-[#171717] px-8 text-[14px] font-medium tracking-[-0.42px] text-white disabled:cursor-not-allowed disabled:bg-[#f5f5f5] disabled:text-[#999]"
          >
            {downloadMutation.isPending ? '내보내는 중...' : n6ExportButtonLabel(firstDownload)}
          </button>

          {exportErrorShown && (
            <p className="text-[12px] text-red-500" data-testid="n6-export-error">
              내보내기에 실패했습니다. 다시 시도해주세요.
            </p>
          )}
          {downloadErrorText && (
            <p className="text-[12px] text-red-500" data-testid="n6-download-error">
              {downloadErrorText}
            </p>
          )}

          {/* [저장하고 보관함으로 가기] — 서버 저장 성공(200) 뒤에만 보관함(M1 '/')으로 이동한다. 실패하면 N6 에 남아 오류를 보이고 다시 누를 수 있다.
              성공 뒤 이동하는 동안에도 다시 누르지 못하게 둔다. 저장 완료 상태 글자(디자인에 없는 초록 「보관함에 저장됨」)는 두지 않는다 */}
          <button
            type="button"
            data-testid="n6-save-button"
            onClick={handleSave}
            disabled={saveMutation.isPending || saveMutation.isSuccess}
            className="flex h-[45px] w-full items-center justify-center rounded-[6px] border border-[#eaeaea] bg-white px-8 text-[14px] font-medium tracking-[-0.42px] text-[#171717] disabled:cursor-not-allowed disabled:text-[#999]"
          >
            {saveMutation.isPending || saveMutation.isSuccess ? '저장하는 중…' : '저장하고 보관함으로 가기'}
          </button>
          {saveMutation.isError && (
            <p className="text-[12px] text-red-500" data-testid="n6-save-error">
              저장에 실패했습니다. 다시 시도해주세요.
            </p>
          )}
        </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// N6ResultView — 진입점 (Figma node 643:5523 "N6 저장")
//
// happy path: (confirm이 등록한) 최종 render task를 tasks polling으로 확인
// → done이면 deliverables/validation 조회 → export 선택·실행 → download URL
// 조회 → save. 최초 최종 렌더는 confirm 이 N6 전환과 함께 등록한다(BE release 44e7164).
// FE 는 N6 진입·새로고침·task 0건·여러 건·failed 관측 어느 경우에도 POST /render 를
// 자동으로 보내지 않는다. POST /render 는 사용자가 [다시 렌더링]을 눌렀을 때만 보낸다.
// ─────────────────────────────────────────────────────────────────

/**
 * 렌더 진행·실패 중 미리보기 — 최종 산출물과 같은 캔버스(확대·축소 포함)를 쓰되 testId 와 안내로 구분한다.
 * 이전 입력의 이미지(render.isCurrent = false)가 있으면 그 사실을 알리고, 미리보기가 없는 섹션은 자리만 둔다.
 * Figma 에 이 안내가 없어 N5 상태 안내 톤(12px · #707070 · 얇은 테두리)으로 최소 보완했다
 */
function InterimPreview({ preview }: { preview: N6InterimPreview }) {
  const messages = [
    preview.hasStale ? '최근 수정이 반영되기 전의 미리보기입니다.' : null,
    preview.hasMissing ? '미리보기가 없는 섹션이 있습니다.' : null,
  ].filter((message): message is string => message != null);
  return (
    <FinalPreview
      testId="n6-interim-preview"
      images={preview.items.map((item) => ({
        key: item.sectionId,
        url: item.url,
        alt: '최종 렌더 전 미리보기 이미지',
        missingText: '미리보기가 없습니다',
        width: item.width,
        height: item.height,
      }))}
      notice={
        <div data-testid="n6-interim-preview-notice" data-stale={preview.hasStale ? 'true' : 'false'} className="flex flex-col gap-0.5 rounded-[6px] border border-[#eaeaea] bg-white px-3 py-2 text-[12px] leading-[normal] text-[#707070]">
          <p>최종 결과물이 아닌 미리보기입니다.</p>
          {messages.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      }
    />
  );
}

/** page.tsx 의 useJobAbort 를 N6 오류 모달로 넘기는 값(N2·N4 ProcessingErrorAbort 와 같은 모양) */
export interface N6RenderAbort {
  onAbort: () => void;
  abortPending: boolean;
  abortNotice: string | null;
}

/**
 * A+ 작업의 N6(aplus/aplus-live-result.tsx) — 요청 · 상태 처리(confirm 이 등록한 최종 렌더 → /tasks → /deliverables → /export → 다운로드 → /save)는
 * 원본 N6 그대로이고 보이는 것만 바꾼다(BE #201 회신 ④).
 * - 렌더 중 · 실패 중 왼쪽: GET /preview(원본 섹션 미리보기) 대신 FE 렌더러 미리보기(interim — 최종 결과물 아님 안내 포함)
 * - 완료 뒤 왼쪽: deliverables 를 서버 순서대로 한 장씩(포함 모듈당 970×300 PNG — 비율 자리 970:300). 렌더가 끝나지 않으면(실패 포함) 산출물을 받지 않는다
 * - 산출물 행: 서버 components(csv · images) 그대로. images 는 baked/ · images/ 폴더를 담은 ZIP 이라 설명만 바꾼다(요청 값 아님)
 */
export interface N6AplusVariant {
  interim: React.ReactNode;
  descOverride: ArtifactDescOverride;
}

/** A+ 모듈 산출물 한 장의 크기(서버 결과 PNG · 비율 자리용) */
const APLUS_MODULE_PNG = { width: 970, height: 300 } as const;

export function N6ResultView({ jobId, abort, aplus }: { jobId: string; abort: N6RenderAbort; aplus?: N6AplusVariant }) {
  // page.tsx 와 같은 /tasks query 다 — 중단 요청 중에는 이 화면의 polling 도 멈춘다(늦은 실패 응답이 복귀한 N5 를 N6 로 되돌리지 않게.
  // 재조회는 useJobAbort 가 한다). page 쪽만 멈추면 이 observer 가 계속 2초마다 받는다
  const tasksQuery = useJobTasksQuery(jobId, { polling: !abort.abortPending });
  const renderMutation = useN6RenderMutation(jobId);
  const abortEnabled = isN6AbortEnabled();
  // 중단 안내는 그 중단을 누른 실패 시도에만 보인다 — 서버가 다시 렌더한 뒤 새 시도가 실패하면 이전 안내를 이어 보이지 않는다
  const [abortTaskId, setAbortTaskId] = useState<number | null>(null);

  // 현재 최종 렌더 = N6 · render · job · 현재 jobId 1건(lib/queries/n6-render-task.ts). taskId·status 로 최신을 추정하지 않는다.
  // 화면 상태는 그 task 와 작업 상태(jobStatus · userFacingStatus — 새 서버 rendering · awaiting_save · failed, 구 서버 reviewing)를
  // 함께 본다(resolveN6RenderPhase). 둘이 어긋나면 완료로 추정하지 않고 다시 조회한다(unresolved).
  const renderPhase = resolveN6RenderPhase(tasksQuery.data, jobId);
  const renderItem = renderPhase.kind === 'rendering' || renderPhase.kind === 'ready' || renderPhase.kind === 'failed' ? renderPhase.task : undefined;
  // 후보 2건 이상(invariant 위반) · 작업 상태와 어긋남 — 어느 것도 골라 진행하지 않고 다음 응답을 기다린다
  const renderAmbiguous = renderPhase.kind === 'unresolved' && renderPhase.reason !== 'none';
  const renderFailed = renderPhase.kind === 'failed';
  // 실패 화면 분기 — 정확한 errorCode(IMAGE_BOUNDARY_EXCEEDED)일 때만 경계 이탈 모달, retryable:false 만으로는 일반 실패(lib/n6/render-error.ts)
  const [boundaryErrorEnabled] = useState(isN6BoundaryErrorEnabled);
  const renderErrorView = renderPhase.kind === 'failed' ? resolveN6RenderErrorView(renderPhase.task, boundaryErrorEnabled) : null;
  const renderDone = renderPhase.kind === 'ready';

  // 0건(관측 전)·여러 건(invariant 위반)이 상한을 넘게 이어지면 무한 로딩으로 숨기지 않고 상태 확인 불가로 바꾼다.
  // polling 중단도 같은 기준이다(useJobTasksQuery) — page.tsx 와 같은 /tasks query 를 쓰므로 판단을 query 계층에 둔다
  const statusUnknown = isN6RenderStatusUnknown(jobId, tasksQuery.data, tasksQuery.dataUpdatedAt);
  useEffect(() => () => resetN6RenderStatusTracking(jobId), [jobId]);

  const isRenderRunning =
    !tasksQuery.isLoading && !tasksQuery.isError && !renderAmbiguous && !statusUnknown && !renderDone && !renderFailed;
  const headingRef = useRef<HTMLHeadingElement>(null);

  // 산출물 선택 — 렌더 중 패널과 완료 패널이 같은 값을 쓴다(렌더 중 고른 값이 완료 뒤에도 남는다). 기본은 images/ + content.csv
  const [selectedTypes, setSelectedTypes] = useState<Set<string>>(() => new Set(DEFAULT_SELECTED_TYPES));
  const toggleSelectedType = useCallback((type: string) => {
    setSelectedTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }, []);

  // render가 끝나야만 의미 있는 조회다(렌더 전 deliverables는 항상 빈 목록) —
  // validation은 계약대로 계속 불러오지만(아래 body 참고), 화면에는 쓰지 않는다.
  const deliverablesQuery = useDeliverablesQuery(jobId, { enabled: renderDone });
  // 렌더 진행·실패 중에만 기존 GET /preview 를 받는다(BE 11-26). 렌더가 끝나면 받지 않고, 아래 분기도 최종 산출물만 그린다
  // A+ 작업은 원본 섹션 미리보기(/preview)를 부르지 않는다 — FE 렌더러 미리보기를 쓴다
  const interimPreviewQuery = useN6InterimPreviewQuery(jobId, { enabled: !aplus && !renderDone && !tasksQuery.isLoading && !tasksQuery.isError });
  const validationQuery = useValidationQuery(jobId, { enabled: renderDone });

  let body: React.ReactNode;

  if (tasksQuery.isLoading) {
    body = (
      <div className="flex flex-1 items-center justify-center">
        <span className="text-[14px] text-[#999]">작업 상태를 확인하고 있습니다.</span>
      </div>
    );
  } else if (tasksQuery.isError) {
    body = (
      <div className="flex flex-1 items-center justify-center">
        <p className="text-[14px] text-red-500">
          {tasksQuery.error instanceof Error ? tasksQuery.error.message : '오류가 발생했습니다.'}
        </p>
      </div>
    );
  } else if (statusUnknown) {
    // [다시 확인]은 /tasks 재조회만 한다 — 렌더를 새로 요청하지 않는다
    body = (
      <RenderStatusUnknown onRecheck={() => void tasksQuery.refetch()} recheckPending={tasksQuery.isFetching} />
    );
  } else if (renderAmbiguous) {
    body = (
      <div className="flex flex-1 items-center justify-center" data-testid="n6-render-ambiguous">
        <p className="text-[14px] text-red-500">최종 렌더 상태를 확인하지 못했습니다. 잠시 후 다시 확인합니다.</p>
      </div>
    );
  } else if (!renderDone) {
    // 렌더 중·실패 — 같은 자리(미리보기 뷰어 + 렌더 중 패널) 위에 진행 모달 또는 오류 모달이 뜬다(Figma 1262:7603 — dim 아래 페이지가 보인다).
    // 뷰어는 기존 GET /preview 의 섹션 미리보기다(최종 산출물 아님). 서버가 이미지를 주지 않으면 비워 두고 안내만 한다(임의 이미지 금지)
    const interim = interimPreviewQuery.isSuccess ? toN6InterimPreview(interimPreviewQuery.data) : null;
    body = aplus ? (
      <div className="flex min-h-0 flex-1 gap-[clamp(24px,3.594vw,69px)]">
        <div data-testid="n6-render-preview" data-preview-state="aplus" className="relative flex min-w-0 flex-1 rounded-[8px] bg-[#f5f5f5]">
          {aplus.interim}
          {isRenderRunning && <RenderProgressOverlay percent={renderItem ? toRenderPercent(tasksQuery.data?.progress) : null} />}
        </div>
        <PendingExportPanel selected={selectedTypes} onToggle={toggleSelectedType} descOverride={aplus.descOverride} />
      </div>
    ) : (
      <div className="flex min-h-0 flex-1 gap-[clamp(24px,3.594vw,69px)]">
        <div data-testid="n6-render-preview" data-preview-state={interim ? 'shown' : interimPreviewQuery.isPending ? 'loading' : interimPreviewQuery.isError ? 'error' : 'empty'} className="relative flex min-w-0 flex-1 rounded-[8px] bg-[#f5f5f5]">
          {interim ? (
            <InterimPreview preview={interim} />
          ) : (
            !interimPreviewQuery.isPending && (
              <div data-testid="n6-interim-preview-empty" className="flex flex-1 items-center justify-center px-6 text-center text-[14px] text-[#999]">
                {interimPreviewQuery.isError ? '미리보기를 불러오지 못했습니다.' : '표시할 미리보기가 없습니다.'}
              </div>
            )
          )}
          {isRenderRunning && <RenderProgressOverlay percent={renderItem ? toRenderPercent(tasksQuery.data?.progress) : null} />}
        </div>
        <PendingExportPanel selected={selectedTypes} onToggle={toggleSelectedType} />
      </div>
    );
  } else if (deliverablesQuery.isLoading || validationQuery.isLoading) {
    body = (
      <div className="flex flex-1 items-center justify-center">
        <span className="text-[14px] text-[#999]">결과를 불러오는 중...</span>
      </div>
    );
  } else if (deliverablesQuery.isError) {
    body = (
      <div className="flex flex-1 items-center justify-center">
        <p className="text-[14px] text-red-500">
          {deliverablesQuery.error instanceof Error ? deliverablesQuery.error.message : '오류가 발생했습니다.'}
        </p>
      </div>
    );
  } else {
    const deliverables = deliverablesQuery.data?.deliverables ?? [];
    const components = deliverablesQuery.data?.components ?? [];

    body = (
      // 가로/세로 padding은 이제 상위 rail 옆 flex-col 컨테이너(px-8 pb-8 역할을
      // pr/pl/pb로 대체)가 준다 — 여기서 또 주면 이중 padding이 된다.
      //
      // 9/23 — Preview↔우측 컬럼 gap을 Figma 실측(1920 기준: preview right
      // 1335, 우측 컬럼 x 1404 → gap 69px)에 맞춰 24px 고정에서
      // clamp(24px,3.594vw,69px)로 바꿨다(69/1920≈3.594vw). 우측 컬럼은
      // shrink-0 고정폭(456px)이라 gap이 줄어도 그 폭 자체는 안 변하고,
      // FinalPreview(flex-1)만 남는 공간을 그만큼 더/덜 받는 방식이라 1536/
      // 1440에서도 레이아웃이 깨지지 않는다. transform:scale()은 쓰지 않는다.
      <div className="flex min-h-0 flex-1 gap-[clamp(24px,3.594vw,69px)]">
        <FinalPreview
          separated={!!aplus}
          images={deliverables.map((dlv, i) =>
            aplus
              ? { key: dlv.id ?? `dlv-${i}`, url: dlv.imageUrl, alt: `A+ 모듈 ${i + 1} 결과 이미지`, missingText: '이미지를 불러올 수 없습니다', ...APLUS_MODULE_PNG }
              : { key: dlv.id ?? `dlv-${i}`, url: dlv.imageUrl, alt: '번역 결과 이미지', missingText: '이미지를 불러올 수 없습니다' },
          )}
        />
        <ExportPanel jobId={jobId} components={components} selected={selectedTypes} onToggle={toggleSelectedType} descOverride={aplus?.descOverride} />
      </div>
    );
  }

  return (
    <div className="flex h-full w-full bg-white">
      {/* 본문 — 헤더 텍스트(655:6107)와 Final Preview(643:5526)가 Figma에서 같은
          x(=140)에서 시작한다. 9/23 재확인 — 이전엔 이 pl에 N5(n5-view.tsx)의
          calc(6.25vw-80px) 공식을 그대로 재사용했는데, N5와 N6는 Figma 좌측
          inset 목표 x가 서로 다르다(N5는 x=120대, N6는 x=140) — 그 결과 1920
          에서 Preview x가 120으로 20px 왼쪽으로 더 밀려 있었다(우측 gap=69는
          우연히 맞았지만 width가 1195가 아니라 1215였다). N6 전용으로
          다시 유도한다: rail(ml-9 36px + 44px폭 = 80px)을 먼저 상쇄하고,
          목표 x=140/1920=7.2917vw를 쓰면 1920에서 정확히 140-80=60px가
          나온다(그래서 상한도 40→60으로 바꿨다) — pr(3.125vw, 60px 상한)과
          gap(3.594vw, 69px 상한) 쪽은 원래도 N6 자체 실측값이라 그대로 둔다. */}
      {/* 최신 Figma(643:5523): 뷰어 x120 y72(헤더 바로 아래) 1215×948 · 패널 x1404 y72 456×948(뷰어와 같은 높이에서 시작 — 2026-11-30 디자인 결정으로 헤더 아래 24 여백 제거) · 아래 60 ·
          뷰어↔패널 69. 렌더 중·오류 시안의 x140 은 상태마다 화면이 움직일 이유가 없어 쓰지 않는다(기본 화면 x120 으로 통일).
          왼쪽은 S0 rail(80) 을 먼저 빼는 N5 와 같은 공식(1920 에서 40). 화면명은 공통 작업 헤더가 보이고 h1 은 화면 읽기·포커스 복귀용이다 */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col pt-[72px] pr-[clamp(45px,3.125vw,60px)] pb-[clamp(32px,5.56vh,60px)] pl-[clamp(0px,calc(6.25vw_-_80px),40px)]">
        <h1 ref={headingRef} tabIndex={-1} className="sr-only">
          결과물 저장
        </h1>

        {body}
      </div>
      {renderPhase.kind === 'failed' && renderErrorView && (
        <RenderErrorDialog
          variant={renderErrorView.variant}
          onRetry={() => {
            // 중단 요청 중에는 재렌더를 보내지 않는다(버튼도 잠겨 있다 — 이중 방어)
            if (abort.abortPending) return;
            renderMutation.mutate();
          }}
          retryPending={renderMutation.isPending}
          retryable={renderErrorView.showRetry}
          abortEnabled={abortEnabled}
          onAbort={() => {
            if (!abortEnabled || abort.abortPending || renderMutation.isPending) return;
            setAbortTaskId(renderPhase.task.taskId ?? null);
            abort.onAbort();
          }}
          abortPending={abort.abortPending}
          abortNotice={abortTaskId != null && abortTaskId === renderPhase.task.taskId ? abort.abortNotice : null}
          returnFocusRef={headingRef}
        />
      )}
    </div>
  );
}
