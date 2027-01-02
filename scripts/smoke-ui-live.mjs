#!/usr/bin/env node
/**
 * 真实 GitHub Pages + 真实云端浏览器冒烟（受限安全版）。
 * 仅在【空账本 + 当前周开放期 + 距周五 18:00 封账 ≥30 分钟】下写入测试记录；
 * 非空账本或非安全窗口只读检查线上页面与鉴权，直接以退出码 0 跳过，绝不写入数据。
 *
 * 注意：即使正常结束会撤回测试记录，文档版本 rev 仍会推进；若中途跨过封账边界导致服务端拒绝撤回，
 * 脚本会明确报错并保留现场（绝不建议运行任何重置命令）。因此它只应作为空账本专用链路检查使用。
 */
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { evaluateSmokePreconditions, cleanupSmokeRecord } = require('./lib/smoke-common.cjs');

const PAGE = process.env.AFTERONE_PAGE_URL || 'https://moyuboy.github.io/after-one/';
const API = process.env.AFTERONE_API || 'https://cloud1-d1g9c82fbbbbd6406-1504393417.ap-shanghai.app.tcloudbase.com/after-one-api';
const EDGE_PATH = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

function loadToken() {
  if (process.env.AFTERONE_TOKEN) return process.env.AFTERONE_TOKEN;
  const accessFile = path.join(ROOT, '.private', 'access.json');
  if (!fs.existsSync(accessFile)) throw new Error('缺少 AFTERONE_TOKEN 环境变量或本机 .private/access.json。');
  return JSON.parse(fs.readFileSync(accessFile, 'utf8')).token;
}

const token = loadToken();
async function api(method, route, body) {
  const response = await fetch(`${API}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let payload = null;
  try { payload = await response.json(); } catch (_) { payload = null; }
  return { status: response.status, payload };
}

const initial = await api('GET', '/api/state');
if (initial.status !== 200 || !initial.payload?.ok) {
  throw new Error(`无法读取线上账本：HTTP ${initial.status}`);
}
const pre = evaluateSmokePreconditions(initial.payload.data, new Date());
if (!pre.ok) {
  console.log(`跳过写入冒烟：${pre.reason}`);
  process.exit(0);
}

// 浏览器测试需要真实 PNG 文件输入；写临时目录而非仓库或私有目录。
const { writeFileSync, mkdtempSync, rmSync } = fs;
const os = await import('node:os');
const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'after-one-smoke-'));
const imagePath = path.join(tmpDir, 'smoke.png');
const { getDefaultSmokeImage } = require('./lib/smoke-common.cjs');
writeFileSync(imagePath, getDefaultSmokeImage());

const { nightDate, clock } = pre;
let uploadAttempted = false;
const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });

async function removeTestRecord() {
  await cleanupSmokeRecord(api, { playerId: 'moyu', nightDate });
}

try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

  await page.goto(`${PAGE}#k=${token}`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
  await page.locator('[data-testid="seat-moyu"]').waitFor({ state: 'visible', timeout: 30_000 });
  if (page.url().includes('#k=')) throw new Error('邀请 token 没有从地址栏抹掉');
  await page.locator('[data-testid="seat-moyu"]').click();
  await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator('[data-testid="hero-evidence-mobile"]').click();
  await page.locator('dialog[open] [data-testid="evidence-submit"]').waitFor({ state: 'visible' });
  const dialog = page.locator('dialog[open]');
  const dateValue = await page.locator('#evidence-night').inputValue();
  if (dateValue !== nightDate) throw new Error(`页面默认夜 ${dateValue} 与预期测试夜 ${nightDate} 不一致`);
  await dialog.locator('input[type="time"]').fill(clock);
  await page.locator('#evidence-file').setInputFiles(imagePath);
  // 预览图就绪（新截图已选）
  await page.waitForFunction(() => document.querySelector('dialog[open]')?.innerText.includes('新截图已选'), null, { timeout: 15_000 });

  // 提交前先把 uploadAttempted 置 true，响应丢失也能在 finally 清理。
  uploadAttempted = true;
  await dialog.locator('[data-testid="evidence-submit"]').click();
  await dialog.waitFor({ state: 'hidden', timeout: 30_000 });
  const record = (await api('GET', '/api/state')).payload.data.records.find((r) => r.playerId === 'moyu' && r.nightDate === nightDate);
  if (!record?.evidence?.id) throw new Error('真实账本里找不到刚提交的测试记录');

  await page.locator(`[data-testid="night-ticket-${nightDate}"]`).click();
  const detail = page.locator('dialog[open]');
  await detail.locator('[data-testid="detail-card-moyu"] img').waitFor({ state: 'visible', timeout: 15_000 });
  await removeTestRecord();
  uploadAttempted = false;
  if (errors.length) throw new Error('浏览器出现未预期错误：\n' + errors.join('\n'));
  await context.close();
  console.log('真实线上浏览器冒烟通过：选图压缩、二进制上传、详情签名图加载与撤回清理均成功。');
} catch (error) {
  if (uploadAttempted) {
    try {
      await removeTestRecord();
    } catch (cleanupError) {
      throw new Error(`${error.message}\n清理失败：${cleanupError.message}`);
    }
  }
  throw error;
} finally {
  await browser.close().catch(() => undefined);
  rmSync(tmpDir, { recursive: true, force: true });
}
