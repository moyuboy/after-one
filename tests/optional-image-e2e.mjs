/**
 * 可选截图回归（内存 MockCloud，不写真实账本）：
 * 1) 忘记截图只填时间即可入账，不上传云文件；
 * 2) 无图记录可正常查看/改时间，之后还能补图；
 * 3) 双方无图记录仍按入睡时间正常计分。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchMobileAudit, makeTestScreenshotPng } from './mobile-probe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'tests', 'screenshots', 'optional-image');
fs.mkdirSync(SHOTS, { recursive: true });
const DOC_KEY = 'after_one_ledgers/main';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let stepIndex = 0;
async function step(name, fn) {
  stepIndex += 1;
  process.stdout.write(`\n[${String(stepIndex).padStart(2, '0')}] ${name} … `);
  await fn();
  console.log('ok');
}
async function waitUntil(fn, label, timeout = 12000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(100);
  }
  throw new Error(`等待超时：${label}（${String(last).slice(0, 240)}）`);
}
async function waitText(locator, fragment, timeout = 12000) {
  await waitUntil(async () => (await locator.first().innerText()).includes(fragment), fragment, timeout);
}
function stored(env) {
  return env.cloud.db.docs.get(DOC_KEY);
}

async function main() {
  await step('忘记截图只填时间：直接入账、evidence=null、零云上传，首页/详情明确写没留图', async () => {
    const env = await launchMobileAudit({ clockIso: '2026-12-30T03:00:00.000Z', startNight: '2026-12-27' }); // 周三 11:00 北京，当前夜 12-29
    try {
      const { page, baseUrl, errors, context } = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await page.goto(baseUrl);
      await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      const dialog = page.locator('dialog[open]');
      await dialog.waitFor({ state: 'visible' });
      const intro = await dialog.innerText();
      assert.ok(intro.includes('填好时间就能入账 · 截图选填'), `摘要应说明截图可选：${intro.slice(0, 240)}`);
      assert.ok(intro.includes('屏幕使用时间截图（选填）'), '上传区应标明截图选填');
      assert.ok(intro.includes('忘了截图也能记时间'), '应明确忘了截图也能交');
      assert.equal(await dialog.locator('[data-testid="evidence-submit"]').isDisabled(), false, '未选图片也应能提交');

      await dialog.locator('[data-testid="time-input-moyu"]').fill('00:40');
      await dialog.locator('[data-testid="evidence-submit"]').click();
      await dialog.waitFor({ state: 'hidden', timeout: 15000 });
      await waitText(page.locator('[data-testid="toast"]'), '已入账');
      const doc = stored(env);
      const record = doc.data.records[0];
      assert.equal(doc.data.records.length, 1);
      assert.equal(record.playerId, 'moyu');
      assert.equal(record.nightDate, '2026-12-29');
      assert.equal(record.sleptAt, '2026-12-30T00:40');
      assert.equal(record.evidence, null, '没留截图时证据明确为 null');
      assert.equal(record.createdAt, '2026-12-30T03:00:00.000Z');
      assert.equal(record.updatedAt, '2026-12-30T03:00:00.000Z');
      assert.equal(env.cloud.uploadSeq, 0, '只交时间不得上传云文件');
      assert.equal(env.cloud.files.size, 0);
      assert.deepEqual(doc.evidenceFiles, {});
      assert.deepEqual(doc.pendingDeletes, []);
      const heroText = await page.locator('#top').innerText();
      assert.ok(heroText.includes('00:40') && heroText.includes('没留图'), `首页应显示时间与没留图标记：${heroText.slice(0, 420)}`);
      assert.ok((await page.locator('[data-testid="hero-view-screenshots-mobile"]').innerText()).includes('看记录'), '查看入口应称记录而非已交截图');
      await page.screenshot({ path: path.join(SHOTS, '01-text-only-hero-390.png'), animations: 'disabled' });

      await page.locator('[data-testid="hero-view-screenshots-mobile"]').click();
      const detail = page.locator('dialog[open]');
      await detail.locator('[data-testid="detail-no-photo-moyu"]').waitFor({ state: 'visible' });
      const noPhotoText = await detail.locator('[data-testid="detail-no-photo-moyu"]').innerText();
      assert.ok(noPhotoText.includes('没留截图') && noPhotoText.includes('仍按这份时间入账'), `无图占位文案：${noPhotoText}`);
      assert.equal(await detail.locator('[data-testid="detail-card-moyu"] img').count(), 0, '无图记录不应尝试加载不存在的截图');
      assert.ok((await detail.locator('[data-testid="detail-card-moyu"]').innerText()).includes('按时'), '无图记录也应显示按时标记');
      await page.screenshot({ path: path.join(SHOTS, '02-no-photo-detail-390.png'), animations: 'disabled' });
      await detail.getByRole('button', { name: '关闭这一夜详情' }).click();
      await detail.waitFor({ state: 'hidden' });

      // 不选新图改时间：仍是无图记录，createdAt 不变。
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      const edit = page.locator('dialog[open]');
      await edit.waitFor({ state: 'visible' });
      const editText = await edit.innerText();
      assert.ok(editText.includes('已入账，可只改时间'));
      assert.ok(!editText.includes('原截图已保留'), '无图记录不应假装已保留原截图');
      assert.ok(editText.includes('屏幕使用时间截图（选填）') && editText.includes('可不传图，直接保存时间'));
      await waitText(edit.locator('[data-testid="evidence-submit"]'), '保存新时间');
      await edit.locator('[data-testid="time-input-moyu"]').fill('00:45');
      assert.ok((await edit.innerText()).includes('只改时间，保留原记录时间'));
      await edit.locator('[data-testid="evidence-submit"]').click();
      await edit.waitFor({ state: 'hidden', timeout: 10000 });
      await waitText(page.locator('[data-testid="toast"]'), '已改时间');
      let saved = stored(env).data.records[0];
      assert.equal(saved.sleptAt, '2026-12-30T00:45');
      assert.equal(saved.evidence, null);
      assert.equal(saved.createdAt, '2026-12-30T03:00:00.000Z');
      assert.equal(env.cloud.uploadSeq, 0);

      // 之后补图：同一记录挂上证据，createdAt、记录 ID 保留。
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      const attach = page.locator('dialog[open]');
      await attach.waitFor({ state: 'visible' });
      await attach.locator('#evidence-file').setInputFiles({
        name: '后来补的屏幕截图.png',
        mimeType: 'image/png',
        buffer: makeTestScreenshotPng(),
      });
      await attach.locator('img[alt*="选中的屏幕使用时间截图"]').waitFor({ state: 'visible' });
      const attachText = await attach.innerText();
      assert.ok(attachText.includes('新截图已选') && attachText.includes('补上这张截图'));
      await waitText(attach.locator('[data-testid="evidence-submit"]'), '补上截图并保存');
      await attach.locator('[data-testid="evidence-submit"]').click();
      await attach.waitFor({ state: 'hidden', timeout: 15000 });
      await waitText(page.locator('[data-testid="toast"]'), '已重交');
      const docAfter = stored(env);
      saved = docAfter.data.records[0];
      assert.equal(docAfter.data.records.length, 1, '补图不得新增重复记录');
      assert.equal(saved.id, record.id);
      assert.equal(saved.createdAt, '2026-12-30T03:00:00.000Z');
      assert.equal(saved.sleptAt, '2026-12-30T00:45');
      assert.equal(saved.evidence.mime, 'image/jpeg');
      assert.ok(saved.evidence.bytes > 0);
      assert.equal(saved.evidence.submittedAt, '2026-12-30T03:00:00.000Z');
      assert.equal(env.cloud.uploadSeq, 1);
      assert.equal(Object.keys(docAfter.evidenceFiles).length, 1);
      assert.equal(docAfter.pendingDeletes.length, 0, '从无图补图不应产生旧图待删任务');
      await waitUntil(async () => !(await page.locator('#top').innerText()).includes('没留图'), '补图后移除没留图标记');
      await page.locator('[data-testid="hero-view-screenshots-mobile"]').click();
      const detail2 = page.locator('dialog[open]');
      await detail2.locator('[data-testid="detail-card-moyu"] img').waitFor({ state: 'visible', timeout: 10000 });
      assert.equal(await detail2.locator('[data-testid="detail-no-photo-moyu"]').count(), 0, '补图后应展示真实截图而非无图占位');
      assert.deepEqual(errors, []);
      await context.close();
    } finally {
      await env.close();
    }
  });

  await step('双方都忘记截图：两条时间记录照常入账，01:05 过点仍由 Owen 请客，不因无图少算', async () => {
    const env = await launchMobileAudit({ clockIso: '2026-12-30T03:00:00.000Z', startNight: '2026-12-27' });
    try {
      const first = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      await first.page.goto(first.baseUrl);
      await first.page.locator('[data-testid="hero-evidence-mobile"]').click();
      let dialog = first.page.locator('dialog[open]');
      await dialog.locator('[data-testid="time-input-moyu"]').fill('00:45');
      await dialog.locator('[data-testid="evidence-submit"]').click();
      await dialog.waitFor({ state: 'hidden', timeout: 15000 });

      const second = await env.newMobilePage({ width: 390, height: 844, playerId: 'owen' });
      await second.page.goto(second.baseUrl);
      await second.page.locator('[data-testid="hero-evidence-mobile"]').click();
      dialog = second.page.locator('dialog[open]');
      await dialog.locator('[data-testid="time-input-owen"]').fill('01:05');
      await dialog.locator('[data-testid="evidence-submit"]').click();
      await dialog.waitFor({ state: 'hidden', timeout: 15000 });
      await waitText(second.page.locator('[data-testid="hero-verdict"]'), 'Owen请');
      assert.equal((await second.page.locator('[data-testid="score-moyu"]').innerText()).trim(), '0');
      assert.equal((await second.page.locator('[data-testid="score-owen"]').innerText()).trim(), '1');
      const doc = stored(env);
      assert.equal(doc.data.records.length, 2);
      assert.deepEqual(doc.data.records.map((record) => record.evidence), [null, null]);
      assert.deepEqual(doc.evidenceFiles, {});
      assert.equal(env.cloud.uploadSeq, 0);
      const hero = await second.page.locator('#top').innerText();
      assert.ok(hero.includes('Owen') && hero.includes('01:05') && hero.includes('没留图') && hero.includes('过点 +1'), '无图过点仍算 +1 并显示没留图');
      await second.page.screenshot({ path: path.join(SHOTS, '03-both-text-only-390.png'), animations: 'disabled' });
      assert.deepEqual(first.errors, []);
      assert.deepEqual(second.errors, []);
      await first.context.close();
      await second.context.close();
    } finally {
      await env.close();
    }
  });

  console.log(`\n可选截图专项：全部 ${stepIndex} 组通过。`);
}

main().catch((error) => {
  console.error('\n可选截图专项失败：', error && error.stack ? error.stack : error);
  process.exit(1);
});
