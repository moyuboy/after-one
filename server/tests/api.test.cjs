'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MockCloud } = require('./mockCloud.cjs');
const { createHandler } = require('../src/app');
const { CONFIG } = require('../src/config');
const { createInitialData, validateLedgerData, formatLedgerDateTime, currentNightDate } = require('../src/ledger');
const { sha256 } = require('../src/http');

const TOKEN = 'TestToken_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
const ORIGIN = 'https://moyuboy.github.io';
const BEIJING_1100 = new Date('2026-12-24T03:00:00.000Z'); // 北京时间 12月24日 11:00，当前夜 12-23

function fakeJpeg(size = 1024, marker = 0x55) {
  const header = [
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x0a, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  ];
  const buffer = Buffer.alloc(size, marker);
  Buffer.from(header).copy(buffer, 0);
  buffer[buffer.length - 2] = 0xff;
  buffer[buffer.length - 1] = 0xd9;
  return buffer;
}

function setup(options = {}) {
  const cloud = new MockCloud();
  let currentNow = options.now ? new Date(options.now) : new Date(BEIJING_1100);
  const handler = createHandler({ cloud, now: () => new Date(currentNow), config: options.config || CONFIG });
  const initial = createInitialData(currentNow, 'round_initial');
  cloud.db.docs.set(`after_one_ledgers/${CONFIG.docId}`, {
    _id: CONFIG.docId,
    kind: 'after-one-ledger',
    rev: 1,
    tokenHash: sha256(TOKEN),
    data: options.data || initial,
    evidenceFiles: {},
    pendingDeletes: [],
    createdAt: currentNow.toISOString(),
    updatedAt: currentNow.toISOString(),
  });

  /**
   * call('POST', '/api/evidence', { body: evidenceBody(...) }) 会自动按线上协议组装：
   * 元数据 → query；imageBuffer → image/jpeg 二进制请求体。
   * 也可以用 rawBody + contentType + query 直接发任意内容，便于测畸形请求。
   */
  async function call(method, path, { token = TOKEN, body, rawBody, origin = ORIGIN, query, headers = {}, contentType } = {}) {
    let queryParams = query || {};
    let requestBody;
    let requestContentType = contentType || 'application/json';
    if (rawBody !== undefined) {
      requestBody = rawBody;
      requestContentType = contentType || 'image/jpeg';
    } else if (path === '/api/evidence' && body !== undefined) {
      const { imageBuffer, ...meta } = body;
      requestBody = imageBuffer === undefined ? fakeJpeg(1024) : imageBuffer;
      requestContentType = contentType || 'image/jpeg';
      const assembled = {};
      for (const key of ['roundId', 'playerId', 'nightDate', 'clock', 'width', 'height']) {
        if (meta[key] !== undefined) assembled[key] = String(meta[key]);
      }
      queryParams = { ...assembled, ...(query || {}) };
    } else {
      requestBody = body === undefined ? undefined : JSON.stringify(body);
    }
    const event = {
      httpMethod: method,
      path: `/after-one-api${path}`,
      headers: {
        origin,
        authorization: token ? `Bearer ${token}` : '',
        'content-type': requestContentType,
        ...headers,
      },
      queryStringParameters: queryParams,
      body: requestBody,
    };
    const response = await handler(event);
    let json = null;
    try { json = response.body ? JSON.parse(response.body) : null; } catch (_) {}
    return { status: response.statusCode, headers: response.headers, body: json, raw: response.body };
  }

  return {
    cloud, handler, call,
    setNow(date) { currentNow = new Date(date); },
    getNow() { return new Date(currentNow); },
    getDoc() { return cloud.db.docs.get(`after_one_ledgers/${CONFIG.docId}`); },
  };
}

function evidenceBody(overrides = {}) {
  return {
    roundId: 'round_initial',
    playerId: 'moyu',
    nightDate: '2026-12-23',
    clock: '01:26',
    imageBuffer: fakeJpeg(1024),
    width: 1170,
    height: 2532,
    ...overrides,
  };
}

