/* 初始化 2 号桌的云端账本与私人邀请函（首次运行或 --force 重置）。
 * 本机 CloudBase 登录态只用于服务端管理操作，不写入前端，也不进入公开仓库。
 *
 * 用法：
 *   node scripts/init-cloud.cjs                 初始化（已有账本则保留，只补齐邀请函）
 *   node scripts/init-cloud.cjs --force         清空账本与凭证文件，重新给一张干净桌子（保留邀请 token）
 *   node scripts/init-cloud.cjs --force --start-night=2026-12-27   指定新第 1 周的起始夜（必须是周日）
 *   node scripts/init-cloud.cjs --force --rotate-token   连邀请 token 一起换新
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const cloudbase = require(path.join(ROOT, 'server', 'node_modules', '@cloudbase', 'node-sdk'));
const { CONFIG } = require(path.join(ROOT, 'server', 'src', 'config'));
const { createInitialData, validateLedgerData, isValidDateString } = require(path.join(ROOT, 'server', 'src', 'ledger'));
const { weekStartNightAt, weekdayOfDate } = require(path.join(ROOT, 'server', 'src', 'week'));
const { sha256, randomId } = require(path.join(ROOT, 'server', 'src', 'http'));

const PAGES_BASE = 'https://moyuboy.github.io/after-one/';
const authFile = path.join(process.env.USERPROFILE || process.env.HOME || '', '.config', '.cloudbase', 'auth.json');
const args = new Set(process.argv.slice(2));
const force = args.has('--force');
const rotateToken = args.has('--rotate-token') || force && args.has('--new-token') || args.has('--rotate');
const startNightArg = process.argv.slice(2).find((arg) => arg.startsWith('--start-night='));
const requestedStartNight = startNightArg
  ? startNightArg.slice('--start-night='.length)
  : (process.env.AFTERONE_START_NIGHT || '').trim();

function resolveStartNight(now) {
  const startNight = requestedStartNight || weekStartNightAt(now);
  if (!isValidDateString(startNight) || weekdayOfDate(startNight) !== 0) {
    throw new Error(`--start-night 必须是合法的周日日期（YYYY-MM-DD），收到：${startNight || '(空)'}`);
  }
  return startNight;
}

function loadCredential() {
  if (!fs.existsSync(authFile)) throw new Error('找不到本机 CloudBase 登录态：' + authFile);
  const raw = JSON.parse(fs.readFileSync(authFile, 'utf8'));
  const credential = raw.credential || raw;
  if (!credential.secretId || !credential.secretKey) throw new Error('CloudBase 登录态缺少 secretId / secretKey，请先运行 tcb login');
  return credential;
}

function firstDoc(result) {
  const data = result && result.data;
  return Array.isArray(data) ? (data[0] || null) : (data || null);
}

async function main() {
  // 在读写任何云端数据、清理旧文件之前先确定并校验起始周日，避免参数错误造成半重置。
  const now = new Date();
  const startNight = resolveStartNight(now);

  const privateDir = path.join(ROOT, '.private');
  fs.mkdirSync(privateDir, { recursive: true });
  const accessFile = path.join(privateDir, 'access.json');
  const linkFile = path.join(privateDir, 'share-link.txt');

  let access = fs.existsSync(accessFile) ? JSON.parse(fs.readFileSync(accessFile, 'utf8')) : null;
  if (!access || !access.token || rotateToken) {
    access = {
      token: crypto.randomBytes(32).toString('base64url'),
      createdAt: new Date().toISOString(),
      envId: CONFIG.envId,
    };
    fs.writeFileSync(accessFile, JSON.stringify(access, null, 2), { encoding: 'utf8', mode: 0o600 });
  }
  const shareUrl = `${PAGES_BASE}#k=${access.token}`;
  fs.writeFileSync(linkFile, shareUrl + '\n', { encoding: 'utf8', mode: 0o600 });

  const credential = loadCredential();
  const app = cloudbase.init({ env: CONFIG.envId, secretId: credential.secretId, secretKey: credential.secretKey });
  const db = app.database();
  const coll = db.collection(CONFIG.collection);

  let existing = null;
  let collectionExists = true;
  try {
    existing = firstDoc(await coll.doc(CONFIG.docId).get());
  } catch (err) {
    const message = String((err && err.message) || err);
    if (!/not find|not found|不存在|not exist|collection/i.test(message)) throw err;
    collectionExists = false;
  }
  if (!collectionExists) {
    try {
      await db.createCollection(CONFIG.collection);
      console.log('已创建集合 ' + CONFIG.collection);
    } catch (err) {
      const message = String((err && err.message) || err);
      if (!/exist|已存在/i.test(message)) throw err;
    }
  }

  if (existing && !force) {
    const data = existing.data || {};
    console.log('already-initialized rev=' + existing.rev + ' records=' + (data.records ? data.records.length : 0) + ' rounds=' + (data.rounds ? data.rounds.length : 0));
    console.log('邀请函已保存在 .private/access.json 与 .private/share-link.txt；没有改动云端数据。');
    return;
  }

  // --force：先把旧凭证文件加入清理，再把文档重建为干净的初始账本（rev 递增，避免旧客户端 ABA 覆盖）。
  if (existing && force) {
    const oldFiles = new Set();
    for (const fileId of Object.values(existing.evidenceFiles || {})) oldFiles.add(fileId);
    for (const item of existing.pendingDeletes || []) if (item && item.fileId) oldFiles.add(item.fileId);
    const list = [...oldFiles].filter((fileId) => typeof fileId === 'string');
    for (let index = 0; index < list.length; index += 50) {
      try {
        const result = await app.deleteFile({ fileList: list.slice(index, index + 50) });
        const items = Array.isArray(result && result.fileList) ? result.fileList : [];
        const failed = items.filter((item) => item && item.code && item.code !== 'SUCCESS' && !/NONEXIST/i.test(String(item.code)));
        if (failed.length) console.warn(`旧凭证文件有 ${failed.length} 个未删除成功（不阻塞重置）：`, failed.map((item) => `${item.fileID}:${item.code}`).join(', '));
      } catch (err) {
        console.warn('旧凭证文件清理失败（不阻塞重置）：', err && err.message);
      }
    }
    console.log(`--force 已清理旧凭证文件 ${list.length} 个`);
  }

  const roundId = randomId('round');
  const data = createInitialData(now, roundId, startNight);
  const invalid = validateLedgerData(data);
  if (invalid) throw new Error('初始账本校验失败：' + invalid);

  const nextRev = existing && Number.isInteger(existing.rev) ? existing.rev + 1 : 1;
  const doc = {
    kind: 'after-one-ledger',
    rev: nextRev,
    tokenHash: sha256(access.token),
    data,
    evidenceFiles: {},
    pendingDeletes: [],
    createdAt: existing && existing.createdAt ? existing.createdAt : now.toISOString(),
    updatedAt: now.toISOString(),
  };
  await coll.doc(CONFIG.docId).set(doc);

  access.updatedAt = now.toISOString();
  fs.writeFileSync(accessFile, JSON.stringify(access, null, 2), { encoding: 'utf8', mode: 0o600 });

  const verify = firstDoc(await coll.doc(CONFIG.docId).get());
  if (!verify || verify.rev !== nextRev || !verify.data || verify.data.records.length !== 0 || verify.data.rounds[0].startNight !== startNight) {
    throw new Error('账本写入后的复核没有通过，请检查 CloudBase 控制台。');
  }
  console.log('initialized ledger docId=' + CONFIG.docId + ' rev=' + nextRev + ' rounds=1 records=0 startNight=' + startNight);
  console.log('邀请函已写入 .private/share-link.txt；请只私聊发给摸鱼和 Owen。');
}

main().then(() => process.exit(0)).catch((err) => {
  console.error('初始化失败：', err && err.message ? err.message : err);
  process.exit(1);
});
