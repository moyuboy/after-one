/**
 * 真实浏览器验收：用生产版 dist/index.html + 本地 CloudBase 替身 API。
 * - 页面请求真实生产 API 域名，由 Playwright 路由拦截后转给本地 mock（同源策略照常生效）。
 * - 两个浏览器上下文分别代表摸鱼（390px 手机）与 Owen（1440px 桌面），验证双设备同步。
 * - 初始时间为北京时间 2026-12-24（周四）11:00（服务端校验时间 11:30），本周起始夜（周日）为 2026-12-20；
 *   后段通过可变服务端时钟 + Playwright 浏览器时钟推进验证周五 18:00 封账与周日 18:00 自动开新周，不依赖运行机器日期。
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
import { openSection, openTab } from './mobile-probe.mjs';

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
const WEEK1_START_NIGHT = '2026-12-20'; // 2026-12-24 所在自然工作周的起始夜（周日）
const CURRENT_NIGHT = '2026-12-23';
const INITIAL_ROUND_ID = 'round_initial_e2e';

// 后段推进时钟使用的关键时刻（ISO 均为 UTC，北京时间 = UTC + 8h）
const FRIDAY_CLOSE_ISO = '2026-12-25T10:00:00.000Z'; // 北京时间 12-25（周五）18:00:00 整，封账生效
const NEXT_WEEK_OPEN_ISO = '2026-12-27T10:00:00.000Z'; // 北京时间 12-27（周日）18:00:00 整，自动开新周
const WEEK2_BROWSER_NOW = new Date('2026-12-27T10:05:00.000Z'); // 北京时间 12-27（周日）18:05，新周开放中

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
async function startMockApi(cloud, getServerNow) {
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
  // 每次请求都读取最新的服务端时钟引用，支持测试中途推进到封账/新周时刻。
  const handler = createHandler({ cloud, now: () => new Date(getServerNow().getTime()) });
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
  // 手机端区块收在分类面板里：先切到所属分类（桌面端为 no-op），再滚动。
  await openSection(page, selector);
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
    // 日期变更可能触发草稿换夜确认（正常 E2E 里新选的日期无草稿，不会弹出；有则兜底确认换夜）。
    const changeNightConfirm = page.getByRole('alertdialog').filter({ hasText: '换到另一夜？' });
    if ((await changeNightConfirm.count()) > 0 && (await changeNightConfirm.first().isVisible().catch(() => false))) {
      await changeNightConfirm.first().getByRole('button', { name: '换一晚' }).click();
      await changeNightConfirm.first().waitFor({ state: 'hidden' });
    }
  }
  await dialog.locator('input[type="time"]').fill(clock);
  await uploadEvidenceFile(page, file);
  await dialog.locator('[data-testid="evidence-submit"]').click();
  await dialog.waitFor({ state: 'hidden', timeout: 15_000 });
}

/** 同时推进浏览器时间与 Mock API 服务端时间，并触发前端立即对时与拉取最新账本。 */
async function syncClocks(pages, setServerNow, browserDate, serverDate, apiPort, token) {
  setServerNow(serverDate);
  for (const page of pages) {
    await page.clock.setSystemTime(browserDate);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('online'));
    });
  }
  // 先主动打一次 /api/state，让服务端立刻完成跨周惰性结算（若到了新周），再让浏览器轮询收敛。
  const state = await callMockApi(apiPort, token, 'GET', '/api/state');
  assert.equal(state.status, 200, `推进时钟后 GET /api/state 应成功：${JSON.stringify(state.body)}`);
  return state.body;
}

