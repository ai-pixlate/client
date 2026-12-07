import { notFound } from 'next/navigation';

import { AplusTypesetMeasure } from './measure';

/**
 * A+ 조판 측정 개발 화면 — BE 조판 자동 조정(pipeline/aplus/typeset.py, 개발용 v1)에 FE 가 줄 수 있는 측정 결과를
 * 활성 디자인 판 렌더러 기준으로 만든다. 운영 API · 저장 구조와 연결하지 않는다. 개발 전용이며 production 빌드에서는 404 다.
 * `?fixture=GS-01` (기본) · GS-02 · GS-03 · DEV-1~4 · VCENTER(4A·7A vcenter 개발 사례). `&vcenter=1` 이면 1A·3A·4A·7A 를 세로 가운데 배치로 바꿔 잰다.
 * 4A·7A vcenter 는 개발 경로 전용 변형(devVariants)이다 — 운영 · 내부 렌더 경로에서는 그리지 않는다.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  if (process.env.NODE_ENV !== 'development') {
    notFound();
  }
  const params = await searchParams;
  return <AplusTypesetMeasure fixture={typeof params.fixture === 'string' ? params.fixture : 'GS-01'} vcenter={params.vcenter === '1'} />;
}
