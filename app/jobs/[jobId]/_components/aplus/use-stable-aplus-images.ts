'use client';

import { useCallback, useMemo, useRef, useState } from 'react';

import type { AplusPublicResult } from '@/lib/aplus/public-response';

import { useStableSectionImages } from '../n5/use-stable-section-images';

// ─────────────────────────────────────────────────────────────────
// A+ 공개 이미지(A11 images[].url — 서명 URL, 조회마다 바뀐다)를 원본 N5 섹션 이미지와 같은 방식으로 붙든다(use-stable-section-images).
// - 같은 이미지 슬롯 · 같은 파일 정보면 지금 보이는 URL 을 그대로 둔다(서버 측정 재조회 2초마다 이미지를 다시 받지 않는다).
//   오래 보인 URL 은 같은 이미지의 새 URL 을 먼저 받은 뒤 조용히 바꾼다(그 훅의 만료 전 교체).
// - 이미지를 받지 못하면(만료 등) 그 슬롯을 다시 받을 대상으로 표시하고 결과 판을 다시 조회한다(기존 재조회 방식 · 10초에 한 번).
//   새 URL 을 받으면 그때 바꾼다. URL 을 저장하거나 지어내지 않는다.
// ─────────────────────────────────────────────────────────────────

const REFETCH_GAP_MS = 10_000;

const slotKey = (moduleId: unknown, imageSlotId: unknown) => `${String(moduleId)}:${String(imageSlotId)}`;

export function useStableAplusImages(result: AplusPublicResult | null, refetch: () => void) {
  const [epochs, setEpochs] = useState<ReadonlyMap<string, number>>(() => new Map());
  const requests = useMemo(
    () =>
      (result?.modules ?? []).flatMap((m) =>
        m.images.map((im) => {
          const key = slotKey(m.moduleId, im.imageSlotId);
          return { key, identity: `aplus:${key}:${im.fieldPath ?? ''}:${im.width ?? ''}x${im.height ?? ''}:${im.cutout ?? ''}:${im.sha256 ?? ''}#${epochs.get(key) ?? 0}`, url: im.url };
        }),
      ),
    [result, epochs],
  );
  const shown = useStableSectionImages(requests);
  const stable = useMemo(() => {
    if (!result) return null;
    return {
      ...result,
      modules: result.modules.map((m) => ({ ...m, images: m.images.map((im) => ({ ...im, url: shown.get(slotKey(m.moduleId, im.imageSlotId))?.url ?? im.url })) })),
    };
  }, [result, shown]);

  const lastRefetchRef = useRef(0);
  // 한 URL 의 실패는 한 번만 처리한다 — 서버가 같은(만료된) URL 을 다시 주어도 재조회를 반복하지 않는다
  const reportedRef = useRef(new Set<string>());
  /** 이미지 load 실패(캡처 단계 error · 이미 실패한 채 붙은 img) — 그 URL 의 슬롯을 다시 받을 대상으로 두고 결과 판을 다시 조회한다 */
  const onImageError = useCallback(
    (src: string) => {
      if (reportedRef.current.has(src)) return;
      const key = [...shown].find(([, v]) => v.url === src)?.[0];
      if (!key) return;
      reportedRef.current.add(src);
      setEpochs((prev) => new Map(prev).set(key, (prev.get(key) ?? 0) + 1));
      const now = Date.now();
      if (now - lastRefetchRef.current < REFETCH_GAP_MS) return;
      lastRefetchRef.current = now;
      refetch();
    },
    [shown, refetch],
  );
  return { result: stable, onImageError };
}