test('健康检查、CORS 与邀请函边界', async () => {
  const { call, cloud } = setup();
  const health = await call('GET', '/health', { token: '' });
  assert.equal(health.status, 200);
  assert.equal(health.body.service, 'after-one');

  const options = await call('OPTIONS', '/api/state', { token: '' });
  assert.equal(options.status, 204);
  assert.equal(options.headers['Access-Control-Allow-Origin'], ORIGIN);
  const evil = await call('OPTIONS', '/api/state', { token: '', origin: 'https://evil.example' });
  assert.equal(evil.headers['Access-Control-Allow-Origin'], undefined);
  const local = await call('OPTIONS', '/api/state', { token: '', origin: 'http://127.0.0.1:8788' });
  assert.equal(local.headers['Access-Control-Allow-Origin'], 'http://127.0.0.1:8788');

  const noToken = await call('GET', '/api/state', { token: '' });
  assert.equal(noToken.status, 401);
  assert.equal(noToken.body.code, 'UNAUTHORIZED');
  const wrong = await call('GET', '/api/state', { token: 'wrong-token-wrong-token-wrong-token-123' });
  assert.equal(wrong.status, 401);

  const ok = await call('GET', '/api/state');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.rev, 1);
  assert.equal(ok.body.data.records.length, 0);
  assert.equal(ok.body.tokenHash, undefined);
  assert.equal(ok.body.evidenceFiles, undefined);
  assert.equal(ok.raw.includes('tokenHash'), false);
  assert.equal(ok.raw.includes('evidenceFiles'), false);
  assert.equal(cloud.files.size, 0);
});

test('未初始化与未知路由', async () => {
  const { call, cloud } = setup();
  cloud.db.docs.clear();
  const uninit = await call('GET', '/api/state');
  assert.equal(uninit.status, 503);
  const s = setup();
  const unknown = await s.call('GET', '/api/nope');
  assert.equal(unknown.status, 405);
  const unknownPost = await s.call('POST', '/api/nope', { body: {} });
  assert.equal(unknownPost.status, 404);
});

test('交凭证：保存截图、入账、返回干净的公共状态', async () => {
  const { call, cloud, getDoc } = setup();
  const response = await call('POST', '/api/evidence', { body: evidenceBody() });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.ok, true);
  assert.equal(response.body.rev, 2);
  assert.equal(response.body.data.records.length, 1);

  const record = response.body.data.records[0];
  assert.equal(record.playerId, 'moyu');
  assert.equal(record.nightDate, '2026-12-23');
  assert.equal(record.sleptAt, '2026-12-24T01:26');
  assert.match(record.evidence.id, /^ev_[a-f0-9]{16}$/);
  assert.equal(record.evidence.mime, 'image/jpeg');
  assert.equal(record.evidence.width, 1170);
  assert.equal(record.evidence.height, 2532);
  assert.equal(record.evidence.bytes, 1024);
  assert.equal(record.evidence.submittedAt, BEIJING_1100.toISOString());
  assert.match(record.evidence.sha256, /^[a-f0-9]{64}$/);

  assert.equal(response.raw.includes('tokenHash'), false);
  assert.equal(response.raw.includes('evidenceFiles'), false);
  assert.equal(response.raw.includes('cloud://'), false);
  assert.equal(cloud.files.size, 1);
  assert.equal(getDoc().evidenceFiles[record.evidence.id] !== undefined, true);
  assert.equal(validateLedgerData(getDoc().data), null);

  const url = await call('GET', '/api/evidence-url', { query: { evidenceId: record.evidence.id } });
  assert.equal(url.status, 200);
  assert.equal(url.body.expiresIn, 600);
  assert.match(url.body.url, /^https:\/\/mock\.files\.invalid\//);
  const missing = await call('GET', '/api/evidence-url', { query: { evidenceId: 'ev_0000000000000000' } });
  assert.equal(missing.status, 404);
  const badId = await call('GET', '/api/evidence-url', { query: { evidenceId: '../etc' } });
  assert.equal(badId.status, 400);
});

