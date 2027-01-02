'use strict';

/**
 * 线上冒烟脚本共享的安全工具（纯函数 / 可注入 request，绝不包含云端写副作用）。
 * 两条硬规矩：
 * 1) 只有「空账本 + 当前周开放期 + 距周五 18:00 封账至少 30 分钟」才允许写入冒烟；
 * 2) 清理一律重新 GET 最新 rev（处理并发 409），失败绝不建议运行重置命令。
 */

const { getWeekInfo, weekStartNightAt, currentNightDate, isNightInCompetingWeek, formatLedgerDateTime } = require('../../server/src/week');
const { resolveSleptAt } = require('../../server/src/ledger');

const MIN_SAFE_MARGIN_MS = 30 * 60 * 1000;

function evaluateSmokePreconditions(data, now = new Date()) {
  if (!data || !Array.isArray(data.records)) {
    return { ok: false, skip: true, reason: '无法读取账本记录列表，为保护云端数据不写入冒烟记录。' };
  }
  if (data.records.length > 0) {
    return { ok: false, skip: true, reason: `正式账本已有 ${data.records.length} 条真实记录，拒绝写入任何测试记录（如需全链路写入验证请用本地内存测试）。` };
  }
  const active = data.rounds?.find((r) => r.id === data.activeRoundId);
  const startNight = active?.startNight || weekStartNightAt(now);
  const info = getWeekInfo(startNight, now);
  if (info.status !== 'open') {
    return {
      ok: false,
      skip: true,
      reason: info.status === 'not_started'
        ? '当前周尚未开账（周日 18:00 开账），服务端会拒绝提交，跳过写入冒烟。'
        : '当前处于周末封账期，服务端禁止撤回测试记录，写入后将无法清理；已跳过写入冒烟。',
    };
  }
  if (info.closeInstant.getTime() - now.getTime() < MIN_SAFE_MARGIN_MS) {
    return { ok: false, skip: true, reason: '距离周五 18:00 封账不足 30 分钟，撤回窗口可能中途关闭导致测试记录残留，已跳过写入冒烟。' };
  }
  const nightDate = currentNightDate(now);
  if (!isNightInCompetingWeek(nightDate, startNight)) {
    return { ok: false, skip: true, reason: '当前自然夜不属于本周比拼夜（周日~周四），已跳过写入冒烟。' };
  }
  // 选一个必定不晚于当前时间的时钟：当天时钟若属于今晚且尚未到该时刻则退到 00:30，并保证 resolveSleptAt 不晚于 now
  const nowWall = formatLedgerDateTime(now);
  let clock = nowWall.slice(11, 16);
  if (resolveSleptAt(nightDate, clock) > nowWall) clock = '00:30';
  return { ok: true, skip: false, nightDate, clock, startNight, roundId: active.id };
}

/** 在写入请求发出前就必须标记 attempted，防止响应丢失时漏清理。 */
async function runWithSmokeCleanup({ upload, cleanup, onCleanupInfo }) {
  let attempted = false;
  try {
    attempted = true;
    return await upload();
  } catch (error) {
    error.smokeUploadAttempted = true;
    throw error;
  } finally {
    // 由调用方用外层闭包读取 attempted 决定是否执行 cleanup，这里只通过回调暴露尝试标记。
    if (attempted && typeof onCleanupInfo === 'function') onCleanupInfo();
  }
}

/**
 * 幂等、抗并发冲突的测试记录清理。
 * request(method, route, body) → { status, payload }（与服务端响应结构一致）。
 * 返回 { removed: boolean, attempts: number }；失败抛出**绝不包含重置命令建议**的错误。
 */
async function cleanupSmokeRecord(request, { playerId, nightDate, maxAttempts = 3 }) {
  let lastDetail = '未知错误';
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let state;
    try {
      state = await request('GET', '/api/state');
    } catch (err) {
      lastDetail = `读取最新状态异常：${err && err.message ? err.message : String(err)}`;
      continue;
    }
    if (!state || state.status !== 200 || !state.payload?.ok) {
      lastDetail = `读取最新状态失败：HTTP ${state?.status}`;
      continue;
    }
    const records = state.payload.data?.records || [];
    const exists = records.some((r) => r.playerId === playerId && r.nightDate === nightDate);
    if (!exists) {
      return { removed: true, attempts: attempt - 1 };
    }
    try {
      const res = await request('POST', '/api/delete', { playerId, nightDate, baseRev: state.payload.rev });
      if (res.status === 200 && res.payload?.ok) {
        const after = await request('GET', '/api/state');
        const stillThere = after?.payload?.data?.records?.some((r) => r.playerId === playerId && r.nightDate === nightDate);
        if (!stillThere) return { removed: true, attempts: attempt };
        lastDetail = '删除响应成功，但复查发现测试记录仍存在';
      } else {
        lastDetail = `HTTP ${res.status} ${res.payload?.code || ''} ${res.payload?.error || ''}`.trim();
      }
    } catch (err) {
      lastDetail = `删除请求异常：${err && err.message ? err.message : String(err)}`;
    }
  }
  throw new Error(
    `冒烟测试记录未能自动清理（${playerId} / ${nightDate}）：${lastDetail}。` +
    '请勿运行任何初始化或重置脚本，以免清空真实账本；请打开网页在开放交凭证窗口手动撤回该条记录，或联系维护者处理。'
  );
}

/** 脚本自带的最小合法 PNG（16×16，带正确 IHDR CRC / IDAT / IEND，已通过 server detectImage 校验）。 */
function getDefaultSmokeImage() {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGM4ISdHEmIY1TCqYfhqAADkYgQQ60fIxgAAAABJRU5ErkJggg==',
    'base64'
  );
}

module.exports = {
  MIN_SAFE_MARGIN_MS,
  evaluateSmokePreconditions,
  cleanupSmokeRecord,
  getDefaultSmokeImage,
  runWithSmokeCleanup,
};
