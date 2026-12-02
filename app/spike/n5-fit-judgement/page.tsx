import { notFound } from 'next/navigation';

import { N5FitJudgementSpike } from './spike';

/**
 * N5 자리 맞춤 판정 표시 개발 화면 — lib/n5/fit-judgement.ts 의 개발용 시나리오 6건을 표시 컴포넌트로 그린다.
 * 서버·Mock API 를 부르지 않는다. 개발 전용이며 production 빌드에서는 404 다. 운영 N5 화면과 연결하지 않는다.
 */
export default function Page() {
  if (process.env.NODE_ENV !== 'development') {
    notFound();
  }
  return <N5FitJudgementSpike />;
}
