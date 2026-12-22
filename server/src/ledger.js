'use strict';

/**
 * 服务端账本规则（与前端 src/domain 保持同一套口径）：
 * - 夜：北京时间 D 日 18:00 → D+1 日 17:59；入睡时刻为 YYYY-MM-DDTHH:mm 墙上时间。
 * - 过点：次日 01:00 整不算，严格晚于 01:00 才算。
 * - 有图才算记录：每条记录必须附带完整凭证元数据。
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
    if (value.startNight !== null && !isValidDateString(value.startNight)) return '局起始夜无效';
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
    const evidenceError = validateEvidence(record.evidence);
    if (evidenceError) return evidenceError;
    if (evidenceIds.has(record.evidence.id)) return '凭证编号重复';
    const key = `${record.roundId}|${record.playerId}|${record.nightDate}`;
    if (keys.has(key)) return '同一局同一人同一夜出现多次';
    ids.add(record.id);
    keys.add(key);
    evidenceIds.add(record.evidence.id);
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

function createInitialData(now, roundId) {
  return {
    schemaVersion: 1,
    activeRoundId: roundId,
    rounds: [{ id: roundId, number: 1, createdAt: now.toISOString(), closedAt: null, startNight: null }],
    records: [],
  };
}

module.exports = {
  PLAYERS, EVIDENCE_MIMES, isPlainObject, isValidDateString, isValidClockString, isValidLocalDateTime,
  addDays, nightOfLocalDateTime, resolveSleptAt, clockOf, formatLedgerDateTime, currentNightDate,
  ledgerWallTimeToInstant, isSubmissionTimely, isTimestamp, isBoundedId, validateEvidence,
  validateLedgerData, normalizeLedger, createInitialData,
};
