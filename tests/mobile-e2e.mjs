/**
 * 移动端优先 E2E 验收：生产版 dist/index.html + 内存 MockCloud（绝不触碰真实云端）。
 * 覆盖：入席首屏、深浅双主题（关灯/开灯）、首屏比分与买单结论、默认夜（白天补昨夜/晚上回退/深夜此刻）、
 * 只改时间保留原图与原提交时间、详情双人并排与页内大图、草稿保护、系统返回关抽屉、
 * 软键盘高度压缩下的吸底 CTA、夜账横滑票夹、规则折叠、账本设置、对比度与横向溢出。
 *
 * 运行前需 `npm run build`。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchMobileAudit, EDGE_PATH, makeTestScreenshotPng, openTab } from './mobile-probe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'tests', 'screenshots', 'mobile');
const ARTIFACTS = path.join(ROOT, 'tests', '.artifacts');
const SAMPLE_SCREENSHOT = path.join(ARTIFACTS, 'mobile-evidence-sample.png');
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(ARTIFACTS, { recursive: true });
fs.writeFileSync(SAMPLE_SCREENSHOT, makeTestScreenshotPng());

let stepIndex = 0;
async function step(name, fn) {
  stepIndex += 1;
  process.stdout.write(`\n[${String(stepIndex).padStart(2, '0')}] ${name} … `);
  await fn();
  console.log('ok');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForText(locator, fragment, label) {
  const start = Date.now();
  while (Date.now() - start < 10_000) {
    if (await locator.count()) {
      const text = await locator.first().innerText().catch(() => '');
      if (text.includes(fragment)) return;
    }
    await sleep(120);
  }
  throw new Error(`等待超时：${label || fragment}`);
}

async function assertNoOverflow(page, label) {
  const info = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(info.scrollWidth <= info.innerWidth + 1, `${label} 横向溢出：scrollWidth=${info.scrollWidth}, innerWidth=${info.innerWidth}`);
}

async function assertNoDialogOverflow(page, label) {
  const info = await page.evaluate(() => {
    const dialog = document.querySelector('dialog[open] .panel') || document.querySelector('dialog[open] > div');
    if (!dialog) return { found: false };
    return { found: true, scrollWidth: dialog.scrollWidth, clientWidth: dialog.clientWidth };
  });
  assert.ok(info.found, `${label} 未找到打开的抽屉 panel`);
  assert.ok(info.scrollWidth <= info.clientWidth + 1, `${label} 抽屉内横向溢出：scrollWidth=${info.scrollWidth}, clientWidth=${info.clientWidth}`);
}

function luminance(rgb) {
  const values = rgb.map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2];
}

function parseRgb(text) {
  const m = /rgba?\(([^)]+)\)/.exec(text || '');
  if (!m) return [0, 0, 0];
  return m[1].split(/[, ]+/).filter(Boolean).map(Number);
}

function averageGradientColor(bgImage) {
  if (!bgImage || bgImage === 'none') return null;
  // 抓 linear-gradient 里出现的 hex 色标，取平均近似背景色
  const rgbMatches = [...bgImage.matchAll(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  if (rgbMatches.length >= 2) {
    const sum = [0, 0, 0];
    for (const rgb of rgbMatches) { sum[0] += rgb[0]; sum[1] += rgb[1]; sum[2] += rgb[2]; }
    return sum.map((v) => Math.round(v / rgbMatches.length));
  }
  const hexes = [...bgImage.matchAll(/#([0-9a-fA-F]{6})/g)].map((m) => m[1]);
  if (hexes.length < 2) return null;
  const sum = [0, 0, 0];
  for (const hex of hexes) {
    sum[0] += parseInt(hex.slice(0, 2), 16);
    sum[1] += parseInt(hex.slice(2, 4), 16);
    sum[2] += parseInt(hex.slice(4, 6), 16);
  }
  return sum.map((v) => Math.round(v / hexes.length));
}

async function assertContrast(page, selector, minRatio, label) {
  const result = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const fg = getComputedStyle(el).color;
    let bgEl = el;
    let bg = getComputedStyle(bgEl).backgroundColor;
    let bgImage = getComputedStyle(bgEl).backgroundImage;
    while (bgEl && (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') && (bgImage === 'none' || !bgImage.includes('linear-gradient'))) {
      bgEl = bgEl.parentElement;
      if (!bgEl) break;
      bg = getComputedStyle(bgEl).backgroundColor;
      bgImage = getComputedStyle(bgEl).backgroundImage;
    }
    return { fg, bg, bgImage, text: el.textContent?.slice(0, 24) };
  }, selector);
  assert.ok(result, `${label}：未找到元素 ${selector}`);
  const bgRgb = averageGradientColor(result.bgImage) || parseRgb(result.bg);
  const fgRgb = parseRgb(result.fg);
  const ratio = (luminance(fgRgb) + 0.05) / (luminance(bgRgb) + 0.05);
  const actual = ratio < 1 ? 1 / ratio : ratio;
  assert.ok(actual >= minRatio, `${label}：对比度 ${actual.toFixed(2)} < ${minRatio}（fg=${result.fg}, bg=${result.bg}, grad=${result.bgImage}, 文本=${result.text}）`);
}

async function shot(page, name, fullPage = false) {
  await page.screenshot({ path: path.join(SHOTS, name), fullPage, animations: 'disabled' });
}

async function uploadSample(page) {
  // 样本由测试内生成，干净检出无需 .private；后续仍走真实的压缩、上传与展示路径。
  await page.locator('#evidence-file').setInputFiles(SAMPLE_SCREENSHOT);
  const start = Date.now();
  while (Date.now() - start < 12_000) {
    const txt = await page.locator('dialog[open]').innerText();
    if (txt.includes('新截图已选') && txt.includes('随本次记录一起保存')) return;
    await sleep(120);
  }
  throw new Error('截图压缩就绪超时');
}

async function main() {
  const baseIso = '2026-12-24T03:00:00.000Z'; // 北京时间 12-24 10:00 / 11:00 之间，测试中用具体时刻

  await step('入席页手机一屏可入座，浅色/深色对比度合格且无溢出', async () => {
    const env = await launchMobileAudit({ clockIso: '2026-12-23T18:30:00.000Z' }); // 北京 12-24 02:30 深夜
    try {
      const { page, baseUrl, token, errors } = await env.newMobilePage({ width: 390, height: 844, invite: false });
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.locator('#invite-input').waitFor({ state: 'visible' });
      await page.waitForTimeout(600);
      const box = await page.locator('button[type="submit"]').boundingBox();
      assert.ok(box && box.y + box.height <= 844, `入席提交按钮不在首屏内：bottom=${box?.bottom} (${box?.y}+${box?.height})`);
      const fontSize = parseFloat(await page.locator('#invite-input').evaluate((el) => getComputedStyle(el).fontSize));
      assert.ok(fontSize >= 16, `入席输入框字号 ${fontSize} 小于 16px`);
      await assertNoOverflow(page, '入席页浅色');
      await assertContrast(page, '#invite-input', 4.5, '入席输入框文字');
      await shot(page, '01-invite-light-390.png');

      await page.locator('.gateThemeBtn, button[title="关灯"]').first().click();
      await page.waitForTimeout(250);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
      await assertNoOverflow(page, '入席页深色');
      await assertContrast(page, '.giantTitle, h1', 4.5, '深色入席主标题');
      await shot(page, '02-invite-dark-390.png');

      // 验证深色系持久化到 localStorage
      assert.equal(await page.evaluate(() => localStorage.getItem('after-one.theme.v1')), 'dark');

      await page.locator('#invite-input').fill(token);
      await page.locator('button[type="submit"]').click();
      await page.locator('[data-testid="seat-moyu"]').waitFor({ state: 'visible', timeout: 10_000 });
      assert.equal(page.url().includes('#k='), false);
      await assertContrast(page, '[data-testid="seat-moyu"] .seatName, [data-testid="seat-moyu"]', 3, '认座卡文字');
      await shot(page, '03-seat-dark-390.png');
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  await step('深夜 02:30 首页：关灯模式下小票即首屏，比分/买单结论在首屏内，规则字在纸上清晰', async () => {
    const env = await launchMobileAudit({ clockIso: '2026-12-23T18:30:00.000Z' }); // 北京 12-24 02:30
    try {
      const { page, baseUrl, token, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.addInitScript(() => localStorage.setItem('after-one.theme.v1', 'dark'));
      await page.goto(`${baseUrl}#k=${token}`, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
      await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible', timeout: 15_000 });
      await sleep(400);

      const verdictBox = await page.locator('[data-testid="hero-verdict"]').boundingBox();
      assert.ok(verdictBox && verdictBox.y + verdictBox.height <= 844, '买单结论在首屏内');
      const ctaBox = await page.locator('[data-testid="hero-evidence-mobile"]').boundingBox();
      assert.ok(ctaBox && ctaBox.y + ctaBox.height <= 844, '小票面板主 CTA 在首屏内可操作');
      const tabbarBox = await page.locator('[data-testid="bottom-tabbar"]').boundingBox();
      assert.ok(tabbarBox && tabbarBox.y + tabbarBox.height <= 844 && tabbarBox.y >= 700, '底部分类栏固定在拇指区');

      await assertContrast(page, '[data-testid="hero-verdict"]', 4.5, '深色首屏小票买单结论');
      await shot(page, '04-home-dark-390.png');

      // 切回浅色并持久化
      await page.locator('[data-testid="toggle-theme"]').click();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
      await shot(page, '05-home-light-390.png');

      // 深夜 02:30 打开交凭证：默认今夜，应显示「此刻 02:30」快捷按钮
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      await page.locator('dialog[open]').waitFor();
      await page.getByRole('button', { name: '此刻 02:30' }).waitFor({ state: 'visible' });
      await page.getByRole('button', { name: '此刻 02:30' }).click();
      const timeValue = await page.locator('input[type="time"]').inputValue();
      assert.equal(timeValue, '02:30');
      await uploadSample(page);
      await assertNoDialogOverflow(page, '02:30 交凭证抽屉');
      await shot(page, '06-evidence-night-390.png');

      // 提交（02:30 过点 +1）
      await page.locator('[data-testid="evidence-submit"]').click();
      await page.locator('dialog[open]').waitFor({ state: 'hidden', timeout: 15_000 });
      await waitForText(page.locator('[data-testid="toast"]'), '已入账');
      await page.waitForFunction(() => document.querySelector('[data-testid="score-moyu"]')?.textContent.trim() === '1');
      await waitForText(page.locator('[data-testid="hero-verdict"]'), '摸鱼请');
      await shot(page, '07-home-after-1-late-390.png');
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  await step('默认夜场景矩阵：白天 10:30 默认昨夜；19:30 昨夜未交默认昨夜；不显示「此刻」按钮', async () => {
    // 10:30 白天醒来：currentNight 是昨夜，默认昨夜，且无「用此刻」
    const envMorning = await launchMobileAudit({ clockIso: '2026-12-24T02:30:00.000Z' }); // 北京 12-24 10:30
    try {
      const { page, baseUrl } = await envMorning.newMobilePage({ width: 375, height: 667, playerId: 'owen' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      await page.locator('dialog[open]').waitFor();
      assert.equal(await page.locator('#evidence-night').inputValue(), '2026-12-23', '10:30 默认夜应为昨夜 12-23');
      assert.equal(await page.locator('button', { hasText: '此刻' }).count(), 0, '白天补昨夜绝不提供「用此刻」');
      await assertNoDialogOverflow(page, '375 白天抽屉');
      await shot(page, '08-evidence-375-morning.png');
      await page.keyboard.press('Escape');
      await page.locator('dialog[open]').waitFor({ state: 'hidden' });
    } finally {
      await envMorning.close();
    }

    // 19:30 晚上：昨夜 12-23 未交 -> 底部按钮写「补昨夜」，默认选中昨夜 12-23
    const envEvening = await launchMobileAudit({ clockIso: '2026-12-24T11:30:00.000Z' }); // 北京 12-24 19:30
    try {
      const { page, baseUrl } = await envEvening.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
      await page.waitForTimeout(200);
      assert.ok((await page.locator('[data-testid="hero-evidence-mobile"]').innerText()).includes('交凭证'), '19:30 昨夜未交时小票主按钮应提供交凭证');
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      await page.locator('dialog[open]').waitFor();
      assert.equal(await page.locator('#evidence-night').inputValue(), '2026-12-23', '19:30 昨夜未交默认夜应为昨夜');
      assert.equal(await page.locator('button', { hasText: '此刻' }).count(), 0, '19:30 不应出现「用此刻」');
      // 点「今夜 12.24」一键切到今夜
      await page.getByRole('button', { name: /今夜 12\.24/ }).click();
      assert.equal(await page.locator('#evidence-night').inputValue(), '2026-12-24');
      await page.keyboard.press('Escape');
      await page.locator('dialog[open]').waitFor({ state: 'hidden' });
    } finally {
      await envEvening.close();
    }
  });

  await step('只改时间：按时交 00:50 后改为 01:15 变过点，但 submittedAt、图片 ID 与按时标记完全不变', async () => {
    const env = await launchMobileAudit({ clockIso: '2026-12-23T18:30:00.000Z' }); // 北京 12-24 02:30
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });

      // 先交 00:50（准点），用直接通过 store 提交不够真实 -> 用 UI 提交
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      await page.locator('dialog[open] input[type="time"]').fill('00:50');
      await uploadSample(page);
      await page.locator('[data-testid="evidence-submit"]').click();
      await page.locator('dialog[open]').waitFor({ state: 'hidden', timeout: 15_000 });
      await page.waitForFunction(() => document.querySelector('[data-testid="score-moyu"]')?.textContent.trim() === '0');

      const beforeState = await page.evaluate(async () => {
        const res = await fetch('https://cloud1-d1g9c82fbbbbd6406-1504393417.ap-shanghai.app.tcloudbase.com/after-one-api/api/state', {
          headers: { Authorization: 'Bearer ' + JSON.parse(localStorage.getItem('after-one.session.v1')).token },
        });
        return res.json();
      });
      const originalEvidence = beforeState.data.records[0].evidence;
      assert.equal(beforeState.data.records[0].sleptAt, '2026-12-24T00:50');

      // 从首屏小票的「改我的时间 / 重交」进入
      await page.getByTestId('hero-evidence-mobile').click();
      const dialog = page.locator('dialog[open]');
      await dialog.waitFor({ state: 'visible' });
      await waitForText(dialog.locator('[data-testid="evidence-submit"]'), '保存新时间');
      assert.ok((await dialog.innerText()).includes('原截图已保留'));
      assert.equal(await dialog.locator('input[type="time"]').inputValue(), '00:50');

      // 改为 01:15，直接保存（不选图）
      await dialog.locator('input[type="time"]').fill('01:15');
      await dialog.locator('[data-testid="evidence-submit"]').click();
      await dialog.waitFor({ state: 'hidden', timeout: 10_000 });
      await waitForText(page.locator('[data-testid="toast"]'), '已改时间');
      await page.waitForFunction(() => document.querySelector('[data-testid="score-moyu"]')?.textContent.trim() === '1');
      await waitForText(page.locator('[data-testid="hero-verdict"]'), '摸鱼请');

      const afterState = await page.evaluate(async () => {
        const res = await fetch('https://cloud1-d1g9c82fbbbbd6406-1504393417.ap-shanghai.app.tcloudbase.com/after-one-api/api/state', {
          headers: { Authorization: 'Bearer ' + JSON.parse(localStorage.getItem('after-one.session.v1')).token },
        });
        return res.json();
      });
      const saved = afterState.data.records[0];
      assert.equal(saved.sleptAt, '2026-12-24T01:15');
      assert.deepEqual(saved.evidence, originalEvidence, '只改时间后 evidence（含原图 ID 和提交时间）必须完全一致');
      await shot(page, '09-after-time-only-edit.png');
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  await step('详情双人并排 + 页内大图 + 草稿保护 + 系统返回只关抽屉 + 键盘压缩 CTA 不悬空', async () => {
    const env = await launchMobileAudit({
      clockIso: '2026-12-23T18:30:00.000Z',
      seedRecords: [
        { id: 'rec-a', playerId: 'moyu', nightDate: '2026-12-23', sleptClock: '01:26', submittedAt: '2026-12-23T20:00:00.000Z' },
        { id: 'rec-b', playerId: 'owen', nightDate: '2026-12-23', sleptClock: '00:48', submittedAt: '2026-12-24T02:00:00.000Z' },
      ],
    });
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-view-screenshots-mobile"]').waitFor({ state: 'visible' });
      await page.locator('[data-testid="hero-view-screenshots-mobile"]').click();
      const detail = page.locator('dialog[open]').filter({ has: page.locator('[data-testid="detail-card-moyu"]') });
      await detail.waitFor({ state: 'visible' });
      // 两张详情卡首屏同时可见；在同一次 evaluate 中读取两个 rect，避免跨动画帧/字体布局变化产生伪差。
      await page.waitForFunction(() => {
        const a = document.querySelector('[data-testid="detail-card-moyu"]')?.getBoundingClientRect();
        const b = document.querySelector('[data-testid="detail-card-owen"]')?.getBoundingClientRect();
        return Boolean(a && b && a.width > 0 && b.width > 0 && Math.abs(a.y - b.y) <= 1);
      }, null, { timeout: 5000 });
      const { a: boxA, b: boxB } = await page.evaluate(() => {
        const rect = (testId) => {
          const element = document.querySelector(`[data-testid="${testId}"]`);
          if (!element) return null;
          const r = element.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        };
        return { a: rect('detail-card-moyu'), b: rect('detail-card-owen') };
      });
      assert.ok(boxA && boxB && Math.abs(boxA.y - boxB.y) <= 1, `两张卡应并排同一行：yA=${boxA?.y}, yB=${boxB?.y}`);
      assert.ok(boxA.x + boxA.width <= boxB.x + 1, `两张卡应左右并排且不重叠：xA=${boxA.x}, wA=${boxA.width}, xB=${boxB.x}`);
      const ctaInDetail = detail.locator('button', { hasText: '重交 / 改时间' });
      const ctaBox = await ctaInDetail.boundingBox();
      assert.ok(ctaBox && ctaBox.y + ctaBox.height <= 844, '详情页吸底按钮在首屏内');

      const imgA = page.locator('[data-testid="detail-card-moyu"] img');
      await page.waitForFunction((el) => el && el.complete && el.naturalWidth > 0, await imgA.elementHandle(), { timeout: 10_000 });
      await shot(page, '10-night-detail-pair-390.png');

      // 点缩略图打开页内大图，Esc 只关大图不关详情
      await page.locator('[data-testid="detail-card-moyu"] button').first().click();
      const lightbox = page.locator('dialog[open] [data-testid="evidence-lightbox"]');
      await lightbox.waitFor({ state: 'visible' });
      await shot(page, '11-lightbox-zoom.png');
      await page.keyboard.press('Escape');
      await lightbox.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('dialog[open]').count(), 1, 'Esc 关闭大图不应把底层详情抽屉也关掉');

      // 用系统返回（history.back）只关详情抽屉
      await page.goBack();
      await detail.waitFor({ state: 'hidden', timeout: 5000 });
      assert.ok(!page.isClosed());
      assert.ok(page.url().startsWith('http://127.0.0.1:'), '返回手势不应离开站点');

      // 草稿保护：进交凭证改时间 -> 点 X 关闭 -> 弹内联确认（仍只有 1 个 <dialog>），点「继续填写」留下
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      const formDialog = page.locator('dialog[open]').filter({ has: page.locator('#evidence-form') });
      await formDialog.waitFor();
      await formDialog.locator('input[type="time"]').fill('01:40');
      await formDialog.getByRole('button', { name: '关闭交凭证弹层' }).click();
      await page.getByRole('alertdialog').waitFor({ state: 'visible' });
      assert.equal(await page.locator('dialog[open]').count(), 1, '草稿确认绝不能叠第二个 <dialog>');
      await page.getByRole('button', { name: '继续填写' }).click();
      await page.getByRole('alertdialog').waitFor({ state: 'hidden' });
      assert.equal(await formDialog.locator('input[type="time"]').inputValue(), '01:40', '取消关闭后已填时间还在');

      // 模拟软键盘/时间滚轮把可视视口压到 380px 高：吸底 CTA 必须仍在可视区内
      await page.evaluate(() => {
        const dialog = document.querySelector('dialog[open]');
        dialog.style.setProperty('--vvh', '380px');
        dialog.style.setProperty('--vvt', '0px');
      });
      await sleep(120);
      const submitBox = await formDialog.locator('[data-testid="evidence-submit"]').boundingBox();
      assert.ok(submitBox && submitBox.y + submitBox.height <= 380, `键盘弹出（380px 视口）时提交按钮仍可见，当前 bottom=${submitBox?.y + submitBox?.height}`);
      await shot(page, '12-keyboard-compact-drawer.png');

      // 恢复视口并点 X -> 丢弃草稿并合上
      await page.evaluate(() => {
        const dialog = document.querySelector('dialog[open]');
        dialog.style.setProperty('--vvh', '844px');
      });
      await formDialog.getByRole('button', { name: '关闭交凭证弹层' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: '丢掉草稿并合上' }).click();
      await page.locator('dialog[open]').waitFor({ state: 'hidden' });
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  await step('320×568 与 375×667 窄屏全链路无横向溢出；横向滑票夹与折叠规则工作正常', async () => {
    for (const [w, h] of [[320, 568], [375, 667]]) {
      const env = await launchMobileAudit({ clockIso: '2026-12-23T18:30:00.000Z' });
      try {
        const { page, baseUrl, errors } = await env.newMobilePage({ width: w, height: h, playerId: 'owen' });
        await page.goto(baseUrl);
        await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
        await assertNoOverflow(page, `${w} 首页`);
        await shot(page, `13-home-${w}x${h}-dark-or-light.png`);

        // 近 7 夜票根横向滑动，scrollWidth > clientWidth 但页面本身不溢出
        await openTab(page, 'ledger');
        const rack = page.locator('[aria-label="近七夜小票"]');
        await rack.scrollIntoViewIfNeeded();
        const metrics = await rack.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
        assert.ok(metrics.scrollWidth > metrics.clientWidth, `${w} 票夹应为可横向滚动容器`);
        await assertNoOverflow(page, `${w} 夜账区`);

        // 展开规则
        await openTab(page, 'rules');
        await page.getByRole('button', { name: /展开桌规三则/ }).click();
        await page.locator('#rules-grid-body').waitFor({ state: 'visible' });
        assert.ok((await page.locator('#rules-grid-body').innerText()).includes('01:00'));
        await assertNoOverflow(page, `${w} 展开规则`);

        // 账本设置抽屉深色无溢出
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.locator('[data-testid="open-settings"]').click();
        await page.locator('dialog[open]').waitFor();
        await assertNoDialogOverflow(page, `${w} 账本管理`);
        await page.addInitScript(() => localStorage.setItem('after-one.theme.v1', 'dark'));
        await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
        await shot(page, `14-settings-${w}-dark.png`);
        assert.deepEqual(errors, []);
      } finally {
        await env.close();
      }
    }
  });

  await step('整页用户滑动回归：手指上下滑真的能滚，开关抽屉后仍能滚（防止 overflow:hidden 锁死滚动）', async () => {
    const env = await launchMobileAudit({ clockIso: '2026-12-23T18:30:00.000Z' });
    async function touchSwipe(page, fromY, toY) {
      const client = await page.context().newCDPSession(page);
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: fromY }] });
      const steps = 14;
      for (let i = 1; i <= steps; i += 1) {
        await client.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: 195, y: Math.round(fromY + ((toY - fromY) * i) / steps) }],
        });
        await page.waitForTimeout(16);
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await client.detach();
      await page.waitForTimeout(450);
    }
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
      await page.waitForTimeout(400);
      const docHeight = await page.evaluate(() => document.documentElement.scrollHeight);
      assert.ok(docHeight > 844 + 400, `页面应足够长以测试滚动（docHeight=${docHeight}）`);
      const bodyOverflowY = await page.evaluate(() => getComputedStyle(document.body).overflowY);
      assert.notEqual(bodyOverflowY, 'hidden', 'body 的 overflow-y 不能是 hidden（会把整页纵向滚动锁死）');

      assert.equal(await page.evaluate(() => Math.round(window.scrollY)), 0);
      await touchSwipe(page, 700, 280);
      const afterSwipeDown = await page.evaluate(() => Math.round(window.scrollY));
      assert.ok(afterSwipeDown > 150, `手指上滑后页面应向下滚动，实际 scrollY=${afterSwipeDown}`);
      await assertNoOverflow(page, '390 滑动后页面');

      await touchSwipe(page, 320, 720);
      const afterSwipeUp = await page.evaluate(() => Math.round(window.scrollY));
      assert.ok(afterSwipeUp < afterSwipeDown - 80, `手指下滑后页面应向上滚动，实际 scrollY=${afterSwipeUp}（之前 ${afterSwipeDown}）`);

      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(250);
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      await page.locator('dialog[open]').waitFor({ state: 'visible' });
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => document.body.style.position), 'fixed', '抽屉打开时应锁住背景滚动');
      await page.locator('dialog[open]').getByRole('button', { name: '关闭交凭证弹层' }).click();
      await page.locator('dialog[open]').waitFor({ state: 'hidden' });
      await page.waitForTimeout(500);
      assert.equal(await page.evaluate(() => document.body.style.position), '', '抽屉关闭后必须还原 body 行内样式，不能残留 position:fixed');
      const closedOverflowY = await page.evaluate(() => getComputedStyle(document.body).overflowY);
      assert.notEqual(closedOverflowY, 'hidden', '抽屉关闭后 body overflow-y 不能是 hidden');
      await touchSwipe(page, 700, 280);
      const afterSheetSwipe = await page.evaluate(() => Math.round(window.scrollY));
      assert.ok(afterSheetSwipe > 150, `开关抽屉后页面应仍可手指滑动，实际 scrollY=${afterSheetSwipe}`);
      await assertNoOverflow(page, '390 抽屉关闭后页面');
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  await step('角色立绘头像完整显示：在首屏、比分卡、夜账与抽屉里都不被容器裁切（防止 64px 画塞进 52px 框）', async () => {
    const env = await launchMobileAudit({
      clockIso: '2026-12-24T11:30:00.000Z',
      seedRecords: [
        { id: 'rec-a', playerId: 'moyu', nightDate: '2026-12-23', sleptClock: '01:26', submittedAt: '2026-12-23T20:00:00.000Z' },
        { id: 'rec-b', playerId: 'owen', nightDate: '2026-12-23', sleptClock: '01:48', submittedAt: '2026-12-24T02:00:00.000Z' },
      ],
    });
    async function assertAvatarsFit(page, label) {
      const clipped = await page.evaluate(() => {
        const svgs = Array.from(document.querySelectorAll('svg[aria-hidden="true"]')).filter((svg) => svg.querySelector('image') && svg.getAttribute('viewBox') === '0 0 48 48');
        const out = [];
        for (const svg of svgs) {
          const span = svg.parentElement;
          const holder = span?.parentElement;
          if (!span || !holder) continue;
          const sr = svg.getBoundingClientRect();
          const hr = holder.getBoundingClientRect();
          if (sr.width < 4 || sr.height < 4) continue;
          const fits = sr.left >= hr.left - 1.5 && sr.right <= hr.right + 1.5 && sr.top >= hr.top - 1.5 && sr.bottom <= hr.bottom + 1.5;
          const square = Math.abs(sr.width - sr.height) < 1.5;
          if (!fits || !square) {
            out.push(`${holder.className}: svg=${Math.round(sr.width)}x${Math.round(sr.height)} holder=${Math.round(hr.width)}x${Math.round(hr.height)}`);
          }
        }
        return out;
      });
      assert.deepEqual(clipped, [], `${label} 存在被裁切或变形的头像：${clipped.join(' | ')}`);
    }
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="score-moyu"]').first().waitFor({ state: 'attached' });
      await page.waitForTimeout(600);
      await assertAvatarsFit(page, '首页与比分卡');
      await openTab(page, 'ledger');
      await page.locator('[data-testid^="night-ticket-"]').first().click();
      await page.locator('dialog[open]').waitFor({ state: 'visible' });
      await page.waitForTimeout(300);
      await assertAvatarsFit(page, '夜晚详情抽屉');
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }
  });

  await step('未开账与周末封账：判词不催交、黄条不断词，主按钮带路去看开账安排 / 本周结果而非禁用表单', async () => {
    // 与线上当前状态一致：第 01 周 startNight=2026-12-27，12-25 凌晨尚未开账。
    const env = await launchMobileAudit({ clockIso: '2026-12-24T19:00:00.000Z', startNight: '2026-12-27' });
    try {
      const { page, baseUrl, errors } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
      await page.waitForTimeout(500);
      const body = await page.locator('body').innerText();
      assert.equal(/第\s*\d+\s*局/.test(body), false, '页面不应再出现「第 01 局」等旧术语');
      assert.ok(body.includes('第 01 周尚未开账'), '顶部黄条应显示第 01 周尚未开账');
      const banner = page.locator('[data-testid="week-status-banner"]');
      const bannerText = await banner.innerText();
      assert.ok(bannerText.includes('12.27 周日 18:00 开账') && bannerText.includes('只比周日~周四 5 夜'), `未开账黄条文案：${bannerText}`);
      const bannerHeight = (await banner.boundingBox())?.height ?? 0;
      assert.ok(bannerHeight <= 76, `未开账黄条不应被拆成多行碎段，h=${bannerHeight}`);
      const segLines = await banner.locator('span').evaluateAll((els) =>
        els
          .filter((el) => el.children.length === 0 && el.textContent && el.textContent.trim().length > 2)
          .map((el) => ({ text: el.textContent.trim(), rects: el.getClientRects().length })),
      );
      assert.ok(segLines.length >= 2 && segLines.every((s) => s.rects === 1), `黄条片段不应折行：${JSON.stringify(segLines)}`);

      const verdict = page.locator('[data-testid="hero-verdict"]');
      const verdictText = await verdict.innerText();
      assert.ok(verdictText.includes('本周买单') && verdictText.includes('还没开账'), `未开账首屏应为「还没开账」：${verdictText}`);
      assert.ok(verdictText.includes('周日~周四 5 夜比分'));
      assert.ok(!body.includes('还没交凭证'), '未开账不应显示「还没交凭证」催交');
      assert.ok(!body.includes('还没落座'), '未开账不应显示「还没落座」');
      assert.equal(await page.getByText('待开账', { exact: true }).count() >= 2, true, '两位常客都应显示「待开账」');
      const heroMeta = await page.locator('[class*="metaRow"]').innerText();
      assert.ok(heroMeta.includes('开账夜') && heroMeta.includes('12月27日 · 周日'), `未开账首屏日期应为开账夜：${heroMeta}`);
      const heroNote = await page.locator('[class*="currentNightNote"]').innerText();
      assert.ok(heroNote.includes('距开账还有') && heroNote.includes('12.27 周日 18:00 开账'), `首屏应显示开账倒计时：${heroNote}`);
      assert.equal(await page.locator('[data-testid="ledger-evidence-cta"]').count(), 0, '未开账夜账头部不渲染交凭证按钮');
      await waitForText(page.locator('[data-testid="ledger-week-tag"]'), '12.27 开账');
      await openTab(page, 'ledger');
      const preview = page.locator('[data-testid="ledger-week-preview"]');
      await preview.scrollIntoViewIfNeeded();
      await waitForText(preview, '第 01 周 · 12.27 周日 18:00 开账');
      const schedule = await preview.locator('li').allInnerTexts();
      assert.deepEqual(
        schedule.map((item) => item.replace(/\s+/g, ' ').trim()),
        ['周日 12.27', '周一 12.28', '周二 12.29', '周三 12.30', '周四 12.31'],
        '未开账夜账应预告本周 5 个比拼夜（周日~周四）',
      );
      await openTab(page, 'receipt');
      await assertNoOverflow(page, '未开账 390 首页');
      await assertContrast(page, '[data-testid="week-status-banner"]', 4.5, '未开账黄条');
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(250);
      await shot(page, '16-not-started-390.png');

      // 点手机首屏主按钮：带路到「开账安排」，不打开禁用的交凭证抽屉
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      await page.waitForTimeout(900);
      assert.equal(await page.locator('dialog[open]').count(), 0, '未开账点主按钮不应打开禁用表单');
      let pos = await page.evaluate(() => ({
        y: Math.round(window.scrollY),
        top: Math.round(document.getElementById('ledger')?.getBoundingClientRect().top ?? -999),
      }));
      assert.ok(pos.y >= 0 && pos.top >= 0 && pos.top <= 160, `未开账主按钮应落到开账预告（夜账），实际 ${JSON.stringify(pos)}`);
      await shot(page, '17-not-started-schedule-390.png');

      // 底栏按钮同样带路；未开账文案为「看开账安排」，不再是催促式的「周日开账」
      await openTab(page, 'receipt');
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(250);
      const heroCta = page.locator('[data-testid="hero-evidence-mobile"]');
      await waitForText(heroCta, '看开账安排');
      await heroCta.click();
      await page.waitForTimeout(900);
      assert.equal(await page.locator('dialog[open]').count(), 0, '未开账底栏不应打开交凭证抽屉');
      pos = await page.evaluate(() => ({
        y: Math.round(window.scrollY),
        top: Math.round(document.getElementById('ledger')?.getBoundingClientRect().top ?? -999),
      }));
      assert.ok(pos.y >= 0 && pos.top >= 0 && pos.top <= 160, `未开账主按钮应落到开账预告，实际 ${JSON.stringify(pos)}`);
      assert.deepEqual(errors, []);
    } finally {
      await env.close();
    }

    // 周末封账（北京 2027-01-02 周六 12:00，第 01 周 = 12.27~12.31）：首屏不再显示周五/周六「当前夜 还没交凭证」
    const closedEnv = await launchMobileAudit({ clockIso: '2027-01-02T04:00:00.000Z' });
    try {
      const { page, baseUrl, errors } = await closedEnv.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
      await page.waitForTimeout(500);
      const body = await page.locator('body').innerText();
      assert.equal(/第\s*\d+\s*局/.test(body), false, '封账页不应出现「局」旧术语');
      const bannerText = await page.locator('[data-testid="week-status-banner"]').innerText();
      assert.ok(
        bannerText.includes('第 01 周已封账 · 周末休息') &&
          bannerText.includes('周五晚、周六晚不比拼') &&
          bannerText.includes('01.03 周日 18:00 自动开新周'),
        `封账黄条文案：${bannerText}`,
      );
      const heroMeta = await page.locator('[class*="metaRow"]').innerText();
      assert.ok(heroMeta.includes('收官夜') && heroMeta.includes('12月31日 · 周四'), `周末封账首屏应展示收官夜（周四）：${heroMeta}`);
      const verdictText = await page.locator('[data-testid="hero-verdict"]').innerText();
      assert.ok(verdictText.includes('还没开张'), `封账空账首屏应显示还没开张：${verdictText}`);
      const slipText = await page.locator('[data-testid="bill-slip"]').innerText();
      assert.ok(slipText.includes('还没开张') && slipText.includes('周末休息'), `封账空账对账单应说明周末休息：${slipText}`);
      assert.ok(!body.includes('还没落座'));
      assert.ok(!slipText.includes('先交第一张凭证'), '封账空账不应再说先交第一张凭证');
      const heroNote = await page.locator('[class*="currentNightNote"]').innerText();
      assert.ok(
        heroNote.includes('本周已封账') &&
          heroNote.includes('5 个比拼夜没入账') &&
          heroNote.includes('01.03 周日 18:00 前补交'),
        `封账说明：${heroNote}`,
      );
      await waitForText(page.locator('[data-testid="ledger-week-tag"]'), '本周已封账');
      assert.equal(await page.locator('[data-testid="ledger-evidence-cta"]').count(), 0, '封账夜账头部不渲染交凭证按钮');

      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(250);
      const heroBtn = page.locator('[data-testid="hero-evidence-mobile"]');
      await waitForText(heroBtn, '补交遗漏（5 夜）');
      await heroBtn.click();
      const backfillDialog = page.locator('dialog[open]');
      await backfillDialog.waitFor({ state: 'visible', timeout: 5000 });
      assert.equal(await page.locator('#evidence-night').inputValue(), '2026-12-31', '周末空账的补交入口应锁定最新遗漏比拼夜');
      assert.equal(await page.locator('#evidence-night').isDisabled(), true, '周末补交表单应锁定这一遗漏夜');
      await shot(page, '18-weekend-closed-backfill-390.png');
      await backfillDialog.getByRole('button', { name: '关闭交凭证弹层' }).click();
      await backfillDialog.waitFor({ state: 'hidden' });
      await assertNoOverflow(page, '周末封账 390');
      assert.deepEqual(errors, []);
    } finally {
      await closedEnv.close();
    }
  });

  await step('桌面回归：海报式大数字与小票按钮保留，抽屉内嵌确认正常工作', async () => {
    const env = await launchMobileAudit({ clockIso: '2026-12-23T18:30:00.000Z' });
    try {
      const context = await env.browser.newContext({
        viewport: { width: 1440, height: 1000 },
        locale: 'zh-CN',
        timezoneId: 'Asia/Shanghai',
      });
      const page = await context.newPage();
      await page.addInitScript(({ t }) => {
        localStorage.setItem('after-one.session.v1', JSON.stringify({ token: t, playerId: 'moyu', pendingToken: null }));
        localStorage.setItem('after-one.theme.v1', 'light');
      }, { t: env.token });
      // 固定浏览器时钟，避免真实日期落在周日 18:00 前后时改变“开放/封账”状态。
      await page.clock.install({ time: new Date('2026-12-23T18:30:00.000Z') });
      // 这个回归只验证桌面渲染与抽屉交互；用内存数据替代 API，不触碰真实账本。
      await context.route('https://cloud1-d1g9c82fbbbbd6406-1504393417.ap-shanghai.app.tcloudbase.com/after-one-api/**', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify({ ok: true, rev: 1, updatedAt: '2026-12-23T18:30:00.000Z', data: { schemaVersion: 1, activeRoundId: 'r', rounds: [{ id: 'r', number: 1, createdAt: '2026-12-23T00:00:00.000Z', closedAt: null, startNight: '2026-12-20' }], records: [] } }),
        }),
      );
      await page.goto(env.baseUrl);
      const desktopCta = page.locator('[data-testid="hero-evidence-cta"]');
      await desktopCta.waitFor({ state: 'visible' });
      assert.equal(await page.locator('.heroNumber, [class*="heroNumber"]').first().isVisible(), true, '桌面巨幅 01:00 仍显示');
      assert.equal(await desktopCta.isEnabled(), true, '桌面小票主按钮应保持可点');
      assert.ok((await desktopCta.innerText()).includes('交这一夜的凭证'), '桌面小票主按钮应保留交凭证入口');

      await desktopCta.click();
      const dialog = page.locator('dialog[open]');
      await dialog.waitFor({ state: 'visible' });
      await dialog.locator('input[type="time"]').fill('01:40');
      await dialog.getByRole('button', { name: '关闭交凭证弹层' }).click();
      const inlineConfirm = dialog.getByRole('alertdialog');
      await inlineConfirm.waitFor({ state: 'visible' });
      assert.equal(await page.locator('dialog[open]').count(), 1, '桌面草稿确认应内嵌在原抽屉内，不叠第二个 dialog');
      assert.ok((await inlineConfirm.innerText()).includes('这次填写还没交'), '桌面关闭带草稿的抽屉应先确认');
      await inlineConfirm.getByRole('button', { name: '继续填写' }).click();
      await inlineConfirm.waitFor({ state: 'hidden' });
      assert.equal(await dialog.locator('input[type="time"]').inputValue(), '01:40', '继续填写应保留桌面草稿');

      await dialog.getByRole('button', { name: '关闭交凭证弹层' }).click();
      await inlineConfirm.waitFor({ state: 'visible' });
      await inlineConfirm.getByRole('button', { name: '丢掉草稿并合上' }).click();
      await dialog.waitFor({ state: 'hidden' });
      await shot(page, '15-desktop-hero-regression.png');
      await context.close();
    } finally {
      await env.close();
    }
  });

  console.log(`\n全部 ${stepIndex} 组移动端 E2E 验收通过！截图在 tests/screenshots/mobile/`);
}

main().catch((err) => {
  console.error('\n移动端 E2E 失败：', err && err.stack ? err.stack : err);
  process.exit(1);
});
