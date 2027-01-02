/**
 * CSS Modules 双向配对门禁：
 * 1) 正向：TS/TSX 里通过 styles.xxx / ui.xxx / styles['xxx'] 引用的类必须在对应 .module.css 中定义为本地类；
 * 2) 反向：被 import 的 .module.css 中定义的本地类必须被至少一个导入者使用（死类即失败）；
 * 3) 动态索引 styles[key] 必须使用显式 allowlist，不在 allowlist 中的动态键拒绝；
 * 4) 孤儿 .module.css（没有任何 TS/TS 文件 import）失败。
 *
 * 注意：:global(...) 里的类名是全局类（例如 :global(.sectionLead)），不算本地类。
 */
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(process.cwd(), 'src');

/** 动态 `var[expr]` 的显式白名单（键为相对 src 的 CSS 路径，值为允许的所有键名）。 */
const DYNAMIC_CLASS_ALLOWLIST = {
  'App.module.css': ['moyu', 'owen'], // styles[playerId] in App.tsx
  'ui/sheets/Sheets.module.css': ['default', 'wide', 'compact', 'moyu', 'owen'], // styles[size] in Sheet.tsx, styles[id] in SettingsSheet.tsx
};

function normalizeRel(file) {
  return path.relative(SRC, file).split(path.sep).join('/');
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function walkCss(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkCss(full));
    else if (entry.name.endsWith('.module.css')) out.push(full);
  }
  return out;
}

/** 去掉 :global(...) 内容后再提取本地 .class 选择器，并兼容局部组合器 `.local:global(...)`。 */
function extractLocalClasses(cssText) {
  // 去掉注释、@import url(...) 与 :global(...) 内容，只统计选择器段中的本地类名
  const stripped = cssText
    .replace(/@import\s+[^;]+;/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/:global\([^)]*\)/g, ' ');
  const selectors = [...stripped.matchAll(/([^{}]+)\{/g)].map((m) => m[1]).join(' ');
  return new Set([...selectors.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)].map((m) => m[1]));
}

const sourceFiles = walk(SRC);
const cssFiles = new Set(walkCss(SRC).map((f) => path.resolve(f)));

// cssAbsPath -> { used: Set<string>, dynamicRefs: Array<{ file: string, expr: string }>, importers: Set<string> }
const usageByCss = new Map();
const problems = [];
let checkedRefs = 0;

for (const file of sourceFiles) {
  const code = fs.readFileSync(file, 'utf8');
  const importRe = new RegExp(String.raw`import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+\.module\.css)['"]`, 'g');
  for (const m of code.matchAll(importRe)) {
    const varName = m[1];
    const cssPath = path.resolve(path.dirname(file), m[2]);
    if (!fs.existsSync(cssPath)) {
      problems.push(`缺失 CSS 文件: ${normalizeRel(cssPath)}（被 ${normalizeRel(file)} 引用）`);
      continue;
    }
    cssFiles.delete(cssPath);
    if (!usageByCss.has(cssPath)) {
      usageByCss.set(cssPath, { used: new Set(), dynamicRefs: [], importers: new Set() });
    }
    const entry = usageByCss.get(cssPath);
    entry.importers.add(normalizeRel(file));

    const cssText = fs.readFileSync(cssPath, 'utf8');
    const defined = extractLocalClasses(cssText);

    const safeVar = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const dm of code.matchAll(new RegExp(String.raw`\b` + safeVar + String.raw`\??\.([A-Za-z_$][A-Za-z0-9_$]*)`, 'g'))) {
      entry.used.add(dm[1]);
      checkedRefs += 1;
      if (!defined.has(dm[1])) {
        problems.push(`未定义类名: ${normalizeRel(file)} -> ${varName}.${dm[1]}（不在 ${m[2]}）`);
      }
    }
    for (const dm of code.matchAll(new RegExp(String.raw`\b` + safeVar + String.raw`\[\s*['"\`]([^'"\`]+)['"\`]\s*\]`, 'g'))) {
      entry.used.add(dm[1]);
      checkedRefs += 1;
      if (!defined.has(dm[1])) {
        problems.push(`未定义类名: ${normalizeRel(file)} -> ${varName}['${dm[1]}']（不在 ${m[2]}）`);
      }
    }
    // 动态非字面量索引（排除上面已匹配的字符串字面量索引）
    const bracketRe = new RegExp(String.raw`\b` + safeVar + String.raw`\[([^\]\n]+)\]`, 'g');
    for (const bm of code.matchAll(bracketRe)) {
      const expr = bm[1].trim();
      if (/^['"`]/.test(expr)) continue; // 字面量已在上面处理
      entry.dynamicRefs.push({ file: normalizeRel(file), expr });
    }
  }
}

// 先把动态 allowlist 加入 used
for (const [cssPath, entry] of usageByCss) {
  const rel = normalizeRel(cssPath);
  const relFromRoot = path.relative(process.cwd(), cssPath).split(path.sep).join('/');
  const keys = DYNAMIC_CLASS_ALLOWLIST[rel] ?? DYNAMIC_CLASS_ALLOWLIST[relFromRoot];
  const pendingDynamic = [...entry.dynamicRefs];
  if (pendingDynamic.length > 0) {
    if (!keys) {
      for (const d of pendingDynamic) {
        problems.push(`未登记的动态类索引: ${d.file} 中 styles[${d.expr}]（请在 check-css-modules.mjs 的 DYNAMIC_CLASS_ALLOWLIST 显式登记允许值）`);
      }
    } else {
      for (const k of keys) entry.used.add(k);
    }
  }
}

let deadCount = 0;
let definedTotal = 0;
for (const [cssPath, entry] of usageByCss) {
  const cssText = fs.readFileSync(cssPath, 'utf8');
  const defined = extractLocalClasses(cssText);
  definedTotal += defined.size;
  for (const cls of defined) {
    if (!entry.used.has(cls)) {
      deadCount += 1;
      problems.push(`未使用死类: ${normalizeRel(cssPath)} -> .${cls}（已无任何 importer 引用，若是动态键请登记 allowlist）`);
    }
  }
}

for (const orphan of cssFiles) {
  problems.push(`孤儿 CSS Module: ${normalizeRel(orphan)}（没有任何非测试 TS/TSX 文件 import 它）`);
}

if (problems.length > 0) {
  console.error(`CSS Modules 双向检查失败：${problems.length} 处（死类 ${deadCount}）`);
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log(`CSS Modules 双向配对检查通过：${sourceFiles.length} 个 TS/TSX 文件、${usageByCss.size} 个 CSS Module、${definedTotal} 个本地类，无未定义引用、无死类。`);
