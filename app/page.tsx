import HomeView from './home/_components/home-view';

// 공개 랜딩 (Figma 1492:10051) — 서비스 첫 주소. 로그인 유지 중이면 H0(/home)로 보낸다(03_화면정의서 H0 진입 「로그인 유지 중 사이트 진입」).
// 세션 확인·랜딩·H0 이동 판단은 HomeView 한 곳이 맡는다(lib/home/view.ts).
export default function LandingPage() {
  return <HomeView route="landing" />;
}
