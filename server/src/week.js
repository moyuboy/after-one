'use strict';
/**
 * 服务端「自然工作周」规则（与前端 src/domain/week.ts 完全一致）：
 * - 每周日从 18:00 开始新一周；比拼夜为周日、周一、周二、周三、周四 5 个夜；
 * - 周五晚、周六晚不纳入比拼；
 * - 交凭证窗口：本周起始周日 18:00 ～ 下周周五 18:00（含 18:00 整，与周四夜按时截止一致）；
 * - 周五 18:00 ～ 下周日 18:00 为周末封账休息期，自动拒绝提交/改时间；
 * - 到周日 18:00 由服务端 ensureCurrentWeek 自动封账上一周并开启新一周（无需手动开新局）。
 */

const WEEK_COMPETING_NIGHTS = 5;
const OFFSET_MS = 8 * 60 * 60 * 1000;
const NIGHT_OPEN_HOUR = 18;

const pad2 = (v) => String(v).padStart(2, '0');

function addDays(dateString, delta) {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + delta));
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

function formatLedgerDateTime(now) {
  const shifted = new Date(now.getTime() + OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}T${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}

function nightOfLocalDateTime(sleptAt) {
  const [datePart, clock] = sleptAt.split('T');
  return Number(clock.slice(0, 2)) >= NIGHT_OPEN_HOUR ? datePart : addDays(datePart, -1);
}

function currentNightDate(now) {
  return nightOfLocalDateTime(formatLedgerDateTime(now));
}

function ledgerWallTimeToInstant(wallTime) {
  const [datePart, clockPart] = wallTime.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute] = clockPart.split(':').map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - OFFSET_MS);
}

function weekdayOfDate(dayString) {
  const [y, m, d] = dayString.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** 任意时刻所属的本周起始夜（周日日期）。以周日 18:00 为切周点，周五六及周日凌晨/白天仍属上一周周末休息期。 */
function weekStartNightAt(now) {
  const night = currentNightDate(now);
  const w = weekdayOfDate(night);
  return addDays(night, -w);
}

function getWeekInfo(startNight, now) {
  const startInstant = ledgerWallTimeToInstant(`${startNight}T18:00`);
  const closeInstant = ledgerWallTimeToInstant(`${addDays(startNight, WEEK_COMPETING_NIGHTS)}T18:00`); // 周五 18:00
  const nextStartInstant = ledgerWallTimeToInstant(`${addDays(startNight, 7)}T18:00`);
  const nowMs = now.getTime();
  const status = nowMs < startInstant.getTime() ? 'not_started' : nowMs <= closeInstant.getTime() ? 'open' : 'weekend_closed';
  return {
    startNight,
    endNight: addDays(startNight, WEEK_COMPETING_NIGHTS - 1),
    status,
    isOpen: status === 'open',
    startInstant,
    closeInstant,
    nextStartInstant,
  };
}

function isNightInCompetingWeek(nightDate, startNight) {
  return nightDate >= startNight && nightDate <= addDays(startNight, WEEK_COMPETING_NIGHTS - 1);
}

/**
 * 校验某一夜在当前时刻是否允许写入凭证（用于交凭证、只改时间）。
 * 返回 null 表示允许；否则返回 { code, message }。
 */
function checkNightWritable(nightDate, activeRound, now) {
  const startNight = activeRound.startNight || weekStartNightAt(now);
  const info = getWeekInfo(startNight, now);
  if (info.status === 'not_started') {
    return {
      code: 'ROUND_NOT_STARTED',
      message: `第 ${activeRound.number} 周将于周日 18:00 正式开账，今晚（周日夜）过后白天再交凭证。现在还不能提前开单。`,
    };
  }
  if (info.status === 'weekend_closed') {
    return {
      code: 'WEEKEND_CLOSED',
      message: '周五 18:00 已封账，周五晚和周六晚不纳入比拼，周末安心休息。下周日 18:00 自动开启新一周。首页只展示本周结果。',
    };
  }
  if (!isNightInCompetingWeek(nightDate, startNight)) {
    return {
      code: 'NON_COMPETING_NIGHT',
      message: '只统计周日至周四这 5 个夜。周五晚和周六晚不纳入比拼，不能交这一夜的凭证。',
    };
  }
  return null;
}

module.exports = {
  WEEK_COMPETING_NIGHTS,
  addDays,
  formatLedgerDateTime,
  currentNightDate,
  ledgerWallTimeToInstant,
  weekdayOfDate,
  weekStartNightAt,
  getWeekInfo,
  isNightInCompetingWeek,
  checkNightWritable,
};
