/* 真实云端冒烟：用邀请函提交一条凭证 → 取回原图校验 SHA-256 → 撤回。
 * 需要 .private/access.json（邀请 token）和 .private/user-screenshot-test.jpg（真实截图样本）。
 * 运行后会清理掉本次测试记录；不修改其他记录，不打印 token。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const API = process.env.AFTERONE_API || 'https://cloud1-d1g9c82fbbbbd6406-1504393417.ap-shanghai.app.tcloudbase.com/after-one-api';
const access = JSON.parse(fs.readFileSync(path.join(ROOT, '.private', 'access.json'), 'utf8'));
const image = fs.readFileSync(path.join(ROOT, '.private', 'user-screenshot-test.jpg'));
const token = access.token;

function beijingNow(date) {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const pad = (v) => String(v).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}

function addDays(dateString, delta) {
  const [y, m, d] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + delta));
  const pad = (v) => String(v).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

async function request(method, route, body) {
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

/** 截图走 image/jpeg 二进制体（网关对非文本请求体放宽到 6MB），元数据走 query。 */
async function uploadEvidence(params) {
  const query = new URLSearchParams({
    roundId: params.roundId,
    playerId: params.playerId,
    nightDate: params.nightDate,
    clock: params.clock,
    width: String(params.width),
    height: String(params.height),
  });
  const response = await fetch(`${API}/api/evidence?${query.toString()}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'image/jpeg',
    },
    body: image,
  });
  let payload = null;
  try { payload = await response.json(); } catch (_) { payload = null; }
  return { status: response.status, payload };
}

async function main() {
  console.log('API:', API);
  const health = await fetch(`${API}/health`).then(async (r) => ({ status: r.status, body: await r.json() }));
  if (health.status !== 200 || !health.body.ok) throw new Error(`health 失败：HTTP ${health.status}`);

  const state = await request('GET', '/api/state');
  if (state.status !== 200 || !state.payload.ok) throw new Error(`state 失败：HTTP ${state.status}`);
  const { rev, data } = state.payload;
  console.log(`接入成功：第 ${data.rounds.length} 局，已有 ${data.records.length} 条记录，rev=${rev}`);

  const wall = beijingNow(new Date());
  const nightDate = Number(wall.slice(11, 13)) >= 18 ? wall.slice(0, 10) : addDays(wall.slice(0, 10), -1);
  const clock = wall.slice(11, 16);
  const baseRev = rev;
  const night = (data.records || []).filter((r) => r.nightDate === nightDate && r.playerId === 'moyu').length;
  console.log(`使用今晚这一夜 ${nightDate} @ ${clock}（现有 ${night} 条摸鱼样本，不会覆盖：用下一分钟已不现实，改为选择测试前确认无该夜记录）`);

  // 为避免覆盖真实记录：选择当前局里确定为空、且合法的一夜。
  // 规则：① 若是第一局（startNight=null），从今天往前找第一个空夜且不是今天正在用的夜；② 否则只在当前夜为空时执行。
  const active = data.rounds.find((r) => r.id === data.activeRoundId);
  let targetNight = nightDate;
  const occupied = new Set((data.records || []).filter((r) => r.playerId === 'moyu').map((r) => r.nightDate));
  if (occupied.has(targetNight)) {
    let cursor = addDays(targetNight, -1);
    for (let i = 0; i < 30; i += 1) {
      if (active.startNight && cursor < active.startNight) break;
      if (!occupied.has(cursor)) { targetNight = cursor; break; }
      cursor = addDays(cursor, -1);
    }
    if (occupied.has(targetNight)) throw new Error('找不到可用的空夜做冒烟，不修改真实记录。');
  }
  const clockForTest = targetNight === nightDate ? clock : '01:30';
  console.log(`冒烟目标：${targetNight} 这一夜 ${clockForTest}（确认该夜摸鱼没有旧记录）`);

  let lastRev = baseRev;
  let submitted = false;
  try {
    const evidence = await uploadEvidence({
      roundId: active.id,
      playerId: 'moyu',
      nightDate: targetNight,
      clock: clockForTest,
      width: 942,
      height: 2048,
    });
    if (evidence.status !== 200 || !evidence.payload || !evidence.payload.ok) {
      throw new Error(`提交凭证失败：HTTP ${evidence.status} ${evidence.payload && (evidence.payload.error || evidence.payload.message)}`);
    }
    submitted = true;
    lastRev = evidence.payload.rev;
    const record = evidence.payload.data.records.find((r) => r.roundId === active.id && r.playerId === 'moyu' && r.nightDate === targetNight);
    if (!record) throw new Error('提交后没有找到刚写入的记录');
    console.log(`提交成功：rev=${lastRev}，evidence=${record.evidence.id}，sha256=${record.evidence.sha256.slice(0, 12)}…，${record.evidence.width}×${record.evidence.height}`);

    const urlRes = await request('GET', `/api/evidence-url?evidenceId=${encodeURIComponent(record.evidence.id)}`);
    if (urlRes.status !== 200 || !urlRes.payload.ok) throw new Error(`获取签名地址失败：HTTP ${urlRes.status}`);
    const downloaded = Buffer.from(await (await fetch(urlRes.payload.url)).arrayBuffer());
    const originalSha = crypto.createHash('sha256').update(image).digest('hex');
    const downloadedSha = crypto.createHash('sha256').update(downloaded).digest('hex');
    if (downloadedSha !== originalSha) throw new Error('取回图片的 SHA-256 与原图不一致');
    console.log(`云存储取回并校验成功：${downloaded.length} bytes，SHA-256 与原图一致`);

    const removed = await request('POST', '/api/delete', { playerId: 'moyu', nightDate: targetNight, baseRev: lastRev });
    if (removed.status !== 200 || !removed.payload.ok) throw new Error(`撤回失败：HTTP ${removed.status} ${removed.payload && removed.payload.error}`);
    lastRev = removed.payload.rev;
    submitted = false;
    const stillThere = removed.payload.data.records.some((r) => r.roundId === active.id && r.playerId === 'moyu' && r.nightDate === targetNight);
    if (stillThere) throw new Error('撤回后记录仍在');
    console.log(`撤回成功：rev=${lastRev}，测试记录已移除，账本记录数=${removed.payload.data.records.length}`);
    console.log('真实云端冒烟通过：CloudBase 函数、数据库、云存储、签名地址与鉴权整条链路正常。');
  } finally {
    if (submitted) {
      const cleanup = await request('POST', '/api/delete', { playerId: 'moyu', nightDate: targetNight, baseRev: lastRev }).catch(() => null);
      if (cleanup && cleanup.status === 200) console.log('已自动清理失败的测试记录。');
      else console.warn('警告：测试记录可能仍在，请运行 node scripts/init-cloud.cjs --force 重置。');
    }
  }
}

main().catch((err) => { console.error('冒烟失败：', err && err.message ? err.message : err); process.exit(1); });
