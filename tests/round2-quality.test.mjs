/**
 * 工程门禁的确定性自检（不启动浏览器）：
 * - test:all 必须覆盖所有本地 test:* 套件与 build 链；
 * - tests/ 目录下所有测试脚本（排除共享库）必须被 package.json 脚本接入（防孤儿测试）；
 * - server/tests/*.test.cjs 必须全部被 test:api 执行；
 * - 本地测试脚本不得读取 .private，也不得使用 route.continue() 绕过 MockCloud 直连线上；
 * - 发布目录 docs/index.html 必须与刚构建的 dist/index.html 字节一致；
 * - 内嵌像素字体子集必须覆盖全部实际界面用字（不再允许静默回退系统字体）；
 * - 字体子集脚本只生成 CSS 实际引用的字体；
 * - README / EXTENDING 中的 npm run 与 node scripts 命令真实存在，且不含危险重置承诺；
 * - 对比度扫描发现违规时门禁退出码必须为 1。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { contrastGateExitCode } from './contrast-audit.mjs';
import { findMissingFontChars } from './font-coverage.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF = path.basename(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const pkg = JSON.parse(read('package.json'));

function walk(dir, extension) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, extension));
    else if (entry.name.endsWith(extension)) out.push(full);
  }
  return out;
}

test('test:all 覆盖所有 test:* 套件与所有 tests/ 测试文件（无孤儿测试），build 链完整', () => {
  const all = pkg.scripts['test:all'];
  assert.ok(all, '缺少 test:all');
  const steps = all.split('&&').map((step) => step.trim());
  assert.ok(steps.includes('npm run build'), 'test:all 必须先执行 npm run build');
  assert.ok(steps.includes('npm run test'), 'test:all 缺少 npm run test');
  assert.match(pkg.scripts.build, /npm run check:css/, 'build 必须先跑 CSS Modules 双向配对检查');
  assert.match(pkg.scripts.build, /tsc --noEmit/, 'build 必须包含 TypeScript 类型检查');

  // 计算 test:all 经 `npm run xxx` 传递可达的全部脚本名（build → check:css、test:all → test 等）
  const reachableScripts = new Set();
  const queue = [];
  for (const step of steps) {
    const m = /^npm run ([\w:-]+)$/.exec(step);
    if (m) queue.push(m[1]);
  }
  while (queue.length > 0) {
    const name = queue.shift();
    if (reachableScripts.has(name) || !pkg.scripts[name]) continue;
    reachableScripts.add(name);
    for (const m of pkg.scripts[name].matchAll(/npm run ([\w:-]+)/g)) queue.push(m[1]);
  }
  const reachableCommands = [...reachableScripts].map((name) => pkg.scripts[name]).join('\n');

  for (const [name, command] of Object.entries(pkg.scripts)) {
    if (!name.startsWith('test:') || name === 'test:all' || name === 'test:watch') continue;
    assert.ok(steps.includes(`npm run ${name}`), `test:all 未包含 npm run ${name}`);
    for (const ref of command.matchAll(/node(?:\s+--test)?\s+["']?((?:server\/)?tests\/[\w.*-]+)["']?/g)) {
      const pattern = ref[1];
      if (pattern.includes('*')) {
        const dir = pattern.slice(0, pattern.lastIndexOf('/'));
        const files = fs.readdirSync(path.join(ROOT, dir)).filter((n) => n.endsWith('.test.cjs'));
        assert.ok(files.length > 0, `${name} 的通配 ${pattern} 未匹配到任何测试文件`);
      } else {
        assert.ok(fs.existsSync(path.join(ROOT, pattern)), `${name} 指向不存在的文件 ${pattern}`);
      }
    }
  }

  // 所有 E2E / audit / *.test.mjs 必须被某个 package.json 脚本引用（共享库显式豁免）
  const SHARED_LIBS = new Set(['mobile-probe.mjs', 'font-coverage.mjs']);
  for (const name of fs.readdirSync(path.join(ROOT, 'tests'))) {
    if (!name.endsWith('.mjs') || SHARED_LIBS.has(name)) continue;
    assert.ok(
      reachableCommands.includes(`tests/${name}`),
      `测试脚本 tests/${name} 未被任何 package.json 脚本引用（孤儿测试）；请接入 test:* 并加入 test:all`,
    );
  }

  // server/tests 下所有 *.test.cjs 必须被 test:api 覆盖
  const serverTests = fs.readdirSync(path.join(ROOT, 'server', 'tests')).filter((n) => n.endsWith('.test.cjs'));
  assert.ok(serverTests.length >= 1, 'server/tests 下应有测试文件');
  for (const name of serverTests) {
    assert.ok(
      pkg.scripts['test:api'].includes('*.test.cjs') || pkg.scripts['test:api'].includes(`server/tests/${name}`),
      `server 测试 server/tests/${name} 未被 test:api 覆盖`,
    );
  }
});

test('发布目录 docs/index.html 与刚构建的 dist/index.html 字节一致', () => {
  const distPath = path.join(ROOT, 'dist', 'index.html');
  assert.ok(fs.existsSync(distPath), '缺少 dist/index.html：请先运行 npm run build');
  const dist = fs.readFileSync(distPath);
  const docs = fs.readFileSync(path.join(ROOT, 'docs', 'index.html'));
  assert.ok(docs.equals(dist), 'docs/index.html 仍是旧构建：请运行 npm run build && npm run docs:sync 后重试。');
});

test('本地自动化测试不读取 .private，且绝不通过 route.continue() 绕过 MockCloud 访问线上', () => {
  const testFiles = fs.readdirSync(path.join(ROOT, 'tests')).filter((name) => name.endsWith('.mjs') && name !== SELF);
  assert.ok(testFiles.length >= 10, `tests/ 下本地测试脚本数量异常：${testFiles.length}`);
  for (const name of testFiles) {
    const code = read(path.join('tests', name));
    assert.doesNotMatch(code, /['"`]\.private['"`]|\.private[/\\]/, `${name} 不应读取 .private`);
    // Playwright 中 page.route 的 route.continue() 会跳过 context.route(MockCloud) 直达真实线上域名！
    assert.doesNotMatch(code, /\broute\.continue\s*\(/, `${name} 不得使用 route.continue()（会绕过 MockCloud 直连线上）；需要交给下一层拦截时请用 route.fallback()`);
  }
});

test('内嵌像素字体子集覆盖全部实际界面用字（缺字即非零失败，禁止静默回退系统字体）', () => {
  const missing = findMissingFontChars();
  assert.deepEqual(
    missing,
    [],
    missing.length > 0
      ? `像素字体缺少 ${missing.length} 个界面用字：${missing.join('')}。请运行 python scripts/subset-fonts.py --source <官方 zh_hans.ttf> 重新生成字体后重新 build。`
      : undefined,
  );
});

test('字体子集脚本只生成 CSS 实际引用的字体', () => {
  const script = read('scripts/subset-fonts.py');
  assert.ok(script.includes('fusion-pixel-12px.woff2'), 'subset-fonts.py 应输出 fusion-pixel-12px.woff2');
  assert.ok(script.includes('os.replace'), 'subset-fonts.py 应使用原子替换写出字体文件');

  const referenced = new Set();
  for (const file of walk(path.join(ROOT, 'src'), '.css')) {
    const css = fs.readFileSync(file, 'utf8');
    for (const match of css.matchAll(/url\(\s*['"]?([^'")]+\.woff2)['"]?\s*\)/g)) {
      referenced.add(path.basename(match[1]));
    }
  }
  assert.deepEqual([...referenced], ['fusion-pixel-12px.woff2']);
});

test('README / EXTENDING 中的 npm run 与 node scripts 命令真实存在，且无危险重置诱导', () => {
  for (const doc of ['README.md', 'docs/EXTENDING.md']) {
    const text = read(doc);
    for (const match of text.matchAll(/npm run ([a-zA-Z][\w:-]*)/g)) {
      assert.ok(Object.hasOwn(pkg.scripts, match[1]), `${doc} 引用了不存在的命令 npm run ${match[1]}`);
    }
    for (const match of text.matchAll(/node\s+(scripts\/[\w./-]+\.(?:cjs|mjs))/g)) {
      assert.ok(fs.existsSync(path.join(ROOT, match[1])), `${doc} 引用了不存在的脚本 ${match[1]}`);
    }
  }
  const readme = read('README.md');
  assert.match(readme, /npm run test:quality/, 'README 的测试清单应包含 test:quality');
  assert.ok(!readme.includes('正常结束会撤回测试记录'), 'README 不得承诺 smoke 必然撤回测试记录（跨封账窗口可能无法撤回）');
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
