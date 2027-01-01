/**
 * 全页文本对比度扫描：在指定主题（light / dark）下遍历所有可见文本节点，
 * 沿 DOM 向上求其真实背景色（支持 backgroundColor、rgba 合成与 linear-gradient 色标均值），
 * 输出对比度低于 WCAG 阈值（普通文本 4.5、大字/粗体 ≥18px 或 ≥14px 700 为 3.0）的元素。
 * CLI 先跑合成页面自检，再扫描 6 个真实场景；任一场景发现违规即以退出码 1 结束。
 */
import { launchMobileAudit, openTab } from './mobile-probe.mjs';

export async function scanContrast(page, label) {
  const items = await page.evaluate(() => {
    function parseRgba(str) {
      const m = /rgba?\(([^)]+)\)/.exec(str || '');
      if (!m) return [0, 0, 0, 0];
      const parts = m[1].split(/[, /]+/).filter(Boolean).map(Number);
      return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
    }
    function blend(fg, bg) {
      const a = fg[3];
      return [
        Math.round(fg[0] * a + bg[0] * (1 - a)),
        Math.round(fg[1] * a + bg[1] * (1 - a)),
        Math.round(fg[2] * a + bg[2] * (1 - a)),
        1,
      ];
    }
    function elementCompositeColor(el) {
      const cs = getComputedStyle(el);
      let color = parseRgba(cs.backgroundColor);
      const grad = cs.backgroundImage;
      if (grad && grad.includes("linear-gradient")) {
        const matches = [...grad.matchAll(/rgba?\([^)]+\)/g)].map((m) => parseRgba(m[0]));
        if (matches.length >= 2) {
          const avg = [0, 0, 0, 0];
          for (const m of matches) { avg[0] += m[0]; avg[1] += m[1]; avg[2] += m[2]; avg[3] += m[3]; }
          avg[0] /= matches.length; avg[1] /= matches.length; avg[2] /= matches.length; avg[3] /= matches.length;
          const base = color[3] > 0 ? color : [23, 22, 20, 1];
          color = blend(avg, base);
        }
      }
      return color;
    }
    function lum(rgb) {
      const v = rgb.slice(0, 3).map((c) => {
        const x = c / 255;
        return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    }

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seenParents = new Set();
    const results = [];
    while (walker.nextNode()) {
      const text = walker.currentNode.nodeValue?.trim();
      if (!text || text.length < 1) continue;
      const el = walker.currentNode.parentElement;
      if (!el || seenParents.has(el)) continue;
      seenParents.add(el);
      // 跳过按钮内部的 aria-hidden 装饰或隐藏元素
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;

      // 从 el 向上合成背景层（每层 elementCompositeColor 已合成自身底色与渐变）
      let bg = [0, 0, 0, 0];
      let cur = el;
      while (cur && cur !== document.documentElement && bg[3] < 0.99) {
        const layer = elementCompositeColor(cur);
        if (layer[3] > 0) {
          const outA = layer[3] + bg[3] * (1 - layer[3]);
          const mix = (lc, bc) => (outA > 0 ? (lc * layer[3] + bc * bg[3] * (1 - layer[3])) / outA : 0);
          bg = [mix(layer[0], bg[0]), mix(layer[1], bg[1]), mix(layer[2], bg[2]), outA];
        }
        cur = cur.parentElement;
      }
      if (!bg[3]) bg = [23, 22, 20, 1];
      const fgRaw = parseRgba(cs.color);
      const fg = blend(fgRaw, bg);
      const l1 = lum(fg);
      const l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const fontSize = parseFloat(cs.fontSize);
      const fontWeight = Number(cs.fontWeight) || 400;
      const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700) || (fontSize >= 19 && fontWeight >= 700);
      const threshold = isLarge ? 3.0 : 4.5;
      if (ratio < threshold - 0.05) {
        results.push({
          text: text.slice(0, 28),
          tag: el.tagName,
          cls: String(el.className).slice(0, 70),
          ratio: Number(ratio.toFixed(2)),
          threshold,
          fg: `rgb(${Math.round(fg[0])},${Math.round(fg[1])},${Math.round(fg[2])})`,
          bg: `rgb(${Math.round(bg[0])},${Math.round(bg[1])},${Math.round(bg[2])})`,
          fontSize,
        });
      }
    }
    return results;
  });
  console.log(`[${label}] 低对比文本数：${items.length}`);
  for (const item of items.slice(0, 40)) {
    console.log(`  - ratio=${item.ratio} (<${item.threshold}) "${item.text}" cls=${item.cls} fg=${item.fg} bg=${item.bg} size=${item.fontSize}`);
  }
  return items;
}

/**
 * 门禁退出码：任一被扫描页面出现低于阈值的文本就返回 1。
 * 抽成纯函数便于在 test:quality 中做确定性回归，避免 CLI 再次“只打印不失败”。
 */
