'use client';

import { useRef, useState, type RefObject } from 'react';

import {
  LIBRARY_POLICY_DISABLED,
  libraryDownloadFailureText,
  libraryExportComponents,
  libraryOutputAvailability,
  type LibraryComponentsState,
  type LibraryDownloadTarget,
  type LibraryOutputAvailability,
} from '@/lib/library/download';
import { startBrowserDownload } from '@/lib/n6/browser-download';
import { LibraryDownloadError, useDeliverablesQuery, useLibraryDownloadMutation } from '@/lib/queries/pixlate';

import { useModalDialog } from '../use-modal-dialog';
import { CompactCheckbox } from './library-controls';

// M1 보관함 - 다운로드 모달 (Figma 1056:9744, Modal 1069:11251)
//   Dim(1056:9983): viewport 전체 rgba(23,23,23,0.4)
//   Modal: 420×505, white, border #EAEAEA, radius 8, shadow 0 8 12 rgba(0,0,0,0.08),
//          pt 32 / px 20 / pb 20, 세로 gap 32, viewport 중앙
//   Header: 제목 20 SemiBold −0.4 / 설명 14 Regular −0.14, gap 8, 가운데 정렬
//   Output list: 상단 divider 후 4행, 행 = Checkbox/Compact + gap 16 + 이름(14)·설명(12 Light) gap 8 ↔
//                "개별 다운로드"(Tertiary/XS 97×24), 행 아래 divider
//                (Figma에서 첫 행만 Output Row 원본 인스턴스라 행-divider 간격 20, 나머지 3행은 16)
//   Footer: 취소(Secondary/LG) · 다운로드(Primary/LG) flex 1:1, gap 12, 높이 45
//
// 다운로드(F-LST-06 · lib/library/download.ts): 작업 하나 — GET /deliverables 로 서버가 활성이라 한 구성요소만 고를 수 있고,
//   Footer [다운로드](고른 산출물 묶음)와 행별 [개별 다운로드](그 산출물 하나) 모두 POST /export → GET 다운로드 링크 → 브라우저 기본 다운로드.
//   첫 다운로드 POST(완료 기록)는 쓰지 않는다(저장된 작업 · saved_at 불변). 실패는 단계별 한 줄 안내(Figma 에 없는 상태 — 최소 보완).
// 여러 작업 — 묶음 다운로드 계약이 없어 받지 않고 알린다(반복 자동 다운로드 · 브라우저 ZIP 으로 대신하지 않는다).
// 닫기 X와 backdrop 클릭 닫기는 Figma에 없어 두지 않는다 — 취소 버튼과 Escape로만 닫는다.
//
// PSD · HTML 은 정책상 비활성(PSD 비활성 · HTML 이후 — PM 12-01) — checkbox disabled, 텍스트 흐림, 요청에 넣지 않는다.

const OUTPUTS = [
  { key: 'images', name: 'images/', description: '번역이 적용된 최종 이미지 묶음' },
  { key: 'html', name: 'HTML', description: '편집 가능한 HTML 결과물' },
  { key: 'csv', name: 'content.csv', description: '원문 · 번역문 · 판정 정보를 포함한 CSV' },
  { key: 'psd', name: 'PSD', description: '레이어 편집이 가능한 PSD 산출물' },
] as const;

type OutputKey = (typeof OUTPUTS)[number]['key'];

/** 표시 순서(Figma) — 요청 구성요소도 이 순서로 보낸다 */
const OUTPUT_ORDER: OutputKey[] = OUTPUTS.map((o) => o.key);

/** 처음 선택 images/ · content.csv(PM 12-03 · Figma 2114:49551). 서버 export 기본값이 아니다 — 받을 수 없는 산출물은 체크로 보이지 않는다 */
const INITIAL_OUTPUTS: OutputKey[] = ['images', 'csv'];

const DISABLED_CLASS = 'disabled:cursor-not-allowed disabled:opacity-40';

