'use strict';

const { CONFIG } = require('./config');
const { httpError } = require('./http');
const { normalizeLedger, validateLedgerData, isPlainObject } = require('./ledger');

/** 待删云文件队列上限：删除通道持续失败时，超过后由写入方拒绝会新增队列项的替换/撤回。 */
const MAX_PENDING_DELETES = 100;
/** 单次请求最多尝试删除的旧文件数，避免队列积压时一次请求串行打数十次存储删除。 */
const MAX_DELETES_PER_REQUEST = 10;

function firstDoc(result) {
  const data = result && result.data;
  return Array.isArray(data) ? (data[0] || null) : (data || null);
}

/**
 * 唯一持久化写入口：乐观锁（where rev）+ 条件更新，避免两个人同时上传时互相覆盖。
 * - 传 baseRev：严格 CAS（新开局、撤回、轮换邀请函），冲突直接 409；
 * - 不传 baseRev：允许 maxAttempts 次基于最新文档重放纯变换（上传凭证吸收对方并发写入）。
 */
function createStore({ db, cloud, config = CONFIG }) {
  const collection = () => db.collection(config.collection);

  async function loadDoc() {
    return firstDoc(await collection().doc(config.docId).get());
  }

  /** 只返回客户端需要的字段，绝不带出 tokenHash、fileId、pendingDeletes。 */
  function publicState(doc) {
    return { rev: doc.rev, updatedAt: doc.updatedAt, data: doc.data };
  }

  async function safeDeleteCloudFile(fileId) {
    if (!fileId) return false;
    try {
      const res = await cloud.deleteFile({ fileList: [fileId] });
      const item = res && res.fileList && res.fileList[0];
      const code = String((item && item.code) || '');
      const message = String((item && item.message) || '');
      // 不存在的文件就是已经清理干净了；把“删除成功”和“幂等消失”都视为完成，避免队列死头。
      if (res && item && (code === 'SUCCESS' || (!item.code && !item.message) || /NONEXIST|NOT[_-]?EXIST|NoSuchKey|NOT[_-]?FOUND/i.test(`${code} ${message}`))) return true;
      if (res && Array.isArray(res.fileList) && res.fileList.length && !item && !res.code) return true;
      console.warn('AFTERONE_DELETE_FILE_PARTIAL', code);
      return false;
    } catch (err) {
      console.error('AFTERONE_DELETE_FILE_ERROR', err && err.message);
      return false;
    }
  }

  async function updateDoc(current, outcome, { allowTokenChange = false } = {}) {
    const nextData = normalizeLedger(outcome.data);
    const invalid = validateLedgerData(nextData);
    if (invalid) throw httpError(500, 'INTERNAL', `写入前校验失败：${invalid}`);
    const now = new Date().toISOString();
    const fields = {
      data: nextData,
      evidenceFiles: isPlainObject(outcome.evidenceFiles) ? outcome.evidenceFiles : {},
      pendingDeletes: Array.isArray(outcome.pendingDeletes) ? outcome.pendingDeletes : [],
      rev: current.rev + 1,
      updatedAt: now,
    };
    if (allowTokenChange && typeof outcome.tokenHash === 'string') fields.tokenHash = outcome.tokenHash;

    const res = await collection().where({ _id: config.docId, rev: current.rev }).update(fields);
    if (res && res.updated) return { ...current, ...fields, _id: config.docId };
    return null;
  }

  async function mutate({ transform, baseRev, maxAttempts = 1, allowTokenChange = false }) {
    if (baseRev !== undefined && (!Number.isInteger(baseRev) || baseRev < 1)) {
      throw httpError(400, 'VALIDATION', '版本号无效');
    }
    let current = await loadDoc();
    if (!current) throw httpError(503, 'SERVER', '账本还没初始化，请先运行初始化脚本。');
    if (baseRev !== undefined && current.rev !== baseRev) {
      throw httpError(409, 'CONFLICT', '账本刚被对方更新过，请刷新后再试。');
    }

    const attempts = baseRev !== undefined ? 1 : Math.max(1, maxAttempts);
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const outcome = await transform(current);
      const updated = await updateDoc(current, outcome, { allowTokenChange });
      if (updated) return updated;
      if (baseRev !== undefined) {
        throw httpError(409, 'CONFLICT', '账本刚被对方更新过，请刷新后再试。');
      }
      current = await loadDoc();
      if (!current) throw httpError(503, 'SERVER', '账本还没初始化，请先运行初始化脚本。');
    }
    throw httpError(409, 'CONFLICT', '双方几乎同时交凭证，这次没来得及写入，请再点一次。');
  }

  /**
   * 尽力清理队列里的旧文件；删不掉就留到下次访问或写入时再试，不阻塞主操作。
   * 每次请求最多处理 MAX_DELETES_PER_REQUEST 条；任一删除失败立即停止本轮（失败即停），
   * 避免存储故障时每个请求都串行尝试几十次。队列长度上限由写入方用 MAX_PENDING_DELETES 把关。
   */
  async function flushPendingDeletes(doc) {
    let current = doc;
    const queue = [...(current.pendingDeletes || [])].slice(0, MAX_DELETES_PER_REQUEST);
    for (const item of queue) {
      if (!item || typeof item.fileId !== 'string' || typeof item.evidenceId !== 'string') continue;
      if (!(current.pendingDeletes || []).some((x) => x && x.evidenceId === item.evidenceId)) continue;
      const deleted = await safeDeleteCloudFile(item.fileId);
      if (!deleted) break;
      try {
        current = await mutate({
          baseRev: current.rev,
          transform: (latest) => ({
            data: latest.data,
            evidenceFiles: latest.evidenceFiles || {},
            pendingDeletes: (latest.pendingDeletes || []).filter((x) => x && x.evidenceId !== item.evidenceId),
          }),
        });
      } catch (_) {
        break;
      }
    }
    return current;
  }

  return { loadDoc, publicState, mutate, flushPendingDeletes, safeDeleteCloudFile };
}

module.exports = { createStore, MAX_PENDING_DELETES, MAX_DELETES_PER_REQUEST };