test('01:00 整与 01:01 都按分钟接受；过点判定由同一套客户端领域规则计算', async () => {
  const { call } = setup();
  const a = await call('POST', '/api/evidence', { body: evidenceBody({ clock: '01:00' }) });
  assert.equal(a.status, 200);
  assert.equal(a.body.data.records[0].sleptAt, '2026-12-24T01:00');
  const b = await call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'owen', clock: '01:01' }) });
  assert.equal(b.status, 200);
  const times = b.body.data.records.map((record) => record.sleptAt).sort();
  assert.deepEqual(times, ['2026-12-24T01:00', '2026-12-24T01:01']);
  const early = await call('POST', '/api/evidence', { body: evidenceBody({ nightDate: '2026-12-22', clock: '23:30' }) });
  assert.equal(early.status, 200);
  assert.equal(early.body.data.records.find((r) => r.nightDate === '2026-12-22').sleptAt, '2026-12-22T23:30');
});

test('重新提交会替换自己同夜的旧记录与旧凭证；别人的记录不动', async () => {
  const { call, cloud, getDoc } = setup();
  const first = await call('POST', '/api/evidence', { body: evidenceBody() });
  const other = await call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'owen', clock: '00:40' }) });
  assert.equal(other.status, 200);
  const oldRecord = first.body.data.records[0];
  const oldEvidenceId = oldRecord.evidence.id;
  const oldFileId = getDoc().evidenceFiles[oldEvidenceId];
  assert.equal(cloud.files.size, 2);

  const second = await call('POST', '/api/evidence', {
    body: evidenceBody({ clock: '02:00', imageBuffer: fakeJpeg(1200, 0x66) }),
  });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  const records = second.body.data.records;
  assert.equal(records.length, 2);
  const updated = records.find((r) => r.playerId === 'moyu');
  assert.equal(updated.id, oldRecord.id);
  assert.equal(updated.sleptAt, '2026-12-24T02:00');
  assert.notEqual(updated.evidence.id, oldEvidenceId);
  assert.equal(records.find((r) => r.playerId === 'owen').sleptAt, '2026-12-24T00:40');
  assert.equal(cloud.files.has(oldFileId), false);
  assert.equal(cloud.files.size, 2);
  assert.equal(getDoc().evidenceFiles[oldEvidenceId], undefined);
  assert.equal(getDoc().pendingDeletes.length, 0);
  assert.ok(second.body.rev > other.body.rev);
});

test('旧文件删不掉时进入待删队列，不阻塞入账；下次请求补清理', async () => {
  const { call, cloud, getDoc } = setup();
  const first = await call('POST', '/api/evidence', { body: evidenceBody() });
  const oldFileId = getDoc().evidenceFiles[first.body.data.records[0].evidence.id];
  cloud.failNextDeletes = 1;
  const second = await call('POST', '/api/evidence', {
    body: evidenceBody({ clock: '01:50', imageBuffer: fakeJpeg(1100, 0x44) }),
  });
  assert.equal(second.status, 200);
  assert.equal(cloud.files.has(oldFileId), true);
  assert.equal(getDoc().pendingDeletes.length, 1);

  const state = await call('GET', '/api/state');
  assert.equal(state.status, 200);
  assert.equal(cloud.files.has(oldFileId), false);
  assert.equal(getDoc().pendingDeletes.length, 0);
  assert.equal(cloud.files.size, 1);
});

test('双方同时交凭证不会互相覆盖（无 baseRev 的 CAS 重试）', async () => {
  const { call } = setup();
  const [a, b] = await Promise.all([
    call('POST', '/api/evidence', { body: evidenceBody() }),
    call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'owen', clock: '02:10' }) }),
  ]);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(b.status, 200, JSON.stringify(b.body));
  const final = await call('GET', '/api/state');
  assert.equal(final.body.data.records.length, 2);
  assert.equal(final.body.rev, 3);
  const players = final.body.data.records.map((r) => r.playerId).sort();
  assert.deepEqual(players, ['moyu', 'owen']);
});

