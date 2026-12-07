'use client';

import { SHOW_INPAINT_RESIDUAL_BADGE, getSignalTone, toEvidenceHref } from '@/lib/n5/adapter';
import type { SectionStatusViewModel, SignalBadge, SignalTone } from '@/lib/n5/adapter';
import { TaskRetryButton } from './n5-task-retry';

// ─────────────────────────────────────────────────────────────────
// N5 오류 표시 공용 조각(Figma 388:3814). 상태 정의는 lib/n5/adapter.ts가 맡고 여기는 그리기만 한다.
// - SignalRows: block 번호 아래 [라벨] 사유 행(1244:8031)
// - PanelSectionStatus / CanvasSectionStatus: Section 태그 아래 상태(1244:8444)
// - 다시 시도 버튼: n5-task-retry.tsx TaskRetryButton(API-JOB-06 연결)
// block signal과 section 상태는 위치와 데이터가 달라 섞지 않는다.
// ─────────────────────────────────────────────────────────────────

const TONE_TAG_CLASS: Record<SignalTone, string> = {
  warning: 'bg-[#fff0eb] text-[#ff6a38]',
  neutral: 'bg-[#f5f5f5] text-[#171717]',
};

const TONE_REASON_CLASS: Record<SignalTone, string> = {
  warning: 'text-[#ff6a38]',
  neutral: 'text-[#707070]',
};

/** Figma Tag/Status — h26, radius 6, 글자 12/14. fixedWidth는 패널의 라벨 칸 정렬용 최소 폭 70 */
export function StatusTag({ tone, fixedWidth = false, children }: { tone: SignalTone; fixedWidth?: boolean; children: React.ReactNode }) {
  return (
    <span
      className={`flex h-[26px] shrink-0 items-center justify-center rounded-[6px] px-2 text-[12px] leading-[14px] whitespace-nowrap ${
        fixedWidth ? 'min-w-[70px]' : ''
      } ${TONE_TAG_CLASS[tone]}`}
    >
      {children}
    </span>
  );
}

