/**
 * 回归：本次审查修复的浏览器行为（内存 MockCloud，不触碰线上）。
 * 覆盖：进行中周报契约、设备时钟偏差、减少动效、跨标签页封票提示、年鉴比拼夜过滤。
 * 运行前需 `npm run build`。
 */
import assert from 'node:assert/strict';
import { launchMobileAudit, openTab } from './mobile-probe.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const DOC_KEY = 'after_one_ledgers/main';
const START = '2026-12-27';
const ONE_RECORD = [
  { id: 'fix-year-sun', playerId: 'moyu', nightDate: START, sleptClock: '23:30', submittedAt: '2026-12-27T16:30:00.000Z' },
];

let stepIndex = 0;
async function step(name, fn) {
  stepIndex += 1;
  process.stdout.write(`\n[${String(stepIndex).padStart(2, '0')}] ${name} … `);
  await fn();
  console.log('ok');
}

async function waitUntil(fn, label, timeout = 10000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(100);
  }
  throw new Error(`等待超时：${label}（${String(last).slice(0, 220)}）`);
}

async function waitText(locator, fragment, timeout = 10000) {
  await waitUntil(async () => (await locator.first().innerText()).includes(fragment), fragment, timeout);
}

async function main() {
  await step('进行中周报只显示契约当前进度；真正的封账后才显示没达成', async () => {
    const env = await launchMobileAudit({
      clockIso: '2026-12-28T02:00:00.000Z', // 周一 10:00 北京，开放期
      startNight: START,
      seedRecords: ONE_RECORD,
    });
    try {
      const { page, baseUrl, errors, context } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
      await openTab(page, 'play');
      await page.locator('[data-testid="goal-option-three-on-time"]').click();
      await waitText(page.locator('[data-testid="toast"]'), '早睡契约已定');
      await waitText(page.locator('[data-testid="goal-card"]'), '进行中 · 1 / 3 夜准点');

      await page.locator('[data-testid="play-weekly-report"]').click();
      const report = page.locator('[data-testid="weekly-report"]');
      await report.waitFor({ state: 'visible' });
      const provisional = await report.innerText();
      assert.ok(provisional.includes('→ 进行中') && provisional.includes('1 / 3 夜准点'), `预览应显示当前进度：${provisional.slice(0, 900)}`);
      assert.ok(!provisional.includes('→ 没达成'), '开放期预览不应提前判没达成');
      const provisionalCopy = (await page.locator('[data-testid="weekly-report-text"]').textContent()) || '';
      assert.ok(provisionalCopy.includes('摸鱼：至少 3 夜准点 → 进行中 · 1 / 3 夜准点'), '复制文字应与页面一致');
      assert.ok(!provisionalCopy.includes('至少 3 夜准点 → 没达成'), '复制文字不应提前判负');
      await page.locator('[data-testid="weekly-report-close"]').click();
      await report.waitFor({ state: 'hidden' });

      const closedAt = new Date('2027-01-01T10:01:00.000Z'); // 周五 18:01 北京，真正封账
      env.setNow(closedAt);
      await page.clock.setSystemTime(closedAt);
      await page.evaluate(() => {
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('online'));
      });
      await waitUntil(async () => (await page.locator('[data-testid="week-status-banner"]').innerText()).includes('第 01 周已封账'), '前端封账');
      await page.locator('[data-testid="play-weekly-report"]').click();
      await report.waitFor({ state: 'visible' });
      await waitUntil(async () => {
        const text = await report.innerText();
        return text.includes('→ 没达成') && text.includes('1 / 3 夜准点');
      }, '定稿周报显示最终契约结果');
      const finalCopy = (await page.locator('[data-testid="weekly-report-text"]').textContent()) || '';
      assert.ok(finalCopy.includes('摸鱼：至少 3 夜准点 → 没达成 · 1 / 3 夜准点'), '封账后复制文字应显示最终结果');
      assert.ok(!finalCopy.includes('→ 进行中'), '定稿文字不应残留进行中');
      assert.deepEqual(errors, []);
      await context.close();
    } finally {
      await env.close();
    }
  });

  await step('本机时钟快或慢都按服务端时间校准；减少动效时老虎机不连续换格', async () => {
    const env = await launchMobileAudit({
      clockIso: '2026-12-30T03:00:00.000Z', // 周三 11:00 北京，开放期
      startNight: START,
      seedRecords: ONE_RECORD,
    });
    try {
      const first = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      const { page, baseUrl, errors } = first;
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
      await openTab(page, 'play');
      assert.equal(await page.locator('[data-testid="menu-spin"]').count(), 0);

      const localAhead = new Date('2027-01-01T10:01:00.000Z');
      await page.clock.setSystemTime(localAhead);
      let response = page.waitForResponse((res) => res.url().endsWith('/api/state') && res.request().method() === 'GET');
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      let payload = await (await response).json();
      assert.equal(payload.serverNow, env.getNow().toISOString(), '响应应以服务端时钟为准');
      await page.waitForTimeout(650);
      assert.equal(await page.locator('[data-testid="week-status-banner"]').count(), 0, '本机拨快不应出现封账横幅或提前揭晓');
      assert.equal(await page.locator('[data-testid="menu-spin"]').count(), 0, '本机拨快不应放出老虎机按钮');
      assert.ok((await page.locator('[data-testid="prediction-card"]').innerText()).includes('押 Owen 请'), '开放期押票入口应保留');

      const closedAt = new Date('2027-01-01T10:01:00.000Z');
      env.setNow(closedAt);
      await page.clock.setSystemTime(new Date('2026-12-30T03:00:00.000Z')); // 本机反而慢了
      response = page.waitForResponse((res) => res.url().endsWith('/api/state') && res.request().method() === 'GET');
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      payload = await (await response).json();
      assert.equal(payload.serverNow, closedAt.toISOString());
      await waitUntil(async () => (await page.locator('[data-testid="week-status-banner"]').innerText()).includes('第 01 周已封账'), '按服务端进入封账态');
      assert.equal(await page.locator('[data-testid="menu-spin"]').count(), 1, '服务端已封账且有凭证时应允许开摇');
      assert.deepEqual(errors, []);

      // 新建一个开启减少动效的页面：服务端已封账、本机初始较慢，进入页面后也应被校准为封账态。
      const rm = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await rm.page.emulateMedia({ reducedMotion: 'reduce' });
      await rm.page.goto(rm.baseUrl);
      await rm.page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible', timeout: 15000 });
      await openTab(rm.page, 'play');
      const spin = rm.page.locator('[data-testid="menu-spin"]');
      await spin.waitFor({ state: 'visible', timeout: 10000 });
      await rm.page.evaluate(() => {
        window.__fixReelMutations = 0;
        const reels = document.querySelector('[data-testid="menu-reels"]');
        window.__fixReelObserver = new MutationObserver(() => { window.__fixReelMutations += 1; });
        window.__fixReelObserver.observe(reels, { subtree: true, childList: true, characterData: true });
      });
      const startedAt = Date.now();
      await spin.click();
      await waitUntil(async () => (await spin.innerText()).includes('再摇一次'), '减少动效时立即定稿', 3000);
      const elapsed = Date.now() - startedAt;
      await rm.page.waitForTimeout(180);
      const mutations = await rm.page.evaluate(() => {
        window.__fixReelObserver.disconnect();
        return window.__fixReelMutations;
      });
      assert.ok(elapsed < 1000, `减少动效不应等待 1.1 秒滚轮，实际 ${elapsed}ms`);
      assert.ok(mutations <= 8, `减少动效不应连续刷新三格，实际变更 ${mutations} 次`);
      const stored = env.cloud.db.docs.get(DOC_KEY).data.rounds[0].play?.menu;
      assert.ok(stored && typeof stored.dish === 'string' && stored.pickedBy === 'moyu', '不播动画仍应把最终菜单落库');
      assert.ok((await rm.page.locator('[data-testid="menu-result"]').innerText()).includes('本周菜单：'), '页面应显示唯一一次最终结果');
      assert.deepEqual(rm.errors, []);
      await rm.context.close();
      await first.context.close();
    } finally {
      await env.close();
    }
  });

  await step('旧标签页仍显示押票按钮时，服务端拒改并给明确封票提示，不给徒劳重试', async () => {
    const env = await launchMobileAudit({ clockIso: '2026-12-30T03:00:00.000Z', startNight: START });
    try {
      const first = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      const stale = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await first.page.goto(first.baseUrl);
      await stale.page.goto(stale.baseUrl);
      await first.page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible', timeout: 15000 });
      await stale.page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible', timeout: 15000 });
      await openTab(first.page, 'play');
      await openTab(stale.page, 'play');
      await first.page.locator('[data-testid="predict-owen"]').waitFor({ state: 'visible' });
      await stale.page.locator('[data-testid="predict-moyu"]').waitFor({ state: 'visible' });
      await first.page.locator('[data-testid="predict-owen"]').click();
      await waitText(first.page.locator('[data-testid="toast"]'), '预言已封票');
      assert.equal(await stale.page.locator('[data-testid="predict-moyu"]').count(), 1, '旧标签页应仍停留在未轮询到的旧界面');
      await stale.page.locator('[data-testid="predict-moyu"]').click();
      await waitText(stale.page.locator('[data-testid="toast"]'), '本周预言已经封票');
      const rejection = await stale.page.locator('[data-testid="toast"]').innerText();
      assert.ok(!rejection.includes('请再点一次'), `封票冲突不应提示徒劳重试：${rejection}`);
      await waitUntil(async () => (await stale.page.locator('[data-testid="predict-moyu"]').count()) === 0, '旧标签页同步封票状态');
      const stored = env.cloud.db.docs.get(DOC_KEY).data.rounds[0].play?.predictions;
      assert.deepEqual(stored, { moyu: 'owen' }, '旧标签页的改票请求不得覆盖首次押注');
      assert.deepEqual(first.errors, []);
      assert.deepEqual(stale.errors, []);
      await first.context.close();
      await stale.context.close();
    } finally {
      await env.close();
    }
  });

  await step('年鉴浏览器展示只统计比拼夜凭证，不把周五凭证算入累计', async () => {
    const env = await launchMobileAudit({
      clockIso: '2027-01-02T04:00:00.000Z', // 周六 12:00 北京，第 01 周已封账
      startNight: START,
      seedRecords: [
        ...ONE_RECORD,
        { id: 'fix-year-fri', playerId: 'owen', nightDate: '2027-01-01', sleptClock: '01:40', submittedAt: '2027-01-02T01:41:00.000Z' },
      ],
    });
    try {
      const { page, baseUrl, errors, context } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
      await openTab(page, 'play');
      await page.locator('[data-testid="play-yearbook"]').click();
      const stats = page.locator('[data-testid="yearbook-stats"]');
      await stats.waitFor({ state: 'visible' });
      const text = (await stats.innerText()).replace(/\s+/g, ' ');
      assert.ok(/累计凭证\s+1\s+张/.test(text), `累计凭证不应含周五记录：${text}`);
      assert.ok(/累计过点\s+0\s+次/.test(text), `累计过点不应含周五记录：${text}`);
      assert.ok(text.includes('存档夜数 1 夜'), `存档夜数应为 1 夜：${text}`);
      assert.equal(await page.locator('[data-testid="yearbook-badge-ten-records"]').getAttribute('data-unlocked'), 'false');
      assert.deepEqual(errors, []);
      await context.close();
    } finally {
      await env.close();
    }
  });

  console.log(`\n全部 ${stepIndex} 组修复回归 E2E 通过！`);
}

main().catch((error) => {
  console.error('\n修复回归 E2E 失败：', error && error.stack ? error.stack : error);
  process.exit(1);
});