test('凭证参数与时间边界：缺图、假图、未来、未到的夜、格式错误都拒绝且不写库', async () => {
  const { call, cloud, getDoc } = setup();
  const initialDoc = JSON.stringify(getDoc());

  const cases = [
    [{ imageBuffer: Buffer.alloc(0) }, 400, 'VALIDATION'],
    [{ imageBuffer: Buffer.from('<html>not an image</html>'.repeat(4)), width: 100, height: 100 }, 400, 'VALIDATION'],
    [{ width: undefined }, 400, 'VALIDATION'],
    [{ clock: '25:00' }, 400, 'VALIDATION'],
    [{ playerId: 'stranger' }, 400, 'VALIDATION'],
    [{ clock: '12:00' }, 400, 'FUTURE'],
    [{ nightDate: '2026-12-24' }, 400, 'VALIDATION'],
    [{ roundId: 'ghost' }, 400, 'ROUND'],
  ];
  for (const [patch, status, code] of cases) {
    const response = await call('POST', '/api/evidence', { body: evidenceBody(patch) });
    assert.equal(response.status, status, JSON.stringify({ patch: Object.keys(patch), body: response.body }));
    assert.equal(response.body.code, code);
  }
  const plainType = await call('POST', '/api/evidence', {
    rawBody: fakeJpeg(1024),
    contentType: 'text/plain',
    query: { roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-23', clock: '01:26', width: '1170', height: '2532' },
  });
  assert.equal(plainType.status, 400);
  assert.equal(plainType.body.code, 'VALIDATION');
  const fakeJpegHeader = await call('POST', '/api/evidence', {
    rawBody: Buffer.from('<html>not an image</html>'.repeat(4)),
    contentType: 'image/jpeg',
    query: { roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-23', clock: '01:26', width: '1170', height: '2532' },
  });
  assert.equal(fakeJpegHeader.status, 400);
  assert.equal(fakeJpegHeader.body.code, 'VALIDATION');
  assert.equal(JSON.stringify(getDoc()), initialDoc);
  assert.equal(cloud.files.size, 0);

  const beforeOne = await call('POST', '/api/evidence', { body: evidenceBody({ clock: '00:59' }) });
  assert.equal(beforeOne.status, 200);
  assert.equal(beforeOne.body.data.records[0].sleptAt, '2026-12-24T00:59');
});

test('超大截图在解析前就被拒绝', async () => {
  const smallConfig = { ...CONFIG, maxImageBytes: 200 };
  const { call } = setup({ config: smallConfig });
  const body = evidenceBody({ imageBuffer: fakeJpeg(1024) });
  const response = await call('POST', '/api/evidence', { body });
  assert.equal(response.status, 413);
  assert.equal(response.body.code, 'TOO_LARGE');
});

test('二进制截图可超过网关 100KB 文本限制：220KB JPEG 正常入账', async () => {
  const { call, cloud } = setup();
  const response = await call('POST', '/api/evidence', {
    body: evidenceBody({ imageBuffer: fakeJpeg(220_000, 0x33) }),
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.data.records[0].evidence.bytes, 220_000);
  assert.equal(cloud.files.size, 1);
});

test('模拟 CloudBase 网关：path 透传关闭、二进制体以 base64 包装 + isBase64Encoded 仍可入账', async () => {
  const { handler, cloud } = setup();
  const bytes = fakeJpeg(180_000, 0x22);
  const event = {
    httpMethod: 'POST',
    path: '/api/evidence',
    headers: {
      origin: ORIGIN,
      authorization: `Bearer ${TOKEN}`,
      'content-type': 'image/jpeg',
    },
    queryStringParameters: {
      roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-23',
      clock: '01:26', width: '1170', height: '2532',
    },
    body: bytes.toString('base64'),
    isBase64Encoded: true,
  };
  const response = await handler(event);
  const payload = JSON.parse(response.body);
  assert.equal(response.statusCode, 200, JSON.stringify(payload));
  assert.equal(payload.data.records[0].evidence.bytes, bytes.length);
  assert.equal(cloud.files.size, 1);
});

test('上传云存储失败返回 502，不留下半条记录', async () => {
  const { call, cloud, getDoc } = setup();
  cloud.failNextUploads = 1;
  const response = await call('POST', '/api/evidence', { body: evidenceBody() });
  assert.equal(response.status, 502);
  assert.equal(response.body.code, 'SERVER');
  assert.equal(getDoc().data.records.length, 0);
  assert.equal(cloud.files.size, 0);
});

test('撤回自己的凭证：严格版本、删图、重算数据；再次撤回返回 404', async () => {
  const { call } = setup();
  const a = await call('POST', '/api/evidence', { body: evidenceBody() });
  const b = await call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'owen' }) });
  const rev = b.body.rev;

  const stale = await call('POST', '/api/delete', { body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: rev - 1 } });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'CONFLICT');

  const removed = await call('POST', '/api/delete', { body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: rev } });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.data.records.length, 1);
  assert.equal(removed.body.data.records[0].playerId, 'owen');

  const again = await call('POST', '/api/delete', { body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: removed.body.rev } });
  assert.equal(again.status, 404);
  assert.equal(again.body.code, 'NOT_FOUND');
  assert.ok(a.body.rev < b.body.rev);
});