/** Figma Badge — h24, 6px 점 + 12px 글자(N3 포함 섹션 판정) */
function VerdictBadge({ label }: { label: string }) {
  return (
    <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-[6px] border border-[#ff6a38] bg-[#fff0eb] px-2 text-[12px] leading-[normal] tracking-[-0.02em] whitespace-nowrap text-[#ff6a38]">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-[#ff6a38]" />
      {label}
    </span>
  );
}

/**
 * 다시 시도 버튼(Figma Button h24). API-JOB-06(/tasks/{taskId}/retry)의 공개 계약은 x-screen이 N2·N4라 N5에서 호출할 수
 * 있다고 단정할 수 없다 — BE 계약이 확인될 때까지 비활성으로 두고 요청을 보내지 않는다.
 */
/** 미확인 조건 머리말 — 계약 설명(「확인할 조건 목록」)을 따른 임시 문구. PM 최종 문구가 오면 여기만 바꾼다 */
const UNVERIFIED_CONDITIONS_LABEL = '확인할 조건';

export function SignalRows({ badges, testIdPrefix }: { badges: SignalBadge[]; testIdPrefix: string }) {
  if (badges.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {badges.map((badge, i) => {
        const tone = getSignalTone(badge.code, badge.regulationVerdict);
        const evidenceHref = toEvidenceHref(badge.evidenceUrl);
        return (
          // key 는 code 만이 아니라 순서·판정 유형을 함께 쓴다 — 같은 code 의 금지·조건부 칩이 서로를 덮지 않는다
          <div
            key={`${badge.code}-${badge.regulationVerdict ?? 'none'}-${i}`}
            data-testid={`${testIdPrefix}-${badge.code}`}
            data-regulation-verdict={badge.code === 'prohibited_expression' ? (badge.regulationVerdict ?? 'common') : undefined}
            className="flex items-start gap-2"
          >
            <StatusTag tone={tone} fixedWidth>{badge.label}</StatusTag>
            {(badge.reason || badge.basisArticle || evidenceHref || badge.judgmentReason || badge.unverifiedConditions.length > 0) && (
            <div className="flex min-w-0 flex-1 flex-col">
            {/* 규칙 사유(reason) — 사유가 없어도 서버가 준 조문·근거 주소가 있으면 그 근거만 보인다(문장을 지어내지 않는다) */}
            {(badge.reason || badge.basisArticle || evidenceHref) && (
              <p className={`min-w-0 flex-1 py-1.5 break-keep text-[12px] leading-[normal] font-light [overflow-wrap:anywhere] ${TONE_REASON_CLASS[tone]}`}>
                {badge.reason}
                {badge.basisArticle ? (badge.reason ? ` (${badge.basisArticle})` : badge.basisArticle) : ''}
                {/* 근거 [보기] — Figma 1860:41892(번역근거 줄의 [보기]: 12 Regular · #999 · 밑줄). 서버 evidenceUrl 이 있을 때만 새 탭으로 연다(N3 판정 카드와 같은 규칙) */}
                {evidenceHref && (
                  <>
                    {' '}
                    <a
                      href={evidenceHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="n5-signal-evidence-link"
                      aria-label={badge.basisArticle ? `${badge.basisArticle} 근거 보기(새 창)` : '근거 보기(새 창)'}
                      onClick={(event) => event.stopPropagation()}
                      className="font-normal tracking-[-0.12px] whitespace-nowrap text-[#999] underline hover:text-[#171717] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff6a38]"
                    >
                      [보기]
                    </a>
                  </>
                )}
              </p>
            )}
            {/* LLM 판단 이유(judgmentReason) — 규칙 사유와 따로 한 줄. 출처(규칙 · LLM) 라벨은 붙이지 않는다(BE 12-08 확정 계약) */}
            {badge.judgmentReason && (
              <p
                data-testid={`${testIdPrefix}-${badge.code}-judgment-reason`}
                className={`min-w-0 py-1.5 break-keep text-[12px] leading-[normal] font-light [overflow-wrap:anywhere] ${TONE_REASON_CLASS[tone]}`}
              >
                {badge.judgmentReason}
              </p>
            )}
            {/* 미확인 조건(unverifiedConditions) — 판단 이유와 따로. 빈 배열이면 숨긴다. 서버 순서 그대로 */}
            {badge.unverifiedConditions.length > 0 && (
              <div data-testid={`${testIdPrefix}-${badge.code}-conditions`} className="flex flex-col gap-0.5 py-1.5 text-[12px] leading-[normal] font-light text-[#707070]">
                <span>{UNVERIFIED_CONDITIONS_LABEL}</span>
                <ul className="flex list-disc flex-col gap-0.5 pl-4 break-keep [overflow-wrap:anywhere]">
                  {badge.unverifiedConditions.map((condition, ci) => (
                    <li key={`${ci}-${condition}`}>{condition}</li>
                  ))}
                </ul>
              </div>
            )}
            </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const STAGE_LABELS = { render: '렌더링', inpaint: '인페인팅' } as const;

function PreviewNotice({
  status,
  testIdPrefix,
  showUpdateRetry,
  updateRetryBlockedReason,
}: {
  status: SectionStatusViewModel;
  testIdPrefix: string;
  /** N5 재렌더 실패의 [미리보기 다시 시도] — 같은 task 를 이 섹션의 블록 칸이 이미 보이면 false(버튼을 두 번 내지 않는다) */
  showUpdateRetry: boolean;
  /** [미리보기 다시 시도]를 막는 사유 — 이 섹션에 저장하지 않은 초안이 있을 때(PM 12-02) */
  updateRetryBlockedReason?: string | null;
}) {
  if (!status.previewNotice) return null;
  return (
    <div data-testid={`${testIdPrefix}-notice`} data-input-error-code={status.previewInputErrorCode ?? undefined} className="flex items-center gap-2">
      <StatusTag tone="neutral">{status.previewNotice}</StatusTag>
      {showUpdateRetry && status.previewUpdateRetry && (
        <TaskRetryButton
          label="미리보기 다시 시도"
          testId={`${testIdPrefix}-preview-retry`}
          target={status.previewUpdateRetry}
          blockedReason={updateRetryBlockedReason}
        />
      )}
    </div>
  );
}

/**
 * Section 상태 행(Figma 1244:8444 Frame 626·627) — 실패 / 되살림·판정 배지 / 품질. 좌측 canvas(650)와 우측 패널(433)이 같이
 * 쓴다. 좌측은 gap 8에 한 줄(이미지 위 공간이 행 수로 정해진다)이고 태그가 내용 폭이다. 우측은 gap 4로 줄을 바꾸고 실패 태그가
 * 라벨 칸(70)이다.
 */
function SectionStatusRows({
  status,
  variant,
  testIdPrefix,
  trackedRerenderTaskIds,
  previewRetryBlockedReason,
}: {
  status: SectionStatusViewModel;
  variant: 'canvas' | 'panel';
  testIdPrefix: string;
  trackedRerenderTaskIds?: ReadonlySet<number>;
  previewRetryBlockedReason?: string | null;
}) {
  const hasTagRow = status.restoredInN3 || status.verdictLabels.length > 0;
  return (
    <>
      {/* 실행 실패 · 되살린 섹션 · 판정 배지는 좌측 뷰어에만 둔다(최신 Figma) — 우측 패널은 같은 행을 다시 그리지 않는다 */}
      {variant === 'canvas' && status.failedStages.length > 0 && (
        <div data-testid={`${testIdPrefix}-failed`} className="flex h-[26px] items-center gap-2">
          <StatusTag tone="warning">실행 실패</StatusTag>
          {status.failedStages.map((stage) => (
            <span key={stage} className="text-[12px] leading-[normal] font-light tracking-[-0.04em] whitespace-nowrap text-[#ff6a38]">
              {STAGE_LABELS[stage]}
            </span>
          ))}
          {/* 인페인팅은 재시도 계약이 없어 버튼을 내지 않는다 */}
          {status.failedStages.includes('render') && (
            <TaskRetryButton label="렌더링 다시 시도" testId={`${testIdPrefix}-render-retry`} target={status.renderRetry} />
          )}
        </div>
      )}
      {variant === 'canvas' && hasTagRow && (
        <div data-testid={`${testIdPrefix}-tags`} className={`flex items-center ${variant === 'canvas' ? 'gap-2' : 'flex-wrap gap-1'}`}>
          {/* 되살린 섹션은 배지 하나 — 「되살린 섹션 · 채널 정책」(대표 사유 · 12/3 지시). 사유를 모르면 앞말만 */}
          {status.restoredInN3 ? (
            <StatusTag tone="neutral">{['되살린 섹션', ...status.verdictLabels.slice(0, 1)].join(' · ')}</StatusTag>
          ) : (
            status.verdictLabels.map((label) => <VerdictBadge key={label} label={label} />)
          )}
        </div>
      )}
      {/* 인페인팅 잔존율 배지(처리 실패 · 품질 주의)는 이후 범위 — 값은 받아 두고 보이지 않는다 */}
      {SHOW_INPAINT_RESIDUAL_BADGE && status.warningLabel && (
        <div className="flex">
          <StatusTag tone="neutral">{status.warningLabel}</StatusTag>
        </div>
      )}
      {/* 미리보기 안내(최신 아님·없음·입력 오류·다시 불러오는 중) — 기존 중립 태그 행을 그대로 쓴다(Figma 에 이 문구 표본은 없다).
          입력 오류 원래 코드는 화면 문구가 아니라 data 속성으로만 남긴다. canvas 는 이 행 대신 N5PreviewStatusSlot 에 보인다 */}
      {variant === 'panel' && (
        <PreviewNotice
          status={status}
          testIdPrefix={testIdPrefix}
          showUpdateRetry={status.previewUpdateRetry != null && !trackedRerenderTaskIds?.has(status.previewUpdateRetry.taskId)}
          updateRetryBlockedReason={previewRetryBlockedReason}
        />
      )}
    </>
  );
}

/** 우측 패널 — Section 태그 아래(16), block 목록 시작 전(28). 행 간격 4 */
export function PanelSectionStatus({
  sectionOrder,
  status,
  trackedRerenderTaskIds,
  previewRetryBlockedReason,
}: {
  sectionOrder: number;
  status: SectionStatusViewModel;
  /** 이 화면에서 저장해 블록 칸이 추적 중인 재렌더 task — 그 칸이 실패 문구와 [미리보기 다시 시도]를 보인다 */
  trackedRerenderTaskIds?: ReadonlySet<number>;
  /** 이 섹션에 저장하지 않은 초안이 있으면 [미리보기 다시 시도]를 막는 사유(PM 12-02) */
  previewRetryBlockedReason?: string | null;
}) {
  const prefix = `n5-section-status-${sectionOrder}`;
  return (
    <div data-testid={prefix} className="flex w-full flex-col gap-1">
      {status.progressLabel && (
        <div data-testid={`${prefix}-progress`} className="flex">
          <StatusTag tone="neutral">{status.progressLabel}</StatusTag>
        </div>
      )}
      <SectionStatusRows
        status={status}
        variant="panel"
        testIdPrefix={prefix}
        trackedRerenderTaskIds={trackedRerenderTaskIds}
        previewRetryBlockedReason={previewRetryBlockedReason}
      />
      <SignalRows badges={status.signals} testIdPrefix={`${prefix}-signal`} />
    </div>
  );
}

/** 좌측 canvas — Section 태그 아래(16), 이미지 위(4). 폭 650. 호출부가 이미지 위 공간을 실제로 비운다 */
export function CanvasSectionStatus({ status }: { status: SectionStatusViewModel }) {
  return (
    <div data-testid="n5-canvas-section-status" className="flex w-[650px] flex-col gap-1">
      <SectionStatusRows status={status} variant="canvas" testIdPrefix="n5-canvas-section-status" />
    </div>
  );
}

/**
 * 좌측 canvas section 의 미리보기 상태 자리 — section 위에 absolute 로 얹어 문서 흐름 높이를 바꾸지 않는다.
 * 상태가 생기고 사라져도 viewer·section·block 위치가 그대로다. 비어 있어도 항상 둔다(자리 고정).
 * 지금은 기존 임시 안내(previewNotice)를 기존 중립 태그로 보인다 — 자리 맞춤·넘침 판정 상태 디자인이 오면 이 안쪽만 바꾼다.
 * 클릭은 아래 block·section 으로 그대로 넘긴다. block 번호 핀(block 왼쪽 위)·제외하기(오른쪽 위)를 가리지 않게 왼쪽 아래에 둔다(임시 위치).
 */
export function N5PreviewStatusSlot({ sectionId, status }: { sectionId: number; status: SectionStatusViewModel | undefined }) {
  return (
    <div
      data-testid={`n5-preview-status-slot-${sectionId}`}
      className="pointer-events-none absolute bottom-2 left-2 z-10 flex max-w-[calc(100%-16px)] flex-col items-start gap-1"
    >
      {/* 클릭을 아래로 넘기는 자리라 버튼은 두지 않는다 — 재시도는 우측 패널 안내 행·블록 칸에 있다 */}
      {status && <PreviewNotice status={status} testIdPrefix="n5-canvas-section-status" showUpdateRetry={false} />}
    </div>
  );
}