export function contrastGateExitCode(scans) {
  return scans.some((scan) => scan.items.length > 0) ? 1 : 0;
}

/**
 * 扫描器自检：在同一浏览器里渲染一张合成页面，确认：
 * - 16px 的 #9a9a9a/#fff（约 2.8:1）必须被检出；
 * - 正常黑字与 24px 大字（3.0 阈值）不得误报。
 * 如果扫描逻辑退化或门禁映射失效，这里会直接抛错使 test:contrast 失败。
 */
async function selfTestContrastScanner(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  });
  try {
    const page = await context.newPage();
    await page.setContent([
      '<!doctype html><html><head><meta charset="utf-8"><style>',
      'html,body{margin:0;background:#fff;color:#000}',
      'p{margin:8px 0;font-family:sans-serif}',
      '</style></head><body>',
      '<p style="color:#9a9a9a;font-size:16px">低对比样本</p>',
      '<p style="color:#000;font-size:16px">正常对比样本</p>',
      '<p style="color:#8a8a8a;font-size:24px">大号弱对比样本</p>',
      '</body></html>',
    ].join(''));
    const items = await scanContrast(page, '自检-合成页面');
    const bad = items.find((item) => item.text.includes('低对比样本'));
    if (!bad || items.length !== 1) {
      throw new Error(`对比度扫描器自检失败：应只命中 1 处“低对比样本”，实际 ${items.length} 处：${JSON.stringify(items)}`);
    }
    if (contrastGateExitCode([{ label: '自检', items }]) !== 1 || contrastGateExitCode([{ label: '干净', items: [] }]) !== 0) {
      throw new Error('对比度门禁退出码映射自检失败');
    }
    console.log('对比度扫描器自检通过：合成页面命中 1 处低对比，未误报正常文本/大字。');
  } finally {
    await context.close();
  }
}

// CLI 自检：在首页（含双人记录）、深色/浅色下各跑一遍全页扫描
if (process.argv[1] && process.argv[1].endsWith('contrast-audit.mjs')) {
  const env = await launchMobileAudit({
    clockIso: '2026-12-23T18:30:00.000Z',
    seedRecords: [
      { id: 'rec-1', playerId: 'moyu', nightDate: '2026-12-23', sleptClock: '01:26', submittedAt: '2026-12-23T20:00:00.000Z' },
      { id: 'rec-2', playerId: 'owen', nightDate: '2026-12-23', sleptClock: '00:48', submittedAt: '2026-12-24T02:00:00.000Z' },
    ],
  });
  try {
    await selfTestContrastScanner(env.browser);
    const { page, baseUrl } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
    const scans = [];
    await page.goto(baseUrl);
    await page.locator('[data-testid="hero-evidence-mobile"]').waitFor();
    await page.waitForTimeout(600);
    scans.push({ label: '浅色首页', items: await scanContrast(page, '浅色首页') });
    // 展开规则 + 滚动全页确保所有节点参与
    await openTab(page, 'rules');
    await page.getByRole('button', { name: /展开桌规三则/ }).click();
    await page.waitForTimeout(200);
    scans.push({ label: '浅色展开规则', items: await scanContrast(page, '浅色展开规则') });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; document.documentElement.style.colorScheme = 'dark'; });
    await page.waitForTimeout(200);
    scans.push({ label: '深色展开规则', items: await scanContrast(page, '深色展开规则') });

    // 打开详情页再扫
    await openTab(page, 'receipt');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('[data-testid="hero-view-screenshots-mobile"]').click();
    await page.locator('dialog[open]').waitFor();
    await page.waitForTimeout(600);
    scans.push({ label: '深色详情抽屉', items: await scanContrast(page, '深色详情抽屉') });

    // 交凭证抽屉
    await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({ state: 'hidden' });
    await page.locator('[data-testid="hero-evidence-mobile"]').click();
    await page.locator('dialog[open]').waitFor();
    await page.waitForTimeout(300);
    scans.push({ label: '深色交凭证抽屉', items: await scanContrast(page, '深色交凭证抽屉') });

    // 设置抽屉
    await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({ state: 'hidden' });
    await page.locator('[data-testid="open-settings"]').click();
    await page.locator('dialog[open]').waitFor();
    scans.push({ label: '深色账本管理', items: await scanContrast(page, '深色账本管理') });

    const total = scans.reduce((sum, scan) => sum + scan.items.length, 0);
    if (contrastGateExitCode(scans) !== 0) {
      console.error(`\n对比度门禁失败：${scans.length} 个场景共发现 ${total} 处低对比文本（阈值见上）。`);
      for (const scan of scans) {
        if (scan.items.length) console.error(`  - ${scan.label}: ${scan.items.length} 处`);
      }
      process.exitCode = 1;
    } else {
      console.log(`\n对比度门禁通过：${scans.length} 个场景共 0 处低对比文本。`);
    }
  } finally {
    await env.close();
  }
}