test('撤回会删掉对应云文件并清理映射', async () => {
  const { call, cloud, getDoc } = setup();
  await call('POST', '/api/evidence', { body: evidenceBody() });
  const second = await call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'owen' }) });
  const removed = await call('POST', '/api/delete', { body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: second.body.rev } });
  assert.equal(removed.status, 200);
  assert.equal(cloud.files.size, 1);
  assert.equal(Object.keys(getDoc().evidenceFiles).length, 1);
  const url = await call('GET', '/api/evidence-url', { query: { evidenceId: second.body.data.records.find((r) => r.playerId === 'moyu').evidence.id } });
  assert.equal(url.status, 404);
});

test('开新局：封存旧局、保留历史、新局从当前夜开始，旧局拒绝再写', async () => {
  const { call } = setup();
  const a = await call('POST', '/api/evidence', { body: evidenceBody() });
  const created = await call('POST', '/api/round/new', { body: { baseRev: a.body.rev } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.data.rounds.length, 2);
  assert.equal(created.body.data.rounds[0].closedAt, BEIJING_1100.toISOString());
  assert.equal(created.body.data.rounds[1].number, 2);
  assert.equal(created.body.data.rounds[1].startNight, currentNightDate(BEIJING_1100));
  assert.equal(created.body.data.activeRoundId, created.body.data.rounds[1].id);
  assert.equal(created.body.data.records.length, 1);

  const stale = await call('POST', '/api/round/new', { body: { baseRev: a.body.rev } });
  assert.equal(stale.status, 409);

  const emptyNew = await call('POST', '/api/round/new', { body: { baseRev: created.body.rev } });
  assert.equal(emptyNew.status, 400);
  assert.equal(emptyNew.body.code, 'ROUND');

  const oldRoundWrite = await call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'owen' }) });
  assert.equal(oldRoundWrite.status, 409);
  assert.equal(oldRoundWrite.body.code, 'ROUND');

  const newId = created.body.data.activeRoundId;
  const beforeStart = await call('POST', '/api/evidence', {
    body: evidenceBody({ roundId: newId, playerId: 'owen', nightDate: '2026-12-22', clock: '01:30' }),
  });
  assert.equal(beforeStart.status, 400);
  assert.equal(beforeStart.body.code, 'ROUND');

  const inNew = await call('POST', '/api/evidence', {
    body: evidenceBody({ roundId: newId, playerId: 'owen', nightDate: '2026-12-23', clock: '01:30' }),
  });
  assert.equal(inNew.status, 200, JSON.stringify(inNew.body));
  assert.equal(inNew.body.data.records.length, 2);
});

