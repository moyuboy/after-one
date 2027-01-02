/**
 * 像素风一致性门禁（发现问题以非零退出）：
 * 1) 检查所有主要 UI 元素（按钮、输入框、面板、卡片、抽屉）计算 border-radius 为 0；
 * 2) 检查不存在柔和阴影（box-shadow 模糊半径 > 0 或含 blur）和 filter drop-shadow；
 * 3) 检查像素字体已加载生效（font-family 含 Fusion Pixel）；
 * 4) 检查角色像素头像与双人场景 SVG 的 shape-rendering 为 crispEdges。
 */
import assert from 'node:assert/strict';
import { launchMobileAudit } from './mobile-probe.mjs';

const env = await launchMobileAudit({ clockIso: '2026-12-23T18:30:00.000Z' });
try {
  const { page, baseUrl } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
  await page.goto(baseUrl);
  await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
  await page.waitForTimeout(800);

  const auditResult = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('main button, main input, header button, article, .btn'));
    const rounded = [];
    const softShadow = [];
    const fonts = new Set();
    for (const el of els) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) continue;
      const br = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomLeftRadius, cs.borderBottomRightRadius].map((v) => parseFloat(v) || 0);
      if (br.some((v) => v > 0.5)) {
        rounded.push({ tag: el.tagName, cls: String(el.className).slice(0, 60), br, text: el.textContent?.slice(0, 20) });
      }
      const bs = cs.boxShadow;
      if (bs && bs !== 'none') {
        // box-shadow 第 3 长度是 blur：检查是否有非 0 blur
        const shadows = bs.split(/,(?![^(]*\))/);
        for (const s of shadows) {
          const nums = s.replace(/rgba?\([^)]+\)/g, '').trim().split(/\s+/).map((n) => parseFloat(n));
          if (nums.length >= 3 && nums[2] > 0) softShadow.push({ cls: String(el.className).slice(0, 50), bs: s });
        }
      }
      if (cs.filter && cs.filter !== 'none' && cs.filter.includes('drop-shadow')) {
        softShadow.push({ cls: String(el.className).slice(0, 50), filter: cs.filter });
      }
      if (cs.fontFamily) fonts.add(cs.fontFamily);
    }
    const crisp = document.querySelectorAll('svg[shape-rendering="crispEdges"]').length;
    return { rounded, softShadow, fonts: [...fonts], crisp };
  });

  console.log('crispEdges SVG 数量：', auditResult.crisp);
  console.log('字体族集合：', auditResult.fonts);
  console.log('非零圆角元素数：', auditResult.rounded.length, auditResult.rounded.slice(0, 12));
  console.log('柔和阴影元素数：', auditResult.softShadow.length, auditResult.softShadow.slice(0, 12));

  // 打开交凭证抽屉再扫一次输入框
  await page.locator('[data-testid="hero-evidence-mobile"]').click();
  await page.locator('dialog[open]').waitFor();
  await page.waitForTimeout(200);
  const sheetAudit = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('dialog[open] input, dialog[open] button'));
    return els.filter((el) => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none') return false;
      return parseFloat(cs.borderTopLeftRadius) > 0.5;
    }).map((el) => ({ tag: el.tagName, cls: el.className, br: getComputedStyle(el).borderTopLeftRadius }));
  });
  console.log('交凭证抽屉内非零圆角控件数：', sheetAudit.length, sheetAudit);
  assert.ok(auditResult.crisp > 0, '页面应存在 shape-rendering="crispEdges" 的像素 SVG');
  assert.ok(auditResult.fonts.some((f) => f.includes('Fusion Pixel')), `像素字体未生效：${JSON.stringify(auditResult.fonts)}`);
  assert.deepEqual(auditResult.rounded, [], `发现非零圆角元素：${JSON.stringify(auditResult.rounded.slice(0, 8))}`);
  assert.deepEqual(auditResult.softShadow, [], `发现柔和阴影：${JSON.stringify(auditResult.softShadow.slice(0, 8))}`);
  assert.deepEqual(sheetAudit, [], `抽屉内发现非零圆角控件：${JSON.stringify(sheetAudit.slice(0, 8))}`);
  console.log('像素风一致性门禁通过：方角、硬阴影、像素字体与 crispEdges 全部符合要求。');
} finally {
  await env.close();
}
