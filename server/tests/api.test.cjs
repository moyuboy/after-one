'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MockCloud } = require('./mockCloud.cjs');
const { createHandler } = require('../src/app');
const { CONFIG } = require('../src/config');
const {
  createInitialData, ensureWeeklyRounds, validateLedgerData, isSubmissionTimely,
} = require('../src/ledger');
const { weekStartNightAt, weekdayOfDate } = require('../src/week');
const { sha256 } = require('../src/http');
const { MAX_PENDING_DELETES, MAX_DELETES_PER_REQUEST } = require('../src/store');
const { detectImage, crc32 } = require('../src/images');
const {
  PLAYERS, STICKER_IDS, GOAL_IDS, DISH_IDS, validateRoundPlay,
} = require('../src/play');

const TOKEN = 'TestToken_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
const ORIGIN = 'https://moyuboy.github.io';
const BEIJING_1100 = new Date('2026-12-24T03:00:00.000Z'); // 北京时间 12月24日 11:00，当前夜 12-23
const SUN_START = '2026-12-20'; // 2026-12-24（周四）所在自然工作周的起始夜（周日）
const FRIDAY_1800 = '2026-12-25T10:00:00.000Z'; // 周五 18:00:00 北京整点，按周规则仍算开放期
const FRIDAY_1801 = '2026-12-25T10:01:00.000Z'; // 周五 18:01 北京，周末封账期
const NEXT_SUNDAY_1805 = '2026-12-27T10:05:00.000Z'; // 下周日 18:05 北京，新一周已开账

function fakeJpeg(size = 1024, marker = 0x55) {
  const header = [
    0xff, 0xd8,
    // APP0 JFIF
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    // SOF0：8 位精度、高 2532、宽 1170、3 个分量
    0xff, 0xc0, 0x00, 0x11, 0x08, 0x09, 0xe4, 0x04, 0x92, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    // SOS：3 个分量
    0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00,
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
  const initial = createInitialData(currentNow, 'round_initial', options.startNight);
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

function docSnapshot(s) {
  return JSON.parse(JSON.stringify(s.getDoc()));
}

function withoutPlay(round) {
  const { play, ...rest } = round;
  return rest;
}

/** 仍处于开放期的账本；可先追加提交若干条凭证，再把 now 拨到目标时刻。 */
async function setupWithRecord({ now, extraEvidence = [], ...options } = {}) {
  const s = setup(options); // 默认 BEIJING_1100：周四 11:00 北京，开放期，可交 12-23 夜凭证
  const evidenceResponses = [];
  for (const body of [evidenceBody({ clock: '01:26' }), ...extraEvidence]) {
    const res = await s.call('POST', '/api/evidence', { body });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    evidenceResponses.push(res);
  }
  if (now !== undefined) s.setNow(now);
  return { ...s, evidenceResponses };
}

/** 以当前最新 rev 与 active roundId 组装 /api/play 请求；overrides 用于故意破坏某个通用字段。 */
async function currentPlay(s, payload, overrides = {}) {
  const doc = s.getDoc();
  return s.call('POST', '/api/play', {
    body: {
      playerId: 'moyu',
      roundId: doc.data.activeRoundId,
      baseRev: doc.rev,
      ...payload,
      ...overrides,
    },
  });
}

function ledgerWithPlay(play) {
  const data = createInitialData(BEIJING_1100, 'round_initial');
  if (play === undefined) return data;
  return { ...data, rounds: [{ ...data.rounds[0], play }] };
}

/** 旧版账本（8a946fb 之前）的活动局：startNight 为 null，validateLedgerData 仍允许。 */
function legacyLedgerData(createdAt = '2026-12-24T03:00:00.000Z') {
  const base = createInitialData(new Date(createdAt), 'round_initial');
  return { ...base, rounds: [{ ...base.rounds[0], startNight: null }] };
}

/** 把现成 setup（可已带 API 生成的合法记录）改造成 startNight=null 的旧局。 */
function markActiveRoundLegacy(s, createdAt) {
  const doc = s.getDoc();
  const activeId = doc.data.activeRoundId;
  doc.data.rounds = doc.data.rounds.map((round) =>
    round.id === activeId
      ? { ...round, startNight: null, ...(createdAt ? { createdAt } : {}) }
      : round,
  );
  return s;
}

// 真实 1x1 WebP 样本（Pillow 生成）：简单有损 VP8、简单无损 VP8L、扩展 VP8X+VP8+EXIF。
const REAL_WEBP = {
  lossy: 'UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoBAAEAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=',
  lossless: 'UklGRhwAAABXRUJQVlA4TA8AAAAvAAAAAAcQ/Y/+ByKi/wEA',
  extended: 'UklGRmAAAABXRUJQVlA4WAoAAAAIAAAAAAAAAAAAVlA4IDAAAADQAQCdASoBAAEAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAABFWElGCgAAAE1NACoAAAAIAAA=',
};

// 真实 2x2 PNG / JPEG 样本（Pillow 生成），用于确认图片解析改动没有误伤既有合法格式。
const REAL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGM8ISfHwMDAxAAGAA0EAQijE05aAAAAAElFTkSuQmCC';
const REAL_JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCjRRRXOewf/9k=';

function riffWebpChunk(fourcc, payload) {
  const padded = Buffer.alloc(8 + payload.length + (payload.length & 1));
  padded.write(fourcc, 0, 4, 'ascii');
  padded.writeUInt32LE(payload.length, 4);
  payload.copy(padded, 8);
  return padded;
}

function riffWebp(chunks) {
  const body = Buffer.concat(chunks);
  const file = Buffer.alloc(12 + body.length);
  file.write('RIFF', 0, 'ascii');
  file.writeUInt32LE(4 + body.length, 4);
  file.write('WEBP', 8, 'ascii');
  body.copy(file, 12);
  return file;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function makePng({
  width = 2, height = 2, bitDepth = 8, colorType = 2,
  compression = 0, filter = 0, interlace = 0, withIdat = true, withText = false,
} = {}) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  ihdr[10] = compression;
  ihdr[11] = filter;
  ihdr[12] = interlace;
  const chunks = [pngChunk('IHDR', ihdr)];
  if (withText) chunks.push(pngChunk('tEXt', Buffer.from('Comment\0not-an-image')));
  if (withIdat) chunks.push(pngChunk('IDAT', Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])));
  chunks.push(pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat([PNG_SIGNATURE, ...chunks]);
}

function tinyVp8Payload(width = 1, height = 1) {
  const data = Buffer.alloc(12);
  data[0] = 0x10; // keyframe=0、version=0、show_frame=1、firstPartitionSize=0
  data[3] = 0x9d; data[4] = 0x01; data[5] = 0x2a;
  data.writeUInt16LE(width, 6);
  data.writeUInt16LE(height, 8);
  return data;
}

function tinyVp8xPayload(flags = 0, width = 1, height = 1) {
  const data = Buffer.alloc(10);
  data[0] = flags;
  const w = width - 1;
  const h = height - 1;
  data[4] = w & 0xff; data[5] = (w >> 8) & 0xff; data[6] = (w >> 16) & 0xff;
  data[7] = h & 0xff; data[8] = (h >> 8) & 0xff; data[9] = (h >> 16) & 0xff;
  return data;
}

function webpEvidence(bytes, overrides = {}) {
  return {
    rawBody: bytes,
    contentType: 'image/webp',
    query: {
      roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-23', clock: '01:26',
      width: '1', height: '1', ...overrides,
    },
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
    [{ roundId: '' }, 400, 'ROUND'],
    [{ roundId: '   ' }, 400, 'ROUND'],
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

test('/api/round/new 已禁用：固定返回 400 AUTO_WEEKLY 且账本、rev 与云文件完全不变', async () => {
  const { call, getDoc, cloud } = setup();
  const a = await call('POST', '/api/evidence', { body: evidenceBody() });
  assert.equal(a.status, 200);
  const before = JSON.stringify(getDoc());
  const filesBefore = cloud.files.size;

  for (const body of [{ baseRev: a.body.rev }, { baseRev: a.body.rev - 1 }, {}, { baseRev: 'bad' }]) {
    const res = await call('POST', '/api/round/new', { body });
    assert.equal(res.status, 400);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'AUTO_WEEKLY');
    assert.match(res.body.error, /每周日 18:00 自动封账/);
    assert.equal(JSON.stringify(getDoc()), before, '手动开新局接口绝不能改动账本');
    assert.equal(cloud.files.size, filesBefore);
  }

  // 无记录的空账本同样拒绝手动开新局
  const emptySetup = setup();
  const emptyBefore = JSON.stringify(emptySetup.getDoc());
  const emptyRes = await emptySetup.call('POST', '/api/round/new', { body: { baseRev: 1 } });
  assert.equal(emptyRes.status, 400);
  assert.equal(emptyRes.body.code, 'AUTO_WEEKLY');
  assert.equal(JSON.stringify(emptySetup.getDoc()), emptyBefore);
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

test('过老的补记夜仍受 minBackfillNight 下限拦截；下限以内但不属于本周的夜由周规则拒绝', async () => {
  const { call, cloud } = setup();
  const response = await call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2024-12-31', clock: '01:30' }),
  });
  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'VALIDATION');
  assert.equal(cloud.files.size, 0);

  const notThisWeek = await call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2025-01-01', clock: '01:30' }),
  });
  assert.equal(notThisWeek.status, 400);
  assert.equal(notThisWeek.body.code, 'NON_COMPETING_NIGHT');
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

test('只改时间的拒绝分支：不存在记录 404、旧版本 409、未来时间 400 FUTURE、坏时钟 400、旧邀请函 401', async () => {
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

test('删改与手动开新局失败时账本保持原样', async () => {
  const { call, getDoc } = setup();
  const before = getDoc().rev;
  const emptyRound = await call('POST', '/api/round/new', { body: { baseRev: before } });
  assert.equal(emptyRound.status, 400);
  assert.equal(emptyRound.body.code, 'AUTO_WEEKLY');
  const deleteMissing = await call('POST', '/api/delete', { body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: before } });
  assert.equal(deleteMissing.status, 404);
  assert.equal(getDoc().rev, before);
});

test('初始账本与 ensureWeeklyRounds 纯函数：startNight 恒为周日、未开账不乱切、纯函数不改原对象', async () => {
  const wedNow = new Date('2026-12-23T03:00:00.000Z'); // 周三 11:00 北京
  const initial = createInitialData(wedNow, 'r1');
  assert.equal(initial.rounds[0].startNight, SUN_START);
  assert.equal(weekdayOfDate(initial.rounds[0].startNight), 0);
  const explicit = createInitialData(wedNow, 'r1', '2026-12-27');
  assert.equal(explicit.rounds[0].startNight, '2026-12-27');
  assert.throws(() => createInitialData(wedNow, 'r1', '2026-12-23'), /周日/);
  assert.throws(() => createInitialData(wedNow, 'r1', '2026-02-30'), /周日/);

  // 周五、周六仍归属上一周；周日 18:00 才进入新起始夜
  assert.equal(weekStartNightAt(new Date('2026-12-25T10:00:00.000Z')), SUN_START); // 周五 18:00
  assert.equal(weekStartNightAt(new Date('2026-12-26T15:59:59.000Z')), SUN_START); // 周六 23:59:59
  assert.equal(weekStartNightAt(new Date('2026-12-27T09:59:59.000Z')), SUN_START); // 周日 17:59:59
  assert.equal(weekStartNightAt(new Date('2026-12-27T10:00:00.000Z')), '2026-12-27'); // 周日 18:00:00

  // 未来才开账的第 1 周（startNight=12-27）在 12-25 不往前切也不往后切
  const notStarted = createInitialData(wedNow, 'r1', '2026-12-27');
  const snapshot = JSON.stringify(notStarted);
  const early = ensureWeeklyRounds(notStarted, new Date('2026-12-25T03:00:00.000Z'), () => 'unused');
  assert.equal(early.changed, false);
  assert.equal(early.data, notStarted);
  assert.equal(JSON.stringify(notStarted), snapshot);

  // 到达下周日 18:00 才切，旧局写 closedAt，新局 startNight 为当前周日
  const rolled = ensureWeeklyRounds(initial, new Date('2026-12-27T10:00:00.000Z'), () => 'round_next');
  assert.equal(rolled.changed, true);
  assert.equal(rolled.data.activeRoundId, 'round_next');
  assert.equal(rolled.data.rounds[0].closedAt, '2026-12-27T10:00:00.000Z');
  assert.equal(rolled.data.rounds[1].startNight, '2026-12-27');
  assert.equal(validateLedgerData(rolled.data), null);
});

test('周日 18:00 自动切周：/api/state 惰性封账上周并创建下一周，旧记录保留在旧 roundId 下且不跨周不写库', async () => {
  const { call, setNow, getDoc } = setup();
  const a = await call('POST', '/api/evidence', { body: evidenceBody() });
  const b = await call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'owen', clock: '00:40' }) });
  assert.equal(a.body.data.rounds[0].startNight, SUN_START);
  const revBefore = b.body.rev;

  // 周五晚与周六整天都处于周末封账期，但周未结束，绝不提前切新周
  setNow('2026-12-26T15:00:00.000Z'); // 周六 23:00 北京
  const satState = await call('GET', '/api/state');
  assert.equal(satState.status, 200);
  assert.equal(satState.body.rev, revBefore, '周末封账期未到下周日 18:00 绝不写库');
  assert.equal(satState.body.data.activeRoundId, 'round_initial');
  assert.equal(satState.body.data.rounds[0].closedAt, null);

  setNow('2026-12-27T09:59:59.000Z'); // 周日 17:59:59 北京
  const beforeSun = await call('GET', '/api/state');
  assert.equal(beforeSun.body.rev, revBefore);
  assert.equal(beforeSun.body.data.rounds[0].closedAt, null);

  setNow('2026-12-27T10:00:00.000Z'); // 周日 18:00:00 北京整点
  const rolled = await call('GET', '/api/state');
  assert.equal(rolled.status, 200, JSON.stringify(rolled.body));
  assert.equal(rolled.body.rev, revBefore + 1, '跨周惰性结算持久化并递增 rev');
  assert.equal(getDoc().rev, revBefore + 1, '已真正写入数据库而非只改内存返回值');
  assert.equal(rolled.body.data.rounds.length, 2);
  const oldRound = rolled.body.data.rounds.find((r) => r.id === 'round_initial');
  const newRound = rolled.body.data.rounds.find((r) => r.id !== 'round_initial');
  assert.ok(newRound.id !== 'round_initial');
  assert.equal(rolled.body.data.activeRoundId, newRound.id);
  assert.equal(oldRound.closedAt, '2026-12-27T10:00:00.000Z');
  assert.equal(oldRound.startNight, SUN_START);
  assert.equal(newRound.number, 2);
  assert.equal(newRound.closedAt, null);
  assert.equal(newRound.startNight, '2026-12-27');
  assert.equal(weekdayOfDate(newRound.startNight), 0);
  assert.equal(rolled.body.data.records.length, 2);
  assert.ok(rolled.body.data.records.every((r) => r.roundId === 'round_initial'), '上周凭证仍归属旧周 roundId');
  assert.equal(validateLedgerData(rolled.body.data), null);

  // 紧接着再次轮询：不跨周绝不重复写库
  const again = await call('GET', '/api/state');
  assert.equal(again.body.rev, revBefore + 1);
  assert.equal(getDoc().rev, revBefore + 1);
});

test('跨多周未打开只新建一个当前周、startNight 为当前周周日、number 按周差严格递增且不插入空周', async () => {
  const { call, setNow, getDoc } = setup();
  await call('POST', '/api/evidence', { body: evidenceBody() });

  setNow('2027-01-12T03:00:00.000Z'); // 2027-01-12 周二 11:00 北京（隔了 3 周，当前周周日是 2027-01-10）
  const rolled = await call('GET', '/api/state');
  assert.equal(rolled.status, 200, JSON.stringify(rolled.body));
  assert.equal(rolled.body.data.rounds.length, 2, '中间空周不插入空局');
  const active = rolled.body.data.rounds.find((r) => r.id === rolled.body.data.activeRoundId);
  assert.equal(active.startNight, '2027-01-10');
  assert.equal(weekdayOfDate(active.startNight), 0);
  assert.equal(active.number, 4, 'number 按周差递增：第 1 周 + 3 周 = 第 4 周');
  assert.equal(rolled.body.data.rounds[0].closedAt, '2027-01-12T03:00:00.000Z');
  assert.equal(validateLedgerData(rolled.body.data), null);
  assert.equal(getDoc().data.rounds.length, 2);
});

test('交凭证窗口边界：周五 17:59 与 18:00 整可交周四夜；18:00:01 起仅可补交遗漏，已有记录重交仍拒 WEEKEND_CLOSED', async () => {
  const s1 = setup({ now: '2026-12-25T09:59:00.000Z' }); // 周五 17:59:00 北京
  const at1759 = await s1.call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2026-12-24', clock: '01:00' }),
  });
  assert.equal(at1759.status, 200, JSON.stringify(at1759.body));
  assert.equal(at1759.body.data.records[0].nightDate, '2026-12-24');
  assert.equal(at1759.body.data.records[0].sleptAt, '2026-12-25T01:00');

  const s2 = setup({ now: '2026-12-25T10:00:00.000Z' }); // 周五 18:00:00.000 北京整点
  const at1800 = await s2.call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2026-12-24', clock: '01:01' }),
  });
  assert.equal(at1800.status, 200, JSON.stringify(at1800.body));
  assert.equal(at1800.body.data.records[0].sleptAt, '2026-12-25T01:01');
  const revAtClose = s2.getDoc().rev;

  s2.setNow('2026-12-25T10:00:01.000Z'); // 周五 18:00:01 北京
  // 新规则：周末封账期可为本人尚未入账的比拼夜补交一条（owen 的 12-24 夜尚未入账）
  const uploadsBeforeWeekend = s2.cloud.uploadSeq;
  const at180001 = await s2.call('POST', '/api/evidence', {
    body: evidenceBody({ playerId: 'owen', nightDate: '2026-12-24', clock: '01:02' }),
  });
  assert.equal(at180001.status, 200, JSON.stringify(at180001.body));
  assert.equal(s2.getDoc().rev, revAtClose + 1);
  assert.equal(s2.getDoc().data.records.length, 2);
  const weekendRecord = at180001.body.data.records.find((r) => r.playerId === 'owen' && r.nightDate === '2026-12-24');
  assert.ok(weekendRecord, '周末补交记录应入账');
  assert.equal(weekendRecord.evidence.submittedAt, '2026-12-25T10:00:01.000Z');
  assert.equal(isSubmissionTimely('2026-12-24', weekendRecord.evidence.submittedAt), false, '周末补交由提交时间判定为迟交');
  assert.equal(s2.cloud.files.size, 2, '补交成功上传一张新图');
  const revAfterMakeup = s2.getDoc().rev;
  const snapshotAfterMakeup = JSON.stringify(s2.getDoc());

  s2.setNow('2026-12-25T10:01:00.000Z'); // 周五 18:01 北京
  // 已有记录仍不可重交：moyu 的 12-24 夜已入账，周末重交必须拒绝且不产生孤儿文件
  const at1801 = await s2.call('POST', '/api/evidence', {
    body: evidenceBody({ playerId: 'moyu', nightDate: '2026-12-24', clock: '01:03' }),
  });
  assert.equal(at1801.status, 400);
  assert.equal(at1801.body.code, 'WEEKEND_CLOSED');
  assert.match(at1801.body.error, /周末可补交遗漏/);
  assert.match(at1801.body.error, /已有记录不能修改/);
  assert.equal(s2.getDoc().rev, revAfterMakeup);
  assert.equal(JSON.stringify(s2.getDoc()), snapshotAfterMakeup);
  assert.equal(s2.cloud.uploadSeq, uploadsBeforeWeekend + 1, '被拒重交在上传前即拦截，不产生孤儿云文件');
  assert.equal(s2.cloud.files.size, 2);
});

