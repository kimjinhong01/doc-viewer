// 런타임에 필요한 정적 리소스를 public/ 에 복사한다.
// - pdf.js: 한글 CMap, 표준 폰트, wasm 디코더
// - 문서용 대체 한글 글꼴: 휴대폰에는 바탕·명조 계열 한글 글꼴이 없어서 문서가 전부 기본 고딕으로
//   바뀌어 보이므로, 무료(OFL) 글꼴을 앱에 넣어 둔다. 글자 범위별로 잘게 나뉜 파일이라
//   웹에서는 문서에 실제로 쓰인 글자 조각만 내려받는다. (src/core/fonts.js 참고)
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const modules = join(root, 'node_modules');

// pdf.js
{
  const src = join(modules, 'pdfjs-dist');
  const dest = join(root, 'public', 'pdfjs');
  for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    const from = join(src, dir);
    if (!existsSync(from)) continue;
    mkdirSync(dest, { recursive: true });
    cpSync(from, join(dest, dir), { recursive: true });
  }
  console.log('pdf.js assets copied →', dest);
}

// 대체 글꼴 (이름은 rhwp 가 만드는 SVG 의 font-family 목록에 들어 있는 이름과 같아야 한다)
{
  const FONTS = [
    { pkg: 'nanum-myeongjo', family: 'Nanum Myeongjo', weights: [400, 700] }, // 바탕·명조 계열
    { pkg: 'noto-sans-kr', family: 'Noto Sans KR', weights: [400, 700] }, // 고딕·돋움 계열
  ];
  const dest = join(root, 'public', 'fonts');
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(join(dest, 'files'), { recursive: true });

  let css = '/* 자동 생성: scripts/copy-assets.mjs */\n';
  let files = 0;
  for (const { pkg, family, weights } of FONTS) {
    const base = join(modules, '@fontsource', pkg);
    for (const w of weights) {
      const text = readFileSync(join(base, `${w}.css`), 'utf8');
      for (const block of text.match(/@font-face\s*{[^}]*}/g) ?? []) {
        const file = block.match(/url\(\.\/files\/([^)]+\.woff2)\)/)?.[1];
        const range = block.match(/unicode-range:\s*([^;]+);/)?.[1];
        // 번호 붙은 조각(한글·한자·CJK 기호)만 넣는다. 영문(latin 등)은 기기 글꼴로 그린다.
        if (!file || !new RegExp(`-\\d+-${w}-normal\\.woff2$`).test(file)) continue;
        copyFileSync(join(base, 'files', file), join(dest, 'files', file));
        files++;
        css +=
          `@font-face{font-family:'${family}';font-style:normal;font-weight:${w};font-display:swap;` +
          `src:url(files/${file}) format('woff2');${range ? `unicode-range:${range.trim()};` : ''}}\n`;
      }
    }
    copyFileSync(join(base, 'LICENSE'), join(dest, `LICENSE-${pkg}.txt`));
  }
  writeFileSync(join(dest, 'fonts.css'), css);
  console.log(`fonts copied → ${dest} (${files} files)`);
}
