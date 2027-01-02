/**
 * 纯 Node 字体覆盖检查：读取内嵌 Fusion Pixel 子集（WOFF2）并校验源码实际用字都在 cmap 中。
 * 不依赖 Python / fonttools，直接接入 test:quality（需先 npm run build 生成 dist）。
 *
 * 字符收集口径与 scripts/subset-fonts.py 的 collect_chars() 保持一致：
 * 排除 *.test.ts(x) 与 pixelSpriteAssets.ts（base64 图片数据），剥掉所有注释（含行尾 // 注释）后取非 ASCII 用字。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FONT_RELATIVE_PATH = 'src/assets/fonts/fusion-pixel-12px.woff2';

const KNOWN_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca',
  'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea',
  'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL',
  'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar',
  'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat',
  'Gloc', 'Feat', 'Sill',
];

function readUIntBase128(buf, state) {
  let value = 0;
  for (let i = 0; i < 5; i += 1) {
    const byte = buf[state.offset + i];
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      state.offset += i + 1;
      return value;
    }
  }
  throw new Error('WOFF2 UIntBase128 编码无效');
}

/** 解析 WOFF2 cmap（format 4 / format 12），返回映射的 Unicode 码点集合。 */
export function readWoff2CodePoints(woff2) {
  const buf = Buffer.isBuffer(woff2) ? woff2 : fs.readFileSync(woff2);
  if (buf.toString('ascii', 0, 4) !== 'wOF2') throw new Error('字体文件不是 WOFF2');
  const numTables = buf.readUInt16BE(12);
  const totalCompressedSize = buf.readUInt32BE(20);
  const state = { offset: 48 };
  const tables = [];
  for (let i = 0; i < numTables; i += 1) {
    const flags = buf[state.offset];
    state.offset += 1;
    let tag;
    if ((flags & 0x3f) === 63) {
      tag = buf.toString('ascii', state.offset, state.offset + 4);
      state.offset += 4;
    } else {
      tag = KNOWN_TAGS[flags & 0x3f];
    }
    const transformVersion = (flags >> 6) & 0x03;
    const origLength = readUIntBase128(buf, state);
    const transformed =
      ((tag === 'glyf' || tag === 'loca') && transformVersion === 0) ||
      (tag === 'hmtx' && transformVersion === 1);
    const length = transformed ? readUIntBase128(buf, state) : origLength;
    tables.push({ tag, length });
  }
  const compressed = buf.subarray(state.offset, state.offset + totalCompressedSize);
  const data = zlib.brotliDecompressSync(compressed);
  let cursor = 0;
  let cmapInfo = null;
  for (const table of tables) {
    if (table.tag === 'cmap') cmapInfo = { start: cursor, length: table.length };
    cursor += table.length;
  }
  if (!cmapInfo) throw new Error('WOFF2 缺少 cmap 表');
  const cmap = data.subarray(cmapInfo.start, cmapInfo.start + cmapInfo.length);
  const mapped = new Set();
  const numSub = cmap.readUInt16BE(2);
  for (let i = 0; i < numSub; i += 1) {
    const subOffset = cmap.readUInt32BE(8 + i * 8);
    const format = cmap.readUInt16BE(subOffset);
    if (format === 4) {
      const segCount = cmap.readUInt16BE(subOffset + 6) / 2;
      const endBase = subOffset + 14;
      const startBase = endBase + segCount * 2 + 2;
      const deltaBase = startBase + segCount * 2;
      const rangeBase = deltaBase + segCount * 2;
      for (let s = 0; s < segCount; s += 1) {
        const endCode = cmap.readUInt16BE(endBase + s * 2);
        const startCode = cmap.readUInt16BE(startBase + s * 2);
        const idDelta = cmap.readInt16BE(deltaBase + s * 2);
        const idRangeOffset = cmap.readUInt16BE(rangeBase + s * 2);
        if (startCode === 0xffff && endCode === 0xffff) continue;
        for (let cp = startCode; cp <= endCode; cp += 1) {
          let glyph = 0;
          if (idRangeOffset === 0) {
            glyph = (cp + idDelta) & 0xffff;
          } else {
            const addr = rangeBase + s * 2 + idRangeOffset + (cp - startCode) * 2;
            glyph = cmap.readUInt16BE(addr);
            if (glyph !== 0) glyph = (glyph + idDelta) & 0xffff;
          }
          if (glyph !== 0) mapped.add(cp);
        }
      }
    } else if (format === 12) {
      const groups = cmap.readUInt32BE(subOffset + 12);
      for (let g = 0; g < groups; g += 1) {
        const base = subOffset + 16 + g * 12;
        const start = cmap.readUInt32BE(base);
        const end = cmap.readUInt32BE(base + 4);
        for (let cp = start; cp <= end; cp += 1) mapped.add(cp);
      }
    }
  }
  return mapped;
}

function collectFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full));
    else out.push(full);
  }
  return out;
}

const BLOCK_COMMENT_RE = /\/\*[\s\S]*?\*\//g;

/** 剥掉块注释与 // 行注释（含行尾注释），保留字符串/模板字面量内的字符；与 subset-fonts.py 等价。 */
export function stripJsComments(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  let quote = null;
  while (i < n) {
    const ch = source[i];
    if (quote !== null) {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += source[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      out += ' ';
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i + 2);
      i = end === -1 ? n : end;
      out += ' ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function extractRenderableText(text, suffix) {
  return suffix === '.css' ? text.replace(BLOCK_COMMENT_RE, ' ') : stripJsComments(text);
}

/** 收集实际会渲染到界面的字符（与 subset-fonts.py 同口径，忽略注释里的汉字与符号）。 */
export function collectFontChars() {
  const chars = new Set();
  for (let code = 32; code < 127; code += 1) chars.add(String.fromCharCode(code));
  for (const ch of "…—·「」『』《》【】（）×→←↑↓↳＊0123456789一二三四五六日周天年月日时分秒摸鱼OwenAFTERONEHOUSETABLE加班请客老规矩准点过点迟交按时+-×÷=:!?.,·/\\'\"()[]{}<>%&*#@~^_") {
    if (ch.codePointAt(0) > 32) chars.add(ch);
  }
  for (const file of collectFiles(path.join(ROOT, 'src'))) {
    if (!/\.(ts|tsx|css)$/.test(file)) continue;
    if (/\.test\.tsx?$/.test(file) || path.basename(file) === 'pixelSpriteAssets.ts') continue;
    for (const ch of extractRenderableText(fs.readFileSync(file, 'utf8'), path.extname(file))) {
      if (ch.codePointAt(0) > 127) chars.add(ch);
    }
  }
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  for (const ch of html) {
    if (ch.codePointAt(0) > 127) chars.add(ch);
  }
  return chars;
}

export function findMissingFontChars() {
  const mapped = readWoff2CodePoints(path.join(ROOT, FONT_RELATIVE_PATH));
  return [...collectFontChars()]
    .filter((ch) => !mapped.has(ch.codePointAt(0)))
    .sort();
}
