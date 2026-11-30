import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

import { isInternalRenderRequestAllowed } from '@/proxy';

import { AplusRenderHost } from './_components/aplus-render-host';

export const metadata: Metadata = {
  title: 'pix/ate internal aplus render',
  robots: { index: false, follow: false },
};

/**
 * A+ 모듈 서버 렌더 전용 내부 경로(개발 구현 · BE 확인 전) — 서버 Chromium 이 FE 번들 안의 같은 A+ 렌더러·디자인 JSON 으로 모듈을 그린다.
 * 접근 판정은 /internal/typeset-render 와 같은 proxy.ts 판정 함수를 재사용한다(FE 제안 — A+ 전용 토큰 여부는 BE 확인 필요).
 * proxy matcher(/internal/:path*)가 먼저 막고, matcher 가 바뀌어도 열리지 않게 여기서 한 번 더 확인한다.
 * 사용자 화면·N5/N6 과 연결하지 않는다. 운영 공개·서버 연결은 BE 확인 전까지 하지 않는다. 사용법은 aplus-render-host.tsx 주석.
 */
export default async function Page() {
  if (!isInternalRenderRequestAllowed(await headers())) notFound();
  return <AplusRenderHost />;
}
