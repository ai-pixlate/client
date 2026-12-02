'use client';

import { AlertGlyph, CellFailureMessage } from './n5-panel';
import type { N5FitIssueKind, N5FitView } from '@/lib/n5/fit-judgement';

/**
 * 자리 맞춤 판정 표시(개발 준비 · 운영 N5 패널 미연결) — 우측 번역문 칸의 셀 상태 줄에 넣는 표시만 맡는다.
 * 상태 계산은 lib/n5/fit-judgement.ts(n5FitView)가 하고, 이 컴포넌트는 받은 view 를 그린다. 좌측 이미지 위에는 아무것도 그리지 않는다.
 *
 * - 넘침은 기존 셀 문구(CellFailureMessage overflow)를 그대로 쓴다.
 * - 겹침 · 이미지 경계 이탈 문구와 「자리 맞춤 확인 중」은 Figma 에 정의된 상태를 확인하지 못한 잠정 문구다 — 같은 셀 상태 줄 패턴
 *   (⚠ 주황 12px · 회색 원형 진행 「확인 중」, Figma 1702:11510)을 따랐다. 운영 연결 전에 Figma·PM 문구 확인이 필요하다.
 * - 판정 중에도 이전 결과를 지우지 않는다. 실패는 따로 문구를 내지 않고 로딩만 끝난다(PM 정책 — 이전 결과 유지).
 */

const PROVISIONAL_TEXT: Record<Exclude<N5FitIssueKind, 'overflow'>, string> = {
  overlap: '다른 글과 겹칩니다 — 위치를 확인하세요',
  'image-boundary': '이미지 밖으로 잘립니다 — 위치를 확인하세요',
};

export function N5FitJudgementStatus({ blockId, view }: { blockId: number; view: N5FitView }) {
  if (!view.loading && view.issues.length === 0) return null;
  return (
    <div data-testid={`n5-fit-judgement-${blockId}`} data-loading={view.loading ? 'true' : 'false'} className="flex flex-col gap-1">
      {view.issues.map((kind) =>
        kind === 'overflow' ? (
          <CellFailureMessage key={kind} kind="overflow" />
        ) : (
          <p key={kind} data-testid={`n5-fit-issue-${kind}`} className="flex items-center gap-1 text-[12px] leading-[normal] tracking-[-0.24px] text-[#ff6a38]">
            <AlertGlyph />
            {PROVISIONAL_TEXT[kind]}
          </p>
        ),
      )}
      {view.loading && (
        <span
          role="status"
          data-testid={`n5-fit-judging-${blockId}`}
          className="flex items-center gap-1 text-[12px] leading-[normal] tracking-[-0.24px] text-[#707070]"
        >
          <span aria-hidden="true" className="size-3 shrink-0 animate-spin rounded-full border border-[#999] border-t-transparent motion-reduce:animate-none" />
          자리 맞춤 확인 중
        </span>
      )}
    </div>
  );
}
