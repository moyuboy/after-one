#!/usr/bin/env node
/* 初始化 / 显式重建 2 号桌云端账本与邀请函。
 *
 * 安全规则（由 scripts/lib/init-cloud-core.cjs 强制执行）：
 * - 先连接云端读取现状，再决定是否写本地 `.private`；连接/参数失败绝不改动本地邀请函。
 * - 已有账本且不加 `--force`：不写任何文件；本地邀请函与云端不一致时退出码 2 并给出说明。
 * - `--force`（不加 `--rotate-token`）：保留云端当前 `tokenHash`（绝不把本地旧 token 写回云端复活旧链接）。
 * - `--force --rotate-token`：显式轮换新邀请函（云端确认写入成功后才写本地 `.private`）。
 * - 单独 `--rotate-token`（不加 `--force`）：拒绝执行，零副作用；只换邀请函请用网页「账本管理 → 换新邀请函」。
 *
 * 首次在本机运行前需先安装服务端依赖：`cd server && npm ci`（或 `npm install`）。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  normalizeInitFlags,
  executeInitCloud,
} = require('./lib/init-cloud-core.cjs');

const ROOT = path.resolve(__dirname, '..');
const PAGES_BASE = process.env.AFTERONE_PAGE_BASE || 'https://moyuboy.github.io/after-one/';

function loadCredential(authFile) {
  if (!fs.existsSync(authFile)) throw new Error('找不到本机 CloudBase 登录态：' + authFile + '，请先运行 tcb login。');
  const raw = JSON.parse(fs.readFileSync(authFile, 'utf8'));
  const credential = raw.credential || raw;
  if (!credential.secretId || !credential.secretKey) throw new Error('CloudBase 登录态缺少 secretId / secretKey，请先运行 tcb login。');
  return credential;
}

async function runCli(argv = process.argv.slice(2)) {
  const flags = normalizeInitFlags(argv, process.env);
  // 参数级错误先由核心纯校验拦截（在加载凭据、创建目录之前）。
  if (flags.rotateToken && !flags.force) {
    return executeInitCloud(flags, {
      now: () => new Date(),
      warn: (msg) => console.warn(msg),
    });
  }

  const { CONFIG } = require(path.join(ROOT, 'server', 'src', 'config'));
  const { createInitialData, validateLedgerData, isValidDateString } = require(path.join(ROOT, 'server', 'src', 'ledger'));
  const { weekStartNightAt, weekdayOfDate } = require(path.join(ROOT, 'server', 'src', 'week'));
  const { randomId } = require(path.join(ROOT, 'server', 'src', 'http'));

  const authFile = path.join(process.env.USERPROFILE || process.env.HOME || '', '.config', '.cloudbase', 'auth.json');
  const credential = loadCredential(authFile);
  const cloudbase = require(path.join(ROOT, 'server', 'node_modules', '@cloudbase', 'node-sdk'));
  const app = cloudbase.init({ env: CONFIG.envId, secretId: credential.secretId, secretKey: credential.secretKey });
  const db = app.database();
  const coll = db.collection(CONFIG.collection);
  const docRef = coll.doc(CONFIG.docId);

  const firstDoc = (result) => {
    const data = result && result.data;
    return Array.isArray(data) ? (data[0] || null) : (data || null);
  };

  return executeInitCloud(flags, {
    now: () => new Date(),
    privateDir: path.join(ROOT, '.private'),
    pagesBase: PAGES_BASE,
    defaultStartNight: (now) => weekStartNightAt(now),
    validateStartNight: (value) => isValidDateString(value) && weekdayOfDate(value) === 0,
    ensureCollection: async () => {
      try {
        await docRef.get();
      } catch (err) {
        const message = String((err && err.message) || err);
        if (!/not find|not found|不存在|not exist|collection/i.test(message)) throw err;
        try {
          await db.createCollection(CONFIG.collection);
        } catch (createErr) {
          const m = String((createErr && createErr.message) || createErr);
          if (!/exist|已存在/i.test(m)) throw createErr;
        }
      }
    },
    getDoc: async () => {
      try {
        return firstDoc(await docRef.get());
      } catch (err) {
        const message = String((err && err.message) || err);
        if (/not find|not found|不存在|not exist/i.test(message)) return null;
        throw err;
      }
    },
    writeCloudDoc: async (doc) => {
      await docRef.set(doc);
    },
    deleteCloudFiles: async (fileIds) => {
      for (let index = 0; index < fileIds.length; index += 50) {
        await app.deleteFile({ fileList: fileIds.slice(index, index + 50) });
      }
    },
    buildInitialData: (now, startNight) => createInitialData(now, randomId('round'), startNight),
    validateData: (data) => validateLedgerData(data),
    newToken: () => crypto.randomBytes(32).toString('base64url'),
    newRoundId: () => randomId('round'),
    log: (msg) => console.log(msg),
    warn: (msg) => console.warn(msg),
  });
}

if (require.main === module) {
  runCli()
    .then((result) => process.exit(result?.exitCode ?? 0))
    .catch((err) => {
      console.error('初始化失败：', err && err.message ? err.message : err);
      process.exit(1);
    });
}

module.exports = { runCli };
