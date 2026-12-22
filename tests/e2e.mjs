/**
 * 真实浏览器验收：用生产版 dist/index.html + 本地 CloudBase 替身 API。
 * - 页面请求真实生产 API 域名，由 Playwright 路由拦截后转给本地 mock（同源策略照常生效）。
 * - 两个浏览器上下文分别代表摸鱼（390px 手机）与 Owen（1440px 桌面），验证双设备同步。
 * - 时间为北京时间 2026-12-24 11:00（服务端校验时间 11:30），全程不依赖运行机器日期。
 *
 * 依赖：先 `npm run build`；本机安装 Microsoft Edge（或设置 EDGE_PATH）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACTS = path.join(ROOT, 'tests', '.artifacts');
const SHOTS = path.join(ROOT, 'tests', 'screenshots');
const DIST = path.join(ROOT, 'dist', 'index.html');
const EDGE_PATH = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const { MockCloud } = require(path.join(ROOT, 'server', 'tests', 'mockCloud.cjs'));
const { createHandler } = require(path.join(ROOT, 'server', 'src', 'app.js'));
const { createInitialData } = require(path.join(ROOT, 'server', 'src', 'ledger.js'));
const { sha256 } = require(path.join(ROOT, 'server', 'src', 'http.js'));

const TOKEN = 'E2eTestToken_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG';
const REAL_API = 'https://cloud1-d1g9c82fbbbbd6406-1504393417.ap-shanghai.app.tcloudbase.com/after-one-api';
const BROWSER_NOW = new Date('2026-12-24T03:00:00.000Z'); // 北京时间 12-24 11:00
const SERVER_NOW = new Date('2026-12-24T03:30:00.000Z'); // 北京时间 12-24 11:30
const CURRENT_NIGHT = '2026-12-23';

fs.mkdirSync(ARTIFACTS, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
if (!fs.existsSync(DIST)) {
  throw new Error('没有找到 dist/index.html，请先运行 npm run build。');
}

/* ———————————————— 测试截图（真实 PNG，不依赖外部图片） ———————————————— */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function makeEvidencePng(filePath, variant) {
  const width = 720;
  const height = 1600;
  const rowSize = width * 3 + 1;
  const raw = Buffer.alloc(rowSize * height);
  const fillRect = (x, y, w, h, color) => {
    const px = Buffer.from(color);
    for (let yy = Math.max(0, y); yy < Math.min(height, y + h); yy += 1) {
      const start = yy * rowSize + 1 + Math.max(0, x) * 3;
      const end = start + Math.max(0, Math.min(w, width - x)) * 3;
      if (end > start) raw.fill(px, start, end);
    }
  };
  const bg = [15 + variant, 16, 21];
  fillRect(0, 0, width, height, bg);
  fillRect(0, 0, width, 8, [35, 35, 40]);
  fillRect(50, 30, 92, 22, [240, 240, 245]);
  fillRect(width / 2 - 82, 26, 164, 42, [0, 0, 0]);
  fillRect(width - 156, 32, 100, 22, [240, 240, 245]);
  fillRect(45, 132, 72, 12, [130, 130, 142]);
  fillRect(width / 2 - 92, 120, 184, 34, [240, 240, 246]);
  fillRect(80, 208, width - 160, 58, [43, 43, 49]);
  fillRect(86 + variant * 20, 214, (width - 172) / 2, 46, [96 + variant * 5, 97 + variant * 4, 108 + variant * 3]);
  fillRect(70, 342, 244, 24, [142, 142, 155]);
  fillRect(70, 392, 380 + variant * 8, 62, [245, 245, 249]);
  fillRect(40, 502, width - 80, 640, [29 + variant, 29, 34 + variant]);
  fillRect(76, 540, 252, 24, [225, 225, 233]);
  fillRect(76, 600, 320 + variant * 14, 54, [250, 250, 253]);
  const bars = [98, 112, 130, 74, 186 + variant * 5, 126, 62];
  for (let index = 0; index < bars.length; index += 1) {
    const x = 98 + index * 74;
    const barHeight = Math.round(bars[index] * 1.28);
    fillRect(x, 1010 - barHeight, 48, barHeight, [93, 93, 106]);
    if (index === (2 + variant) % 7) fillRect(x, 1010 - barHeight, 48, 24, [244 + variant * 2, 139 + variant * 7, 42]);
  }
  fillRect(76, 1040, width - 152, 2, [65, 65, 73]);
  for (let index = 0; index < 3; index += 1) {
    fillRect(76 + index * 198, 1104, 118, 15, [96 + index * 46, 146 + index * 20, 228 - index * 32]);
    fillRect(76 + index * 198, 1134, 148, 19, [228, 228, 234]);
  }
  for (let index = 0; index < 4; index += 1) {
    const y = 1232 + index * 84;
    fillRect(48, y, width - 96, 72, [23, 23, 28]);
    fillRect(68, y + 14, 44, 44, [58 + variant * 18, 76 + ((index * 37 + variant * 17) % 100), 165]);
    fillRect(130, y + 17, 218 + (index % 2) * 36, 19, [228, 228, 235]);
    fillRect(130, y + 46, 126, 11, [112, 112, 124]);
    fillRect(width - 116, y + 24, 48, 16, [115, 115, 127]);
  }
  fillRect(width / 2 - 88, height - 28, 176, 8, [225, 225, 232]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(filePath, png);
  return filePath;
}

const images = [1, 2, 3, 4, 5].map((variant) => makeEvidencePng(path.join(ARTIFACTS, `evidence-${variant}.png`), variant));

/* ———————————————— 本地服务：生产版静态页 + CloudBase 替身 API ———————————————— */
async function startMockApi(cloud) {
  let port = 0;
  cloud.getTempFileURL = async ({ fileList }) => ({
    fileList: fileList.map((item) => {
      const fileID = typeof item === 'string' ? item : item.fileID;
      const exists = cloud.files.has(fileID);
      return {
        fileID,
        code: exists ? 'SUCCESS' : 'STORAGE_FILE_NONEXIST',
        tempFileURL: exists ? `http://127.0.0.1:${port}/mock-files/${encodeURIComponent(fileID)}?sig=e2e` : undefined,
      };
    }),
  });
  const handler = createHandler({ cloud, now: () => new Date(SERVER_NOW) });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname.startsWith('/mock-files/')) {
        const fileId = decodeURIComponent(url.pathname.slice('/mock-files/'.length));
        const bytes = cloud.files.get(fileId);
        if (!bytes) {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': bytes.length, 'Cache-Control': 'no-store' });
        res.end(bytes);
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const isBinaryEvidence = url.pathname.endsWith('/api/evidence') && contentType.startsWith('image/');
      const result = await handler({
        httpMethod: req.method,
        path: url.pathname,
        headers: req.headers,
        queryStringParameters: Object.fromEntries(url.searchParams.entries()),
        body: isBinaryEvidence ? bytes : bytes.toString('utf8') || undefined,
        isBase64Encoded: false,
      });
      res.writeHead(result.statusCode, result.headers);
      res.end(result.body ?? '');
    } catch (error) {
      console.error('mock-api error', error);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, code: 'SERVER', error: String(error && error.message) }));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
  return { server, port };
}

