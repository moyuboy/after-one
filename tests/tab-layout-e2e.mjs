/**
 * 第三轮「分类标签布局」专项浏览器回归（内存 MockCloud，不触碰线上；先 `npm run build`）：
 * 1) 390×844 默认小票：只显示当前分类，其余区块隐藏；底栏固定、5 个标签 ≥44×44；
 *    底栏不遮内容/页脚，主 CTA 在首屏内可点；无横向溢出。
 * 2) 五个分类互斥切换：aria-selected/面板对应/内容对应/切换回顶部/hash 同步。
 * 3) 320×568 窄屏：五分类均无横向溢出、底栏不遮主 CTA、标签不挤压溢出。
 * 4) 深/浅主题：选中与未选中标签对比度 ≥4.5；方角、无柔和阴影。
 * 5) 键盘与 ARIA：role=tablist/tab/tabpanel、aria-controls/labelledby、roving tabindex、
 *    ←/→/Home/End 切换并移动焦点。
 * 6) 深链与锚点：#bill 直开定位对账；hashchange / 页脚 #bill #top 能切分类。
 * 7) 跨分类带路：未开账主 CTA 切到夜账并滚到开账预告；交凭证后 Toast「看比分」切到对账。
 * 8) 1440 桌面保持总览（无底栏，五个区块同时可见）；900/901 断点双向响应。
 *
 * 截图输出到 tests/screenshots/tabs/。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchMobileAudit, openTab, hasBottomTabs } from './mobile-probe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'tests', 'screenshots', 'tabs');
fs.mkdirSync(SHOTS, { recursive: true });

const OPEN_CLOCK = '2026-12-24T03:00:00.000Z'; // 北京 2026-12-24 周四 11:00，开放期
const SEED = [
  { id: 'tab-a', playerId: 'moyu', nightDate: '2026-12-23', sleptClock: '01:26', submittedAt: '2026-12-23T20:00:00.000Z' },
  { id: 'tab-b', playerId: 'owen', nightDate: '2026-12-23', sleptClock: '00:48', submittedAt: '2026-12-24T02:00:00.000Z' },
];
const TABS = [
  { id: 'receipt', label: '小票', panel: 'panel-receipt', section: 'top', landmark: '[data-testid="hero-verdict"]' },
  { id: 'bill', label: '对账', panel: 'panel-bill', section: 'bill', landmark: '[data-testid="bill-slip"]' },
  { id: 'play', label: '活动', panel: 'panel-play', section: 'play', landmark: '[data-testid="play-section"]' },
  { id: 'ledger', label: '夜账', panel: 'panel-ledger', section: 'ledger', landmark: '#ledger-title' },
  { id: 'rules', label: '规矩', panel: 'panel-rules', section: 'rules', landmark: '#rules-title' },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let stepIndex = 0;
async function step(name, fn) {
  stepIndex += 1;
  process.stdout.write(`\n[${String(stepIndex).padStart(2, '0')}] ${name} … `);
  await fn();
  console.log('ok');
}

async function waitUntil(fn, label, timeout = 10_000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) {
      last = error?.message;
    }
    await sleep(100);
  }
  throw new Error(`等待超时：${label}（最后状态：${String(last).slice(0, 240)}）`);
}

async function shot(page, name, fullPage = false) {
  await page.screenshot({ path: path.join(SHOTS, name), fullPage, animations: 'disabled' });
}

function parseRgb(text) {
  const m = /rgba?\(([^)]+)\)/.exec(text || '');
  if (!m) return null;
  const parts = m[1].split(/[, /]+/).filter(Boolean).map(Number);
  return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
}

function luminance({ r, g, b }) {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** 收集当前页面的底栏、面板与溢出信息（供多步复用）。 */
async function readLayout(page) {
  return page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
    };
    const bar = document.querySelector('[data-testid="bottom-tabbar"]');
    const tabs = [...document.querySelectorAll('[data-testid="bottom-tabbar"] [role="tab"]')].map((tab) => {
      const cs = getComputedStyle(tab);
      return {
        id: tab.id,
        testid: tab.getAttribute('data-testid'),
        label: tab.getAttribute('aria-label'),
        selected: tab.getAttribute('aria-selected'),
        controls: tab.getAttribute('aria-controls'),
        tabIndex: tab.tabIndex,
        rect: rect(tab),
        bg: cs.backgroundColor,
        fg: cs.color,
        radius: [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomLeftRadius, cs.borderBottomRightRadius].map((v) => parseFloat(v) || 0),
        shadow: cs.boxShadow,
        filter: cs.filter,
        scrollOverflow: tab.scrollWidth - tab.clientWidth,
      };
    });
    const panels = [...document.querySelectorAll('[role="tabpanel"]')].map((panel) => ({
      id: panel.id,
      hidden: panel.hidden,
      labelledby: panel.getAttribute('aria-labelledby'),
      visible: panel.getClientRects().length > 0 && getComputedStyle(panel).display !== 'none',
      rect: rect(panel),
    }));
    const sections = ['top', 'bill', 'play', 'ledger', 'rules'].map((id) => {
      const el = document.getElementById(id);
      return { id, visible: !!el && el.getClientRects().length > 0 };
    });
    const appShell = document.querySelector('header')?.parentElement;
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      hash: window.location.hash,
      bar: bar
        ? {
            rect: rect(bar),
            position: getComputedStyle(bar).position,
            role: bar.getAttribute('role'),
            ariaLabel: bar.getAttribute('aria-label'),
          }
        : null,
      tabs,
      panels,
      sections,
      activeElementId: document.activeElement?.id ?? '',
      appShellPaddingBottom: appShell ? parseFloat(getComputedStyle(appShell).paddingBottom) : 0,
      footerRect: rect(document.querySelector('footer')),
      heroCtaRect: rect(document.querySelector('[data-testid="hero-evidence-mobile"]')),
      dialogCount: document.querySelectorAll('dialog[open]').length,
    };
  });
}

