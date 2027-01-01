/**
 * 第三轮「周末补交遗漏」浏览器回归（内存 MockCloud，不写真实账本）：
 * 1) 周六早上（weekend_closed）首页直接出现补交入口，补一个无图遗漏夜，按迟交入账并计入比分；
 * 2) 已有本人记录的夜晚仍只读：重交 / 改时间 / 撤回全部被拒，界面没有修改或撤回按钮；
 * 3) 另一位同桌可独立补交有图遗漏夜；无图/有图都只新增本人缺失夜；
 * 4) 夜账里点具体遗漏夜，详情页可带路到对应夜的补交表单；
 * 5) 到周日 18:00 归档后不能再补交，未开账的新周也不能提前交。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchMobileAudit, makeTestScreenshotPng } from './mobile-probe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'tests', 'screenshots', 'round3');
fs.mkdirSync(SHOTS, { recursive: true });
const DOC_KEY = 'after_one_ledgers/main';
const API = 'https://cloud1-d1g9c82fbbbbd6406-1504393417.ap-shanghai.app.tcloudbase.com/after-one-api';
const SATURDAY_MORNING = '2027-01-01T22:39:00.000Z'; // 北京 2027-01-02 周六 06:39，第 01 周周末封账中
const SEED_RECORDS = [
  { id: 'seed-moyu-27', playerId: 'moyu', nightDate: '2026-12-27', sleptClock: '23:50', submittedAt: '2026-12-28T02:00:00.000Z' },
  { id: 'seed-moyu-28', playerId: 'moyu', nightDate: '2026-12-28', sleptClock: '05:20', submittedAt: '2026-12-29T02:00:00.000Z' },
  { id: 'seed-moyu-29', playerId: 'moyu', nightDate: '2026-12-29', sleptClock: '00:50', submittedAt: '2026-12-30T02:00:00.000Z' },
  { id: 'seed-moyu-30', playerId: 'moyu', nightDate: '2026-12-30', sleptClock: '00:50', submittedAt: '2026-12-31T02:00:00.000Z' },
  { id: 'seed-owen-28', playerId: 'owen', nightDate: '2026-12-28', sleptClock: '00:30', submittedAt: '2026-12-29T02:00:00.000Z' },
];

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
  throw new Error(`等待超时：${label}（最后状态：${String(last).slice(0, 240)}）`);
}
async function waitText(locator, fragment, timeout = 12000) {
  await waitUntil(async () => (await locator.first().innerText()).includes(fragment), fragment, timeout);
}
function stored(env) {
  return env.cloud.db.docs.get(DOC_KEY);
}

async function main() {
  const env = await launchMobileAudit({ clockIso: SATURDAY_MORNING, seedRecords: SEED_RECORDS, startNight: '2026-12-27' });
  let first;
  try {
    first = await env.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
    const { page, baseUrl, errors, context } = first;
    await page.goto(baseUrl);
    await page.locator('[data-testid="bottom-tabbar"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });

    await step('周六早上首页出现「补交遗漏（1 夜）」，打开补交抽屉明确告知只新增且会按迟交入账', async () => {
      assert.ok(
        (await page.locator('[data-testid="tabpanel-receipt"]').innerText()).includes('周日 18:00 前补交'),
        '周末提示应说明周日 18:00 前可补交遗漏',
      );
      assert.equal(
        (await page.locator('[data-testid="hero-evidence-mobile"]').innerText()).replace(/\s+/g, ' ').trim(),
        '补交遗漏（1 夜） ▶',
      );
      await page.locator('[data-testid="hero-evidence-mobile"]').click();
      const dialog = page.locator('dialog[open]');
      await dialog.waitFor({ state: 'visible' });
      await dialog.locator('[data-testid="evidence-backfill-notice"]').waitFor({ state: 'visible' });
      const text = await dialog.innerText();
      assert.ok(text.includes('补交遗漏'), '标题应明确为补交');
      assert.ok(text.includes('已有记录不能改'), '应说明已有记录不可修改');
      assert.ok(text.includes('尚未入账'), '应指出当前这一夜尚未入账');
      assert.ok(text.includes('标为「迟交」'), '应提示补交会标迟交');
      assert.equal(await dialog.locator('#evidence-night').inputValue(), '2026-12-31', '默认补最晚一个遗漏夜（周四夜）');
      assert.equal(await dialog.locator('#evidence-night').isDisabled(), true, '补交入口锁定单夜，避免误动已有记录');
      assert.ok((await dialog.locator('[data-testid="evidence-submit"]').innerText()).includes('补交这一夜'));
      await page.screenshot({ path: path.join(SHOTS, '01-backfill-dialog-390.png'), animations: 'disabled' });
    });

    await step('无图补交：只新增周四夜一条，显示迟交、零上传，新记录照常计入本周过点比分', async () => {
      const dialog = page.locator('dialog[open]');
      const before = stored(env);
      const beforeCount = before.data.records.length;
      assert.equal(before.data.records.some((record) => record.playerId === 'moyu' && record.nightDate === '2026-12-31'), false);
      await dialog.locator('[data-testid="time-input-moyu"]').fill('01:10');
      await dialog.locator('[data-testid="evidence-submit"]').click();
      await dialog.waitFor({ state: 'hidden', timeout: 15000 });
      await waitText(page.locator('[data-testid="toast"]'), '迟交');
      const doc = stored(env);
      assert.equal(doc.data.records.length, beforeCount + 1, '只新增一条，不动已有四人记录');
      const record = doc.data.records.find((item) => item.playerId === 'moyu' && item.nightDate === '2026-12-31');
      assert.ok(record, '应写入周四遗漏夜');
      assert.equal(record.sleptAt, '2027-01-01T01:10');
      assert.equal(record.evidence, null);
      assert.equal(record.createdAt, SATURDAY_MORNING);
      assert.equal(record.updatedAt, SATURDAY_MORNING);
      assert.equal(env.cloud.uploadSeq, 0, '无图补交不得上传');
      assert.equal(env.cloud.files.size, SEED_RECORDS.length, '不应多出云文件');
      const beforeById = new Map(before.data.records.map((item) => [item.id, item]));
      for (const item of before.data.records) {
        assert.deepEqual(doc.data.records.find((next) => next.id === item.id), beforeById.get(item.id), '已有记录必须原样保留');
      }
      await waitText(page.locator('[data-testid="hero-evidence-mobile"]'), '查看本周结果');
      const hero = await page.locator('#top').innerText();
      assert.ok(hero.includes('01:10') && hero.includes('迟交'), '首页收官夜应显示补交的 01:10 与迟交标记');
      assert.ok((await page.locator('[data-testid="hero-verdict"]').innerText()).includes('摸鱼 2'), '补交过点 +1 应计入比分（摸鱼从 1 次变 2 次）');
      await page.screenshot({ path: path.join(SHOTS, '02-backfilled-hero-390.png'), animations: 'disabled' });
    });

    await step('已有记录仍只读：界面无重交/撤回，直接请求重交、改时间、撤回也全被拒且 rev 不变', async () => {
      await page.locator('[data-testid="tab-ledger"]').click();
      await page.locator('[data-testid="tabpanel-ledger"]').waitFor({ state: 'visible' });
      await page.locator('[data-testid="night-ticket-2026-12-31"]').click();
      const detail = page.locator('dialog[open]');
      await detail.waitFor({ state: 'visible' });
      const detailText = await detail.innerText();
      assert.ok(detailText.includes('本周已封账') && detailText.includes('已有你的记录') && detailText.includes('不能改、重交或撤回'));
      assert.equal(await detail.getByRole('button', { name: '补交这一夜' }).count(), 0, '已有记录的夜不应出现补交按钮');
      assert.equal(await detail.getByRole('button', { name: /重交|改时间|交这一夜的凭证/ }).count(), 0, '已有记录周末不可编辑');
      assert.equal(await detail.getByRole('button', { name: /撤回/ }).count(), 0, '已有记录周末不可撤回');
      await page.screenshot({ path: path.join(SHOTS, '03-existing-night-readonly-390.png'), animations: 'disabled' });
      await detail.getByRole('button', { name: '关闭这一夜详情' }).click();
      await detail.waitFor({ state: 'hidden' });

      const blocked = await page.evaluate(async ({ api, nightDate }) => {
        const session = JSON.parse(localStorage.getItem('after-one.session.v1'));
        const headers = { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' };
        const stateRes = await fetch(`${api}/api/state`, { headers: { Authorization: headers.Authorization } });
        const state = await stateRes.json();
        const roundId = state.data.activeRoundId;
        const evidence = await fetch(`${api}/api/evidence`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ roundId, playerId: 'moyu', nightDate, clock: '01:20' }),
        });
        const update = await fetch(`${api}/api/update-time`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ playerId: 'moyu', nightDate, clock: '01:20', baseRev: state.rev }),
        });
        const remove = await fetch(`${api}/api/delete`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ playerId: 'moyu', nightDate, baseRev: state.rev }),
        });
        const after = await (await fetch(`${api}/api/state`, { headers: { Authorization: headers.Authorization } })).json();
        return {
          evidence: { status: evidence.status, body: await evidence.json() },
          update: { status: update.status, body: await update.json() },
          remove: { status: remove.status, body: await remove.json() },
          revBefore: state.rev,
          revAfter: after.rev,
        };
      }, { api: API, nightDate: '2026-12-31' });
      assert.equal(blocked.evidence.status, 400);
      assert.equal(blocked.evidence.body.code, 'WEEKEND_CLOSED');
      assert.match(blocked.evidence.body.error, /周末可补交遗漏，但已有记录不能修改/);
      assert.equal(blocked.update.status, 400);
      assert.equal(blocked.update.body.code, 'WEEKEND_CLOSED');
      assert.equal(blocked.remove.status, 400);
      assert.equal(blocked.remove.body.code, 'WEEKEND_CLOSED');
      assert.equal(blocked.revAfter, blocked.revBefore, '被拒请求不得推进版本或改数据');
    });

    await step('Owen 独立补交有图遗漏夜：截图可选流程仍可上传原件，双方记录齐全并保留各自座位', async () => {
      const second = await env.newMobilePage({ width: 390, height: 844, playerId: 'owen' });
      try {
        const otherPage = second.page;
        await otherPage.goto(baseUrl);
        await waitText(otherPage.locator('[data-testid="hero-evidence-mobile"]'), '补交遗漏（4 夜）');
        await otherPage.locator('[data-testid="hero-evidence-mobile"]').click();
        const dialog = otherPage.locator('dialog[open]');
        await dialog.waitFor({ state: 'visible' });
        assert.equal(await dialog.locator('#evidence-night').inputValue(), '2026-12-31');
        await dialog.locator('[data-testid="time-input-owen"]').fill('00:35');
        await dialog.locator('#evidence-file').setInputFiles({
          name: '补交的屏幕使用时间截图.png',
          mimeType: 'image/png',
          buffer: makeTestScreenshotPng(),
        });
        await dialog.locator('img[alt*="选中的屏幕使用时间截图"]').waitFor({ state: 'visible' });
        const uploadSeqBefore = env.cloud.uploadSeq;
        await dialog.locator('[data-testid="evidence-submit"]').click();
        await dialog.waitFor({ state: 'hidden', timeout: 15000 });
        await waitText(otherPage.locator('[data-testid="toast"]'), '迟交');
        const doc = stored(env);
        const record = doc.data.records.find((item) => item.playerId === 'owen' && item.nightDate === '2026-12-31');
        assert.ok(record, 'Owen 应补上自己的周四夜');
        assert.equal(record.sleptAt, '2027-01-01T00:35');
        assert.equal(record.createdAt, SATURDAY_MORNING);
        assert.ok(record.evidence && record.evidence.id.startsWith('ev_'), '有图补交应挂证据元数据');
        assert.equal(record.evidence.submittedAt, SATURDAY_MORNING);
        assert.equal(env.cloud.uploadSeq, uploadSeqBefore + 1);
        assert.equal(Object.keys(doc.evidenceFiles).length, SEED_RECORDS.length + 1);
        assert.deepEqual(doc.pendingDeletes, [], '新增补交不产生旧图待删任务');
        const own = doc.data.records.find((item) => item.playerId === 'moyu' && item.nightDate === '2026-12-31');
        assert.equal(own.sleptAt, '2027-01-01T01:10', 'Owen 补交不得改到摸鱼的同夜记录');
        assert.equal(own.evidence, null);
        await waitText(otherPage.locator('[data-testid="hero-evidence-mobile"]'), '补交遗漏（3 夜）');
        await otherPage.screenshot({ path: path.join(SHOTS, '04-owen-backfilled-390.png'), animations: 'disabled' });
        assert.deepEqual(second.errors, []);
      } finally {
        await second.context.close();
      }
    });

    await step('夜账点具体遗漏夜：Owen 在详情页看到「补交这一夜」，进入对应锁定表单并补交 12-29，其余遗漏保留', async () => {
      const owen = await env.newMobilePage({ width: 390, height: 844, playerId: 'owen' });
      try {
        const otherPage = owen.page;
        await otherPage.goto(baseUrl);
        await otherPage.locator('[data-testid="tab-ledger"]').click();
        const ticket = otherPage.locator('[data-testid="night-ticket-2026-12-29"]');
        await ticket.scrollIntoViewIfNeeded();
        assert.ok((await ticket.innerText()).includes('查看 / 补交'), '缺失夜卡片应提示可补交');
        await ticket.click();
        const detail = otherPage.locator('dialog[open]');
        await detail.waitFor({ state: 'visible' });
        const cta = detail.getByRole('button', { name: '补交这一夜' });
        await cta.waitFor({ state: 'visible' });
        assert.ok((await detail.innerText()).includes('这一夜你还没入账，可以补交'));
        await cta.click();
        const dialog = otherPage.locator('dialog[open]');
        await dialog.waitFor({ state: 'visible' });
        assert.equal(await dialog.locator('#evidence-night').inputValue(), '2026-12-29');
        assert.equal(await dialog.locator('#evidence-night').isDisabled(), true);
        const summary = await dialog.locator('[data-testid="evidence-night-summary"]').innerText();
        assert.ok(summary.includes('12月29日') && summary.includes('周末补交'), `应打开对应遗漏夜的补交表单：${summary}`);
        await dialog.locator('[data-testid="time-input-owen"]').fill('00:45');
        await dialog.locator('[data-testid="evidence-submit"]').click();
        await dialog.waitFor({ state: 'hidden', timeout: 15000 });
        await waitText(otherPage.locator('[data-testid="toast"]'), '已入账');
        const doc = stored(env);
        const added = doc.data.records.find((item) => item.playerId === 'owen' && item.nightDate === '2026-12-29');
        assert.ok(added, '应新增 Owen 的 12-29 补交记录');
        assert.equal(added.sleptAt, '2026-12-30T00:45');
        assert.equal(added.evidence, null);
        assert.equal(added.createdAt, SATURDAY_MORNING);
        assert.equal(doc.data.records.length, SEED_RECORDS.length + 3, '仍只新增缺失夜，不重记已存在的摸鱼 12-29');
        assert.equal(doc.data.records.filter((item) => item.playerId === 'owen' && item.nightDate === '2026-12-29').length, 1, '同夜只能一条');
        await otherPage.locator('[data-testid="tab-receipt"]').click();
        await waitText(otherPage.locator('[data-testid="hero-evidence-mobile"]'), '补交遗漏（2 夜）');
        await otherPage.screenshot({ path: path.join(SHOTS, '05-owen-remaining-two-390.png'), animations: 'disabled' });
        assert.deepEqual(owen.errors, []);
      } finally {
        await owen.context.close();
      }
    });

    await step('周日 18:00:01 自动归档后旧周补交被拒，新周不再显示补交遗漏，正式记录不被改动', async () => {
      const oldRoundId = stored(env).data.activeRoundId;
      env.setNow('2027-01-03T10:00:01.000Z'); // 北京周日 18:00:01，归档第 01 周并开始第 02 周
      const third = await env.newMobilePage({ width: 390, height: 844, playerId: 'owen' });
      try {
        const latePage = third.page;
        await latePage.goto(baseUrl);
        await latePage.locator('[data-testid="bottom-tabbar"]').waitFor({ state: 'visible' });
        const rolled = stored(env).data;
        assert.equal(rolled.rounds.length, 2, '应已自动滚动到第 2 周');
        assert.equal(rolled.activeRoundId === oldRoundId, false);
        const oldRound = rolled.rounds.find((round) => round.id === oldRoundId);
        assert.ok(oldRound && oldRound.closedAt, '旧周应写入 closedAt 归档');
        const beforeRev = stored(env).rev;
        const beforeRecords = JSON.stringify(stored(env).data.records);
        const rejected = await latePage.evaluate(async ({ api, oldRoundId }) => {
          const session = JSON.parse(localStorage.getItem('after-one.session.v1'));
          const headers = { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' };
          const state = await (await fetch(`${api}/api/state`, { headers: { Authorization: headers.Authorization } })).json();
          const oldRes = await fetch(`${api}/api/evidence`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ roundId: oldRoundId, playerId: 'owen', nightDate: '2026-12-27', clock: '00:40' }),
          });
          const oldBody = await oldRes.json();
          const after = await (await fetch(`${api}/api/state`, { headers: { Authorization: headers.Authorization } })).json();
          return {
            old: { status: oldRes.status, code: oldBody.code, message: oldBody.message },
            revBefore: state.rev,
            revAfter: after.rev,
          };
        }, { api: API, oldRoundId });
        assert.equal(rejected.old.status, 409, `旧归档周应拒绝补交：${JSON.stringify(rejected.old)}`);
        assert.equal(rejected.old.code, 'ROUND');
        assert.equal(rejected.revAfter, rejected.revBefore, '归档后的补交不得推进版本');
        assert.equal(JSON.stringify(stored(env).data.records), beforeRecords, '被拒请求不得写记录');
        assert.equal(stored(env).rev, beforeRev);
        const heroText = await latePage.locator('[data-testid="tabpanel-receipt"]').innerText();
        assert.ok(!heroText.includes('补交遗漏'), '归档进入新周后首页不应再出现旧周补交入口');
        await latePage.locator('[data-testid="tab-ledger"]').click();
        await latePage.waitForTimeout(150);
        const ledgerText = await latePage.locator('[data-testid="tabpanel-ledger"]').innerText();
        assert.ok(ledgerText.includes('2027') || ledgerText.includes('01.03') || ledgerText.includes('第 02 周'), '应显示新周状态');
        assert.equal(await latePage.locator('[data-testid="ledger-backfill-cta"]').count(), 0, '新周不应出现旧周补交 CTA');
        await latePage.screenshot({ path: path.join(SHOTS, '06-after-archive-no-backfill-390.png'), animations: 'disabled' });
        assert.deepEqual(third.errors, []);
      } finally {
        await third.context.close();
      }
    });
  } finally {
    await first?.context.close();
    await env.close();
  }

  await step('未开账的新周不能提前补交：首页只带路看开账安排，接口拒绝且不写库', async () => {
    const waiting = await launchMobileAudit({ clockIso: '2027-01-03T02:00:00.000Z', startNight: '2027-01-03' }); // 北京周日 10:00，第 02 周尚未到 18:00 开账
    try {
      const fourth = await waiting.newMobilePage({ width: 390, height: 844, playerId: 'moyu' });
      try {
        const page = fourth.page;
        await page.goto(fourth.baseUrl);
        await page.locator('[data-testid="hero-evidence-mobile"]').waitFor({ state: 'visible' });
        assert.ok((await page.locator('[data-testid="hero-evidence-mobile"]').innerText()).includes('看开账安排'));
        assert.equal((await page.locator('[data-testid="tabpanel-receipt"]').innerText()).includes('补交遗漏'), false);
        const result = await page.evaluate(async (api) => {
          const session = JSON.parse(localStorage.getItem('after-one.session.v1'));
          const headers = { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' };
          const state = await (await fetch(`${api}/api/state`, { headers: { Authorization: headers.Authorization } })).json();
          const res = await fetch(`${api}/api/evidence`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ roundId: state.data.activeRoundId, playerId: 'moyu', nightDate: '2027-01-03', clock: '00:40' }),
          });
          const body = await res.json();
          const after = await (await fetch(`${api}/api/state`, { headers: { Authorization: headers.Authorization } })).json();
          return { status: res.status, code: body.code, revBefore: state.rev, revAfter: after.rev, records: after.data.records.length };
        }, API);
        assert.equal(result.status, 400);
        assert.equal(result.code, 'ROUND_NOT_STARTED');
        assert.equal(result.revAfter, result.revBefore);
        assert.equal(result.records, 0, '未开账周不得写入任何补交记录');
        assert.deepEqual(fourth.errors, []);
      } finally {
        await fourth.context.close();
      }
    } finally {
      await waiting.close();
    }
  });
}

main().catch((error) => {
  console.error('\n周末补交专项失败：', error && error.stack ? error.stack : error);
  process.exit(1);
});
