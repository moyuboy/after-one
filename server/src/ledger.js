'use strict';

const { weekStartNightAt, weekdayOfDate } = require('./week');
const { randomId } = require('./http');
const { validateRoundPlay } = require('./play');

/**
 * 服务端账本规则（与前端 src/domain 保持同一套口径）：
 * - 夜：北京时间 D 日 18:00 → D+1 日 17:59；入睡时刻为 YYYY-MM-DDTHH:mm 墙上时间。
 * - 过点：次日 01:00 整不算，严格晚于 01:00 才算。
 * - 截图可选：有图时校验完整凭证元数据，无图时 evidence 为 null；两者都按入睡时间入账。
 * - 截止：该夜次日 18:00（北京时间）前提交为“按时”，晚交仍可补但会标迟交。
 */

const PLAYERS = Object.freeze(['moyu', 'owen']);
const EVIDENCE_MIMES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);
const PLAYER_ORDER = { moyu: 0, owen: 1 };
const NIGHT_OPEN_HOUR = 18;
const UTC_OFFSET_MS = 8 * 60 * 60 * 1000;
const max = { records: 20_000, rounds: 500, evidenceBytes: 2_800_000, evidenceEdge: 6_000 };
const pad2 = (value) => String(value).padStart(2, '0');
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK_RE = /^(\d{2}):(\d{2})$/;
const DATE_TIME_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidDateString(value) {
  if (typeof value !== 'string') return false;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1970 || year > 2999 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isValidClockString(value) {
  if (typeof value !== 'string') return false;
  const match = CLOCK_RE.exec(value);
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

function isValidLocalDateTime(value) {
  if (typeof value !== 'string') return false;
  const match = DATE_TIME_RE.exec(value);
  return Boolean(match && isValidDateString(match[1]) && isValidClockString(match[2]));
}

function addDays(dateString, delta) {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + delta));
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

function nightOfLocalDateTime(sleptAt) {
  const [datePart, clock] = sleptAt.split('T');
  return Number(clock.slice(0, 2)) >= NIGHT_OPEN_HOUR ? datePart : addDays(datePart, -1);
}

function resolveSleptAt(nightDate, clock) {
  return clock >= '18:00' ? `${nightDate}T${clock}` : `${addDays(nightDate, 1)}T${clock}`;
}

function clockOf(sleptAt) {
  return sleptAt.slice(11, 16);
}

function formatLedgerDateTime(now) {
  const shifted = new Date(now.getTime() + UTC_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}T${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}

function currentNightDate(now) {
  return nightOfLocalDateTime(formatLedgerDateTime(now));
}

function ledgerWallTimeToInstant(wallTime) {
  const [datePart, clockPart] = wallTime.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute] = clockPart.split(':').map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - UTC_OFFSET_MS);
}

function isSubmissionTimely(nightDate, submittedAtIso) {
  const submitted = Date.parse(submittedAtIso);
  if (Number.isNaN(submitted)) return false;
  return submitted <= ledgerWallTimeToInstant(`${addDays(nightDate, 1)}T18:00`).getTime();
}

function isTimestamp(value) {
  return typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));
}

function isBoundedId(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 80;
}

function validateEvidence(evidence) {
  if (!isPlainObject(evidence)) return '记录缺少凭证';
  if (!isBoundedId(evidence.id)) return '凭证编号无效';
  if (typeof evidence.sha256 !== 'string' || !SHA256_RE.test(evidence.sha256)) return '凭证摘要无效';
  if (!EVIDENCE_MIMES.includes(evidence.mime)) return '凭证图片类型不支持';
  if (!Number.isInteger(evidence.bytes) || evidence.bytes < 1 || evidence.bytes > max.evidenceBytes) return '凭证图片体积无效';
  if (!Number.isInteger(evidence.width) || evidence.width < 1 || evidence.width > max.evidenceEdge) return '凭证宽度无效';
  if (!Number.isInteger(evidence.height) || evidence.height < 1 || evidence.height > max.evidenceEdge) return '凭证高度无效';
  if (!isTimestamp(evidence.submittedAt)) return '凭证提交时间无效';
  return null;
}

