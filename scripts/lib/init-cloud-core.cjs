'use strict';

/**
 * init-cloud 的核心决策与编排（纯依赖注入，不直接连真实云、不直接读 .private）。
 *
 * 安全不变量：
 * 1) 必须先成功连接云端并读到现有文档（或无文档），才决定是否写本地 `.private`；
 *    凭据缺失/云端读取失败时，本地文件一个字节都不能变。
 * 2) `existing && !force` 绝不修改云端，也不写任何本地邀请函文件；
 *    本地 token 与云端 tokenHash 不一致或本地缺文件时，返回非零状态码提示明确原因。
 * 3) `--force` 未显式要求 `--rotate-token` 时，云端 `tokenHash` 保留原值（绝不把本地可能过期的旧 token hash 写回云端复活旧链接）。
 * 4) 轮换邀请函必须显式 `--force --rotate-token`（只传 `--rotate-token` 直接拒绝且无副作用）。
 * 5) 任何云端变更必须先写入并复核成功，之后才写本地邀请函文件。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const sha256Hex = (value) => crypto.createHash('sha256').update(value).digest('hex');

function normalizeInitFlags(argv = [], env = {}) {
  const has = (flag) => argv.includes(flag);
  const force = has('--force');
  const rotateToken = has('--rotate-token');
  const startNightArg = argv.find((a) => a.startsWith('--start-night='));
  return {
    force,
    rotateToken,
    startNight: startNightArg ? startNightArg.slice('--start-night='.length).trim() : String(env.AFTERONE_START_NIGHT || '').trim(),
  };
}

function validateFlags(flags) {
  if (flags.rotateToken && !flags.force) {
    return {
      ok: false,
      code: 'ROTATE_REQUIRES_FORCE',
      message: '轮换邀请函必须同时显式传入 `--force --rotate-token`。本次未读取、未修改任何本地文件或云端数据。若只想在保留账本的情况下换邀请函，请在已登录网页使用「账本管理 → 换新邀请函」。',
    };
  }
  return { ok: true };
}

/**
 * 纯决策函数：根据云端现状、本地 token（可选）与参数决定动作。
 * 不读写文件，不产生任何副作用。
 */
function planInitAction({ existingDoc, hasLocalToken, localToken, force, rotateToken }) {
  const cloudTokenHash = existingDoc?.tokenHash || null;
  const localTokenHash = hasLocalToken && localToken ? sha256Hex(localToken) : null;

  if (existingDoc && !force) {
    if (hasLocalToken && localTokenHash === cloudTokenHash) {
      return { action: 'noop-consistent', exitCode: 0, writeLocal: false, warnings: [] };
    }
    const warnings = [];
    if (!hasLocalToken || !localToken) {
      warnings.push('云端账本已存在，但本机没有 `.private/access.json` 邀请函记录；为保护云端数据与本地配置，本次未写入任何文件。');
    } else {
      warnings.push('本机 `.private` 中的邀请函与云端当前有效的 tokenHash 不一致（云端可能已在网页轮换过邀请函）。本次未覆盖本地文件，也未改动云端。');
    }
    warnings.push('请从已入座的浏览器「账本管理 → 复制当前邀请函」获取有效链接；如确需重建账本，请显式使用 `--force`（保留云端当前邀请函）或 `--force --rotate-token`（生成新邀请函）。');
    return { action: 'noop-mismatch', exitCode: 2, writeLocal: false, warnings };
  }

  if (rotateToken) {
    // 显式 --force --rotate-token：生成新 token，云端写成功后同步本地文件。
    return { action: existingDoc ? 'reset-rotate-token' : 'create-rotate-token', exitCode: 0, writeLocal: true, generateNewToken: true, warnings: [] };
  }

  if (existingDoc && force) {
    // 保留云端当前 tokenHash；本地文件只有与云端 tokenHash 一致时才可以安全同步，否则不覆盖。
    const canWriteLocal = Boolean(localToken) && localTokenHash === cloudTokenHash;
    const warnings = [];
    if (!canWriteLocal) {
      warnings.push('已保留云端当前有效的邀请函（不把本机旧 token 写回云端、不复活旧链接）。由于本机 `.private` 中的旧邀请函与云端不一致，未覆盖本地文件；请从已入座的网页复制当前邀请函保存。');
    }
    return {
      action: 'reset-preserve-token',
      exitCode: 0,
      writeLocal: canWriteLocal,
      preserveCloudTokenHash: true,
      warnings,
    };
  }

  // 首次初始化（云端无文档）：若本地恰好已有合法 token 可复用，否则生成新 token。
  return {
    action: 'create-initial',
    exitCode: 0,
    writeLocal: true,
    generateNewToken: !(hasLocalToken && Boolean(localToken)),
    reuseLocalToken: hasLocalToken && Boolean(localToken),
    warnings: [],
  };
}

/**
 * 可测试的执行函数。
 * deps: {
 *   now: () => Date,
 *   privateDir: string,
 *   pagesBase: string,
 *   getDoc: () => Promise<object|null>,
 *   ensureCollection: () => Promise<void>,
 *   writeCloudDoc: (doc) => Promise<void>,
 *   deleteCloudFiles: (fileIds) => Promise<void>,
 *   buildInitialData: (now, startNight) => object,
 *   validateData: (data) => string|null,
 *   newToken: () => string,
 *   newRoundId: () => string,
 *   log: (msg) => void,
 *   warn: (msg) => void,
 * }
 */