export function LibraryDownloadModal({
  target,
  onClose,
  returnFocusRef,
  fallbackFocusRef,
}: {
  /** 현재 검색 · 필터 결과 안의 선택(libraryDownloadTarget) — 하나일 때만 내려받는다 */
  target: LibraryDownloadTarget;
  onClose: () => void;
  /** 닫힌 뒤 포커스를 돌려줄 곳(모달을 연 다운로드 버튼). */
  returnFocusRef: RefObject<HTMLElement | null>;
  /** returnFocusRef가 사라졌거나 비활성일 때의 대체 위치(화면 제목, tabIndex -1). */
  fallbackFocusRef: RefObject<HTMLElement | null>;
}) {
  const [checked, setChecked] = useState<Set<OutputKey>>(() => new Set(INITIAL_OUTPUTS));
  const dialogRef = useRef<HTMLDivElement>(null);

  const jobId = target.kind === 'single' ? target.jobId : null;
  const deliverablesQuery = useDeliverablesQuery(jobId == null ? '' : String(jobId), { enabled: jobId != null });
  const componentsState: LibraryComponentsState =
    jobId == null || deliverablesQuery.isPending
      ? { kind: 'loading' }
      : deliverablesQuery.isError
        ? { kind: 'failed' }
        : { kind: 'loaded', components: deliverablesQuery.data?.components ?? [] };
  const availabilityOf = (key: OutputKey): LibraryOutputAvailability =>
    jobId == null && !LIBRARY_POLICY_DISABLED.has(key) ? 'unavailable' : libraryOutputAvailability(key, componentsState);
  const exportComponents = jobId == null ? [] : libraryExportComponents(OUTPUT_ORDER, checked, componentsState);

  // 창 하나의 요청 잠금 — 묶음 · 행별 다운로드가 함께 쓴다. 한 번에 export 하나만(같은 작업에 겹친 내보내기를 만들지 않는다).
  // ref 는 같은 틱의 연속 클릭을, state 는 버튼 비활성을 맡는다. 창이 닫히거나 대상이 바뀌면 창이 새로 만들어져 잠금 · 결과가 함께 사라진다
  const lockRef = useRef(false);
  const [locked, setLocked] = useState(false);
  const lock: DownloadLock = {
    locked,
    acquire: () => {
      if (lockRef.current) return false;
      lockRef.current = true;
      setLocked(true);
      return true;
    },
    release: () => {
      lockRef.current = false;
      setLocked(false);
    },
  };

  const bulk = useLibraryDownloadMutation(jobId);
  const bulkError = bulk.error instanceof LibraryDownloadError ? libraryDownloadFailureText(bulk.error.failure) : null;
  const startBulk = () => {
    if (exportComponents.length === 0 || !lock.acquire()) return;
    bulk.mutate(exportComponents, {
      onSuccess: (link) => startBrowserDownload(link.url ?? undefined, link.fileName ?? undefined),
      onSettled: lock.release,
    });
  };

  // 배경 inert · focus trap · Escape 닫기 · 배경 스크롤 막기 · 닫힌 뒤 포커스 복귀(다운로드 버튼, 없으면 화면 제목)
  useModalDialog(dialogRef, { onClose, returnFocusRef, fallbackFocusRef });

  const toggle = (key: OutputKey) => {
    if (availabilityOf(key) !== 'available') return;
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div data-testid="library-download-dim" className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(23,23,23,0.4)]">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-download-title"
        aria-describedby="library-download-description"
        tabIndex={-1}
        data-testid="library-download-modal"
        className="flex w-[420px] max-w-[calc(100vw-32px)] flex-col items-center gap-8 rounded-[8px] border border-[#eaeaea] bg-white px-5 pt-8 pb-5 shadow-[0_8px_12px_rgba(0,0,0,0.08)] outline-none"
      >
        <div className="flex w-full flex-col items-center gap-2 leading-[normal] whitespace-nowrap">
          <h2 id="library-download-title" className="text-[20px] leading-[24px] font-semibold tracking-[-0.4px] text-[#171717]">
            해당 작업을 다운로드할까요?
          </h2>
          <p id="library-download-description" className="text-[14px] leading-[17px] tracking-[-0.14px] text-[#707070]">
            선택된 산출물을 다운로드합니다.
          </p>
        </div>

        <div className="flex w-full flex-col gap-4">
          <div className="h-px w-full bg-[#eaeaea]" />
          {OUTPUTS.map((output, i) => (
            <OutputRow
              key={output.key}
              jobId={jobId}
              output={output}
              checked={checked.has(output.key)}
              availability={availabilityOf(output.key)}
              lock={lock}
              onToggle={() => toggle(output.key)}
              dividerGapClass={i === 0 ? 'gap-5' : 'gap-4'}
            />
          ))}
        </div>

        {/* 상태 안내(Figma 에 없는 상태 — 최소 보완, 기존 한 줄 안내 글자 체계) */}
        {target.kind === 'multiple' && (
          <p role="status" data-testid="library-download-multiple-notice" className="w-full text-center text-[12px] leading-[normal] tracking-[-0.24px] text-[#707070]">
            여러 작업을 한 번에 내려받는 기능은 준비 중입니다. 작업을 하나만 선택해 주세요.
          </p>
        )}
        {jobId != null && componentsState.kind === 'failed' && (
          <p role="alert" data-testid="library-download-components-failed" className="flex w-full items-center justify-center gap-2 text-[12px] leading-[normal] tracking-[-0.24px] text-[#e5484d]">
            산출물 정보를 불러오지 못했습니다.
            <button type="button" onClick={() => void deliverablesQuery.refetch()} data-testid="library-download-components-retry" className="text-[#171717] underline underline-offset-2">
              다시 불러오기
            </button>
          </p>
        )}
        {bulkError && (
          <p role="alert" data-testid="library-download-error" className="w-full text-center text-[12px] leading-[normal] tracking-[-0.24px] text-[#e5484d]">
            {bulkError}
          </p>
        )}

        <div className="flex w-full items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            data-testid="library-download-cancel"
            className="flex h-[45px] min-w-0 flex-1 items-center justify-center rounded-[6px] border border-[#eaeaea] bg-white px-8"
          >
            <span className="px-3 text-[14px] leading-[17px] font-medium tracking-[-0.42px] whitespace-nowrap text-[#171717]">취소</span>
          </button>
          <button
            type="button"
            disabled={exportComponents.length === 0 || lock.locked}
            onClick={startBulk}
            aria-busy={bulk.isPending || undefined}
            data-testid="library-download-confirm"
            className={`flex h-[45px] min-w-0 flex-1 items-center justify-center rounded-[6px] bg-[#171717] px-8 ${DISABLED_CLASS}`}
          >
            <span className="px-3 text-[14px] leading-[17px] font-medium tracking-[-0.42px] whitespace-nowrap text-white">
              {bulk.isPending ? '내려받는 중' : '다운로드'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface DownloadLock {
  locked: boolean;
  /** 잡았으면 true — 이미 다른 요청이 진행 중이면 false */
  acquire: () => boolean;
  release: () => void;
}

function OutputRow({
  jobId,
  output,
  checked,
  availability,
  lock,
  onToggle,
  dividerGapClass,
}: {
  jobId: number | null;
  output: (typeof OUTPUTS)[number];
  checked: boolean;
  availability: LibraryOutputAvailability;
  lock: DownloadLock;
  onToggle: () => void;
  dividerGapClass: 'gap-5' | 'gap-4';
}) {
  const inputId = `library-download-output-${output.key}`;
  // 텍스트 흐림은 정책 비활성(PSD · HTML)만 — 서버 상태를 기다리거나 받을 수 없는 산출물은 checkbox · 버튼만 막는다
  const disabled = availability === 'policy-disabled';
  const usable = availability === 'available';
  // 행별 개별 다운로드 — 그 산출물 하나로 POST /export → GET 링크(묶음과 별개 mutation)
  const single = useLibraryDownloadMutation(jobId);
  const rowError = single.error instanceof LibraryDownloadError ? libraryDownloadFailureText(single.error.failure) : null;
  const startSingle = () => {
    if (!usable || !lock.acquire()) return;
    single.mutate([output.key], {
      onSuccess: (link) => startBrowserDownload(link.url ?? undefined, link.fileName ?? undefined),
      onSettled: lock.release,
    });
  };
  return (
    <div data-testid={`library-download-row-${output.key}`} className={`flex w-full flex-col ${dividerGapClass}`}>
      <div className="flex w-full items-center gap-4">
        <CompactCheckbox id={inputId} checked={checked && usable} disabled={!usable} onChange={onToggle} testId={inputId} />
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
          {/* 비활성 행 텍스트 색은 N6 ArtifactRow와 같다(#999 / #B8B8B8). */}
          <label
            htmlFor={inputId}
            className={`flex min-w-0 flex-col gap-2 leading-[normal] ${usable ? 'cursor-pointer' : 'cursor-not-allowed'}`}
          >
            <span className={`text-[14px] leading-[17px] tracking-[-0.14px] ${disabled ? 'text-[#999]' : 'text-[#171717]'}`}>
              {output.name}
            </span>
            <span className={`text-[12px] leading-[14px] font-light tracking-[-0.48px] ${disabled ? 'text-[#b8b8b8]' : 'text-[#707070]'}`}>
              {output.description}
            </span>
          </label>
          {/* Button Tertiary/XS(57:1572) 97×24 — 그 산출물 하나만 내려받는다. 정책 비활성(PSD · HTML)은 같은 칸에 「준비 중」만 둔다(Figma 2114:49551 · N6 와 같은 글자) */}
          {disabled ? (
            <div data-testid={`library-download-coming-soon-${output.key}`} className="flex h-6 w-[97px] shrink-0 items-center justify-center">
              <span className="text-center text-[12px] leading-[normal] font-light tracking-[-0.04em] whitespace-nowrap text-[#999]">준비 중</span>
            </div>
          ) : (
            <button
              type="button"
              disabled={!usable || lock.locked}
              onClick={startSingle}
              aria-busy={single.isPending || undefined}
              aria-label={`${output.name} 개별 다운로드`}
              data-testid={`library-download-single-${output.key}`}
              className={`flex h-6 w-[97px] shrink-0 items-center justify-center gap-0.5 rounded-[4px] bg-white px-2.5 py-[5px] ${DISABLED_CLASS}`}
            >
              <span className="px-0.5 text-[12px] leading-[14px] tracking-[-0.24px] whitespace-nowrap text-[#171717]">개별 다운로드</span>
            </button>
          )}
        </div>
      </div>
      {rowError && (
        <p role="alert" data-testid={`library-download-single-error-${output.key}`} className="pl-9 text-[12px] leading-[normal] tracking-[-0.24px] text-[#e5484d]">
          {rowError}
        </p>
      )}
      <div className="h-px w-full bg-[#eaeaea]" />
    </div>
  );
}
