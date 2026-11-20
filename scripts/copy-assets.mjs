// pdf.js가 런타임에 불러오는 리소스(한글 CMap, 표준 폰트, wasm 디코더)를 public/에 복사한다.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'pdfjs-dist');
const dest = join(root, 'public', 'pdfjs');

for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  const from = join(src, dir);
  if (!existsSync(from)) continue;
  mkdirSync(dest, { recursive: true });
  cpSync(from, join(dest, dir), { recursive: true });
}
console.log('pdf.js assets copied →', dest);
