/**
 * A+ 공통 디자인 JSON 파일(lib/aplus/design/aplus-design-*.json)의 원래 텍스트를 TS 모듈로 옮긴다.
 *
 * 왜: 운영 이미지에는 .next · public · node_modules 만 복사되고 lib/ 는 없다(Dockerfile). 내부 경로
 * /internal/aplus-design/{designVersion}.json 이 런타임에 파일을 읽을 수 없으므로, 빌드에 들어가는 문자열로 둔다.
 * JSON.parse → JSON.stringify 재직렬화를 하지 않는다 — 파일 바이트 그대로라 sha256 이 같다.
 *
 * 실행: node scripts/generate-aplus-design-files.mjs   (디자인 JSON 을 바꾸거나 판을 추가한 뒤)
 * 대조: npm run verify:aplus 가 생성물의 text·sha256 이 실제 파일과 같은지 확인한다.
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const DIR = new URL('../lib/aplus/design/', import.meta.url);
const OUT = new URL('../lib/aplus/design/design-files.generated.ts', import.meta.url);

const files = readdirSync(DIR)
  .filter((name) => /^aplus-design-.+\.json$/.test(name))
  .sort();

const entries = files.map((name) => {
  const bytes = readFileSync(new URL(name, DIR));
  const text = bytes.toString('utf8');
  const parsed = JSON.parse(text);
  if (typeof parsed.designVersion !== 'string') throw new Error(`${name}: designVersion 없음`);
  return { version: parsed.designVersion, name, sha256: createHash('sha256').update(bytes).digest('hex'), text };
});

const seen = new Set();
for (const e of entries) {
  if (seen.has(e.version)) throw new Error(`같은 designVersion 이 두 파일에 있다: ${e.version}`);
  seen.add(e.version);
}

const body = [
  '// 자동 생성 — 직접 고치지 않는다. scripts/generate-aplus-design-files.mjs 로 다시 만든다.',
  '// 디자인 JSON 파일의 원래 텍스트(바이트 그대로)와 sha256. 내부 경로가 이 text 를 그대로 내려준다.',
  '',
  'export interface AplusDesignFile {',
  '  designVersion: string;',
  '  path: string;',
  '  sha256: string;',
  '  text: string;',
  '}',
  '',
  'export const APLUS_DESIGN_FILES: readonly AplusDesignFile[] = [',
  ...entries.map(
    (e) =>
      `  { designVersion: ${JSON.stringify(e.version)}, path: ${JSON.stringify(`lib/aplus/design/${e.name}`)}, sha256: ${JSON.stringify(e.sha256)}, text: ${JSON.stringify(e.text)} },`,
  ),
  '];',
  '',
].join('\n');

writeFileSync(OUT, body);
console.log(entries.map((e) => `${e.version}  ${e.sha256}  ${e.name}`).join('\n'));