async function callMockApi(apiPort, token, method, apiPath, { jsonBody, query = {}, imageFile } = {}) {
  const url = new URL(`http://127.0.0.1:${apiPort}/after-one-api${apiPath}`);
  const mergedQuery = imageFile ? { width: '720', height: '1600', ...query } : query;
  for (const [key, value] of Object.entries(mergedQuery)) url.searchParams.set(key, String(value));
  const headers = {
    Authorization: `Bearer ${token}`,
    Origin: `http://127.0.0.1:${apiPort}`,
  };
  let body;
  if (imageFile) {
    body = fs.readFileSync(imageFile);
    headers['Content-Type'] = 'image/png';
  } else if (jsonBody !== undefined) {
    body = JSON.stringify(jsonBody);
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(url, { method, headers, body });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  return { status: response.status, body: parsed ?? text };
}

async function assertApiRejected(apiPort, token, method, apiPath, options, expectedCode, label) {
  const beforeDoc = cloudDocSnapshot();
  const result = await callMockApi(apiPort, token, method, apiPath, options);
  assert.equal(result.status, 400, `${label}：预期 HTTP 400，实际 ${result.status}（${JSON.stringify(result.body)}）`);
  assert.ok(result.body && result.body.ok === false, `${label}：响应应标记 ok:false`);
  assert.equal(result.body.code, expectedCode, `${label}：预期错误码 ${expectedCode}，实际 ${JSON.stringify(result.body)}`);
  const afterDoc = cloudDocSnapshot();
  assert.equal(afterDoc.rev, beforeDoc.rev, `${label}：被拒绝的请求不应修改账本 rev`);
  assert.deepEqual(afterDoc.data.records, beforeDoc.data.records, `${label}：被拒绝的请求不应增删改任何凭证记录`);
  return result.body;
}

let activeCloud = null;
function cloudDocSnapshot() {
  return JSON.parse(JSON.stringify(activeCloud.db.docs.get('after_one_ledgers/main')));
}

async function main() {
  const cloud = new MockCloud();
  activeCloud = cloud;
  const now = new Date(SERVER_NOW);
  let serverNow = new Date(SERVER_NOW);
  const getServerNow = () => serverNow;
  const setServerNow = (nextDate) => {
    serverNow = new Date(nextDate.getTime());
  };
  const initialData = createInitialData(now, INITIAL_ROUND_ID, WEEK1_START_NIGHT);
  // 明确锁定第 1 周起始夜为周日 2026-12-20（兼容 createInitialData 第三参新旧签名）。
  initialData.rounds[0].startNight = WEEK1_START_NIGHT;
  cloud.db.docs.set('after_one_ledgers/main', {
    _id: 'main',
    kind: 'after-one-ledger',
    rev: 1,
    tokenHash: sha256(TOKEN),
    data: initialData,
    evidenceFiles: {},
    pendingDeletes: [],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });

  const api = await startMockApi(cloud, getServerNow);
  const staticServer = await startStatic(fs.readFileSync(DIST, 'utf8'));
  const baseUrl = `http://127.0.0.1:${staticServer.port}/after-one/`;
  const inviteUrl = `${baseUrl}#k=${TOKEN}`;
  let currentToken = TOKEN;
  console.log(`Mock API 127.0.0.1:${api.port} · 页面 ${baseUrl}`);

  const browser = await chromium.launch({
    executablePath: EDGE_PATH,
    headless: true,
    // Windows headless Edge 在截图/Canvas 压缩高负载下偶发 GPU 进程断开；禁用 GPU 走软件光栅化避免 Target closed 抖动。
    args: ['--disable-gpu'],
  });

  try {
    const contextA = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
    });
    const controlA = await attachApiMock(contextA, api.port);
    const pageA = await contextA.newPage();
    watchPage(pageA, '摸鱼-手机');
    await pageA.clock.install({ time: BROWSER_NOW });

    const contextB = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      deviceScaleFactor: 1,
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
    });
    await contextB.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseUrl });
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
      // 周规则文案：本周买单黄框标注「周日~周四 5 夜比分」，夜账标签为「本周 5 夜」且横滑容器可滚。
      await waitText(pageA.locator('[data-testid="hero-verdict"]'), '周日~周四 5 夜比分');
      const mobileRack = pageA.locator('ul[aria-label="近七夜小票"]');
      assert.ok((await mobileRack.count()) === 1, '夜账小票横滑容器必须保留 aria-label="近七夜小票"');
      await assertNoHorizontalOverflow(pageA, '空账首页');
      await pageA.evaluate(() => window.scrollTo(0, 0));
      await shot(pageA, '03-mobile-hero-empty.png');
      assert.equal(await pageA.evaluate(() => document.documentElement.lang), 'zh-CN');
    });

    await step('摸鱼在手机交第一张凭证：空提交/未来时间有提示，01:26 过点 +1 入账', async () => {
      await openEvidence(pageA, '[data-testid="hero-evidence-mobile"]');
      const dialog = pageA.locator('dialog[open]');
      assert.equal(await pageA.locator('#evidence-night').inputValue(), CURRENT_NIGHT, '默认应记当前这一夜');
      assert.equal(await pageA.locator('#evidence-night').getAttribute('min'), WEEK1_START_NIGHT, '可选最早夜应为本周日 12-20');
      assert.equal(await pageA.locator('#evidence-night').getAttribute('max'), CURRENT_NIGHT, '可选最晚夜应夹到当前夜 12-23');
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
        async () => (await pageA.locator('[data-testid="hero-evidence-mobile"]').innerText()).includes('改我的时间'),
        '摸鱼首屏主按钮变为改我的时间',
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
      await openEvidence(pageA, '[data-testid="hero-evidence-mobile"]');
      await submitEvidence(pageA, { date: '2026-12-20', clock: '01:00', file: images[3] });
      await waitScore(pageA, 'moyu', '1');
      await waitScore(pageA, 'owen', '2');
      await waitPayer(pageA, 'Owen');
      const ticket = pageA.locator('[data-testid="night-ticket-2026-12-20"]');
      await openTab(pageA, 'ledger');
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

    await step('周规则边界：周六 12-19 夜不属于比拼夜，服务端与前端抽屉双重拦截', async () => {
      // 直接对服务端打接口：周六夜 2026-12-19 必须被 NON_COMPETING_NIGHT 拒绝且不写库。
      const evidenceRes = await assertApiRejected(
        api.port,
        currentToken,
        'POST',
        '/api/evidence',
        {
          imageFile: images[1],
          query: { playerId: 'owen', nightDate: '2026-12-19', clock: '00:30', roundId: INITIAL_ROUND_ID },
        },
        'NON_COMPETING_NIGHT',
        '周六夜交凭证',
      );
      assert.ok(String(evidenceRes.error).includes('周日') || String(evidenceRes.error).includes('周五'), '拒绝文案应说明比拼夜范围');

      const timeRes = await assertApiRejected(
        api.port,
        currentToken,
        'POST',
        '/api/update-time',
        {
          jsonBody: { playerId: 'moyu', nightDate: '2026-12-19', clock: '01:40', baseRev: cloudDocSnapshot().rev },
        },
        'NON_COMPETING_NIGHT',
        '周六夜改时间',
      );
      assert.ok(timeRes.error.length > 0);

      // UI 层：日期框填 2026-12-19 不会切到非比拼夜，显示范围提示且提交按钮不可用。
      await openEvidence(pageB, '[data-testid="ledger-evidence-cta"]');
      const dialog = pageB.locator('dialog[open]').filter({ has: pageB.locator('#evidence-file') });
      assert.equal(await pageB.locator('#evidence-night').getAttribute('min'), '2026-12-20');
      assert.equal(await pageB.locator('#evidence-night').getAttribute('max'), '2026-12-23');
      await pageB.locator('#evidence-night').fill('2026-12-19');
      await waitText(dialog, '不在本周可记的范围内');
      assert.notEqual(await pageB.locator('#evidence-night').inputValue(), '2026-12-19', '抽屉不接受周六夜切换');
      assert.equal(await dialog.locator('[data-testid="evidence-submit"]').isEnabled(), true, '仍停在原合法夜 12-23，可正常编辑');
      // 关闭抽屉（尚未填时间/选图，不算草稿）。
      await dialog.getByRole('button', { name: '关闭交凭证弹层' }).click();
      await dialog.waitFor({ state: 'hidden' });
      await waitScore(pageB, 'moyu', '2');
      await waitScore(pageB, 'owen', '2');
    });

    await step('撤回自己的一张凭证（小票重交入口）：只移除 Owen 12-21 本人记录，比分重算为 2:1 摸鱼请', async () => {
      // 当前比分 2:2（平局摸鱼请）：摸鱼 12-20 01:01、12-23 01:26 两次过点；Owen 12-22 01:10、12-21 02:05 两次过点；Owen 12-23 00:48 准点。
      await pageB.locator('[data-testid="night-ticket-2026-12-21"]').click();
      const detail = pageB.locator('dialog[open]').filter({ hasText: '12月21日 · 周一这一夜' });
      await detail.waitFor({ state: 'visible' });
      assert.equal(await detail.getByRole('button', { name: '重交 / 改时间' }).count(), 1, '开放期本人已交凭证显示重交入口');
      await detail.getByRole('button', { name: '重交 / 改时间' }).click();
      const editDialog = pageB.locator('dialog[open]').filter({ has: pageB.locator('#evidence-file') });
      await editDialog.locator('[data-testid="evidence-submit"]').waitFor({ state: 'visible' });
      assert.equal(await pageB.locator('#evidence-night').inputValue(), '2026-12-21', '从 12-21 小票进入时锁定这一夜');
      assert.equal(await pageB.locator('#evidence-night').isDisabled(), true);
      assert.equal(await editDialog.locator('input[type="time"]').inputValue(), '02:05');
      await editDialog.getByRole('button', { name: /撤回这张凭证/ }).click();
      const confirmBox = pageB.getByRole('alertdialog').filter({ hasText: '撤回这张凭证？' });
      await confirmBox.waitFor({ state: 'visible' });
      assert.equal(await pageB.locator('dialog[open]').count(), 1, '抽屉内确认使用内联确认层，不叠第二个 dialog');
      await confirmBox.getByRole('button', { name: '确认撤回', exact: true }).click();
      await editDialog.waitFor({ state: 'hidden', timeout: 10_000 });
      await waitToast(pageB, '已撤回 Owen 在 12.21 这一夜的凭证');

      // 比分重算：Owen 过点从 2 掉到 1，摸鱼保持 2；12-21 Owen 待交、摸鱼仍未交（此前 12-21 只有 Owen 交了）。
      await waitScore(pageB, 'moyu', '2');
      await waitScore(pageB, 'owen', '1');
      await waitPayer(pageB, '摸鱼');
      await waitText(pageB.locator('[data-testid="bill-slip"]'), '摸鱼比 Owen 多熬了 1 晚');
      const revokedTicket = pageB.locator('[data-testid="night-ticket-2026-12-21"]');
      await waitText(revokedTicket, '去补凭证');
      // 对方（摸鱼）的凭证一张没少：云端摸鱼仍是 3 张（12-20、12-23 两张？实际 12-23、12-20 共 2 张），Owen 剩 2 张（12-22、12-23）。
      const afterDoc = cloudDocSnapshot();
      const activeRecords = afterDoc.data.records.filter((r) => r.roundId === INITIAL_ROUND_ID);
      assert.equal(activeRecords.filter((r) => r.playerId === 'moyu').length, 2, '摸鱼的 2 张凭证（12-23、12-20）不受撤回影响');
      assert.equal(activeRecords.filter((r) => r.playerId === 'owen').length, 2, 'Owen 撤回 12-21 后剩 12-22、12-23 两张');
      assert.ok(!activeRecords.some((r) => r.playerId === 'owen' && r.nightDate === '2026-12-21'));

      // 同步到摸鱼手机。
      await waitScore(pageA, 'owen', '1');
      await waitScore(pageA, 'moyu', '2');
      await waitPayer(pageA, '摸鱼');
      await settleUi(pageB);
    });

    await step('桌面账本管理：周规则说明取代手动开新局、换座、复制邀请函；规则页周规则三则与手机折叠', async () => {
      await pageB.evaluate(() => window.scrollTo(0, 0));
      await pageB.locator('[data-testid="open-settings"]').click();
      const settings = pageB.locator('dialog[open]').filter({ hasText: '2 号桌的抽屉' });
      await settings.waitFor({ state: 'visible' });
      await waitText(settings, '第 01 周');
      const rhythm = settings.locator('section[aria-label="本周节奏说明"]');
      await rhythm.waitFor({ state: 'visible' });
      await waitText(rhythm, '本周比拼：周日 ~ 周四');
      await waitText(rhythm, '周五 18:00 封账');
      await waitText(rhythm, '每周日 18:00 自动开启新一周');
      assert.equal(await settings.getByRole('button', { name: '开新一局', exact: true }).count(), 0, '不再提供手动开新一局按钮');
      assert.equal(await settings.getByText('开新一局', { exact: true }).count(), 0, '设置抽屉内不出现「开新一局」字样');

      // 手动开新局接口本身固定返回 400 AUTO_WEEKLY，绝不改库。
      await assertApiRejected(
        api.port,
        currentToken,
        'POST',
        '/api/round/new',
        { jsonBody: { baseRev: cloudDocSnapshot().rev } },
        'AUTO_WEEKLY',
        '手动开新局接口',
      );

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

      // 复制当前邀请函：Clipboard 权限已授予，状态提示应变为已复制。
      await settings.getByRole('button', { name: /复制当前邀请函|已复制/ }).click();
      await waitUntil(
        async () => {
          const text = await settings.innerText();
          return text.includes('当前邀请函已复制') || text.includes('已复制');
        },
        '复制邀请函反馈',
      );

      await settings.getByRole('button', { name: '关闭账本管理' }).click();
      await settings.waitFor({ state: 'hidden' });

      // 桌面规则区检查三条新周规则文案；再用窄视口验证手机折叠按钮的展开/收起与 aria 属性。
      await scrollSection(pageB, '#rules');
      const rulesBody = pageB.locator('#rules-grid-body');
      await rulesBody.waitFor({ state: 'visible' });
      const rulesText = await rulesBody.innerText();
      assert.ok(rulesText.includes('周日至周四') && rulesText.includes('5 个夜比拼'), '规则 01 写明周日至周四 5 夜比拼');
      assert.ok(rulesText.includes('01:00') && rulesText.includes('01:01') && rulesText.includes('过点 +1'), '规则 02 保留 01:00/01:01 对照');
      assert.ok(rulesText.includes('周五') && rulesText.includes('周六') && rulesText.includes('周日'), '规则 03 写明周五六不比拼与周日开新周');
      await waitText(pageB.locator('#rules'), '遗漏仍可补交');
      await assertNoHorizontalOverflow(pageB, '桌面规则区');

      await pageB.setViewportSize({ width: 390, height: 844 });
      await pageB.waitForTimeout(150);
      await scrollSection(pageB, '#rules');
      const toggle = pageB.locator('#rules button[aria-controls="rules-grid-body"]');
      await toggle.waitFor({ state: 'visible' });
      await waitUntil(async () => (await toggle.getAttribute('aria-expanded')) === 'false', '手机规则默认收起');
      assert.ok((await toggle.innerText()).includes('展开桌规三则'));
      assert.equal(await pageB.locator('#rules-grid-body').count(), 0);
      await toggle.click();
      await waitUntil(async () => (await toggle.getAttribute('aria-expanded')) === 'true', '点击后展开规则');
      assert.ok((await toggle.innerText()).includes('收起桌规全文'));
      await pageB.locator('#rules-grid-body').waitFor({ state: 'visible' });
      await toggle.click();
      await waitUntil(async () => (await toggle.getAttribute('aria-expanded')) === 'false', '再次点击收起规则');
      await pageB.setViewportSize({ width: 1440, height: 1000 });
      await pageB.waitForTimeout(150);
    });

    await step('周五 18:00 后自动封账（18:00 整算按时）：UI 按钮禁用/只读，服务端 WEEKEND_CLOSED 拒交与拒改，本周比分定格', async () => {
      // 当前第 1 周状态：moyu 2 次（12-23、12-20），owen 1 次（12-22）→ 2:1 摸鱼请，3 夜有凭证（12-20 仅摸鱼，12-23 双人齐）。
      // 先验证周五 18:00:00 整仍算按时（服务端 getWeekInfo 判定 open，未封账），再把时钟拨到周五 18:01 触发封账（WEEKEND_CLOSED）。
      setServerNow(new Date(FRIDAY_CLOSE_ISO)); // 服务端北京 12-25 18:00:00 整
      const probeAtClose = await callMockApi(api.port, currentToken, 'GET', '/api/state');
      assert.equal(probeAtClose.status, 200, '18:00 整读取账本正常');
      // 18:00:01 起封账（用 18:01 浏览器与服务端时间同步）
      await syncClocks(
        [pageA, pageB],
        setServerNow,
        new Date('2026-12-25T10:01:00.000Z'),
        new Date('2026-12-25T10:01:00.000Z'),
        api.port,
        currentToken,
      );

      // 服务端边界：18:00 之后已有记录不能重交（遗漏比拼夜的正向补交由 tests/round3-backfill-e2e.mjs 覆盖），改时间也返回 WEEKEND_CLOSED。
      const rejectedResubmit = await assertApiRejected(
        api.port,
        currentToken,
        'POST',
        '/api/evidence',
        {
          imageFile: images[0],
          query: { playerId: 'moyu', nightDate: '2026-12-23', clock: '23:30', roundId: INITIAL_ROUND_ID },
        },
        'WEEKEND_CLOSED',
        '封账后重交已有夜',
      );
      assert.ok(
        String(rejectedResubmit.error).includes('补交') && String(rejectedResubmit.error).includes('已有记录'),
        '拒绝文案应说明周末可补交遗漏但已有记录只读',
      );
      await assertApiRejected(
        api.port,
        currentToken,
        'POST',
        '/api/update-time',
        {
          jsonBody: { playerId: 'owen', nightDate: '2026-12-22', clock: '03:00', baseRev: cloudDocSnapshot().rev },
        },
        'WEEKEND_CLOSED',
        '封账后改周二夜时间',
      );

      // 桌面首屏：封账后已有记录只读，但本人还有 3 个遗漏比拼夜可补交（周日/周一/周四）；比分仍是定格的 2:1 摸鱼请。
      await pageB.evaluate(() => window.scrollTo(0, 0));
      const heroCtaB = pageB.locator('[data-testid="hero-evidence-cta"]');
      await waitText(heroCtaB, '补交遗漏（3 夜）');
      assert.equal(await heroCtaB.isEnabled(), true, '封账后仍有遗漏比拼夜，桌面主 CTA 应可补交');
      assert.equal(await pageB.locator('[data-testid="ledger-evidence-cta"]').count(), 0, '封账后夜账区交凭证按钮不再出现');
      await waitText(pageB.locator('[data-testid="ledger-week-tag"]'), '本周已封账');
      await waitScore(pageB, 'moyu', '2');
      await waitScore(pageB, 'owen', '1');
      await waitPayer(pageB, '摸鱼');

      // 手机首屏：主按钮显示「补交遗漏（3 夜）」，点它打开锁定遗漏夜的补交表单（不是禁用的普通交凭证表单）。
      const mobileHeroBtn = pageA.locator('[data-testid="hero-evidence-mobile"]');
      await waitUntil(
        async () => (await mobileHeroBtn.innerText()).includes('补交遗漏（3 夜）'),
        '封账后手机首屏主按钮变为补交遗漏',
      );
      await pageB.setViewportSize({ width: 390, height: 844 });
      await pageB.evaluate(() => window.scrollTo(0, 0));
      // 桌面阶段曾用锚点看过规则；窄屏恢复分类模式时先切回「小票」看首屏主按钮。
      await openTab(pageB, 'receipt');
      const mobileHeroBtnB = pageB.locator('[data-testid="hero-evidence-mobile"]');
      await mobileHeroBtnB.waitFor({ state: 'visible' });
      await waitText(mobileHeroBtnB, '补交遗漏（3 夜）');
      await mobileHeroBtnB.click();
      const backfillDialogB = pageB.locator('dialog[open]').filter({ has: pageB.locator('#evidence-file') });
      await backfillDialogB.locator('[data-testid="evidence-submit"]').waitFor({ state: 'visible' });
      assert.equal(await pageB.locator('#evidence-night').inputValue(), '2026-12-24', 'Owen 的周末补交入口应锁定最新遗漏比拼夜 12-24');
      assert.equal(await pageB.locator('#evidence-night').isDisabled(), true, '周末补交表单应锁定遗漏夜，避免改成已有记录的夜');
      await pageB.waitForTimeout(200);
      await shot(pageB, '16-mobile-weekend-closed-backfill.png');
      await backfillDialogB.getByRole('button', { name: '关闭交凭证弹层' }).click();
      await backfillDialogB.waitFor({ state: 'hidden' });
      assert.equal(await pageB.locator('[data-testid="hero-evidence-mobile"]').innerText().then((t) => t.includes('补交遗漏（3 夜）')), true, '封账期手机首屏主按钮文案仍为补交遗漏');
      assert.equal(await pageB.locator('[data-testid="ledger-evidence-cta"]').count(), 0, '封账期夜账头部不渲染可点的交凭证按钮');

      // 手机夜卡点开的详情在封账期也不提供改时间按钮，且标注本周已封账只读。
      await scrollSection(pageB, '#ledger');
      await pageB.locator('[data-testid="night-ticket-2026-12-23"]').click();
      const closedDetail = pageB.locator('dialog[open]').filter({ has: pageB.locator('[data-testid="detail-card-moyu"]') });
      await closedDetail.waitFor({ state: 'visible' });
      await waitText(closedDetail, '本周已封账');
      assert.equal(await closedDetail.getByRole('button', { name: '重交 / 改时间' }).count(), 0, '封账期夜详情不能重交');
      await closedDetail.getByRole('button', { name: '关闭这一夜详情' }).click();
      await closedDetail.waitFor({ state: 'hidden' });

      await scrollSection(pageB, '#bill');
      await shot(pageB, '16-mobile-weekend-closed-bill.png');
      await pageB.setViewportSize({ width: 1440, height: 1000 });
      await scrollSection(pageB, '#top');
      await shot(pageB, '17-desktop-weekend-closed.png');
      await assertNoHorizontalOverflow(pageB, '周末封账桌面');
      await assertNoHorizontalOverflow(pageA, '周末封账手机');
    });

    await step('下周日 18:00 自动开启第 02 周：双端比分归零「还没开张」，第 01 周自动封账留档只读', async () => {
      // 周五晚、周六晚以及周日凌晨/白天（18:00 前）都不得提前开新周：先拨到周日 17:59 验证仍是第 01 周封账状态。
      await syncClocks(
        [pageA, pageB],
        setServerNow,
        new Date('2026-12-27T09:59:00.000Z'),
        new Date('2026-12-27T09:59:00.000Z'), // 周日 17:59
        api.port,
        currentToken,
      );
      await waitPayer(pageB, '摸鱼');
      // 封账期主 CTA 现在是“补交遗漏”而不是禁用；以黄条仍显示第 01 周已封账为准。
      await waitText(pageB.locator('[data-testid="hero-evidence-cta"]'), '补交遗漏（3 夜）');
      assert.ok((await pageB.locator('[data-testid="week-status-banner"]').innerText()).includes('第 01 周已封账'), '周日 18:00 前仍处封账期');

      // 拨到下周日 2026-12-27 18:00 整（浏览器 18:05，避免边界秒差），服务端 GET /api/state 惰性封账旧周并创建第 02 周。
      const afterRollover = await syncClocks(
        [pageA, pageB],
        setServerNow,
        WEEK2_BROWSER_NOW,
        new Date(NEXT_WEEK_OPEN_ISO),
        api.port,
        currentToken,
      );
      assert.equal(afterRollover.data.activeRoundId !== INITIAL_ROUND_ID, true, '服务端已切换到新周 activeRoundId');
      const newRound = afterRollover.data.rounds.find((r) => r.id === afterRollover.data.activeRoundId);
      assert.equal(newRound.number, 2, '新一周 number 为 2（第 02 周）');
      assert.equal(newRound.startNight, '2026-12-27', '新周起始夜为 2026-12-27 周日');
      assert.equal(newRound.closedAt, null);
      const closedRound = afterRollover.data.rounds.find((r) => r.id === INITIAL_ROUND_ID);
      assert.ok(closedRound && closedRound.closedAt !== null, '第 01 周已自动写入 closedAt 封账时间');

      // 两台浏览器通过轮询（≤4.5s）+ 立即 focus/online 拉取收敛到第 02 周 0:0 未开张。
      for (const page of [pageA, pageB]) {
        await page.evaluate(() => {
          window.dispatchEvent(new Event('focus'));
          window.dispatchEvent(new Event('online'));
        });
        await waitScore(page, 'moyu', '0');
        await waitScore(page, 'owen', '0');
        await waitPayer(page, '还没开张');
        await waitText(page.locator('#bill'), '第 02 周 · 已交 0 夜');
        await waitText(page.locator('[data-testid="bill-slip"]'), '先交第一张凭证');
      }
      await pageB.evaluate(() => window.scrollTo(0, 0));
      const heroCtaB = pageB.locator('[data-testid="hero-evidence-cta"]');
      await waitUntil(async () => await heroCtaB.isEnabled(), '新周开启后桌面主按钮恢复可点');
      await waitText(heroCtaB, '交这一夜的凭证');

      // 新周（第 02 周）可以正常交本周比拼夜的第一张凭证，验证新周账本不是只能看的空壳：
      // 周日晚 18:03 入睡属于当晚（>=18:00），不是过点（准点），但代表第 02 周正式开账（0:0 已开账平局归摸鱼请）。
      // 把服务端拨到 18:06、浏览器拨到 18:05，确保 18:03 对两端都不是未来时间。
      setServerNow(new Date('2026-12-27T10:06:00.000Z')); // 服务端北京 18:06
      await pageB.clock.setSystemTime(WEEK2_BROWSER_NOW); // 浏览器北京 18:05
      await pageB.evaluate(() => window.dispatchEvent(new Event('online')));
      await pageB.waitForTimeout(400);
      await openEvidence(pageB, '[data-testid="hero-evidence-cta"]');
      await submitEvidence(pageB, { date: '2026-12-27', clock: '18:03', file: images[0] });
      await waitToast(pageB, '已入账');
      await waitScore(pageB, 'moyu', '0'); // 18:03 是当晚准点，不过点，但账本已开张（0:0 平局归摸鱼请）
      await waitScore(pageB, 'owen', '0');
      await waitPayer(pageB, '摸鱼');
      await waitText(pageB.locator('#bill'), '第 02 周 · 已交 1 夜');
      await waitText(pageB.locator('#bill'), '过点共 0 次');
      await settleUi(pageB);
      await scrollSection(pageB, '#top');
      await shot(pageB, '18-desktop-week-02-opened.png');

      // 「全部记录」中查看已封账的第 01 周：选项含「已封账」，比分仍 2:1，含只读提示与 12.23 记录，详情不可重交。
      await scrollSection(pageB, '#ledger');
      await pageB.getByRole('button', { name: '全部记录', exact: true }).click();
      const roundSelect = pageB.locator('select[aria-label="选择周次"]');
      await waitUntil(async () => {
        const labels = await roundSelect.locator('option').allInnerTexts();
        return labels.some((text) => text.includes('第 01 周') && text.includes('已封账'));
      }, '下拉框出现第 01 周（已封账）选项');
      const archivedValue = await roundSelect.evaluate((select) => {
        const option = Array.from(select.options).find(
          (item) => item.textContent.includes('第 01 周') && item.textContent.includes('已封账'),
        );
        return option ? option.value : '';
      });
      assert.equal(archivedValue, INITIAL_ROUND_ID, '已封账选项指向第 01 周 roundId');
      await roundSelect.selectOption(archivedValue);
      await waitText(pageB.locator('#ledger'), '这一周已经封账');
      await waitText(pageB.locator('#ledger'), '过点 2 : 1');
      await waitText(pageB.locator('#ledger'), '12.23');
      await waitText(pageB.locator('#ledger'), '12.20');
      const archivedListText = await pageB.locator('#ledger ul[aria-label="全部夜账记录"]').innerText();
      assert.ok(!archivedListText.includes('12.21'), '已撤回的 12-21 不在封账记录列表里');
      await scrollSection(pageB, '#ledger');
      await shot(pageB, '19-desktop-archive-ledger.png');
      await pageB.locator('#ledger').getByRole('button', { name: '看凭证', exact: true }).first().click();
      const archiveDetail = pageB.locator('dialog[open]').filter({ hasText: '这一周已经封账' });
      await archiveDetail.waitFor({ state: 'visible' });
      assert.equal(await archiveDetail.getByRole('button', { name: '重交 / 改时间' }).count(), 0, '封账周不能重交');
      assert.equal(await archiveDetail.getByRole('button', { name: '撤回这张' }).count(), 0, '封账周不能撤回');
      await archiveDetail.getByRole('button', { name: '关闭这一夜详情' }).click();
      await archiveDetail.waitFor({ state: 'hidden' });
    });

    await step('换新邀请函：旧设备的轮询自动退席，用新链接重新入座后第 02 周状态保留', async () => {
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
      currentToken = newInviteUrl.split('#k=')[1].split('&')[0];
      await waitText(settings.locator('[role="status"]'), '旧链接立刻失效');
      await pageB.waitForTimeout(200);
      await shot(pageB, '20-desktop-new-invite.png');

      // 摸鱼手机上的旧 token 在下一次 4.5 秒轮询收到 401，自动回到邀请页并说明原因。
      await pageA.getByRole('heading', { name: /两位常客/ }).waitFor({ state: 'visible', timeout: 10_000 });
      await waitText(pageA.locator('#invite-error, [role="alert"]').first(), '邀请函失效');
      await pageA.locator('#invite-input').fill(newInviteUrl);
      await pageA.getByRole('button', { name: /凭邀请函入座/ }).click();
      // 手机端重新入座后保留上次分类（此前看过对账）；等主界面挂载后切回「小票」再验首屏与新周状态。
      await pageA.locator('[data-testid="hero-verdict"]').waitFor({ state: 'attached', timeout: 10_000 });
      await openTab(pageA, 'receipt');
      await pageA.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible', timeout: 10_000 });
      // 身份是这台设备自己的座位，换邀请函不会丢；上一步 Owen 在新周交了 12-27 18:03 准点记录 → 已开账 0:0 平局归摸鱼请。
      await waitScore(pageA, 'moyu', '0');
      await waitPayer(pageA, '摸鱼');
      await waitText(pageA.locator('#bill'), '第 02 周');
      await settleUi(pageA);
      await scrollSection(pageA, '#top');
      await shot(pageA, '21-mobile-week-02-after-invite-rotate.png');

      await settings.getByRole('button', { name: '关闭账本管理' }).click();
      await settings.waitFor({ state: 'hidden' });
      await waitScore(pageB, 'moyu', '0');
      await waitPayer(pageB, '摸鱼');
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
      assert.equal(await pageA.locator('[data-testid="hero-evidence-mobile"]').count(), 0, '离线时手机首屏不渲染可点的交凭证主按钮');
      assert.equal(await pageA.locator('button', { hasText: '离线看时间记录' }).count(), 1, '离线时首屏提供查看时间记录入口');
      await pageA.waitForTimeout(200);
      await shot(pageA, '22-mobile-offline-cache.png');
      controlA.offline = false;
      await offlineBar.getByRole('button', { name: '重试' }).click();
      await offlineBar.waitFor({ state: 'hidden', timeout: 10_000 });
      await pageA.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
      assert.equal(await pageA.locator('[data-testid="hero-evidence-mobile"]').isEnabled(), true, '重连后交凭证按钮恢复');
    });

    await step('窄屏 320px 兜底：入席页、首页、交凭证与设置底部抽屉都不横向溢出', async () => {
      const contextC = await browser.newContext({
        viewport: { width: 320, height: 720 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
        locale: 'zh-CN',
        timezoneId: 'Asia/Shanghai',
      });
      await attachApiMock(contextC, api.port);
      const pageC = await contextC.newPage();
      watchPage(pageC, '窄屏-320');
      // 服务端时钟此时在第 02 周（12-27 周日 18:06），浏览器时钟同步到同一时刻。
      await pageC.clock.install({ time: WEEK2_BROWSER_NOW });
      await pageC.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await pageC.getByRole('heading', { name: /两位常客/ }).waitFor();
      await assertNoHorizontalOverflow(pageC, '320 入席页');
      await scrollSection(pageC, '#top');
      await shot(pageC, '23-narrow-320-invite.png');

      await pageC.goto('about:blank');
      await pageC.goto(newInviteUrl, { waitUntil: 'domcontentloaded' });
      await pageC.locator('[data-testid="seat-owen"]').click();
      await pageC.locator('[data-testid="hero-verdict"]').waitFor({ state: 'visible' });
      await assertNoHorizontalOverflow(pageC, '320 首页');
      await scrollSection(pageC, '#top');
      await shot(pageC, '24-narrow-320-hero.png');
      // 验证 320px 下夜账列表是横向排列的滑动容器（刚开新周卡少时不溢出，卡多时横向滑），并保证页面自身无横向溢出。
      await openTab(pageC, 'ledger');
      const narrowRack = pageC.locator('ul[aria-label="近七夜小票"]');
      await narrowRack.scrollIntoViewIfNeeded();
      const rackMetrics = await narrowRack.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { display: cs.display, overflowX: cs.overflowX, count: el.children.length, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
      });
      assert.equal(rackMetrics.display, 'flex', '夜账列表应为横向 flex 排列');
      assert.ok(['auto', 'scroll'].includes(rackMetrics.overflowX), '夜账列表应允许横向滚动');
      if (rackMetrics.count >= 3) {
        assert.ok(rackMetrics.scrollWidth > rackMetrics.clientWidth, `320px 卡数>=3 时小票夹应可横向滚动：${JSON.stringify(rackMetrics)}`);
      }

      await openTab(pageC, 'receipt');
      await pageC.locator('[data-testid="hero-evidence-mobile"]').click();
      const sheetPanel = pageC.locator('dialog[open] > div').first();
      await sheetPanel.waitFor({ state: 'visible' });
      const sheetOverflow = await sheetPanel.evaluate((el) => el.scrollWidth - el.clientWidth);
      assert.ok(sheetOverflow <= 1, `320 交凭证抽屉出现横向溢出：${sheetOverflow}px`);
      await shot(pageC, '25-narrow-320-evidence.png');
      // 底部吸底提交按钮在 320×720 抽屉未滚动时就在视口内
      const submit320 = pageC.locator('[data-testid="evidence-submit"]');
      await submit320.waitFor({ state: 'visible' });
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
      await shot(pageC, '26-narrow-320-settings.png');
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
