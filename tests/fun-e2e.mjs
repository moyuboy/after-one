/**
 * 本轮新增玩法的真实浏览器 E2E（内存 MockCloud，绝不触碰线上）：
 * 1-8：周报小票、请客老虎机、本周之最+头像挂件、同桌年鉴/徽章墙、
 *       本周预言家、本周贴纸、饭票存根、早睡契约。
 * 运行前需 `npm run build`。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchMobileAudit, openTab } from './mobile-probe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'tests', 'screenshots', 'fun');
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let stepIndex = 0;
async function step(name, fn) {
  stepIndex += 1;
  process.stdout.write(`\n[${String(stepIndex).padStart(2, '0')}] ${name} … `);
  await fn();
  console.log('ok');
}

async function waitUntil(fn, label, timeout = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(150);
  }
  throw new Error(`等待超时：${label}（最后结果：${String(last).slice(0, 300)}）`);
}

async function waitText(locator, fragment, label) {
  await waitUntil(async () => (await locator.first().innerText()).includes(fragment), label || fragment);
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, name), animations: 'disabled' });
}

const MOYU_SEED = [
  { id: 'fun-sun-moyu', playerId: 'moyu', nightDate: '2026-12-27', sleptClock: '23:30', submittedAt: '2026-12-27T16:30:00.000Z' },
  { id: 'fun-sun-owen', playerId: 'owen', nightDate: '2026-12-27', sleptClock: '01:00', submittedAt: '2026-12-27T18:00:00.000Z' },
  { id: 'fun-mon-moyu', playerId: 'moyu', nightDate: '2026-12-28', sleptClock: '01:01', submittedAt: '2026-12-28T18:00:00.000Z' },
  { id: 'fun-mon-owen', playerId: 'owen', nightDate: '2026-12-28', sleptClock: '23:50', submittedAt: '2026-12-28T16:30:00.000Z' },
  { id: 'fun-tue-moyu', playerId: 'moyu', nightDate: '2026-12-29', sleptClock: '00:30', submittedAt: '2026-12-29T17:00:00.000Z' },
  { id: 'fun-tue-owen', playerId: 'owen', nightDate: '2026-12-29', sleptClock: '00:31', submittedAt: '2026-12-29T17:00:00.000Z' },
];

const DOC_KEY = 'after_one_ledgers/main';
function liveRound(env, roundId) {
  const doc = env.cloud.db.docs.get(DOC_KEY);
  const round = doc.data.rounds.find((item) => item.roundId === roundId || item.id === roundId);
  return { doc, round };
}
function roundPlay(env, roundId) {
  const { round } = liveRound(env, roundId);
  return round?.play || {};
}

async function main() {
  await step('未开账：支线只出现一张「待开账」预告，不催交、按钮不假可点，年鉴可翻且全锁', async () => {
    const env = await launchMobileAudit({ clockIso: '2026-12-24T19:00:00.000Z', startNight: '2026-12-27' });
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible', timeout: 15_000 });
      await openTab(page, 'play');
      await page.locator('[data-testid="play-section"]').waitFor({ state: 'visible' });
      await page.waitForTimeout(500);
      const play = page.locator('[data-testid="play-section"]');
      const text = await play.innerText();
      assert.ok(text.includes('支线任务，只图一乐。') && text.includes('不碰主账'), '活动室标题与承诺');
      assert.ok(text.includes('待开账') && text.includes('第 01 周支线') && text.includes('12.27 周日 18:00 开账后开放'), '未开账预告卡应写明开账时间');
      assert.ok(text.includes('本周预言家') && text.includes('本周贴纸') && text.includes('早睡契约') && text.includes('开饭事务所'));
      assert.equal(await page.locator('[data-testid="play-preview"]').count(), 1, '未开账只显示紧凑预告卡');
      assert.equal(await page.locator('[data-testid="predict-moyu"]').count(), 0, '未开账不可押票');
      assert.equal(await page.locator('[data-testid^="sticker-option-"]').count(), 0, '未开账不可选贴纸');
      assert.equal(await page.locator('[data-testid^="goal-option-"]').count(), 0, '未开账不可定契约');
      assert.equal(await page.locator('[data-testid="menu-spin"]').count(), 0, '未开账不可摇菜单');
      assert.equal(await page.locator('[data-testid="redeem-meal-active"]').count(), 0, '未开账没有饭票可盖');
      assert.equal(await page.locator('[data-testid="hero-stickers"]').count(), 0, '没有贴纸不渲染贴纸行');
      assert.equal(await page.locator('[data-accessory]').count(), 0, '没有记录不挂王冠/围兜/闹钟');
      assert.equal(await page.locator('[data-testid="play-weekly-report"]').isDisabled(), true, '未开账周报按钮禁用');
      const playHeight = (await play.boundingBox())?.height ?? 0;
      assert.ok(playHeight < 900, `未开账支线应保持紧凑，实际 ${playHeight}px`);
      await play.scrollIntoViewIfNeeded();
      await shot(page, '01-not-started-preview-390.png');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.equal(overflow, 0, '未开账 390 不应横向溢出');

      // 年鉴在未开账也能翻：全 0、徽章全锁、没有饭票
      await page.locator('[data-testid="play-yearbook"]').click();
      const yb = page.locator('[data-testid="yearbook"]');
      await yb.waitFor({ state: 'visible' });
      await page.waitForTimeout(350);
      const ybText = await yb.innerText();
      assert.ok(ybText.includes('同桌年鉴') && ybText.includes('已解锁 0 / 8 枚') && ybText.includes('成就徽章墙'), `未开账年鉴：${ybText.slice(0, 200)}`);
      const badges = page.locator('[data-testid^="yearbook-badge-"]');
      assert.ok((await badges.count()) >= 8, '年鉴应有至少 8 枚徽章');
      assert.equal(await page.locator('[data-testid^="yearbook-badge-"][data-unlocked="true"]').count(), 0, '空账时所有徽章都未解锁');
      const ybOverflow = await page.evaluate(() => {
        const panel = document.querySelector('dialog[open] > div');
        return panel ? panel.scrollWidth - panel.clientWidth : -1;
      });
      assert.ok(ybOverflow <= 1, `年鉴抽屉横向溢出：${ybOverflow}`);
      await shot(page, '02-yearbook-empty-390.png');
      await page.locator('[data-testid="yearbook-close"]').click();
      await yb.waitFor({ state: 'hidden' });
      assert.deepEqual(errors, []);

      // 320 窄屏：预告卡单列、不溢出
      const narrow = await env.newMobilePage({ width: 320, height: 568, playerId: 'moyu' });
      await narrow.page.goto(narrow.baseUrl);
      await narrow.page.locator('[data-testid="bottom-tabbar"]').waitFor({ state: 'visible' });
      await openTab(narrow.page, 'play');
      await narrow.page.locator('[data-testid="play-preview"]').waitFor({ state: 'visible' });
      await narrow.page.waitForTimeout(300);
      const nMetrics = await narrow.page.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        playH: Math.round(document.querySelector('#play')?.getBoundingClientRect().height || 0),
      }));
      assert.equal(nMetrics.overflowX, 0, `320 未开账横向溢出：${JSON.stringify(nMetrics)}`);
      assert.ok(nMetrics.playH < 1000, `320 未开账预告不应过长：${nMetrics.playH}`);
      await narrow.page.locator('#play').scrollIntoViewIfNeeded();
      await shot(narrow.page, '03-not-started-preview-320.png');
      assert.deepEqual(narrow.errors, []);
    } finally {
      await env.close();
    }
  });

  const env = await launchMobileAudit({ clockIso: '2026-12-30T03:00:00.000Z', startNight: '2026-12-27', seedRecords: MOYU_SEED });
  try {
    const first = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
    const page = first.page;
    await page.goto(first.baseUrl);
    await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible', timeout: 15_000 });
    await openTab(page, 'play');
    await page.locator('[data-testid="play-section"]').waitFor({ state: 'visible' });
    await page.waitForTimeout(600);

    await step('开放期：本周之最/挂件派生正确，没有记录外玩法混入计分，周报进行中与年鉴开放中都能打开', async () => {
      const awards = page.locator('[data-testid="weekly-awards"]');
      await waitText(awards, '最早睡');
      const awardText = await awards.innerText();
      assert.ok(awardText.includes('最早睡 · 摸鱼 · 23:30'), `最早睡：${awardText}`);
      assert.ok(awardText.includes('最惊险 · Owen · 01:00 · 刚好 01:00 压线'), `最惊险：${awardText}`);
      assert.ok(awardText.includes('最稳 · Owen（3 夜准点）'), `最稳：${awardText}`);
      assert.ok(awardText.includes('01:00 守门员：Owen'), `守门员：${awardText}`);
      // 计分不变：摸鱼 1 次过点、Owen 0 次 → 摸鱼请
      assert.equal((await page.locator('[data-testid="score-moyu"]').innerText()).trim(), '1');
      assert.equal((await page.locator('[data-testid="score-owen"]').innerText()).trim(), '0');
      await waitText(page.locator('[data-testid="hero-verdict"]'), '摸鱼请');

      // 头像挂件：Hero 行 + Bill 卡各 2 个头像 → crown/bib/clock 每种各 2
      assert.equal(await page.locator('[data-accessory="crown"]').count(), 2, '早睡王摸鱼应戴 2 顶王冠（Hero+Bill）');
      assert.equal(await page.locator('[data-accessory="bib"]').count(), 2, '买单人摸鱼应围 2 个围兜');
      assert.equal(await page.locator('[data-accessory="clock"]').count(), 2, '01:00 守门员 Owen 应挂 2 个小闹钟');
      // 不要让挂件破坏头像自身可点击/立绘尺寸（svg 48×48 检查由 mobile-e2e 覆盖，此处只查无裁切容器）
      const avatarClip = await page.evaluate(() => {
        const out = [];
        for (const svg of document.querySelectorAll('svg[aria-hidden="true"]')) {
          if (svg.getAttribute('viewBox') !== '0 0 48 48' || !svg.querySelector('image')) continue;
          const holder = svg.parentElement?.parentElement;
          if (!holder) continue;
          const sr = svg.getBoundingClientRect();
          const hr = holder.getBoundingClientRect();
          if (sr.width < 4) continue;
          if (sr.left < hr.left - 1.5 || sr.right > hr.right + 1.5 || sr.top < hr.top - 1.5 || sr.bottom > hr.bottom + 1.5) out.push(holder.className);
        }
        return out;
      });
      assert.deepEqual(avatarClip, [], '头像挂件不应让立绘被裁切或越界');

      // 开放期没有老虎机按钮、饭票不能盖戳
      assert.equal(await page.locator('[data-testid="menu-spin"]').count(), 0, '开放期不可摇菜单');
      assert.equal(await page.locator('[data-testid="redeem-meal-active"]').count(), 0, '开放期不可盖饭票');
      const ticketText = await page.locator('[data-testid="meal-ticket"]').innerText();
      assert.ok(ticketText.includes('第 01 周 · 饭票') && ticketText.includes('摸鱼 请客') && ticketText.includes('待兑现'), `饭票开放期状态：${ticketText}`);
      assert.ok(ticketText.includes('封账后'), '开放期应提示封账后盖戳');

      // 周报进行中：可以预览，明确标注未定稿
      const reportBtn = page.locator('[data-testid="play-weekly-report"]');
      assert.equal(await reportBtn.isDisabled(), false, '已有记录时开放期也可看进行中周报');
      await reportBtn.click();
      const report = page.locator('[data-testid="weekly-report"]');
      await report.waitFor({ state: 'visible' });
      await page.waitForTimeout(400);
      const reportText = await report.innerText();
      assert.ok(reportText.includes('打烊结算') && reportText.includes('进行中') && reportText.includes('封账后定稿'), `进行中周报应标注未定稿：${reportText.slice(0, 200)}`);
      assert.ok(reportText.includes('本周之最') && reportText.includes('本周支线回放') && reportText.includes('预言'), '周报应包含本周之最与支线回放');
      assert.ok(reportText.includes('摸鱼') && reportText.includes('23:30'), '周报含数据');
      const textPre = await page.locator('[data-testid="weekly-report-text"]').textContent();
      assert.ok(textPre && textPre.includes('本周战报') && textPre.includes('打烊'), '应生成可复制的战报文字');
      const reportOverflow = await page.evaluate(() => {
        const panel = document.querySelector('dialog[open] > div');
        return panel ? panel.scrollWidth - panel.clientWidth : -1;
      });
      assert.ok(reportOverflow <= 1, `周报抽屉横向溢出：${reportOverflow}`);
      await shot(page, '04-report-in-progress-390.png');
      await page.locator('[data-testid="weekly-report-close"]').click();
      await report.waitFor({ state: 'hidden' });

      // 年鉴开放中：6 张凭证、3 夜、待兑现 1 张，徽章解锁正确
      await page.locator('[data-testid="play-yearbook"]').click();
      const yb = page.locator('[data-testid="yearbook"]');
      await yb.waitFor({ state: 'visible' });
      await page.waitForTimeout(350);
      const ybText = await yb.innerText();
      const ybStats = await page.locator('[data-testid="yearbook-stats"]').innerText();
      assert.match(ybStats, /累计凭证\s+6\s+张/, `年鉴应显示 6 张累计凭证：${ybStats}`);
      assert.match(ybStats, /存档夜数\s+3\s+夜/, `年鉴应显示 3 夜存档：${ybStats}`);
      for (const [id, unlocked] of [['first-slip', 'true'], ['before-midnight', 'true'], ['gatekeeper', 'true'], ['full-week', 'false'], ['ten-records', 'false'], ['tie-master', 'false']]) {
        assert.equal(await page.locator(`[data-testid="yearbook-badge-${id}"]`).getAttribute('data-unlocked'), unlocked, `徽章 ${id} 解锁状态`);
      }
      const ybTickets = await page.locator('[data-testid="yearbook-tickets"]').innerText();
      assert.ok(ybTickets.includes('待兑现') && ybTickets.includes('摸鱼 请客') && ybTickets.includes('封账后可兑现'), `开放中年鉴饭票应不可盖：${ybTickets}`);
      assert.equal(await page.locator('[data-testid^="redeem-meal-"]').count(), 0, '当前周未封账不渲染可点盖戳按钮');
      await shot(page, '05-yearbook-open-390.png');
      await page.locator('[data-testid="yearbook-close"]').click();
      await yb.waitFor({ state: 'hidden' });
      assert.deepEqual(first.errors, []);
    });

    await step('本周预言家：开放期每人只能押一票，押完封票；封账前普通界面不展示对方押谁', async () => {
      const predCard = page.locator('[data-testid="prediction-card"]');
      // 摸鱼押「摸鱼请」→ 封票
      await page.locator('[data-testid="predict-moyu"]').click();
      await waitText(page.locator('[data-testid="toast"]'), '预言已封票');
      await waitText(predCard, '你押了：摸鱼 请');
      assert.equal(await page.locator('[data-testid="predict-moyu"]').count(), 0, '押完封票后不能再押');
      assert.equal(await page.locator('[data-testid="predict-owen"]').count(), 0, '押完封票后不能再押');
      assert.equal(roundPlay(env, 'round_audit_initial').predictions.moyu, 'moyu', '预言应落库');
      await shot(page, '06-prediction-sealed-390.png');

      // Owen 用另一台设备（独立上下文）查看：普通界面只看到摸鱼「已押 · 封票中」，不提前显示押注内容
      const second = await env.newMobilePage({ width: 390, height: 844, playerId: 'owen' });
      try {
        await second.page.goto(second.baseUrl);
        await second.page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible', timeout: 15_000 });
        await openTab(second.page, 'play');
        await second.page.locator('[data-testid="prediction-card"]').waitFor({ state: 'visible' });
        await second.page.waitForTimeout(450);
        const otherCardText = await second.page.locator('[data-testid="prediction-card"]').innerText();
        assert.ok(otherCardText.includes('已押 · 封票中'), `Owen 应看到摸鱼已押封票中：${otherCardText}`);
        assert.ok(!otherCardText.includes('你押了：摸鱼 请'), '封票期间不应向对方泄露摸鱼押了谁');
        assert.ok(!otherCardText.includes('摸鱼押了'), '封票期间不应显示对方押注内容');
        // Owen 押「Owen 请」
        await second.page.locator('[data-testid="predict-owen"]').click();
        await waitText(second.page.locator('[data-testid="toast"]'), '预言已封票');
        assert.equal(roundPlay(env, 'round_audit_initial').predictions.owen, 'owen', 'Owen 的预言应落库');
        // Owen 选贴纸 + 定契约「0 过点」（他 3 夜都准点 → 开放期保持中）
        await second.page.locator('[data-testid="sticker-option-wait-you"]').click();
        await waitText(second.page.locator('[data-testid="toast"]'), '本周贴纸换好了');
        await waitText(second.page.locator('[data-testid="sticker-card"]'), '坐等你请');
        await second.page.locator('[data-testid="goal-option-zero-late"]').click();
        await waitText(second.page.locator('[data-testid="toast"]'), '早睡契约已定');
        await waitText(second.page.locator('[data-testid="goal-card"]'), '进行中 · 目前 0 过点');
        assert.deepEqual(second.errors, []);
      } finally {
        await second.context.close();
      }
      // 真实设备靠 4.5s 轮询同步；这里立即 focus 拉一次，等主设备看到 Owen 的押票/贴纸/契约再继续。
      await page.evaluate(() => {
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('online'));
      });
      await waitText(page.locator('[data-testid="goal-card"]'), '目前 0 过点', '主设备同步 Owen 的早睡契约');
      await waitText(page.locator('[data-testid="prediction-card"]'), '已押 · 封票中', '主设备同步 Owen 的预言');
    });

    await step('本周贴纸 + 早睡契约：换贴纸即时上首屏，契约按真实记录判「已破功 / 进行中」，可换可取消', async () => {
      const stickerCard = page.locator('[data-testid="sticker-card"]');
      await page.locator('[data-testid="sticker-option-early-sleep"]').click();
      await waitText(page.locator('[data-testid="toast"]'), '本周贴纸换好了：这周我必早睡。');
      await waitText(page.locator('[data-testid="hero-sticker-moyu"]'), '这周我必早睡');
      assert.equal(await page.locator('[data-testid="sticker-option-early-sleep"]').getAttribute('aria-pressed'), 'true');
      // 换成「让让你」→ 替换而不是叠加
      await page.locator('[data-testid="sticker-option-let-you"]').click();
      await waitText(page.locator('[data-testid="toast"]'), '本周贴纸换好了：让让你。');
      await waitText(page.locator('[data-testid="hero-sticker-moyu"]'), '让让你');
      const heroStickers = await page.locator('[data-testid="hero-stickers"]').innerText();
      assert.ok(heroStickers.includes('摸鱼：让让你') && heroStickers.includes('Owen：坐等你请'), `首屏贴纸应显示两人：${heroStickers}`);
      assert.deepEqual(roundPlay(env, 'round_audit_initial').stickers, { moyu: 'let-you', owen: 'wait-you' });

      const goalCard = page.locator('[data-testid="goal-card"]');
      // 摸鱼已过点 1 次 → 定「0 过点」立即破功
      await page.locator('[data-testid="goal-option-zero-late"]').click();
      await waitText(page.locator('[data-testid="toast"]'), '早睡契约已定：本周 0 过点');
      await waitText(goalCard, '已破功');
      assert.ok((await goalCard.innerText()).includes('已经过点 1 次'), '破功进度应说明过点次数');
      // 改成「至少 3 夜准点」→ 摸鱼目前 2 夜准点，进行中 2/3
      await page.locator('[data-testid="goal-option-three-on-time"]').click();
      await waitText(page.locator('[data-testid="toast"]'), '早睡契约已定：至少 3 夜准点');
      await waitText(goalCard, '进行中 · 2 / 3 夜准点');
      assert.equal(roundPlay(env, 'round_audit_initial').goals.moyu, 'three-on-time');
      // Owen 的 0 过点契约在开放期保持中
      assert.ok((await goalCard.innerText()).includes('进行中 · 目前 0 过点'), 'Owen 的零过点契约应保持中');
      // 取消再重设，确认清空链路
      await page.locator('[data-testid="goal-option-three-on-time"]').click();
      await waitText(page.locator('[data-testid="toast"]'), '已取消本周早睡契约。');
      await waitUntil(async () => roundPlay(env, 'round_audit_initial').goals.moyu === undefined, '取消契约应从 play.goals 移除');
      await page.locator('[data-testid="goal-option-three-on-time"]').click();
      await waitText(goalCard, '进行中 · 2 / 3 夜准点');
      await shot(page, '07-stickers-goals-390.png');
      // 刷新一次页面确认落库（不依赖乐观状态）
      await page.reload();
      await page.locator('[data-testid="bottom-tabbar"]').waitFor({ state: 'visible' });
      await openTab(page, 'receipt');
      await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
      await page.waitForTimeout(450);
      await waitText(page.locator('[data-testid="hero-sticker-moyu"]'), '让让你');
      await waitText(page.locator('[data-testid="goal-card"]'), '进行中 · 2 / 3 夜准点');

      // 回归：进行中的周报预览只能显示当前进度，不能把还未走完的契约提前判为「没达成」。
      await openTab(page, 'play');
      await page.locator('[data-testid="play-weekly-report"]').click();
      const previewReport = page.locator('[data-testid="weekly-report"]');
      await previewReport.waitFor({ state: 'visible' });
      const previewA11yText = await previewReport.innerText();
      assert.ok(previewA11yText.includes('→ 进行中') && previewA11yText.includes('2 / 3 夜准点'), `开放期周报应显示契约当前进度：${previewA11yText.slice(0, 1200)}`);
      assert.ok(!previewA11yText.includes('→ 没达成'), '开放期周报不应提前结算契约');
      const previewCopy = (await page.locator('[data-testid="weekly-report-text"]').textContent()) || '';
      assert.ok(previewCopy.includes('摸鱼：至少 3 夜准点 → 进行中 · 2 / 3 夜准点'), '可复制的预览文字应与页面使用同一契约口径');
      assert.ok(!previewCopy.includes('至少 3 夜准点 → 没达成'), '预览文字不应提前判负');
      await page.locator('[data-testid="weekly-report-close"]').click();
      await previewReport.waitFor({ state: 'hidden' });
      assert.deepEqual(first.errors, []);
    });

    await step('周末封账：预言揭晓、契约结算、饭票盖戳、老虎机摇出菜单、周报定稿', async () => {
      const closedAt = new Date('2027-01-01T10:01:00.000Z'); // 北京 周五 18:01
      env.setNow(closedAt);
      await page.clock.setSystemTime(closedAt);
      await page.evaluate(() => {
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('online'));
      });
      await waitUntil(async () => (await page.locator('[data-testid="week-status-banner"]').innerText()).includes('第 01 周已封账'), '前端切换到周末封账态', 12000);
      await waitText(page.locator('[data-testid="weekly-awards"]'), '最早睡');

      // 1) 预言揭晓：摸鱼过点 1 次、Owen 0 次 → 摸鱼请；摸鱼押自己猜中，Owen 押自己没猜中
      const predCard = page.locator('[data-testid="prediction-card"]');
      await waitText(predCard, '本周买单人：摸鱼');
      const predText = await predCard.innerText();
      assert.ok(predText.includes('猜中了 +1'), `封账后应揭晓猜中：${predText}`);
      assert.ok(predText.includes('没猜中'), `封账后应揭晓没猜中：${predText}`);
      assert.ok(predText.includes('押了 摸鱼 请') && predText.includes('押了 Owen 请'), `封账后应公开双方押注：${predText}`);
      assert.equal(await page.locator('[data-testid="predict-moyu"]').count(), 0, '封账后不可再押票');
      assert.equal(await page.locator('[data-testid="predict-owen"]').count(), 0, '封账后不可再押票');

      // 2) 早睡契约结算
      const goalText = await page.locator('[data-testid="goal-card"]').innerText();
      assert.ok(goalText.includes('说到做到 · 0 过点，说到做到'), `Owen 的零过点契约应达成：${goalText}`);
      assert.ok(goalText.includes('没达成 · 2 / 3 夜准点'), `摸鱼的 3 夜准点应未达成：${goalText}`);
      assert.equal(await page.locator('[data-testid^="goal-option-"]').count(), 0, '封账后不可再改契约');
      assert.equal(await page.locator('[data-testid^="sticker-option-"]').count(), 0, '封账后不可再换贴纸');

      // 3) 饭票盖戳
      const ticketBefore = await page.locator('[data-testid="meal-ticket"]').innerText();
      assert.ok(ticketBefore.includes('待兑现') && ticketBefore.includes('摸鱼 请客'), `封账后饭票待兑现：${ticketBefore}`);
      await page.locator('[data-testid="redeem-meal-active"]').click();
      await waitText(page.locator('[data-testid="toast"]'), '饭票已兑现');
      await waitText(page.locator('[data-testid="meal-ticket"]'), '已兑现');
      assert.equal(await page.locator('[data-testid="redeem-meal-active"]').count(), 0, '已兑现后不再显示盖戳按钮');
      assert.equal(roundPlay(env, 'round_audit_initial').meal.redeemedBy, 'moyu');
      assert.ok(!Number.isNaN(Date.parse(roundPlay(env, 'round_audit_initial').meal.redeemedAt)), '兑现时间应落库');

      // 4) 老虎机
      const spinBtn = page.locator('[data-testid="menu-spin"]');
      await spinBtn.scrollIntoViewIfNeeded();
      await waitText(spinBtn, '开摇');
      await spinBtn.click();
      await page.locator('[data-testid="menu-result"]').waitFor({ state: 'visible', timeout: 8000 });
      await page.waitForTimeout(350); // 等待 toast / 收尾状态稳定
      const menuResult = await page.locator('[data-testid="menu-result"]').innerText();
      assert.ok(menuResult.includes('本周菜单：'), `老虎机结果：${menuResult}`);
      const picked = roundPlay(env, 'round_audit_initial').menu;
      assert.ok(picked && typeof picked.dish === 'string' && picked.pickedBy === 'moyu', '菜单应落库并记录摇的人');
      assert.ok(menuResult.includes('moyu') === false, '不应泄露内部 id');
      assert.ok(menuResult.includes('摸鱼') && menuResult.includes('摇出'), `菜单应显示谁摇出：${menuResult}`);
      await waitText(page.locator('[data-testid="menu-spin"]'), '再摇一次');
      const predictedDish = ['烧烤', '火锅', '牛肉面', '炸鸡奶茶', '日料', '麻辣烫', '披萨', '小龙虾', '炒饭例汤', '关东煮', '汉堡', '饺子'];
      assert.ok(predictedDish.some((name) => menuResult.includes(name)), `菜单菜名应在预设里：${menuResult}`);
      await shot(page, '08-weekend-meal-slot-390.png');

      // 5) 周报定稿
      const reportBtn = page.locator('[data-testid="play-weekly-report"]');
      await waitText(reportBtn, '看本周周报');
      assert.equal(await reportBtn.isDisabled(), false);
      await reportBtn.click();
      const report = page.locator('[data-testid="weekly-report"]');
      await report.waitFor({ state: 'visible' });
      await page.waitForTimeout(450);
      const reportText = await report.innerText();
      for (const fragment of ['打烊结算', '本周已封账', '本周之最', '最早睡', '最惊险', '最稳', '本周菜单：', '猜中', '说到做到', '没达成']) {
        assert.ok(reportText.includes(fragment), `定稿周报应包含「${fragment}」：${reportText.slice(0, 500)}`);
      }
      assert.ok(!reportText.includes('封账后定稿'), '定稿周报不应再写「封账后定稿」');
      const textPre = (await page.locator('[data-testid="weekly-report-text"]').textContent()) || '';
      assert.ok(textPre.includes('第 01 周') && textPre.includes('本周战报') && textPre.includes('最早睡') && textPre.includes('本周菜单'), '复制文本应完整');
      await shot(page, '09-report-final-390.png');
      await page.locator('[data-testid="weekly-report-copy"]').click();
      await page.waitForTimeout(350);
      assert.ok((await page.locator('[data-testid="toast"]').innerText()).includes('周报') || (await page.locator('[data-testid="weekly-report-copy"]').innerText()).includes('已复制'), '复制战报应给出反馈');
      await page.locator('[data-testid="weekly-report-close"]').click();
      await report.waitFor({ state: 'hidden' });
      assert.deepEqual(first.errors, []);
    });

    await step('封账后账单右下出现「看周报」、年鉴解锁与饭票状态同步', async () => {
      await openTab(page, 'bill');
      await page.locator('#bill').scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      const billReport = page.locator('[data-testid="bill-report-cta"]');
      await billReport.waitFor({ state: 'visible' });
      assert.ok((await billReport.innerText()).includes('看周报'));
      await shot(page, '10-weekend-bill-report-cta-390.png');
      await billReport.click();
      const report = page.locator('[data-testid="weekly-report"]');
      await report.waitFor({ state: 'visible' });
      await page.waitForTimeout(350);
      await page.locator('[data-testid="weekly-report-close"]').click();
      await report.waitFor({ state: 'hidden' });

      await openTab(page, 'play');
      await page.locator('[data-testid="play-yearbook"]').scrollIntoViewIfNeeded();
      await page.locator('[data-testid="play-yearbook"]').click();
      const yb = page.locator('[data-testid="yearbook"]');
      await yb.waitFor({ state: 'visible' });
      await page.waitForTimeout(350);
      for (const [id, unlocked] of [['first-slip', 'true'], ['before-midnight', 'true'], ['gatekeeper', 'true'], ['full-week', 'false'], ['ten-records', 'false'], ['tie-master', 'false']]) {
        assert.equal(await page.locator(`[data-testid="yearbook-badge-${id}"]`).getAttribute('data-unlocked'), unlocked, `封账后徽章 ${id}`);
      }
      const ybTickets = await page.locator('[data-testid="yearbook-tickets"]').innerText();
      assert.ok(ybTickets.includes('已兑现') && ybTickets.includes('已兑现 1 顿') && ybTickets.includes('待兑现 0 顿'), `年鉴饭票已兑现计数：${ybTickets}`);
      assert.equal(await page.locator('[data-testid^="redeem-meal-"]').count(), 0, '已兑现饭票不应再显示盖戳按钮');
      await page.locator('[data-testid="yearbook-close"]').click();
      await yb.waitFor({ state: 'hidden' });
      assert.deepEqual(first.errors, []);
    });

    await step('下周日 18:05 自动开第 02 周：支线清零、旧周 play 留档；「全部记录」可回看第 01 周周报，年鉴保留历史', async () => {
      const nextWeek = new Date('2027-01-03T10:05:00.000Z'); // 北京 周日 18:05
      env.setNow(nextWeek);
      await page.clock.setSystemTime(nextWeek);
      await page.evaluate(() => {
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('online'));
      });
      await waitUntil(async () => (await page.locator('#bill').innerText()).includes('第 02 周 · 已交 0 夜'), '切换到第 02 周', 15000);
      await page.waitForTimeout(500);
      const { doc, round } = liveRound(env, 'round_audit_initial');
      assert.equal(doc.data.rounds.length, 2, '应滚动到第 02 周');
      assert.equal(round.play.menu.dish, roundPlay(env, 'round_audit_initial').menu.dish, '旧周 play 应保留');
      assert.equal(round.play.predictions.owen, 'owen', '旧周预言保留');
      const newRound = doc.data.rounds.find((item) => item.id === doc.data.activeRoundId);
      assert.equal(newRound.number, 2);
      assert.equal(newRound.play, undefined, '新的一周支线应清零');

      // 页面上的支线回到空态：可以重新押票/选贴纸/定契约，但不能摇菜单/盖饭票
      assert.equal(await page.locator('[data-testid="predict-moyu"]').count(), 1, '新周可重新押票');
      assert.equal(await page.locator('[data-testid^="sticker-option-"]').count(), 6, '新周可重新选贴纸');
      assert.equal(await page.locator('[data-testid^="goal-option-"]').count(), 4, '新周可重新定契约（4 个目标选项）');
      assert.equal(await page.locator('[data-testid="goal-clear"]').count(), 1, '新周还有「不设目标」按钮');
      const newAwards = page.locator('[data-testid="weekly-awards"]');
      await waitText(newAwards, '本周之最还空着', '新周本周之最重置');
      assert.equal(await newAwards.locator('li').count(), 0, '新周本周之最不应残留上一周奖项条目');
      assert.equal(await page.locator('[data-testid="menu-spin"]').count(), 0, '新周未封账不可摇菜单');
      assert.equal(await page.locator('[data-testid="play-weekly-report"]').isDisabled(), true, '新周空账周报禁用');
      assert.equal(await page.locator('[data-testid="hero-stickers"]').count(), 0, '新周首屏贴纸清空');
      assert.equal(await page.locator('[data-accessory]').count(), 0, '新周没有本周之最挂件');
      await shot(page, '11-week-02-fresh-390.png');

      // 全部记录：选第 01 周 → 周报/年鉴入口
      await openTab(page, 'ledger');
      await page.getByRole('button', { name: '全部记录', exact: true }).click();
      const select = page.locator('select[aria-label="选择周次"]');
      await select.waitFor({ state: 'visible' });
      const archivedValue = await select.evaluate((el) => {
        const opts = Array.from(el.options);
        return opts.find((opt) => opt.textContent.includes('第 01 周'))?.value;
      });
      assert.ok(archivedValue, '全部记录下拉应出现第 01 周');
      await select.selectOption(archivedValue);
      const reportCta = page.locator('[data-testid="ledger-report-cta"]');
      await reportCta.waitFor({ state: 'visible' });
      assert.ok((await reportCta.innerText()).includes('看第 01 周周报'));
      await reportCta.click();
      const report = page.locator('[data-testid="weekly-report"]');
      await report.waitFor({ state: 'visible' });
      await page.waitForTimeout(400);
      const archivedReportText = await report.innerText();
      assert.ok(archivedReportText.includes('封存周报') && archivedReportText.includes('打烊结算'), '归档周报应标明只读封存');
      assert.ok(archivedReportText.includes('本周菜单：') && archivedReportText.includes('说到做到'), '归档周报应保留旧周支线结果');
      await shot(page, '12-archived-report-390.png');
      await page.locator('[data-testid="weekly-report-close"]').click();
      await report.waitFor({ state: 'hidden' });
      // 年鉴仍保留历史：6 张凭证、1 张已兑现饭票
      await page.locator('[data-testid="ledger-yearbook-cta"]').click();
      const yb = page.locator('[data-testid="yearbook"]');
      await yb.waitFor({ state: 'visible' });
      await page.waitForTimeout(350);
      const ybText = await yb.innerText();
      const archivedStats = await page.locator('[data-testid="yearbook-stats"]').innerText();
      assert.match(archivedStats, /累计凭证\s+6\s+张/, `年鉴历史应保留 6 张凭证：${archivedStats}`);
      assert.match(archivedStats, /存档夜数\s+3\s+夜/, `年鉴历史应保留 3 夜存档：${archivedStats}`);
      assert.match(ybText, /已兑现\s+1\s+顿/, '年鉴历史应保留已兑现饭票计数');
      assert.match(ybText, /待兑现\s+0\s+顿/, '年鉴历史应显示无待兑现饭票');
      await page.locator('[data-testid="yearbook-close"]').click();
      await yb.waitFor({ state: 'hidden' });
      assert.deepEqual(first.errors, []);
    });
  } finally {
    await env.close();
  }

  console.log(`\n全部 ${stepIndex} 组互动玩法 E2E 验收通过！截图在 tests/screenshots/fun/`);
}

main().catch((err) => {
  console.error('\n互动玩法 E2E 失败：', err && err.stack ? err.stack : err);
  process.exit(1);
});