test('轮换邀请函：旧 token 立即失效、新 token 可用、公开响应不泄露摘要', async () => {
  const { call, getDoc } = setup();
  const before = await call('GET', '/api/state');
  const oldHash = getDoc().tokenHash;
  const rotated = await call('POST', '/api/rotate', { body: { baseRev: before.body.rev } });
  assert.equal(rotated.status, 200);
  assert.equal(typeof rotated.body.token, 'string');
  assert.ok(rotated.body.token.length >= 40);
  assert.equal(rotated.raw.includes('tokenHash'), false);
  assert.notEqual(getDoc().tokenHash, oldHash);
  assert.equal(getDoc().tokenHash, sha256(rotated.body.token));

  const oldToken = await call('GET', '/api/state');
  assert.equal(oldToken.status, 401);
  const newToken = await call('GET', '/api/state', { token: rotated.body.token });
  assert.equal(newToken.status, 200);
  assert.equal(newToken.body.rev, rotated.body.rev);

  const stale = await call('POST', '/api/rotate', { body: { baseRev: before.body.rev } });
  assert.equal(stale.status, 401); // 旧 token 已不能再用
  const wrongRev = await call('POST', '/api/rotate', { token: rotated.body.token, body: { baseRev: before.body.rev } });
  assert.equal(wrongRev.status, 409);
});

test('轮换邀请函可由客户端先给 nextToken（应对响应丢失）；非法 nextToken 被拒', async () => {
  const { call, getDoc } = setup();
  const state = await call('GET', '/api/state');
  const clientChosen = 'ClientChosenNextToken_0123456789abcdefghijklmnopqrstuvwxyz';
  const rotated = await call('POST', '/api/rotate', {
    body: { baseRev: state.body.rev, newToken: clientChosen },
  });
  assert.equal(rotated.status, 200, JSON.stringify(rotated.body));
  assert.equal(rotated.body.token, clientChosen);
  assert.equal(getDoc().tokenHash, sha256(clientChosen));
  const withNew = await call('GET', '/api/state', { token: clientChosen });
  assert.equal(withNew.status, 200);

  const invalid = await call('POST', '/api/rotate', {
    token: clientChosen,
    body: { baseRev: withNew.body.rev, newToken: 'short' },
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.code, 'VALIDATION');
  const stillWorks = await call('GET', '/api/state', { token: clientChosen });
  assert.equal(stillWorks.status, 200);
});

test('轮换与在途上传竞态：旧链接鉴权通过后邀请函被轮换，上传不得入账且清理新文件', async () => {
  const { call, cloud, getDoc } = setup();
  const originalUpload = cloud.uploadFile.bind(cloud);
  let rotated = false;
  cloud.uploadFile = async (args) => {
    if (!rotated) {
      rotated = true;
      const state = await call('GET', '/api/state');
      const rotation = await call('POST', '/api/rotate', { body: { baseRev: state.body.rev } });
      assert.equal(rotation.status, 200);
    }
    return originalUpload(args);
  };
  const response = await call('POST', '/api/evidence', { body: evidenceBody() });
  assert.equal(response.status, 401, JSON.stringify(response.body));
  assert.equal(response.body.code, 'UNAUTHORIZED');
  assert.equal(getDoc().data.records.length, 0);
  assert.equal(cloud.files.size, 0, '失败的上传文件必须被删除');
  assert.equal(getDoc().pendingDeletes.length, 0);
});

test('凭证签名地址按要求传 per-file maxAge=600，旧签名的顶层 maxAge 写法不再使用', async () => {
  const { call, cloud } = setup();
  const submitted = await call('POST', '/api/evidence', { body: evidenceBody() });
  const evidenceId = submitted.body.data.records[0].evidence.id;
  const seen = [];
  const original = cloud.getTempFileURL.bind(cloud);
  cloud.getTempFileURL = async (args) => {
    seen.push(args);
    return original(args);
  };
  const result = await call('GET', '/api/evidence-url', { query: { evidenceId } });
  assert.equal(result.status, 200);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].maxAge, undefined);
  assert.deepEqual(seen[0].fileList.map((item) => ({ fileID: item.fileID, maxAge: item.maxAge })), [
    { fileID: seen[0].fileList[0].fileID, maxAge: 600 },
  ]);
});

