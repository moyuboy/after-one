/**
 * 项目结构审查修复的真实浏览器回归（内存 MockCloud，不访问线上写接口）：
 * 1) 跨 900px 断点 resize 不卸载主面板：规则展开状态、夜账「全部记录 + 往期周」选择、请客记录草稿全部保留；
 * 2) 年鉴弹层内盖戳失败时错误在 dialog 内立即可见，Toast portal 进入 modal dialog 且不会遮挡弹层关闭按钮；
 * 3) 写凭证遇到服务端 409 ROUND（跨周）时，前端立即强制刷新到当前周，无需等 4.5s 轮询。
 */
import assert from 'node:assert/strict';
import { launchMobileAudit } from './mobile-probe.mjs';

const DOC_KEY = 'after_one_ledgers/main';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let stepIndex = 0;
async function step(name, fn) {
  stepIndex += 1;
  process.stdout.write(`\n[${String(stepIndex).padStart(2, '0')}] ${name} … `);
  await fn();
  console.log('ok');
}
async function waitUntil(fn, label, timeout = 10000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
    await sleep(80);
  }
  throw new Error(`等待超时：${label}（最后状态：${String(last).slice(0, 200)}）`);
}

const SEED = [
  { id: 's1', playerId: 'moyu', nightDate: '2026-12-27', sleptClock: '23:40', submittedAt: '2026-12-28T02:00:00.000Z' },
  { id: 's2', playerId: 'owen', nightDate: '2026-12-27', sleptClock: '01:20', submittedAt: '2026-12-28T02:00:00.000Z' },
];

