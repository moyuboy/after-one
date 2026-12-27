/**
 * 发布同步：把刚构建的 dist/index.html 原样复制到 GitHub Pages 发布目录 docs/index.html。
 * 只做字节级复制；构建缺失或复制后仍不一致时非零退出，避免发布旧页面。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist', 'index.html');
const DOCS = path.join(ROOT, 'docs', 'index.html');

if (!fs.existsSync(DIST)) {
  console.error('缺少 dist/index.html：请先运行 npm run build。');
  process.exit(1);
}
const built = fs.readFileSync(DIST);
if (fs.existsSync(DOCS) && fs.readFileSync(DOCS).equals(built)) {
  console.log(`docs/index.html 已与 dist/index.html 一致（${built.length} bytes），无需改动。`);
} else {
  fs.mkdirSync(path.dirname(DOCS), { recursive: true });
  fs.writeFileSync(DOCS, built);
  console.log(`已同步 docs/index.html ← dist/index.html（${built.length} bytes）。`);
}
if (!fs.readFileSync(DOCS).equals(built)) {
  console.error('同步后 docs/index.html 仍与 dist/index.html 不一致，请检查文件权限/磁盘。');
  process.exit(1);
}
