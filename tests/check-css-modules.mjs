/**
 * CSS Modules 静态配对检查：TSX 里引用的 styles.xxx / styles[key] 必须在对应的 .module.css 中定义。
 * 防止 CSS Modules 返回 undefined 造成“代码能编译、页面裸奔”。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd(), 'src');
const files = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.tsx')) files.push(full);
  }
}
walk(ROOT);

let problems = 0;
for (const file of files) {
  const code = fs.readFileSync(file, 'utf8');
  const importRe = /import\s+(\w+)\s+from\s+['"]([^'"]+\.module\.css)['"]/g;
  const cssVars = new Map();
  for (const m of code.matchAll(importRe)) cssVars.set(m[1], m[2]);

  for (const [varName, importPath] of cssVars.entries()) {
    const cssPath = path.resolve(path.dirname(file), importPath);
    if (!fs.existsSync(cssPath)) {
      console.error(`缺失 CSS 文件: ${cssPath}（被 ${file} 引用）`);
      problems += 1;
      continue;
    }
    const css = fs.readFileSync(cssPath, 'utf8');
    const defined = new Set([...css.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)].map((m) => m[1]));
    const used = new Set();
    for (const m of code.matchAll(new RegExp(`\\b${varName}\\.([A-Za-z_$][A-Za-z0-9_$]*)`, 'g'))) {
      used.add(m[1]);
    }
    for (const m of code.matchAll(new RegExp(`\\b${varName}\\[\\s*['"\`]([^'"\`]+)['"\`]\\s*\\]`, 'g'))) {
      used.add(m[1]);
    }
    for (const key of used) {
      if (!defined.has(key)) {
        console.error(`未定义类名: ${path.relative(ROOT, file)} -> ${varName}.${key}（不在 ${importPath}）`);
        problems += 1;
      }
    }
  }
}

if (problems > 0) {
  console.error(`CSS Modules 配对检查失败：${problems} 处`);
  process.exit(1);
}
console.log(`CSS Modules 配对检查通过：${files.length} 个 TSX 文件的所有引用类名均已定义。`);