/** 返回 null 表示合法；否则返回可读的中文原因。 */
function validateLedgerData(data) {
  if (!isPlainObject(data)) return '账本最外层不是对象';
  if (data.schemaVersion !== 1) return '账本版本号无效';
  if (!Array.isArray(data.rounds) || data.rounds.length === 0) return '至少需要一局';
  if (data.rounds.length > max.rounds) return '局数超过上限';
  const rounds = [];
  const roundIds = new Set();
  const roundNumbers = new Set();
  for (const value of data.rounds) {
    if (!isPlainObject(value)) return '局不是对象';
    if (!isBoundedId(value.id) || roundIds.has(value.id)) return '局编号无效或重复';
    if (!Number.isInteger(value.number) || value.number < 1 || roundNumbers.has(value.number)) return '局数无效或重复';
    if (!isTimestamp(value.createdAt)) return '局创建时间无效';
    if (value.closedAt !== null && !isTimestamp(value.closedAt)) return '局封账时间无效';
    if (value.startNight !== null && (!isValidDateString(value.startNight) || weekdayOfDate(value.startNight) !== 0)) {
      return '局起始夜无效或不是周日';
    }
    if (value.play !== undefined) {
      const playError = validateRoundPlay(value.play);
      if (playError) return `互动数据无效：${playError}`;
    }
    roundIds.add(value.id);
    roundNumbers.add(value.number);
    rounds.push(value);
  }
  if (typeof data.activeRoundId !== 'string' || !roundIds.has(data.activeRoundId)) return '找不到当前局';
  const active = rounds.find((round) => round.id === data.activeRoundId);
  if (active.closedAt !== null) return '当前局不应已封账';
  for (const round of rounds) {
    if (round.id !== active.id && round.closedAt === null) return '往期局缺少封账时间';
  }
  if (!Array.isArray(data.records)) return 'records 不是数组';
  if (data.records.length > max.records) return '记录数超过上限';

  const ids = new Set();
  const keys = new Set();
  const evidenceIds = new Set();
  for (const record of data.records) {
    if (!isPlainObject(record)) return '记录不是对象';
    if (!isBoundedId(record.id) || ids.has(record.id)) return '记录编号无效或重复';
    if (!PLAYERS.includes(record.playerId)) return '玩家无法识别';
    if (!isValidDateString(record.nightDate)) return '夜晚日期无效';
    if (!isValidLocalDateTime(record.sleptAt)) return '入睡时间无效';
    if (nightOfLocalDateTime(record.sleptAt) !== record.nightDate) return '入睡时间不属于所填夜晚';
    const round = rounds.find((item) => item.id === record.roundId);
    if (!round) return '记录指向不存在的一局';
    if (round.startNight !== null && record.nightDate < round.startNight) return '记录早于该局起始夜';
    if (!isTimestamp(record.createdAt) || !isTimestamp(record.updatedAt)) return '记录时间戳无效';
    const evidence = record.evidence ?? null;
    if (evidence !== null) {
      const evidenceError = validateEvidence(evidence);
      if (evidenceError) return evidenceError;
      if (evidenceIds.has(evidence.id)) return '凭证编号重复';
    }
    const key = `${record.roundId}|${record.playerId}|${record.nightDate}`;
    if (keys.has(key)) return '同一局同一人同一夜出现多次';
    ids.add(record.id);
    keys.add(key);
    if (evidence !== null) evidenceIds.add(evidence.id);
  }
  return null;
}

function normalizeLedger(data) {
  const roundIndex = new Map(data.rounds.map((round, index) => [round.id, index]));
  return {
    schemaVersion: 1,
    activeRoundId: data.activeRoundId,
    rounds: [...data.rounds].sort((a, b) => a.number - b.number),
    records: [...data.records].sort((a, b) => {
      const delta = (roundIndex.get(a.roundId) ?? 0) - (roundIndex.get(b.roundId) ?? 0);
      if (delta !== 0) return delta;
      if (a.nightDate !== b.nightDate) return a.nightDate < b.nightDate ? -1 : 1;
      return PLAYER_ORDER[a.playerId] - PLAYER_ORDER[b.playerId];
    }),
  };
}