async function gotoReady(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => !!document.querySelector('[data-testid="hero-verdict"], [data-testid="tabpanel-bill"]'),
    null,
    { timeout: 15_000 },
  );
  await page.waitForTimeout(450);
}

async function main() {
  const env = await launchMobileAudit({ clockIso: OPEN_CLOCK, seedRecords: SEED });
  try {
    await step('390×844 默认小票：仅小票面板可见、底栏固定且 5 标签 ≥44×44、主 CTA 首屏可点、底栏不遮页脚', async () => {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await gotoReady(page, baseUrl);
      assert.equal(await hasBottomTabs(page), true, '390 应显示底部分类栏');
      const m = await readLayout(page);

      assert.equal(m.bar.role, 'tablist', '底栏应为 role=tablist');
      assert.ok(m.bar.ariaLabel && m.bar.ariaLabel.includes('分类'), `tablist 应有可读名称：${m.bar.ariaLabel}`);
      assert.equal(m.tabs.length, 5, '应有 5 个分类标签');
      assert.deepEqual(m.tabs.map((t) => t.id), TABS.map((t) => `tab-${t.id}`), '标签顺序：小票/对账/活动/夜账/规矩');
      for (const entry of TABS) {
        const tab = m.tabs.find((t) => t.id === `tab-${entry.id}`);
        assert.ok(tab, `缺少标签 ${entry.id}`);
        assert.ok((tab.label || '').includes(entry.label), `标签 ${entry.id} 名称应含「${entry.label}」：${tab.label}`);
        assert.equal(tab.controls, entry.panel, `标签 ${entry.id} aria-controls 应指向 ${entry.panel}`);
        assert.ok(tab.rect.width >= 44 - 0.5 && tab.rect.height >= 44 - 0.5, `标签 ${entry.id} 点击区应 ≥44×44：${JSON.stringify(tab.rect)}`);
        assert.equal(tab.scrollOverflow <= 0, true, `标签 ${entry.id} 文字不应横向溢出`);
        const panel = m.panels.find((p) => p.id === entry.panel);
        assert.ok(panel, `缺少面板 ${entry.panel}`);
        assert.equal(panel.labelledby, `tab-${entry.id}`, `面板 ${entry.panel} aria-labelledby 应指向 tab-${entry.id}`);
      }
      assert.deepEqual(m.tabs.filter((t) => t.selected === 'true').map((t) => t.id), ['tab-receipt'], '默认应选中「小票」');
      assert.deepEqual(m.panels.filter((p) => p.visible).map((p) => p.id), ['panel-receipt'], '手机端一次只显示当前分类面板');
      assert.deepEqual(m.sections.filter((s) => s.visible).map((s) => s.id), ['top'], '默认只应看到首屏小票的 #top 区块');
      assert.equal(m.tabs.find((t) => t.selected === 'true').tabIndex, 0, '选中标签应可 Tab 聚焦');
      assert.ok(m.tabs.filter((t) => t.selected !== 'true').every((t) => t.tabIndex === -1), '非选中标签应移出 Tab 序列（roving tabindex）');

      assert.equal(m.bar.position, 'fixed', '分类栏应固定在底部');
      assert.ok(Math.abs(m.bar.rect.bottom - m.viewport.height) <= 1, `底栏应贴底：bar.bottom=${m.bar.rect.bottom}, vh=${m.viewport.height}`);
      assert.ok(m.bar.rect.top >= m.viewport.height - 90, `底栏不应占太高：top=${m.bar.rect.top}`);
      assert.ok(m.bar.rect.left <= 0.5 && m.bar.rect.right >= m.viewport.width - 0.5, '底栏应铺满视口宽度');
      assert.equal(m.scrollWidth <= m.viewport.width + 1, true, `390 首页横向溢出：${m.scrollWidth}/${m.viewport.width}`);

      // 主 CTA：首屏内且不被底栏盖住
      assert.ok(m.heroCtaRect, '小票面板应渲染手机主 CTA');
      assert.ok(m.heroCtaRect.top >= 0 && m.heroCtaRect.bottom <= m.viewport.height, `主 CTA 应在首屏内：${JSON.stringify(m.heroCtaRect)}`);
      assert.ok(m.heroCtaRect.bottom <= m.bar.rect.top + 0.5, `主 CTA 不应被底栏遮住：cta.bottom=${m.heroCtaRect.bottom}, bar.top=${m.bar.rect.top}`);
      assert.equal(await page.locator('[data-testid="hero-evidence-mobile"]').isEnabled(), true, '开放期主 CTA 应可点');
      // 当前分类内容与隐藏分类内容均在 DOM（隐藏而非卸载）
      for (const entry of TABS) {
        const panel = page.locator(`#${entry.panel}`);
        assert.equal(await panel.count(), 1, `应挂载 ${entry.panel}`);
        assert.equal(await panel.locator(entry.landmark).count(), 1, `${entry.panel} 应包含 ${entry.landmark}`);
      }
      assert.equal(await page.locator('#bill').isVisible(), false, '隐藏分类的 #bill 不应可见');
      assert.equal(await page.locator('#ledger').isVisible(), false, '隐藏分类的 #ledger 不应可见');

      // 底栏不遮内容：appShell 预留 ≥ 底栏高度的 padding，滚到底部页脚完整露出在底栏之上
      assert.ok(m.appShellPaddingBottom >= m.bar.rect.height + 8, `appShell 底部安全区不足：${m.appShellPaddingBottom} vs ${m.bar.rect.height}`);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(250);
      const bottom = await readLayout(page);
      assert.ok(bottom.footerRect.bottom <= bottom.bar.rect.top + 1, `滚到底后页脚不应被底栏遮住：footer.bottom=${bottom.footerRect.bottom}, bar.top=${bottom.bar.rect.top}`);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(200);
      await shot(page, 'tabs-390-receipt-light.png');
      assert.deepEqual(errors, []);
      await page.context().close();
    });

    await step('五个分类互斥切换：active/面板/内容对应、hash 同步、切换回新分类顶部、无横向溢出', async () => {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await gotoReady(page, baseUrl);
      // 按 对账→活动→夜账→规矩→小票 走一圈
      for (const entry of [...TABS.slice(1), TABS[0]]) {
        // 先把当前页面滚离顶部，验证切换后确实回到新分类顶部
        await page.evaluate(() => window.scrollTo(0, 300));
        await page.waitForTimeout(100);
        await page.locator(`[data-testid="tab-${entry.id}"]`).click();
        await page.waitForTimeout(220);
        const m = await readLayout(page);
        assert.deepEqual(m.tabs.filter((t) => t.selected === 'true').map((t) => t.id), [`tab-${entry.id}`], `点击 ${entry.label} 后应只选中该标签`);
        assert.deepEqual(m.panels.filter((p) => p.visible).map((p) => p.id), [entry.panel], `点击 ${entry.label} 后只显示 ${entry.panel}`);
        assert.deepEqual(m.sections.filter((s) => s.visible).map((s) => s.id), [entry.section], `点击 ${entry.label} 后只应看到 #${entry.section}`);
        assert.equal(m.hash, `#${entry.id}`, `切换 ${entry.label} 后 hash 应同步为 #${entry.id}`);
        const canScroll = m.scrollHeight - m.viewport.height > 4;
        assert.ok(!canScroll || m.scrollY <= 1, `切换 ${entry.label} 后应回到顶部，实际 scrollY=${m.scrollY}`);
        assert.equal(m.scrollWidth <= m.viewport.width + 1, true, `${entry.label} 分类横向溢出：${m.scrollWidth}/${m.viewport.width}`);
        const panel = page.locator(`#${entry.panel} ${entry.landmark}`).first();
        assert.equal(await panel.isVisible(), true, `${entry.label} 面板内 ${entry.landmark} 应可见`);
        await shot(page, `tabs-390-${entry.id}-light.png`);
      }
      assert.deepEqual(errors, []);
      await page.context().close();
    });

    await step('320×568 窄屏：五分类无横向溢出、标签不溢出、主 CTA 首屏内且不被底栏遮挡', async () => {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 320, height: 568, playerId: 'moyu' });
      await gotoReady(page, baseUrl);
      let m = await readLayout(page);
      assert.equal(m.bar.position, 'fixed');
      assert.ok(Math.abs(m.bar.rect.bottom - 568) <= 1, '320 底栏应贴底');
      for (const tab of m.tabs) {
        assert.ok(tab.rect.width >= 44 - 0.5 && tab.rect.height >= 44 - 0.5, `320 标签热区应 ≥44×44：${JSON.stringify(tab.rect)}`);
        assert.equal(tab.scrollOverflow <= 0, true, `320 标签文字不应横向溢出：${tab.id}`);
      }
      assert.ok(m.heroCtaRect && m.heroCtaRect.top >= 0 && m.heroCtaRect.bottom <= m.bar.rect.top + 0.5, `320 主 CTA 应在首屏内且不被底栏遮住：${JSON.stringify(m.heroCtaRect)} bar.top=${m.bar.rect.top}`);
      await shot(page, 'tabs-320-receipt-light.png');
      for (const entry of [...TABS.slice(1), TABS[0]]) {
        await page.locator(`[data-testid="tab-${entry.id}"]`).click();
        await page.waitForTimeout(180);
        m = await readLayout(page);
        assert.equal(m.scrollWidth <= m.viewport.width + 1, true, `320 ${entry.label} 横向溢出：${m.scrollWidth}/${m.viewport.width}`);
        assert.deepEqual(m.panels.filter((p) => p.visible).map((p) => p.id), [entry.panel], `320 点击 ${entry.label} 后只显示对应面板`);
        if (['receipt', 'bill', 'ledger', 'rules'].includes(entry.id)) await shot(page, `tabs-320-${entry.id}-light.png`);
      }
      assert.deepEqual(errors, []);
      await page.context().close();
    });

    await step('深/浅主题：选中与未选中标签对比度 ≥4.5、方角、无柔和阴影；主题切换保留当前分类', async () => {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.emulateMedia({ colorScheme: 'light' });
      await gotoReady(page, baseUrl);
      await openTab(page, 'ledger');

      async function assertTabStyle(label) {
        const m = await readLayout(page);
        assert.equal(m.tabs.length, 5, `${label}：底栏应仍有 5 个标签`);
        const active = m.tabs.find((t) => t.selected === 'true');
        const inactive = m.tabs.filter((t) => t.selected !== 'true');
        assert.ok(active && inactive.length === 4, `${label}：应恰有 1 个选中标签`);
        for (const tab of m.tabs) {
          const fg = parseRgb(tab.fg);
          const bg = parseRgb(tab.bg);
          assert.ok(fg && bg && bg.a > 0.9, `${label} ${tab.id} 应有实色底与文字色：fg=${tab.fg}, bg=${tab.bg}`);
          const ratio = contrastRatio(fg, bg);
          assert.ok(ratio >= 4.5, `${label} ${tab.id} 对比度 ${ratio.toFixed(2)} < 4.5（fg=${tab.fg}, bg=${tab.bg}）`);
          assert.ok(tab.radius.every((v) => v <= 0.5), `${label} ${tab.id} 应为方角：${JSON.stringify(tab.radius)}`);
          assert.equal(tab.filter, 'none', `${label} ${tab.id} 不应有 filter 阴影`);
          assert.equal(/\d+px\s+\d+px\s+[1-9]\d*px/.test(tab.shadow), false, `${label} ${tab.id} 不应有柔和阴影：${tab.shadow}`);
        }
        assert.notEqual(active.bg, inactive[0].bg, `${label}：选中标签应有明确不同的实色底`);
        assert.notEqual(active.fg, inactive[0].fg, `${label}：选中标签文字色应对比未选中`);
        assert.equal(m.panels.filter((p) => p.visible).map((p) => p.id).join(','), 'panel-ledger', `${label}：主题切换不应改变当前分类`);
        return m;
      }

      const light = await assertTabStyle('浅色');
      await shot(page, 'tabs-390-ledger-light.png');
      await page.locator('[data-testid="toggle-theme"]').click();
      await page.waitForTimeout(250);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark', '主题键应切到深色');
      await assertTabStyle('深色');
      await shot(page, 'tabs-390-ledger-dark.png');
      for (const entry of [TABS[0], TABS[1], TABS[3]]) {
        await page.locator(`[data-testid="tab-${entry.id}"]`).click();
        await page.waitForTimeout(180);
        await shot(page, `tabs-390-${entry.id}-dark.png`);
      }
      // 深色下主 CTA 仍可操作且对比度合格
      await openTab(page, 'receipt');
      await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
      assert.equal(await page.locator('[data-testid="hero-evidence-mobile"]').isEnabled(), true, '深色小票主 CTA 应可点');
      assert.deepEqual(errors, []);
      await page.context().close();
    });

    await step('键盘与 ARIA：方向键/Home/End 切换并移动焦点，面板与选中态同步，hash 同步', async () => {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await gotoReady(page, baseUrl);
      await page.locator('[data-testid="tab-receipt"]').focus();
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'tab-receipt', '应能聚焦当前标签');

      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(180);
      let m = await readLayout(page);
      assert.equal(m.activeElementId, 'tab-bill', '→ 后焦点应到下一标签');
      assert.equal(m.hash, '#bill', '→ 后 hash 应同步');
      assert.deepEqual(m.panels.filter((p) => p.visible).map((p) => p.id), ['panel-bill'], '→ 后应显示对账面板');
      assert.deepEqual(m.tabs.filter((t) => t.selected === 'true').map((t) => t.id), ['tab-bill'], '→ 后只选中对账');
      assert.equal(m.tabs.find((t) => t.id === 'tab-bill').tabIndex, 0, '新选中标签应进入 Tab 序列');
      assert.equal(m.tabs.find((t) => t.id === 'tab-receipt').tabIndex, -1, '旧标签应移出 Tab 序列');

      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(150);
      m = await readLayout(page);
      assert.equal(m.activeElementId, 'tab-play');
      assert.deepEqual(m.panels.filter((p) => p.visible).map((p) => p.id), ['panel-play']);
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(150);
      m = await readLayout(page);
      assert.equal(m.activeElementId, 'tab-bill', '← 应回到上一标签');
      assert.deepEqual(m.panels.filter((p) => p.visible).map((p) => p.id), ['panel-bill']);
      await page.keyboard.press('End');
      await page.waitForTimeout(150);
      m = await readLayout(page);
      assert.equal(m.activeElementId, 'tab-rules', 'End 应到最后一个分类');
      assert.deepEqual(m.panels.filter((p) => p.visible).map((p) => p.id), ['panel-rules']);
      await page.keyboard.press('Home');
      await page.waitForTimeout(150);
      m = await readLayout(page);
      assert.equal(m.activeElementId, 'tab-receipt', 'Home 应回第一个分类');
      assert.deepEqual(m.panels.filter((p) => p.visible).map((p) => p.id), ['panel-receipt']);
      // 循环：从第一个按 ← 回到最后一个
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(150);
      m = await readLayout(page);
      assert.equal(m.activeElementId, 'tab-rules', '← 在第一个标签应循环到最后一个');
      assert.deepEqual(m.panels.filter((p) => p.visible).map((p) => p.id), ['panel-rules']);
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(150);
      m = await readLayout(page);
      assert.equal(m.activeElementId, 'tab-receipt', '→ 在最后一个标签应循环回第一个');
      assert.equal(m.scrollWidth <= m.viewport.width + 1, true, '键盘切换后不应横向溢出');
      assert.deepEqual(errors, []);
      await page.context().close();
    });

    await step('深链与锚点：#bill 直开定位对账；hashchange 与页脚 #bill/#top 链接可切分类', async () => {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(`${baseUrl}#bill`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(650);
      let m = await readLayout(page);
      assert.deepEqual(m.tabs.filter((t) => t.selected === 'true').map((t) => t.id), ['tab-bill'], '直开 #bill 应选中对账');
      assert.deepEqual(m.panels.filter((p) => p.visible).map((p) => p.id), ['panel-bill'], '直开 #bill 应显示对账面板');
      assert.equal(await page.locator('#bill').isVisible(), true, '#bill 直开后对账区块应可见');
      assert.ok(!m.heroCtaRect || m.heroCtaRect.width === 0 || m.heroCtaRect.height === 0, '对账分类下小票主 CTA 应随面板隐藏（无可见尺寸）');
      await shot(page, 'tabs-390-deeplink-bill.png');

      await page.evaluate(() => { window.location.hash = '#ledger'; });
      await waitUntil(async () => (await readLayout(page)).hash === '#ledger' && (await readLayout(page)).panels.find((p) => p.id === 'panel-ledger')?.visible, '#ledger hashchange 切到夜账');
      m = await readLayout(page);
      assert.deepEqual(m.tabs.filter((t) => t.selected === 'true').map((t) => t.id), ['tab-ledger'], 'hashchange #ledger 应选中夜账');
      assert.equal(await page.locator('#ledger').isVisible(), true, '#ledger 应可见');

      // 页脚链接：#bill → 对账；#top → 小票
      await page.locator('footer a[href="#bill"]').first().click();
      await waitUntil(async () => (await readLayout(page)).panels.find((p) => p.id === 'panel-bill')?.visible, '页脚 #bill 切到对账');
      m = await readLayout(page);
      assert.deepEqual(m.tabs.filter((t) => t.selected === 'true').map((t) => t.id), ['tab-bill'], '页脚 #bill 应选中对账');
      await page.locator('footer a[href="#top"]').first().click();
      await waitUntil(async () => (await readLayout(page)).panels.find((p) => p.id === 'panel-receipt')?.visible, '页脚 #top 切回小票');
      m = await readLayout(page);
      assert.deepEqual(m.tabs.filter((t) => t.selected === 'true').map((t) => t.id), ['tab-receipt'], '页脚 #top 应回到小票');
      assert.equal(await page.locator('#top').isVisible(), true, '#top 应可见');
      assert.deepEqual(errors, []);
      await page.context().close();
    });

    await step('跨分类带路：交凭证后的 Toast「看比分」切到对账并滚到对账区块', async () => {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'owen' });
      await gotoReady(page, baseUrl);
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      const dialog = page.locator('dialog[open]');
      await dialog.waitFor({ state: 'visible' });
      await dialog.locator('input[type="time"]').first().fill('00:40');
      await dialog.locator('[data-testid="evidence-submit"]').click();
      await dialog.waitFor({ state: 'hidden', timeout: 15_000 });
      const toastAction = page.locator('[data-testid="toast"] button', { hasText: '看比分' });
      await toastAction.waitFor({ state: 'visible', timeout: 5_000 });
      await toastAction.click();
      await waitUntil(async () => {
        const m = await readLayout(page);
        return m.hash === '#bill' && m.panels.find((p) => p.id === 'panel-bill')?.visible;
      }, 'Toast「看比分」应切到对账');
      await page.waitForTimeout(450);
      const m = await readLayout(page);
      assert.deepEqual(m.tabs.filter((t) => t.selected === 'true').map((t) => t.id), ['tab-bill'], 'Toast 带路后应选中对账');
      assert.equal(await page.locator('#bill').isVisible(), true, 'Toast 带路后对账区块应可见');
      const billTop = await page.evaluate(() => Math.round(document.getElementById('bill')?.getBoundingClientRect().top ?? -999));
      assert.ok(billTop >= 0 && billTop <= 180, `Toast 带路后应对齐对账区块顶部：billTop=${billTop}`);
      await shot(page, 'tabs-390-toast-cross-bill.png');
      assert.deepEqual(errors, []);
      await page.context().close();
    });
  } finally {
    await env.close();
  }

  await step('跨分类带路：未开账时手机主 CTA 切到夜账并滚到开账预告（不弹禁用表单）', async () => {
    const env = await launchMobileAudit({ clockIso: '2026-12-24T19:00:00.000Z', startNight: '2026-12-27' });
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForTimeout(400);
      const ctaText = await page.locator('[data-testid="hero-evidence-mobile"]').innerText();
      assert.ok(ctaText.includes('看开账安排'), `未开账小票主按钮应为看开账安排：${ctaText}`);
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      await waitUntil(async () => {
        const m = await readLayout(page);
        return m.hash === '#ledger' && m.panels.find((p) => p.id === 'panel-ledger')?.visible;
      }, '未开账主 CTA 应切到夜账分类');
      await page.waitForTimeout(800);
      const m = await readLayout(page);
      assert.deepEqual(m.tabs.filter((t) => t.selected === 'true').map((t) => t.id), ['tab-ledger'], '未开账主 CTA 后应选中夜账');
      assert.equal(m.dialogCount, 0, '未开账不应打开禁用表单');
      assert.equal(await page.locator('[data-testid="ledger-week-preview"]').isVisible(), true, '应看到开账预告');
      const pos = await page.evaluate(() => ({
        y: Math.round(window.scrollY),
        top: Math.round(document.getElementById('ledger')?.getBoundingClientRect().top ?? -999),
      }));
      // 分类模式下其他大区块已隐藏，夜账本身就在页面上方：以区块顶部贴到视口顶端（scroll-margin 内）为准。
      assert.ok(pos.y >= 0 && pos.top >= 0 && pos.top <= 180, `应滚到夜账开账预告：${JSON.stringify(pos)}`);
      assert.equal(m.scrollWidth <= m.viewport.width + 1, true, '跨分类带路后不应横向溢出');
      await shot(page, 'tabs-390-cross-tab-ledger.png');
      assert.deepEqual(errors, []);
      await page.context().close();
    } finally {
      await env.close();
    }
  });

  await step('1440 桌面保持总览（无底栏、五区块同时可见）；900/901 断点双向响应', async () => {
    const env = await launchMobileAudit({ clockIso: OPEN_CLOCK, seedRecords: SEED });
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 1440, height: 1000, playerId: 'moyu' });
      await gotoReady(page, baseUrl);
      let m = await readLayout(page);
      assert.equal(m.bar, null, '桌面不应渲染底部分类栏');
      assert.equal(await page.locator('[data-testid="bottom-tabbar"]').count(), 0, '桌面 DOM 中不应有底栏');
      assert.equal(await page.locator('[data-testid="tabpanel-receipt"]').count(), 0, '桌面不应使用分类面板包裹');
      for (const section of ['top', 'bill', 'play', 'ledger', 'rules']) {
        assert.equal(await page.locator(`#${section}`).isVisible(), true, `桌面总览应同时显示 #${section}`);
      }
      assert.equal(await page.locator('nav[aria-label="页面导航"]').isVisible(), true, '桌面顶部导航应保留');
      assert.equal(await page.locator('nav[aria-label="快捷跳转"]').count(), 0, '旧 mobileQuickNav 应已移除');
      assert.equal(await page.locator('[data-testid="dock-evidence-cta"]').count(), 0, '旧 mobileDock 应已移除');
      assert.equal(await page.locator('[data-testid="hero-evidence-cta"]').isVisible(), true, '桌面主 CTA 应可见');
      assert.equal(m.scrollWidth <= m.viewport.width + 1, true, '桌面 1440 不应横向溢出');
      await shot(page, 'tabs-1440-desktop-overview.png');

      // 901 仍为桌面总览；900 进入分类模式（JS matchMedia 与 CSS 同步）
      await page.setViewportSize({ width: 901, height: 1000 });
      await page.waitForTimeout(250);
      m = await readLayout(page);
      assert.equal(m.bar, null, '901px 应仍为桌面总览');
      assert.equal(await page.locator('#rules').isVisible(), true, '901px 应同时看到全部区块');

      await page.setViewportSize({ width: 900, height: 1000 });
      await page.waitForTimeout(300);
      m = await readLayout(page);
      assert.ok(m.bar, '900px 应进入分类模式并显示底栏');
      assert.equal(m.tabs.length, 5, '900px 应显示 5 个分类标签');
      assert.equal(m.panels.filter((p) => p.visible).length, 1, '900px 一次只显示一个分类面板');
      assert.equal(m.panels.find((p) => p.visible).id, 'panel-receipt', '900px 默认显示小票');
      assert.equal(await page.locator('#rules').isVisible(), false, '900px 时非当前分类应隐藏');
      assert.ok(m.heroCtaRect && m.heroCtaRect.top >= 0, '900px 小票主按钮应可见');

      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.waitForTimeout(300);
      m = await readLayout(page);
      assert.equal(m.bar, null, '回到 1440 应恢复桌面总览');
      for (const section of ['top', 'bill', 'play', 'ledger', 'rules']) {
        assert.equal(await page.locator(`#${section}`).isVisible(), true, `回到桌面后应同时显示 #${section}`);
      }
      assert.deepEqual(errors, []);
      await page.context().close();
    } finally {
      await env.close();
    }
  });

  console.log(`\n分类标签布局专项：全部 ${stepIndex} 组通过。截图在 tests/screenshots/tabs/`);
}

main().catch((error) => {
  console.error('\n分类标签布局专项失败：', error && error.stack ? error.stack : error);
  process.exit(1);
});