test('非比拼夜：周五夜与周六夜在开放期拒绝 NON_COMPETING_NIGHT，在周末封账期拒绝 WEEKEND_CLOSED', async () => {
  const friOpen = setup({ now: '2026-12-25T02:00:00.000Z' }); // 周五 10:00 北京，仍在交凭证窗口
  for (const nightDate of ['2026-12-25', '2026-12-26']) {
    const res = await friOpen.call('POST', '/api/evidence', {
      body: evidenceBody({ nightDate, clock: '01:30' }),
    });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.code, 'NON_COMPETING_NIGHT');
    assert.match(res.body.error, /周日至周四/);
  }
  assert.equal(friOpen.cloud.files.size, 0);
  assert.equal(friOpen.getDoc().data.records.length, 0);

  // 周中开放期补交不在本周的夜（例如本周之前的周五/周六夜）也拒绝 NON_COMPETING_NIGHT
  const monOpen = setup({ now: '2026-12-28T04:00:00.000Z', startNight: '2026-12-27' }); // 周一 12:00，本周起始夜 12-27
  for (const nightDate of ['2026-12-25', '2026-12-26', '2026-12-26']) {
    const res = await monOpen.call('POST', '/api/evidence', {
      body: evidenceBody({ nightDate, clock: '01:30' }),
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'NON_COMPETING_NIGHT');
  }

  // 周末封账期交周五夜/周六夜返回 WEEKEND_CLOSED
  const weekend = setup({ now: '2026-12-26T03:00:00.000Z' }); // 周六 11:00 北京
  for (const nightDate of ['2026-12-25', '2026-12-26']) {
    const res = await weekend.call('POST', '/api/evidence', {
      body: evidenceBody({ nightDate, clock: '01:30' }),
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'WEEKEND_CLOSED');
  }
  assert.equal(weekend.cloud.files.size, 0);
});

test('未开账周：当前时间早于 startNight 周日 18:00 时拒绝提前交凭证与改时间，到点自动开放', async () => {
  const { call, setNow, getDoc } = setup({
    now: '2026-12-25T03:00:00.000Z', // 周五 11:00，活动周尚未到 12-27 周日 18:00
    startNight: '2026-12-27',
  });
  const early = await call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2026-12-27', clock: '01:30' }),
  });
  assert.equal(early.status, 400, JSON.stringify(early.body));
  assert.equal(early.body.code, 'ROUND_NOT_STARTED');
  assert.match(early.body.error, /正式开账/);
  assert.equal(getDoc().data.rounds[0].startNight, '2026-12-27', '绝不因 now 早于 startNight 就回退 startNight');
  assert.equal(getDoc().rev, 1);

  const updateEarly = await call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-27', clock: '01:30', baseRev: 1 },
  });
  assert.equal(updateEarly.status, 400);
  assert.equal(updateEarly.body.code, 'ROUND_NOT_STARTED');

  // 周日 17:59:59 仍未开账；周日 18:00:00 整开账成功（当天夜 18:00 入睡不晚于当前时间）
  setNow('2026-12-27T09:59:59.000Z');
  const beforeOpen = await call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2026-12-27', clock: '18:00' }),
  });
  assert.equal(beforeOpen.status, 400);
  assert.equal(beforeOpen.body.code, 'ROUND_NOT_STARTED');

  setNow('2026-12-27T10:00:00.000Z');
  const opened = await call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2026-12-27', clock: '18:00' }),
  });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.equal(opened.body.data.rounds.length, 1);
  assert.equal(opened.body.data.activeRoundId, 'round_initial');
});

test('跨周写凭证：transform 内自动封账开新周且一律记入新活动周；旧 roundId 用于旧周夜拒绝 409 ROUND', async () => {
  const { call, setNow, getDoc, cloud } = setup();
  const first = await call('POST', '/api/evidence', { body: evidenceBody({ nightDate: '2026-12-23', clock: '01:26' }) });
  assert.equal(first.status, 200);
  const firstRoundId = getDoc().data.activeRoundId;

  // 直接推进到下周日 18:30，不经过 GET /api/state，验证写接口 transform 自身也会切周
  setNow('2026-12-27T10:30:00.000Z');
  const inNewWeek = await call('POST', '/api/evidence', {
    body: evidenceBody({ roundId: firstRoundId, playerId: 'owen', nightDate: '2026-12-27', clock: '18:20' }),
  });
  assert.equal(inNewWeek.status, 200, JSON.stringify(inNewWeek.body));
  const newRoundId = inNewWeek.body.data.activeRoundId;
  assert.notEqual(newRoundId, firstRoundId);
  const oldRound = inNewWeek.body.data.rounds.find((r) => r.id === firstRoundId);
  assert.ok(oldRound.closedAt !== null);
  const oldRecord = inNewWeek.body.data.records.find((r) => r.nightDate === '2026-12-23');
  const newRecord = inNewWeek.body.data.records.find((r) => r.nightDate === '2026-12-27');
  assert.equal(oldRecord.roundId, firstRoundId);
  assert.equal(newRecord.roundId, newRoundId, '即使客户端传旧 roundId，凭证也必须记到当前最新活动周');

  // 客户端传旧 roundId 且夜不属于最新活动周（例如旧周周四夜，且当前已是下周一开放期）→ 拒绝 409 ROUND
  setNow('2026-12-28T03:00:00.000Z'); // 下周一 11:00 北京，当前夜为 12-27（周日），12-28 周一夜还没到
  const beforeRejectDoc = JSON.stringify(getDoc());
  const filesBefore = cloud.files.size;
  const staleNight = await call('POST', '/api/evidence', {
    body: evidenceBody({ roundId: firstRoundId, playerId: 'moyu', nightDate: '2026-12-24', clock: '01:10' }),
  });
  assert.equal(staleNight.status, 409, JSON.stringify(staleNight.body));
  assert.equal(staleNight.body.code, 'ROUND');
  assert.match(staleNight.body.error, /已进入新的一周/);
  assert.equal(JSON.stringify(getDoc()), beforeRejectDoc, '失败事务不得改动账本或残留切周半成品');
  assert.equal(cloud.files.size, filesBefore, '失败事务上传的孤儿文件已清理');

  // 客户端传不存在的 roundId 但 nightDate 属于当前周：统一记到当前活动周
  const ghostCurrent = await call('POST', '/api/evidence', {
    body: evidenceBody({ roundId: 'ghost_round_id', playerId: 'moyu', nightDate: '2026-12-27', clock: '23:30' }),
  });
  assert.equal(ghostCurrent.status, 200, JSON.stringify(ghostCurrent.body));
  const ghostRecord = ghostCurrent.body.data.records.find((r) => r.playerId === 'moyu' && r.nightDate === '2026-12-27');
  assert.equal(ghostRecord.roundId, newRoundId);
});

test('/api/update-time：周中开放期保留 evidence 与 submittedAt 只改 sleptAt；周末封账期与非比拼夜拒绝', async () => {
  const { call, setNow, getDoc, cloud } = setup({ now: '2026-12-25T02:00:00.000Z' }); // 周五 10:00 北京（开放期）
  const first = await call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2026-12-24', clock: '01:26' }),
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const originalEvidence = JSON.parse(JSON.stringify(first.body.data.records[0].evidence));

  // 周五 17:59:59 仍开放，可改周四夜时间
  setNow('2026-12-25T09:59:59.000Z');
  const changed = await call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-24', clock: '00:50', baseRev: first.body.rev },
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.data.records[0].sleptAt, '2026-12-25T00:50');
  assert.deepEqual(changed.body.data.records[0].evidence, originalEvidence);
  assert.equal(changed.body.data.records[0].evidence.submittedAt, originalEvidence.submittedAt);
  assert.equal(cloud.files.size, 1);
  const revAfterChange = changed.body.rev;

  // 周末封账期拒绝改时间，sleptAt、evidence、rev 都不变
  setNow('2026-12-25T10:00:01.000Z'); // 周五 18:00:01 北京
  const weekendClosed = await call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-24', clock: '00:30', baseRev: revAfterChange },
  });
  assert.equal(weekendClosed.status, 400);
  assert.equal(weekendClosed.body.code, 'WEEKEND_CLOSED');
  assert.equal(getDoc().rev, revAfterChange);
  assert.equal(getDoc().data.records[0].sleptAt, '2026-12-25T00:50');

  // 下一个开放周尝试改不属于当前周的夜：拒绝 NON_COMPETING_NIGHT（在查记录存在与否之前拦截）
  setNow('2026-12-28T04:00:00.000Z'); // 下周一 12:00 北京
  const stateNewWeek = await call('GET', '/api/state'); // 触发惰性切周，拿新 rev
  const nonCompeting = await call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-25', clock: '01:00', baseRev: stateNewWeek.body.rev },
  });
  assert.equal(nonCompeting.status, 400);
  assert.equal(nonCompeting.body.code, 'NON_COMPETING_NIGHT');
});

test('/api/state 惰性切周遇到 CAS 写冲突或存储异常时回读最新文档返回 200，绝不打成 5xx', async () => {
  const { call, setNow, cloud, getDoc } = setup();
  await call('POST', '/api/evidence', { body: evidenceBody() });
  setNow('2026-12-27T10:00:00.000Z'); // 周日 18:00 到达切周点

  const originalCollection = cloud.db.collection.bind(cloud.db);
  cloud.db.collection = (name) => {
    const coll = originalCollection(name);
    return {
      ...coll,
      doc: coll.doc.bind(coll),
      where: (condition) => ({
        update: async () => ({ updated: 0 }), // 模拟 CAS 永远抢不到版本
      }),
    };
  };
  const conflicted = await call('GET', '/api/state');
  assert.equal(conflicted.status, 200, JSON.stringify(conflicted.body));
  assert.ok(conflicted.body.data.rounds.length >= 1);
  assert.equal(conflicted.body.rev, getDoc().rev);

  cloud.db.collection = (name) => {
    const coll = originalCollection(name);
    return {
      ...coll,
      doc: coll.doc.bind(coll),
      where: () => ({
        update: async () => { throw new Error('mock db write outage'); },
      }),
    };
  };
  const errored = await call('GET', '/api/state');
  assert.equal(errored.status, 200, '存储写入异常也不能让轮询接口 500');
  assert.equal(errored.body.ok, true);
});

// ---------------------------------------------------------------------------
// 支线互动（/api/play 与 round.play）测试
// ---------------------------------------------------------------------------

test('支线互动预设：2 位玩家、6 张贴纸、4 个早睡目标、12 道菜，ID 唯一且与前端同一口径', () => {
  assert.deepEqual([...PLAYERS], ['moyu', 'owen']);
  assert.deepEqual([...STICKER_IDS], [
    'early-sleep', 'wait-you', 'sleep-first', 'let-you', 'word-is-word', 'no-stubborn',
  ]);
  assert.deepEqual([...GOAL_IDS], ['zero-late', 'three-on-time', 'three-early', 'full-week']);
  assert.deepEqual([...DISH_IDS], [
    'bbq', 'hotpot', 'beef-noodles', 'fried-chicken', 'sushi', 'malatang',
    'pizza', 'crayfish', 'fried-rice', 'oden', 'burger', 'dumplings',
  ]);
  assert.equal(new Set(STICKER_IDS).size, 6);
  assert.equal(new Set(GOAL_IDS).size, 4);
  assert.equal(new Set(DISH_IDS).size, 12);
});

test('/api/play：鉴权失败 401；未知 action 与畸形请求体 400，均不改账本', async () => {
  const s = setup();
  const before = docSnapshot(s);
  const valid = { action: 'predict', playerId: 'moyu', roundId: 'round_initial', baseRev: before.rev, pick: 'owen' };

  const noToken = await s.call('POST', '/api/play', { token: '', body: valid });
  assert.equal(noToken.status, 401);
  assert.equal(noToken.body.ok, false);
  assert.equal(noToken.body.code, 'UNAUTHORIZED');
  const wrongToken = await s.call('POST', '/api/play', {
    token: 'WrongToken_wrong_wrong_wrong_wrong_0123456789',
    body: valid,
  });
  assert.equal(wrongToken.status, 401);
  assert.equal(wrongToken.body.ok, false);
  assert.equal(wrongToken.body.code, 'UNAUTHORIZED');
  assert.deepEqual(docSnapshot(s), before);

  for (const action of ['dance', '', 'PREDICT', 'predict ', null, undefined, 123, {}, []]) {
    const res = await s.call('POST', '/api/play', { body: { ...valid, action } });
    assert.equal(res.status, 400, `${JSON.stringify(action)}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'VALIDATION');
  }
  for (const rawBody of ['{bad json', '[]', 'null', '"predict"', '123']) {
    const res = await s.call('POST', '/api/play', { rawBody });
    assert.equal(res.status, 400, `${rawBody}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'VALIDATION');
  }
  const noBody = await s.call('POST', '/api/play');
  assert.equal(noBody.status, 400);
  assert.equal(noBody.body.code, 'VALIDATION');
  assert.deepEqual(docSnapshot(s), before, '鉴权与参数失败不得推进 rev 或写入任何字段');
});

test('所有 action 的通用参数校验：playerId、roundId、baseRev 非法一律 400 且不改库', async () => {
  const s = await setupWithRecord({ now: FRIDAY_1801 });
  const before = docSnapshot(s);
  const payloads = [
    { action: 'predict', pick: 'owen' },
    { action: 'sticker', sticker: 'early-sleep' },
    { action: 'goal', goal: 'zero-late' },
    { action: 'menu', dish: 'hotpot' },
    { action: 'redeem' },
    { action: 'dine', restaurant: '海底捞', dinedAt: '2026-12-25T19:30' },
  ];
  const invalidCommon = [
    ['playerId 非玩家', { playerId: 'stranger' }],
    ['playerId 为空', { playerId: '' }],
    ['playerId 缺失', { playerId: undefined }],
    ['playerId 非字符串', { playerId: 1 }],
    ['roundId 为空串', { roundId: '' }],
    ['roundId 全空白', { roundId: '   ' }],
    ['roundId 非字符串', { roundId: 123 }],
    ['roundId 缺失', { roundId: undefined }],
    ['baseRev 为 0', { baseRev: 0 }],
    ['baseRev 为负', { baseRev: -1 }],
    ['baseRev 为字符串', { baseRev: '2' }],
    ['baseRev 为小数', { baseRev: 2.5 }],
    ['baseRev 缺失', { baseRev: undefined }],
  ];
  for (const payload of payloads) {
    for (const [label, overrides] of invalidCommon) {
      const res = await currentPlay(s, payload, overrides);
      assert.equal(res.status, 400, `${payload.action} / ${label}：${JSON.stringify(res.body)}`);
      assert.equal(res.body.ok, false);
      assert.equal(res.body.code, 'VALIDATION', `${payload.action} / ${label}`);
      assert.deepEqual(docSnapshot(s), before, `${payload.action} / ${label} 不得改库`);
    }
  }
});

test('predict：每人每周一票，重复同票幂等，改票 409，对方独立；非法 pick 400 且不改库', async () => {
  const s = await setupWithRecord();
  const initial = docSnapshot(s);
  for (const payload of [
    { action: 'predict' },
    { action: 'predict', pick: null },
    { action: 'predict', pick: 'both' },
    { action: 'predict', pick: 1 },
    { action: 'predict', pick: ['owen'] },
  ]) {
    const res = await currentPlay(s, payload);
    assert.equal(res.status, 400, `${JSON.stringify(payload)}：${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'VALIDATION');
  }
  assert.deepEqual(docSnapshot(s), initial, '非法 pick 不得改库或推进 rev');

  let res = await currentPlay(s, { action: 'predict', pick: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.ok, true);
  assert.equal(res.body.rev, initial.rev + 1);
  assert.equal(res.body.updatedAt, s.getDoc().updatedAt);
  assert.equal(typeof res.body.updatedAt, 'string');
  assert.deepEqual(res.body.data.rounds[0].play, { predictions: { moyu: 'owen' } });
  assert.equal(res.raw.includes('tokenHash'), false);
  assert.equal(res.raw.includes('evidenceFiles'), false);
  assert.equal(validateLedgerData(res.body.data), null);
  const sealed = docSnapshot(s);

  // 押完封票：重复押同一个 pick 成功，数据不变，只推进版本
  res = await currentPlay(s, { action: 'predict', pick: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.ok, true);
  assert.equal(res.body.rev, sealed.rev + 1);
  assert.deepEqual(res.body.data, sealed.data);
  const afterRepeat = docSnapshot(s);

  // 改押另一个 pick：HTTP 409、body.ok=false，不写库
  res = await currentPlay(s, { action: 'predict', pick: 'moyu' });
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(res.body.ok, false);
  assert.equal(res.body.code, 'CONFLICT');
  assert.deepEqual(docSnapshot(s), afterRepeat);

  // 封票后非法 pick 仍是 400 VALIDATION，不写库
  res = await currentPlay(s, { action: 'predict', pick: 'nobody' });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'VALIDATION');
  assert.deepEqual(docSnapshot(s), afterRepeat);

  // Owen 可独立押注
  res = await currentPlay(s, { action: 'predict', playerId: 'owen', pick: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.predictions, { moyu: 'owen', owen: 'owen' });
  assert.equal(validateLedgerData(res.body.data), null);
  const both = docSnapshot(s);

  // Owen 重复同票幂等、改票 409
  res = await currentPlay(s, { action: 'predict', playerId: 'owen', pick: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data, both.data);
  const afterOwenRepeat = docSnapshot(s);
  res = await currentPlay(s, { action: 'predict', playerId: 'owen', pick: 'moyu' });
  assert.equal(res.status, 409);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.code, 'CONFLICT');
  assert.deepEqual(docSnapshot(s), afterOwenRepeat);
  assert.deepEqual(s.getDoc().data.records, initial.data.records);
});

test('周末封账边界：周五 18:00:00.000 整仍开放可 predict；18:00:00.001 起开放态动作被拒、菜单与兑现开放', async () => {
  const s = await setupWithRecord();
  s.setNow(FRIDAY_1800);
  let res = await currentPlay(s, { action: 'predict', pick: 'owen' });
  assert.equal(res.status, 200, `周五 18:00:00.000 仍是开放期：${JSON.stringify(res.body)}`);
  assert.deepEqual(res.body.data.rounds[0].play.predictions, { moyu: 'owen' });
  const stillOpen = docSnapshot(s);

  // 同一瞬间还属于开放期：菜单与兑现都还不能用
  for (const payload of [{ action: 'menu', dish: 'hotpot' }, { action: 'redeem' }]) {
    const early = await currentPlay(s, payload);
    assert.equal(early.status, 400, JSON.stringify(early.body));
    assert.equal(early.body.ok, false);
    assert.equal(early.body.code, 'VALIDATION');
  }
  assert.deepEqual(docSnapshot(s), stillOpen);

  s.setNow('2026-12-25T10:00:00.001Z'); // 周五 18:00:00.001 北京，周末封账
  for (const payload of [
    { action: 'predict', pick: 'moyu' },
    { action: 'sticker', sticker: 'early-sleep' },
    { action: 'goal', goal: 'zero-late' },
  ]) {
    const closed = await currentPlay(s, payload);
    assert.equal(closed.status, 400, `${payload.action}: ${JSON.stringify(closed.body)}`);
    assert.equal(closed.body.ok, false);
    assert.equal(closed.body.code, 'VALIDATION');
  }
  assert.deepEqual(docSnapshot(s), stillOpen, '封账后被拒的开放态动作不得改库');

  res = await currentPlay(s, { action: 'menu', dish: 'hotpot' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.menu, {
    dish: 'hotpot', pickedBy: 'moyu', pickedAt: '2026-12-25T10:00:00.001Z',
  });
  assert.deepEqual(res.body.data.rounds[0].play.predictions, { moyu: 'owen' });

  res = await currentPlay(s, { action: 'redeem', playerId: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.meal, {
    redeemedAt: '2026-12-25T10:00:00.001Z', redeemedBy: 'owen',
  });
  assert.deepEqual(res.body.data.rounds[0].play.menu, {
    dish: 'hotpot', pickedBy: 'moyu', pickedAt: '2026-12-25T10:00:00.001Z',
  });
  assert.equal(validateLedgerData(s.getDoc().data), null);
});

// 注：第 6 个动作 dine（补记请客吃饭）有独立的前置 meal 条件，由本文件后部 dine 专项用例覆盖；此处覆盖其余五个常规动作。
test('未开账周：五个常规支线动作全部 400 VALIDATION 且不改库；周日 18:00:00.000 整开账后开放态动作可用、菜单与兑现仍被拒', async () => {
  const s = setup({ now: '2026-12-25T03:00:00.000Z', startNight: '2026-12-27' }); // 周五 11:00，周日 18:00 才开账
  const before = docSnapshot(s);
  const payloads = {
    predict: { action: 'predict', pick: 'owen' },
    sticker: { action: 'sticker', sticker: 'early-sleep' },
    goal: { action: 'goal', goal: 'zero-late' },
    menu: { action: 'menu', dish: 'hotpot' },
    redeem: { action: 'redeem' },
  };
  for (const [name, payload] of Object.entries(payloads)) {
    const res = await currentPlay(s, payload);
    assert.equal(res.status, 400, `${name}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'VALIDATION');
    assert.deepEqual(docSnapshot(s), before, `${name} 在未开账周不得改库`);
  }
  assert.equal(Object.hasOwn(s.getDoc().data.rounds[0], 'play'), false);

  s.setNow('2026-12-27T09:59:59.999Z'); // 周日 17:59:59.999 仍不开账
  const stillEarly = await currentPlay(s, payloads.predict);
  assert.equal(stillEarly.status, 400);
  assert.equal(stillEarly.body.code, 'VALIDATION');
  assert.deepEqual(docSnapshot(s), before);

  s.setNow('2026-12-27T10:00:00.000Z'); // 周日 18:00:00.000 开账
  let res = await currentPlay(s, payloads.predict);
  assert.equal(res.status, 200, `开账后 predict 应成功：${JSON.stringify(res.body)}`);
  res = await currentPlay(s, payloads.sticker);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await currentPlay(s, payloads.goal);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const opened = docSnapshot(s);
  assert.deepEqual(opened.data.rounds[0].play, {
    predictions: { moyu: 'owen' },
    stickers: { moyu: 'early-sleep' },
    goals: { moyu: 'zero-late' },
  });
  for (const payload of [payloads.menu, payloads.redeem]) {
    const res2 = await currentPlay(s, payload);
    assert.equal(res2.status, 400, `${payload.action}: ${JSON.stringify(res2.body)}`);
    assert.equal(res2.body.ok, false);
    assert.equal(res2.body.code, 'VALIDATION');
  }
  assert.deepEqual(docSnapshot(s), opened, '刚开账的周还没有封账，菜单与兑现不得写库');
  assert.equal(validateLedgerData(opened.data), null);
});