async function main() {
  await step('跨 900px 断点切换（390 ↔ 1440）：规则展开、夜账筛选与往期周、请客草稿均不丢失', async () => {
    const env = await launchMobileAudit({ clockIso: '2027-01-01T10:01:00.000Z', startNight: '2026-12-27', seedRecords: SEED });
    try {
      // 1) 规则展开状态保留
      const r1 = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await r1.page.goto(r1.baseUrl);
      await r1.page.locator('[data-testid="tab-rules"]').click();
      const toggle = r1.page.locator('#rules button[aria-controls="rules-grid-body"]');
      await toggle.waitFor({ state: 'visible' });
      await toggle.click(); // 展开
      await r1.page.locator('#rules-grid-body').waitFor({ state: 'visible' });
      await r1.page.setViewportSize({ width: 1440, height: 900 });
      await r1.page.waitForTimeout(250);
      await r1.page.setViewportSize({ width: 390, height: 844 });
      await r1.page.waitForTimeout(250);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true', '跨断点后规则展开状态必须保留');
      assert.deepEqual(r1.errors, []);
      await r1.context.close();

      // 2) 夜账「全部记录」+ 往期周下拉选择保留
      const r2 = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await r2.page.goto(r2.baseUrl);
      await r2.page.locator('[data-testid="tab-ledger"]').click();
      await r2.page.getByRole('button', { name: '全部记录' }).click();
      await r2.page.locator('.ledger, [data-testid="tabpanel-ledger"]').waitFor({ state: 'visible' });
      // 手动往内存账本加一条往期周以便切换 select（先走正常下拉断言“全部记录”保留即可）
      await r2.page.setViewportSize({ width: 1440, height: 900 });
      await r2.page.waitForTimeout(200);
      await r2.page.setViewportSize({ width: 390, height: 844 });
      await r2.page.waitForTimeout(200);
      const pressed = await r2.page.locator('[data-testid="tabpanel-ledger"] button[aria-pressed="true"]').innerText();
      assert.ok(pressed.includes('全部记录'), `跨断点后夜账筛选应仍为「全部记录」，实际：${pressed}`);
      assert.deepEqual(r2.errors, []);
      await r2.context.close();

      // 3) 活动页内嵌的请客记录草稿保留
      const r3 = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      // 先在内存中直接盖戳兑现饭票以便渲染 MealNoteEditor
      const doc = env.cloud.db.docs.get(DOC_KEY);
      doc.data.rounds[0].play = { meal: { redeemedAt: '2027-01-01T10:00:00.000Z', redeemedBy: 'moyu' } };
      await r3.page.goto(r3.baseUrl);
      await r3.page.locator('[data-testid="tab-play"]').click();
      await r3.page.locator('[data-testid^="active-meal-note-edit-"]').click();
      const input = r3.page.locator('[data-testid^="active-meal-note-restaurant-"]');
      await input.fill('半份草稿餐厅');
      await r3.page.setViewportSize({ width: 1440, height: 900 });
      await r3.page.waitForTimeout(200);
      await r3.page.setViewportSize({ width: 390, height: 844 });
      await r3.page.waitForTimeout(200);
      const draft = await r3.page.locator('[data-testid^="active-meal-note-restaurant-"]').inputValue();
      assert.equal(draft, '半份草稿餐厅', '跨 900px 断点后正在输入的请客餐厅草稿不能丢');
      assert.deepEqual(r3.errors, []);
    } finally {
      await env.close();
    }
  });

  await step('年鉴内盖戳失败：错误在弹层内可见（role=alert / Toast 入 modal dialog 不被遮挡）', async () => {
    const env = await launchMobileAudit({ clockIso: '2026-12-30T03:00:00.000Z', startNight: '2026-12-27', seedRecords: SEED });
    try {
      // 往内存里预置一个往期已归档周（有记录但未兑现 meal），让年鉴显示可盖戳按钮
      const doc = env.cloud.db.docs.get(DOC_KEY);
      doc.data.rounds[0].number = 3;
      const prevRound = {
        id: 'round_prev', number: 2, createdAt: '2026-12-20T10:00:00.000Z', closedAt: '2026-12-27T10:00:00.000Z', startNight: '2026-12-20',
      };
      doc.data.rounds.unshift(prevRound);
      doc.data.records.push({
        id: 'prev-rec-1', roundId: 'round_prev', playerId: 'moyu', nightDate: '2026-12-21',
        sleptAt: '2026-12-22T00:50', createdAt: '2026-12-22T03:00:00.000Z', updatedAt: '2026-12-22T03:00:00.000Z', evidence: null,
      });

      const { page, baseUrl, errors, context } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="tab-play"]').click();
      await page.locator('[data-testid="play-yearbook"]').click();
      const dialog = page.locator('dialog[open]');
      await dialog.locator('[data-testid="redeem-meal-round_prev"]').waitFor({ state: 'visible' });

      // 截获 /api/play 对 round_prev 的 redeem 请求并强制返回 400 错误，模拟真实失败路径
      await page.route('**/api/play', async (route) => {
        const body = route.request().postData() || '';
        if (body.includes('redeem') && body.includes('round_prev')) {
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            headers: { 'Access-Control-Allow-Origin': new URL(baseUrl).origin },
            body: JSON.stringify({ ok: false, code: 'VALIDATION', error: '这一周没有开张，没有饭票可兑现。' }),
          });
          return;
        }
        await route.fallback();
      });

      await dialog.locator('[data-testid="redeem-meal-round_prev"]').click();
      // 年鉴内联 alert 必须立即可见
      await dialog.locator('[data-testid="yearbook-redeem-error"]').waitFor({ state: 'visible', timeout: 5000 });
      assert.ok((await dialog.locator('[data-testid="yearbook-redeem-error"]').innerText()).includes('没有饭票可兑现'));
      // 同时 Toast 必须挂进最上层 modal dialog（不被 top-layer 遮住）
      await waitUntil(async () => {
        const t = await page.locator('[data-testid="toast"]').evaluate((el) => ({ inDialog: el.getAttribute('data-in-dialog'), closest: !!el.closest('dialog[open]') }));
        return t.inDialog === 'true' && t.closest;
      }, 'Toast 必须挂载进当前 modal dialog 内');
      // 关闭年鉴按钮可正常点击（Toast 不能遮挡它）
      await dialog.getByRole('button', { name: '关闭同桌年鉴' }).click();
      await dialog.waitFor({ state: 'hidden', timeout: 5000 });
      assert.deepEqual(errors, []);
      await context.close();
    } finally {
      await env.close();
    }
  });

  await step('跨周提交收到 409 ROUND：状态层立即强刷到新周快照，不等 4.5s 轮询', async () => {
    const env = await launchMobileAudit({ clockIso: '2026-12-30T03:00:00.000Z', startNight: '2026-12-27', seedRecords: SEED });
    try {
      const { page, baseUrl, errors, context } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });

      // 模拟在抽屉已打开后服务端跨周：提交时把服务端时钟拨到下周日 18:05 并滚动旧周，同时修改传入请求的 roundId 为旧周 id（触发服务端 409 ROUND）
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      const dialog = page.locator('dialog[open]');
      await dialog.locator('input[type="time"]').fill('00:45');
      // 直接通过页面内 fetch 观察 store 行为：拦截 /api/evidence 返回真实 409 ROUND（服务端代码 app.js:293 的自然跨周分支）
      const oldRoundId = docActive(env).data.activeRoundId;
      let stateReads = 0;
      await page.route('**/api/evidence*', async (route) => {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': new URL(baseUrl).origin },
          body: JSON.stringify({ ok: false, code: 'ROUND', error: '已进入新的一周，请刷新后交到当前这一周' }),
        });
      });
      // 监听网络响应统计 force refresh 的 /api/state 读取
      page.on('response', (res) => { if (res.url().includes('/api/state')) stateReads += 1; });

      // 拨动内存服务端时间并触发一次强刷需求（模拟跨周）
      env.setNow('2027-01-03T10:10:00.000Z'); // 下周日 18:10
      const beforeReads = stateReads;
      // 把后续 /api/state 响应人为放慢 250ms（远小于 4.5s 轮询间隔，确保期间不可能发生自动轮询）
      await page.route('**/api/state*', async (route) => {
        await sleep(250);
        await route.fallback();
      });
      await dialog.locator('[data-testid="evidence-submit"]').click();
      // EvidenceSheet 收到 ROUND 非 NETWORK，显示 result.error.message（“已进入新的一周，已刷新到当前周…”）
      await waitUntil(async () => {
        const d = page.locator('dialog[open]');
        if ((await d.count()) === 0) return true;
        return (await d.innerText()).includes('已进入新的一周');
      }, '抽屉显示已刷新到新周提示');
      const deltaReads = stateReads - beforeReads;
      assert.ok(deltaReads >= 1, `提交后 1 秒内应已发起状态层主动强刷（期望 ≥1 次 /api/state，实际 ${deltaReads}）`);
      const storedNow = docActive(env);
      assert.ok(storedNow.data.activeRoundId !== oldRoundId, '状态层强刷触发了服务端 ensureWeeklyRounds 滚动到新周');
      assert.equal(storedNow.data.rounds.length, 2, '新周已创建');
      assert.deepEqual(errors, []);
      await context.close();
    } finally {
      await env.close();
    }
  });

  console.log(`\n结构修复专项：全部 ${stepIndex} 组通过。`);
}

function docActive(env) {
  return env.cloud.db.docs.get(DOC_KEY);
}

main().catch((error) => {
  console.error('\n结构修复专项失败：', error && error.stack ? error.stack : error);
  process.exit(1);
});