async function startStatic(html) {
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end();
      return;
    }
    // 模拟 GitHub Pages 的 /after-one/ 子路径；单文件产物，所有导航都返回同一张 HTML。
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? '' : html);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port };
}

async function attachApiMock(context, apiPort) {
  const control = { offline: false };
  await context.route(`${REAL_API}/**`, async (route) => {
    if (control.offline) {
      await route.abort('failed');
      return;
    }
    const request = route.request();
    const source = new URL(request.url());
    const suffix = source.pathname.slice('/after-one-api'.length) || '/';
    const target = `http://127.0.0.1:${apiPort}/after-one-api${suffix}${source.search}`;
    const headers = { ...request.headers() };
    delete headers['content-length'];
    delete headers['host'];
    try {
      const response = await fetch(target, {
        method: request.method(),
        headers,
        body: ['GET', 'HEAD'].includes(request.method()) ? undefined : request.postDataBuffer() ?? undefined,
      });
      const body = Buffer.from(await response.arrayBuffer());
      const out = {};
      response.headers.forEach((value, key) => {
        if (!['content-encoding', 'content-length', 'transfer-encoding'].includes(key)) out[key] = value;
      });
      await route.fulfill({ status: response.status, headers: out, body });
    } catch (error) {
      console.error('route mock error', error && error.message);
      await route.abort('failed');
    }
  });
  return control;
}

/* ———————————————— 浏览器断言与交互辅助 ———————————————— */
const pageErrors = [];
let stepCount = 0;

async function step(title, fn) {
  stepCount += 1;
  process.stdout.write(`\n[${String(stepCount).padStart(2, '0')}] ${title} … `);
  await fn();
  console.log('ok');
}

