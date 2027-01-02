'use strict';

/**
 * 运维脚本安全回归（纯离线：临时目录 + 内存文档 + 假 request，不读真实 .private、不连真实云）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  normalizeInitFlags,
  validateFlags,
  planInitAction,
  executeInitCloud,
  sha256Hex,
} = require('../../scripts/lib/init-cloud-core.cjs');
const {
  evaluateSmokePreconditions,
  cleanupSmokeRecord,
  getDefaultSmokeImage,
} = require('../../scripts/lib/smoke-common.cjs');
const { detectImage } = require('../src/images');
const { createInitialData, validateLedgerData } = require('../src/ledger');
const { weekStartNightAt, weekdayOfDate } = require('../src/week');

const PAGES_BASE = 'https://moyuboy.github.io/after-one/';
const START_NIGHT = '2026-12-27';

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'after-one-ops-test-'));
  if (t && typeof t.after === 'function') t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  else process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  return dir;
}

function makeFakeDeps(privateDir, initialDoc) {
  let doc = initialDoc ? JSON.parse(JSON.stringify(initialDoc)) : null;
  const calls = { writes: 0, warns: [] };
  return {
    calls,
    getDocRef: () => doc,
    deps: {
      now: () => new Date('2026-12-28T04:00:00.000Z'),
      privateDir,
      pagesBase: PAGES_BASE,
      defaultStartNight: () => START_NIGHT,
      validateStartNight: (v) => v === START_NIGHT || /^\d{4}-\d{2}-\d{2}$/.test(v) && weekdayOfDate(v) === 0,
      ensureCollection: async () => {},
      getDoc: async () => (doc ? JSON.parse(JSON.stringify(doc)) : null),
      writeCloudDoc: async (next) => {
        calls.writes += 1;
        doc = JSON.parse(JSON.stringify(next));
      },
      deleteCloudFiles: async () => {},
      buildInitialData: (now, startNight) => createInitialData(now, 'round_test_new', startNight),
      validateData: (data) => validateLedgerData(data),
      newToken: () => 'BrandNewToken_0123456789abcdefghijklmnopqrstuv',
      newRoundId: () => 'round_fake',
      log: () => {},
      warn: (msg) => calls.warns.push(msg),
    },
  };
}

function existingDocWithToken(token) {
  return {
    kind: 'after-one-ledger',
    rev: 12,
    tokenHash: sha256Hex(token),
    data: createInitialData(new Date('2026-12-28T04:00:00.000Z'), 'round_existing', START_NIGHT),
    evidenceFiles: {},
    pendingDeletes: [],
    createdAt: '2026-12-28T04:00:00.000Z',
    updatedAt: '2026-12-28T04:00:00.000Z',
  };
}

test('init-cloud：单独 --rotate-token 无 --force 时在任何读写前拒绝，零副作用', async (t) => {
  const dir = makeTempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const flags = normalizeInitFlags(['--rotate-token']);
  assert.equal(validateFlags(flags).ok, false);
  let getDocCalled = false;
  const res = await executeInitCloud(flags, {
    now: () => new Date(),
    warn: () => {},
    // 下面依赖若被调用会抛错，证明提前拦截。
    getDoc: async () => { getDocCalled = true; throw new Error('must not run'); },
  });
  assert.equal(res.exitCode, 1);
  assert.equal(res.code, 'ROTATE_REQUIRES_FORCE');
  assert.equal(getDocCalled, false);
  assert.equal(fs.existsSync(dir) ? fs.readdirSync(dir).length : 0, 0);
});

test('init-cloud：已有账本未加 --force 时，绝不覆盖本地不一致的邀请函文件', async (t) => {
  const dir = makeTempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cloudDoc = existingDocWithToken('BrowserRotatedCurrentToken_1234567890abcdefgh');
  fs.writeFileSync(path.join(dir, 'access.json'), JSON.stringify({ token: 'StaleLocalToken_9876543210' }));
  const beforeAccess = fs.readFileSync(path.join(dir, 'access.json'), 'utf8');
  const fake = makeFakeDeps(dir, cloudDoc);
  const res = await executeInitCloud(normalizeInitFlags([], {}), fake.deps);
  assert.equal(res.exitCode, 2);
  assert.equal(res.action, 'noop-mismatch');
  assert.equal(fake.calls.writes, 0, '不得写云端');
  assert.equal(fs.readFileSync(path.join(dir, 'access.json'), 'utf8'), beforeAccess, '不得覆盖本地旧文件');
  assert.equal(fs.existsSync(path.join(dir, 'share-link.txt')), false, '不得新建误导性的分享链接文件');
});

test('init-cloud：本地无 access.json 且云端已有账本时，不凭空生成本地假链接', async (t) => {
  const dir = makeTempDir(t);
  const fake = makeFakeDeps(dir, existingDocWithToken('CurrentToken_Abcdefghijklmnop1234567890abcd'));
  const res = await executeInitCloud(normalizeInitFlags([], {}), fake.deps);
  assert.equal(res.exitCode, 2);
  assert.equal(fs.readdirSync(dir).length, 0, '本地不得新建任何文件');
  assert.equal(fake.calls.writes, 0);
});

test('init-cloud：--force 不轮换时保留云端 tokenHash，不复活本地旧 token', async (t) => {
  const dir = makeTempDir(t);
  const currentBrowserToken = 'LiveBrowserToken_0123456789abcdefghijklmnopqrst';
  const staleLocalToken = 'OldRevokedToken_999999999999999999999999999999';
  const cloudDoc = existingDocWithToken(currentBrowserToken);
  fs.writeFileSync(path.join(dir, 'access.json'), JSON.stringify({ token: staleLocalToken }));
  const fake = makeFakeDeps(dir, cloudDoc);

  const res = await executeInitCloud(normalizeInitFlags(['--force'], {}), fake.deps);
  assert.equal(res.exitCode, 0);
  assert.equal(fake.getDocRef().tokenHash, sha256Hex(currentBrowserToken), '云端必须保留浏览器当前有效的 tokenHash');
  assert.notEqual(fake.getDocRef().tokenHash, sha256Hex(staleLocalToken), '绝不能把本地旧 token 写回云端');
  assert.equal(fake.getDocRef().data.records.length, 0, '显式 --force 确实重建了账本');
  const localAfter = JSON.parse(fs.readFileSync(path.join(dir, 'access.json'), 'utf8'));
  assert.equal(localAfter.token, staleLocalToken, '本地与云端不一致时不覆盖本地文件（也不写误导链接）');
  assert.equal(fs.existsSync(path.join(dir, 'share-link.txt')), false);
});

test('init-cloud：云端读取/连接失败时不触碰本地文件（修复先写本地后失败的顺序 bug）', async (t) => {
  const dir = makeTempDir(t);
  const goodToken = 'KnownLocalToken_11111111111111111111111111111111';
  fs.writeFileSync(path.join(dir, 'access.json'), JSON.stringify({ token: goodToken }));
  const before = fs.readFileSync(path.join(dir, 'access.json'), 'utf8');
  const fake = makeFakeDeps(dir, null);
  fake.deps.getDoc = async () => { throw new Error('network down'); };
  await assert.rejects(executeInitCloud(normalizeInitFlags([], {}), fake.deps), /network down/);
  assert.equal(fs.readFileSync(path.join(dir, 'access.json'), 'utf8'), before);
  assert.equal(fs.existsSync(path.join(dir, 'share-link.txt')), false);
});

test('init-cloud：--force --rotate-token 先云端成功复核，再同步本地新邀请函', async (t) => {
  const dir = makeTempDir(t);
  const fake = makeFakeDeps(dir, existingDocWithToken('OldCloudToken_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'));
  const res = await executeInitCloud(normalizeInitFlags(['--force', '--rotate-token'], {}), fake.deps);
  assert.equal(res.exitCode, 0);
  const cloudHash = fake.getDocRef().tokenHash;
  const localToken = JSON.parse(fs.readFileSync(path.join(dir, 'access.json'), 'utf8')).token;
  assert.equal(cloudHash, sha256Hex(localToken));
  assert.notEqual(cloudHash, sha256Hex('OldCloudToken_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'));
  const link = fs.readFileSync(path.join(dir, 'share-link.txt'), 'utf8').trim();
  assert.equal(link, `${PAGES_BASE}#k=${localToken}`);
  // 云端 hash 不匹配本地时，首次无 --force 本地/云端一致的幂等路径也不写文件
  const planMatch = planInitAction({ existingDoc: fake.getDocRef(), hasLocalToken: true, localToken, force: false, rotateToken: false });
  assert.equal(planMatch.action, 'noop-consistent');
  assert.equal(planMatch.writeLocal, false);
});

test('smoke 前置门槛：非空账本、周末封账、未开账、临近封账全部拒绝写入', () => {
  const baseData = createInitialData(new Date('2026-12-28T04:00:00.000Z'), 'r1', START_NIGHT);
  const nonempty = { ...baseData, records: [{ id: 'x' }] };
  assert.equal(evaluateSmokePreconditions(nonempty, new Date('2026-12-28T04:00:00.000Z')).ok, false);

  const satMorning = new Date('2027-01-01T22:00:00.000Z'); // 北京周六 06:00 weekend_closed
  assert.equal(evaluateSmokePreconditions(baseData, satMorning).ok, false);

  const sunBeforeOpen = new Date('2027-01-03T02:00:00.000Z'); // 周日 10:00 not_started（相对 START_NIGHT 已过期，换用新周）
  const nextWeekData = createInitialData(sunBeforeOpen, 'r2', '2027-01-03');
  assert.equal(evaluateSmokePreconditions(nextWeekData, sunBeforeOpen).ok, false);

  const closeToFriday = new Date('2026-12-25T09:50:00.000Z'); // 周五 17:50，距 18:00 只剩 10 分钟
  assert.equal(evaluateSmokePreconditions(baseData, closeToFriday).ok, false);

  const safeWed = new Date('2026-12-30T03:00:00.000Z'); // 周三 11:00，距周五 18:00 充足
  const good = evaluateSmokePreconditions(baseData, safeWed);
  assert.equal(good.ok, true);
  assert.equal(good.nightDate, '2026-12-29');
  assert.equal(good.clock, '11:00');
});

test('smoke 清理：抗 409 重取最新 rev、不碰他人记录；封账失败提示绝不包含重置命令', async () => {
  let rev = 10;
  const records = [
    { playerId: 'moyu', nightDate: '2026-12-29', id: 'mine' },
    { playerId: 'owen', nightDate: '2026-12-29', id: 'other-player' },
  ];
  let concurrentInjected = false;
  const request = async (method, route, body) => {
    if (method === 'GET') {
      return { status: 200, payload: { ok: true, rev, data: { records: [...records] } } };
    }
    if (method === 'POST') {
      if (!concurrentInjected) {
        concurrentInjected = true;
        rev = 11;
        records.push({ playerId: 'owen', nightDate: '2026-12-30', id: 'concurrent-new' });
        return { status: 409, payload: { ok: false, code: 'CONFLICT', error: '冲突' } };
      }
      if (body.baseRev !== rev) return { status: 409, payload: { ok: false, code: 'CONFLICT', error: '旧 rev' } };
      const idx = records.findIndex((r) => r.playerId === body.playerId && r.nightDate === body.nightDate);
      if (idx >= 0) records.splice(idx, 1);
      rev += 1;
      return { status: 200, payload: { ok: true, rev, data: { records: [...records] } } };
    }
    throw new Error('unexpected');
  };
  const result = await cleanupSmokeRecord(request, { playerId: 'moyu', nightDate: '2026-12-29' });
  assert.equal(result.removed, true);
  assert.deepEqual(records.map((r) => r.id).sort(), ['concurrent-new', 'other-player'], '只移除测试记录，不碰其他玩家的记录');

  const closedRequest = async (method) => method === 'GET'
    ? { status: 200, payload: { ok: true, rev: 12, data: { records: [{ playerId: 'moyu', nightDate: '2026-12-29' }] } } }
    : { status: 400, payload: { ok: false, code: 'WEEKEND_CLOSED', error: '周末已有记录不可撤回' } };
  await assert.rejects(
    cleanupSmokeRecord(closedRequest, { playerId: 'moyu', nightDate: '2026-12-29' }),
    (err) => {
      assert.ok(!err.message.includes('--force'), '清理失败绝不能建议 --force');
      assert.ok(!err.message.includes('init-cloud'), '清理失败绝不能建议 init-cloud');
      assert.ok(err.message.includes('WEEKEND_CLOSED') || err.message.includes('周末'));
      return true;
    }
  );
});

test('smoke 内置 PNG 通过服务端真实图片容器校验', () => {
  const buf = getDefaultSmokeImage();
  assert.ok(detectImage(buf), '默认冒烟 PNG 必须通过 detectImage');
});

test('smoke 脚本源码中不再包含诱导重置失败账本的建议或私有图片硬依赖', () => {
  for (const file of ['smoke-cloud.cjs', 'smoke-ui-live.mjs']) {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', file), 'utf8');
    assert.ok(!src.includes('init-cloud.cjs --force'), `${file} 不得包含 init-cloud.cjs --force 建议`);
    assert.ok(!src.includes('user-screenshot-test.jpg'), `${file} 不应强依赖私有截图样本文件`);
  }
});
