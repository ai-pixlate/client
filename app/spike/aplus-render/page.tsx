import { notFound } from 'next/navigation';

import { AplusRenderHarness } from './_components/harness';

/**
 * A+ 템플릿 렌더러 1차 개발용 검증 화면 — AI 7칸 구성 fixture(GS-01~03)를 lib/aplus 렌더러로 그린다.
 * 개발 전용이며 production 빌드에서는 404 다. 사용자 A+ 작업 진입·N5·N6 와 연결하지 않는다.
 */
export default function Page() {
  if (process.env.NODE_ENV !== 'development') {
    notFound();
  }
  return <AplusRenderHarness />;
}