function createInitialData(now, roundId, startNight) {
  const initialStartNight = startNight === undefined || startNight === null
    ? weekStartNightAt(now)
    : startNight;
  if (!isValidDateString(initialStartNight) || weekdayOfDate(initialStartNight) !== 0) {
    throw new Error(`startNight 必须是合法的周日日期（YYYY-MM-DD）：${initialStartNight}`);
  }
  return {
    schemaVersion: 1,
    activeRoundId: roundId,
    rounds: [{ id: roundId, number: 1, createdAt: now.toISOString(), closedAt: null, startNight: initialStartNight }],
    records: [],
  };
}

/**
 * 旧局（startNight 为 null/缺失/无效）的稳定归档锚点：
 * - 有属于该局的记录：取最早记录夜所在自然周的周日（startNight <= 所有记录夜，不拆不丢历史记录）；
 * - 无记录：取 createdAt（北京时间）所在自然周的周日；createdAt 过早/过晚导致周日越界时夹到最早合法周日；
 * - 记录或 createdAt 不可解析、或最早记录早于 1970-01-04（找不到合法周日起点）：返回 null，保持原样不写库。
 * 锚点只由已存数据推导，之后会随旧局归档写入 startNight，不再随当前时刻漂移。
 */
function legacyStartNight(activeRound, records) {
  const owned = (Array.isArray(records) ? records : []).filter(
    (record) => record && record.roundId === activeRound.id,
  );
  if (owned.length > 0) {
    let earliest = null;
    for (const record of owned) {
      if (!isValidDateString(record.nightDate)) return null;
      if (earliest === null || record.nightDate < earliest) earliest = record.nightDate;
    }
    const anchor = addDays(earliest, -weekdayOfDate(earliest));
    return isValidDateString(anchor) ? anchor : null;
  }
  const created = new Date(activeRound.createdAt);
  if (Number.isNaN(created.getTime())) return null;
  const anchor = weekStartNightAt(created);
  if (isValidDateString(anchor)) return anchor;
  // createdAt 对应的周日落在 1970..2999 之外：空局没有记录约束，用最早合法周日作为锚点（立即归档）。
  return '1970-01-04';
}

/**
 * 纯函数：到达活动周「下周日 18:00」时封账旧活动周并开启新周；
 * 旧局（startNight 为 null/缺失/无效）先推导稳定锚点并回填 startNight，到达锚点周的 nextStartInstant 后同样封账。
 * 跨多周未打开只新建一个当前周（startNight 恒为当前所属周的周日），number 按周差递增且严格大于所有已有周。
 * 周末休息期（周五 18:00 ～ 下周日 18:00）与本周尚未开账时绝不切周。
 * 返回值 changed=true 表示需要落库（旧局回填锚点，或完成封账 + 新周）。
 */
