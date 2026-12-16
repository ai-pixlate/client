# 배포

pix/ate 프론트엔드 컨테이너를 만드는 방법입니다. 기준은 v1.2.0(`main` `01f8487`)입니다.

> 이 저장소에는 CI/CD 워크플로가 없습니다. 운영 배포 인프라(도메인·인증서·로드밸런서 설정)는 이 저장소에 없으며 이 문서에서 다루지 않습니다. 아래는 저장소에 들어 있는 `Dockerfile`·`compose.yaml` 기준 설명입니다.

## 이미지 구조 (`Dockerfile`)

| 단계 | 내용 |
| --- | --- |
| `deps` | `node:22-alpine`, `npm ci` |
| `build` | 빌드 인자를 환경 변수로 고정한 뒤 `npm run build` |
| `runner` | `NODE_ENV=production`, `PORT=3000`, `HOSTNAME=0.0.0.0`, `.next`·`public`·`node_modules` 복사, `npm run start`(= `next start`) |

### 빌드 시점 값과 실행 시점 값

| 값 | 넣는 시점 | 이유 |
| --- | --- | --- |
| `BACKEND_ORIGIN` | build arg | `next.config.ts` rewrites 가 빌드 때 평가되어 라우트 manifest 에 기록됨 |
| `NEXT_PUBLIC_API_MOCKING` (기본 `disabled`) | build arg | 클라이언트 번들에 문자열로 들어감 |
| `NEXT_PUBLIC_AUTH_MODE` | build arg | 클라이언트 번들에 들어감. 인증 방식을 바꾸려면 다시 빌드 |
| `NEXT_PUBLIC_PIXLATE_FE_REVISION` | build arg | 소문자 40자 커밋 SHA 가 아니면 빌드가 멈춤(짧은 SHA·태그 불가) |
| `PIXLATE_INTERNAL_RENDER_TOKEN` | **실행 시 env 만** | 비밀값. 이미지 레이어에 남지 않도록 build arg·ENV 로 두지 않음 |

build arg 네 개는 공개 가능한 설정값이며 비밀값을 넣지 않습니다.

## 빌드 예시

아래는 v1.2.0 README 의 「Docker production build」 절을 옮긴 것입니다.

기본 production build(실백엔드 + dev-login, 소셜 버튼 비활성):

```bash
docker build \
  --build-arg BACKEND_ORIGIN=http://pixlate-api:8000 \
  --build-arg NEXT_PUBLIC_API_MOCKING=disabled \
  -t pixlate-fe .
```

session/social 인증 production build(명시적 opt-in, M1 정식 `로그아웃` 버튼 보임·임시 로그아웃 시험 버튼은 숨김):

```bash
docker build \
  --build-arg BACKEND_ORIGIN=http://pixlate-api:8000 \
  --build-arg NEXT_PUBLIC_API_MOCKING=disabled \
  --build-arg NEXT_PUBLIC_AUTH_MODE=session \
  -t pixlate-fe .
```

내부 렌더 경로(`/internal/typeset-render`, BE N6 렌더러 전용)를 쓰는 이미지는 FE revision 을 build arg 로, 토큰을 runtime env 로 넣습니다. 토큰은 이미지 레이어에 남지 않도록 build arg 로 넘기지 않습니다.

```bash
docker build \
  --build-arg BACKEND_ORIGIN=http://pixlate-api:8000 \
  --build-arg NEXT_PUBLIC_API_MOCKING=disabled \
  --build-arg NEXT_PUBLIC_PIXLATE_FE_REVISION=$(git rev-parse HEAD) \
  -t pixlate-fe .
docker run -e PIXLATE_INTERNAL_RENDER_TOKEN=<secret> -p 3000:3000 pixlate-fe
```

## compose.yaml

`compose.yaml` 은 프론트엔드 서비스 하나만 정의합니다. 외부 백엔드에 붙는 실서버 연동용이며, 호스트 포트 3001 을 컨테이너 3000 에 연결하고 `NEXT_PUBLIC_API_MOCKING` 기본값은 `disabled` 입니다. 백엔드 주소 기본값은 파일 안에 있으니 쓰는 환경에 맞게 `BACKEND_ORIGIN` 을 넘겨 덮어씁니다.

## 운영에서 막히는 경로

| 경로 | production 동작 |
| --- | --- |
| `/spike/*`, `/perf/*` | `proxy.ts` 가 404 |
| `/api/dev/perf-assets` | `NODE_ENV=development` 가 아니면 404 |
| `/internal/*` | 토큰 헤더가 맞아야 열림. 토큰 env 가 없거나, 헤더가 틀리거나, 로드밸런서를 거친 요청(`x-amzn-trace-id`)이면 404. 응답에 `Cache-Control: no-store`, `X-Robots-Tag: noindex` |

## 릴리즈 기록

| 태그 | 날짜 | 범위 |
| --- | --- | --- |
| `v1.0.0` | 2026-10-23 | 초기 Spike, 작업 생성~저장 단계의 Mock 흐름, 백엔드 API 프록시 |
| `v1.1.0` | 2026-11-24 | 보관함, 2차 통합, 로그인, 내부 렌더 경로 |
| `v1.2.0` | 2026-12-08 | 3차 통합, A+ 모듈, 일반의약품 분류, 브랜드별 보관함, 번역 근거, 판정 스위치 정리 |

각 릴리즈의 PR 목록은 GitHub Releases 에 있습니다.