async function executeInitCloud(flags, deps) {
  const flagCheck = validateFlags(flags);
  if (!flagCheck.ok) {
    deps.warn(flagCheck.message);
    return { exitCode: 1, code: flagCheck.code };
  }
  const now = deps.now();
  const startNight = flags.startNight || deps.defaultStartNight(now);
  if (!deps.validateStartNight(startNight)) {
    throw new Error(`--start-night 必须是合法的周日日期（YYYY-MM-DD），收到：${startNight || '(空)'}`);
  }

  // 先读云端（允许测试/真实环境在 getDoc 内部确保集合存在），拿到 existing 后再做任何本地决策。
  await deps.ensureCollection();
  const existingDoc = await deps.getDoc();
  const accessPath = path.join(deps.privateDir, 'access.json');
  const linkPath = path.join(deps.privateDir, 'share-link.txt');
  let localAccess = null;
  if (fs.existsSync(accessPath)) {
    try {
      localAccess = JSON.parse(fs.readFileSync(accessPath, 'utf8'));
    } catch {
      deps.warn('本机 .private/access.json 不是合法 JSON，视为本地无可用 token（不覆盖该文件）。');
    }
  }
  const localToken = typeof localAccess?.token === 'string' && localAccess.token ? localAccess.token : null;
  const plan = planInitAction({
    existingDoc,
    hasLocalToken: Boolean(localToken),
    localToken,
    force: flags.force,
    rotateToken: flags.rotateToken,
  });

  for (const w of plan.warnings) deps.warn(w);

  if (plan.action === 'noop-consistent') {
    deps.log(`云端账本已存在且与本地邀请函一致（rev=${existingDoc.rev}，records=${(existingDoc.data?.records || []).length}）。未修改任何本地文件或云端数据。`);
    return { exitCode: 0, action: plan.action };
  }
  if (plan.action === 'noop-mismatch') {
    return { exitCode: plan.exitCode, action: plan.action };
  }

  const initialData = deps.buildInitialData(now, startNight);
  const invalid = deps.validateData(initialData);
  if (invalid) throw new Error('初始账本数据校验失败：' + invalid);

  let tokenHash;
  let plainTokenForLocal = null;
  if (plan.preserveCloudTokenHash) {
    tokenHash = existingDoc.tokenHash;
    if (plan.writeLocal) plainTokenForLocal = localToken;
  } else if (plan.reuseLocalToken) {
    plainTokenForLocal = localToken;
    tokenHash = sha256Hex(localToken);
  } else {
    plainTokenForLocal = deps.newToken();
    tokenHash = sha256Hex(plainTokenForLocal);
  }

  const nextRev = existingDoc && Number.isInteger(existingDoc.rev) ? existingDoc.rev + 1 : 1;
  const doc = {
    kind: 'after-one-ledger',
    rev: nextRev,
    tokenHash,
    data: initialData,
    evidenceFiles: {},
    pendingDeletes: [],
    createdAt: existingDoc?.createdAt || now.toISOString(),
    updatedAt: now.toISOString(),
  };

  // 关键顺序：先写云端并复核成功，之后才写本地邀请函；本地写失败时云端 hash 已知，不会“悄悄失联”。
  await deps.writeCloudDoc(doc);
  const verify = await deps.getDoc();
  if (!verify || verify.rev !== nextRev || verify.tokenHash !== tokenHash) {
    throw new Error('云端写入后的版本或邀请函摘要复核未通过，已停止写入本地邀请函文件。请检查云端文档状态。');
  }

  // 旧云文件清理放在云端写入成功之后（不阻塞主流程）。
  if (existingDoc && flags.force) {
    const oldFiles = new Set(Object.values(existingDoc.evidenceFiles || {}).filter((x) => typeof x === 'string'));
    for (const item of existingDoc.pendingDeletes || []) {
      if (item && item.fileId) oldFiles.add(item.fileId);
    }
    if (oldFiles.size > 0) {
      try {
        await deps.deleteCloudFiles([...oldFiles]);
      } catch (err) {
        deps.warn('旧截图文件清理失败（不影响新账本写入）：' + (err && err.message ? err.message : String(err)));
      }
    }
  }

  if (plan.writeLocal && plainTokenForLocal) {
    fs.mkdirSync(deps.privateDir, { recursive: true });
    const nextAccess = { token: plainTokenForLocal, updatedAt: now.toISOString() };
    fs.writeFileSync(accessPath, JSON.stringify(nextAccess, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.writeFileSync(linkPath, `${deps.pagesBase}#k=${plainTokenForLocal}\n`, { encoding: 'utf8', mode: 0o600 });
    deps.log('本地邀请函文件已同步写入 `.private/`。请只私聊分享给同桌，不要公开。');
  }

  deps.log(`云端账本已初始化/重建：doc rev=${nextRev}，startNight=${startNight}。`);
  return { exitCode: plan.exitCode, action: plan.action, tokenHash };
}

module.exports = {
  normalizeInitFlags,
  validateFlags,
  planInitAction,
  executeInitCloud,
  sha256Hex,
};
