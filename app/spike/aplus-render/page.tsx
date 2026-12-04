import { notFound } from 'next/navigation';

import { AplusCompressCompare } from './_components/compress/aplus-compress-compare';
import { AplusRenderHarness } from './_components/harness';
import { AplusReviewScreen } from '@/app/_components/aplus/review/aplus-review-screen';

/**
 * A+ 템플릿 렌더러 개발용 검증 화면 — AI 7칸 구성 fixture(GS-01~03)와 FE 개발용 fixture 를 lib/aplus 렌더러로 그린다.
 * `?view=compress` 이면 2차 번역 압축 전후 렌더 비교(측정 전용)를 보인다.
 * `?view=review&fixture=GS-01` 이면 N5 A+ 모듈 검수 개발 화면(로컬 편집만 — 저장·규제 검사 미연결)을 보인다.
 * 개발 전용이며 production 빌드에서는 404 다. 사용자 A+ 작업 진입·N5·N6 라우팅과 연결하지 않는다.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  if (process.env.NODE_ENV !== 'development') {
    notFound();
  }
  const params = await searchParams;
  if (params.view === 'compress') return <AplusCompressCompare />;
  if (params.view === 'review') {
    const fixture = typeof params.fixture === 'string' ? params.fixture : 'GS-01';
    return <AplusReviewScreen key={fixture} initialFixture={fixture} />;
  }
  return <AplusRenderHarness />;
}