function ensureWeeklyRounds(data, now, makeId) {
  if (!isPlainObject(data) || !Array.isArray(data.rounds) || data.rounds.length === 0) {
    return { data, changed: false };
  }
  const currentNow = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  if (Number.isNaN(currentNow.getTime())) return { data, changed: false };

  const knownActiveRound = data.rounds.find((round) => isPlainObject(round) && round.id === data.activeRoundId)
    || data.rounds.filter((round) => isPlainObject(round) && round.closedAt === null).slice(-1)[0]
    || null;
  if (!knownActiveRound) return { data, changed: false };
  const activeRoundId = knownActiveRound.id;

  // 旧版手动开新局（8a946fb 之前）可能给已归档局写入非周日 startNight；缺失/无效值也统一修复，
  // 否则 validateLedgerData 会拒绝整本账本，导致所有写接口 500。归档局已不可再改，修复只做确定性规范化：
  // - 合法周日：保留；
  // - 合法但非周日的日期：收敛到该日期所在自然周的周日（不晚于原值，历史记录仍满足 nightDate >= startNight）；
  // - null / 缺失 / 无效：显式写回 null，沿用「旧周只按 roundId 兼容」的既有语义。
  let changed = false;
  const normalizedRounds = data.rounds.map((round) => {
    if (!isPlainObject(round) || typeof round.id !== 'string') return round;
    const raw = round.startNight;
    if (typeof raw === 'string' && isValidDateString(raw) && weekdayOfDate(raw) === 0) return round;
    let nextStartNight;
    if (round.id === activeRoundId) {
      nextStartNight = legacyStartNight(round, data.records);
    } else if (typeof raw === 'string' && isValidDateString(raw)) {
      const anchor = addDays(raw, -weekdayOfDate(raw));
      nextStartNight = isValidDateString(anchor) ? anchor : null;
    } else {
      nextStartNight = null;
    }
    if (nextStartNight === raw) return round;
    changed = true;
    return { ...round, startNight: nextStartNight };
  });
  const baseData = changed ? { ...data, rounds: normalizedRounds } : data;

  const activeRound = baseData.rounds.find((round) => round && round.id === baseData.activeRoundId)
    || baseData.rounds.filter((round) => isPlainObject(round) && round.closedAt === null).slice(-1)[0]
    || null;
  if (!activeRound) return { data, changed: false };
  const startNight = typeof activeRound.startNight === 'string'
    && isValidDateString(activeRound.startNight)
    && weekdayOfDate(activeRound.startNight) === 0
    ? activeRound.startNight
    : null;
  if (!startNight) return { data: baseData, changed };
  const anchoredData = baseData;

  const nextStartInstant = ledgerWallTimeToInstant(`${addDays(startNight, 7)}T18:00`).getTime();
  if (currentNow.getTime() < nextStartInstant) {
    // 旧局只回填锚点、尚未到期：一次性落库固定 startNight，之后不再依赖当前时刻推导。
    return { data: anchoredData, changed };
  }

  const nextStartNight = weekStartNightAt(currentNow);
  if (!isValidDateString(nextStartNight) || weekdayOfDate(nextStartNight) !== 0) return { data: baseData, changed };
  const weeksElapsed = Math.max(
    1,
    Math.round((Date.parse(`${nextStartNight}T00:00:00Z`) - Date.parse(`${startNight}T00:00:00Z`)) / (7 * 24 * 60 * 60 * 1000)),
  );
  const maxNumber = Math.max(0, ...data.rounds.map((round) =>
    (isPlainObject(round) && Number.isInteger(round.number) ? round.number : 0),
  ));
  const nextNumber = Math.max(maxNumber + 1, (Number.isInteger(activeRound.number) ? activeRound.number : 0) + weeksElapsed);
  const stamp = currentNow.toISOString();
  const make = typeof makeId === 'function' ? makeId : () => randomId('round');
  const candidateId = String(make() || randomId('round'));
  const existingIds = new Set(data.rounds.map((round) => (isPlainObject(round) ? round.id : undefined)));
  const nextId = existingIds.has(candidateId) ? `${candidateId}_${nextNumber}` : candidateId;
  const nextRound = {
    id: nextId,
    number: nextNumber,
    createdAt: stamp,
    closedAt: null,
    startNight: nextStartNight,
  };

  return {
    data: {
      ...anchoredData,
      activeRoundId: nextRound.id,
      rounds: [
        ...anchoredData.rounds.map((round) =>
          isPlainObject(round) && round.id === activeRound.id ? { ...round, closedAt: round.closedAt || stamp } : round,
        ),
        nextRound,
      ],
    },
    changed: true,
  };
}

module.exports = {
  PLAYERS, EVIDENCE_MIMES, isPlainObject, isValidDateString, isValidClockString, isValidLocalDateTime,
  addDays, nightOfLocalDateTime, resolveSleptAt, clockOf, formatLedgerDateTime, currentNightDate,
  ledgerWallTimeToInstant, isSubmissionTimely, isTimestamp, isBoundedId, validateEvidence,
  validateLedgerData, normalizeLedger, createInitialData, ensureWeeklyRounds,
};
