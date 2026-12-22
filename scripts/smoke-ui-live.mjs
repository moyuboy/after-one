/**
 * 真实线上页面 + 真实云端冒烟（GitHub Pages → CloudBase API → 云存储 → 签名图）。
 * 安全约束：只在本机账本 records 为空时运行（避免覆盖真实记录）；结束会撤回本次测试凭证。
 * 需要：已部署线上页面、.private/access.json、.private/user-screenshot-test.jpg、本机 Edge、playwright-core。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = process.env.AFTERONE_PAGE_URL || 'https://moyuboy.github.io/after-one/';
const API = 'https://cloud1-d1g9c82fbbbbd6406-1504393417.ap-shanghai.app.tcloudbase.com/after-one-api';
const EDGE_PATH = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const access = JSON.parse(fs.readFileSync(path.join(ROOT, '.private', 'access.json'), 'utf8'));
const token = access.token;
const imagePath = path.join(ROOT, '.private', 'user-screenshot-test.jpg');

function beijingNow() {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const pad = (v) => String(v).padStart(2, '0');
  return {
    date: `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`,
    clock: `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`,
    hour: shifted.getUTCHours(),
  };
}

function addDays(dateString, delta) {
  const [y, m, d] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + delta));
  const pad = (v) => String(v).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

async function api(method, route, body, rev) {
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

const start = beijingNow();
const nightDate = start.hour >= 18 ? start.date : addDays(start.date, -1);
const clock = start.clock;

// 先确认线上账本是空的，避免覆盖任何真实记录。
const initial = await api('GET', '/api/state');
if (initial.status !== 200 || !initial.payload?.ok) {
  throw new Error(`无法读取线上账本：HTTP ${initial.status}`);
}
if (initial.payload.data.records.length > 0) {
  throw new Error('真账本里已经有记录，为避免覆盖真实数据，本次线上冒烟不运行。');
}
console.log(`线上页面 ${PAGE}；真实账本为空（rev=${initial.payload.rev}）。测试夜 ${nightDate} @ ${clock}`);

let submittedEvidenceId = null;
let activeRoundId = initial.payload.data.activeRoundId;
const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
let cleanupRecord = null;
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(`console: ${message.text()}`);
  });

  await page.goto(`${PAGE}#k=${token}`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
  await page.locator('[data-testid="seat-moyu"]').waitFor({ state: 'visible', timeout: 30_000 });
  if (page.url().includes('#k=')) throw new Error('邀请 token 没有从地址栏抹掉');
  console.log('✓ 线上页面加载成功，真实 CORS 正常；邀请 token 已从地址栏抹掉');
  await page.locator('[data-testid="seat-moyu"]').click();
  await page.locator('[data-testid="hero-evidence-cta"]').waitFor({ state: 'visible', timeout: 15_000 });
  console.log('✓ 认领座位完成，账本可见');

  await page.locator('[data-testid="hero-evidence-cta"]').click();
  await page.locator('dialog[open] [data-testid="evidence-submit"]').waitFor({ state: 'visible' });
  const dialog = page.locator('dialog[open]');
  const dateValue = await page.locator('#evidence-night').inputValue();
  if (dateValue !== nightDate) throw new Error(`页面默认夜 ${dateValue} 与本机北京时间计算的 ${nightDate} 不一致`);
  await dialog.locator('input[type="time"]').fill(clock);
  await page.locator('#evidence-file').setInputFiles(imagePath);
  await page.waitForFunction(() => document.querySelector('dialog[open]')?.innerText.includes('截图已就绪'), null, { timeout: 15_000 });
  await dialog.locator('[data-testid="evidence-submit"]').click();
  await dialog.waitFor({ state: 'hidden', timeout: 30_000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="toast"]')?.innerText.includes('已入账'), null, { timeout: 10_000 });
  const toast = await page.locator('[data-testid="toast"]').innerText();
  console.log('✓ 真实截图（原图 108KB）已压缩并通过二进制上传：', toast.replace(/\s+/g, ' ').slice(0, 80));

  const after = await api('GET', '/api/state');
  const record = after.payload.data.records.find((r) => r.playerId === 'moyu' && r.nightDate === nightDate);
  if (!record) throw new Error('真实账本里找不到刚提交的记录');
  submittedEvidenceId = record.evidence.id;
  cleanupRecord = { nightDate, playerId: 'moyu' };
  activeRoundId = after.payload.data.activeRoundId;
  console.log(`✓ 真实入账：evidence=${record.evidence.id}，${record.evidence.width}×${record.evidence.height}，${Math.round(record.evidence.bytes / 1024)}KB，rev=${after.payload.rev}`);

  await page.locator('[data-testid="dock-evidence-cta"]').click();
  await page.locator('dialog[open] input[type="file"]').waitFor({ state: 'attached' });
  // 直接从当前小票进入详情看原图：先关闭交凭证抽屉，再点当前夜票根。
  await page.locator('dialog[open]').getByRole('button', { name: '先不合上' }).click();
  await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  const ticket = page.locator(`[data-testid="night-ticket-${nightDate}"]`);
  await ticket.scrollIntoViewIfNeeded();
  await ticket.click();
  const detail = page.locator('dialog[open]').filter({ hasText: '本人确认入睡' });
  await detail.waitFor({ state: 'visible' });
  const img = detail.locator('[data-testid="detail-card-moyu"] img');
  await img.waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForFunction((selector) => {
    const target = document.querySelectorAll(selector);
    const last = target[target.length - 1];
    return last && last.complete && last.naturalWidth > 0;
  }, '[data-testid="detail-card-moyu"] img', { timeout: 15_000 });
  console.log('✓ 线上用邀请函换到真实签名地址，凭证原图在浏览器里加载成功（naturalWidth > 0）');

  await detail.getByRole('button', { name: '撤回这张' }).click();
  const confirmBox = page.locator('dialog[open]').filter({ hasText: '撤回这一夜的凭证？' });
  await confirmBox.waitFor({ state: 'visible' });
  await confirmBox.getByRole('button', { name: '确认撤回', exact: true }).click();
  await detail.waitFor({ state: 'hidden', timeout: 15_000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="toast"]')?.innerText.includes('已撤回'), null, { timeout: 10_000 });
  cleanupRecord = null;
  await page.waitForFunction(() => document.querySelector('[data-testid="score-moyu"]')?.textContent.trim() === '00', null, { timeout: 10_000 });
  console.log('✓ 线上撤回成功，对账单回到 00:00');

  if (errors.length) throw new Error('浏览器出现未预期错误：\n' + errors.join('\n'));
  await context.close();
  console.log('真实线上页面冒烟通过。');
} finally {
  await browser.close().catch(() => undefined);
  if (cleanupRecord) {
    const state = await api('GET', '/api/state').catch(() => null);
    const current = state?.payload?.data?.records?.find((r) => r.playerId === cleanupRecord.playerId && r.nightDate === cleanupRecord.nightDate);
    if (current && state.payload.rev) {
      const cleaned = await api('POST', '/api/delete', { ...cleanupRecord, baseRev: state.payload.rev }).catch(() => null);
      console.log(cleaned?.status === 200 ? '已自动清理失败的线上冒烟记录。' : '警告：线上测试记录可能残留，请运行 node scripts/init-cloud.cjs --force。');
    }
  }
}