test('sticker：开放期可反复更换全部预设贴纸、两人独立；非法编号 400 且不改库', async () => {
  const s = await setupWithRecord();
  let res = await currentPlay(s, { action: 'predict', pick: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const predictions = { moyu: 'owen' };
  let last;
  for (const sticker of STICKER_IDS) {
    const before = docSnapshot(s);
    res = await currentPlay(s, { action: 'sticker', sticker });
    assert.equal(res.status, 200, `${sticker}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.rev, before.rev + 1);
    assert.deepEqual(res.body.data.rounds[0].play, { predictions, stickers: { moyu: sticker } });
    assert.equal(validateLedgerData(res.body.data), null);
    last = sticker;
  }
  // 同一张贴纸重复贴也成功，数据不变，只推进版本
  const beforeRepeat = docSnapshot(s);
  res = await currentPlay(s, { action: 'sticker', sticker: last });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.rev, beforeRepeat.rev + 1);
  assert.deepEqual(res.body.data, beforeRepeat.data);

  // Owen 独立设置，不改 moyu 的贴纸与预言
  res = await currentPlay(s, { action: 'sticker', playerId: 'owen', sticker: 'wait-you' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.stickers, { moyu: last, owen: 'wait-you' });
  assert.deepEqual(res.body.data.rounds[0].play.predictions, predictions);
  const both = docSnapshot(s);

  for (const sticker of ['unknown-sticker', '', 'EARLY-SLEEP', null, 7, {}, undefined]) {
    res = await currentPlay(s, { action: 'sticker', sticker });
    assert.equal(res.status, 400, `${JSON.stringify(sticker)}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'VALIDATION');
  }
  assert.deepEqual(docSnapshot(s), both, '非法贴纸编号不得改库');
});

test('goal：有效目标可更换、null 只清空本人、两人独立；非法目标 400 且不改库', async () => {
  const s = await setupWithRecord();
  const beforeBad = docSnapshot(s);
  for (const goal of ['sleep-more', '', 'zero-late ', 3, {}, ['zero-late'], undefined]) {
    const res = await currentPlay(s, { action: 'goal', goal });
    assert.equal(res.status, 400, `${JSON.stringify(goal)}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'VALIDATION');
  }
  assert.deepEqual(docSnapshot(s), beforeBad, '非法早睡目标不得改库');

  let res = await currentPlay(s, { action: 'goal', goal: 'zero-late' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.goals, { moyu: 'zero-late' });

  res = await currentPlay(s, { action: 'goal', playerId: 'owen', goal: 'full-week' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.goals, { moyu: 'zero-late', owen: 'full-week' });

  res = await currentPlay(s, { action: 'goal', goal: 'three-on-time' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.goals, { moyu: 'three-on-time', owen: 'full-week' });

  // null 清空本人目标，保留对方目标
  res = await currentPlay(s, { action: 'goal', goal: null });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.goals, { owen: 'full-week' });
  assert.equal(Object.hasOwn(res.body.data.rounds[0].play.goals, 'moyu'), false);
  const afterClear = docSnapshot(s);

  // 重复 null 幂等成功，数据不变
  res = await currentPlay(s, { action: 'goal', goal: null });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data, afterClear.data);

  // 对方也清空后 goals 为空对象，play 仍合法
  res = await currentPlay(s, { action: 'goal', playerId: 'owen', goal: null });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.goals, {});
  assert.equal(validateLedgerData(res.body.data), null);

  // 清空后仍可重新设目标，且不复活对方已清空的目标
  res = await currentPlay(s, { action: 'goal', goal: 'three-early' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.goals, { moyu: 'three-early' });
});

test('menu：仅 weekend_closed 且本周有比拼夜凭证的 active 周可摇；合法 dish 可反复覆盖并记录 pickedBy/pickedAt', async () => {
  const s = await setupWithRecord();
  const openBefore = docSnapshot(s);
  let res = await currentPlay(s, { action: 'menu', dish: 'hotpot' });
  assert.equal(res.status, 400, `开放期不可摇菜单：${JSON.stringify(res.body)}`);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.code, 'VALIDATION');
  assert.deepEqual(docSnapshot(s), openBefore, '开放期摇菜单不得改库');

  s.setNow(FRIDAY_1801);
  res = await currentPlay(s, { action: 'menu', dish: 'hotpot' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.ok, true);
  assert.equal(res.body.rev, openBefore.rev + 1);
  assert.deepEqual(res.body.data.rounds[0].play, {
    menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: FRIDAY_1801 },
  });
  assert.equal(validateLedgerData(res.body.data), null);

  // 同一周由 Owen 再摇：覆盖旧菜，记录新的 pickedBy / pickedAt
  s.setNow('2026-12-25T12:30:00.000Z');
  res = await currentPlay(s, { action: 'menu', playerId: 'owen', dish: 'sushi' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.menu, {
    dish: 'sushi', pickedBy: 'owen', pickedAt: '2026-12-25T12:30:00.000Z',
  });
  assert.equal(res.body.data.rounds[0].play.meal, undefined);

  // 周六仍在封账期，moyu 再摇覆盖；随后 12 道合法菜都能被接受
  s.setNow('2026-12-26T03:00:00.000Z');
  for (const dish of DISH_IDS) {
    const before = docSnapshot(s);
    res = await currentPlay(s, { action: 'menu', dish });
    assert.equal(res.status, 200, `${dish}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.rev, before.rev + 1);
    assert.deepEqual(res.body.data.rounds[0].play.menu, {
      dish, pickedBy: 'moyu', pickedAt: '2026-12-26T03:00:00.000Z',
    });
    assert.equal(validateLedgerData(res.body.data), null);
  }
  const afterValid = docSnapshot(s);

  for (const dish of ['banana', '', 'Hotpot', null, 42, ['hotpot'], undefined]) {
    res = await currentPlay(s, { action: 'menu', dish });
    assert.equal(res.status, 400, `${JSON.stringify(dish)}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'VALIDATION');
  }
  assert.deepEqual(docSnapshot(s), afterValid, '非法 dish 不得改库');
});

test('menu / redeem：空账周封账后仍拒绝；roundId 不存在时五个常规动作均 404 NOT_FOUND 且不改库', async () => {
  // 周末封账期但没有凭证的空账周
  const empty = setup({ now: FRIDAY_1801 });
  const emptyBefore = docSnapshot(empty);
  for (const payload of [{ action: 'menu', dish: 'hotpot' }, { action: 'redeem' }]) {
    const res = await currentPlay(empty, payload);
    assert.equal(res.status, 400, `${payload.action}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'VALIDATION');
    assert.deepEqual(docSnapshot(empty), emptyBefore);
  }
  // 开放期的空账周更是两个都拒绝
  const emptyOpen = setup();
  for (const payload of [{ action: 'menu', dish: 'hotpot' }, { action: 'redeem' }]) {
    const res = await currentPlay(emptyOpen, payload);
    assert.equal(res.status, 400, `${payload.action}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.code, 'VALIDATION');
  }

  // 有凭证的封账周，但 roundId 找不到
  const s = await setupWithRecord({ now: FRIDAY_1801 });
  const before = docSnapshot(s);
  for (const payload of [
    { action: 'predict', pick: 'owen' },
    { action: 'sticker', sticker: 'early-sleep' },
    { action: 'goal', goal: 'zero-late' },
    { action: 'menu', dish: 'hotpot' },
    { action: 'redeem' },
  ]) {
    const res = await currentPlay(s, payload, { roundId: 'round_missing' });
    assert.equal(res.status, 404, `${payload.action}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'NOT_FOUND');
    assert.deepEqual(docSnapshot(s), before, `${payload.action} 找不到 round 时不得改库`);
  }
});

test('redeem：开放期拒绝；封账后有比拼夜凭证可盖戳，两人都能盖，重复兑现保持首次记录、旧 baseRev 仍 409', async () => {
  const s = await setupWithRecord();
  const openBefore = docSnapshot(s);
  let res = await currentPlay(s, { action: 'redeem' });
  assert.equal(res.status, 400, `开放期不可兑现：${JSON.stringify(res.body)}`);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.code, 'VALIDATION');
  assert.deepEqual(docSnapshot(s), openBefore, '开放期兑现不得改库');

  s.setNow(FRIDAY_1801);
  res = await currentPlay(s, { action: 'menu', dish: 'hotpot' });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  // 不是买单人也照样能盖戳；记录操作者 owen
  res = await currentPlay(s, { action: 'redeem', playerId: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.ok, true);
  assert.deepEqual(res.body.data.rounds[0].play.meal, { redeemedAt: FRIDAY_1801, redeemedBy: 'owen' });
  assert.deepEqual(res.body.data.rounds[0].play.menu, {
    dish: 'hotpot', pickedBy: 'moyu', pickedAt: FRIDAY_1801,
  });
  assert.equal(validateLedgerData(res.body.data), null);
  const afterRedeem = docSnapshot(s);

  // 另一人稍后再盖：幂等成功，不改首次 redeemedAt/redeemedBy，也不动 menu，只推进 rev
  s.setNow('2026-12-26T04:00:00.000Z');
  res = await currentPlay(s, { action: 'redeem', playerId: 'moyu' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.ok, true);
  assert.equal(res.body.rev, afterRedeem.rev + 1);
  assert.deepEqual(res.body.data.rounds[0].play.meal, { redeemedAt: FRIDAY_1801, redeemedBy: 'owen' });
  assert.deepEqual(res.body.data.rounds[0].play.menu, afterRedeem.data.rounds[0].play.menu);
  assert.equal(validateLedgerData(res.body.data), null);
  const afterRepeat = docSnapshot(s);

  // 已有 meal 时带旧 baseRev 仍须 409 CAS 冲突，不能混成幂等 200
  res = await currentPlay(s, { action: 'redeem', playerId: 'moyu' }, { baseRev: afterRedeem.rev });
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(res.body.ok, false);
  assert.equal(res.body.code, 'CONFLICT');
  assert.deepEqual(docSnapshot(s), afterRepeat);

  // 另一份账本：moyu 先盖也可以，记录 moyu
  const s2 = await setupWithRecord();
  s2.setNow(FRIDAY_1801);
  res = await currentPlay(s2, { action: 'redeem', playerId: 'moyu' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.meal, { redeemedAt: FRIDAY_1801, redeemedBy: 'moyu' });
});

test('跨周（/api/state 自动滚动）：新 active 周初始无 play、旧周保留全部 play；archived 周拒 predict/sticker/goal/menu，仍可 redeem 且重复幂等', async () => {
  const s = await setupWithRecord();
  let res = await currentPlay(s, { action: 'predict', pick: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await currentPlay(s, { action: 'sticker', sticker: 'word-is-word' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await currentPlay(s, { action: 'goal', goal: 'three-on-time' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  s.setNow(FRIDAY_1801);
  res = await currentPlay(s, { action: 'menu', dish: 'crayfish' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.rounds[0].play.meal, undefined);

  const beforeRoll = docSnapshot(s);
  const oldPlay = beforeRoll.data.rounds[0].play;
  const oldRecords = beforeRoll.data.records;
  assert.deepEqual(oldPlay, {
    predictions: { moyu: 'owen' },
    stickers: { moyu: 'word-is-word' },
    goals: { moyu: 'three-on-time' },
    menu: { dish: 'crayfish', pickedBy: 'moyu', pickedAt: FRIDAY_1801 },
  });

  s.setNow(NEXT_SUNDAY_1805);
  const rolled = await s.call('GET', '/api/state');
  assert.equal(rolled.status, 200, JSON.stringify(rolled.body));
  assert.equal(rolled.body.rev, beforeRoll.rev + 1, '惰性切周只写一次');
  assert.equal(rolled.body.data.rounds.length, 2);
  const oldRound = rolled.body.data.rounds.find((r) => r.id === 'round_initial');
  const newRound = rolled.body.data.rounds.find((r) => r.id === rolled.body.data.activeRoundId);
  assert.ok(oldRound && newRound && newRound.id !== 'round_initial');
  assert.equal(rolled.body.data.activeRoundId, newRound.id);
  assert.deepEqual(oldRound.play, oldPlay, '旧周保留 predictions/stickers/goals/menu');
  assert.equal(Object.hasOwn(newRound, 'play'), false, '新 active 周初始不预置 play');
  assert.equal(newRound.number, 2);
  assert.equal(newRound.startNight, '2026-12-27');
  assert.equal(newRound.closedAt, null);
  assert.equal(oldRound.closedAt, NEXT_SUNDAY_1805);
  assert.equal(oldRound.number, 1);
  assert.equal(oldRound.startNight, SUN_START);
  assert.deepEqual(rolled.body.data.records, oldRecords, '切周不改动旧凭证');
  assert.equal(validateLedgerData(rolled.body.data), null);

  // archived 周：predict / sticker / goal / menu 全部 400 VALIDATION，且不改库
  const beforeArchived = docSnapshot(s);
  for (const payload of [
    { action: 'predict', pick: 'moyu' },
    { action: 'sticker', sticker: 'early-sleep' },
    { action: 'goal', goal: 'full-week' },
    { action: 'menu', dish: 'hotpot' },
  ]) {
    const bad = await currentPlay(s, payload, { roundId: 'round_initial' });
    assert.equal(bad.status, 400, `${payload.action}: ${JSON.stringify(bad.body)}`);
    assert.equal(bad.body.ok, false);
    assert.equal(bad.body.code, 'VALIDATION');
  }
  assert.deepEqual(docSnapshot(s), beforeArchived, 'archived 周非兑现动作不得改库');

  // archived 周仍可 redeem：写入旧 round.play.meal，保留旧周其余 play，新周仍无 play
  res = await currentPlay(s, { action: 'redeem', playerId: 'moyu', roundId: 'round_initial' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const oldAfter = res.body.data.rounds.find((r) => r.id === 'round_initial');
  const newAfter = res.body.data.rounds.find((r) => r.id === res.body.data.activeRoundId);
  assert.deepEqual(oldAfter.play, {
    ...oldPlay,
    meal: { redeemedAt: NEXT_SUNDAY_1805, redeemedBy: 'moyu' },
  });
  assert.equal(Object.hasOwn(newAfter, 'play'), false);
  assert.deepEqual(res.body.data.records, oldRecords);
  assert.equal(res.body.rev, rolled.body.rev + 1);
  assert.equal(validateLedgerData(res.body.data), null);

  // 已兑现的 archived 周再盖：幂等成功，不换人、不改时间
  s.setNow('2026-12-27T10:10:00.000Z');
  const repeat = await currentPlay(s, { action: 'redeem', playerId: 'owen', roundId: 'round_initial' });
  assert.equal(repeat.status, 200, JSON.stringify(repeat.body));
  assert.deepEqual(
    repeat.body.data.rounds.find((r) => r.id === 'round_initial').play.meal,
    { redeemedAt: NEXT_SUNDAY_1805, redeemedBy: 'moyu' },
  );
  assert.equal(repeat.body.data.rounds.find((r) => r.id === 'round_initial').play.stickers.moyu, 'word-is-word');

  // 新周从空 play 开始独立记录，旧周 play 不受影响
  s.setNow('2026-12-27T10:12:00.000Z');
  res = await currentPlay(s, { action: 'predict', pick: 'moyu' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const newRoundPlayed = res.body.data.rounds.find((r) => r.id === res.body.data.activeRoundId);
  const oldRoundFinal = res.body.data.rounds.find((r) => r.id === 'round_initial');
  assert.deepEqual(newRoundPlayed.play, { predictions: { moyu: 'moyu' } });
  assert.deepEqual(oldRoundFinal.play, {
    ...oldPlay,
    meal: { redeemedAt: NEXT_SUNDAY_1805, redeemedBy: 'moyu' },
  });
  assert.deepEqual(res.body.data.records, oldRecords);
  assert.equal(validateLedgerData(res.body.data), null);
});

test('跨周（写接口自动滚动）：未先调 /api/state，直接对旧周 redeem 会一并封账开新周并记录 meal', async () => {
  const s = await setupWithRecord();
  let res = await currentPlay(s, { action: 'predict', pick: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const before = docSnapshot(s);
  assert.equal(before.data.rounds.length, 1);

  // 不经过 GET /api/state，直接把时间拨到下周日 18:05 后调写接口
  s.setNow(NEXT_SUNDAY_1805);
  res = await currentPlay(s, { action: 'redeem', playerId: 'owen', roundId: 'round_initial' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.rev, before.rev + 1, '封账开新周与兑现合并为一次 CAS 写入');
  const rounds = res.body.data.rounds;
  assert.equal(rounds.length, 2);
  const oldRound = rounds.find((r) => r.id === 'round_initial');
  const newRound = rounds.find((r) => r.id === res.body.data.activeRoundId);
  assert.equal(oldRound.closedAt, NEXT_SUNDAY_1805);
  assert.deepEqual(oldRound.play, {
    predictions: { moyu: 'owen' },
    meal: { redeemedAt: NEXT_SUNDAY_1805, redeemedBy: 'owen' },
  });
  assert.equal(newRound.number, 2);
  assert.equal(newRound.startNight, '2026-12-27');
  assert.equal(newRound.closedAt, null);
  assert.equal(Object.hasOwn(newRound, 'play'), false, '新周不预置 play');
  assert.deepEqual(res.body.data.records, before.data.records);
  assert.equal(validateLedgerData(res.body.data), null);
  assert.equal(s.getDoc().data.rounds.length, 2, '滚动结果已真正落库');
  assert.equal(s.getDoc().rev, res.body.rev);

  const state = await s.call('GET', '/api/state');
  assert.equal(state.status, 200);
  assert.equal(state.body.rev, res.body.rev, '随后轮询不再重复封账');
  assert.equal(state.body.data.rounds.length, 2);
  assert.deepEqual(state.body.data, res.body.data);
});

test('归档空账周：旧周 closedAt 已写但无比拼夜凭证时 redeem / menu 仍拒绝；新周可正常开玩', async () => {
  const s = setup(); // 没有任何凭证
  s.setNow(NEXT_SUNDAY_1805);
  const rolled = await s.call('GET', '/api/state');
  assert.equal(rolled.status, 200, JSON.stringify(rolled.body));
  assert.equal(rolled.body.data.rounds.length, 2);
  const oldRound = rolled.body.data.rounds.find((r) => r.id === 'round_initial');
  assert.equal(oldRound.closedAt, NEXT_SUNDAY_1805);
  assert.equal(oldRound.play, undefined);
  const before = docSnapshot(s);

  for (const payload of [{ action: 'redeem' }, { action: 'menu', dish: 'hotpot' }]) {
    const res = await currentPlay(s, payload, { roundId: 'round_initial' });
    assert.equal(res.status, 400, `${payload.action}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'VALIDATION');
    assert.deepEqual(docSnapshot(s), before, '空账归档周不得被兑现或摇菜单');
  }

  // 新周（active、open）可正常 predict，旧周保持无 play
  const res = await currentPlay(s, { action: 'predict', pick: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.rounds.find((r) => r.id === 'round_initial').play, undefined);
  assert.deepEqual(
    res.body.data.rounds.find((r) => r.id === res.body.data.activeRoundId).play,
    { predictions: { moyu: 'owen' } },
  );
  assert.equal(validateLedgerData(res.body.data), null);
});

test('凭证按周归属：旧周有比拼夜凭证不代表新周有；新周未交凭证时封账后 menu / redeem 仍拒绝', async () => {
  const s = await setupWithRecord();
  s.setNow(NEXT_SUNDAY_1805);
  const rolled = await s.call('GET', '/api/state');
  assert.equal(rolled.status, 200, JSON.stringify(rolled.body));
  const newRoundId = rolled.body.data.activeRoundId;
  assert.notEqual(newRoundId, 'round_initial');
  assert.equal(rolled.body.data.records.every((r) => r.roundId === 'round_initial'), true);

  // 新周整个开放期都不交凭证，直接到新周的周五 18:01（2027-01-01 北京），此时新周已封账但还没到再下周切周点
  s.setNow('2027-01-01T10:01:00.000Z');
  const before = docSnapshot(s);
  for (const payload of [{ action: 'menu', dish: 'hotpot' }, { action: 'redeem' }]) {
    const res = await currentPlay(s, payload, { roundId: newRoundId });
    assert.equal(res.status, 400, `${payload.action}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'VALIDATION');
    assert.deepEqual(docSnapshot(s), before, '新周没有自己的比拼夜凭证，不得借用旧周凭证');
  }
  assert.equal(s.getDoc().data.rounds.length, 2, '也没到再次切周的时间');
  // 旧归档周仍保留自己的凭证，仍可兑换
  const old = await currentPlay(s, { action: 'redeem', playerId: 'owen', roundId: 'round_initial' });
  assert.equal(old.status, 200, JSON.stringify(old.body));
  assert.deepEqual(
    old.body.data.rounds.find((r) => r.id === 'round_initial').play.meal,
    { redeemedAt: '2027-01-01T10:01:00.000Z', redeemedBy: 'owen' },
  );
  assert.equal(old.body.data.rounds.find((r) => r.id === newRoundId).play, undefined);
  assert.equal(validateLedgerData(old.body.data), null);
});

test('版本冲突：baseRev 过期时五个常规动作都返回 409 且不改 rev/数据；同版本并发只成功一个', async () => {
  // 周末封账 + 有凭证：这五个常规动作在最新版本下都本可继续（或为幂等成功），但旧 baseRev 必须先 409
  const s = await setupWithRecord({ now: FRIDAY_1801 });
  const before = docSnapshot(s);
  const staleRev = before.rev - 1;
  for (const payload of [
    { action: 'predict', pick: 'owen' },
    { action: 'sticker', sticker: 'early-sleep' },
    { action: 'goal', goal: 'zero-late' },
    { action: 'menu', dish: 'hotpot' },
    { action: 'redeem' },
  ]) {
    const res = await currentPlay(s, payload, { baseRev: staleRev });
    assert.equal(res.status, 409, `${payload.action}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'CONFLICT');
    assert.deepEqual(docSnapshot(s), before, `${payload.action} 的旧 baseRev 不得改库`);
  }

  // 开放期有效动作：先成功一次，再用成功前的 rev 重放另一个动作 → 409 且不覆盖
  const open = await setupWithRecord();
  const openBefore = docSnapshot(open);
  const staleOpen = await currentPlay(open, { action: 'predict', pick: 'owen' }, { baseRev: openBefore.rev - 1 });
  assert.equal(staleOpen.status, 409, JSON.stringify(staleOpen.body));
  assert.equal(staleOpen.body.code, 'CONFLICT');
  assert.deepEqual(docSnapshot(open), openBefore);

  const first = await currentPlay(open, { action: 'predict', pick: 'owen' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const afterFirst = docSnapshot(open);
  const replayOld = await currentPlay(open, { action: 'predict', pick: 'moyu' }, { baseRev: openBefore.rev });
  assert.equal(replayOld.status, 409, JSON.stringify(replayOld.body));
  assert.equal(replayOld.body.ok, false);
  assert.equal(replayOld.body.code, 'CONFLICT');
  assert.deepEqual(docSnapshot(open), afterFirst, '旧版本重放不得覆盖先成功的票');

  // 同一 baseRev 的两次并发写：恰好一个 200、一个 409，只写入一人的票
  const conc = await setupWithRecord();
  const base = conc.getDoc().rev;
  const [a, b] = await Promise.all([
    currentPlay(conc, { action: 'predict', pick: 'owen' }, { baseRev: base }),
    currentPlay(conc, { action: 'predict', playerId: 'owen', pick: 'moyu' }, { baseRev: base }),
  ]);
  assert.deepEqual([a.status, b.status].sort((x, y) => x - y), [200, 409], JSON.stringify([a.body, b.body]));
  const loser = a.status === 409 ? a : b;
  assert.equal(loser.body.ok, false);
  assert.equal(loser.body.code, 'CONFLICT');
  assert.equal(conc.getDoc().rev, base + 1);
  const predictions = conc.getDoc().data.rounds[0].play.predictions;
  assert.equal(Object.keys(predictions).length, 1);
  assert.equal(validateLedgerData(conc.getDoc().data), null);
});

test('写入不变量：/api/play 只改 play、rev、updatedAt；records 与 round 计分字段不变，旧账本无 play 仍合法', async () => {
  const s = await setupWithRecord({ extraEvidence: [evidenceBody({ playerId: 'owen', clock: '00:40' })] });
  const initial = docSnapshot(s);
  assert.equal(initial.data.records.length, 2);
  assert.equal(Object.hasOwn(initial.data.rounds[0], 'play'), false, '初始旧账本没有 play');
  assert.equal(validateLedgerData(initial.data), null, '没有 play 的旧账本仍合法');
  const scoringRound = withoutPlay(initial.data.rounds[0]);

  const steps = [];
  async function step(payload) {
    const res = await currentPlay(s, payload);
    assert.equal(res.status, 200, `${payload.action}: ${JSON.stringify(res.body)}`);
    steps.push({ res, doc: docSnapshot(s) });
  }
  await step({ action: 'predict', pick: 'owen' });
  await step({ action: 'sticker', sticker: 'let-you' });
  await step({ action: 'goal', goal: 'zero-late' });
  s.setNow(FRIDAY_1801);
  await step({ action: 'menu', dish: 'pizza' });
  await step({ action: 'redeem', playerId: 'owen' });

  assert.equal(steps.length, 5);
  for (const [index, { res, doc }] of steps.entries()) {
    assert.equal(res.body.ok, true);
    assert.equal(res.body.rev, initial.rev + index + 1, `第 ${index + 1} 次写入 rev 只 +1`);
    assert.equal(res.body.rev, doc.rev);
    assert.equal(res.body.updatedAt, doc.updatedAt);
    assert.equal(typeof res.body.updatedAt, 'string');
    assert.equal(res.raw.includes('tokenHash'), false);
    assert.equal(res.raw.includes('evidenceFiles'), false);
    assert.deepEqual(res.body.data, doc.data, '响应 data 应与落库快照一致');
    assert.equal(validateLedgerData(res.body.data), null);
    assert.equal(res.body.data.schemaVersion, initial.data.schemaVersion);
    assert.equal(res.body.data.activeRoundId, initial.data.activeRoundId);
    assert.equal(res.body.data.rounds.length, 1, '同一周写入不得新增或删除 round');
    assert.deepEqual(res.body.data.records, initial.data.records, '凭证记录不得被支线写入改动');
    assert.deepEqual(withoutPlay(res.body.data.rounds[0]), scoringRound, 'round 的计分字段必须原样保留');
    assert.deepEqual(Object.keys(res.body.data.rounds[0]).sort(), [...Object.keys(scoringRound), 'play'].sort());
    assert.equal(res.body.data.rounds[0].closedAt, null);
  }

  const finalPlay = steps.at(-1).doc.data.rounds[0].play;
  assert.deepEqual(finalPlay, {
    predictions: { moyu: 'owen' },
    stickers: { moyu: 'let-you' },
    goals: { moyu: 'zero-late' },
    menu: { dish: 'pizza', pickedBy: 'moyu', pickedAt: FRIDAY_1801 },
    meal: { redeemedAt: FRIDAY_1801, redeemedBy: 'owen' },
  });

  const state = await s.call('GET', '/api/state');
  assert.equal(state.status, 200);
  assert.equal(state.body.rev, initial.rev + 5, 'GET /api/state 不得自行再推进 rev');
  assert.deepEqual(state.body.data, steps.at(-1).doc.data);
  assert.deepEqual(state.body.data.rounds[0].play, finalPlay);
  assert.equal(validateLedgerData(initial.data), null, '旧账本没有 play 依旧合法');
});

test('validateLedgerData 直接校验 play：合法全字段通过且原样保留；畸形/未知/多余字段一律拒绝', () => {
  const iso = '2026-12-25T10:01:00.000Z';
  const fullPlay = {
    predictions: { moyu: 'owen', owen: 'moyu' },
    stickers: { moyu: 'early-sleep', owen: 'no-stubborn' },
    goals: { moyu: null, owen: 'full-week' },
    menu: { dish: 'hotpot', pickedBy: 'owen', pickedAt: iso },
    meal: { redeemedAt: iso, redeemedBy: 'moyu' },
  };
  const fullData = ledgerWithPlay(fullPlay);
  const fullSnapshot = JSON.stringify(fullData);
  assert.equal(validateRoundPlay(fullPlay), null);
  assert.equal(validateLedgerData(fullData), null);
  assert.equal(JSON.stringify(fullData), fullSnapshot, '校验不得改写入参');
  assert.deepEqual(fullData.rounds[0].play, fullPlay, '合法 play 原样保留');

  // 无 play 的旧账本、空 play 与各可选字段的合法变体
  assert.equal(validateLedgerData(createInitialData(BEIJING_1100, 'round_initial')), null);
  for (const play of [
    {},
    { predictions: {} },
    { stickers: {} },
    { goals: {} },
    { goals: { moyu: null, owen: null } },
    { menu: null },
    { meal: null },
    { menu: { dish: 'bbq', pickedBy: 'moyu', pickedAt: iso } },
    { meal: { redeemedAt: iso, redeemedBy: 'owen' } },
  ]) {
    assert.equal(validateRoundPlay(play), null, `validateRoundPlay 应接受：${JSON.stringify(play)}`);
    assert.equal(validateLedgerData(ledgerWithPlay(play)), null, `validateLedgerData 应接受：${JSON.stringify(play)}`);
  }

  const badPlays = [
    ['null', null],
    ['数组', []],
    ['字符串', 'predictions'],
    ['数字', 1],
    ['布尔', true],
    ['Date 对象', new Date(iso)],
    ['未知顶层字段', { foo: 1 }],
    ['拼错的可选字段', { prediction: { moyu: 'owen' } }],
    ['额外顶层字段与合法字段并存', { stickers: { moyu: 'early-sleep' }, dinners: [] }],
    ['predictions 为数组', { predictions: [] }],
    ['predictions 为字符串', { predictions: 'moyu' }],
    ['predictions 键不是玩家', { predictions: { stranger: 'moyu' } }],
    ['predictions 值不是玩家', { predictions: { moyu: 'stranger' } }],
    ['predictions 值为 null', { predictions: { moyu: null } }],
    ['predictions 值为数字', { predictions: { moyu: 1 } }],
    ['stickers 为数组', { stickers: [] }],
    ['stickers 为字符串', { stickers: 'early-sleep' }],
    ['stickers 键不是玩家', { stickers: { stranger: 'early-sleep' } }],
    ['stickers 值不在预设', { stickers: { moyu: 'unknown-sticker' } }],
    ['stickers 值为 null', { stickers: { moyu: null } }],
    ['stickers 值为数字', { stickers: { moyu: 1 } }],
    ['goals 为数组', { goals: [] }],
    ['goals 为字符串', { goals: 'zero-late' }],
    ['goals 键不是玩家', { goals: { stranger: 'zero-late' } }],
    ['goals 值不在预设', { goals: { moyu: 'sleep-more' } }],
    ['goals 值为空字符串', { goals: { moyu: '' } }],
    ['goals 值为数字', { goals: { moyu: 3 } }],
    ['menu 为字符串', { menu: 'hotpot' }],
    ['menu 为数组', { menu: [] }],
    ['menu 缺 dish', { menu: { pickedBy: 'moyu', pickedAt: iso } }],
    ['menu 非法 dish', { menu: { dish: 'banana', pickedBy: 'moyu', pickedAt: iso } }],
    ['menu 缺 pickedBy', { menu: { dish: 'hotpot', pickedAt: iso } }],
    ['menu 非法 pickedBy', { menu: { dish: 'hotpot', pickedBy: 'stranger', pickedAt: iso } }],
    ['menu 缺 pickedAt', { menu: { dish: 'hotpot', pickedBy: 'moyu' } }],
    ['menu 非法 pickedAt', { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: 'not-a-date' } }],
    ['menu pickedAt 模糊可解析 0', { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: '0' } }],
    ['menu pickedAt 缺少毫秒', { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: '2026-12-25T10:01:00Z' } }],
    ['menu pickedAt 带时区偏移', { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: '2026-12-25T18:01:00.000+08:00' } }],
    ['menu pickedAt 不存在的日期', { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: '2026-02-30T10:01:00.000Z' } }],
    ['menu pickedAt 类型错', { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: 123 } }],
    ['menu 多余字段', { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: iso, extra: true } }],
    ['meal 为字符串', { meal: 'yes' }],
    ['meal 为数组', { meal: [] }],
    ['meal 缺 redeemedAt', { meal: { redeemedBy: 'moyu' } }],
    ['meal 缺 redeemedBy', { meal: { redeemedAt: iso } }],
    ['meal 非法 redeemedBy', { meal: { redeemedAt: iso, redeemedBy: 'stranger' } }],
    ['meal 非法 redeemedAt', { meal: { redeemedAt: 'yesterday', redeemedBy: 'moyu' } }],
    ['meal redeemedAt 模糊可解析 0', { meal: { redeemedAt: '0', redeemedBy: 'moyu' } }],
    ['meal redeemedAt 缺少毫秒', { meal: { redeemedAt: '2026-12-25T10:01:00Z', redeemedBy: 'moyu' } }],
    ['meal redeemedAt 类型错', { meal: { redeemedAt: 1700000000000, redeemedBy: 'moyu' } }],
    ['meal 多余字段', { meal: { redeemedAt: iso, redeemedBy: 'moyu', extra: true } }],
  ];
  for (const [label, play] of badPlays) {
    let error;
    try {
      error = validateLedgerData(ledgerWithPlay(play));
    } catch (err) {
      assert.fail(`${label}：validateLedgerData 不应抛异常，而应返回错误原因（实际抛出 ${err.message}）`);
    }
    assert.equal(typeof error, 'string', `${label} 应被拒绝`);
    assert.ok(error.length > 0, `${label} 应返回非空拒绝原因`);
    assert.match(error, /互动数据/, `${label} 的拒绝原因应指向互动数据：${error}`);
  }
});

test('账本读写响应携带服务端 serverNow；读取无写入时也取服务端当前时间而不是旧 updatedAt', async () => {
  const s = setup({ now: BEIJING_1100 });
  const read = await s.call('GET', '/api/state');
  assert.equal(read.status, 200);
  assert.equal(read.body.serverNow, BEIJING_1100.toISOString());

  const written = await s.call('POST', '/api/play', {
    body: {
      action: 'sticker',
      playerId: 'moyu',
      roundId: read.body.data.activeRoundId,
      baseRev: read.body.rev,
      sticker: 'wait-you',
    },
  });
  assert.equal(written.status, 200, JSON.stringify(written.body));
  assert.equal(written.body.serverNow, BEIJING_1100.toISOString());
  assert.deepEqual(written.body.data.rounds[0].play, { stickers: { moyu: 'wait-you' } });

  s.setNow(FRIDAY_1801);
  const later = await s.call('GET', '/api/state');
  assert.equal(later.body.serverNow, FRIDAY_1801, 'GET 未写库，也要用注入的服务端时钟校准客户端');
  assert.equal(later.body.rev, written.body.rev, '只读状态查询不改变版本');
});

// ---------------------------------------------------------------------------
// 修复回归：撤回的周窗口、旧局 startNight=null 锚定归档、WebP 结构校验、待删队列上限与限流
// ---------------------------------------------------------------------------

test('/api/delete 写窗口：周五 18:00 整可撤回，封账后/跨周后拒绝且不写库、不删图', async () => {
  // 周五 18:00:00.000 整仍属开放期：可撤回并清理云文件
  const atClose = await setupWithRecord({ now: FRIDAY_1800 });
  const beforeClose = docSnapshot(atClose);
  const closeFileId = atClose.getDoc().evidenceFiles[beforeClose.data.records[0].evidence.id];
  const deleted = await atClose.call('POST', '/api/delete', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: beforeClose.rev },
  });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal(deleted.body.data.records.length, 0);
  assert.equal(atClose.cloud.files.has(closeFileId), false);
  assert.equal(atClose.getDoc().pendingDeletes.length, 0);
  assert.equal(validateLedgerData(atClose.getDoc().data), null);

  // 周五 18:01 已周末封账：400 WEEKEND_CLOSED，不改库、不删文件
  const closed = await setupWithRecord({ now: FRIDAY_1801 });
  const beforeClosed = docSnapshot(closed);
  const closedFileId = closed.getDoc().evidenceFiles[beforeClosed.data.records[0].evidence.id];
  const rejectedClosed = await closed.call('POST', '/api/delete', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: beforeClosed.rev },
  });
  assert.equal(rejectedClosed.status, 400);
  assert.equal(rejectedClosed.body.code, 'WEEKEND_CLOSED');
  assert.deepEqual(docSnapshot(closed), beforeClosed);
  assert.equal(closed.cloud.files.has(closedFileId), true);

  // 周日 18:00:00.000 整旧周已结束：拒绝，且不得把滚周半成品写进库
  const sunday = await setupWithRecord({ now: '2026-12-27T10:00:00.000Z' });
  const beforeSunday = docSnapshot(sunday);
  const rejectedSunday = await sunday.call('POST', '/api/delete', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: beforeSunday.rev },
  });
  assert.equal(rejectedSunday.status, 400);
  assert.equal(rejectedSunday.body.code, 'NON_COMPETING_NIGHT');
  assert.deepEqual(docSnapshot(sunday), beforeSunday);
  assert.equal(sunday.getDoc().data.rounds.length, 1);
  assert.equal(sunday.cloud.files.size, 1);

  // 周日 18:05 直接撤回（未先 GET 滚周）：同样拒绝且不落库、不滚周
  const direct = await setupWithRecord({ now: NEXT_SUNDAY_1805 });
  const beforeDirect = docSnapshot(direct);
  const rejectedDirect = await direct.call('POST', '/api/delete', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: beforeDirect.rev },
  });
  assert.equal(rejectedDirect.status, 400);
  assert.equal(rejectedDirect.body.code, 'NON_COMPETING_NIGHT');
  assert.deepEqual(docSnapshot(direct), beforeDirect, '被拒的撤回不得顺手把滚周落库');
  assert.equal(direct.cloud.files.size, 1);

  // 先 GET 触发滚周，再撤回上一周记录：拒绝，归档记录与文件都保留
  const rolled = await direct.call('GET', '/api/state');
  assert.equal(rolled.status, 200);
  assert.equal(rolled.body.data.rounds.length, 2);
  assert.equal(rolled.body.data.records.length, 1);
  assert.equal(rolled.body.data.records[0].roundId, 'round_initial');
  const beforeRolledDelete = docSnapshot(direct);
  const rejectedArchived = await direct.call('POST', '/api/delete', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: rolled.body.rev },
  });
  assert.equal(rejectedArchived.status, 400);
  assert.equal(rejectedArchived.body.code, 'NON_COMPETING_NIGHT');
  assert.deepEqual(docSnapshot(direct), beforeRolledDelete);
  assert.equal(direct.cloud.files.size, 1);

  // 新周开放期内撤回新周不存在的记录：窗口通过后查无记录，404
  const ghost = await direct.call('POST', '/api/delete', {
    body: { playerId: 'moyu', nightDate: '2026-12-27', baseRev: beforeRolledDelete.rev },
  });
  assert.equal(ghost.status, 404);
  assert.equal(ghost.body.code, 'NOT_FOUND');
});

test('旧局 startNight=null：按最早记录夜锚定并一次性归档，历史记录保留、旧局可兑现、新周不借旧票', async () => {
  const s = setup();
  const submitted = await s.call('POST', '/api/evidence', { body: evidenceBody() });
  assert.equal(submitted.status, 200);
  markActiveRoundLegacy(s, '2026-12-24T03:00:00.000Z'); // createdAt 晚于记录夜 2026-12-23
  const legacy = docSnapshot(s);
  assert.equal(legacy.data.rounds[0].startNight, null);
  assert.equal(validateLedgerData(legacy.data), null, '旧局 null 仍通过校验');
  const legacyFileId = s.getDoc().evidenceFiles[legacy.data.records[0].evidence.id];

  // 未到 nextStartInstant：GET 只回填稳定锚点（最早记录夜 12-23 所在周的周日 12-20）并落库一次
  const backfilled = await s.call('GET', '/api/state');
  assert.equal(backfilled.status, 200, JSON.stringify(backfilled.body));
  assert.equal(backfilled.body.rev, legacy.rev + 1);
  assert.equal(backfilled.body.data.rounds.length, 1);
  assert.equal(backfilled.body.data.rounds[0].startNight, '2026-12-20');
  assert.equal(backfilled.body.data.rounds[0].closedAt, null);
  assert.equal(s.getDoc().data.rounds[0].startNight, '2026-12-20', '锚点已落库');
  assert.equal(validateLedgerData(s.getDoc().data), null);
  const afterBackfill = docSnapshot(s);
  const again = await s.call('GET', '/api/state');
  assert.equal(again.body.rev, afterBackfill.rev, '锚点回填只写一次，不重复递增 rev');
  assert.deepEqual(again.body.data, afterBackfill.data);

  // 到达锚点周的 nextStartInstant：封存旧局并开启当前周
  s.setNow(NEXT_SUNDAY_1805);
  const rolled = await s.call('GET', '/api/state');
  assert.equal(rolled.status, 200, JSON.stringify(rolled.body));
  assert.equal(rolled.body.rev, afterBackfill.rev + 1);
  assert.equal(rolled.body.data.rounds.length, 2);
  assert.equal(rolled.body.data.records.length, 1);
  const oldRound = rolled.body.data.rounds.find((r) => r.id === 'round_initial');
  const newRound = rolled.body.data.rounds.find((r) => r.id === rolled.body.data.activeRoundId);
  assert.ok(oldRound && newRound && newRound.id !== oldRound.id);
  assert.equal(oldRound.startNight, '2026-12-20');
  assert.equal(oldRound.closedAt, NEXT_SUNDAY_1805);
  assert.equal(newRound.startNight, '2026-12-27');
  assert.equal(newRound.number, 2);
  assert.equal(newRound.closedAt, null);
  assert.equal(rolled.body.data.records[0].roundId, 'round_initial', '旧记录仍归旧局，不拆不丢');
  assert.equal(validateLedgerData(rolled.body.data), null);
  const rolledRev = rolled.body.rev;
  const stableAgain = await s.call('GET', '/api/state');
  assert.equal(stableAgain.body.rev, rolledRev, '归档后再次访问不重复建周');

  // 旧局（已归档）有比拼夜记录：仍可兑现饭票
  const oldRedeem = await currentPlay(s, { action: 'redeem', playerId: 'moyu', roundId: 'round_initial' });
  assert.equal(oldRedeem.status, 200, JSON.stringify(oldRedeem.body));
  const redeemedOld = oldRedeem.body.data.rounds.find((r) => r.id === 'round_initial');
  assert.equal(redeemedOld.play.meal.redeemedBy, 'moyu');
  assert.equal(oldRedeem.body.data.rounds.find((r) => r.id === newRound.id).play, undefined);
  assert.equal(validateLedgerData(oldRedeem.body.data), null);

  // 新周没有任何凭证：到了新周周末封账期，menu / redeem 仍不得借用旧周凭证
  s.setNow('2027-01-01T10:01:00.000Z'); // 2027-01-01 周五 18:01 北京（新周 weekend_closed）
  const beforeNewWeek = docSnapshot(s);
  for (const payload of [{ action: 'menu', dish: 'hotpot' }, { action: 'redeem' }]) {
    const res = await currentPlay(s, payload); // 默认 roundId 为当前活动周
    assert.equal(res.status, 400, `${payload.action}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.code, 'VALIDATION');
  }
  assert.deepEqual(docSnapshot(s), beforeNewWeek);
  assert.equal(s.getDoc().data.rounds.length, 2, '新周封账期间不额外建周');
  assert.equal(s.cloud.files.has(legacyFileId), true, '旧文件仍由旧局记录引用，不能被清理');
});

test('旧局 startNight=null：空局按 createdAt 锚定、跨多周只建一个当前周、记录早于 createdAt/过旧 createdAt 也能归档', async () => {
  // 空旧局 createdAt 周三 2026-12-23：锚点周日 2026-12-20，12-24 回填，12-27 18:05 归档
  const empty = setup({
    now: '2026-12-24T03:00:00.000Z',
    data: legacyLedgerData('2026-12-23T03:00:00.000Z'),
  });
  const emptyBefore = docSnapshot(empty);
  assert.equal(validateLedgerData(emptyBefore.data), null);
  const emptyBackfill = await empty.call('GET', '/api/state');
  assert.equal(emptyBackfill.status, 200, JSON.stringify(emptyBackfill.body));
  assert.equal(emptyBackfill.body.rev, emptyBefore.rev + 1);
  assert.equal(emptyBackfill.body.data.rounds[0].startNight, '2026-12-20');
  assert.equal(emptyBackfill.body.data.rounds[0].closedAt, null);
  empty.setNow(NEXT_SUNDAY_1805);
  const emptyRolled = await empty.call('GET', '/api/state');
  assert.equal(emptyRolled.status, 200, JSON.stringify(emptyRolled.body));
  assert.equal(emptyRolled.body.data.rounds.length, 2);
  const emptyOld = emptyRolled.body.data.rounds.find((r) => r.id === 'round_initial');
  const emptyNew = emptyRolled.body.data.rounds.find((r) => r.id === emptyRolled.body.data.activeRoundId);
  assert.equal(emptyOld.startNight, '2026-12-20');
  assert.equal(emptyOld.closedAt, NEXT_SUNDAY_1805);
  assert.equal(emptyNew.startNight, '2026-12-27');
  assert.equal(emptyNew.number, 2);
  assert.equal(emptyRolled.body.data.records.length, 0);
  assert.equal(validateLedgerData(emptyRolled.body.data), null);
  empty.setNow('2027-01-01T10:01:00.000Z'); // 新周周末封账期
  for (const roundId of ['round_initial', emptyNew.id]) {
    for (const payload of [{ action: 'menu', dish: 'hotpot' }, { action: 'redeem' }]) {
      const res = await currentPlay(empty, payload, { roundId });
      assert.equal(res.status, 400, `${roundId} ${payload.action}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.code, 'VALIDATION');
    }
  }

  // 空旧局 createdAt 很久以前（2026-11-01 周日 11:00 北京，18:00 前仍属上一周）：首次 GET 直接归档，
  // 只新建一个当前周，锚点为 2026-10-25 周日，number 按周差递增
  const oldEmpty = setup({
    now: BEIJING_1100,
    data: legacyLedgerData('2026-11-01T03:00:00.000Z'),
  });
  const oldRolled = await oldEmpty.call('GET', '/api/state');
  assert.equal(oldRolled.status, 200, JSON.stringify(oldRolled.body));
  assert.equal(oldRolled.body.data.rounds.length, 2, '跨多周只新建一个当前周');
  const oldArchived = oldRolled.body.data.rounds.find((r) => r.id === 'round_initial');
  const oldCurrent = oldRolled.body.data.rounds.find((r) => r.id === oldRolled.body.data.activeRoundId);
  assert.equal(oldArchived.startNight, '2026-10-25');
  assert.equal(oldArchived.closedAt, BEIJING_1100.toISOString());
  assert.equal(oldCurrent.startNight, '2026-12-20');
  assert.equal(oldCurrent.number, 9); // (2026-12-20 - 2026-10-25) / 7 天 = 8 周；1 + 8 = 9
  assert.equal(validateLedgerData(oldRolled.body.data), null);

  // 记录早于 createdAt：记录夜 2026-12-15（周二），createdAt 却是 12-24；锚点取 2026-12-13 并立即归档
  const early = setup({ now: '2026-12-16T03:00:00.000Z' }); // 周三 11:00，可交周二夜 12-15
  const earlyRecord = await early.call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2026-12-15', clock: '01:26' }),
  });
  assert.equal(earlyRecord.status, 200, JSON.stringify(earlyRecord.body));
  markActiveRoundLegacy(early, '2026-12-24T03:00:00.000Z');
  assert.equal(validateLedgerData(early.getDoc().data), null);
  early.setNow(BEIJING_1100);
  const earlyRolled = await early.call('GET', '/api/state');
  assert.equal(earlyRolled.status, 200, JSON.stringify(earlyRolled.body));
  const earlyArchived = earlyRolled.body.data.rounds.find((r) => r.id === 'round_initial');
  const earlyCurrent = earlyRolled.body.data.rounds.find((r) => r.id === earlyRolled.body.data.activeRoundId);
  assert.equal(earlyArchived.startNight, '2026-12-13', '锚点为最早记录夜所在周的周日，早于记录与 createdAt');
  assert.equal(earlyArchived.closedAt, BEIJING_1100.toISOString());
  assert.equal(earlyRolled.body.data.records.length, 1);
  assert.equal(earlyRolled.body.data.records[0].roundId, 'round_initial');
  assert.equal(earlyCurrent.startNight, '2026-12-20');
  assert.equal(earlyCurrent.number, 2);
  assert.equal(validateLedgerData(earlyRolled.body.data), null);
});

test('startNight 校验：非 null 必须是周日；旧局无效/过旧锚点不崩溃也不写库', () => {
  const base = createInitialData(BEIJING_1100, 'round_initial');
  assert.equal(validateLedgerData(base), null);
  for (const bad of ['2026-12-23', '2026-12-25', '2026-12-26']) { // 周三 / 周五 / 周六
    const data = { ...base, rounds: [{ ...base.rounds[0], startNight: bad }] };
    assert.match(validateLedgerData(data) || '', /周日/, `${bad} 应因不是周日被拒绝`);
  }
  for (const bad of ['2026-02-30', 'not-a-date', '']) {
    const data = { ...base, rounds: [{ ...base.rounds[0], startNight: bad }] };
    assert.equal(typeof validateLedgerData(data), 'string');
  }
  // 合法周日接受；null 旧局仍兼容
  for (const good of ['2026-12-20', '2026-12-27', '2027-01-03']) {
    const data = { ...base, rounds: [{ ...base.rounds[0], startNight: good }] };
    assert.equal(validateLedgerData(data), null, `${good} 是周日`);
  }
  const legacyData = legacyLedgerData();
  assert.equal(validateLedgerData(legacyData), null);

  // 无效 createdAt 的空旧局：ensure 不崩溃、原样返回
  const invalidCreated = { ...legacyData, rounds: [{ ...legacyData.rounds[0], createdAt: 'not-a-date' }] };
  const invalidResult = ensureWeeklyRounds(invalidCreated, new Date('2027-01-12T03:00:00.000Z'), () => 'unused');
  assert.equal(invalidResult.changed, false);
  assert.equal(invalidResult.data, invalidCreated);

  // 过旧记录（1970-01-01 周四，周日锚点 1969-12-28 非法）：ensure 不崩溃、原样返回，不写非法 startNight
  const oldRecordData = {
    ...legacyData,
    records: [{
      id: 'rec_old', roundId: 'round_initial', playerId: 'moyu', nightDate: '1970-01-01',
      sleptAt: '1970-01-01T01:00', createdAt: '1970-01-02T00:00:00.000Z', updatedAt: '1970-01-02T00:00:00.000Z',
      evidence: {
        id: 'ev_0000000000000000', sha256: 'a'.repeat(64), mime: 'image/jpeg', bytes: 1,
        width: 1, height: 1, submittedAt: '1970-01-02T00:00:00.000Z',
      },
    }],
  };
  const oldResult = ensureWeeklyRounds(oldRecordData, new Date('2027-01-12T03:00:00.000Z'), () => 'unused');
  assert.equal(oldResult.changed, false);
  assert.equal(oldResult.data, oldRecordData);

  // 空旧局 createdAt 为 1969-12-31：锚点夹到最早合法周日 1970-01-04，立即归档并生成合法新周
  const ancient = { ...legacyData, rounds: [{ ...legacyData.rounds[0], createdAt: '1969-12-31T00:00:00.000Z' }] };
  const ancientResult = ensureWeeklyRounds(ancient, new Date('2026-12-27T10:00:00.000Z'), () => 'round_next');
  assert.equal(ancientResult.changed, true);
  const ancientOld = ancientResult.data.rounds.find((round) => round.id === 'round_initial');
  assert.equal(ancientOld.startNight, '1970-01-04');
  assert.equal(ancientOld.closedAt, '2026-12-27T10:00:00.000Z');
  assert.equal(validateLedgerData(ancientResult.data), null);

  // 非周日 startNight 的存储数据：校验拒绝，ensure 按旧局规则重新锚定回周日并可自愈
  const nonSunday = { ...base, rounds: [{ ...base.rounds[0], startNight: '2026-12-23' }] };
  assert.match(validateLedgerData(nonSunday) || '', /周日/);
  const healed = ensureWeeklyRounds(nonSunday, new Date(BEIJING_1100), () => 'unused');
  assert.equal(healed.changed, true);
  assert.equal(healed.data.rounds[0].startNight, '2026-12-20');
  assert.equal(healed.data.rounds[0].closedAt, null);
  assert.equal(validateLedgerData(healed.data), null);
});

test('WebP 校验：接受真实 VP8 / VP8L / VP8X 样本，拒绝假魔数、未知块、截断与非法头', async () => {
  const valid = [
    ['真实 VP8（有损）', Buffer.from(REAL_WEBP.lossy, 'base64')],
    ['真实 VP8L（无损，奇数块长含填充）', Buffer.from(REAL_WEBP.lossless, 'base64')],
    ['真实 VP8X+VP8+EXIF 扩展', Buffer.from(REAL_WEBP.extended, 'base64')],
    ['最小 VP8 结构样本', riffWebp([riffWebpChunk('VP8 ', tinyVp8Payload())])],
    ['最小 VP8X+VP8 结构样本', riffWebp([
      riffWebpChunk('VP8X', tinyVp8xPayload(0x00)),
      riffWebpChunk('VP8 ', tinyVp8Payload()),
    ])],
    ['最小 VP8X+VP8L 结构样本', riffWebp([
      riffWebpChunk('VP8X', tinyVp8xPayload(0x10)),
      riffWebpChunk('VP8L', Buffer.from([0x2f, 0x00, 0x00, 0x00, 0x00])),
    ])],
  ];
  for (const [label, bytes] of valid) {
    const s = setup();
    const res = await s.call('POST', '/api/evidence', webpEvidence(bytes));
    assert.equal(res.status, 200, `${label}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.data.records.length, 1);
    assert.equal(res.body.data.records[0].evidence.mime, 'image/webp');
    assert.equal(res.body.data.records[0].evidence.bytes, bytes.length);
    assert.equal(s.cloud.files.size, 1);
    assert.equal(validateLedgerData(s.getDoc().data), null);
  }

  const fakeMagic = Buffer.alloc(64, 0x41);
  fakeMagic.write('RIFF', 0, 'ascii');
  fakeMagic.writeUInt32LE(56, 4);
  fakeMagic.write('WEBP', 8, 'ascii');
  fakeMagic.write('<script>', 20, 'ascii');

  const vp8lChunk = riffWebp([riffWebpChunk('VP8L', Buffer.from([0x2f, 0x00, 0x00, 0x00, 0x00]))]);
  const cut = Buffer.from(vp8lChunk.subarray(0, vp8lChunk.length - 1));
  cut.writeUInt32LE(cut.length - 8, 4); // RIFF 长度同步缩短，但 VP8L 块声明长度仍越界

  const oddNoPad = (() => {
    const chunk = Buffer.alloc(8 + 5); // 声明 size=5，但没有补齐的 1 字节 pad
    chunk.write('VP8L', 0, 4, 'ascii');
    chunk.writeUInt32LE(5, 4);
    Buffer.from([0x2f, 0x00, 0x00, 0x00, 0x00]).copy(chunk, 8);
    const file = Buffer.alloc(12 + chunk.length);
    file.write('RIFF', 0, 'ascii');
    file.writeUInt32LE(4 + chunk.length, 4);
    file.write('WEBP', 8, 'ascii');
    chunk.copy(file, 12);
    return file;
  })();

  const badVp8xReserved = tinyVp8xPayload(0x00);
  badVp8xReserved[1] = 1;
  const nonKeyframeVp8 = tinyVp8Payload();
  nonKeyframeVp8[0] |= 1;
  const badStartCodeVp8 = tinyVp8Payload();
  badStartCodeVp8[3] = 0x00;
  const badVp8xSize = Buffer.alloc(9);
  const invalid = [
    ['假魔数 + 任意载荷（含 <script>）', fakeMagic],
    ['只有 RIFF/WEBP 空容器', Buffer.from('UklGRgQAAABXRUJQ', 'base64')],
    ['未知 chunk JUNK', riffWebp([riffWebpChunk('JUNK', Buffer.from([0x2f, 0, 0, 0, 0]))])],
    ['块声明长度越界/截断', cut],
    ['奇数块缺少对齐填充', oddNoPad],
    ['VP8 起始码错误', riffWebp([riffWebpChunk('VP8 ', badStartCodeVp8)])],
    ['VP8 非关键帧', riffWebp([riffWebpChunk('VP8 ', nonKeyframeVp8)])],
    ['VP8X flags 保留位非 0', riffWebp([riffWebpChunk('VP8X', tinyVp8xPayload(0x40)), riffWebpChunk('VP8 ', tinyVp8Payload())])],
    ['VP8X 保留字节非 0', riffWebp([riffWebpChunk('VP8X', badVp8xReserved), riffWebpChunk('VP8 ', tinyVp8Payload())])],
    ['VP8X 长度不是 10', riffWebp([riffWebpChunk('VP8X', badVp8xSize), riffWebpChunk('VP8 ', tinyVp8Payload())])],
    ['只有 VP8X 没有图像块', riffWebp([riffWebpChunk('VP8X', tinyVp8xPayload(0)), riffWebpChunk('EXIF', Buffer.from('MM'))])],
    ['简单格式夹带额外块', riffWebp([riffWebpChunk('VP8L', Buffer.from([0x2f, 0, 0, 0, 0])), riffWebpChunk('EXIF', Buffer.from('MM'))])],
    ['VP8L 版本位非 0', riffWebp([riffWebpChunk('VP8L', Buffer.from([0x2f, 0x00, 0x00, 0x00, 0x20]))])],
  ];
  for (const [label, bytes] of invalid) {
    const s = setup();
    const before = JSON.stringify(s.getDoc());
    const res = await s.call('POST', '/api/evidence', webpEvidence(bytes));
    assert.equal(res.status, 400, `${label}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.code, 'VALIDATION', label);
    assert.equal(JSON.stringify(s.getDoc()), before, `${label} 不得写库`);
    assert.equal(s.cloud.files.size, 0, `${label} 不得上传云文件`);
  }
});

test('真实 PNG / JPEG 样本仍正常入账（图片解析改动不误伤既有合法格式）', async () => {
  for (const [label, bytes, mime, ext] of [
    ['PNG', Buffer.from(REAL_PNG, 'base64'), 'image/png', 'png'],
    ['JPEG', Buffer.from(REAL_JPEG, 'base64'), 'image/jpeg', 'jpg'],
  ]) {
    const s = setup();
    const res = await s.call('POST', '/api/evidence', {
      rawBody: bytes,
      contentType: mime,
      query: {
        roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-23', clock: '01:26',
        width: '2', height: '2',
      },
    });
    assert.equal(res.status, 200, `${label}: ${JSON.stringify(res.body)}`);
    const record = res.body.data.records[0];
    assert.equal(record.evidence.mime, mime);
    assert.equal(record.evidence.bytes, bytes.length);
    assert.equal(s.cloud.files.size, 1);
    assert.equal([...s.cloud.files.keys()][0].includes(`.${ext}?v=`), true);
    assert.equal(validateLedgerData(s.getDoc().data), null);
  }
});

test('待删队列有界限流：删除持续失败最多积累上限条，超限拒绝新替换/撤回且不留孤儿文件；恢复后分批清空', async () => {
  const s = setup();
  await s.call('POST', '/api/evidence', { body: evidenceBody() });
  const originalDeleteFile = s.cloud.deleteFile.bind(s.cloud);
  let failDeletes = true;
  let deleteCalls = 0;
  s.cloud.deleteFile = async (args) => {
    deleteCalls += 1;
    if (failDeletes) return { fileList: args.fileList.map((fileID) => ({ fileID, code: 'MOCK_FAIL' })) };
    return originalDeleteFile(args);
  };

  // 删除通道持续失败：连续换图直到队列达到上限
  for (let index = 0; index < MAX_PENDING_DELETES; index += 1) {
    const replaced = await s.call('POST', '/api/evidence', {
      body: evidenceBody({ clock: '01:26', imageBuffer: fakeJpeg(512 + (index % 17), 0x20 + (index % 40)) }),
    });
    assert.equal(replaced.status, 200, `第 ${index + 1} 次替换: ${JSON.stringify(replaced.body)}`);
  }
  assert.equal(s.getDoc().pendingDeletes.length, MAX_PENDING_DELETES);
  assert.equal(s.getDoc().data.records.length, 1);
  assert.equal(s.cloud.files.size, MAX_PENDING_DELETES + 1);

  // 队列满时替换凭证：在上传前被拒，绝不产生新云文件/孤儿文件
  const fullBefore = docSnapshot(s);
  const uploadsBefore = s.cloud.uploadSeq;
  const fullReplace = await s.call('POST', '/api/evidence', {
    body: evidenceBody({ clock: '01:40', imageBuffer: fakeJpeg(640, 0x77) }),
  });
  assert.equal(fullReplace.status, 503);
  assert.equal(fullReplace.body.code, 'SERVER');
  assert.equal(s.cloud.uploadSeq, uploadsBefore, '队列满时不得上传新截图');
  assert.equal(s.cloud.files.size, MAX_PENDING_DELETES + 1, '没有留下刚上传的孤儿文件');
  assert.deepEqual(docSnapshot(s), fullBefore, '记录/队列/rev 不变');

  // 队列满时撤回：同样被拒且不删图、不写库
  const fullDelete = await s.call('POST', '/api/delete', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: fullBefore.rev },
  });
  assert.equal(fullDelete.status, 503);
  assert.equal(fullDelete.body.code, 'SERVER');
  assert.deepEqual(docSnapshot(s), fullBefore);
  assert.equal(s.cloud.files.size, MAX_PENDING_DELETES + 1);

  // 失败即停：存储仍故障时，一次 GET 只尝试 1 次删除，不再串行尝试 50 次
  const callsBeforeFailingGet = deleteCalls;
  const failingState = await s.call('GET', '/api/state');
  assert.equal(failingState.status, 200);
  assert.equal(deleteCalls - callsBeforeFailingGet, 1, '删除失败后本轮立即停止');
  assert.equal(s.getDoc().pendingDeletes.length, MAX_PENDING_DELETES);

  // 恢复后：每次请求最多清理 MAX_DELETES_PER_REQUEST 条，有限次请求后清空且只剩当前凭证文件
  failDeletes = false;
  let requests = 0;
  let previousLeft = MAX_PENDING_DELETES;
  while (s.getDoc().pendingDeletes.length > 0 && requests < MAX_PENDING_DELETES + 5) {
    const callsBefore = deleteCalls;
    const state = await s.call('GET', '/api/state');
    assert.equal(state.status, 200);
    requests += 1;
    const left = s.getDoc().pendingDeletes.length;
    const removed = previousLeft - left;
    assert.ok(removed > 0, '恢复后每次请求都应清理至少一条');
    assert.ok(removed <= MAX_DELETES_PER_REQUEST, `单请求清理 ${removed} 条不应超过上限 ${MAX_DELETES_PER_REQUEST}`);
    assert.ok(deleteCalls - callsBefore <= MAX_DELETES_PER_REQUEST, '单请求删除尝试次数有上限');
    previousLeft = left;
  }
  assert.equal(s.getDoc().pendingDeletes.length, 0);
  assert.ok(requests <= Math.ceil(MAX_PENDING_DELETES / MAX_DELETES_PER_REQUEST) + 1);
  assert.equal(s.cloud.files.size, 1, '队列中的旧文件全部删除，只剩当前凭证');
  const settled = await s.call('GET', '/api/state');
  assert.equal(settled.body.rev, s.getDoc().rev);
  assert.deepEqual(settled.body.data, s.getDoc().data);

  // 恢复后正常替换与撤回：单条旧文件立即清掉，不残留队列
  const normalReplace = await s.call('POST', '/api/evidence', {
    body: evidenceBody({ clock: '01:50', imageBuffer: fakeJpeg(660, 0x78) }),
  });
  assert.equal(normalReplace.status, 200, JSON.stringify(normalReplace.body));
  assert.equal(s.getDoc().pendingDeletes.length, 0);
  assert.equal(s.cloud.files.size, 1);
  const normalDelete = await s.call('POST', '/api/delete', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: normalReplace.body.rev },
  });
  assert.equal(normalDelete.status, 200, JSON.stringify(normalDelete.body));
  assert.equal(normalDelete.body.data.records.length, 0);
  assert.equal(s.getDoc().pendingDeletes.length, 0);
  assert.equal(s.cloud.files.size, 0);
});

test('旧归档局 startNight 非周日/缺失：读取和写入都会规范化自愈，不再让整本账本 500', async () => {
  const s = setup();
  const doc = s.getDoc();
  const legacyRecord = {
    id: 'rec_legacy', roundId: 'round_legacy_thu', playerId: 'moyu', nightDate: '2026-12-18',
    sleptAt: '2026-12-19T01:00', createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
    evidence: {
      id: 'ev_0000000000000001', sha256: 'a'.repeat(64), mime: 'image/jpeg', bytes: 64,
      width: 10, height: 10, submittedAt: '2026-12-19T01:00:00.000Z',
    },
  };
  doc.data = {
    schemaVersion: 1,
    activeRoundId: 'round_initial',
    rounds: [
      {
        id: 'round_legacy_thu', number: 1, createdAt: '2026-12-03T03:00:00.000Z',
        closedAt: '2026-12-17T03:00:00.000Z', startNight: '2026-12-17', // 旧版 round/new 写入的周四日期
      },
      {
        id: 'round_legacy_missing', number: 2, createdAt: '2026-12-10T03:00:00.000Z',
        closedAt: '2026-12-18T03:00:00.000Z', // 早期文档缺失 startNight 字段
      },
      { ...doc.data.rounds[0], number: 3 },
    ],
    records: [legacyRecord],
  };
  assert.match(validateLedgerData(doc.data) || '', /周日/);

  const healed = await s.call('GET', '/api/state');
  assert.equal(healed.status, 200, JSON.stringify(healed.body));
  assert.equal(healed.body.rev, 2, '规范化只写一次');
  const thu = healed.body.data.rounds.find((round) => round.id === 'round_legacy_thu');
  const missing = healed.body.data.rounds.find((round) => round.id === 'round_legacy_missing');
  const active = healed.body.data.rounds.find((round) => round.id === 'round_initial');
  assert.equal(thu.startNight, '2026-12-13', '非周日旧日期收敛到所在自然周的周日');
  assert.equal(missing.startNight, null, '缺失字段显式写成 null，沿用旧周兼容语义');
  assert.equal(active.startNight, '2026-12-20', '当前周不受影响');
  assert.deepEqual(healed.body.data.records, [legacyRecord], '历史记录原样保留');
  assert.equal(validateLedgerData(healed.body.data), null);

  const stable = await s.call('GET', '/api/state');
  assert.equal(stable.body.rev, healed.body.rev, '修复后再次读取不再写库');

  // 旧版归档局唯一记录在周五（非比拼夜）：规范化后不再被当成有比拼夜凭证，不能领饭票
  const beforeRedeem = docSnapshot(s);
  const redeemLegacy = await s.call('POST', '/api/play', {
    body: { action: 'redeem', playerId: 'moyu', roundId: 'round_legacy_thu', baseRev: healed.body.rev },
  });
  assert.equal(redeemLegacy.status, 400, JSON.stringify(redeemLegacy.body));
  assert.equal(redeemLegacy.body.code, 'VALIDATION');
  assert.deepEqual(docSnapshot(s), beforeRedeem);

  // 修复后普通写接口恢复可用
  const played = await s.call('POST', '/api/play', {
    body: { action: 'sticker', playerId: 'moyu', roundId: 'round_initial', baseRev: healed.body.rev, sticker: 'early-sleep' },
  });
  assert.equal(played.status, 200, JSON.stringify(played.body));
  assert.equal(played.body.rev, healed.body.rev + 1);
  assert.equal(validateLedgerData(played.body.data), null);

  // 不先 GET，直接写也能在 transform 内自愈（修前该请求 500：写入前校验失败：局起始夜无效或不是周日）
  const direct = setup();
  const directDoc = direct.getDoc();
  directDoc.data = {
    ...directDoc.data,
    rounds: [
      {
        id: 'round_legacy_thu', number: 1, createdAt: '2026-12-03T03:00:00.000Z',
        closedAt: '2026-12-17T03:00:00.000Z', startNight: '2026-12-17',
      },
      { ...directDoc.data.rounds[0], number: 2 },
    ],
  };
  assert.match(validateLedgerData(directDoc.data) || '', /周日/);
  const directPlay = await direct.call('POST', '/api/play', {
    body: { action: 'sticker', playerId: 'moyu', roundId: 'round_initial', baseRev: 1, sticker: 'wait-you' },
  });
  assert.equal(directPlay.status, 200, JSON.stringify(directPlay.body));
  const directHealed = directPlay.body.data.rounds.find((round) => round.id === 'round_legacy_thu');
  assert.equal(directHealed.startNight, '2026-12-13');
  assert.equal(validateLedgerData(directPlay.body.data), null);
});

test('图片结构校验：拒绝无帧头/零尺寸 JPEG 与无 IDAT/非法 IHDR 的 PNG，合法样本仍通过', async () => {
  // 修前可通过的伪造壳：只有 SOI + 2 字节 APP0 + 合法长度 SOS + 任意填充 + EOI，没有 SOF 帧头
  const noFrame = Buffer.alloc(64, 0x41);
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00])
    .copy(noFrame, 0);
  noFrame[62] = 0xff;
  noFrame[63] = 0xd9;

  // 有 SOF 但宽高为 0
  const zeroDims = fakeJpeg();
  zeroDims.writeUInt16BE(0, 25);
  zeroDims.writeUInt16BE(0, 27);

  // 有 COF 但 SOS 段声明长度与分量数不匹配
  const badSosLen = fakeJpeg();
  badSosLen[42] = 0x0d;

  // 有 SOF/SOS 但 SOS 头后没有任何扫描数据，直接 EOI
  const noScanData = Buffer.concat([fakeJpeg().subarray(0, 53), Buffer.from([0xff, 0xd9])]);

  // 合法 IHDR 但没有 IDAT，仅用 tEXt 撑过 57 字节下限
  const noIdat = makePng({ withIdat: false, withText: true });
  const zeroPng = makePng({ width: 0, height: 0 });
  const badDepthPng = makePng({ bitDepth: 3 });
  const badColorPng = makePng({ colorType: 5 });
  const badInterlacePng = makePng({ interlace: 2 });

  assert.equal(detectImage(makePng()).mime, 'image/png');
  assert.equal(detectImage(fakeJpeg()).mime, 'image/jpeg');

  const invalid = [
    ['JPEG 无 SOF 帧头', 'image/jpeg', noFrame],
    ['JPEG 帧头宽高为 0', 'image/jpeg', zeroDims],
    ['JPEG SOS 段长度不匹配', 'image/jpeg', badSosLen],
    ['JPEG 没有任何扫描数据', 'image/jpeg', noScanData],
    ['PNG 没有 IDAT', 'image/png', noIdat],
    ['PNG IHDR 宽高为 0', 'image/png', zeroPng],
    ['PNG 非法位深', 'image/png', badDepthPng],
    ['PNG 非法颜色类型', 'image/png', badColorPng],
    ['PNG 非法交错方式', 'image/png', badInterlacePng],
  ];
  for (const [label, contentType, bytes] of invalid) {
    assert.equal(detectImage(bytes), null, `${label} 不应被识别为图片`);
    const s = setup();
    const before = docSnapshot(s);
    const res = await s.call('POST', '/api/evidence', {
      rawBody: bytes,
      contentType,
      query: {
        roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-23', clock: '01:26',
        width: '1170', height: '2532',
      },
    });
    assert.equal(res.status, 400, `${label}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.code, 'VALIDATION', label);
    assert.deepEqual(docSnapshot(s), before, `${label} 不得写库`);
    assert.equal(s.cloud.files.size, 0, `${label} 不得上传云文件`);
  }
});

test('截图可选：JSON 只交时间即可入账，可改时间/撤回/之后补图，旧有图接口保持原样', async () => {
  const textRequest = (overrides = {}) => ({
    contentType: 'application/json',
    rawBody: JSON.stringify({
      roundId: 'round_initial',
      playerId: 'moyu',
      nightDate: '2026-12-23',
      clock: '01:26',
      ...overrides,
    }),
  });
  const s = setup();
  const created = await s.call('POST', '/api/evidence', textRequest());
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.rev, 2);
  assert.equal(created.body.data.records.length, 1);
  const noPhoto = created.body.data.records[0];
  assert.equal(noPhoto.evidence, null, '没交图要明确保存 evidence=null');
  assert.equal(noPhoto.sleptAt, '2026-12-24T01:26');
  assert.equal(noPhoto.createdAt, BEIJING_1100.toISOString());
  assert.equal(noPhoto.updatedAt, BEIJING_1100.toISOString());
  assert.equal(s.cloud.uploadSeq, 0, '无图提交不得调用云存储上传');
  assert.equal(s.cloud.files.size, 0);
  assert.deepEqual(s.getDoc().evidenceFiles, {});
  assert.deepEqual(s.getDoc().pendingDeletes, []);
  assert.equal(validateLedgerData(created.body.data), null);
  assert.equal(created.raw.includes('evidenceFiles'), false);
  assert.equal('fileId' in (created.body.data.records[0].evidence || {}), false);

  // 只改时间：仍保留 evidence=null 与首次记时 createdAt，入睡时间/过点按新值算。
  const edited = await s.call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', clock: '00:40', baseRev: created.body.rev },
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const editedRecord = edited.body.data.records[0];
  assert.equal(editedRecord.evidence, null);
  assert.equal(editedRecord.sleptAt, '2026-12-24T00:40');
  assert.equal(editedRecord.createdAt, BEIJING_1100.toISOString());
  assert.equal(s.cloud.uploadSeq, 0);
  assert.equal(validateLedgerData(edited.body.data), null);

  // 之后想起来还能补图：原记录身份/createdAt 不变，新证据挂上原记录并写入云文件。
  s.setNow('2026-12-24T10:05:00.000Z'); // 周四 18:05 北京，仍开放，可补交昨夜
  const attached = await s.call('POST', '/api/evidence', {
    body: evidenceBody({ clock: '00:40', imageBuffer: fakeJpeg(1300, 0x68) }),
  });
  assert.equal(attached.status, 200, JSON.stringify(attached.body));
  const withPhoto = attached.body.data.records[0];
  assert.equal(attached.body.data.records.length, 1);
  assert.equal(withPhoto.id, editedRecord.id);
  assert.equal(withPhoto.createdAt, BEIJING_1100.toISOString());
  assert.equal(withPhoto.updatedAt, '2026-12-24T10:05:00.000Z');
  assert.equal(withPhoto.evidence.mime, 'image/jpeg');
  assert.equal(withPhoto.evidence.submittedAt, '2026-12-24T10:05:00.000Z');
  assert.equal(s.cloud.uploadSeq, 1);
  assert.equal(Object.keys(s.getDoc().evidenceFiles).length, 1);
  assert.equal(s.getDoc().pendingDeletes.length, 0, '无图记录补图没有旧图可删');
  assert.equal(validateLedgerData(attached.body.data), null);

  // 有图后仍可只改时间（JSON 时间更新会保留已有证据）；之后删记录才删对应云文件。
  const editedAgain = await s.call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', clock: '00:45', baseRev: attached.body.rev },
  });
  assert.equal(editedAgain.status, 200);
  assert.deepEqual(editedAgain.body.data.records[0].evidence, withPhoto.evidence);
  assert.equal(editedAgain.body.data.records[0].sleptAt, '2026-12-24T00:45');
  const removed = await s.call('POST', '/api/delete', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', baseRev: editedAgain.body.rev },
  });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.data.records.length, 0);
  assert.deepEqual(s.getDoc().evidenceFiles, {});
  assert.deepEqual(s.getDoc().pendingDeletes, []);
  assert.equal(s.cloud.files.size, 0);
});

test('截图可选：无图记录改时间后可直接撤回；窗口/参数校验与有图路径一致且不产生孤儿', async () => {
  const request = (overrides = {}) => ({
    contentType: 'application/json',
    rawBody: JSON.stringify({
      roundId: 'round_initial', playerId: 'owen', nightDate: '2026-12-23', clock: '00:30', ...overrides,
    }),
  });
  const s = setup();
  const created = await s.call('POST', '/api/evidence', request());
  assert.equal(created.status, 200);
  assert.equal(created.body.data.records[0].evidence, null);
  const edited = await s.call('POST', '/api/update-time', {
    body: { playerId: 'owen', nightDate: '2026-12-23', clock: '00:50', baseRev: created.body.rev },
  });
  assert.equal(edited.status, 200);
  const removed = await s.call('POST', '/api/delete', {
    body: { playerId: 'owen', nightDate: '2026-12-23', baseRev: edited.body.rev },
  });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.data.records.length, 0);
  assert.deepEqual(s.getDoc().evidenceFiles, {});
  assert.deepEqual(s.getDoc().pendingDeletes, []);
  assert.equal(s.cloud.uploadSeq, 0);
  assert.equal(s.cloud.files.size, 0);

  const beforeBad = docSnapshot(s);
  const missingClock = await s.call('POST', '/api/evidence', request({ clock: '' }));
  assert.equal(missingClock.status, 400);
  assert.equal(missingClock.body.code, 'VALIDATION');
  const wrongDate = await s.call('POST', '/api/evidence', request({ nightDate: '2026-12-24', clock: '10:00' }));
  assert.equal(wrongDate.status, 400);
  const malformedEvidence = [{ ...beforeBad.data.records[0], evidence: { id: 'only-id' } }];
  assert.equal(typeof validateLedgerData({ ...beforeBad.data, records: malformedEvidence }), 'string');
  assert.deepEqual(docSnapshot(s), beforeBad, '被拒的 JSON 提交不得改库');

  s.setNow(FRIDAY_1801);
  // 12-23 夜已被撤回、属于“遗漏的比拼夜”，按新规则周末可补交；这里改用周五夜验证周末封账期拒绝路径
  const closed = await s.call('POST', '/api/evidence', request({ nightDate: '2026-12-25', clock: '01:30' }));
  assert.equal(closed.status, 400);
  assert.equal(closed.body.code, 'WEEKEND_CLOSED');
  assert.equal(s.getDoc().rev, beforeBad.rev, '封账后无图提交也不能写库或上传');
  assert.equal(s.cloud.uploadSeq, 0);
});

test('截图可选：无图时间记录照常计入饭票与老虎机资格，不因缺少图片被漏算', async () => {
  const s = setup();
  const created = await s.call('POST', '/api/evidence', {
    contentType: 'application/json',
    rawBody: JSON.stringify({ roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-23', clock: '01:26' }),
  });
  assert.equal(created.status, 200);
  assert.equal(created.body.data.records[0].evidence, null);
  s.setNow(FRIDAY_1801);
  const menu = await s.call('POST', '/api/play', {
    body: { action: 'menu', playerId: 'owen', roundId: 'round_initial', baseRev: created.body.rev, dish: 'hotpot' },
  });
  assert.equal(menu.status, 200, JSON.stringify(menu.body));
  assert.equal(menu.body.data.rounds[0].play.menu.pickedBy, 'owen');
  assert.equal(menu.body.data.records[0].evidence, null, '支线写入不得给无图记录补造证据');
  const redeemed = await s.call('POST', '/api/play', {
    body: { action: 'redeem', playerId: 'moyu', roundId: 'round_initial', baseRev: menu.body.rev },
  });
  assert.equal(redeemed.status, 200, JSON.stringify(redeemed.body));
  assert.equal(redeemed.body.data.rounds[0].play.meal.redeemedBy, 'moyu');
  assert.equal(redeemed.body.data.records[0].evidence, null);
  assert.equal(s.cloud.uploadSeq, 0);
  assert.equal(validateLedgerData(redeemed.body.data), null);
});

test('周末补交遗漏：有图/无图均可为本人未入账的比拼夜补一条，按提交时间迟交，已有记录仍不可改/重交/撤回', async () => {
  const s = setup(); // 周四 11:00 北京时间，开放期
  // 先给 owen 入账 12-22 夜（有图），留给周末验证“已有记录不能重交/改/撤回”
  const owenOpen = await s.call('POST', '/api/evidence', {
    body: evidenceBody({ playerId: 'owen', nightDate: '2026-12-22', clock: '01:10' }),
  });
  assert.equal(owenOpen.status, 200, JSON.stringify(owenOpen.body));
  const revBeforeWeekend = owenOpen.body.rev;

  s.setNow(FRIDAY_1801); // 周五 18:01，weekend_closed
  // 有图补交：moyu 12-23 夜（周三，比拼夜，本人尚未入账）
  const withPhoto = await s.call('POST', '/api/evidence', {
    body: evidenceBody({ playerId: 'moyu', nightDate: '2026-12-23', clock: '01:26' }),
  });
  assert.equal(withPhoto.status, 200, JSON.stringify(withPhoto.body));
  assert.equal(withPhoto.body.rev, revBeforeWeekend + 1);
  const photoRecord = withPhoto.body.data.records.find((r) => r.playerId === 'moyu' && r.nightDate === '2026-12-23');
  assert.ok(photoRecord, '补交记录应入账到当前活动周');
  assert.equal(photoRecord.roundId, 'round_initial');
  assert.equal(photoRecord.createdAt, FRIDAY_1801);
  assert.equal(photoRecord.updatedAt, FRIDAY_1801);
  assert.equal(photoRecord.evidence.submittedAt, FRIDAY_1801);
  assert.equal(isSubmissionTimely(photoRecord.nightDate, photoRecord.evidence.submittedAt), false, '周末补交按提交时间盖迟交');
  assert.equal('late' in photoRecord, false, '不写新规则统计字段');
  assert.equal(validateLedgerData(withPhoto.body.data), null);

  // 无图补交（JSON）：moyu 12-22 夜（周二，尚未入账）
  const noPhoto = await s.call('POST', '/api/evidence', {
    contentType: 'application/json',
    rawBody: JSON.stringify({
      roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-22', clock: '00:40',
    }),
  });
  assert.equal(noPhoto.status, 200, JSON.stringify(noPhoto.body));
  const plainRecord = noPhoto.body.data.records.find((r) => r.playerId === 'moyu' && r.nightDate === '2026-12-22');
  assert.ok(plainRecord);
  assert.equal(plainRecord.evidence, null);
  assert.equal(plainRecord.createdAt, FRIDAY_1801);
  assert.equal(isSubmissionTimely(plainRecord.nightDate, plainRecord.createdAt), false, '无图补交同样按提交时间盖迟交');
  assert.equal('late' in plainRecord, false);
  assert.equal(validateLedgerData(noPhoto.body.data), null);

  // 两条补交都进入原周（不新增 round、不出现重复记录），供比分/全勤/契约/年鉴等现有派生照常读取
  assert.equal(noPhoto.body.data.records.length, 3);
  assert.equal(noPhoto.body.data.rounds.length, 1);
  assert.equal(noPhoto.body.data.activeRoundId, 'round_initial');
  const docAt = docSnapshot(s);
  const revAfterMakeups = docAt.rev;
  const uploadsAfterMakeups = s.cloud.uploadSeq;

  // 已有记录：有图重交 / 无图重交 / 改时间 / 撤回 在周末仍一律拒绝且不改库、不新增上传
  const resubmitWithPhoto = await s.call('POST', '/api/evidence', {
    body: evidenceBody({ playerId: 'owen', nightDate: '2026-12-22', clock: '02:00' }),
  });
  assert.equal(resubmitWithPhoto.status, 400, JSON.stringify(resubmitWithPhoto.body));
  assert.equal(resubmitWithPhoto.body.code, 'WEEKEND_CLOSED');
  assert.match(resubmitWithPhoto.body.error, /周末可补交遗漏/);
  assert.match(resubmitWithPhoto.body.error, /已有记录不能修改/);

  const resubmitNoPhoto = await s.call('POST', '/api/evidence', {
    contentType: 'application/json',
    rawBody: JSON.stringify({
      roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-22', clock: '00:50',
    }),
  });
  assert.equal(resubmitNoPhoto.status, 400, JSON.stringify(resubmitNoPhoto.body));
  assert.equal(resubmitNoPhoto.body.code, 'WEEKEND_CLOSED');

  const updateTime = await s.call('POST', '/api/update-time', {
    body: { playerId: 'moyu', nightDate: '2026-12-23', clock: '00:30', baseRev: revAfterMakeups },
  });
  assert.equal(updateTime.status, 400, JSON.stringify(updateTime.body));
  assert.equal(updateTime.body.code, 'WEEKEND_CLOSED');
  assert.match(updateTime.body.error, /周末可补交遗漏/);
  assert.match(updateTime.body.error, /已有记录不能修改/);

  const removed = await s.call('POST', '/api/delete', {
    body: { playerId: 'owen', nightDate: '2026-12-22', baseRev: revAfterMakeups },
  });
  assert.equal(removed.status, 400, JSON.stringify(removed.body));
  assert.equal(removed.body.code, 'WEEKEND_CLOSED');
  assert.match(removed.body.error, /周末可补交遗漏/);

  assert.deepEqual(docSnapshot(s), docAt, '周末对已有记录的重交/改时间/撤回都不得改库');
  assert.equal(s.cloud.uploadSeq, uploadsAfterMakeups, '被拒重交不得上传新图');
  assert.equal(s.cloud.files.size, 2, '云文件数不变：owen 原图 + moyu 补交图');
  assert.equal(s.getDoc().pendingDeletes.length, 0);
});

test('周末补交边界：周五/周六夜、未来夜、非当前周、未开账周与归档周仍拒绝且不写库', async () => {
  // 周六 11:00 北京，weekend_closed；周五/周六夜不是比拼夜，下一周周日与上一周周四也不属于当前活动周
  const weekend = setup({ now: '2026-12-26T03:00:00.000Z' });
  const weekendBefore = docSnapshot(weekend);
  for (const nightDate of ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-17']) {
    const res = await weekend.call('POST', '/api/evidence', {
      body: evidenceBody({ nightDate, clock: '01:30' }),
    });
    assert.equal(res.status, 400, `${nightDate}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.code, 'WEEKEND_CLOSED', nightDate);
  }
  const nonCompeting = await weekend.call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2026-12-25', clock: '01:30' }),
  });
  assert.match(nonCompeting.body.error, /周五晚和周六晚不纳入比拼/);
  assert.deepEqual(docSnapshot(weekend), weekendBefore, '被拒补交不得改库');
  assert.equal(weekend.cloud.uploadSeq, 0);
  assert.equal(weekend.cloud.files.size, 0);

  // 开放期未来夜照旧拒绝（周四 11:00，周四夜尚未结束）
  const open = setup();
  const future = await open.call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2026-12-24', clock: '01:30' }),
  });
  assert.equal(future.status, 400, JSON.stringify(future.body));
  assert.equal(future.body.code, 'VALIDATION');
  assert.match(future.body.error, /还没到/);
  assert.equal(open.getDoc().rev, 1);

  // 未开账周周末也不能提前补交
  const notStarted = setup({ now: FRIDAY_1801, startNight: '2026-12-27' });
  const early = await notStarted.call('POST', '/api/evidence', {
    body: evidenceBody({ nightDate: '2026-12-27', clock: '18:00' }),
  });
  assert.equal(early.status, 400, JSON.stringify(early.body));
  assert.equal(early.body.code, 'ROUND_NOT_STARTED');
  assert.equal(notStarted.getDoc().rev, 1);

  // 归档周：新周已开账后，上一周遗漏的比拼夜不能补交（旧 roundId → 409 ROUND，新 roundId → NON_COMPETING_NIGHT）
  const archived = setup();
  archived.setNow(NEXT_SUNDAY_1805);
  const rolled = await archived.call('GET', '/api/state');
  assert.equal(rolled.status, 200, JSON.stringify(rolled.body));
  const oldRound = rolled.body.data.rounds.find((r) => r.id === 'round_initial');
  const newRoundId = rolled.body.data.activeRoundId;
  assert.notEqual(newRoundId, 'round_initial');
  assert.ok(oldRound.closedAt !== null);
  const beforeArchived = docSnapshot(archived);
  const staleRound = await archived.call('POST', '/api/evidence', {
    body: evidenceBody({ roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-24', clock: '01:10' }),
  });
  assert.equal(staleRound.status, 409, JSON.stringify(staleRound.body));
  assert.equal(staleRound.body.code, 'ROUND');
  const wrongWeek = await archived.call('POST', '/api/evidence', {
    body: evidenceBody({ roundId: newRoundId, playerId: 'moyu', nightDate: '2026-12-24', clock: '01:10' }),
  });
  assert.equal(wrongWeek.status, 400, JSON.stringify(wrongWeek.body));
  assert.equal(wrongWeek.body.code, 'NON_COMPETING_NIGHT');
  assert.deepEqual(docSnapshot(archived), beforeArchived, '归档周不可补交，失败事务不残留切周半成品');
  assert.equal(archived.cloud.uploadSeq, 0);
});

test('周末补交并发：同玩家同夜只成功一条并清理失败方新图；不同夜并发都入账', async () => {
  const s = setup();
  s.setNow(FRIDAY_1801);
  const before = docSnapshot(s);
  assert.equal(before.data.records.length, 0);
  const [a, b] = await Promise.all([
    s.call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'moyu', nightDate: '2026-12-23', clock: '01:20' }) }),
    s.call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'moyu', nightDate: '2026-12-23', clock: '01:30' }) }),
  ]);
  assert.deepEqual([a.status, b.status].sort((x, y) => x - y), [200, 400], JSON.stringify([a.body, b.body]));
  const loser = a.status === 400 ? a : b;
  assert.equal(loser.body.code, 'WEEKEND_CLOSED');
  assert.match(loser.body.error, /已有记录不能修改/);
  const doc = s.getDoc();
  assert.equal(doc.data.records.filter((r) => r.playerId === 'moyu' && r.nightDate === '2026-12-23').length, 1, '同夜只允许一条记录');
  assert.equal(doc.data.records.length, 1);
  assert.equal(doc.rev, before.rev + 1, '失败方不得推进版本');
  assert.equal(s.cloud.files.size, 1, '失败方已上传的新图必须清理，只留成功方一张');
  assert.equal(Object.keys(doc.evidenceFiles).length, 1);
  assert.equal(doc.pendingDeletes.length, 0, '周末补交不产生待删队列残留');
  assert.equal(validateLedgerData(doc.data), null);
  const kept = doc.data.records[0];
  assert.ok(doc.evidenceFiles[kept.evidence.id], '成功记录对应的云文件仍在');

  // 串行再补同一夜仍被拒（已有记录）
  const again = await s.call('POST', '/api/evidence', {
    contentType: 'application/json',
    rawBody: JSON.stringify({ roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-23', clock: '01:40' }),
  });
  assert.equal(again.status, 400, JSON.stringify(again.body));
  assert.equal(again.body.code, 'WEEKEND_CLOSED');
  assert.equal(s.getDoc().rev, before.rev + 1);
  assert.equal(s.cloud.files.size, 1);

  // 不同夜的并发补交：CAS 重试后两条都应入账，不因周末规则被误拒
  const multi = setup();
  multi.setNow(FRIDAY_1801);
  const [x, y] = await Promise.all([
    multi.call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'moyu', nightDate: '2026-12-23', clock: '01:20' }) }),
    multi.call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'owen', nightDate: '2026-12-22', clock: '01:10' }) }),
  ]);
  assert.deepEqual([x.status, y.status], [200, 200], JSON.stringify([x.body, y.body]));
  assert.equal(multi.getDoc().data.records.length, 2);
  assert.equal(multi.cloud.files.size, 2);
  assert.equal(validateLedgerData(multi.getDoc().data), null);

  // 双方同一夜各自补交：各自只有“本人未入账”判断，互不冲突，两条都入账
  const both = setup();
  both.setNow(FRIDAY_1801);
  const [p, q] = await Promise.all([
    both.call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'moyu', nightDate: '2026-12-22', clock: '01:10' }) }),
    both.call('POST', '/api/evidence', { body: evidenceBody({ playerId: 'owen', nightDate: '2026-12-22', clock: '01:20' }) }),
  ]);
  assert.deepEqual([p.status, q.status], [200, 200], JSON.stringify([p.body, q.body]));
  assert.equal(both.getDoc().data.records.length, 2);
  assert.equal(both.cloud.files.size, 2);
  assert.equal(validateLedgerData(both.getDoc().data), null);

  // 无图（JSON）并发补交同一夜：同样只成功一条，不产生重复记录
  const jsonRace = setup();
  jsonRace.setNow(FRIDAY_1801);
  const jsonRequest = (clock) => jsonRace.call('POST', '/api/evidence', {
    contentType: 'application/json',
    rawBody: JSON.stringify({ roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-23', clock }),
  });
  const [c, d] = await Promise.all([jsonRequest('01:20'), jsonRequest('01:30')]);
  assert.deepEqual([c.status, d.status].sort((x, y) => x - y), [200, 400], JSON.stringify([c.body, d.body]));
  assert.equal((c.status === 400 ? c : d).body.code, 'WEEKEND_CLOSED');
  assert.equal(jsonRace.getDoc().data.records.length, 1);
  assert.equal(jsonRace.getDoc().rev, 2);
  assert.equal(jsonRace.cloud.uploadSeq, 0);
  assert.equal(validateLedgerData(jsonRace.getDoc().data), null);
});

test('validateRoundPlay / validateLedgerData：请客记录 restaurant + dinedAt 旧饭票兼容、新字段严格成对校验', () => {
  const iso = '2026-12-25T10:01:00.000Z';
  const oldMeal = { redeemedAt: iso, redeemedBy: 'moyu' };
  const validMeals = [
    oldMeal,
    { ...oldMeal, restaurant: '海底捞', dinedAt: '2026-12-25T19:30' },
    { ...oldMeal, restaurant: `  ${'A'}${'B'.repeat(39)}  `, dinedAt: '2026-12-20T18:00' },
    { ...oldMeal, restaurant: '🍲'.repeat(40), dinedAt: '1970-01-01T00:00' },
    { ...oldMeal, restaurant: '🍲'.repeat(40), dinedAt: '2999-12-31T23:59' },
    { ...oldMeal, restaurant: ' 烧烤 ', dinedAt: '2026-02-28T12:00' },
  ];
  for (const meal of validMeals) {
    const play = { meal };
    const snapshot = JSON.stringify(play);
    assert.equal(validateRoundPlay(play), null, `应接受：${JSON.stringify(meal)}`);
    assert.equal(validateLedgerData(ledgerWithPlay(play)), null, `validateLedgerData 应接受：${JSON.stringify(meal)}`);
    assert.equal(JSON.stringify(play), snapshot, '校验不得改写入参（不 trim、不补字段）');
  }

  const invalidMeals = [
    ['只填餐厅', { ...oldMeal, restaurant: '海底捞' }],
    ['只填时间', { ...oldMeal, dinedAt: '2026-12-25T19:30' }],
    ['两者显式 undefined', { ...oldMeal, restaurant: undefined, dinedAt: undefined }],
    ['餐厅为空串', { ...oldMeal, restaurant: '', dinedAt: '2026-12-25T19:30' }],
    ['餐厅全空白', { ...oldMeal, restaurant: '   \t  ', dinedAt: '2026-12-25T19:30' }],
    ['餐厅 41 字符', { ...oldMeal, restaurant: 'a'.repeat(41), dinedAt: '2026-12-25T19:30' }],
    ['餐厅 trim 后 41 字符', { ...oldMeal, restaurant: `  ${'a'.repeat(41)}  `, dinedAt: '2026-12-25T19:30' }],
    ['餐厅 41 个 emoji', { ...oldMeal, restaurant: '🍲'.repeat(41), dinedAt: '2026-12-25T19:30' }],
    ['餐厅含换行', { ...oldMeal, restaurant: '海底\n捞', dinedAt: '2026-12-25T19:30' }],
    ['餐厅含回车', { ...oldMeal, restaurant: '海底\r捞', dinedAt: '2026-12-25T19:30' }],
    ['餐厅含制表', { ...oldMeal, restaurant: '海底\t捞', dinedAt: '2026-12-25T19:30' }],
    ['餐厅含 NUL', { ...oldMeal, restaurant: '海底\u0000捞', dinedAt: '2026-12-25T19:30' }],
    ['餐厅含 DEL', { ...oldMeal, restaurant: '海底\u007f捞', dinedAt: '2026-12-25T19:30' }],
    ['餐厅含 C1 控制字符', { ...oldMeal, restaurant: '海底\u0085捞', dinedAt: '2026-12-25T19:30' }],
    ['餐厅含行分隔符', { ...oldMeal, restaurant: '海底\u2028捞', dinedAt: '2026-12-25T19:30' }],
    ['餐厅含段分隔符', { ...oldMeal, restaurant: '海底\u2029捞', dinedAt: '2026-12-25T19:30' }],
    ['餐厅非字符串', { ...oldMeal, restaurant: 123, dinedAt: '2026-12-25T19:30' }],
    ['餐厅为 null', { ...oldMeal, restaurant: null, dinedAt: '2026-12-25T19:30' }],
    ['时间缺分钟', { ...oldMeal, restaurant: '海底捞', dinedAt: '2026-12-25T19' }],
    ['时间带秒', { ...oldMeal, restaurant: '海底捞', dinedAt: '2026-12-25T19:30:00' }],
    ['时间带 Z', { ...oldMeal, restaurant: '海底捞', dinedAt: '2026-12-25T19:30Z' }],
    ['时间带偏移', { ...oldMeal, restaurant: '海底捞', dinedAt: '2026-12-25T19:30+08:00' }],
    ['时间用空格分隔', { ...oldMeal, restaurant: '海底捞', dinedAt: '2026-12-25 19:30' }],
    ['时间不存在的日期 2-30', { ...oldMeal, restaurant: '海底捞', dinedAt: '2026-02-30T19:30' }],
    ['时间非闰年 2-29', { ...oldMeal, restaurant: '海底捞', dinedAt: '2026-02-29T19:30' }],
    ['时间非法月份', { ...oldMeal, restaurant: '海底捞', dinedAt: '2026-13-01T19:30' }],
    ['时间 24:00', { ...oldMeal, restaurant: '海底捞', dinedAt: '2026-12-25T24:00' }],
    ['时间 19:60', { ...oldMeal, restaurant: '海底捞', dinedAt: '2026-12-25T19:60' }],
    ['时间年份过小', { ...oldMeal, restaurant: '海底捞', dinedAt: '1969-12-31T23:59' }],
    ['时间非字符串', { ...oldMeal, restaurant: '海底捞', dinedAt: 20261225 }],
    ['额外未知字段', { ...oldMeal, restaurant: '海底捞', dinedAt: '2026-12-25T19:30', extra: true }],
  ];
  for (const [label, meal] of invalidMeals) {
    const play = { meal };
    let playError;
    let ledgerError;
    try {
      playError = validateRoundPlay(play);
      ledgerError = validateLedgerData(ledgerWithPlay(play));
    } catch (err) {
      assert.fail(`${label}：校验不应抛异常（${err.message}）`);
    }
    assert.equal(typeof playError, 'string', `${label} 应被 validateRoundPlay 拒绝`);
    assert.equal(typeof ledgerError, 'string', `${label} 应被 validateLedgerData 拒绝`);
    assert.match(ledgerError, /互动数据/, `${label} 的拒绝原因应指向互动数据：${ledgerError}`);
  }
});

test('dine：必须先兑现饭票；当前周封账兑现后可记录/覆盖餐厅与时间，只改 meal 两字段与版本，不碰计分', async () => {
  // 开放期已有凭证、尚未兑现：dine 拒绝且不改库
  const s = await setupWithRecord({
    extraEvidence: [evidenceBody({ playerId: 'owen', nightDate: '2026-12-22', clock: '00:50' })],
  });
  // 先写一些其它 play 字段，确认 dine 不动它们
  let res = await currentPlay(s, { action: 'predict', pick: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await currentPlay(s, { action: 'sticker', sticker: 'early-sleep' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await currentPlay(s, { action: 'goal', goal: 'zero-late' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const before = docSnapshot(s);
  const unredeemed = await currentPlay(s, {
    action: 'dine', restaurant: '海底捞', dinedAt: '2026-12-24T19:30',
  });
  assert.equal(unredeemed.status, 400, JSON.stringify(unredeemed.body));
  assert.equal(unredeemed.body.code, 'VALIDATION');
  assert.match(unredeemed.body.error, /饭票/);
  assert.deepEqual(docSnapshot(s), before, '未兑现不得改库');

  // 空账周：封账后 redeem 被拒，dine 也拒绝（无饭票可记）
  const empty = setup();
  empty.setNow(FRIDAY_1801);
  const emptyBefore = docSnapshot(empty);
  const emptyRedeem = await currentPlay(empty, { action: 'redeem' });
  assert.equal(emptyRedeem.status, 400, JSON.stringify(emptyRedeem.body));
  const emptyDine = await currentPlay(empty, { action: 'dine', restaurant: '海底捞', dinedAt: '2026-12-25T19:30' });
  assert.equal(emptyDine.status, 400, JSON.stringify(emptyDine.body));
  assert.equal(emptyDine.body.code, 'VALIDATION');
  assert.deepEqual(docSnapshot(empty), emptyBefore, '空账未兑现不得改库');

  // 正常流程：周五 18:01 封账期兑现饭票，再由另一人补记（首尾空白被 trim）
  s.setNow(FRIDAY_1801);
  res = await currentPlay(s, { action: 'redeem', playerId: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.rounds[0].play.meal, { redeemedAt: FRIDAY_1801, redeemedBy: 'owen' });

  const beforeDine = docSnapshot(s);
  const saved = await currentPlay(s, {
    action: 'dine', playerId: 'moyu', restaurant: '  海底捞  ', dinedAt: '2026-12-25T19:30',
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.ok, true);
  assert.equal(saved.body.rev, beforeDine.rev + 1);
  assert.equal(saved.body.updatedAt, s.getDoc().updatedAt);
  assert.equal(typeof saved.body.updatedAt, 'string');
  const savedPlay = saved.body.data.rounds[0].play;
  assert.deepEqual(savedPlay.meal, {
    redeemedAt: FRIDAY_1801, redeemedBy: 'owen', restaurant: '海底捞', dinedAt: '2026-12-25T19:30',
  });
  assert.deepEqual(savedPlay.predictions, beforeDine.data.rounds[0].play.predictions);
  assert.deepEqual(savedPlay.stickers, beforeDine.data.rounds[0].play.stickers);
  assert.deepEqual(savedPlay.goals, beforeDine.data.rounds[0].play.goals);
  assert.deepEqual(saved.body.data.records, beforeDine.data.records, 'dine 不得碰 records');
  const { play: savedPlayField, ...savedScoringRound } = saved.body.data.rounds[0];
  const { play: beforePlayField, ...beforeScoringRound } = beforeDine.data.rounds[0];
  assert.ok(savedPlayField && beforePlayField);
  assert.deepEqual(savedScoringRound, beforeScoringRound, 'round 的计分/归档字段不变');
  assert.equal(saved.raw.includes('tokenHash'), false);
  assert.equal(saved.raw.includes('evidenceFiles'), false);
  assert.equal(validateLedgerData(saved.body.data), null);

  // 覆盖纠正：另一人可改餐厅和时间，redeemedAt/redeemedBy 保持首次兑现
  const overridden = await currentPlay(s, {
    action: 'dine', playerId: 'owen', restaurant: '烧烤', dinedAt: '2026-12-24T20:00',
  });
  assert.equal(overridden.status, 200, JSON.stringify(overridden.body));
  assert.equal(overridden.body.rev, saved.body.rev + 1);
  assert.deepEqual(overridden.body.data.rounds[0].play.meal, {
    redeemedAt: FRIDAY_1801, redeemedBy: 'owen', restaurant: '烧烤', dinedAt: '2026-12-24T20:00',
  });
  assert.deepEqual(overridden.body.data.records, beforeDine.data.records);

  // 重复同值：正常成功并只推进版本，数据不变
  const repeated = await currentPlay(s, {
    action: 'dine', playerId: 'owen', restaurant: '烧烤', dinedAt: '2026-12-24T20:00',
  });
  assert.equal(repeated.status, 200, JSON.stringify(repeated.body));
  assert.equal(repeated.body.rev, overridden.body.rev + 1);
  assert.deepEqual(repeated.body.data, overridden.body.data);

  // 重复兑现（幂等）不得抹掉或覆盖已记录的餐厅与时间
  const redeemAgain = await currentPlay(s, { action: 'redeem', playerId: 'moyu' });
  assert.equal(redeemAgain.status, 200, JSON.stringify(redeemAgain.body));
  assert.equal(redeemAgain.body.rev, repeated.body.rev + 1);
  assert.deepEqual(redeemAgain.body.data.rounds[0].play.meal, overridden.body.data.rounds[0].play.meal);
  assert.equal(validateLedgerData(redeemAgain.body.data), null);
});

test('dine：旧饭票无字段兼容读取/重复兑现；当前周开放、未开账与归档周都可补记或修改', async () => {
  const oldMeal = { redeemedAt: '2026-12-24T10:00:00.000Z', redeemedBy: 'owen' };
  // (1) 开放期当前周：直接带旧式 meal 的账本
  const openData = createInitialData(BEIJING_1100, 'round_initial');
  openData.records = [{
    id: 'rec_old_plain', roundId: 'round_initial', playerId: 'moyu', nightDate: '2026-12-22',
    sleptAt: '2026-12-23T00:40', createdAt: '2026-12-24T02:00:00.000Z', updatedAt: '2026-12-24T02:00:00.000Z',
    evidence: null,
  }];
  openData.rounds[0].play = { predictions: { moyu: 'owen' }, meal: oldMeal };
  const open = setup({ data: openData });
  const read = await open.call('GET', '/api/state');
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.deepEqual(read.body.data.rounds[0].play.meal, oldMeal, '旧 meal 无 restaurant/dinedAt 仍可读取');
  assert.equal(validateLedgerData(read.body.data), null);
  open.setNow(FRIDAY_1801); // 封账期重复兑现：旧 meal 必须原样保留，不凭空补字段
  const openRedeem = await currentPlay(open, { action: 'redeem', playerId: 'moyu' });
  assert.equal(openRedeem.status, 200, JSON.stringify(openRedeem.body));
  assert.deepEqual(openRedeem.body.data.rounds[0].play.meal, oldMeal, '重复兑现保留旧 meal 原样，不凭空补字段');
  open.setNow(BEIJING_1100); // 回到开放期，meal 已存在即可补记（不要求封账）
  const openDine = await currentPlay(open, {
    action: 'dine', restaurant: '拉面', dinedAt: '2026-12-24T12:30',
  });
  assert.equal(openDine.status, 200, JSON.stringify(openDine.body));
  assert.deepEqual(openDine.body.data.rounds[0].play.meal, {
    ...oldMeal, restaurant: '拉面', dinedAt: '2026-12-24T12:30',
  });
  assert.deepEqual(openDine.body.data.rounds[0].play.predictions, { moyu: 'owen' });

  // (2) 未开账的当前周（startNight 在未来）：meal 已存在时仍可补记
  const futureData = createInitialData(new Date('2026-12-25T03:00:00.000Z'), 'round_initial', '2026-12-27');
  futureData.rounds[0].play = { meal: oldMeal };
  const future = setup({ now: '2026-12-25T03:00:00.000Z', startNight: '2026-12-27', data: futureData });
  const futureState = await future.call('GET', '/api/state');
  assert.equal(futureState.status, 200, JSON.stringify(futureState.body));
  assert.equal(futureState.body.data.activeRoundId, 'round_initial');
  const futureDine = await currentPlay(future, {
    action: 'dine', restaurant: '未来餐厅', dinedAt: '2026-12-27T19:00',
  });
  assert.equal(futureDine.status, 200, JSON.stringify(futureDine.body));
  assert.equal(future.getDoc().data.rounds[0].play.meal.restaurant, '未来餐厅');

  // (3) 归档周：周末封账期兑现后跨周归档，归档后仍可补记/修改，且不动当前周
  const s = await setupWithRecord();
  s.setNow(FRIDAY_1801);
  let res = await currentPlay(s, { action: 'redeem', playerId: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const roundId = 'round_initial';
  s.setNow(NEXT_SUNDAY_1805);
  const rolled = await s.call('GET', '/api/state');
  assert.equal(rolled.status, 200, JSON.stringify(rolled.body));
  assert.notEqual(rolled.body.data.activeRoundId, roundId);
  assert.ok(rolled.body.data.rounds.find((r) => r.id === roundId).closedAt !== null);
  const beforeArchivedDine = docSnapshot(s);
  const archivedDine = await s.call('POST', '/api/play', {
    body: {
      action: 'dine', playerId: 'moyu', roundId, baseRev: rolled.body.rev,
      restaurant: ' 火锅 ', dinedAt: '2026-12-25T20:00',
    },
  });
  assert.equal(archivedDine.status, 200, JSON.stringify(archivedDine.body));
  const oldRound = archivedDine.body.data.rounds.find((r) => r.id === roundId);
  const activeRound = archivedDine.body.data.rounds.find((r) => r.id === rolled.body.data.activeRoundId);
  assert.deepEqual(oldRound.play.meal, {
    redeemedAt: FRIDAY_1801, redeemedBy: 'owen', restaurant: '火锅', dinedAt: '2026-12-25T20:00',
  });
  assert.equal(archivedDine.body.data.records.length, beforeArchivedDine.data.records.length);
  assert.deepEqual(archivedDine.body.data.records, beforeArchivedDine.data.records);
  assert.deepEqual(activeRound, rolled.body.data.rounds.find((r) => r.id === rolled.body.data.activeRoundId), '归档周写入不得改动当前周');
  assert.equal(validateLedgerData(archivedDine.body.data), null);
  const archivedEdit = await s.call('POST', '/api/play', {
    body: {
      action: 'dine', playerId: 'owen', roundId, baseRev: archivedDine.body.rev,
      restaurant: '火锅二号店', dinedAt: '2026-12-25T21:15',
    },
  });
  assert.equal(archivedEdit.status, 200, JSON.stringify(archivedEdit.body));
  assert.deepEqual(archivedEdit.body.data.rounds.find((r) => r.id === roundId).play.meal, {
    redeemedAt: FRIDAY_1801, redeemedBy: 'owen', restaurant: '火锅二号店', dinedAt: '2026-12-25T21:15',
  });

  // (4) 归档的未兑现/空账周：目标周存在但没有 meal → 400 VALIDATION，不改库
  const empty = setup();
  empty.setNow(NEXT_SUNDAY_1805);
  const emptyRolled = await empty.call('GET', '/api/state');
  assert.equal(emptyRolled.status, 200, JSON.stringify(emptyRolled.body));
  const emptyOldId = 'round_initial';
  assert.ok(emptyRolled.body.data.rounds.find((r) => r.id === emptyOldId).closedAt !== null);
  const emptyBefore = docSnapshot(empty);
  const emptyArchivedDine = await empty.call('POST', '/api/play', {
    body: {
      action: 'dine', playerId: 'moyu', roundId: emptyOldId, baseRev: emptyRolled.body.rev,
      restaurant: '海底捞', dinedAt: '2026-12-25T19:30',
    },
  });
  assert.equal(emptyArchivedDine.status, 400, JSON.stringify(emptyArchivedDine.body));
  assert.equal(emptyArchivedDine.body.code, 'VALIDATION');
  assert.ok(!Object.hasOwn(empty.getDoc().data.rounds.find((r) => r.id === emptyOldId), 'play'));
  assert.deepEqual(docSnapshot(empty), emptyBefore);
});

test('dine：餐厅/时间白名单、鉴权、roundId、baseRev 与并发 CAS 冲突均不改库；同版本并发只成功一个', async () => {
  const s = await setupWithRecord({ now: FRIDAY_1801 });
  let res = await currentPlay(s, { action: 'redeem', playerId: 'owen' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const cooked = docSnapshot(s);
  const valid = { action: 'dine', restaurant: '海底捞', dinedAt: '2026-12-25T19:30' };

  const badExtras = [
    ['缺 restaurant', { dinedAt: '2026-12-25T19:30' }],
    ['缺 dinedAt', { restaurant: '海底捞' }],
    ['restaurant 为空串', { restaurant: '', dinedAt: '2026-12-25T19:30' }],
    ['restaurant 全空白', { restaurant: '   ', dinedAt: '2026-12-25T19:30' }],
    ['restaurant 41 字符', { restaurant: 'a'.repeat(41), dinedAt: '2026-12-25T19:30' }],
    ['restaurant 41 个 emoji', { restaurant: '🍲'.repeat(41), dinedAt: '2026-12-25T19:30' }],
    ['restaurant 含换行', { restaurant: '海底\n捞', dinedAt: '2026-12-25T19:30' }],
    ['restaurant 含控制字符', { restaurant: '海底\u0007捞', dinedAt: '2026-12-25T19:30' }],
    ['restaurant 非字符串', { restaurant: 42, dinedAt: '2026-12-25T19:30' }],
    ['restaurant 为 null', { restaurant: null, dinedAt: '2026-12-25T19:30' }],
    ['dinedAt 带秒', { restaurant: '海底捞', dinedAt: '2026-12-25T19:30:00' }],
    ['dinedAt 带时区', { restaurant: '海底捞', dinedAt: '2026-12-25T19:30+08:00' }],
    ['dinedAt 不存在的日期', { restaurant: '海底捞', dinedAt: '2026-02-30T19:30' }],
    ['dinedAt 24:00', { restaurant: '海底捞', dinedAt: '2026-12-25T24:00' }],
    ['dinedAt 19:60', { restaurant: '海底捞', dinedAt: '2026-12-25T19:60' }],
    ['dinedAt 非字符串', { restaurant: '海底捞', dinedAt: 20261225 }],
    ['dinedAt 为 null', { restaurant: '海底捞', dinedAt: null }],
  ];
  for (const [label, extra] of badExtras) {
    const bad = await currentPlay(s, { action: 'dine', ...extra });
    assert.equal(bad.status, 400, `${label}: ${JSON.stringify(bad.body)}`);
    assert.equal(bad.body.ok, false, label);
    assert.equal(bad.body.code, 'VALIDATION', label);
    assert.deepEqual(docSnapshot(s), cooked, `${label} 不得改库`);
  }

  // 合法输入但夹带 redeemedAt/redeemedBy/records/meal 等字段：只写白名单两字段，其余忽略
  const beforeOverride = docSnapshot(s);
  const overrideAttempt = await currentPlay(s, {
    action: 'dine', restaurant: '海底捞', dinedAt: '2026-12-25T19:30',
    redeemedAt: '2020-01-01T00:00:00.000Z', redeemedBy: 'moyu', records: [], meal: { hacked: true },
  });
  assert.equal(overrideAttempt.status, 200, JSON.stringify(overrideAttempt.body));
  assert.deepEqual(overrideAttempt.body.data.rounds[0].play.meal, {
    redeemedAt: FRIDAY_1801, redeemedBy: 'owen', restaurant: '海底捞', dinedAt: '2026-12-25T19:30',
  });
  assert.deepEqual(overrideAttempt.body.data.records, beforeOverride.data.records);
  assert.equal(overrideAttempt.body.rev, beforeOverride.rev + 1);

  // 40 个 emoji 按 Unicode 码点计合法（不是按 UTF-16 长度 80 拒）
  const emojiDine = await currentPlay(s, {
    action: 'dine', restaurant: '🍲'.repeat(40), dinedAt: '2026-12-25T18:00',
  });
  assert.equal(emojiDine.status, 200, JSON.stringify(emojiDine.body));
  assert.equal(emojiDine.body.data.rounds[0].play.meal.restaurant, '🍲'.repeat(40));
  assert.equal(Array.from(emojiDine.body.data.rounds[0].play.meal.restaurant).length, 40);
  const afterEmoji = docSnapshot(s);

  // 鉴权：无 token / 错 token 均 401 且不改库
  for (const [label, token] of [['无 token', ''], ['错 token', 'WrongToken_wrong_wrong_wrong_wrong_0123456789']]) {
    const denied = await s.call('POST', '/api/play', {
      token,
      body: { ...valid, playerId: 'moyu', roundId: 'round_initial', baseRev: s.getDoc().rev },
    });
    assert.equal(denied.status, 401, `${label}: ${JSON.stringify(denied.body)}`);
    assert.equal(denied.body.code, 'UNAUTHORIZED', label);
    assert.deepEqual(docSnapshot(s), afterEmoji, `${label} 不得改库`);
  }

  // roundId 不存在 → 404 NOT_FOUND；缺/非法 baseRev → 400 VALIDATION；过期 baseRev → 409 CONFLICT
  const revNow = s.getDoc().rev;
  const beforeBadRefs = docSnapshot(s);
  const missingRound = await s.call('POST', '/api/play', {
    body: { ...valid, playerId: 'moyu', roundId: 'round_ghost', baseRev: revNow },
  });
  assert.equal(missingRound.status, 404, JSON.stringify(missingRound.body));
  assert.equal(missingRound.body.code, 'NOT_FOUND');
  for (const baseRev of [undefined, 0, -1, '2', 2.5, null]) {
    const badRevRes = await s.call('POST', '/api/play', {
      body: { ...valid, playerId: 'moyu', roundId: 'round_initial', baseRev },
    });
    assert.equal(badRevRes.status, 400, `${String(baseRev)}: ${JSON.stringify(badRevRes.body)}`);
    assert.equal(badRevRes.body.code, 'VALIDATION');
  }
  const stale = await s.call('POST', '/api/play', {
    body: { ...valid, playerId: 'moyu', roundId: 'round_initial', baseRev: revNow - 1 },
  });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.code, 'CONFLICT');
  assert.deepEqual(docSnapshot(s), beforeBadRefs, '失败的 dine 不得改库');

  // 并发：同一 baseRev 两次不同餐厅/时间 → 恰好一个 200、一个 409，只落库赢家，rev 只 +1
  const concBase = s.getDoc().rev;
  const [a, b] = await Promise.all([
    s.call('POST', '/api/play', {
      body: {
        action: 'dine', playerId: 'moyu', roundId: 'round_initial', baseRev: concBase,
        restaurant: '甲餐厅', dinedAt: '2026-12-25T21:00',
      },
    }),
    s.call('POST', '/api/play', {
      body: {
        action: 'dine', playerId: 'owen', roundId: 'round_initial', baseRev: concBase,
        restaurant: '乙餐厅', dinedAt: '2026-12-25T22:00',
      },
    }),
  ]);
  assert.deepEqual([a.status, b.status].sort((x, y) => x - y), [200, 409], JSON.stringify([a.body, b.body]));
  const winner = a.status === 200 ? a : b;
  const loser = a.status === 200 ? b : a;
  assert.equal(loser.body.code, 'CONFLICT');
  assert.equal(s.getDoc().rev, concBase + 1);
  const meal = s.getDoc().data.rounds[0].play.meal;
  assert.equal(meal.restaurant, winner.body.data.rounds[0].play.meal.restaurant);
  assert.equal(meal.dinedAt, winner.body.data.rounds[0].play.meal.dinedAt);
  assert.ok(['甲餐厅', '乙餐厅'].includes(meal.restaurant));
  assert.equal(meal.redeemedBy, 'owen', '并发冲突不得改 redeemedBy');
  assert.equal(validateLedgerData(s.getDoc().data), null);

  // 轮换邀请函后旧 token 立即失效，新 token 的 dine 正常成功
  const rotated = await s.call('POST', '/api/rotate', { body: { baseRev: s.getDoc().rev } });
  assert.equal(rotated.status, 200, JSON.stringify(rotated.body));
  const afterRotate = docSnapshot(s);
  const oldTokenDine = await s.call('POST', '/api/play', {
    body: { ...valid, playerId: 'moyu', roundId: 'round_initial', baseRev: rotated.body.rev },
  });
  assert.equal(oldTokenDine.status, 401, JSON.stringify(oldTokenDine.body));
  assert.equal(oldTokenDine.body.code, 'UNAUTHORIZED');
  assert.deepEqual(docSnapshot(s), afterRotate);
  const newTokenDine = await s.call('POST', '/api/play', {
    token: rotated.body.token,
    body: {
      ...valid, playerId: 'moyu', roundId: 'round_initial', baseRev: rotated.body.rev,
      dinedAt: '2026-12-25T20:00',
    },
  });
  assert.equal(newTokenDine.status, 200, JSON.stringify(newTokenDine.body));
  assert.equal(newTokenDine.body.data.rounds[0].play.meal.dinedAt, '2026-12-25T20:00');
  assert.equal(newTokenDine.body.data.rounds[0].play.meal.redeemedBy, 'owen');
  assert.equal(validateLedgerData(newTokenDine.body.data), null);
});
