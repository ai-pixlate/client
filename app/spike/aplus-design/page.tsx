import { notFound } from 'next/navigation';

import { AplusDesignCompare } from './_components/design-compare';
import { AplusDesignFrame } from './_components/design-frame';

/**
 * A+ 디자인 판 비교 개발 화면 — 활성 판(aplus-design@2026-11-30.2)과 B안 후보(candidates/aplus-design-candidate-b.json)를
 * 같은 fixture · 같은 렌더러(lib/aplus/layout.ts + app/_components/aplus/aplus-module.tsx)로 그린다.
 *
 * - 렌더러는 모듈을 불러올 때 디자인 판을 읽어 고정한다. 그래서 판마다 iframe(별도 JS 실행 환경)으로 띄우고,
 *   후보 판은 그 iframe 안에서 렌더러를 불러오기 **전에** 메모리의 디자인 값만 바꾼다(파일·활성 판·내부 렌더 경로는 그대로).
 * - `?design=active|candidate&fixture=GS-01` 은 한 판만 그리는 iframe 본문, 그 밖은 두 판 비교 화면이다.
 * - `fixture=VCENTER` · `&vcenter=1` 은 4A·7A vcenter(개발 경로 전용 변형)를 본다 — B안 후보 판에서만 그리고 활성 판은 미구현으로 둔다.
 * - 개발 전용이며 production 빌드에서는 404 다. 후보 판을 운영 판으로 활성화하지 않는다.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  if (process.env.NODE_ENV !== 'development') {
    notFound();
  }
  const params = await searchParams;
  const fixture = typeof params.fixture === 'string' ? params.fixture : 'GS-01';
  if (params.design === 'active' || params.design === 'candidate') {
    return <AplusDesignFrame design={params.design} fixture={fixture} vcenter={params.vcenter === '1'} />;
  }
  return <AplusDesignCompare fixture={fixture} vcenter={params.vcenter === '1'} />;
}
