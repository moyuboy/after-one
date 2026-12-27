/**
 * 工程门禁的确定性自检（不启动浏览器，毫秒级）：
 * - test:all 必须覆盖所有本地 test:* 套件与 build 链；
 * - 发布目录 docs/index.html 必须与刚构建的 dist/index.html 字节一致（test:all 在 build 之后运行）；
 * - 本地 tests/*.mjs 不得读取 .private；
 * - 字体子集脚本只允许生成 CSS 实际引用的字体，防止文档/脚本再次指向死资产；
 * - README / EXTENDING 中出现的 npm run 命令必须真实存在；
 * - 对比度扫描发现违规时门禁退出码必须为 1。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { contrastGateExitCode } from './contrast-audit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF = path.basename(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const pkg = JSON.parse(read('package.json'));

function walk(dir, extension) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, extension));
    else if (entry.name.endsWith(extension)) out.push(full);
  }
  return out;
}

test('test:all 覆盖所有本地测试套件，build 包含 check:css 与 tsc', () => {
  const all = pkg.scripts['test:all'];
  assert.ok(all, '缺少 test:all');
  const steps = all.split('&&').map((step) => step.trim());
  assert.ok(steps.includes('npm run build'), 'test:all 必须先执行 npm run build');
  assert.ok(steps.includes('npm run test'), 'test:all 缺少 npm run test');
  assert.match(pkg.scripts.build, /npm run check:css/, 'build 必须先跑 CSS Modules 配对检查');
  assert.match(pkg.scripts.build, /tsc --noEmit/, 'build 必须包含 TypeScript 类型检查');

  for (const [name, command] of Object.entries(pkg.scripts)) {
    if (!name.startsWith('test:') || name === 'test:all' || name === 'test:watch') continue;
    assert.ok(steps.includes(`npm run ${name}`), `test:all 未包含 npm run ${name}`);
    const referenced = /node(?:\s+--test)?\s+((?:server\/)?tests\/[\w.-]+)/.exec(command);
    if (referenced) {
      assert.ok(fs.existsSync(path.join(ROOT, referenced[1])), `${name} 指向不存在的文件 ${referenced[1]}`);
    }
  }
});

test('发布目录 docs/index.html 与刚构建的 dist/index.html 字节一致', () => {
  const distPath = path.join(ROOT, 'dist', 'index.html');
  assert.ok(fs.existsSync(distPath), '缺少 dist/index.html：请先运行 npm run build');
  const dist = fs.readFileSync(distPath);
  const docs = fs.readFileSync(path.join(ROOT, 'docs', 'index.html'));
  assert.ok(
    docs.equals(dist),
    'docs/index.html 仍是旧构建：请运行 npm run docs:sync（或 npm run build && npm run docs:sync）后重试。',
  );
});

test('本地自动化测试不读取 .private 或真实私密样本', () => {
  const testFiles = fs.readdirSync(path.join(ROOT, 'tests')).filter((name) => name.endsWith('.mjs') && name !== SELF);
  assert.ok(testFiles.length >= 10, `tests/ 下本地测试脚本数量异常：${testFiles.length}`);
  for (const name of testFiles) {
    const code = read(path.join('tests', name));
    assert.doesNotMatch(code, /['"`]\.private['"`]|\.private[/\\]/, `${name} 不应读取 .private`);
  }
});

test('字体子集脚本只生成 CSS 实际引用的字体', () => {
  const script = read('scripts/subset-fonts.py');
  const outputs = [...script.matchAll(/OUT\s*\/\s*["']([^"']+\.woff2)["']/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(outputs)], ['fusion-pixel-12px.woff2'], 'subset-fonts.py 应只输出 Fusion Pixel 12px');

  const referenced = new Set();
  for (const file of walk(path.join(ROOT, 'src'), '.css')) {
    const css = fs.readFileSync(file, 'utf8');
    for (const match of css.matchAll(/url\(\s*['"]?([^'")]+\.woff2)['"]?\s*\)/g)) {
      referenced.add(path.basename(match[1]));
    }
  }
  assert.deepEqual([...referenced].sort(), [...new Set(outputs)].sort(), 'CSS 引用的字体必须与子集脚本产出保持一致');
  assert.match(script, /fusion-pixel-12px-proportional-zh_hans\.ttf/, 'subset-fonts.py 应说明实际源字体文件名');
});

test('README / EXTENDING 中的 npm run 命令均真实存在', () => {
  for (const doc of ['README.md', 'docs/EXTENDING.md']) {
    const text = read(doc);
    for (const match of text.matchAll(/npm run ([a-zA-Z][\w:-]*)/g)) {
      const name = match[1];
      assert.ok(Object.hasOwn(pkg.scripts, name), `${doc} 引用了不存在的命令 npm run ${name}`);
    }
  }
  assert.match(read('README.md'), /npm run test:quality/, 'README 的测试清单应包含 test:quality');
});

test('对比度门禁：存在违规必须映射为非零退出码', () => {
  assert.equal(contrastGateExitCode([]), 0);
  assert.equal(contrastGateExitCode([{ label: '干净', items: [] }]), 0);
  assert.equal(
    contrastGateExitCode([
      { label: '干净', items: [] },
      { label: '有问题', items: [{ text: '低对比', ratio: 2.8, threshold: 4.5 }] },
    ]),
    1,
  );
});