function watchPage(page, label) {
  page.on('pageerror', (error) => pageErrors.push(`${label} pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // 轮换邀请函后，旧设备的下一次轮询会得到 401；浏览器会打印资源加载失败，这是预期行为。
    if (/Failed to load resource|net::ERR_FAILED|status of 401/.test(text)) return;
    pageErrors.push(`${label} console.error: ${text}`);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitUntil(check, label, timeout = 10_000) {
  const start = Date.now();
  let lastError = null;
  while (Date.now() - start < timeout) {
    try {
      if (await check()) return;
    } catch (error) {
      lastError = error;
    }
    await sleep(160);
  }
  throw new Error(`等待超时：${label}${lastError ? `（${lastError.message}）` : ''}`);
}

async function waitText(locator, fragment, label, timeout = 10_000) {
  await waitUntil(async () => (await locator.innerText()).includes(fragment), label || `文本「${fragment}」`, timeout);
}

async function waitScore(page, player, expected) {
  await waitUntil(
    async () => (await page.locator(`[data-testid="score-${player}"]`).innerText()).trim() === expected,
    `${player} 的过点次数变为 ${expected}`,
  );
}

async function waitPayer(page, expected) {
  await waitUntil(
    async () => (await page.locator('[data-testid="payer-name"]').innerText()).trim() === expected,
    `买单人变为 ${expected}`,
  );
}

async function waitToast(page, fragment) {
  await waitUntil(
    async () => {
      const toast = page.locator('[data-testid="toast"]');
      if ((await toast.count()) === 0) return false;
      return (await toast.first().innerText()).includes(fragment);
    },
    `toast 包含「${fragment}」`,
  );
}

async function shot(page, name, options = {}) {
  await page.screenshot({
    path: path.join(SHOTS, name),
    fullPage: options.fullPage ?? false,
    animations: 'disabled',
  });
}

async function scrollSection(page, selector) {
  await page.evaluate((target) => {
    const element = document.querySelector(target);
    if (!element) return;
    const offset = window.innerWidth <= 760 ? 76 : 88;
    const top = element.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
  }, selector);
  await page.waitForTimeout(220);
}

/** 截图前收起暂时的 toast 与盖章层，拍到稳定界面；不改变账本状态。 */
async function settleUi(page) {
  const close = page.locator('[data-testid="toast"] button[aria-label="关闭提示"]');
  if ((await close.count()) > 0) {
    const visible = await close.first().isVisible().catch(() => false);
    if (visible) await close.first().click({ timeout: 1500 }).catch(() => undefined);
  }
  await waitUntil(async () => (await page.locator('[data-testid="toast"]').count()) === 0, 'toast 已收起', 5000);
  await waitUntil(
    async () => (await page.locator('[data-testid="stamp-burst"]').count()) === 0,
    '盖章反馈已消失',
    4000,
  );
}

async function assertNoHorizontalOverflow(page, label) {
  const result = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    result.scrollWidth <= result.innerWidth + 1,
    `${label} 出现横向溢出：scrollWidth=${result.scrollWidth}, innerWidth=${result.innerWidth}`,
  );
}

async function openEvidence(page, triggerSelector) {
  await page.locator(triggerSelector).first().click();
  await page.locator('dialog[open] [data-testid="evidence-submit"]').waitFor({ state: 'visible' });
}

async function uploadEvidenceFile(page, filePath) {
  const dialog = page.locator('dialog[open]');
  await page.locator('#evidence-file').setInputFiles(filePath);
  await waitUntil(
    async () => (await dialog.innerText()).includes('换一张'),
    '截图处理完成并显示换一张入口',
    12_000,
  );
}

async function submitEvidence(page, { date, clock, file }) {
  const dialog = page.locator('dialog[open]');
  if (date) {
    await page.locator('#evidence-night').fill(date);
    await page.waitForTimeout(120);
  }
  await dialog.locator('input[type="time"]').fill(clock);
  await uploadEvidenceFile(page, file);
  await dialog.locator('[data-testid="evidence-submit"]').click();
  await dialog.waitFor({ state: 'hidden', timeout: 15_000 });
}

async function main() {
  const cloud = new MockCloud();
  const now = new Date(SERVER_NOW);
  cloud.db.docs.set('after_one_ledgers/main', {
    _id: 'main',
    kind: 'after-one-ledger',
    rev: 1,
    tokenHash: sha256(TOKEN),
    data: createInitialData(now, 'round_initial_e2e'),
    evidenceFiles: {},
    pendingDeletes: [],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });

  const api = await startMockApi(cloud);
  const staticServer = await startStatic(fs.readFileSync(DIST, 'utf8'));
  const baseUrl = `http://127.0.0.1:${staticServer.port}/after-one/`;
  const inviteUrl = `${baseUrl}#k=${TOKEN}`;
  console.log(`Mock API 127.0.0.1:${api.port} · 页面 ${baseUrl}`);

  const browser = await chromium.launch({
    executablePath: EDGE_PATH,
    headless: true,
  });

  try {
    const contextA = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'zh-CN',
    });
    const controlA = await attachApiMock(contextA, api.port);
    const pageA = await contextA.newPage();
    watchPage(pageA, '摸鱼-手机');
    await pageA.clock.install({ time: BROWSER_NOW });

    const contextB = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      deviceScaleFactor: 1,
      locale: 'zh-CN',
    });
    await attachApiMock(contextB, api.port);
    const pageB = await contextB.newPage();
    watchPage(pageB, 'Owen-桌面');
    await pageB.clock.install({ time: BROWSER_NOW });

    let newInviteUrl = '';

    await step('无邀请函：公开静态壳只显示入席登记，错误输入被拦截', async () => {
      await pageA.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await pageA.getByRole('heading', { name: /两位常客/ }).waitFor();
      await waitText(pageA.locator('h1'), '两位常客');
      await pageA.locator('#invite-input').fill('随便贴一段没有邀请码的文字');
      await pageA.getByRole('button', { name: /凭邀请函入座/ }).click();
      await waitText(pageA.locator('#invite-error'), '没认出邀请链接');
      await shot(pageA, '01-invite-gate-mobile.png');
      assert.equal(await pageA.locator('[data-testid="score-moyu"]').count(), 0, '未入座时不应看到账本');
    });

    await step('凭邀请函入座：自动抹掉 #k、认领摸鱼的座位，空账不讨债', async () => {
      // 真实场景里是直接打开邀请链接；先离开当前页，保证是一次完整的文档加载而不是同页改 hash。
      await pageA.goto('about:blank');
      await pageA.goto(inviteUrl, { waitUntil: 'domcontentloaded' });
      await pageA.locator('[data-testid="seat-moyu"]').waitFor({ state: 'visible' });
      assert.equal(pageA.url().includes('#k='), false, 'URL 中的邀请 token 应立即被抹掉');
      await shot(pageA, '02-seat-gate-mobile.png');
      await pageA.locator('[data-testid="seat-moyu"]').click();
      await pageA.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
      await waitScore(pageA, 'moyu', '0');
      await waitScore(pageA, 'owen', '0');
      await waitPayer(pageA, '还没开张');
      await waitText(pageA.locator('[data-testid="bill-slip"]'), '先交第一张凭证');
      await assertNoHorizontalOverflow(pageA, '手机首页');
      await pageA.evaluate(() => window.scrollTo(0, 0));
      await shot(pageA, '03-mobile-hero-empty.png');
      assert.equal(await pageA.evaluate(() => document.documentElement.lang), 'zh-CN');
    });

    await step('摸鱼在手机交第一张凭证：空提交/未来时间有提示，01:26 过点 +1 入账', async () => {
      await openEvidence(pageA, '[data-testid="dock-evidence-cta"]');
      const dialog = pageA.locator('dialog[open]');
      assert.equal(await pageA.locator('#evidence-night').inputValue(), CURRENT_NIGHT, '默认应记当前这一夜');
      await shot(pageA, '04a-evidence-sheet-top-mobile.png');
      await pageA.locator('[data-testid="evidence-submit"]').click();
      await waitText(dialog, '先填一个入睡时间', '空时间错误提示');

      // 11:00 白天补昨夜不提供「用此刻」，防止填出“上午 11:00 睡觉”；改用快捷时间胶囊填入时间。
      assert.equal(await dialog.getByRole('button', { name: /用此刻|此刻 \d{2}:\d{2}/ }).count(), 0, '白天补昨夜不应提供「用此刻」');
      const timeInput = dialog.locator('input[type="time"]');
      await dialog.getByRole('button', { name: '00:30', exact: true }).click();
      assert.match(await timeInput.inputValue(), /^\d{2}:\d{2}$/, '快捷时间胶囊应填入 HH:mm');
      assert.equal(await timeInput.inputValue(), '00:30');

      await timeInput.fill('12:00');
      await uploadEvidenceFile(pageA, images[0]);
      await dialog.locator('[data-testid="evidence-submit"]').click();
      await waitText(dialog, '还没到', '未来时间提示');
      await shot(pageA, '04-evidence-sheet-mobile.png');

      await dialog.locator('input[type="time"]').fill('01:26');
      await dialog.locator('[data-testid="evidence-submit"]').click();
      await dialog.waitFor({ state: 'hidden', timeout: 15_000 });
      await waitToast(pageA, '已入账');
      await waitScore(pageA, 'moyu', '1');
      await waitScore(pageA, 'owen', '0');
      await waitPayer(pageA, '摸鱼');
      await waitText(pageA.locator('[data-testid="bill-slip"]'), '摸鱼比 Owen 多熬了 1 晚');
      const receipt = await pageA.locator('aside').filter({ hasText: '夜宵铺 · 2号桌' }).innerText();
      assert.ok(receipt.includes('01:26') && receipt.includes('过点 +1'), '小票应显示摸鱼 01:26 过点 +1');
      assert.ok(receipt.includes('还没交凭证'), '小票应显示 Owen 未交');
      await settleUi(pageA);
      await scrollSection(pageA, '#top');
      await shot(pageA, '05-mobile-after-moyu.png');
    });

    await step('Owen 在桌面用同一邀请函入座，只看到摸鱼已交、自己待交', async () => {
      await pageB.goto(inviteUrl, { waitUntil: 'domcontentloaded' });
      await pageB.locator('[data-testid="seat-owen"]').waitFor({ state: 'visible' });
      assert.equal(pageB.url().includes('#k='), false, 'Owen 的 URL token 也应被抹掉');
      await pageB.locator('[data-testid="seat-owen"]').click();
      await pageB.locator('[data-testid="hero-evidence-cta"]').waitFor({ state: 'visible' });
      await waitScore(pageB, 'moyu', '1');
      await waitScore(pageB, 'owen', '0');
      await waitPayer(pageB, '摸鱼');
      const heroCta = await pageB.locator('[data-testid="hero-evidence-cta"]').innerText();
      assert.ok(heroCta.includes('交这一夜的凭证'), 'Owen 自己还没交，按钮应是交凭证');
      await pageB.evaluate(() => window.scrollTo(0, 0));
      await shot(pageB, '06-desktop-hero-other-seat.png');
    });

    await step('Owen 交 00:48 准点凭证：两盏灯都亮，摸鱼的手机自动同步', async () => {
      await openEvidence(pageB, '[data-testid="hero-evidence-cta"]');
      await submitEvidence(pageB, { clock: '00:48', file: images[1] });
      await waitToast(pageB, '两盏灯都亮了');
      await waitScore(pageB, 'owen', '0');
      await waitPayer(pageB, '摸鱼');
      const slip = await pageB.locator('[data-testid="bill-slip"]').innerText();
      assert.ok(slip.includes('摸鱼比 Owen 多熬了 1 晚'), '00:48 不计过点，比分仍 1:0');

      // 摸鱼不刷新页面，等 4.5 秒轮询把 Owen 的凭证带回来。
      await waitUntil(async () => {
        const receipt = await pageA.locator('aside').filter({ hasText: '夜宵铺 · 2号桌' }).innerText();
        return receipt.includes('00:48') && receipt.includes('准点');
      }, '摸鱼手机自动同步 Owen 的 00:48');
      await waitUntil(
        async () => (await pageA.locator('[data-testid="dock-evidence-cta"]').innerText()).includes('改凭证'),
        '摸鱼底栏按钮变为改凭证',
      );
      await settleUi(pageA);
      await scrollSection(pageA, '#top');
      await shot(pageA, '07-mobile-after-both-synced.png');
      await settleUi(pageB);
      await pageB.evaluate(() => window.scrollTo(0, 0));
      await shot(pageB, '08-desktop-full-after-both.png', { fullPage: true });
    });

    await step('Owen 补 12-22 的 01:10 迟交凭证：次数 1:1 平局，按老规矩归摸鱼请', async () => {
      await openEvidence(pageB, '[data-testid="ledger-evidence-cta"]');
      await submitEvidence(pageB, { date: '2026-12-22', clock: '01:10', file: images[2] });
      await waitToast(pageB, '迟交，次数照算');
      await waitScore(pageB, 'moyu', '1');
      await waitScore(pageB, 'owen', '1');
      await waitPayer(pageB, '摸鱼');
      const slip = await pageB.locator('[data-testid="bill-slip"]').innerText();
      assert.ok(slip.includes('平局') && slip.includes('老规矩本人'), '平局应为摸鱼买单，并给出老规矩本人鉴定');
      await waitScore(pageA, 'owen', '1');
      await waitPayer(pageA, '摸鱼');
    });

    await step('Owen 再补 12-21 的 02:05：次数 1:2，晚睡更多的 Owen 请客', async () => {
      await openEvidence(pageB, '[data-testid="ledger-evidence-cta"]');
      await submitEvidence(pageB, { date: '2026-12-21', clock: '02:05', file: images[2] });
      await waitScore(pageB, 'owen', '2');
      await waitPayer(pageB, 'Owen');
      const slip = await pageB.locator('[data-testid="bill-slip"]').innerText();
      assert.ok(slip.includes('Owen 比摸鱼多熬了 1 晚') && slip.includes('开饭报幕员'), 'Owen 多熬 1 晚应显示 Owen 请客');
      await settleUi(pageB);
      await scrollSection(pageB, '#bill');
      await shot(pageB, '09-desktop-bill-owen-pays.png');
      await waitScore(pageA, 'owen', '2');
      await waitPayer(pageA, 'Owen');
    });

    await step('边界 01:00 整不算：摸鱼补 12-20 的 01:00，只记准点不涨次数', async () => {
      await openEvidence(pageA, '[data-testid="dock-evidence-cta"]');
      await submitEvidence(pageA, { date: '2026-12-20', clock: '01:00', file: images[3] });
      await waitScore(pageA, 'moyu', '1');
      await waitScore(pageA, 'owen', '2');
      await waitPayer(pageA, 'Owen');
      const ticket = pageA.locator('[data-testid="night-ticket-2026-12-20"]');
      await ticket.scrollIntoViewIfNeeded();
      const ticketText = await ticket.innerText();
      assert.ok(ticketText.includes('01:00') && ticketText.includes('准点'), '小票应显示 01:00 准点');
      assert.equal(ticketText.includes('+1'), false, '01:00 整不应出现 +1');
    });

    await step('看凭证与重交：截图可加载，改到 01:01 后次数 2:2 再次平局归摸鱼', async () => {
      await pageA.locator('[data-testid="night-ticket-2026-12-20"]').click();
      const detail = pageA.locator('dialog[open]').filter({ hasText: '12月20日 · 周日这一夜' });
      await detail.waitFor({ state: 'visible' });
      await waitText(detail.locator('[data-testid="detail-card-moyu"]'), '本人确认入睡');
      await waitText(detail.locator('[data-testid="detail-card-moyu"]'), '迟交');
      const ownImage = detail.locator('[data-testid="detail-card-moyu"] img');
      await ownImage.waitFor({ state: 'visible', timeout: 10_000 });
      await waitUntil(async () => (await ownImage.evaluate((image) => image.complete && image.naturalWidth > 0)), '凭证原图加载完成');
      await waitText(detail.locator('[data-testid="detail-card-owen"]'), '还没交');
      await pageA.waitForTimeout(250);
      await shot(pageA, '10-night-detail-mobile.png');

      await detail.getByRole('button', { name: '重交 / 改时间' }).click();
      const editDialog = pageA.locator('dialog[open]').filter({ has: pageA.locator('#evidence-file') });
      await editDialog.locator('[data-testid="evidence-submit"]').waitFor({ state: 'visible' });
      assert.equal(await pageA.locator('dialog[open]').count(), 1, '重交时详情弹层应先合上，只留一张改凭证的小票');
      assert.equal(await pageA.locator('#evidence-night').inputValue(), '2026-12-20');
      assert.equal(await pageA.locator('#evidence-night').isDisabled(), true, '从夜账点开的编辑应锁住这一夜');
      assert.equal(await editDialog.locator('input[type="time"]').inputValue(), '01:00');
      // 先验证「只改时间」：保留原图 ID 与原提交时间（仍是迟交，不刷新 submittedAt），但 01:01 记过点 +1。
      await editDialog.locator('input[type="time"]').fill('01:01');
      await editDialog.locator('[data-testid="evidence-submit"]').click();
      await editDialog.waitFor({ state: 'hidden', timeout: 15_000 });
      await waitToast(pageA, '已改时间');
      await waitScore(pageA, 'moyu', '2');
      await waitScore(pageA, 'owen', '2');
      await waitPayer(pageA, '摸鱼');

      // 再验证「换图重交」：选一张新图替换，按钮恢复为「换图重交这张凭证」
      await pageA.locator('[data-testid="night-ticket-2026-12-20"]').click();
      await detail.waitFor({ state: 'visible' });
      await detail.getByRole('button', { name: '重交 / 改时间' }).click();
      const reEdit = pageA.locator('dialog[open]').filter({ has: pageA.locator('#evidence-file') });
      await reEdit.locator('[data-testid="evidence-submit"]').waitFor({ state: 'visible' });
      await uploadEvidenceFile(pageA, images[4]);
      await waitText(reEdit.locator('[data-testid="evidence-submit"]'), '换图重交这张凭证');
      await reEdit.locator('[data-testid="evidence-submit"]').click();
      await reEdit.waitFor({ state: 'hidden', timeout: 15_000 });
      await waitToast(pageA, '已重交');
      await waitScore(pageA, 'moyu', '2');
      await waitScore(pageA, 'owen', '2');
      await waitText(pageA.locator('[data-testid="bill-slip"]'), '平局');
      await waitText(pageA.locator('[data-testid="bill-slip"]'), '老规矩本人');
      // 等 Owen 的桌面轮询也拿到改到 01:01 的最新战况，再拍桌面截图。
      await waitScore(pageB, 'moyu', '2');
      await waitScore(pageB, 'owen', '2');
      await waitPayer(pageB, '摸鱼');
      await waitText(pageB.locator('[data-testid="bill-slip"]'), '老规矩本人');
      const ticketText = await pageA.locator('[data-testid="night-ticket-2026-12-20"]').innerText();
      assert.ok(ticketText.includes('01:01') && ticketText.includes('+1'), '改到 01:01 后应显示过点 +1');

      await settleUi(pageA);
      await scrollSection(pageA, '#bill');
      await shot(pageA, '11-mobile-bill-tie.png');
      await assertNoHorizontalOverflow(pageA, '手机账本');
      await assertNoHorizontalOverflow(pageB, '桌面账本');
      await settleUi(pageB);
      await scrollSection(pageB, '#bill');
      await shot(pageB, '12-desktop-bill-tie.png');
      await scrollSection(pageB, '#ledger');
      await shot(pageB, '13-desktop-ledger.png');
      await scrollSection(pageB, '#rules');
      await shot(pageB, '14-desktop-rules.png');
    });

    await step('撤回自己的一张凭证（从小票重交入口）：只移除本人当天，次数不变', async () => {
      await openEvidence(pageB, '[data-testid="ledger-evidence-cta"]');
      await submitEvidence(pageB, { date: '2026-12-19', clock: '00:30', file: images[1] });
      await waitToast(pageB, '已入账');
      await waitScore(pageB, 'moyu', '2');
      await waitScore(pageB, 'owen', '2');
      await settleUi(pageB);

      const extraTicket = pageB.locator('[data-testid="night-ticket-2026-12-19"]');
      await scrollSection(pageB, '#ledger');
      await extraTicket.click();
      const detail = pageB.locator('dialog[open]').filter({ hasText: '12月19日 · 周六这一夜' });
      await detail.waitFor({ state: 'visible' });
      await detail.getByRole('button', { name: '重交 / 改时间' }).click();
      const editDialog = pageB.locator('dialog[open]').filter({ has: pageB.locator('#evidence-file') });
      await editDialog.locator('[data-testid="evidence-submit"]').waitFor({ state: 'visible' });
      await editDialog.getByRole('button', { name: /撤回这张凭证/ }).click();
      const confirmBox = pageB.getByRole('alertdialog').filter({ hasText: '撤回这张凭证？' });
      await confirmBox.waitFor({ state: 'visible' });
      assert.equal(await pageB.locator('dialog[open]').count(), 1, '抽屉内确认使用内联确认层，不叠第二个 dialog');
      await confirmBox.getByRole('button', { name: '确认撤回', exact: true }).click();
      await editDialog.waitFor({ state: 'hidden', timeout: 10_000 });
      await waitToast(pageB, '已撤回 Owen 在 12.19 这一夜的凭证');
      await waitText(extraTicket, '空着，点此补交');
      await waitScore(pageB, 'moyu', '2');
      await waitScore(pageB, 'owen', '2');
      await waitPayer(pageB, '摸鱼');
      await settleUi(pageB);
    });

    await step('桌面账本管理：可换座、复制邀请函；开新一局封账留档，0:0 回到未开张', async () => {
      await pageB.evaluate(() => window.scrollTo(0, 0));
      await pageB.locator('[data-testid="open-settings"]').click();
      const settings = pageB.locator('dialog[open]').filter({ hasText: '2 号桌的抽屉' });
      await settings.waitFor({ state: 'visible' });
      await waitText(settings, '第 01 局');
      await pageB.waitForTimeout(200);
      await shot(pageB, '15-desktop-settings.png');

      await settings.locator('button[aria-pressed]').filter({ hasText: '摸鱼' }).click();
      await waitText(settings.locator('[role="status"]'), '已换到摸鱼的座位');
      assert.equal(
        await settings.locator('button[aria-pressed]').filter({ hasText: '摸鱼' }).getAttribute('aria-pressed'),
        'true',
      );
      await settings.locator('button[aria-pressed]').filter({ hasText: 'Owen' }).click();
      await waitText(settings.locator('[role="status"]'), '已换到Owen的座位');
      await waitText(settings, '当前是 Owen 的座位');

      await settings.getByRole('button', { name: '开新一局', exact: true }).click();
      const confirm = pageB.getByRole('alertdialog').filter({ hasText: '开启第 02 局？' });
      await confirm.waitFor({ state: 'visible' });
      await confirm.getByRole('button', { name: '封账，开新局', exact: true }).click();
      await settings.waitFor({ state: 'hidden', timeout: 10_000 });
      await waitToast(pageB, '第 02 局开张');
      await waitScore(pageB, 'moyu', '0');
      await waitScore(pageB, 'owen', '0');
      await waitPayer(pageB, '还没开张');
      await waitText(pageB.locator('#bill'), '第 02 局 · 已交 0 夜');
      await waitScore(pageA, 'moyu', '0');
      await waitPayer(pageA, '还没开张');

      await settleUi(pageB);
      await scrollSection(pageB, '#ledger');
      await pageB.getByRole('button', { name: '全部记录', exact: true }).click();
      const roundSelect = pageB.locator('select[aria-label="选择对局"]');
      const archivedValue = await roundSelect.evaluate((select) => {
        const option = Array.from(select.options).find((item) => item.textContent.includes('已封账'));
        return option ? option.value : '';
      });
      assert.ok(archivedValue, '应能选到已封账的第 01 局');
      await roundSelect.selectOption(archivedValue);
      await waitText(pageB.locator('#ledger'), '这一局已经封账');
      await waitText(pageB.locator('#ledger'), '12.23');
      await scrollSection(pageB, '#ledger');
      await shot(pageB, '16-desktop-archive-ledger.png');
      await pageB.locator('#ledger').getByRole('button', { name: '看凭证', exact: true }).first().click();
      const archiveDetail = pageB.locator('dialog[open]').filter({ hasText: '这一局已经封账' });
      await archiveDetail.waitFor({ state: 'visible' });
      assert.equal(await archiveDetail.getByRole('button', { name: '重交 / 改时间' }).count(), 0, '封账局不能重交');
      await archiveDetail.getByRole('button', { name: '关闭这一夜详情' }).click();
      await archiveDetail.waitFor({ state: 'hidden' });
    });

    await step('换新邀请函：旧设备的轮询自动退席，用新链接重新入座后状态保留', async () => {
      await pageB.evaluate(() => window.scrollTo(0, 0));
      await pageB.locator('[data-testid="open-settings"]').click();
      const settings = pageB.locator('dialog[open]').filter({ hasText: '2 号桌的抽屉' });
      await settings.waitFor({ state: 'visible' });
      await settings.getByRole('button', { name: '换新邀请函', exact: true }).click();
      const confirm = pageB.getByRole('alertdialog').filter({ hasText: '让旧邀请链接立即失效？' });
      await confirm.waitFor({ state: 'visible' });
      await confirm.getByRole('button', { name: '换新并让旧链接失效', exact: true }).click();
      const linkInput = settings.locator('input[aria-label="新的邀请函链接"]');
      await linkInput.waitFor({ state: 'visible', timeout: 10_000 });
      newInviteUrl = await linkInput.inputValue();
      assert.ok(newInviteUrl.includes(`${baseUrl}#k=`), '新邀请链接应指向当前页面并带新的 #k');
      assert.notEqual(newInviteUrl, inviteUrl, '新邀请链接不应与旧链接相同');
      await waitText(settings.locator('[role="status"]'), '旧链接立刻失效');
      await pageB.waitForTimeout(200);
      await shot(pageB, '17-desktop-new-invite.png');

      // 摸鱼手机上的旧 token 在下一次 4.5 秒轮询收到 401，自动回到邀请页并说明原因。
      await pageA.getByRole('heading', { name: /两位常客/ }).waitFor({ state: 'visible', timeout: 10_000 });
      await waitText(pageA.locator('#invite-error, [role="alert"]').first(), '邀请函失效');
      await pageA.locator('#invite-input').fill(newInviteUrl);
      await pageA.getByRole('button', { name: /凭邀请函入座/ }).click();
      await pageA.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible', timeout: 10_000 });
      // 身份是这台设备自己的座位，换邀请函不会丢；再确认页面上仍是摸鱼。
      await waitScore(pageA, 'moyu', '0');
      await waitPayer(pageA, '还没开张');
      await settleUi(pageA);
      await scrollSection(pageA, '#top');
      await shot(pageA, '18-mobile-round-2.png');

      await settings.getByRole('button', { name: '关闭账本管理' }).click();
      await settings.waitFor({ state: 'hidden' });
      await waitScore(pageB, 'moyu', '0');
      await waitPayer(pageB, '还没开张');
    });

    await step('真实浏览器离线兜底：断网只显示缓存，恢复后重试清除离线提示', async () => {
      // 摸鱼手机已经缓存第 02 局的账本；让下一次轮询失败。
      controlA.offline = true;
      await pageA.evaluate(() => window.dispatchEvent(new Event('online')));
      const offlineBar = pageA.locator('[data-testid="offline-bar"]');
      await offlineBar.waitFor({ state: 'visible', timeout: 10_000 });
      await waitText(offlineBar, '离线中');
      assert.equal(await pageA.locator('[data-testid="hero-verdict"]').isVisible(), true, '离线时仍能看缓存小票');
      assert.equal(await pageA.locator('button', { hasText: '离线中 · 先看账本' }).count(), 1, '离线时首页凭证按钮标记为离线');
      assert.equal(await pageA.locator('[data-testid="dock-evidence-cta"]').isDisabled(), true, '离线时手机底栏交凭证按钮应禁用');
      await pageA.waitForTimeout(200);
      await shot(pageA, '19-mobile-offline-cache.png');
      controlA.offline = false;
      await offlineBar.getByRole('button', { name: '重试' }).click();
      await offlineBar.waitFor({ state: 'hidden', timeout: 10_000 });
      assert.equal(await pageA.locator('[data-testid="dock-evidence-cta"]').isDisabled(), false, '重连后交凭证按钮恢复');
    });

    await step('窄屏 320px 兜底：入席页、首页、交凭证与设置底部抽屉都不横向溢出', async () => {
      const contextC = await browser.newContext({
        viewport: { width: 320, height: 720 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
        locale: 'zh-CN',
      });
      await attachApiMock(contextC, api.port);
      const pageC = await contextC.newPage();
      watchPage(pageC, '窄屏-320');
      await pageC.clock.install({ time: BROWSER_NOW });
      await pageC.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await pageC.getByRole('heading', { name: /两位常客/ }).waitFor();
      await assertNoHorizontalOverflow(pageC, '320 入席页');
      await scrollSection(pageC, '#top');
      await shot(pageC, '20-narrow-320-invite.png');

      await pageC.goto('about:blank');
      await pageC.goto(newInviteUrl, { waitUntil: 'domcontentloaded' });
      await pageC.locator('[data-testid="seat-owen"]').click();
      await pageC.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
      await assertNoHorizontalOverflow(pageC, '320 首页');
      await scrollSection(pageC, '#top');
      await shot(pageC, '21-narrow-320-hero.png');

      await pageC.locator('[data-testid="dock-evidence-cta"]').click();
      const sheetPanel = pageC.locator('dialog[open] > div').first();
      await sheetPanel.waitFor({ state: 'visible' });
      const sheetOverflow = await sheetPanel.evaluate((el) => el.scrollWidth - el.clientWidth);
      assert.ok(sheetOverflow <= 1, `320 交凭证抽屉出现横向溢出：${sheetOverflow}px`);
      await shot(pageC, '22-narrow-320-evidence.png');
      // 底部吸底提交按钮在 320×720 抽屉未滚动时就在视口内
      const submit320 = pageC.locator('[data-testid="evidence-submit"]');
      const submitBox = await submit320.boundingBox();
      assert.ok(submitBox && submitBox.y + submitBox.height <= 720, '320×720 抽屉主按钮未滚动即在视口内');
      await pageC.locator('dialog[open]').getByRole('button', { name: '关闭交凭证弹层' }).click();
      await pageC.locator('dialog[open]').waitFor({ state: 'hidden' });

      await pageC.locator('[data-testid="open-settings"]').click();
      const settingsPanel = pageC.locator('dialog[open] > div').first();
      await settingsPanel.waitFor({ state: 'visible' });
      await waitText(settingsPanel, '2 号桌的抽屉');
      const settingsOverflow = await settingsPanel.evaluate((el) => el.scrollWidth - el.clientWidth);
      assert.ok(settingsOverflow <= 1, `320 账本管理抽屉出现横向溢出：${settingsOverflow}px`);
      await shot(pageC, '23-narrow-320-settings.png');
      await contextC.close();
    });

    await step('收尾检查：无未捕获异常、无控制台错误、准备退出', async () => {
      assert.deepEqual(pageErrors, [], `浏览器出现错误：\n${pageErrors.join('\n')}`);
      await contextA.close();
      await contextB.close();
    });

    console.log(`\n全部 ${stepCount} 组真实浏览器验收通过。截图在 tests/screenshots/`);
  } finally {
    await browser.close().catch(() => undefined);
    await new Promise((resolve) => api.server.close(resolve));
    await new Promise((resolve) => staticServer.server.close(resolve));
  }
}

main().catch((error) => {
  console.error('\nE2E 失败：', error && error.stack ? error.stack : error);
  if (pageErrors.length) console.error('页面错误：\n' + pageErrors.join('\n'));
  process.exitCode = 1;
});
