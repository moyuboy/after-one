/**
 * 移动端专项测量与截图工具（不访问外网、不写真实云端）。
 * 将浏览器对线上 CloudBase API 的请求在 Playwright 内直接交给 server/src/app.js 处理，
 * 数据落在内存 MockCloud 中，可直接测量任意时间与手机视口。
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { MockCloud } = require(path.join(ROOT, 'server', 'tests', 'mockCloud.cjs'));
const { createHandler } = require(path.join(ROOT, 'server', 'src', 'app.js'));
const { createInitialData } = require(path.join(ROOT, 'server', 'src', 'ledger.js'));
const { sha256 } = require(path.join(ROOT, 'server', 'src', 'http.js'));

export const TOKEN = 'MobileAuditToken_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG';
const API = 'https://cloud1-d1g9c82fbbbbd6406-1504393417.ap-shanghai.app.tcloudbase.com/after-one-api';
export const EDGE_PATH = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

export function makeJpegBytes(size = 36_000, seed = 7) {
  // 生成一张能被 detectImage 接受的结构（测试用足够），但在 UI 预览中也要能被浏览器解码：
  // 因此默认用一张极小的合法内嵌 JPEG 或复制用户提供样本。优先用本地合法样本。
  const sample = path.join(ROOT, '.private', 'user-screenshot-test.jpg');
  if (fs.existsSync(sample)) return fs.readFileSync(sample);
  const b = Buffer.alloc(size, seed);
  b[0] = 0xff; b[1] = 0xd8; b[size - 2] = 0xff; b[size - 1] = 0xd9;
  b.writeUInt16BE(16, 4); b.writeUInt16BE(0xe0, 2);
  b.writeUInt16BE(8, 20); b.writeUInt16BE(0xda, 18);
  return b;
}

export async function launchMobileAudit({ clockIso = '2026-12-24T03:00:00.000Z', seedRecords = [], startNight } = {}) {
  const cloud = new MockCloud();
  let serverNow = new Date(clockIso);
  cloud.db.docs.set('after_one_ledgers/main', {
    _id: 'main',
    kind: 'after-one-ledger',
    rev: 1,
    tokenHash: sha256(TOKEN),
    data: createInitialData(serverNow, 'round_audit_initial', startNight),
    evidenceFiles: {},
    pendingDeletes: [],
    createdAt: serverNow.toISOString(),
    updatedAt: serverNow.toISOString(),
  });
  const handler = createHandler({ cloud, now: () => new Date(serverNow.getTime()) });

  // 预置种子记录走纯 JSON 构造（evidence 元数据合法即可；MockCloud 里放对应原图字节以便详情页查看）
  if (seedRecords.length > 0) {
    const doc = cloud.db.docs.get('after_one_ledgers/main');
    const bytes = makeJpegBytes();
    for (const item of seedRecords) {
      // 用完整 id 的 SHA-256 取前 16 位，避免长 id 共享前缀时生成重复的凭证编号（客户端会拒绝重复 evidence.id）。
      const evidenceId = `ev_${crypto.createHash('sha256').update(item.id).digest('hex').slice(0, 16)}`;
      const fileId = `cloud://mock/seed/${evidenceId}.jpg`;
      cloud.files.set(fileId, bytes);
      doc.evidenceFiles[evidenceId] = fileId;
      doc.data.records.push({
        id: item.id,
        roundId: doc.data.activeRoundId,
        playerId: item.playerId,
        nightDate: item.nightDate,
        sleptAt: `${item.nightDate < item.sleptClock ? item.nightDate : item.nightDate}T${item.sleptClock}`,
        createdAt: item.submittedAt || serverNow.toISOString(),
        updatedAt: item.submittedAt || serverNow.toISOString(),
        evidence: {
          id: evidenceId,
          sha256: 'a'.repeat(64),
          mime: 'image/jpeg',
          bytes: bytes.length,
          width: 942,
          height: 2048,
          submittedAt: item.submittedAt || serverNow.toISOString(),
        },
      });
      // 修正凌晨时间对应的次日凌晨日期
      const rec = doc.data.records[doc.data.records.length - 1];
      if (item.sleptClock < '18:00') {
        const d = new Date(item.nightDate + 'T00:00:00Z');
        d.setUTCDate(d.getUTCDate() + 1);
        rec.sleptAt = `${d.toISOString().slice(0, 10)}T${item.sleptClock}`;
      }
    }
    doc.rev += 1;
  }

  const html = fs.readFileSync(path.join(ROOT, 'dist', 'index.html'), 'utf8');
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith('/mock-file/')) {
      // 临时签名图：直接把 MockCloud 第一张图返回（详情页测试足够；精确匹配由 fileId query 给出）
      const u = new URL(req.url, 'http://127.0.0.1');
      const fileId = u.searchParams.get('fileId');
      const bytes = fileId ? cloud.files.get(fileId) : undefined;
      res.writeHead(bytes ? 200 : 404, { 'Content-Type': 'image/jpeg' });
      res.end(bytes || '');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  cloud.getTempFileURL = async ({ fileList }) => ({
    fileList: fileList.map((entry) => {
      const fileId = typeof entry === 'string' ? entry : entry.fileID;
      return {
        fileID: fileId,
        code: cloud.files.has(fileId) ? 'SUCCESS' : 'MISSING',
        tempFileURL: `http://127.0.0.1:${port}/mock-file/?fileId=${encodeURIComponent(fileId)}`,
      };
    }),
  });

  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const baseUrl = `http://127.0.0.1:${port}/`;

  async function newMobilePage({ width = 390, height = 844, playerId = 'moyu', invite = true } = {}) {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'zh-CN',
    });
    await context.addInitScript(({ token, playerId }) => {
      if (token && playerId) {
        localStorage.setItem('after-one.session.v1', JSON.stringify({ token, playerId, pendingToken: null }));
      }
    }, { token: invite ? TOKEN : null, playerId });
    const errors = [];
    const contextControl = { offline: false };
    await context.route(`${API}/**`, async (route) => {
      if (contextControl.offline) return route.abort('failed');
      const req = route.request();
      const u = new URL(req.url());
      if (req.method() === 'OPTIONS') {
        return route.fulfill({
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': new URL(baseUrl).origin,
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Authorization, Content-Type',
            'Access-Control-Max-Age': '600',
          },
          body: '',
        });
      }
      const postData = req.postDataBuffer();
      const contentType = req.headers()['content-type'] || 'application/json';
      const isImage = contentType.startsWith('image/');
      const result = await handler({
        httpMethod: req.method(),
        path: u.pathname,
        headers: req.headers(),
        queryStringParameters: Object.fromEntries(u.searchParams.entries()),
        body: postData ? (isImage ? postData : postData.toString('utf8')) : undefined,
        isBase64Encoded: false,
      });
      return route.fulfill({
        status: result.statusCode,
        headers: { ...result.headers, 'Access-Control-Allow-Origin': new URL(baseUrl).origin },
        body: result.body || '',
      });
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install({ time: new Date(clockIso) });
    return { page, context, errors, control: contextControl, baseUrl: baseUrl, token: TOKEN };
  }

  return {
    browser, cloud, baseUrl, token: TOKEN, serverNow, newMobilePage,
    /** 推进服务端时钟（仅内存 MockCloud；用于端到端验证封账、跨周等时间相关玩法）。 */
    setNow(next) {
      serverNow = next instanceof Date ? new Date(next.getTime()) : new Date(next);
      return serverNow;
    },
    getNow() {
      return serverNow;
    },
    async close() {
      await browser.close().catch(() => undefined);
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

// CLI 直接运行：输出当前基线的关键指标与截图
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const env = await launchMobileAudit({ clockIso: '2026-12-24T03:00:00.000Z' }); // 北京时间 12-24 11:00
  const outDir = path.join(ROOT, 'tests', '.artifacts', 'mobile-baseline');
  fs.mkdirSync(outDir, { recursive: true });
  try {
    for (const [label, width, height] of [['375x667', 375, 667], ['390x844', 390, 844], ['430x932', 430, 932], ['320x568', 320, 568]]) {
      const { page, context, baseUrl } = await env.newMobilePage({ width, height, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-evidence-cta"]').waitFor({ state: 'visible' });
      await page.waitForTimeout(900);
      const metrics = await page.evaluate(() => {
        const q = (s) => document.querySelector(s);
        const hero = q('section#top');
        const bill = q('section#bill');
        const heroCta = q('[data-testid="hero-evidence-cta"]');
        const topbar = q('header');
        const r = (el) => el ? el.getBoundingClientRect().toJSON() : null;
        return {
          docHeight: document.documentElement.scrollHeight,
          heroBottom: r(hero)?.bottom,
          billTop: r(bill)?.top,
          heroCtaTopInDoc: heroCta ? r(heroCta).top + window.scrollY : null,
          topbarHeight: r(topbar)?.height,
        };
      });
      console.log(label, JSON.stringify(metrics));
      await page.screenshot({ path: path.join(outDir, `home-${label}.png`) });
      await page.locator('[data-testid="hero-evidence-cta"]').click();
      await page.locator('dialog[open] [data-testid="evidence-submit"]').waitFor({ state: 'visible' });
      await page.waitForTimeout(400);
      const sheetMetrics = await page.evaluate(() => {
        const dialog = document.querySelector('dialog[open]');
        const panel = dialog.querySelector('div');
        const time = dialog.querySelector('input[type="time"]');
        const date = dialog.querySelector('input[type="date"]');
        const cta = dialog.querySelector('[data-testid="evidence-submit"]');
        const r = (el) => el.getBoundingClientRect();
        return {
          dialogRect: r(dialog).toJSON(),
          panelRect: r(panel).toJSON(),
          panelScrollHeight: panel.scrollHeight,
          panelClientHeight: panel.clientHeight,
          ctaVisibleInViewport: r(cta).top >= 0 && r(cta).bottom <= window.innerHeight,
          ctaRect: r(cta).toJSON(),
          timeFontSize: getComputedStyle(time).fontSize,
          timeWidth: r(time).width,
          dateFontSize: getComputedStyle(date).fontSize,
          dateHeight: r(date).height,
        };
      });
      console.log(label, 'sheet', JSON.stringify(sheetMetrics));
      await page.screenshot({ path: path.join(outDir, `sheet-${label}.png`) });
      await context.close();
    }
  } finally {
    await env.close();
  }
}
