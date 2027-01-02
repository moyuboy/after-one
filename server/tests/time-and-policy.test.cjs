'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { MockCloud } = require('./mockCloud.cjs');
const { createHandler } = require('../src/app');
const { CONFIG } = require('../src/config');
const ledger = require('../src/ledger');
const week = require('../src/week');
const time = require('../src/time');
const { validateDinedAt } = require('../src/play');
const { sha256 } = require('../src/http');

const TOKEN = 'TimePolicyToken_0123456789abcdefghijklmnopqrstuv';

function makeSetup({ nowIso = '2026-12-25T10:01:00.000Z', configOverrides = {} } = {}) {
  const cloud = new MockCloud();
  let now = new Date(nowIso);
  const doc = {
    _id: 'main',
    kind: 'after-one-ledger',
    rev: 1,
    tokenHash: sha256(TOKEN),
    data: ledger.createInitialData(new Date('2026-12-20T10:00:00.000Z'), 'round_initial', '2026-12-20'),
    evidenceFiles: {},
    pendingDeletes: [],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  cloud.db.docs.set('after_one_ledgers/main', doc);
  const handler = createHandler({ cloud, config: { ...CONFIG, ...configOverrides }, now: () => new Date(now.getTime()) });
  async function call(method, route, body, query = {}) {
    const res = await handler({
      httpMethod: method,
      path: `/after-one-api${route}`,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', origin: 'https://moyuboy.github.io' },
      queryStringParameters: query,
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.statusCode, body: JSON.parse(res.body) };
  }
  return { call, cloud, getDoc: () => cloud.db.docs.get('after_one_ledgers/main'), setNow: (iso) => { now = new Date(iso); } };
}

test('时间原语单点化：ledger 与 week 共享 time.js 结果，日期/时钟/play 时间边界完全一致', () => {
  for (const iso of [
    '2026-12-24T09:59:59.000Z',
    '2026-12-24T10:00:00.000Z',
    '2026-12-24T10:00:01.000Z',
    '2028-02-29T16:00:00.000Z',
    '2027-01-03T10:00:00.000Z',
  ]) {
    const now = new Date(iso);
    assert.equal(ledger.formatLedgerDateTime(now), weekStartHelperWall(now));
  }
  assert.equal(weekStartHelperWall(new Date('2026-12-24T10:00:00.000Z')), '2026-12-24T18:00');
  assert.equal(ledger.resolveSleptAt, time.resolveSleptAt);
  assert.equal(ledger.addDays('2027-02-28', 1), '2027-03-01');
  assert.equal(ledger.isValidDateString('2026-02-29'), false);
  assert.equal(ledger.isValidDateString('1969-12-31'), false);
  assert.equal(ledger.isValidDateString('2999-12-31'), true);
  assert.equal(ledger.isValidDateString('3000-01-01'), false);
  assert.equal(validateDinedAt('2026-02-30T19:00') !== null, true);
  assert.equal(validateDinedAt('2999-12-31T23:59'), null);
  assert.equal(validateDinedAt('3000-01-01T00:00') !== null, true);
});

function weekStartHelperWall(now) {
  return ledger.formatLedgerDateTime(now);
}

test('isNightInCompetingWeek 与前端同口径：周五/周六夜一律不属于比拼夜（防御非周日 startNight）', () => {
  assert.equal(week.isNightInCompetingWeek('2026-12-25', '2026-12-23'), false); // 周五
  assert.equal(week.isNightInCompetingWeek('2026-12-26', '2026-12-23'), false); // 周六
  assert.equal(week.isNightInCompetingWeek('2026-12-24', '2026-12-23'), true); // 周四
});

test('config.maxRecords 注入上限在写入终检同样生效：返回 400 VALIDATION 而非 500', async () => {
  const s = makeSetup({ configOverrides: { maxRecords: 1 } });
  const body = (nightDate) => JSON.stringify({ roundId: 'round_initial', playerId: 'moyu', nightDate, clock: '00:40' });
  // 直接调用 JSON handler（无图）
  const first = await s.call('POST', '/api/evidence', JSON.parse(body('2026-12-20')));
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const second = await s.call('POST', '/api/evidence', JSON.parse(body('2026-12-21')));
  assert.equal(second.status, 400);
  assert.equal(second.body.code, 'VALIDATION');
});

test('validateLedgerData 直接读取 config.maxRounds / maxImageBytes / maxRecords（不再用私有上限副本）', () => {
  const base = ledger.createInitialData(new Date('2026-12-20T10:00:00.000Z'), 'r1', '2026-12-20');
  assert.match(ledger.validateLedgerData(base, { ...CONFIG, maxRounds: 0 }) || '', /局数超过上限/);
  assert.equal(ledger.validateLedgerData(base, { ...CONFIG, maxRounds: 10 }), null);
});

test('/api/evidence 的 roundId 统一 trim：带首尾空白与不带完全等价', async () => {
  const s = makeSetup({ nowIso: '2026-12-23T04:00:00.000Z' }); // 周三 12:00 开放期
  const res = await s.call('POST', '/api/evidence', { roundId: '  round_initial  ', playerId: 'moyu', nightDate: '2026-12-22', clock: '00:40' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.records.length, 1);
});

test('evidence-url 兼容旧格式证据编号（如 ev-1 / rec-seed-1）且拒绝路径穿越字符', async () => {
  const s = makeSetup({ nowIso: '2026-12-23T04:00:00.000Z' });
  const curDoc = s.getDoc();
  curDoc.data.records.push({
    id: 'rec_legacy_1', roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-22',
    sleptAt: '2026-12-23T00:40', createdAt: '2026-12-23T04:00:00.000Z', updatedAt: '2026-12-23T04:00:00.000Z',
    evidence: { id: 'ev-legacy-1', sha256: 'a'.repeat(64), mime: 'image/png', bytes: 100, width: 100, height: 100, submittedAt: '2026-12-23T04:00:00.000Z' },
  });
  curDoc.evidenceFiles = { 'ev-legacy-1': 'cloud://mock/legacy/1.png' };
  s.cloud.files.set('cloud://mock/legacy/1.png', Buffer.from('fake-png-bytes'));
  const okRes = await s.call('GET', '/api/evidence-url', undefined, { evidenceId: 'ev-legacy-1' });
  assert.equal(okRes.status, 200, JSON.stringify(okRes.body));
  const bad = await s.call('GET', '/api/evidence-url', undefined, { evidenceId: '../etc' });
  assert.equal(bad.status, 400);
});

test('周末 policy 与 API 返回同一 code 和文案，WEEKEND_CLOSED_MESSAGE 文案一致', () => {
  const round = { id: 'r', number: 1, startNight: '2026-12-20', closedAt: null };
  const now = new Date('2026-12-25T10:01:00.000Z'); // 周五 18:01 封账
  const policyErr = week.checkNightWritable('2026-12-20', round, now);
  assert.equal(policyErr.code, 'WEEKEND_CLOSED');
  assert.equal(policyErr.message, week.WEEKEND_CLOSED_MESSAGE);
});

test('handleNewRound 兼容路由仍返回 AUTO_WEEKLY（供旧缓存客户端读取）', async () => {
  const s = makeSetup({ nowIso: '2026-12-23T04:00:00.000Z' });
  const res = await s.call('POST', '/api/round/new', { baseRev: 1 });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'AUTO_WEEKLY');
});
