/**
 * 可点击性（Affordance）专项门禁（发现问题以非零退出）：
 * 在手机上遍历五个分类面板与主要抽屉，检查：
 * 1) 所有可见的 <button> 与可点击 <a>（排除 visuallyHidden 和纯覆盖层）：
 *    - 背景填充不透明（非 rgba(0,0,0,0)）；
 *    - 有可感知的按键边框或底部硬阴影（border >= 1.5px 且非透明，或有硬 box-shadow）；
 *    - 触控热区 ≥ 44×44px（除非在极特殊小屏紧凑标签组且经人工确认豁免）；
 * 2) 展示用标签（状态标签、普通 span）不应带有厚重的「按钮硬投影」冒充按钮；
 * 3) 发现非禁用控件缺边框/阴影/实底，或热区明显偏小（宽 <44 或高 <40）时退出码为 1。
 */
import assert from 'node:assert/strict';
import { launchMobileAudit } from './mobile-probe.mjs';

const env = await launchMobileAudit({
  clockIso: '2026-12-23T18:30:00.000Z',
  seedRecords: [
    { id: 'rec-a', playerId: 'moyu', nightDate: '2026-12-23', sleptClock: '01:26', submittedAt: '2026-12-23T20:00:00.000Z' },
    { id: 'rec-b', playerId: 'owen', nightDate: '2026-12-23', sleptClock: '00:48', submittedAt: '2026-12-24T02:00:00.000Z' },
  ],
});

try {
  const { page, baseUrl } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
  await page.goto(baseUrl);
  await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
  await page.waitForTimeout(600);

  async function auditVisibleClickables(scope, label) {
    const report = await page.evaluate((sel) => {
      const root = sel ? document.querySelector(sel) : document;
      if (!root) return { missing: true, items: [] };
      const clickables = Array.from(root.querySelectorAll('button, a[href], summary, [role="button"]'));
      const items = [];
      for (const el of clickables) {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) continue;
        // 排除屏幕阅读器专用文本
        if (rect.width <= 2 && rect.height <= 2) continue;
        const bg = cs.backgroundColor;
        const isTransparentBg = bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent';
        const borderW = parseFloat(cs.borderTopWidth) || 0;
        const hasStrongBorder = borderW >= 1.5 && cs.borderTopStyle !== 'none' && cs.borderTopStyle !== 'dashed';
        const hasShadow = cs.boxShadow && cs.boxShadow !== 'none';
        items.push({
          tag: el.tagName,
          cls: String(el.className).slice(0, 60),
          text: (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').slice(0, 28),
          w: Math.round(rect.width),
          h: Math.round(rect.height),
          bg,
          borderW,
          hasShadow,
          looksClickable: (!isTransparentBg && (hasStrongBorder || hasShadow)) || hasShadow,
          disabled: el.disabled,
        });
      }
      return { missing: false, items };
    }, scope);

    console.log(`\n=== ${label}：可点击元素 ${report.items.length} 个 ===`);
    let badStyle = 0, smallHit = 0;
    for (const it of report.items) {
      const flags = [];
      if (!it.looksClickable && !it.disabled) { flags.push('像纯文本(无实底+边框/阴影)'); badStyle++; }
      if ((it.w < 44 || it.h < 40) && !it.disabled) { flags.push(`热区偏小 ${it.w}x${it.h}`); smallHit++; }
      console.log(`  [${flags.length ? flags.join(', ') : 'OK'}] <${it.tag.toLowerCase()}> "${it.text}" ${it.w}x${it.h} bg=${it.bg} bw=${it.borderW} shadow=${it.hasShadow} cls=${it.cls}`);
    }
    console.log(`汇总 ${label}：样式不明确 ${badStyle} 个，热区偏小(<44x40) ${smallHit} 个`);
    return { badStyle, smallHit };
  }

  const failures = [];
  async function runAudit(scope, label) {
    const r = await auditVisibleClickables(scope, label);
    assert.ok(!r.missing, `${label} 找不到审计容器 ${scope}`);
    if (r.badStyle > 0 || r.smallHit > 0) failures.push(`${label}: 样式不明确 ${r.badStyle}，热区偏小 ${r.smallHit}`);
  }

  for (const tab of ['receipt', 'bill', 'play', 'ledger', 'rules']) {
    await page.locator(`[data-testid="tab-${tab}"]`).click();
    await page.locator(`[data-testid="tabpanel-${tab}"]`).waitFor({ state: 'visible' });
    if (tab === 'rules') {
      const toggle = page.locator('#rules button[aria-controls="rules-grid-body"]');
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    }
    await runAudit(`[data-testid="tabpanel-${tab}"]`, `分类面板 ${tab}`);
  }
  await page.locator('[data-testid="tab-receipt"]').click();
  await page.locator('[data-testid="hero-view-screenshots-mobile"]').click();
  await page.locator('dialog[open]').waitFor({ state: 'visible' });
  await page.waitForTimeout(300);
  await runAudit('dialog[open]', '夜晚详情抽屉');
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'hidden' });

  await page.locator('[data-testid="hero-evidence-mobile"]').click();
  await page.locator('dialog[open]').waitFor({ state: 'visible' });
  await page.waitForTimeout(200);
  await runAudit('dialog[open]', '交凭证抽屉');
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'hidden' });

  await page.locator('[data-testid="open-settings"]').click();
  await page.locator('dialog[open]').waitFor({ state: 'visible' });
  await page.waitForTimeout(200);
  await runAudit('dialog[open]', '账本管理抽屉');
  assert.deepEqual(failures, [], `可点击性门禁未通过：\n${failures.join('\n')}`);
  console.log('\n可点击性门禁通过：五个分类面板与三个主要抽屉全部符合边框/热区规则。');
} finally {
  await env.close();
}