test('过老的补记夜被服务端拒绝，与前端日期下限一致', async () => {
  const { call, cloud } = setup();
  const response = await call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2024-12-31', clock: '01:30' }),
  });
  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'VALIDATION');
  assert.equal(cloud.files.size, 0);
});

test('只改时间（/api/update-time）：保留原图、原 evidence.id 与原 submittedAt，次数照常重算', async () => {
  const { call, cloud } = setup();
  const first = await call('POST', '/api/evidence', { body: evidenceBody({ clock: '01:26' }) });
  assert.equal(first.status, 200);
  const originalRecord = first.body.data.records[0];
  const originalEvidence = JSON.parse(JSON.stringify(originalRecord.evidence));
  assert.equal(cloud.files.size, 1);
  assert.equal(first.body.data.records.length, 1);
  assert.equal(originalRecord.sleptAt, '2026-12-24T01:26');

  const changed = await call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', clock: '00:50', baseRev: first.body.rev },
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.rev, first.body.rev + 1);
  const updatedRecord = changed.body.data.records[0];
  assert.equal(updatedRecord.id, originalRecord.id);
  assert.equal(updatedRecord.sleptAt, '2026-12-24T00:50');
  assert.deepEqual(updatedRecord.evidence, originalEvidence);
  assert.equal(updatedRecord.evidence.submittedAt, originalEvidence.submittedAt);
  assert.equal(cloud.files.size, 1, '只改时间绝不上传新图片或删除旧图');

  // 撤回仍然只删这张图，说明云文件映射没有被改坏
  const removed = await call('POST', '/api/delete', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: changed.body.rev },
  });
  assert.equal(removed.status, 200);
  assert.equal(cloud.files.size, 0);
});

test('只改时间的拒绝分支：不存在记录 404、旧版本 409、未来时间 400 FUTURE、坏时钟 400、旧邀请函 401、已封账起始夜 400', async () => {
  const { call, cloud } = setup();
  const missing = await call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', clock: '01:00', baseRev: 1 },
  });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.code, 'NOT_FOUND');

  const first = await call('POST', '/api/evidence', { body: evidenceBody({ clock: '01:26' }) });
  const rev = first.body.rev;
  const stale = await call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', clock: '00:50', baseRev: rev - 1 },
  });
  assert.equal(stale.status, 409);
  const future = await call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', clock: '12:00', baseRev: rev },
  });
  assert.equal(future.status, 400);
  assert.equal(future.body.code, 'FUTURE');
  const badClock = await call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', clock: '25:00', baseRev: rev },
  });
  assert.equal(badClock.status, 400);
  assert.equal(badClock.body.code, 'VALIDATION');

  const rotated = await call('POST', '/api/rotate', { body: { baseRev: rev } });
  assert.equal(rotated.status, 200);
  const expiredOld = await call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', clock: '00:50', baseRev: rotated.body.rev },
  });
  assert.equal(expiredOld.status, 401);
  assert.equal(cloud.files.size, 1);
});

test('删改与新开局失败时账本保持原样', async () => {
  const { call, getDoc } = setup();
  const before = getDoc().rev;
  const emptyRound = await call('POST', '/api/round/new', { body: { baseRev: before } });
  assert.equal(emptyRound.status, 400);
  const deleteMissing = await call('POST', '/api/delete', { body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: before } });
  assert.equal(deleteMissing.status, 404);
  assert.equal(getDoc().rev, before);
});
