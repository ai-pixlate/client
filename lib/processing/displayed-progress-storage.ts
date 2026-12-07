/**
 * 처리 화면 표시 %(lib/processing/displayed-progress.ts)의 sessionStorage 보관.
 *
 * 새로고침해도 표시 % 가 처음으로 돌아가지 않도록 같은 탭 안에서만 남긴다(30분 지나면 버린다).
 * 화면이 다음 단계로 넘어가면 hook 이 지우고, 새 처리 실행을 시작하는 요청(analyze · sections/proceed)이
 * 성공하면 그 job 의 값을 지운다 — 페이지를 떠나면서 남은 이전 실행의 값(unmount 정리가 돌지 않는다)이
 * 같은 jobId 의 다음 실행 첫 화면에 이어지지 않게 하기 위해서다(mock 은 jobId 가 항상 같다).
 * 저장소를 쓸 수 없으면(사생활 보호 모드 등) 기록 없이 그대로 동작한다.
 */

const STORAGE_PREFIX = 'pixlate:displayed-progress:';
const STORAGE_TTL_MS = 30 * 60 * 1000;

export interface StoredDisplayedProgress {
  value: number;
  ceiling: number;
}

export const n2DisplayedProgressKey = (jobId: string | number) => `n2:v1:${jobId}`;
// v3 — v2 까지는 실제 시작 전에도 표시 % 가 먼저 올랐다(최대 39). 그 값이 남아 있으면 N4 가 「시작 뒤 값」으로
// 오인하므로(n4-processing-view.tsx resumedStarted) v2 값은 이전하지 않고 읽지 않는다. v1 형식은 원래 검사에서 버려진다.
export const n4DisplayedProgressKey = (jobId: string | number) => `n4:v3:${jobId}`;

const storageKeyOf = (persistKey: string) => `${STORAGE_PREFIX}${persistKey}`;

export function readDisplayedProgress(persistKey: string, now: number): StoredDisplayedProgress | null {
  try {
    const raw = window.sessionStorage.getItem(storageKeyOf(persistKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDisplayedProgress & { savedAt: number }>;
    if (
      typeof parsed.value !== 'number' ||
      typeof parsed.ceiling !== 'number' ||
      typeof parsed.savedAt !== 'number' ||
      now - parsed.savedAt > STORAGE_TTL_MS
    ) {
      return null;
    }
    return { value: parsed.value, ceiling: parsed.ceiling };
  } catch {
    return null;
  }
}

export function writeDisplayedProgress(persistKey: string, stored: StoredDisplayedProgress): void {
  try {
    window.sessionStorage.setItem(storageKeyOf(persistKey), JSON.stringify({ ...stored, savedAt: Date.now() }));
  } catch {
    // 저장소를 쓸 수 없어도 화면 표시는 그대로 동작한다.
  }
}

export function clearDisplayedProgress(persistKey: string): void {
  try {
    window.sessionStorage.removeItem(storageKeyOf(persistKey));
  } catch {
    // 위와 같은 이유로 무시한다.
  }
}

// ── N4 실제 시작 기록 ──
// 서버 stages 에서 실제 시작(running · done · failed)을 관측했다는 기록. 표시 %(값 · 상한)와 따로 둔다 —
// 시작을 관측한 직후 표시 % 가 아직 0 일 때 새로고침해도(연속 새로고침 포함) 시작 상태를 잃지 않게 한다.
// 표시 % 를 올리는 근거로는 쓰지 않는다(상한은 이번 poll 의 stages 로만 정한다).
const n4StartMarkKey = (jobId: string | number) => `n4:v3:started:${jobId}`;

export function markN4Started(jobId: string | number): void {
  try {
    window.sessionStorage.setItem(storageKeyOf(n4StartMarkKey(jobId)), JSON.stringify({ savedAt: Date.now() }));
  } catch {
    // 저장소를 쓸 수 없어도 화면 표시는 그대로 동작한다.
  }
}

export function hasN4StartMark(jobId: string | number, now: number): boolean {
  try {
    const raw = window.sessionStorage.getItem(storageKeyOf(n4StartMarkKey(jobId)));
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { savedAt?: unknown };
    return typeof parsed.savedAt === 'number' && now - parsed.savedAt <= STORAGE_TTL_MS;
  } catch {
    return false;
  }
}

export function clearN4StartMark(jobId: string | number): void {
  clearDisplayedProgress(n4StartMarkKey(jobId));
}

/** 새 N4 실행(sections/proceed 성공 · /resume 재시작) — 이전 실행의 표시 % 와 시작 기록을 함께 지운다 */
export function clearN4ProcessingRecord(jobId: string | number): void {
  clearDisplayedProgress(n4DisplayedProgressKey(jobId));
  clearN4StartMark(jobId);
}
