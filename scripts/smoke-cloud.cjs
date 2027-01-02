#!/usr/bin/env node
/* 真实云端 API 冒烟（受限安全版）：仅在【空账本 + 当前周开放期 + 距封账 ≥30 分钟】下执行。
 * - 非空账本 / 周末封账 / 临近封账时：只读检查 health 与鉴权，打印原因后以退出码 0 跳过，绝不写入任何记录。
 * - 允许执行时：提交前即标记已尝试，结束后清理一律重新 GET 最新 rev 并抗 409 重试。
 * - 绝不打印 token，绝不建议运行初始化/重置脚本。
 */
'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');
const {
  evaluateSmokePreconditions,
  cleanupSmokeRecord,
  getDefaultSmokeImage,
} = require('./lib/smoke-common.cjs');

const ROOT = path.resolve(__dirname, '..');
const API = process.env.AFTERONE_API || 'https://cloud1-d1g9c82fbbbbd6406-1504393417.ap-shanghai.app.tcloudbase.com/after-one-api';

function loadToken() {
  const accessFile = process.env.AFTERONE_TOKEN ? null : path.join(ROOT, '.private', 'access.json');
  if (process.env.AFTERONE_TOKEN) return process.env.AFTERONE_TOKEN;
  if (!fs.existsSync(accessFile)) throw new Error('缺少 AFTERONE_TOKEN 环境变量或本机 .private/access.json。');
  const token = JSON.parse(fs.readFileSync(accessFile, 'utf8')).token;
  if (!token) throw new Error('.private/access.json 中没有 token。');
  return token;
}

async function main() {
  const token = loadToken();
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

  async function uploadEvidence({ roundId, playerId, nightDate, clock, image }) {
    const query = new URLSearchParams({
      roundId,
      playerId,
      nightDate,
      clock,
      width: '16',
      height: '16',
    });
    const response = await fetch(`${API}/api/evidence?${query.toString()}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': image.mime },
      body: image.bytes,
    });
    let payload = null;
    try { payload = await response.json(); } catch (_) { payload = null; }
    return { status: response.status, payload };
  }

  console.log('API:', API);
  const health = await fetch(`${API}/health`).then(async (r) => ({ status: r.status, body: await r.json() }));
  if (health.status !== 200 || !health.body?.ok) throw new Error(`health 失败：HTTP ${health.status}`);

  const state = await request('GET', '/api/state');
  if (state.status !== 200 || !state.payload?.ok) throw new Error(`鉴权读取 state 失败：HTTP ${state.status}（健康检查与鉴权已验证通过）`);

  const pre = evaluateSmokePreconditions(state.payload.data, new Date());
  if (!pre.ok) {
    console.log(`跳过写入冒烟：${pre.reason}（health 与鉴权读取检查已通过）`);
    return;
  }

  const image = { bytes: getDefaultSmokeImage(), mime: 'image/png' };
  const { nightDate, clock, roundId } = pre;
  console.log(`满足安全前置条件（空账本、开放期充足余量）：在 ${nightDate} ${clock} 执行一次可清理冒烟。`);

  // 在发出写请求之前先确认清理闭包与目标夜已就绪；无论响应是否返回都执行 finally 清理。
  const cleanupFn = () => cleanupSmokeRecord(request, { playerId: 'moyu', nightDate });
  try {
    const evidence = await uploadEvidence({ roundId, playerId: 'moyu', nightDate, clock, image });
    if (evidence.status !== 200 || !evidence.payload?.ok) {
      throw new Error(`提交冒烟记录失败：HTTP ${evidence.status} ${evidence.payload?.error || ''}`);
    }
    const record = evidence.payload.data.records.find((r) => r.roundId === roundId && r.playerId === 'moyu' && r.nightDate === nightDate);
    if (!record?.evidence?.id) throw new Error('提交响应中缺少预期的凭证记录');

    const urlRes = await request('GET', `/api/evidence-url?evidenceId=${encodeURIComponent(record.evidence.id)}`);
    if (urlRes.status !== 200 || !urlRes.payload?.url) throw new Error(`获取签名地址失败：HTTP ${urlRes.status}`);
    const downloaded = Buffer.from(await (await fetch(urlRes.payload.url)).arrayBuffer());
    const originalSha = crypto.createHash('sha256').update(image.bytes).digest('hex');
    const downloadedSha = crypto.createHash('sha256').update(downloaded).digest('hex');
    if (downloadedSha !== originalSha) throw new Error('签名地址下载图片的 SHA-256 与原图不一致');

    await cleanupFn();
    console.log('真实云端冒烟通过：上传 → 签名 URL 下载 SHA-256 一致 → 已彻底清理测试记录。');
  } catch (error) {
    // 若上传成功但后续步骤失败，或请求异常导致不确定是否写入，finally 统一做幂等清理。
    try {
      const result = await cleanupFn();
      if (result.attempts > 0 || result.removed) console.log('已通过幂等清理移除本次冒烟记录。');
    } catch (cleanupError) {
      throw new Error(`${error.message}\n同时清理失败：${cleanupError.message}`);
    }
    throw error;
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('冒烟失败：', err && err.message ? err.message : err);
    process.exit(1);
  });
}

module.exports = { main };
